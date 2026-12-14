/**
 * FIT/FDT 解析与重写（移植自 buildroot/board/rhodesisland/epass/scripts/splashtool.py）。
 *
 * FIT 就是个 FDT，logo 数据以 data 属性内联在 struct block 里。属性值长度一变
 * 后面全得挪，所以把整个 struct block 解析成 token 列表再重新拼，省得手算偏移。
 * 只改属性值，不新增属性名（strings block 原样搬）。
 */

import { gunzipSync } from 'fflate'

/** uboot.env: dtbs slot 是 boot 分区起始的 1MiB（enterdfu_splash 限死在这个范围） */
export const DTBS_SLOT_SIZE = 0x10_00_00
export const NAND_PAGE = 2048
/** bootenv 分区有一整个擦除块，但 loadenvfromddr 只写前 0x6000 字节，后面是残留 */
export const BOOTENV_TEXT_LEN = 0x60_00

const FDT_MAGIC = 0xd0_0d_fe_ed
const FDT_BEGIN_NODE = 1
const FDT_END_NODE = 2
const FDT_PROP = 3
const FDT_NOP = 4
const FDT_END = 9

function align4 (n: number): number {
  return (n + 3) & ~3
}

export type FdtToken
  = | { kind: 'node', name: string }
    | { kind: 'end' }
    | { kind: 'prop', nameOff: number, value: Uint8Array }

export class Fit {
  totalsize: number
  readonly tokens: FdtToken[]
  private readonly offStruct: number
  private readonly offRsvmap: number
  private readonly version: number
  private readonly lastCompVersion: number
  private readonly bootCpuid: number
  private readonly sizeStrings: number
  private readonly preRsvmap: Uint8Array
  private readonly rsvmap: Uint8Array
  private readonly strings: Uint8Array

  constructor (blob: Uint8Array) {
    if (blob.length < 40) {
      throw new Error('数据不足 FDT 头长度')
    }
    const view = new DataView(blob.buffer, blob.byteOffset, blob.byteLength)
    const magic = view.getUint32(0)
    this.totalsize = view.getUint32(4)
    this.offStruct = view.getUint32(8)
    const offStrings = view.getUint32(12)
    this.offRsvmap = view.getUint32(16)
    this.version = view.getUint32(20)
    this.lastCompVersion = view.getUint32(24)
    this.bootCpuid = view.getUint32(28)
    this.sizeStrings = view.getUint32(32)
    const sizeStruct = view.getUint32(36)

    if (magic !== FDT_MAGIC) {
      throw new Error(`不是 FDT/FIT: magic=0x${magic.toString(16).padStart(8, '0')}`)
    }
    if (this.totalsize > blob.length) {
      throw new Error(`FIT 声明 ${this.totalsize} 字节但只有 ${blob.length} 字节可用`)
    }

    this.preRsvmap = blob.slice(40, this.offRsvmap)
    this.rsvmap = blob.slice(this.offRsvmap, this.offStruct)
    this.strings = blob.slice(offStrings, offStrings + this.sizeStrings)
    this.tokens = this.parseStruct(blob.subarray(this.offStruct, this.offStruct + sizeStruct))
  }

  toBytes (): Uint8Array {
    const parts: Uint8Array[] = []
    let structLen = 0
    const push = (bytes: Uint8Array) => {
      parts.push(bytes)
      structLen += bytes.length
    }
    const pushU32 = (...values: number[]) => {
      const buf = new Uint8Array(values.length * 4)
      const view = new DataView(buf.buffer)
      for (const [i, v] of values.entries()) {
        view.setUint32(i * 4, v)
      }
      push(buf)
    }

    for (const t of this.tokens) {
      switch (t.kind) {
        case 'node': {
          pushU32(FDT_BEGIN_NODE)
          const name = new TextEncoder().encode(t.name)
          const padded = new Uint8Array(align4(name.length + 1))
          padded.set(name)
          push(padded)
          break
        }
        case 'end': {
          pushU32(FDT_END_NODE)
          break
        }
        case 'prop': {
          pushU32(FDT_PROP, t.value.length, t.nameOff)
          const padded = new Uint8Array(align4(t.value.length))
          padded.set(t.value)
          push(padded)
          break
        }
      }
    }
    pushU32(FDT_END)

    const offStrings = this.offStruct + structLen
    const total = offStrings + this.sizeStrings
    const out = new Uint8Array(total)
    const header = new DataView(out.buffer, 0, 40)
    header.setUint32(0, FDT_MAGIC)
    header.setUint32(4, total)
    header.setUint32(8, this.offStruct)
    header.setUint32(12, offStrings)
    header.setUint32(16, this.offRsvmap)
    header.setUint32(20, this.version)
    header.setUint32(24, this.lastCompVersion)
    header.setUint32(28, this.bootCpuid)
    header.setUint32(32, this.sizeStrings)
    header.setUint32(36, structLen)

    out.set(this.preRsvmap, 40)
    out.set(this.rsvmap, this.offRsvmap)
    let offset = this.offStruct
    for (const part of parts) {
      out.set(part, offset)
      offset += part.length
    }
    out.set(this.strings, offStrings)
    return out
  }

  propName (nameOff: number): string {
    const end = this.strings.indexOf(0, nameOff)
    return new TextDecoder().decode(this.strings.subarray(nameOff, end))
  }

  /** FIT 的 /images 下一层子节点名 */
  imageNames (): string[] {
    const names: string[] = []
    const stack: string[] = []
    for (const t of this.tokens) {
      if (t.kind === 'node') {
        stack.push(t.name)
        if (stack.length === 3 && stack[1] === 'images') {
          names.push(t.name)
        }
      } else if (t.kind === 'end') {
        stack.pop()
      }
    }
    return names
  }

