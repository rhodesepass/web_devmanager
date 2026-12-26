import type { Frame } from '@/protocol'
import { createHash } from 'node:crypto'
import { describe, expect, it, vi } from 'vitest'
import { decodeKv, encodeKv, MsgType } from '@/protocol'
import { UploadUnconfirmedError, UsbResponderClient } from './client'
import { USB_REQUEST_CHUNK } from './constants'
import { UsbTransport } from './transport'

const token = 'fedcba9876543210'
const file = new File(['abc'], 'test.txt')
const size = USB_REQUEST_CHUNK - 20

class Responder extends UsbTransport {
  sent: Frame[] = []
  checked = true
  token = token
  drop?: MsgType
  reject?: MsgType
  failWrite?: MsgType
  leaseError = 0

  override async sendFrame (type: MsgType, payload = new Uint8Array(0), requestId = this.nextId()) {
    this.sent.push({ type, payload, requestId, flags: 0 })
    if (type === this.failWrite) {
      throw new Error('partial write')
    }
    return requestId
  }

  override async recvFrame () {
    const { type, requestId } = this.sent.at(-1)!
    const reply = { requestId, flags: 0 }
    if (type === this.drop) {
      throw new Error('lost ACK')
    }
    if (type === this.reject) {
      const message = type === 40 ? 'begin upload failed: upload target busy' : 'upload failed: bad data'
      return { ...reply, type: MsgType.ERROR, payload: encodeKv([['message', message]]) }
    }
    if (type === MsgType.OPERATOR_MANAGE) {
      const payload = new TextEncoder().encode(JSON.stringify({ error: this.leaseError }))
      return { ...reply, type, payload }
    }
    const pairs: [string, string][] = [['status', 'ok']]
    if (type === 1 && this.checked) {
      pairs.push(['file_put', 'offset-sha256'])
    }
    if (type === 40) {
      pairs.push(['token', this.token])
    }
    return { ...reply, type: MsgType.STATUS, payload: encodeKv(pairs) }
  }

  types () {
    return this.sent.map(frame => frame.type)
  }
}

