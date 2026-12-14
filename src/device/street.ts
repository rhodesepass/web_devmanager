import type { DeviceClient } from './types'
import { deflateSync, inflateSync } from 'fflate'
import { badges } from './badges'
import { bmc, from64, hex, to64, utf8 } from './next'

export interface Card { id: string, name: string, bio: string, icon: Uint8Array }
export interface PassState { enabled: boolean, confirmed: boolean, configured: boolean, mode: 'auto' | 'awake', rf: string, unread: number, peer_id: string }
export function unhex (s: string, n: number) {
  if (s.length !== 2 * n || !/^[a-f\d]+$/i.test(s)) {
    throw new Error('字节格式无效')
  }
  return Uint8Array.from(s.match(/../g)!, v => Number.parseInt(v, 16))
}
function crc (frame: Uint8Array) {
  let v = 65_535
  for (const b of frame.subarray(0, -2)) {
    v ^= b << 8
    for (let i = 0; i < 8; i++) {
      v = ((v << 1) ^ (v & 32_768 ? 0x10_21 : 0)) & 65_535
    }
  }
  return v
}
export function encodeCard (card: Card) {
  const name = utf8.encode(card.name), bio = utf8.encode(card.bio)
  const custom = card.icon.length === 264
  if (!custom && card.icon.length !== 2 || !card.name.trim() || name.length > 48 || bio.length > (custom ? 153 : 240)
    || /[\u0000-\u001F\u007F-\u009F]/.test(card.name + card.bio) || /^0+$/.test(card.id)) {
    throw new Error('请检查昵称、签名、匿名 ID 和徽章')
  }
  const raw = Uint8Array.of(Number(custom), name.length, bio.length, ...name, ...bio, ...card.icon)
  const packed = deflateSync(raw, { level: 9 })
  const use = packed.length < raw.length
  const frame = Uint8Array.of(2, use ? 2 : 0, ...unhex(card.id, 8), ...(use ? packed : raw), 0, 0)
  if (frame.length > 480) {
    throw new Error('名片超过 480 字节')
  }
  new DataView(frame.buffer).setUint16(frame.length - 2, crc(frame), true)
  return frame
}
export function decodeCard (frame: Uint8Array): Card {
  if (frame.length < 14 || frame.length > 480 || frame[0] !== 2 || frame[1]! > 3
    || crc(frame) !== (frame.at(-2)! | frame.at(-1)! << 8)) {
    throw new Error('名片校验失败')
  }
  const body = frame.slice(10, -2)
  const raw = frame[1]! & 2 ? inflateSync(body, { out: new Uint8Array(469) }) : body
  const n = raw[1]!, b = raw[2]!
  if (raw[0]! > 1 || n < 1 || n > 48 || b > (raw[0] ? 153 : 240) || raw.length !== 3 + n + b + (raw[0] ? 264 : 2)) {
    throw new Error('名片格式无效')
  }
  const decoder = new TextDecoder('utf-8', { fatal: true })
  return { id: hex(frame.slice(2, 10)), name: decoder.decode(raw.slice(3, 3 + n)), bio: decoder.decode(raw.slice(3 + n, 3 + n + b)), icon: raw.slice(3 + n + b) }
}
export async function readCard (c: DeviceClient) {
  let total = 0, pos = 0
  const data = new Uint8Array(480)
  do {
    const [n, value] = (await bmc(c, 'ble-pass-read ' + pos)).split(' ')
    const part = from64(value!)
    if (!Number.isInteger(Number(n)) || Number(n) > 480 || Number(n) < 14 || total && total !== Number(n)
      || part.length === 0 || part.length > 108 || pos + part.length > Number(n)) {
      throw new Error('名片分块无效')
    }
    total = Number(n)
    data.set(part, pos)
    pos += part.length
  } while (pos < total)
  return data.slice(0, total)
}
export async function writeCard (c: DeviceClient, card: Card) {
  const frame = encodeCard(card)
  for (let i = 0; i < frame.length; i += 108) {
    const chunk = frame.slice(i, i + 108)
    const result = JSON.parse(await bmc(c, `ble-pass-put ${i} b64:${to64(chunk)}`))
    if (result.staged !== i + chunk.length) {
      throw new Error('名片暂存失败')
    }
  }
  const status: PassState = JSON.parse(await bmc(c, 'ble-pass-commit ' + frame.length))
  if (!status.configured || status.peer_id !== card.id || hex(await readCard(c)) !== hex(frame)) {
    throw new Error('名片回读不一致')
  }
  return status
}
export function badgeData (icon: Uint8Array) {
  if (icon.length === 264) {
    return icon
  }
  const preset = badges[icon[0]! + 256 * icon[1]!]
  if (!preset) {
    throw new Error('未知的预设徽章')
  }
  return from64(preset[1])
}
export function colors (icon: Uint8Array) {
  return Array.from({ length: 4 }, (_, i) => {
    const color = icon[2 * i]! | (icon[2 * i + 1]! << 8)
    return '#' + hex(Uint8Array.of(Math.round((color >> 11) * 255 / 31), Math.round((color >> 5 & 63) * 255 / 63), Math.round((color & 31) * 255 / 31)))
  })
}
export function paint (canvas: HTMLCanvasElement, icon: Uint8Array) {
  const ctx = canvas.getContext('2d')!
  const raw = badgeData(icon)
  const pal = colors(raw)
  for (let i = 0; i < 1024; i++) {
    ctx.fillStyle = pal[pixel(raw, i)]!
    ctx.fillRect(i % 32, i >> 5, 1, 1)
  }
}
export function preview (icon: Uint8Array) {
  const canvas = document.createElement('canvas')
  canvas.width = canvas.height = 32
  paint(canvas, icon)
  return canvas.toDataURL()
}
export function pixel (raw: Uint8Array, i: number) {
  return raw[8 + (i >> 2)]! >> (6 - 2 * (i & 3)) & 3
}
export function put (raw: Uint8Array, i: number, v: number) {
  const b = 8 + (i >> 2), shift = 6 - 2 * (i & 3)
  raw[b] = raw[b]! & ~(3 << shift) | v << shift
}
export function encounters (text: string) {
  const rows = new Map<string, { card: Card, ts: number, count: number, rssi: number }>()
  for (const line of text.split('\n')) {
    if (!line) {
      continue
    }
    try {
      const obj = JSON.parse(line)
      const id = obj.peer_id
      unhex(id, 8)
      if (rows.has(id) && rows.get(id)!.ts > obj.ts) {
        continue
      }
      const icon = new Uint8Array(obj.icon_kind === 1 ? 264 : 2)
      const view = new DataView(icon.buffer)
      if (icon.length === 264) {
        for (let i = 0; i < 4; i++) {
          view.setUint16(i * 2, obj.palette[i], true)
        }
        icon.set(unhex(obj.pixels, 256), 8)
      } else {
        view.setUint16(0, obj.preset_id, true)
      }
      badgeData(icon)
      rows.set(id, { card: { id, name: obj.name, bio: obj.bio, icon }, ts: obj.ts, count: obj.count || 1, rssi: obj.rssi })
    } catch {
      continue
    }
  }
  return [...rows.values()].sort((a, b) => b.ts - a.ts).slice(0, 64)
}
