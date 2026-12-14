import type { DeviceClient } from './types'
import { gunzipSync, zipSync } from 'fflate'
import { describe, expect, it, vi } from 'vitest'
import { MsgType } from '@/protocol'
import { parseManagerVersion } from '@/utils/androidManager'
import { extractMaterialFromZip } from '@/utils/zipMaterial'
import { badges } from './badges'
import { inspectPackage } from './eppk'
import { mailbox, nextDfuInterface, parseSystem, serial, verify, writeDfu } from './firmware'
import { logo } from './logo'
import { from64, hex, poll, quote, relative, to64, utf8 } from './next'
import { appIntent, capturePair, pairLink, takePair } from './pair'
import { configureNetwork, settings, settingsPacket } from './settings'
import { badgeData, decodeCard, encodeCard, encounters, pixel, put, writeCard } from './street'

describe('USB 设置和路径', () => {
  it('matches a captured EFS1 settings request and validates the returned field', async () => {
    expect(settingsPacket()).toBe('KQAAAAEAAAAAAAAARUZTMQEAEwABAAAAAAAAAAAAAAAAAAAAAAAAAAEAAAAv')
    const packet = from64(settingsPacket([4, 2]))
    expect(packet.slice(-2)).toEqual(Uint8Array.of(4, 2))
    const c = { commandExec: vi.fn().mockResolvedValue({ exitCode: 0, stdout: utf8.encode('MAAAAAEAAAAAAAAARUZTMQEAEwABAAAAAAAAAAAAAAAAAAAACAAAAAAAAAAFAAAAAAIBAQ==') }) } as unknown as DeviceClient
    expect((await settings(c)).values).toEqual([5, 0, 0, 0, 0, 2, 1, 1])
    await expect(settings(c, [0, 5])).resolves.toBeDefined()
    await expect(settings(c, [0, 6])).rejects.toThrow('回读')
    await expect(settings(c, [0, 0])).rejects.toThrow('范围')
  })
  it('does not send invalid network credentials', async () => {
    const c = { commandExec: vi.fn() } as unknown as DeviceClient
    await expect(configureNetwork(c, 'a', '123')).rejects.toThrow('密码')
    await expect(configureNetwork(c, '界'.repeat(11), '')).rejects.toThrow('网络名')
    expect(c.commandExec).not.toHaveBeenCalled()
  })
  it('quotes names as one word and rejects path traversal', () => {
    expect(quote('a\'b')).toBe(String.raw`'a'\''b'`)
    expect(relative('/assets/one/icon.jpg')).toBe('assets/one/icon.jpg')
    for (const path of ['../root', '/app/../x', '//root', String.raw`/x\test`, '/x//y', '/']) {
      expect(() => relative(path)).toThrow()
    }
  })
  it('does not accept incomplete job replies', async () => {
    const c = { exchange: async () => '{}' } as unknown as DeviceClient
    await expect(poll(c, MsgType.PACKAGE_MANAGE, 'a'.repeat(32))).rejects.toThrow('状态')
  })
})
describe('擦身通信', () => {
  const card = { id: 'dcba1234dcba1234', name: '罗德岛', bio: '通行证', icon: Uint8Array.of(3, 0) }
  it('encodes the 24 preset icons and preserves raw preset codes', () => {
    expect(badges).toHaveLength(24)
    for (let i = 0; i < 24; i++) {
      const item = { ...card, icon: Uint8Array.of(i, 0) }
      expect(badgeData(item.icon)).toHaveLength(264)
      expect(decodeCard(encodeCard(item))).toEqual(item)
    }
  })
  it('uses high bits for the first pixel and does not touch adjacent pixels', () => {
    const raw = new Uint8Array(264)
    for (let i = 0; i < 4; i++) {
      put(raw, i, i)
    }
    expect(raw[8]).toBe(0x1b)
    put(raw, 1023, 2)
    expect(pixel(raw, 1023)).toBe(2)
    expect(pixel(raw, 1022)).toBe(0)
  })
  it('checks UTF-8 limits and CRC before accepting a card', () => {
    const custom = { ...card, name: '字'.repeat(16), bio: '字'.repeat(51), icon: badgeData(card.icon) }
    const frame = encodeCard(custom)
    expect(decodeCard(frame)).toEqual(custom)
    expect(() => encodeCard({ ...custom, bio: custom.bio + 'a' })).toThrow()
    frame[8]! ^= 1
    expect(() => decodeCard(frame)).toThrow('校验')
  })
  it('splits writes and reads into 108 byte chunks and verifies the whole card', async () => {
    let data = new Uint8Array()
    const c = { commandExec: async (cmd: string) => {
      const request = cmd.split('\'')[1]!
      const [,n, value] = request.split(' ')
      const pos = Number(n)
      let response: string
      if (request.startsWith('ble-pass-put ')) {
        expect(data.length).toBe(pos)
        const bytes = from64(value!.slice(4))
        expect(bytes.length).toBeLessThanOrEqual(108)
        data = Uint8Array.of(...data, ...bytes)
        response = JSON.stringify({ staged: data.length })
      } else if (request.startsWith('ble-pass-read ')) {
        response = data.length + ' ' + to64(data.slice(pos, pos + 108))
      } else {
        expect(request).toBe('ble-pass-commit ' + data.length)
        response = JSON.stringify({ configured: true, peer_id: card.id })
      }
      return { exitCode: 0, stdout: utf8.encode(response) }
    } } as unknown as DeviceClient
    await writeCard(c, { ...card, icon: badgeData(card.icon) })
    expect(data.length).toBeGreaterThan(108)
  })
  it('only keeps the most recent encounter per anonymous ID', () => {
    const line = (ts: number) => JSON.stringify({ peer_id: card.id, name: 'a', preset_id: 3, ts })
    expect(encounters([line(1), line(5), 'bad', line(2)].join('\n')).map(x => x.ts)).toEqual([5])
  })
})
describe('格式与刷写边界', () => {
  it('generates an opaque C8 palette with 480 × 480 indices within budget', () => {
    const rgba = new Uint8ClampedArray(480 * 480 * 4)
    for (let i = 0; i < rgba.length; i++) {
      rgba[i] = (i * 127 + i % 91) % 256
    }
    const result = logo(rgba, 4096)
    const raw = gunzipSync(result.data)
    expect(result.data.length).toBeLessThanOrEqual(4096)
    expect(raw).toHaveLength(231_424)
    for (let i = 3; i < 1024; i += 4) {
      expect(raw[i]).toBe(255)
    }
    expect(() => logo(rgba, 0)).toThrow()
  })
  it('keeps unselected image sizes zero and never sets erase flags', () => {
    expect(hex(mailbox([0, 1024, 65_536]))).toBe('4d6f7374696d615f01085549000000000004000000000100')
    expect(mailbox([1, 2, 3], true)[9]).toBe(12)
  })
  it('requires the selected board and matching DFU serial', async () => {
    expect(serial(Uint8Array.from({ length: 16 }, (_, i) => i))).toBe('EP-03020100070605040b0a09080f0e0d0c')
    expect(() => serial(new Uint8Array(16))).toThrow()
    const open = vi.fn()
    const d = { vendorId: 0x1f_3a, productId: 0x10_10, serialNumber: 'other', open } as unknown as USBDevice
    await expect(writeDfu(d, 'wanted', null!, ['boot'], vi.fn())).rejects.toThrow('不一致')
    expect(open).not.toHaveBeenCalled()
    const c = { devinfo: async () => ({ platform: 'srgncity', arch: 'arm' }) } as unknown as DeviceClient
    await expect(verify(c, 'wanted', null!, ['boot'], vi.fn())).rejects.toThrow('riscv64')
  })
  it('matches Chrome DFU alts with null names using the raw USB strings and rejects ambiguous layouts', async () => {
    const strings = ['opensbi', 'boot', 'rootfs']
    const alternates = strings.map((_, alternateSetting) => ({
      alternateSetting, interfaceClass: 254, interfaceSubclass: 1, interfaceName: null as string | null,
    }))
    const config = Uint8Array.of(9, 2, 36, 0, 1, 1, 0, 128, 50,
      ...alternates.flatMap((_, i) => [9, 4, 0, i, 0, 254, 1, 2, i + 5]))
    const device = {
      configuration: { interfaces: [{ interfaceNumber: 0, alternates }] },
      async controlTransferIn ({ value }: USBControlTransferParameters, length: number) {
        const name = strings[(value & 255) - 5] ?? ''
        const descriptor = value === 512
          ? config
          : Uint8Array.of(2 + 2 * name.length, 3,
              ...Array.from(name).flatMap(c => [c.codePointAt(0)!, 0]))
        return { status: 'ok', data: new DataView(descriptor.slice(0, length).buffer) }
      },
    } as unknown as USBDevice
    await expect(nextDfuInterface(device)).resolves.toBe(0)
    alternates[1]!.interfaceName = 'rootfs'
    await expect(nextDfuInterface(device)).rejects.toThrow('分区布局')
    alternates[1]!.interfaceName = null
    strings[1] = ''
    await expect(nextDfuInterface(device)).rejects.toThrow('分区布局')
    strings[1] = 'rootfs'
    strings[2] = 'boot'
    await expect(nextDfuInterface(device)).rejects.toThrow('分区布局')
  })
  it('rejects a corrupt package or release before USB operations', async () => {
    await expect(inspectPackage(new File(['ADB.pckg'], 'broken.eppk'))).rejects.toThrow()
    await expect(parseSystem(new Blob(['{}']))).rejects.toThrow()
  })
  it('preserves nested paths in material packages with and without a wrapper folder', async () => {
    for (const prefix of ['', 'folder/']) {
      const file = zipSync({ [prefix + 'epconfig.json']: utf8.encode('{"version":2,"uuid":"u"}'), [prefix + 'media/loop.mp4']: Uint8Array.of(0) })
      const result = await extractMaterialFromZip(new Uint8Array(file) as unknown as Blob)
      expect(result.files.map(f => f.name)).toEqual(['epconfig.json', 'media/loop.mp4'])
    }
  })
})

