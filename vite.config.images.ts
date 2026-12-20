import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

export const images = resolve(process.env.EPASS_IMAGES || fileURLToPath(new URL('../buildroot-next/output/images', import.meta.url)))
export const bridge = resolve(images, 'uopbridge/bridge-srgncity.bin')

export function checkImages () {
  const bin = readFileSync(bridge)
  if (bin.length > 32768 || bin.toString('ascii', 12, 20) !== 'EPBRG001' ||
      bin.toString('ascii', 24, 28) !== 'WEB1') {
    throw new Error('请用 Buildroot 重建支持 WebUSB 入口的共享 uopbridge')
  }
  const descriptor = bin.indexOf(Buffer.from('1201000200000040861a1080', 'hex'))
  if (descriptor < 0 || bin.readUInt16LE(descriptor + 12) < 0x0220 ||
      !bin.includes(Buffer.from('MSFT100', 'utf16le')) || !bin.includes('WINUSB') ||
      !bin.includes(Buffer.from('DeviceInterfaceGUIDs\0', 'utf16le'))) {
    throw new Error('Web Bridge 缺少 WinUSB 描述符，请运行 make uopbridge-rebuild')
  }
}
