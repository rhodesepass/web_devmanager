import type { BootFlash, EspBridge } from './esp'
import type { Progress, Release } from './firmware'
import type { DeviceClient } from './types'
import { crc32 } from '@/protocol'
import { activeSlot, checkBmc, checkEspImage, checkTable, readBack, validateLogo, writeLogo } from './bmc'
import { decode, digest, run, utf8 } from './next'

export const defaultModel = 'ArkEPassNext'
export const validModel = (model: string) => /^[\u0020-\u007E]{1,48}$/.test(model) && model.trim() === model

export function modelNvs (model: string) {
  if (!validModel(model)) {
    throw new Error('型号须为 1 至 48 个可打印 ASCII 字符，首尾不能有空格')
  }
  const data = new Uint8Array(0x60_00).fill(255)
  const view = new DataView(data.buffer)
  const value = utf8.encode(model + '\0')
  const span = 1 + Math.ceil(value.length / 32)
  const crc = (part: Uint8Array) => crc32(part, 0xff_ff_ff_ff)
  // ESP-IDF NVS v2 的页头不计状态字，条目校验跳过自身的 CRC 字段。
  data[0] = 0xfe
  view.setUint32(4, 0, true)
  data[8] = 0xfe
  view.setUint32(28, crc(data.subarray(4, 28)), true)
  for (let i = 0; i <= span; i++) {
    data[32]! &= ~(1 << (i * 2))
  }
  data.set([0, 1, 1, 255], 64)
  data.set([1, 0x21, span, 255], 96)
  data[88] = 1
  view.setUint16(120, value.length, true)
  view.setUint32(124, crc(value), true)
  data.set(value, 128)
  for (const [offset, key] of [[64, 'bootinfo'], [96, 'model']] as const) {
    data.fill(0, offset + 8, offset + 24)
    data.set(utf8.encode(key), offset + 8)
    const entry = data.subarray(offset, offset + 32)
    view.setUint32(offset + 4, crc(Uint8Array.of(...entry.subarray(0, 4), ...entry.subarray(8))), true)
  }
  return data
}

export async function factoryImages (system: Release) {
  const { archive, meta } = system
  const bmc = await checkBmc(archive['esp/epass_bmc.bin']!, system)
  const logo = archive['boot-logo.c8.gz']
  if (!logo?.length) {
    throw new Error('首次刷机需要包内开机 Logo')
  }
  validateLogo(logo, bmc.capacity)
  async function part (name: string) {
    const key = 'esp/' + name
    const data = archive[key]
    const inner = meta.esp_firmware.artifacts[name]
    const outer = meta.artifacts[key]
    if (!data?.length || data.length !== inner?.bytes || data.length !== outer?.bytes
      || inner.sha256 !== outer.sha256 || await digest(data) !== inner.sha256) {
      throw new Error(key + ' 长度或摘要不一致')
    }
    return data
  }
  const args = JSON.parse(decode(await part('flash_args.json')))
  const map = args.flash_files
  if (args.chip !== 'esp32c3' || !args.initial_install_only || map?.['0x0'] !== 'bootloader.bin'
    || map['0x8000'] !== 'partition-table.bin' || map['0xf000'] !== 'ota_data_initial.bin'
    || map['0x20000'] !== 'epass_bmc.bin' || Object.keys(map).length !== 4) {
    throw new Error('ESP 首刷地址不匹配')
  }
  const boot = await part('bootloader.bin')
  if (boot.length > 0x80_00) {
    throw new Error('ESP 引导程序超出分区')
  }
  await checkEspImage(boot)
  const raw = await part('partition-table.bin')
  if (raw.length > 4096 || raw.length % 32) {
    throw new Error('ESP 分区表大小错误')
  }
  const table = new Uint8Array(4096).fill(255)
  table.set(raw)
  checkTable(table)
  const layout = new DataView(table.buffer)
  let nvs = false
  let logoArea = false
  for (let i = 0; layout.getUint16(i, true) === 0x50_aa; i += 32) {
    const name = decode(table.subarray(i + 12, i + 28)).split('\0')[0]
    if (name === 'boot_logo') {
      logoArea = true
    }
    if (name === 'nvs') {
      if (nvs || table[i + 2] !== 1 || table[i + 3] !== 2 || layout.getUint32(i + 4, true) !== 0x90_00
        || layout.getUint32(i + 8, true) !== 0x60_00 || layout.getUint32(i + 28, true)) {
        throw new Error('NVS 分区不匹配')
      }
      nvs = true
    }
  }
  if (!nvs || !logoArea) {
    throw new Error('固件缺少型号或开机图分区')
  }
  const ota = await part('ota_data_initial.bin')
  if (activeSlot(ota) !== 0) {
    throw new Error('初始 OTA 数据未选择 ota_0')
  }
  return { system, bmc, logo, boot, table, ota }
}

export type FactoryImages = Awaited<ReturnType<typeof factoryImages>>
export type FactoryPlan = FactoryImages & { model: string, sha: string, version: string }
type FactoryPort = BootFlash & Pick<EspBridge, 'eraseFactory' | 'writeInitial'>

export async function programFactory (port: FactoryPort, plan: FactoryPlan, report: Progress) {
  const { bmc, logo, boot, table, ota } = plan
  const nvs = modelNvs(plan.model)
  report('正在全片擦除 ESP32-C3，请勿断电')
  await port.eraseFactory()
  async function write (name: string, at: number, data: Uint8Array) {
    const progress: Progress = (_, n, total) => report('写入' + name, n, total)
    await (at === 0x2_00_00 ? port.write(at, data, progress) : port.writeInitial(at, data, progress))
    await readBack(port, at, data, (_, n, total) => report('回读' + name, n, total))
  }
  await write('引导程序', 0, boot)
  await write('初始 OTA 数据', 0xf0_00, ota)
  await write('型号', 0x90_00, nvs)
  await write(' BMC 应用槽 ota_0', 0x2_00_00, bmc.bytes)
  const record = await writeLogo(port, logo, bmc, report)
  // 保持分区表为空，直到所有启动所需的数据均已回读。
  await write('分区表', 0x80_00, table)
  return { slot: 0, build: bmc.build, logo: record }
}

export async function verifyFactory (c: DeviceClient, plan: FactoryPlan) {
  if ((await c.devinfo()).model !== plan.model) {
    throw new Error('重启后的设备型号与填写值不一致')
  }
  const raw = await run(c, 'od -An -v -tu1 /proc/device-tree/chosen/srgn,touch-version')
  const bytes = raw.split(/\s+/).map(Number)
  if (bytes.length !== 12 || bytes.some(v => !Number.isInteger(v) || v < 0 || v > 255)) {
    throw new Error('触控状态无效')
  }
  const view = new DataView(Uint8Array.from(bytes).buffer)
  const target = view.getUint32(0)
  const actual = view.getUint32(4)
  if (!target || target !== plan.system.meta.esp_firmware.touch_version || actual < target || view.getUint32(8)) {
    throw new Error('系统已写入，触控固件未通过启动检查，请检查侧键板')
  }
  return actual
}
