import type { DeviceClient } from './types'
import maintenance from '@epass-images/u-boot.itb?url'
import bridgeImage from '@epass-images/uopbridge/bridge-srgncity.bin?url'
import { unzipSync } from 'fflate'
import sidCode from '@/assets/sid.bin?url'
import { DfuClient, resolveAltNames } from '@/flash/dfu'
import { FelClient } from '@/flash/fel'
import { openUsbDevice } from '@/flash/usbFlash'
import { decode, digest, from64, run, utf8, wait } from './next'

export const partitions = ['opensbi', 'boot', 'rootfs'] as const
export type Target = typeof partitions[number]
export const files = { opensbi: 'opensbi.itb', boot: 'boot.itb', rootfs: 'rootfs.ubi' }
const limits = { opensbi: 1, boot: 10, rootfs: 28 }
export type Progress = (message: string, done?: number, total?: number) => void

export async function parseSystem (file: Blob) {
  if (file.size > 128 * 1024 * 1024) {
    throw new Error('系统包过大')
  }
  const seen = new Set<string>()
  let size = 0
  const archive = unzipSync(new Uint8Array(await file.arrayBuffer()), { filter: entry => {
    size += entry.originalSize
    if (seen.has(entry.name) || size > 128 * 1024 * 1024) {
      throw new Error('系统包存在重名或超过解压限制')
    }
    seen.add(entry.name)
    return true
  } })
  const json = (key: string) => JSON.parse(decode(archive[key]!))
  const meta = json('release-manifest.json')
  const catalog = json('packages/packages.json')
  if (meta.board !== 'epass-next' || meta.platform !== 'srgncity' || catalog.platform !== meta.platform
    || catalog.arch !== 'riscv64' || catalog.abi !== meta.packages.abi || catalog.schema !== 3
    || meta.packages.catalog !== 'packages/packages.json' || !Array.isArray(catalog.items)
    || await digest(archive['packages/packages.json']!) !== meta.packages.sha256) {
    throw new Error('系统包清单、平台或 ABI 不匹配')
  }
  for (const key of ['srgnboot.bin', 'u-boot.itb', 'esp/epass_bmc.bin', ...Object.values(files)]) {
    const data = archive[key]
    const artifact = meta.artifacts[key]
    if (!data?.length || data.length !== artifact?.bytes || await digest(data) !== artifact.sha256) {
      throw new Error(key + ' 长度或摘要不一致')
    }
  }
  for (const key of partitions) {
    const data = archive[files[key]]!
    const magic = new DataView(data.buffer, data.byteOffset).getUint32(0)
    if (meta.artifacts[files[key]].ota_target !== key || data.length > limits[key] * 1_048_576
      || magic !== (key === 'rootfs' ? 0x55_42_49_23 : 0xd0_0d_fe_ed)) {
      throw new Error(key + ' 镜像格式或容量错误')
    }
  }
  const logo = archive['boot-logo.c8.gz']
  if (logo && (logo.length !== meta.artifacts['boot-logo.c8.gz']?.bytes
    || await digest(logo) !== meta.artifacts['boot-logo.c8.gz'].sha256)) {
    throw new Error('包内开机 Logo 摘要不匹配')
  }
  const spl = archive['srgnboot.bin']!.slice()
  if (spl.length > 0x1_e0_00 || decode(spl.slice(4, 12)) !== 'eGON.BT0') {
    throw new Error('首级镜像无效')
  }
  spl.set(utf8.encode('eGON.FEL'), 4)
  return { archive, spl, meta, catalog }
}
export type Release = Awaited<ReturnType<typeof parseSystem>>

