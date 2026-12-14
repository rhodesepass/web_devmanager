import { beforeEach, describe, expect, it, vi } from 'vitest'

const calls = vi.hoisted(() => ({
  usbConnect: vi.fn(), usbDisconnect: vi.fn(), usbHello: vi.fn(), usbInfo: vi.fn(),
  usbExec: vi.fn(),
  notify: vi.fn(), lostUsb: null as (() => void) | null,
}))

vi.mock('@/usb', () => ({
  DEFAULT_VID: 0x1d_6b, DEFAULT_PID: 0x02_03,
  UsbTransport: class {
    deviceInfo = { vendorId: 0x1d_6b, productId: 0x02_03, serialNumber: 'legacy-f1c' }
    connect = calls.usbConnect
    disconnect = calls.usbDisconnect
    onDisconnect (callback: () => void) {
      calls.lostUsb = callback
    }
  },
  UsbResponderClient: class {
    hello = calls.usbHello
    devinfo = calls.usbInfo
    commandExec = calls.usbExec
  },
}))
vi.mock('./useNotifications', () => ({ useNotifications: () => ({ notify: calls.notify }) }))

beforeEach(() => {
  vi.resetModules()
  vi.clearAllMocks()
  calls.usbConnect.mockResolvedValue(undefined)
  calls.usbDisconnect.mockResolvedValue(undefined)
  calls.usbHello.mockResolvedValue({})
  calls.usbInfo.mockResolvedValue({ model: 'ArkEPassNext', platform: 'srgncity', arch: 'riscv64' })
  calls.usbExec.mockResolvedValue({ exitCode: 0, timedOut: false })
})

describe('shared device connection', () => {
  it('rejects a shared VID/PID without the correct platform before offering time', async () => {
    const { useDevice } = await import('./useDevice')
    calls.usbInfo.mockResolvedValueOnce({ model: 'ArkEPass v0.6' })
    await expect(useDevice().connect()).rejects.toThrow('srgncity')
    expect(calls.usbExec).not.toHaveBeenCalled()
    expect(calls.usbDisconnect).toHaveBeenCalledOnce()
  })

  it('offers the browser clock on a Next USB connection', async () => {
    const { useDevice } = await import('./useDevice')
    const state = useDevice()
    await state.connect()
    expect(calls.usbExec).toHaveBeenCalledWith(expect.stringMatching(/^epnbmc control 'time \d{10} -?\d+'$/))
    await state.disconnect()
  })

  it('releases the interface if the device cannot be identified', async () => {
    const { useDevice } = await import('./useDevice')
    calls.usbInfo.mockRejectedValueOnce(new Error('DEVINFO unsupported'))
    await expect(useDevice().connect()).rejects.toThrow('DEVINFO')
    expect(useDevice().connected.value).toBe(false)
    expect(calls.usbDisconnect).toHaveBeenCalledOnce()
  })

  it('does not offer F1C flashing to a connected NEXT USB device', async () => {
    const { useDevice, supportsDeviceRoute } = await import('./useDevice')
    const state = useDevice()
    await state.connect()
    expect(supportsDeviceRoute('/files')).toBe(true)
    expect(supportsDeviceRoute('/terminal')).toBe(true)
    expect(supportsDeviceRoute('/flash')).toBe(false)
    expect(supportsDeviceRoute('/bootlogo')).toBe(false)
    expect(supportsDeviceRoute('/repro')).toBe(false)
  })
})
