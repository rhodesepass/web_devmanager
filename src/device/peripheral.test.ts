import type { BootFlash } from './esp'
import type { DeviceClient } from './types'
import { md5 } from '@noble/hashes/legacy'
import { gzipSync } from 'fflate'
import { describe, expect, it, vi } from 'vitest'
import { crc32 } from '@/protocol'
import { activeSlot, checkBmc, checkTable, LogoFallbackError, logoRecord, program, sumWords, validateLogo, verifyPeripheral, writeLogo } from './bmc'
import { EspBridge, matchBridge, slip, SlipReader, words } from './esp'
import { type FactoryPlan, modelNvs, programFactory, validModel, verifyFactory } from './factory'
import { mailbox } from './firmware'
import { digest, hex, utf8 } from './next'

function sampleTable () {
  const table = new Uint8Array(4096).fill(255)
  function add (at: number, kind: number, type: number, start: number, size: number, label: string) {
    table.fill(0, at, at + 32)
    table.set([0xaa, 0x50, kind, type], at)
    table.set(words(start, size), at + 4)
    table.set(utf8.encode(label), at + 12)
  }
  add(0, 1, 0, 0xf0_00, 8192, 'otadata')
  add(32, 0, 0x10, 0x2_00_00, 0x18_00_00, 'ota_0')
  add(64, 0, 0x11, 0x1a_00_00, 0x18_00_00, 'ota_1')
  add(96, 1, 0x41, 0x32_00_00, 0x8_00_00, 'boot_logo')
  table.set([0xeb, 0xeb], 128)
  table.set(md5(table.subarray(0, 128)), 144)
  return table
}

function ota () {
  const data = new Uint8Array(8192).fill(255)
  for (const [pos, seq] of [[0, 19], [4096, 20]] as const) {
    data.set(words(seq), pos)
    data.set(words(2, crc32(words(seq), 0xff_ff_ff_ff)), pos + 24)
  }
  return data
}

async function image () {
  const bytes = new Uint8Array(32 + 256 + 2048 + 16 + 32)
  bytes.set([0xe9, 1])
  bytes[12] = 5
  bytes[23] = 1
  bytes.set(words(0x3c_10_00_20, 2304), 24)
  bytes.set(words(0xab_cd_54_32), 32)
  bytes.set(utf8.encode('epass_bmc'), 80)
  const base = bytes.subarray(288, 288 + 2048)
  base.set(utf8.encode('eGON.BT0'), 4)
  base.set(words(0x5f_0a_6c_39, base.length), 12)
  base.set(words(0x4c_38_43_53, base.length, 0x1_e0_00, 0), 48)
  base.set(words(sumWords(base)), 12)
  bytes[bytes.length - 33] = bytes.slice(32, -48).reduce((a, b) => a ^ b, 0xef)
  bytes.set(new Uint8Array(await crypto.subtle.digest('SHA-256', bytes.slice(0, -32))), bytes.length - 32)
  return bytes
}

function logoAsset () {
  const pixels = new Uint8Array(231_424)
  for (let i = 3; i < 1024; i += 4) {
    pixels[i] = 255
  }
  return gzipSync(pixels, { mtime: 0 })
}

function memoryFlash () {
  const data = new Uint8Array(0x40_00_00).fill(255)
  data.set(sampleTable(), 0x80_00)
  data.set(ota(), 0xf0_00)
  const port: BootFlash = {
    async read (at, n) {
      return data.slice(at, at + n)
    },
    write: vi.fn(async (at, value) => {
      data.set(value, at)
    }),
    commitLogo: vi.fn(async at => {
      data.set(words(0x31_4c_38_43), at)
    }),
  }
  return { port, data }
}

