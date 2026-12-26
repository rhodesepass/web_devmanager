import { encodeFrame, decodeFrame, HEADER_SIZE, MAGIC, MAX_PAYLOAD, MsgType, VERSION, logUsbProtocolFrame } from '@/protocol'
import { USB_REQUEST_CHUNK, DEFAULT_TIMEOUT, DEVICE_ZLP_UNIT } from './constants'
import type { Frame } from '@/protocol'

export type DisconnectCallback = () => void

export class UsbTransport {
  private device!: USBDevice
  private epIn = 0x81
  private epOut = 0x02
  private epOutPacketSize = 64
  private epInPacketSize = 64
  private rxBuffer = new Uint8Array(1024 * 1024)
  private rxLength = 0
  private pendingRead: Promise<void> | null = null
  private requestId = 0
  private timeout = DEFAULT_TIMEOUT
  private disconnectCb: DisconnectCallback | null = null
  private closed = true

  private onUsbDisconnect = (event: USBConnectionEvent) => {
    if (event.device === this.device) {
      this.invalidate()
    }
  }

  get isConnected (): boolean {
    return !this.closed && this.device.opened
  }

  get deviceInfo (): { vendorId: number; productId: number; serialNumber: string } | null {
    if (!this.device) return null
    return {
      vendorId: this.device.vendorId,
      productId: this.device.productId,
      serialNumber: this.device.serialNumber ?? '',
    }
  }

  onDisconnect (cb: DisconnectCallback): void {
    this.disconnectCb = cb
  }

  async connect (vid: number, pid: number, serial?: string, authorized?: USBDevice): Promise<void> {
    const filters: USBDeviceFilter[] = [{ vendorId: vid, productId: pid }]
    const known = authorized ? [authorized] : (await navigator.usb.getDevices()).filter(d =>
      d.vendorId === vid && d.productId === pid && /^EP-[a-f0-9]{32}$/.test(d.serialNumber ?? '')
      && (!serial || d.serialNumber === serial))
    this.device = known.length === 1 ? known[0]! : await navigator.usb.requestDevice({ filters })
    if (this.device.vendorId !== vid || this.device.productId !== pid) throw new Error('USB 设备类型不匹配')

    if (serial && this.device.serialNumber !== serial) {
      throw new Error(`serial mismatch: expected ${serial}, got ${this.device.serialNumber}`)
    }

    await this.device.open()
    if (this.device.configuration?.configurationValue !== 1) await this.device.selectConfiguration(1)
    await this.device.claimInterface(0)

    const iface = this.device.configuration?.interfaces[0]
    if (iface) {
      for (const ep of iface.alternate.endpoints) {
        if (ep.direction === 'in') {
          this.epIn = ep.endpointNumber
          this.epInPacketSize = ep.packetSize
        }
        if (ep.direction === 'out') {
          this.epOut = ep.endpointNumber
          this.epOutPacketSize = ep.packetSize
        }
      }
    }

    this.rxLength = 0
    this.pendingRead = null
    this.requestId = 0
    this.closed = false

    navigator.usb.addEventListener('disconnect', this.onUsbDisconnect)
  }

  async disconnect (): Promise<void> {
    this.closed = true
    navigator.usb.removeEventListener('disconnect', this.onUsbDisconnect)
    try {
      if (this.device?.opened) {
        try {
          await this.device.releaseInterface(0)
        } finally {
          await this.device.close()
        }
      }
    } catch {
      // ignore close errors
    }
  }

  nextId (): number {
    this.requestId = (this.requestId + 1) >>> 0
    if (this.requestId === 0) this.requestId = 1
    return this.requestId
  }

  async sendFrame (type: MsgType, payload: Uint8Array<ArrayBufferLike> = new Uint8Array(0), reqId?: number): Promise<number> {
    if (this.closed) {
      throw new Error('设备已断开')
    }
    const id = reqId ?? this.nextId()
    logUsbProtocolFrame('TX', { type, requestId: id, flags: 0, payload })
    const frame = encodeFrame(type, id, payload)
    try {
      await this.writeAll(frame)
    } catch (error) {
      this.invalidate()
      throw error
    }
    return id
  }

