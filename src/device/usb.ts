import type { DeviceClient } from './types'
import { UsbResponderClient } from '@/usb'
import { automaticTimeCommand } from './clock'

export class UsbDeviceClient extends UsbResponderClient implements DeviceClient {
  readonly capabilities = { transport: 'usb', shell: true, reloadAssets: true } as const

  async syncTime (): Promise<void> {
    const result = await this.commandExec(`epnbmc control '${automaticTimeCommand()}'`)
    if (result.exitCode !== 0 || result.timedOut) {
      throw new Error('设备自动校时失败')
    }
  }

  async reloadAssets (): Promise<void> {
    const result = await this.commandExec('epassctl prts reload_assets')
    if (result.exitCode !== 0 || result.timedOut) {
      throw new Error(new TextDecoder().decode(result.stderr).trim() || '设备刷新素材失败')
    }
  }
}
