import type { Progress } from './firmware'
import { md5 } from '@noble/hashes/legacy'
import stub from '@/assets/esp32c3-stub.json'
import { decode, from64, hex, wait } from './next'

export const bridgeFilter = { vendorId: 0x1a86, productId: 0x8010 }
const protocol = 0x4550
const bulk = 3
const spi = 0x60002000

export function words (...values: number[]) {
  const data = new Uint8Array(values.length * 4)
  const view = new DataView(data.buffer)
  values.forEach((n, i) => view.setUint32(i * 4, n, true))
  return data
}

function u32 (bytes: Uint8Array, offset: number) {
  return new DataView(bytes.buffer, bytes.byteOffset, bytes.length).getUint32(offset, true)
}

export function slip (bytes: Uint8Array) {
  const result = new Uint8Array(bytes.length * 2 + 2)
  let pos = 0
  result[pos++] = 0xc0
  for (const byte of bytes) {
    if (byte === 0xc0 || byte === 0xdb) {
      result[pos++] = 0xdb
      result[pos++] = byte === 0xc0 ? 0xdc : 0xdd
    } else {
      result[pos++] = byte
    }
  }
  result[pos++] = 0xc0
  return result.subarray(0, pos)
}

export class SlipReader {
  private frame = new Uint8Array(8192)
  private size = 0
  private escaped = false
  private started = false
  readonly pending: Uint8Array[] = []

  push (input: Uint8Array) {
    for (const byte of input) {
      if (!this.started) {
        if (byte === 0xc0) this.started = true
        continue
      }
      if (this.escaped) {
        if (byte !== 0xdc && byte !== 0xdd) throw new Error('ESP 数据转义错误')
        this.frame[this.size++] = byte === 0xdc ? 0xc0 : 0xdb
        this.escaped = false
      } else if (byte === 0xc0) {
        if (this.size) {
          this.pending.push(this.frame.slice(0, this.size))
          this.started = false
          this.size = 0
        }
      } else if (byte === 0xdb) {
        this.escaped = true
      } else {
        this.frame[this.size++] = byte
      }
      if (this.size > this.frame.length) throw new Error('ESP 数据帧过长')
    }
  }
}

export function matchBridge (d: USBDevice, id: string) {
  return /^EP-[a-f0-9]{32}$/.test(id) && d.serialNumber === id &&
    d.vendorId === bridgeFilter.vendorId && d.productId === bridgeFilter.productId &&
    d.productName === 'ePass Web Bridge'
}

export interface BootFlash {
  read: (at: number, length: number, report?: Progress) => Promise<Uint8Array>
  write: (at: number, data: Uint8Array, report?: Progress) => Promise<void>
  commitLogo: (at: number) => Promise<void>
}

export class EspBridge implements BootFlash {
  private reader = new SlipReader()
  private lost = false
  private timeout = 15_000
  private ready = false
  private erased = false
  constructor (private device: USBDevice, private readonly id: string) {}

  async eraseFactory () {
    if (!this.ready) {
      throw new Error('请先核对 ESP32-C3 和 Flash 容量')
    }
    this.erased = false
    this.timeout = 120_000
    try {
      await this.command(0xd0, words())
      this.erased = true
    } finally {
      this.timeout = 15_000
    }
  }

  async writeInitial (at: number, data: Uint8Array, report?: Progress) {
    const valid = (at === 0 && data.length > 0 && data.length <= 0x80_00)
      || (at === 0x80_00 && data.length === 4096) || (at === 0x90_00 && data.length === 0x60_00)
      || (at === 0xf0_00 && data.length === 8192)
    if (!this.erased || !valid) {
      throw new Error('已拒绝超出首次刷机范围的写入')
    }
    await this.writeBlocks(at, data, report)
  }

  private async timed<T> (promise: Promise<T>) {
    let timer: ReturnType<typeof setTimeout> | undefined
    try {
      return await Promise.race([promise, new Promise<never>((_, reject) => {
        timer = setTimeout(() => {
          this.lost = true
          void this.device.close().catch(() => {})
          reject(new Error('USB 桥超时，请保持供电并重新连接桥'))
        }, this.timeout)
      })])
    } finally {
      clearTimeout(timer)
    }
  }

  private async control (request: number, index: number) {
    if (this.lost) throw new Error('USB 桥已断开')
    const cmd = `0x${request.toString(16)}/${index}`
    try {
      const result = await this.timed(this.device.controlTransferOut({
        requestType: 'vendor', recipient: 'device', request, value: protocol, index,
      }))
      if (result.status !== 'ok') throw new Error(result.status)
    } catch (cause) {
      const reason = cause instanceof Error ? cause.message : String(cause)
      throw new Error(`USB 桥控制请求 ${cmd} 失败（${reason}）`, { cause })
    }
  }

