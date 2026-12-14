import type { DeviceClient } from '@/device/types'
import { computed, ref } from 'vue'
import { getDevicePlatform } from '@/config/devicePlatforms'
import { useDevice } from './useDevice'
import { useNotifications } from './useNotifications'
import { useTransferLock } from './useTransferLock'

export function useNext () {
  const { client, devInfo } = useDevice()
  const device = computed(() => getDevicePlatform(devInfo.value) === 'next' ? client.value : null)
  const { notify } = useNotifications()
  const lock = useTransferLock()
  const busy = ref(false)
  const error = ref('')
  async function task (work: (c: DeviceClient) => Promise<void>, title = '') {
    const c = device.value
    if (!c || busy.value || lock.active.value) {
      return
    }
    busy.value = true
    error.value = ''
    if (title) {
      lock.begin(title)
    }
    try {
      await work(c)
      if (device.value === c && title) {
        notify(title + '完成', 'success')
      }
    } catch (error_) {
      error.value = error_ instanceof Error ? error_.message : String(error_)
      notify(error.value, 'error')
    } finally {
      if (title) {
        lock.end()
      }
      busy.value = false
    }
  }
  return { device, devInfo, busy, task, lock, notify, error }
}