describe('USB 外设传输', () => {
  it('跨 USB 请求解析 SLIP 帧和转义', () => {
    const reader = new SlipReader()
    const frame = Uint8Array.of(0, 192, 219, 255)
    for (const v of [1, 2, ...slip(frame), ...slip(frame)]) {
      reader.push(Uint8Array.of(v))
    }
    expect(reader.pending).toEqual([frame, frame])
    expect(() => reader.push(Uint8Array.of(192, 219, 3))).toThrow()
  })

  it('拒绝普通调试桥或另一块板', () => {
    const id = 'EP-' + 'a'.repeat(32)
    const d = { vendorId: 0x1a_86, productId: 0x80_10, serialNumber: id, productName: 'ePass Web Bridge' } as USBDevice
    expect(matchBridge(d, id)).toBe(true)
    expect(matchBridge(d, 'EP-' + 'b'.repeat(32))).toBe(false)
    expect(matchBridge({ ...d, productName: 'D1s UART + SWIO' } as USBDevice, id)).toBe(false)
  })

  it('检测 ESP 命令帧边界，拒绝末尾多出的数据', async () => {
    const data = await image()
    const extended = new Uint8Array(data.length + 1)
    extended.set(data)
    await expect(checkBmc(extended)).rejects.toThrow()
  })

  it('只在下载准备阶段接回同一块板的新 USB 句柄，不重复擦写', async () => {
    const id = 'EP-' + 'a'.repeat(32)
    const disconnected = new DOMException('The device was disconnected.', 'NotFoundError')
    const old = { controlTransferOut: vi.fn().mockRejectedValue(disconnected) } as unknown as USBDevice
    const replacement = {
      vendorId: 0x1a_86, productId: 0x80_10, serialNumber: id, productName: 'ePass Web Bridge',
      open: vi.fn(), claimInterface: vi.fn(),
      configuration: { interfaces: [{ interfaceNumber: 0, alternate: {
        interfaceClass: 255, interfaceSubclass: 0x45, interfaceProtocol: 0x50,
        endpoints: ['in', 'out'].map(direction => ({ direction, type: 'bulk', endpointNumber: 3, packetSize: 64 })),
      } }] },
      controlTransferOut: vi.fn().mockResolvedValueOnce({ status: 'ok' }).mockRejectedValueOnce(disconnected),
      transferOut: vi.fn(),
    }
    const wrong = { ...replacement, serialNumber: 'EP-' + 'b'.repeat(32), open: vi.fn() }
    const getDevices = vi.fn().mockResolvedValueOnce([wrong]).mockResolvedValue([wrong, replacement])
    vi.stubGlobal('navigator', { usb: { getDevices } })
    vi.useFakeTimers()
    try {
      const bridge = new EspBridge(old, id)
      const result = expect(bridge.start(vi.fn())).rejects.toThrow('0x54/0')
      await vi.runAllTimersAsync()
      await result
      expect(getDevices).toHaveBeenCalledTimes(2)
      expect(wrong.open).not.toHaveBeenCalled()
      expect(replacement.claimInterface).toHaveBeenCalledWith(0)
      expect(replacement.controlTransferOut).toHaveBeenCalledTimes(2)
      expect(replacement.transferOut).not.toHaveBeenCalled()
      await expect(bridge.eraseFactory()).rejects.toThrow('先核对')
    } finally {
      vi.useRealTimers()
      vi.unstubAllGlobals()
    }
  })

  it('控制请求被拒绝时显示请求码，不重放复位', async () => {
    const controlTransferOut = vi.fn().mockResolvedValue({ status: 'stall' })
    const bridge = new EspBridge({ controlTransferOut } as unknown as USBDevice, '')
    await expect(bridge.start(vi.fn())).rejects.toThrow('0x53/3')
    expect(controlTransferOut).toHaveBeenCalledOnce()
  })

  it('等待下载模式稳定再设 115200，桥端恢复失败时不重复复位或发送 ROM 数据', async () => {
    const controlTransferOut = vi.fn().mockResolvedValueOnce({ status: 'ok' }).mockResolvedValueOnce({ status: 'stall' })
    const transferOut = vi.fn()
    const bridge = new EspBridge({ controlTransferOut, transferOut } as unknown as USBDevice, '')
    vi.useFakeTimers()
    try {
      const result = expect(bridge.start(vi.fn())).rejects.toThrow('0x54/0')
      await vi.advanceTimersByTimeAsync(399)
      expect(controlTransferOut).toHaveBeenCalledOnce()
      await vi.advanceTimersByTimeAsync(1)
      await result
      expect(controlTransferOut.mock.calls.map(([q]) => [q.request, q.index])).toEqual([[0x53, 3], [0x54, 0]])
      expect(transferOut).not.toHaveBeenCalled()
      await expect(bridge.eraseFactory()).rejects.toThrow('先核对')
    } finally {
      vi.useRealTimers()
    }
  })

  it('ROM 同步超时后只重试一次握手', async () => {
    const id = 'EP-' + 'b'.repeat(32)
    const d = {
      vendorId: 0x1a_86, productId: 0x80_10, serialNumber: id, productName: 'ePass Web Bridge',
      open: vi.fn(), close: vi.fn().mockResolvedValue(undefined), claimInterface: vi.fn(),
      configuration: { interfaces: [{ interfaceNumber: 0, alternate: {
        interfaceClass: 255, interfaceSubclass: 0x45, interfaceProtocol: 0x50,
        endpoints: ['in', 'out'].map(direction => ({ direction, type: 'bulk', endpointNumber: 3, packetSize: 64 })),
      } }] },
      controlTransferOut: vi.fn().mockResolvedValue({ status: 'ok' }),
      transferOut: vi.fn(async (_ep, bytes) => ({ status: 'ok', bytesWritten: bytes.length })),
      transferIn: vi.fn(() => new Promise(() => {})),
    }
    vi.stubGlobal('navigator', { usb: { getDevices: async () => [d] } })
    vi.useFakeTimers()
    try {
      const bridge = new EspBridge(d as unknown as USBDevice, id)
      const result = expect(bridge.start(vi.fn())).rejects.toThrow('USB 桥超时')
      await vi.runAllTimersAsync()
      await result
      expect(d.transferIn).toHaveBeenCalledTimes(2)
      expect(d.open).toHaveBeenCalledOnce()
      expect(d.controlTransferOut.mock.calls.map(([q]) => q.request)).toEqual([0x53, 0x54, 0x53, 0x54])
    } finally {
      vi.useRealTimers()
      vi.unstubAllGlobals()
    }
  })

  it('组合更新交接至 M 模式且不设置用户数据擦除标志', () => {
    const bytes = mailbox([0, 100, 200], true, { size: 8192, sha: new Uint8Array(32).fill(17) })
    expect(bytes[9]).toBe(0x34)
    expect(bytes.length).toBe(60)
    expect(bytes.slice(24, 28)).toEqual(words(8192))
    expect(bytes.slice(28)).toEqual(new Uint8Array(32).fill(17))
  })

  it('屏蔽引导、分区表、NVS、OTA 及越界写入', async () => {
    const bridge = new EspBridge({} as USBDevice, '')
    await expect(bridge.eraseFactory()).rejects.toThrow('先核对')
    await expect(bridge.writeInitial(0x80_00, sampleTable())).rejects.toThrow('拒绝')
    for (const at of [0, 0x80_00, 0x90_00, 0xf0_00, 0x2_00_01, 0x3a_00_00]) {
      await expect(bridge.write(at, words(1))).rejects.toThrow('拒绝')
    }
    await expect(bridge.write(0x2_00_00, new Uint8Array(0x18_00_01))).rejects.toThrow('拒绝')
    await expect(bridge.commitLogo(0x80_00)).rejects.toThrow()
  })
})