  private async enterDownload (report: Progress) {
    report('进入 ESP32-C3 下载模式')
    await this.control(0x53, 3)
    await wait(400)
    report('设置 USB 桥波特率 115200')
    await this.control(0x54, 0)
    report('同步 ESP32-C3 下载接口')
    const sync = new Uint8Array(36).fill(0x55)
    sync.set([7, 7, 0x12, 0x20])
    await this.send(Uint8Array.of(0, 8, sync.length, 0, 0, 0, 0, 0, ...sync))
    await wait(100)
    await this.command(8, sync)
    for (let i = 0; i < 7; i++) await this.response(8)
    return this.command(0x14, words(), undefined, 20)
  }

  private async prepareDownload (report: Progress) {
    try {
      return await this.enterDownload(report)
    } catch (error) {
      const cause = error instanceof Error ? error.cause ?? error : error
      if (!this.lost && (!(cause instanceof DOMException) || !['NotFoundError', 'NetworkError'].includes(cause.name))) throw error
      // 只重试 ROM 握手，避免重复擦写。重新打开前丢弃旧串口帧。
      await this.close()
      report('USB 桥握手中断，正在重新连接原设备')
      for (let i = 0; i < 20; i++) {
        await wait(400)
        const bridges = (await navigator.usb.getDevices()).filter(d => matchBridge(d, this.id))
        if (bridges.length !== 1) continue
        this.device = bridges[0]!
        this.reader = new SlipReader()
        this.lost = false
        await this.open()
        return this.enterDownload(report)
      }
      throw error
    }
  }

  async open () {
    const d = this.device
    if (!matchBridge(d, this.id)) throw new Error('选择的桥与通行证不一致')
    await d.open()
    if (!d.configuration) await d.selectConfiguration(1)
    const iface = d.configuration?.interfaces[0]
    const alt = iface?.alternate
    if (iface?.interfaceNumber !== 0 || alt?.interfaceClass !== 255 ||
        alt.interfaceSubclass !== 0x45 || alt.interfaceProtocol !== 0x50 ||
        !['in', 'out'].every(dir => alt.endpoints.some(e => e.direction === dir &&
          e.endpointNumber === bulk && e.type === 'bulk' && e.packetSize === 64))) {
      throw new Error('设备没有 ePass WebUSB 桥接口')
    }
    await d.claimInterface(0)
  }

  async close () {
    this.ready = this.erased = false
    if (this.device.opened) await this.device.close().catch(() => {})
  }

  async reboot () {
    await this.control(0x53, 2)
  }

  async finish () {
    await this.control(0x53, 1)
  }

  private async send (data: Uint8Array) {
    const frame = slip(data)
    const result = await this.timed(this.device.transferOut(bulk, frame))
    if (result.status !== 'ok' || result.bytesWritten !== frame.length) throw new Error('ESP 发送不完整')
  }

  private async receive () {
    const deadline = Date.now() + this.timeout
    while (!this.reader.pending.length) {
      if (Date.now() > deadline) throw new Error('未收到 ESP 完整应答')
      const { data, status } = await this.timed(this.device.transferIn(bulk, 2048))
      if (status !== 'ok' || !data) throw new Error('USB 桥读取失败')
      this.reader.push(new Uint8Array(data.buffer, data.byteOffset, data.byteLength))
    }
    return this.reader.pending.shift()!
  }

  private async response (op: number, extra = 0) {
    let raw = await this.receive()
    // ROM 自适应波特率可能消耗第一组同步字，成功的 SYNC 每次返回八帧。
    for (let i = 0; op === 0x14 && i < 8 && raw[0] === 1 && raw[1] === 8; i++) {
      raw = await this.receive()
    }
    if (raw[0] !== 1 || raw[1] !== op || raw.length < 10 + extra ||
        raw[2]! + raw[3]! * 256 !== raw.length - 8) {
      throw new Error(`ESP 回应不匹配（命令 0x${op.toString(16)}，${raw.length} 字节）`)
    }
    if (raw[8 + extra]) throw new Error(`ESP 拒绝命令 0x${op.toString(16)}（错误 ${raw[9 + extra]}）`)
    return raw
  }

  private async command (op: number, params: Uint8Array, payload?: Uint8Array, extra = 0) {
    const size = params.length + (payload?.length || 0)
    const frame = new Uint8Array(8 + size)
    frame[1] = op
    new DataView(frame.buffer).setUint16(2, size, true)
    frame.set(params, 8)
    if (payload) {
      frame[4] = payload.reduce((sum, v) => sum ^ v, 0xef)
      frame.set(payload, 8 + params.length)
    }
    await this.send(frame)
    return this.response(op, extra)
  }

