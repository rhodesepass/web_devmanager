import { afterEach, expect, it, vi } from 'vitest'
import { MsgType } from '@/protocol'
import { UsbTransport } from './transport'

vi.mock('@/protocol/debug', () => ({ logUsbProtocolFrame: vi.fn() }))

afterEach(() => vi.unstubAllGlobals())

it.each(['read', 'tail'])('USB 收发中断后阻止排队的清理命令写入旧端点 %s', async mode => {
  const transferOut = vi.fn(async (_ep: number, bytes: Uint8Array) => ({
    status: 'ok', bytesWritten: bytes.length === 1 ? 0 : bytes.length,
  }))
  const device = {
    vendorId: 1, productId: 2, opened: true, open: vi.fn(), claimInterface: vi.fn(),
    configuration: { configurationValue: 1, interfaces: [] },
    transferOut, transferIn: vi.fn().mockRejectedValue(new Error('read interrupted')),
  } as unknown as USBDevice
  vi.stubGlobal('navigator', { usb: { addEventListener: vi.fn() } })
  const transport = new UsbTransport()
  const lost = vi.fn()
  transport.onDisconnect(lost)
  await transport.connect(1, 2, undefined, device)
  expect(transport.isConnected).toBe(true)
  if (mode === 'read') {
    await transport.sendFrame(MsgType.HELLO)
    await expect(transport.recvFrame()).rejects.toThrow('read interrupted')
  } else {
    await expect(transport.sendFrame(MsgType.PUT_CHUNK_V2, new Uint8Array(40))).rejects.toThrow('write failed')
  }
  expect(transport.isConnected).toBe(false)
  expect(lost).toHaveBeenCalledOnce()
  await expect(transport.sendFrame(MsgType.PACKAGE_MANAGE)).rejects.toThrow('设备已断开')
  expect(transferOut).toHaveBeenCalledTimes(mode === 'read' ? 1 : 2)
})
