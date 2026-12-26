import type { CommandResult, KvMap, MsgType } from '@/protocol'
import type { UploadOptions } from '@/usb/client'

export interface DeviceCapabilities {
  transport: 'usb'
  shell: boolean
  reloadAssets: boolean
}

export interface DeviceClient {
  readonly capabilities: DeviceCapabilities
  exchange: (type: MsgType, text: string) => Promise<string>
  hello: () => Promise<KvMap>
  devinfo: () => Promise<KvMap>
  fileList: (path: string) => Promise<{ files: string[], dirs: string[] }>
  fileStat: (path: string) => Promise<KvMap>
  filePut: (file: File, remotePath: string, onProgress?: (sent: number, total: number) => void, options?: UploadOptions) => Promise<void>
  fileGet: (remotePath: string, onProgress?: (got: number, total: number) => void) => Promise<Uint8Array>
  fileDelete: (path: string) => Promise<void>
  fileRename: (from: string, to: string) => Promise<void>
  dirMkdir: (path: string, parents?: boolean) => Promise<void>
  commandExec: (command: string, options?: { timeoutMs?: number, maxStdout?: number, maxStderr?: number }) => Promise<CommandResult>
  reloadAssets: () => Promise<void>
}
