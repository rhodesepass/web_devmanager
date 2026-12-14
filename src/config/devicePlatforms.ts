import type { KvMap } from '@/protocol'

export type DevicePlatform = 'f1c' | 'next' | 'unknown'

export function getDevicePlatform (devInfo: KvMap | null): DevicePlatform {
  if (devInfo?.platform === 'srgncity' && devInfo.arch === 'riscv64') {
    return 'next'
  }
  const model = devInfo?.model
  if (/^ArkEPass(?:-P)? (?:Generic|v\d+\.\d+)$/.test(model ?? '')) {
    return 'f1c'
  }
  return 'unknown'
}