export function serial (sid: Uint8Array) {
  if (sid.length !== 16 || !sid.some(v => v !== 0) || sid.every(v => v === 255)) {
    throw new Error('无法核对芯片标识')
  }
  const view = new DataView(sid.buffer, sid.byteOffset)
  return 'EP-' + [0, 4, 8, 12].map(i => view.getUint32(i, true).toString(16).padStart(8, '0')).join('')
}
export async function readSerial (c: DeviceClient) {
  const info = await c.devinfo()
  if (info.platform !== 'srgncity' || info.arch !== 'riscv64') {
    throw new Error('仅支持 srgncity / riscv64')
  }
  return serial(from64(await run(c, 'dd if=/sys/bus/nvmem/devices/sunxi-sid0/nvmem bs=16 count=1 2>/dev/null | base64')))
}
export function mailbox (sizes: number[], fs = false, bridge?: { size: number, sha: Uint8Array }) {
  const result = new Uint8Array(bridge ? 60 : 24)
  if (bridge) {
    if (bridge.size < 24 || bridge.size > 32_768 || bridge.sha.length !== 32) {
      throw new Error('桥镜像描述无效')
    }
    new DataView(result.buffer).setUint32(24, bridge.size, true)
    result.set(bridge.sha, 28)
  }
  result.set(utf8.encode('Mostima_'))
  result.set([1, (fs ? 4 : 0) | (bridge ? 0x30 : 8), 85, 73], 8)
  for (const [i, n] of sizes.entries()) {
    new DataView(result.buffer).setUint32(12 + 4 * i, n, true)
  }
  return result
}
export async function getMaintenance () {
  const res = await fetch(maintenance)
  const data = new Uint8Array(await res.arrayBuffer())
  if (!res.ok || new DataView(data.buffer).getUint32(0) !== 0xd0_0d_fe_ed || data.length > 4 * 1_048_576) {
    throw new Error('无法读取本地维护引导')
  }
  return data
}

export async function getBridge () {
  const res = await fetch(bridgeImage)
  const bytes = new Uint8Array(await res.arrayBuffer())
  if (!res.ok || bytes.length > 32_768 || decode(bytes.subarray(12, 20)) !== 'EPBRG001' || decode(bytes.subarray(24, 28)) !== 'WEB1') {
    throw new Error('WebUSB 桥镜像无效')
  }
  return bytes
}

export async function startDfu (device: USBDevice, id: string, system: Release | undefined, targets: Target[], fit: Uint8Array | undefined, fs: boolean, report: Progress, bridge?: Uint8Array) {
  if (device.vendorId !== 0x1f_3a || device.productId !== 0xef_e8) {
    throw new Error('请选择 D1s FEL')
  }
  try {
    const fel = new FelClient(await openUsbDevice(device))
    const version = await fel.version()
    if (version.id !== 0x18_59_00 || version.scratchpad !== 0x4_50_00) {
      throw new Error('未识别为 D1s FEL')
    }
    const code = new Uint8Array(await (await fetch(sidCode)).arrayBuffer())
    if (code.length !== 104) {
      throw new Error('读取芯片标识的程序无效')
    }
    await fel.write(version.scratchpad, code)
    await fel.exec(version.scratchpad)
    if (serial(await fel.read(0x4_50_80, 16)) !== id) {
      throw new Error('FEL 芯片与已连接的通行证不一致')
    }
    if (targets.length === 0) {
      if (!bridge) {
        throw new Error('没有选择刷写目标')
      }
      report('加载 USB 外设桥')
      await fel.write(0x2_00_00, bridge)
      await fel.exec(0x2_00_00 + 20)
      return
    }
    if (!system || !fit) {
      throw new Error('系统镜像不完整')
    }
    report('初始化 D1s 内存')
    await fel.write(0x2_00_00, system.spl)
    await fel.exec(0x2_00_00)
    await wait(250)
    if ((await fel.version()).id !== 0x18_59_00) {
      throw new Error('DDR 初始化后芯片识别失败')
    }
    const info = new Uint8Array(36)
    new DataView(info.buffer).setUint32(0, fit.length, true)
    info.set(new Uint8Array(await crypto.subtle.digest('SHA-256', new Uint8Array(fit))), 4)
    const sizes = partitions.map(k => targets.includes(k) ? system.archive[files[k]]!.length : 0)
    const desc = bridge && {
      size: bridge.length,
      sha: new Uint8Array(await crypto.subtle.digest('SHA-256', new Uint8Array(bridge))),
    }
    await fel.write(0x40_10_00_00, mailbox(sizes, fs, desc))
    if (bridge) {
      await fel.write(0x40_11_00_00, bridge)
    }
    await fel.write(0x40_10_21_00, info)
    report('加载临时维护引导')
    await fel.write(0x41_00_00_00, fit)
    await fel.exec(0x2_00_64)
  } finally {
    await device.close().catch(() => {})
  }
}