  /** path 形如 ['images', 'logo-360x640']，返回 token 下标，没有返回 null */
  findProp (path: string[], name: string): number | null {
    const stack: string[] = []
    for (const [i, t] of this.tokens.entries()) {
      if (t.kind === 'node') {
        stack.push(t.name)
      } else if (t.kind === 'end') {
        stack.pop()
      } else if (
        stack.length === path.length + 1
        && path.every((p, j) => stack[j + 1] === p)
        && this.propName(t.nameOff) === name
      ) {
        return i
      }
    }
    return null
  }

  setProp (index: number, value: Uint8Array): void {
    const token = this.tokens[index]
    if (token.kind !== 'prop') {
      throw new Error(`token ${index} 不是属性`)
    }
    token.value = value
  }

  private parseStruct (sb: Uint8Array): FdtToken[] {
    const view = new DataView(sb.buffer, sb.byteOffset, sb.byteLength)
    const tokens: FdtToken[] = []
    let pos = 0
    parse: while (pos < sb.length) {
      const tok = view.getUint32(pos)
      pos += 4
      switch (tok) {
        case FDT_BEGIN_NODE: {
          const end = sb.indexOf(0, pos)
          tokens.push({ kind: 'node', name: new TextDecoder().decode(sb.subarray(pos, end)) })
          pos = align4(end + 1)
          break
        }
        case FDT_END_NODE: {
          tokens.push({ kind: 'end' })
          break
        }
        case FDT_PROP: {
          const plen = view.getUint32(pos)
          const nameOff = view.getUint32(pos + 4)
          pos += 8
          tokens.push({ kind: 'prop', nameOff, value: sb.slice(pos, pos + plen) })
          pos = align4(pos + plen)
          break
        }
        case FDT_NOP: {
          break
        }
        case FDT_END: {
          break parse
        }
        default: {
          throw new Error(`偏移 ${pos - 4} 处遇到未知 FDT token 0x${tok.toString(16)}`)
        }
      }
    }
    return tokens
  }
}

export interface LogoNode {
  node: string
  /** data 属性在 tokens 里的下标 */
  propIndex: number
  width: number
  height: number
  gzBytes: number
  /** gunzip 后长度与节点名分辨率一致（不一致也照样按名字的分辨率替换） */
  rawValid: boolean
}

/**
 * 列出 FIT 里的 logo-<W>x<H> 节点。U-Boot 按节点名选 logo（logosel_<screen>
 * 设 logoname），所以分辨率以名字为准；gunzip 长度只用来做一致性检查。
 */
export function scanLogos (fit: Fit): LogoNode[] {
  const found: LogoNode[] = []
  for (const node of fit.imageNames()) {
    const match = /^logo-(\d+)x(\d+)$/.exec(node)
    if (!match) {
      continue
    }
    const propIndex = fit.findProp(['images', node], 'data')
    if (propIndex == null) {
      continue
    }
    const token = fit.tokens[propIndex]
    if (token.kind !== 'prop') {
      continue
    }
    const width = Number.parseInt(match[1], 10)
    const height = Number.parseInt(match[2], 10)
    let rawValid: boolean
    try {
      rawValid = gunzipSync(token.value).length === width * height * 2
    } catch {
      rawValid = false
    }
    found.push({ node, propIndex, width, height, gzBytes: token.value.length, rawValid })
  }
  return found
}

/**
 * 从 fdt-screen-<screen> overlay 的 srgn,panel-timing 取 scanout 分辨率。
 *
 * U-Boot 的 srgn_splash 扫屏时读的就是这个属性的 hactive/vactive，拿它当权威
 * 来源，主机侧不用再养一张 screen -> 分辨率的表（那种表迟早和 uboot.env 的
 * logosel_* 漂移）。布局: <pclk_khz hact hfp hslen hbp vact vfp vslen vbp>。
 */
export function screenResolution (
  fit: Fit,
  screen: string,
): { width: number, height: number } | null {
  const index = fit.findProp(['images', `fdt-screen-${screen}`], 'data')
  if (index == null) {
    return null
  }
  const token = fit.tokens[index]
  if (token.kind !== 'prop') {
    return null
  }
  const overlay = new Fit(token.value)
  for (const t of overlay.tokens) {
    if (t.kind !== 'prop' || overlay.propName(t.nameOff) !== 'srgn,panel-timing') {
      continue
    }
    const cellCount = Math.floor(t.value.length / 4)
    if (cellCount < 6) {
      return null
    }
    const view = new DataView(t.value.buffer, t.value.byteOffset, t.value.byteLength)
    return { width: view.getUint32(4), height: view.getUint32(20) }
  }
  return null
}

/** 解析 bootenv 分区（env import -t 的纯文本，NUL / 0xFF 之后是残留） */
export function parseBootEnv (blob: Uint8Array): Record<string, string> {
  let end = Math.min(blob.length, BOOTENV_TEXT_LEN)
  for (let i = 0; i < end; i++) {
    if (blob[i] === 0 || blob[i] === 0xff) {
      end = i
      break
    }
  }
  const text = new TextDecoder('utf-8', { fatal: false }).decode(blob.subarray(0, end))
  const env: Record<string, string> = {}
  for (const line of text.split('\n')) {
    const eq = line.indexOf('=')
    if (eq > 0) {
      env[line.slice(0, eq).trim()] = line.slice(eq + 1).trim()
    }
  }
  return env
}
