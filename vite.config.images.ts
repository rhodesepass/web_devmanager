import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

export const images = resolve(process.env.EPASS_IMAGES || fileURLToPath(new URL('../buildroot-next/output/images', import.meta.url)))
export const bridge = resolve(images, 'uopbridge/bridge-srgncity.bin')
export const maintenance = resolve(images, 'u-boot.itb')

export function checkImages () {
  const bin = readFileSync(bridge)
  if (bin.length > 32768 || bin.toString('ascii', 12, 20) !== 'EPBRG001' ||
      bin.toString('ascii', 24, 28) !== 'WEB1') {
    throw new Error('请用 Buildroot 重建支持 WebUSB 入口的共享 uopbridge')
  }
  const fit = readFileSync(maintenance)
  if (!fit.includes('then mstmfinish') || !fit.includes('EPASS-DFU-NEXT')) {
    throw new Error('需要支持 DFU 直达外设桥的 U-Boot FIT')
  }
}