describe('首次刷机', () => {
  it('仅在全选并预装桥时允许全片擦除', () => {
    const bridge = { size: 8192, sha: new Uint8Array(32) }
    expect(mailbox([1, 2, 3], false, bridge, true)[9]).toBe(0x33)
    expect(mailbox([1, 2, 3], true, bridge, true)[9]).toBe(0x37)
    expect(() => mailbox([0, 2, 3], false, bridge, true)).toThrow()
    expect(() => mailbox([1, 2, 3], false, undefined, true)).toThrow()
  })

  it('生成与 ESP-IDF NVS v2 相同的单页和跨条目型号记录', async () => {
    for (const bad of ['', ' abc', 'abc ', '设备', 'A'.repeat(49), 'a\nb', 'a\0b']) {
      expect(validModel(bad)).toBe(false)
      expect(() => modelNvs(bad)).toThrow()
    }
    expect(await digest(modelNvs('ArkEPassNext'))).toBe('6e6e3862075348d08f84d626a60062c15be37fba4491e29aa02949d4e83f9bc8')
    expect(await digest(modelNvs('A'.repeat(48)))).toBe('700bcbd63972d029d651dae0807e446db6be480d3a63d5afca215f8d4e91f1d2')
  })

  it('先全擦并回读每个镜像，最后提交分区表，出错时中断', async () => {
    const { port, data } = memoryFlash()
    const eraseFactory = vi.fn(async () => {
      data.fill(255)
    })
    const flash = { ...port, eraseFactory, writeInitial: vi.fn(port.write) }
    const plan = { model: 'example', boot: words(22), logo: logoAsset(), bmc: await checkBmc(await image()),
      table: sampleTable(), ota: new Uint8Array(8192).fill(255) } as FactoryPlan
    const result = await programFactory(flash, plan, vi.fn())
    expect(result.slot).toBe(0)
    expect(flash.eraseFactory).toHaveBeenCalledOnce()
    expect(flash.writeInitial).toHaveBeenLastCalledWith(0x80_00, plan.table, expect.any(Function))
    expect(data.slice(0x90_00, 0xf0_00)).toEqual(modelNvs('example'))
    expect(data.slice(0x1a_00_00, 0x32_00_00).every(n => n === 255)).toBe(true)
    flash.read = async () => words(0)
    await expect(programFactory(flash, plan, vi.fn())).rejects.toThrow('回读')
    expect(data[0x80_00]).toBe(255)
  })

  it('复核开机型号与触控状态，保留更高的触控版本', async () => {
    const plan = { model: 'example', system: { meta: { esp_firmware: { touch_version: 10 } } } } as FactoryPlan
    const device = (actual: number, failed = 0, model = plan.model) => ({
      devinfo: async () => ({ model }),
      commandExec: async () => ({ exitCode: 0, stdout: utf8.encode(`0 0 0 10 0 0 0 ${actual} 0 0 0 ${failed}`) }),
    }) as unknown as DeviceClient
    expect(await verifyFactory(device(11), plan)).toBe(11)
    await expect(verifyFactory(device(9), plan)).rejects.toThrow('触控')
    await expect(verifyFactory(device(10, 1), plan)).rejects.toThrow('触控')
    await expect(verifyFactory(device(10, 0, 'other'), plan)).rejects.toThrow('型号')
  })
})