  async start (report: Progress) {
    this.ready = this.erased = false
    const info = await this.prepareDownload(report)
    if (u32(info, 20) !== 5) throw new Error('目标不是 ESP32-C3')
    const crypt = info[12]!
    if ((u32(info, 8) & 5) || ((crypt ^ crypt >> 1 ^ crypt >> 2) & 1)) {
      throw new Error('此设备启用了安全启动、受限下载或 Flash 加密，不支持普通刷写')
    }

    report('加载 Espressif 内存刷写程序')
    for (const [addr, bytes] of [[stub.text_start, from64(stub.text)], [stub.data_start, from64(stub.data)]] as const) {
      await this.command(5, words(bytes.length, Math.ceil(bytes.length / 1024), 1024, addr))
      for (let i = 0; i < bytes.length; i += 1024) {
        const block = bytes.subarray(i, i + 1024)
        await this.command(7, words(block.length, i / 1024, 0, 0), block)
      }
    }
    await this.command(6, words(0, stub.entry))
    if (decode(await this.receive()) !== 'OHAI') throw new Error('ESP 刷写程序未启动')
    await this.command(0x0f, words(500_000, 115_200))
    await wait(60)
    report('设置 USB 桥波特率 500000')
    await this.control(0x54, 1)
    await wait(50)
    report('核对 ESP32-C3 Flash 容量')
    await this.command(0x0d, words(0))
    const jedec = await this.spiCommand(0x9f, 24)
    if ((jedec >>> 16 & 255) !== 22) throw new Error('未识别到 4 MiB ESP NOR')
    await this.command(0x0b, words(0, 0x400000, 65536, 4096, 256, 65535))
    this.ready = true
  }

  async read (at: number, length: number, report?: Progress) {
    if (length < 1 || at < 0 || at + length > 0x400000) throw new Error('ESP 读取范围无效')
    // 限制在途帧数，浏览器忙时桥的 UART 缓冲也能容纳完整一帧。
    await this.command(0xd2, words(at, length, 2048, 1))
    const data = new Uint8Array(length)
    for (let pos = 0; pos < length;) {
      const part = await this.receive()
      if (part.length !== Math.min(2048, length - pos)) throw new Error('ESP 读取块长度不匹配')
      data.set(part, pos)
      pos += part.length
      await this.send(words(pos))
      report?.('回读', pos, length)
    }
    if (hex(await this.receive()) !== hex(md5(data))) throw new Error('ESP 读取 MD5 校验失败')
    return data
  }

  async write (at: number, data: Uint8Array, report?: Progress) {
    if (!data.length || !Number.isInteger(at) || at % 4096 ||
        ![[0x20000, 0x180000], [0x1a0000, 0x180000], [0x320000, 4096], [0x321000, 65536],
          [0x360000, 4096], [0x361000, 65536]].some(([base, limit]) => at === base && data.length <= limit!)) {
      throw new Error('已拒绝超出应用槽或 Logo 区的写入')
    }
    await this.writeBlocks(at, data, report)
  }

  private async writeBlocks (at: number, data: Uint8Array, report?: Progress) {
    const blockSize = 4096
    await this.command(2, words(data.length, Math.ceil(data.length / blockSize), blockSize, at, 0))
    for (let pos = 0; pos < data.length; pos += blockSize) {
      const part = data.subarray(pos, pos + blockSize)
      const block = new Uint8Array(blockSize).fill(255)
      block.set(part)
      await this.command(3, words(block.length, pos / blockSize, 0, 0), block)
      report?.('写入', pos + part.length, data.length)
    }
    await this.command(4, words(1))
  }

  private async reg (offset: number) {
    return u32(await this.command(0x0a, words(spi + offset)), 4)
  }

  private async setReg (offset: number, value: number) {
    await this.command(9, words(spi + offset, value, 0xffffffff, 0))
  }

  private async spiCommand (op: 0x9f | 0x05 | 0x06 | 0x02, bits: number, address?: number) {
    const user = await this.reg(0x18)
    const cmd = await this.reg(0x20)
    try {
      if (bits) await this.setReg(0x28, bits - 1)
      if (address !== undefined) {
        await this.setReg(0x24, 31)
        await this.setReg(0x1c, 23 << 26)
        await this.setReg(0x04, address)
      }
      await this.setReg(0x18, 0x80000000 | (bits ? 1 << 28 : 0) | (address === undefined ? 0 : 0x48000000))
      await this.setReg(0x20, 0x70000000 | op)
      await this.setReg(0x58, address === undefined ? 0 : 0x314c3843)
      await this.setReg(0, 1 << 18)
      for (let i = 0; i < 10; i++) {
        if (!(await this.reg(0) & 1 << 18)) return await this.reg(0x58)
      }
      throw new Error('ESP NOR 命令未完成')
    } finally {
      await this.setReg(0x18, user)
      await this.setReg(0x20, cmd)
    }
  }

  async commitLogo (address: number) {
    if (![0x320000, 0x360000].includes(address)) throw new Error('Logo 区地址无效')
    // 普通下载会先擦除扇区，提交时只能清除记录头的四个字节。
    await this.spiCommand(6, 0)
    if (!(await this.spiCommand(5, 8) & 2)) throw new Error('ESP NOR 未允许提交 Logo')
    await this.spiCommand(2, 0, address)
    const end = Date.now() + 2000
    while (await this.spiCommand(5, 8) & 1) {
      if (Date.now() > end) throw new Error('Logo 提交超时')
    }
  }
}