  /** 与固件 responder.c read_frame_buffered 同一套自愈逻辑:帧内容层面的错误
   * (坏 magic/version、payload_len 越界、CRC 不符)一律视为字节流失步,扫下一个
   * MAGIC 重新对帧后继续收,绝不抛错——以前这里直接 throw,一个坏帧头就把
   * rxBuffer 卡成永久错误,之后所有请求(包括判活)都立刻死于同一个残头。 */
  async recvFrame (): Promise<Frame> {
    try {
      return await this.recvFrameInner()
    } catch (error) {
      this.invalidate()
      throw error
    }
  }

  private invalidate (): void {
    // 收发中断后，排队的暂存清理和批次续期不能接在残帧后继续写。
    if (!this.closed) {
      this.closed = true
      this.rxLength = 0
      this.disconnectCb?.()
    }
  }

  private async recvFrameInner (): Promise<Frame> {
    for (;;) {
      while (this.rxLength < HEADER_SIZE) {
        await this.readSome(HEADER_SIZE - this.rxLength)
      }

      const dv = new DataView(this.rxBuffer.buffer, 0, this.rxLength)
      if (dv.getUint32(0, true) !== MAGIC || dv.getUint16(4, true) !== VERSION) {
        this.resyncToMagic()
        continue
      }
      const payloadLen = dv.getUint32(16, true)
      if (payloadLen > MAX_PAYLOAD) {
        this.resyncToMagic()
        continue
      }

      const frameLen = HEADER_SIZE + payloadLen
      while (this.rxLength < frameLen) {
        await this.readSome(frameLen - this.rxLength)
      }

      let frame: Frame
      try {
        frame = decodeFrame(this.rxBuffer.subarray(0, frameLen))
      } catch {
        this.resyncToMagic()
        continue
      }
      this.consumeRx(frameLen)
      this.drainDeviceZlp(frameLen)
      logUsbProtocolFrame('RX', frame)
      return frame
    }
  }

  /** 失步自愈:从偏移 1 起找下一个 MAGIC(小端 53 41 50 45),丢弃它之前的字节;
   * 找不到时保留末尾至多 3 字节(可能是跨读边界的半个 MAGIC)。 */
  private resyncToMagic (): void {
    const buf = this.rxBuffer
    for (let i = 1; i + 4 <= this.rxLength; i++) {
      if (buf[i] === 0x53 && buf[i + 1] === 0x41 && buf[i + 2] === 0x50 && buf[i + 3] === 0x45) {
        this.consumeRx(i)
        return
      }
    }
    const keep = Math.min(3, Math.max(0, this.rxLength - 1))
    this.consumeRx(this.rxLength - keep)
  }

  private consumeRx (n: number): void {
    this.rxLength -= n
    if (this.rxLength > 0) {
      this.rxBuffer.copyWithin(0, n, n + this.rxLength)
    }
  }

  /** WebUSB 的 transfer 没有超时也无法单独取消;挂起太久时只能 reset 整个
   * 设备来解除(顺带清掉设备端协议状态,下次连接即恢复),然后抛错。 */
  private async withTimeout<T> (p: Promise<T>, label: string): Promise<T> {
    let timer: ReturnType<typeof setTimeout> | undefined
    const timeoutP = new Promise<never>((_, reject) => {
      timer = setTimeout(() => {
        this.device.reset().then(
          () => {
            // reset 成功 = 设备协议状态清零、在途传输已取消,宿主缓冲里的
            // 残帧一并作废;不清的话下个请求会把残头当帧解析,连接就废了
            this.rxLength = 0
          },
          () => { /* 尽力而为 */ },
        )
        reject(new Error(`USB ${label} 超时(${this.timeout / 1000}s),已 reset 设备`))
      }, this.timeout)
    })
    try {
      return await Promise.race([p, timeoutP])
    } finally {
      clearTimeout(timer)
    }
  }

