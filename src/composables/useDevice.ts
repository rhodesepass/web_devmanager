import type { DeviceClient } from '@/device/types'
import type { KvMap } from '@/protocol'
import { computed, ref, shallowRef } from 'vue'
import { getDevicePlatform } from '@/config/devicePlatforms'
import { UsbDeviceClient } from '@/device/usb'
import { DEFAULT_PID, DEFAULT_VID, UsbTransport } from '@/usb'
import { isWebUsbSupported } from '@/utils/browser'
import { useNotifications } from './useNotifications'

const connected = ref(false)
const client = shallowRef<DeviceClient | null>(null)
const transport = shallowRef<UsbTransport | null>(null)
const deviceInfo = ref<{ vendorId: number, productId: number, serialNumber: string } | null>(null)
const devInfo = ref<KvMap | null>(null)
const connecting = ref(false)
const usbSupported = ref(isWebUsbSupported())
const isSupported = computed(() => usbSupported.value)
const connectionKind = computed(() => client.value?.capabilities.transport ?? null)
let connectionEpoch = 0
let pendingUsb: UsbTransport | null = null

export function supportsDeviceRoute (path: string): boolean {
  return !/^\/(flash|bootlogo|repro|apps)(\/|$)/.test(path)
}

export function useDevice () {
  const { notify } = useNotifications()

  function clear () {
    connected.value = false
    client.value = null
    deviceInfo.value = null
    devInfo.value = null
    transport.value = null
  }

  async function disconnect () {
    const epoch = ++connectionEpoch
    connecting.value = true
    const transports = new Set([transport.value, pendingUsb])
    clear()
    pendingUsb = null
    try {
      await Promise.allSettled([...transports].filter(t => t !== null).map(t => t.disconnect()))
    } finally {
      if (epoch === connectionEpoch) {
        connecting.value = false
      }
    }
  }

  async function connect (vid = DEFAULT_VID, pid = DEFAULT_PID, authorized?: USBDevice) {
    if (connecting.value) {
      return
    }
    if (connected.value) {
      await disconnect()
    }
    const epoch = ++connectionEpoch
    connecting.value = true
    let tp: UsbTransport | null = null
    try {
      tp = new UsbTransport()
      pendingUsb = tp
      const currentTransport = tp
      tp.onDisconnect(() => {
        if (transport.value !== currentTransport) {
          return
        }
        clear()
        void currentTransport.disconnect()
        notify('设备已断开', 'warning')
      })
      await tp.connect(vid, pid, undefined, authorized)
      if (epoch !== connectionEpoch) {
        await tp.disconnect()
        return
      }
      const next = new UsbDeviceClient(tp)
      await next.hello()
      const info = await next.devinfo()
      if (getDevicePlatform(info) !== 'next') {
        throw new Error('请选择 srgncity 平台的 ePass Next 管理接口')
      }
      if (epoch !== connectionEpoch) {
        await tp.disconnect()
        return
      }
      transport.value = tp
      deviceInfo.value = tp.deviceInfo
      client.value = next
      devInfo.value = info
      connected.value = true
      notify('USB 设备已连接', 'success')
      void next.syncTime().catch(error => {
        if (client.value === next) {
          console.warn('设备自动校时失败', error)
        }
      })
    } catch (error) {
      await tp?.disconnect().catch(() => {})
      if (epoch !== connectionEpoch) {
        return
      }
      clear()
      notify(`USB 连接失败：${error instanceof Error ? error.message : error}`, 'error')
      throw error
    } finally {
      if (epoch === connectionEpoch) {
        pendingUsb = null
        connecting.value = false
      }
    }
  }

  async function refreshDevInfo () {
    const current = client.value
    if (!current) {
      return
    }
    const info = await current.devinfo()
    if (client.value === current) {
      devInfo.value = info
    }
  }

  return { connected, client, deviceInfo, devInfo, isSupported, usbSupported,
    connecting, connectionKind, connect, disconnect, refreshDevInfo }
}
