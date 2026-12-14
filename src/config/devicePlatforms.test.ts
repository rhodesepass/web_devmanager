import { describe, expect, it } from 'vitest'
import { getDevicePlatform } from './devicePlatforms'

describe('device application platforms', () => {
  it.each(['ArkEPass Generic', 'ArkEPass v0.1', 'ArkEPass v0.6', 'ArkEPass-P v0.1'])(
    'recognizes the F1C device-tree model %s', model => {
      expect(getDevicePlatform({ model })).toBe('f1c')
    },
  )

  it('uses the platform and arch even when the model has been customized', () => {
    expect(getDevicePlatform({ model: 'ArkEPassNext', platform: 'srgncity', arch: 'riscv64' })).toBe('next')
    expect(getDevicePlatform({ model: 'Arknights ePass Next R0.5 (D1s)' })).toBe('unknown')
  })

  it.each([undefined, '', 'D1s', 'unrelated next device', 'Sipeed Lichee Nano', 'ArkEPass v0.6 other'])(
    'does not select an application library for %s', model => {
      expect(getDevicePlatform(model === undefined ? null : { model })).toBe('unknown')
    },
  )
})