describe('BMC 固件校验', () => {
  it('同时核对 C3、镜像 SHA、eGON 校验和和容量', async () => {
    const bytes = await image()
    const valid = await checkBmc(bytes)
    expect(valid.capacity).toBe(65_536)
    expect(valid.sha).toBe(await digest(bytes))
    for (const pos of [12, 80, 300, 350, bytes.length - 1]) {
      const invalid = bytes.slice()
      invalid[pos]! ^= 1
      await expect(checkBmc(invalid)).rejects.toThrow()
    }
  })
  it('拒绝分区表损坏或与 Logo 重叠的其他分区', () => {
    const table = sampleTable()
    expect(() => checkTable(table)).not.toThrow()
    table[145]! ^= 1
    expect(() => checkTable(table)).toThrow('MD5')
    table[99] = 0x82
    table.set(md5(table.subarray(0, 128)), 144)
    expect(() => checkTable(table)).toThrow('冲突')
  })
  it('只接受带正确 CRC 和有效状态的 OTA 条目', () => {
    const data = ota()
    expect(activeSlot(data)).toBe(1)
    data[4096 + 24] = 3
    expect(activeSlot(data)).toBe(0)
    data[28]! ^= 1
    expect(() => activeSlot(data)).toThrow()
    expect(activeSlot(data.fill(255))).toBe(0)
  })
  it('槽位变化时停止，正常写入时仅修改活动应用', async () => {
    const app = await checkBmc(await image())
    const { port, data } = memoryFlash()
    const before = { slot: 0, build: '', capacity: 0, checksum: 0, size: 0, base: 0, length: 0 }
    await expect(program(port, before, app, undefined, vi.fn(), vi.fn())).rejects.toThrow('活动槽')
    expect(port.write).not.toHaveBeenCalled()
    const r = await program(port, { ...before, slot: 1 }, app, undefined, vi.fn(), vi.fn())
    expect(r.slot).toBe(1)
    expect(data.slice(0x1a_00_00, 0x1a_00_00 + app.bytes.length)).toEqual(app.bytes)
    expect(data.slice(0xf0_00, 0x1_10_00)).toEqual(ota())
    expect(port.write).toHaveBeenCalledTimes(1)
  })
})