  /** 设备端一次 bulk OUT read() 只在收到短包(不足最大包)或读满 16KiB 缓冲时返回,
   * 所以帧总长恰好是最大包整数倍时必须给它一个收尾包,否则请求石沉大海。
   * 原先补 ZLP(零长包)收尾——这条路真机验证是通的,但它依赖 Chrome 把空 buffer
   * 的 transferOut 真的发成零长包,而且失败被 catch 吞掉、一旦不成就是静默卡死。
   * 改成把末尾 1 字节拆成单独一次传输:两笔传输都以短包结束,不依赖任何 ZLP 语义。
   * 设备端 rx 是字节流缓冲(read_frame_buffered),一帧跨多次 read 本来就正常。
   * 中间的 16KiB 整块不用拆——它与设备端 USB_RESPONDER_IO_CHUNK 等大,读满即返回。 */
  private async writeAll (data: Uint8Array): Promise<void> {
    const splitTail = data.length > 0 && data.length % this.epOutPacketSize === 0
    const bulkEnd = splitTail ? data.length - 1 : data.length

    let offset = 0
    while (offset < bulkEnd) {
      const chunk = data.slice(offset, Math.min(offset + USB_REQUEST_CHUNK, bulkEnd))
      const result = await this.withTimeout(this.device.transferOut(this.epOut, chunk), 'write')
      if (result.status !== 'ok' || result.bytesWritten <= 0) {
        throw new Error(`USB write failed: ${result.status}`)
      }
      offset += result.bytesWritten
    }
    if (splitTail) {
      const result = await this.withTimeout(
        this.device.transferOut(this.epOut, data.slice(bulkEnd)), 'write-tail',
      )
      if (result.status !== 'ok' || result.bytesWritten !== 1) {
        throw new Error(`USB write failed: ${result.status}`)
      }
    }
  }

  /** 设备(io_utils.c bulk_in_needs_zlp)在应答帧总长 %64==0 时会补一个零长包。
   * 这个 ZLP 没人要:宿主是按"还缺多少字节"读的,收满就走,根本不会再读一次。
   * 而设备那边 write(fd,"",0) 会一直阻塞到宿主把它取走——于是设备卡在 write 里
   * 不再读 OUT,宿主的下一个请求被 UDC 一路 NAK,双方互等,连接死锁。真机实测:
   * 应答帧 128B 后紧跟的那个请求必然超时,先读掉 ZLP 则一切正常。
   *
   * 这里只"挂"一次读、不等它完成:URB 一提交内核就会把 ZLP 收走、设备立刻解除
   * 阻塞;读到的 0 字节什么也不追加,而 pendingRead 会被下一次 readSome 复用,
   * 所以万一固件哪天不再补 ZLP,这笔读就自然变成下一帧帧头的读,不会空等。
   *
   * 判据用固定的 64 而不是 epInPacketSize:设备端拿不到协商速率,一律按全速/高速
   * 的公约数 64 判定,高速(mps=512)下也是按 64 补的。 */
  private drainDeviceZlp (frameLen: number): void {
    if (frameLen % DEVICE_ZLP_UNIT === 0) {
      this.ensurePendingRead(1)
    }
  }

  /** 读入若干字节。needed 是当前还缺的字节数,请求量按它向上取整到 IN 端点
   * 包大小——设备只在写长度非包整数倍(短包)或帧总长整除 64(补 ZLP)时才产生
   * 传输边界;payload 恰为 64 整数倍时流停在整包上,固定请求 16KiB 会永远
   * 收不满(下载 4KB/8KB 文件、stdout 恰 44 字节等必卡到超时)。按需请求则
   * URB 收满即完成,不依赖短包,与 pyhost 的读法一致。 */
  private async readSome (needed: number): Promise<void> {
    this.ensurePendingRead(needed)
    await this.withTimeout(this.pendingRead!, 'read')
  }

  /** 必须复用预读 ZLP 的 transferIn，否则两次读可能分别取走响应帧的一部分。 */
  private ensurePendingRead (needed: number): void {
    if (this.pendingRead) {
      return
    }
    const mps = this.epInPacketSize
    const want = Math.min(USB_REQUEST_CHUNK, Math.ceil(Math.max(needed, 1) / mps) * mps)
    const p = this.device.transferIn(this.epIn, want).then(
      result => {
        this.pendingRead = null
        if (result.status !== 'ok' || !result.data) {
          throw new Error(`USB read failed: ${result.status}`)
        }
        this.appendRx(new Uint8Array(result.data.buffer, result.data.byteOffset, result.data.byteLength))
      },
      (error: unknown) => {
        this.pendingRead = null
        throw error
      },
    )
    p.catch(() => { /* 超时放弃等待、或投机读无人 await 时兜底接住 rejection */ })
    this.pendingRead = p
  }

  private appendRx (data: Uint8Array): void {
    if (this.rxLength + data.length > this.rxBuffer.length) {
      const newBuf = new Uint8Array(this.rxBuffer.length * 2)
      newBuf.set(this.rxBuffer.subarray(0, this.rxLength))
      this.rxBuffer = newBuf
    }
    this.rxBuffer.set(data, this.rxLength)
    this.rxLength += data.length
  }
}