describe('手机二维码', () => {
  const ticket = 'AAECAwQFBgcICQoLDA0ODw'
  const link = '#v=1&mode=ble&id=020000001234&ticket=' + ticket
  it('accepts BLE and local casting codes on the new host', () => {
    expect(pairLink(link)?.href).toContain('intent://epnext.iccmc.cc/pair#v=1')
    const sta = link.replace('ble', 'sta') + '&url=http%3A%2F%2F192.168.1.100'
    expect(pairLink(sta)?.mode).toBe('sta')
    expect(pairLink(sta.replace('sta', 'ap') + '&ssid=epass&psk=password')?.mode).toBe('ap')
  })
  it('keeps tickets and network names out of Android fallback URLs', () => {
    const hotspot = link.replace('ble', 'ap') + '&url=http%3A%2F%2F192.168.4.1&ssid=Next~1&psk=pass%23word'
    for (const intent of [appIntent, pairLink(link)!.href, pairLink(hotspot)!.href]) {
      const fallback = decodeURIComponent(intent.split('S.browser_fallback_url=')[1]!.split(';')[0]!)
      expect(fallback).toMatch(/^https:\/\/epnext\.iccmc\.cc\/(?:app|pair)#install$/)
      expect(intent).toContain('package=cc.iccmc.epassnext.manager;')
    }
    expect(pairLink(hotspot + '%FA')).toBeUndefined()
    expect(pairLink(link + '&')).toBeUndefined()
  })
  it('rejects malformed, external, or conflicting codes', () => {
    for (const invalid of [link + '&id=a', link + '#Intent', link + '&psk=12345678', link.replace('ble', 'sta') + '&url=https%3A%2F%2Fexample.com', link.replace(ticket, 'abc')]) {
      expect(pairLink(invalid)).toBeUndefined()
    }
  })
})

it('clears the pairing fragment before Vue Router snapshots the URL and consumes it once', () => {
  const replaceState = vi.fn()
  vi.stubGlobal('location', { pathname: '/pair', hash: '#v=1&mode=ble&id=020000001234&ticket=AAECAwQFBgcICQoLDA0ODw' })
  vi.stubGlobal('history', { state: null, replaceState })
  try {
    capturePair()
    expect(replaceState).toHaveBeenCalledWith(null, '', '/pair')
    expect(takePair()?.mode).toBe('ble')
    expect(takePair()).toBeUndefined()
  } finally {
    vi.unstubAllGlobals()
  }
})

it('checks the manager package and version before linking to an APK', () => {
  const release = {
    applicationId: 'cc.iccmc.epassnext.manager', versionCode: 2, versionName: '0.1.1',
    apkUrl: 'https://epmanifest.iccmc.cc/android/ePass-Next-0.1.1.apk',
    bytes: 2048, sha256: 'a'.repeat(64),
  }
  expect(parseManagerVersion(release).apkUrl).toBe(release.apkUrl)
  expect(() => parseManagerVersion({ ...release, applicationId: 'cc.iccmc.epassmanager' })).toThrow()
  expect(() => parseManagerVersion({ ...release, apkUrl: 'https://example.org/other.apk' })).toThrow()
  expect(() => parseManagerVersion({ ...release, versionName: '0.1.2' })).toThrow()
})