describe('双区开机图', () => {
  it('拒绝超出首级容量或 CRC 错误的开机图', () => {
    const asset = logoAsset()
    expect(() => validateLogo(asset, asset.length - 1)).toThrow()
    const crcOffset = asset.length - 8
    asset[crcOffset]! ^= 1
    expect(() => validateLogo(asset, 65_536)).toThrow()
  })
  it('写入另一侧并按无符号序号回绕，恢复默认写零长度记录', async () => {
    const base = await checkBmc(await image())
    const { port, data } = memoryFlash()
    const asset = logoAsset()
    const old = logoRecord(0xff_ff_ff_ff, asset, base)
    data.set(old.record, 0x32_00_00)
    const result = await writeLogo(port, asset, base, vi.fn())
    expect(hex(data.slice(0x36_00_00, 0x36_00_08))).toBe('43384c3100000000')
    expect(data.slice(0x32_00_00, 0x32_00_48)).toEqual(old.record)
    expect(result.size).toBe(asset.length)
    const reset = await writeLogo(port, new Uint8Array(), base, vi.fn())
    expect(reset).toMatchObject({ size: 0, egonLength: base.length, checksum: base.checksum })
    expect(hex(data.slice(0x32_00_00, 0x32_00_0c))).toBe('43384c310100000000000000')
  })
  it('只在内置图启动头完全匹配时提示重启，并用原写入记录复核', async () => {
    const base = await checkBmc(await image())
    const logo = logoRecord(7, logoAsset(), base).receipt
    const receipt = { build: base.build, slot: 1, logo }
    const commandExec = vi.fn()
    const c = { commandExec } as unknown as DeviceClient
    function read (sum: number, length = base.length, size = 0, info = '65 0') {
      const head = [sum >>> 0, length, base.length, 0x1_e0_00, size, 1, 'bmc_slot=ota_1', 'bmc_build=' + base.build]
      commandExec.mockResolvedValueOnce({ exitCode: 0, stdout: utf8.encode(head.join('\n')) })
        .mockResolvedValueOnce({ exitCode: 0, stdout: utf8.encode(info) })
      return verifyPeripheral(c, receipt)
    }
    await expect(read(base.checksum + 65)).rejects.toBeInstanceOf(LogoFallbackError)
    await expect(read(base.checksum + 66)).rejects.toThrow('启动头回读不一致')
    await expect(read(base.checksum + 65, base.length, 0, '321 0')).rejects.toThrow('启动信息回读无效')
    await expect(read(logo.checksum + 66, logo.egonLength, logo.size, '66 0')).resolves.toMatchObject({ size: logo.size })
    receipt.logo = logoRecord(8, new Uint8Array(), base).receipt
    await expect(read(base.checksum + 65)).resolves.toMatchObject({ size: 0 })
  })
  it('回读不一致时不提交新记录', async () => {
    const base = await checkBmc(await image())
    const { port, data } = memoryFlash()
    port.read = async (at, n) => {
      const bytes = data.slice(at, at + n)
      if (at === 0x32_10_00) {
        bytes[0]! ^= 1
      }
      return bytes
    }
    await expect(writeLogo(port, logoAsset(), base, vi.fn())).rejects.toThrow('回读')
    expect(port.commitLogo).not.toHaveBeenCalled()
  })
})