async function idle (dfu: DfuClient, finish: boolean) {
  const until = Date.now() + 60_000
  do {
    const status = await dfu.getStatus()
    if (status.status || status.state === 10) {
      throw new Error('DFU 写入错误 ' + status.status)
    }
    if (status.state === (finish ? 2 : 5)) {
      return
    }
    if (![3, 4, 6, 7].includes(status.state)) {
      throw new Error('意外的 DFU 状态 ' + status.state)
    }
    await wait(Math.min(2000, Math.max(1, status.pollTimeoutMs)))
  } while (Date.now() < until)
  throw new Error('等待 DFU 写入超时')
}

export async function nextDfuInterface (device: USBDevice) {
  // Chrome 在 Linux 上可能只提供 alt 编号，分区名需要单独请求 USB 字符串描述符。
  const names = await resolveAltNames(device)
  const iface = device.configuration?.interfaces.find(i => i.alternates.length === partitions.length
    && partitions.every((key, n) => i.alternates.some(a => {
      const raw = names.get(`${i.interfaceNumber}/${n}`)
      return a.alternateSetting === n && a.interfaceClass === 254 && a.interfaceSubclass === 1
        && (raw ?? a.interfaceName) === key && (!a.interfaceName || a.interfaceName === key)
    })))
  if (!iface) {
    throw new Error('维护引导分区布局不匹配，未能确认 opensbi、boot、rootfs 的顺序')
  }
  return iface.interfaceNumber
}

export async function writeDfu (device: USBDevice, id: string, system: Release, targets: Target[], report: Progress) {
  if (targets.length === 0 || device.vendorId !== 0x1f_3a || device.productId !== 0x10_10 || !id || device.serialNumber !== id) {
    throw new Error('DFU 设备与通行证不一致')
  }
  try {
    await device.open()
    if (!device.configuration) {
      await device.selectConfiguration(1)
    }
    const n = await nextDfuInterface(device)
    await device.claimInterface(n)
    const dfu = new DfuClient(device, n)
    for (const target of partitions.filter(t => targets.includes(t))) {
      await device.selectAlternateInterface(n, partitions.indexOf(target))
      await idle(dfu, true)
      dfu.resetTransaction()
      const data = system.archive[files[target]]!
      for (let pos = 0; pos < data.length; pos += 4096) {
        if (pos % 65_536 === 0) {
          report('传输 ' + target, pos, data.length)
        }
        await dfu.download(data.subarray(pos, pos + 4096))
        await idle(dfu, false)
      }
      report('等待设备完成写入 ' + target)
      await dfu.download(null)
      await idle(dfu, true)
      await wait(2000)
    }
    report('分区写入完成，正在退出维护模式')
    await dfu.detach()
  } finally {
    await device.close().catch(() => {})
  }
}

export async function verify (c: DeviceClient, id: string, system: Release, targets: Target[], report: Progress) {
  if (await readSerial(c) !== id) {
    throw new Error('不是刚才更新的设备')
  }
  for (const target of targets) {
    report('回读校验 ' + target)
    const artifact = system.meta.artifacts[files[target]]
    const hash = await run(c, `epnbmc hash ${target} ${artifact.bytes}`)
    if (hash.split(/\s/)[0] !== artifact.sha256) {
      throw new Error(target + ' 回读校验失败')
    }
  }
}