describe('EPAS 上传', () => {
  it('通过 HELLO 协商，保留完整 64 位会话，按实际字节偏移提交相同的相邻块和短尾块', async () => {
    const peer = new Responder()
    const progress = vi.fn()
    const data = new Uint8Array(size * 2 + 7).fill(173)
    await new UsbResponderClient(peer).filePut(new File([data], 'demo'), 'root/demo', progress)
    expect(peer.types()).toEqual([1, 17, 40, 41, 41, 41, 42])
    expect(peer.sent.map(frame => frame.requestId)).toEqual([1, 2, 3, 4, 5, 6, 7])
    expect(decodeKv(peer.sent[2]!.payload)).toEqual({ path: 'root/demo' })
    for (const [index, { payload }] of peer.sent.slice(3).entries()) {
      const view = new DataView(payload.buffer, payload.byteOffset)
      expect(view.getUint32(0, true)).toBe(3)
      expect(view.getBigUint64(4, true)).toBe(BigInt('0x' + token))
      expect(view.getBigUint64(12, true)).toBe(BigInt(Math.min(index * size, data.length)))
      const bytes = index === 3 ? createHash('sha256').update(data).digest() : data.slice(index * size, (index + 1) * size)
      expect(payload.slice(20)).toEqual(new Uint8Array(bytes))
    }
    expect(progress.mock.calls).toEqual([[size, data.length], [size * 2, data.length], [data.length, data.length]])
  })

  it('空文件也提交全文件摘要，安装包不重建作业目录', async () => {
    const peer = new Responder()
    await new UsbResponderClient(peer).filePut(new File([], 'empty'), 'sd/stage/empty', undefined, { preparedStorage: 'sd' })
    expect(peer.types()).toEqual([1, 40, 42])
    expect(decodeKv(peer.sent[1]!.payload)).toEqual({ path: 'sd/stage/empty', desire_storage: 'sd' })
    const end = peer.sent[2]!.payload
    expect(end.slice(12, 20)).toEqual(new Uint8Array(8))
    expect(end.slice(20)).toEqual(new Uint8Array(createHash('sha256').digest()))
  })

  it('旧设备继续顺序上传，共用传输编号，不重发丢失回执的分块', async () => {
    const peer = new Responder()
    peer.checked = false
    const client = new UsbResponderClient(peer)
    await client.filePut(file, 'file')
    expect(peer.types()).toEqual([1, 10, 11, 12])
    expect(peer.sent.map(frame => frame.requestId)).toEqual([1, 2, 2, 2])
    expect(peer.sent[2]!.payload).toEqual(Uint8Array.of(2, 0, 0, 0, 97, 98, 99))
    expect(peer.sent[3]!.payload).toEqual(Uint8Array.of(2, 0, 0, 0))
    peer.drop = 11
    await expect(client.filePut(file, 'file')).rejects.toThrow('lost ACK')
    expect(peer.types().slice(4)).toEqual([1, 10, 11])
  })

  it.each(['', '0000000000000000', '1234', '0123456789abcdef0', 'fedcba987654321x'])('会话无效时不回退旧协议 %s', async value => {
    const peer = new Responder()
    peer.token = value
    await expect(new UsbResponderClient(peer).filePut(file, 'file')).rejects.toThrow('会话无效')
    expect(peer.types()).toEqual([1, 40])
  })

  it('进度回调中断时仅取消本次会话，保留原始异常', async () => {
    const peer = new Responder()
    peer.reject = 43
    await expect(new UsbResponderClient(peer).filePut(file, 'file', () => {
      throw new Error('progress failed')
    })).rejects.toThrow('progress failed')
    expect(peer.types()).toEqual([1, 40, 41, 43])
    expect(peer.sent[3]!.payload).toEqual(peer.sent[2]!.payload.slice(0, 12))
  })

  it('本机读取不足时取消，目标占用时不开始分块', async () => {
    const peer = new Responder()
    const client = new UsbResponderClient(peer)
    const truncated = new File(['abc'], 'file')
    vi.spyOn(truncated, 'slice').mockReturnValue(new Blob())
    await expect(client.filePut(truncated, 'file')).rejects.toThrow('文件读取不完整')
    expect(peer.types()).toEqual([1, 40, 43])
    peer.reject = 40
    await expect(client.filePut(file, 'file')).rejects.toThrow('上传目标正在使用')
    expect(peer.types().slice(3)).toEqual([1, 40])
  })

  it.each(['failWrite', 'drop', 'reject'] as const)('分块传输出错时停止，不续传或追加取消帧 %s', async mode => {
    const peer = new Responder()
    peer[mode] = 41
    await expect(new UsbResponderClient(peer).filePut(file, 'file')).rejects.toThrow()
    expect(peer.types()).toEqual([1, 40, 41])
  })

  it('提交回执丢失时提示复查，保留设备明确返回的失败原因', async () => {
    const peer = new Responder()
    const client = new UsbResponderClient(peer)
    peer.drop = 42
    await expect(client.filePut(file, 'file')).rejects.toBeInstanceOf(UploadUnconfirmedError)
    expect(peer.types()).toEqual([1, 40, 41, 42])
    peer.drop = undefined
    peer.reject = 42
    await expect(client.filePut(file, 'file')).rejects.toThrow('bad data')
    expect(peer.types().slice(4)).toEqual([1, 40, 41, 42])
  })

  it.each([0, 16])('分块期间续期素材批次，续期失败后取消上传 %i', async code => {
    const peer = new Responder()
    peer.leaseError = code
    const now = vi.spyOn(Date, 'now').mockReturnValue(0)
    try {
      const data = new File([new Uint8Array(size + 1)], 'demo')
      const upload = new UsbResponderClient(peer).filePut(data, 'file', () => now.mockReturnValue(5000), { batch: 'one' })
      if (code) {
        await expect(upload).rejects.toThrow('作业失败')
        expect(peer.types()).toEqual([1, 40, 41, 33, 43])
      } else {
        await upload
        expect(peer.types()).toEqual([1, 40, 41, 33, 41, 42])
      }
      expect(JSON.parse(new TextDecoder().decode(peer.sent[3]!.payload))).toEqual({ action: 'keep', batch: 'one' })
    } finally {
      now.mockRestore()
    }
  })
})
