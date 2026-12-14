import { gunzipSync, gzipSync } from 'fflate'
import { describe, expect, it } from 'vitest'
import { Fit, parseBootEnv, scanLogos, screenResolution } from './fit'
import { toRgb565le } from './logo'

// ---------------------------------------------------------------------------
// 测试用最小 FDT 构造器（布局: header + rsvmap + struct + strings）
// ---------------------------------------------------------------------------

const FDT_MAGIC = 0xd0_0d_fe_ed
const FDT_BEGIN_NODE = 1
const FDT_END_NODE = 2
const FDT_PROP = 3
const FDT_END = 9

interface TestNode {
  name: string
  props?: Array<[string, Uint8Array]>
  children?: TestNode[]
}

function be32 (...values: number[]): Uint8Array {
  const out = new Uint8Array(values.length * 4)
  const view = new DataView(out.buffer)
  for (const [i, v] of values.entries()) {
    view.setUint32(i * 4, v)
  }
  return out
}

function concat (...parts: Uint8Array[]): Uint8Array {
  const out = new Uint8Array(parts.reduce((sum, p) => sum + p.length, 0))
  let offset = 0
  for (const part of parts) {
    out.set(part, offset)
    offset += part.length
  }
  return out
}

function pad4 (bytes: Uint8Array): Uint8Array {
  const padded = new Uint8Array((bytes.length + 3) & ~3)
  padded.set(bytes)
  return padded
}

function buildFdt (root: TestNode): Uint8Array {
  const stringOffsets = new Map<string, number>()
  const stringParts: Uint8Array[] = []
  let stringsLen = 0
  const internString = (name: string): number => {
    const existing = stringOffsets.get(name)
    if (existing != null) {
      return existing
    }
    const encoded = new TextEncoder().encode(`${name}\0`)
    stringOffsets.set(name, stringsLen)
    stringParts.push(encoded)
    stringsLen += encoded.length
    return stringsLen - encoded.length
  }

  const structParts: Uint8Array[] = []
  const emitNode = (node: TestNode) => {
    structParts.push(
      be32(FDT_BEGIN_NODE),
      pad4(new TextEncoder().encode(`${node.name}\0`)),
    )
    for (const [name, value] of node.props ?? []) {
      structParts.push(be32(FDT_PROP, value.length, internString(name)), pad4(value))
    }
    for (const child of node.children ?? []) {
      emitNode(child)
    }
    structParts.push(be32(FDT_END_NODE))
  }
  emitNode(root)
  structParts.push(be32(FDT_END))

  const struct = concat(...structParts)
  const strings = concat(...stringParts)
  const rsvmap = new Uint8Array(16)
  const offRsvmap = 40
  const offStruct = offRsvmap + rsvmap.length
  const offStrings = offStruct + struct.length
  const header = be32(
    FDT_MAGIC,
    offStrings + strings.length,
    offStruct,
    offStrings,
    offRsvmap,
    17,
    16,
    0,
    strings.length,
    struct.length,
  )
  return concat(header, rsvmap, struct, strings)
}

function gzLogo (width: number, height: number): Uint8Array {
  return gzipSync(new Uint8Array(width * height * 2), { level: 9, mtime: 0 })
}

/** 屏 overlay：srgn,panel-timing = <pclk hact hfp hslen hbp vact vfp vslen vbp> */
function buildScreenOverlay (width: number, height: number): Uint8Array {
  return buildFdt({
    name: '',
    children: [{
      name: 'fragment@0',
      props: [['srgn,panel-timing', be32(33_000, width, 80, 4, 60, height, 16, 4, 16)]],
    }],
  })
}

function buildTestFit (): Uint8Array {
  return buildFdt({
    name: '',
    props: [['description', new TextEncoder().encode('test fit\0')]],
    children: [{
      name: 'images',
      children: [
        { name: 'logo-360x640', props: [['data', gzLogo(360, 640)]] },
        { name: 'logo-720x1280', props: [['data', gzLogo(720, 1280)]] },
        { name: 'fdt-screen-hsd', props: [['data', buildScreenOverlay(360, 640)]] },
        { name: 'fdt-screen-boe_035', props: [['data', buildScreenOverlay(720, 1280)]] },
      ],
    }],
  })
}

// ---------------------------------------------------------------------------

describe('Fit', () => {
  it('解析后重新序列化保持字节一致', () => {
    const blob = buildTestFit()
    expect(new Fit(blob).toBytes()).toEqual(blob)
  })

  it('拒绝非 FDT 数据与截断数据', () => {
    expect(() => new Fit(new Uint8Array(8))).toThrow('数据不足')
    expect(() => new Fit(new Uint8Array(64))).toThrow('不是 FDT/FIT')
    const truncated = buildTestFit().subarray(0, 100)
    expect(() => new Fit(truncated)).toThrow('字节可用')
  })

  it('容忍 slot 尾部的垃圾数据（按 totalsize 解析）', () => {
    const blob = buildTestFit()
    const slot = new Uint8Array(blob.length + 4096).fill(0xff)
    slot.set(blob)
    const fit = new Fit(slot)
    expect(fit.totalsize).toBe(blob.length)
    expect(fit.toBytes()).toEqual(blob)
  })

  it('imageNames 只列 /images 下一层', () => {
    const fit = new Fit(buildTestFit())
    expect(fit.imageNames()).toEqual([
      'logo-360x640',
      'logo-720x1280',
      'fdt-screen-hsd',
      'fdt-screen-boe_035',
    ])
  })

  it('setProp 换不同长度的值后能重新序列化并再次解析', () => {
    const fit = new Fit(buildTestFit())
    const index = fit.findProp(['images', 'logo-360x640'], 'data')!
    const replacement = gzipSync(new Uint8Array(360 * 640 * 2).fill(0xa5), { level: 9, mtime: 0 })
    fit.setProp(index, replacement)

    const out = new Fit(fit.toBytes())
    const outIndex = out.findProp(['images', 'logo-360x640'], 'data')!
    const token = out.tokens[outIndex]
    expect(token.kind === 'prop' && token.value).toEqual(replacement)
    expect(gunzipSync(replacement).length).toBe(360 * 640 * 2)
    // 其他节点不受影响
    expect(out.findProp(['images', 'logo-720x1280'], 'data')).not.toBeNull()
  })
})

describe('scanLogos', () => {
  it('按节点名列出 logo 及分辨率，校验 raw 长度', () => {
    const logos = scanLogos(new Fit(buildTestFit()))
    expect(logos.map(l => l.node)).toEqual(['logo-360x640', 'logo-720x1280'])
    expect(logos[0]).toMatchObject({ width: 360, height: 640, rawValid: true })
    expect(logos[1]).toMatchObject({ width: 720, height: 1280, rawValid: true })
  })

  it('数据与节点名分辨率不符时标记 rawValid=false', () => {
    const fit = new Fit(buildTestFit())
    const index = fit.findProp(['images', 'logo-360x640'], 'data')!
    fit.setProp(index, gzLogo(720, 1280))
    const logos = scanLogos(new Fit(fit.toBytes()))
    expect(logos.find(l => l.node === 'logo-360x640')!.rawValid).toBe(false)
  })
})

describe('screenResolution', () => {
  it('从 overlay 的 srgn,panel-timing 取 hactive/vactive', () => {
    const fit = new Fit(buildTestFit())
    expect(screenResolution(fit, 'hsd')).toEqual({ width: 360, height: 640 })
    expect(screenResolution(fit, 'boe_035')).toEqual({ width: 720, height: 1280 })
  })

  it('没有对应 overlay 时返回 null', () => {
    const fit = new Fit(buildTestFit())
    expect(screenResolution(fit, 'nonexistent')).toBeNull()
  })
})

describe('parseBootEnv', () => {
  it('解析 key=value 文本并在 NUL/0xFF 处截断', () => {
    const text = new TextEncoder().encode('device_rev=0.6\nscreen=hsd\n')
    const blob = new Uint8Array(text.length + 32).fill(0xff)
    blob.set(text)
    expect(parseBootEnv(blob)).toEqual({ device_rev: '0.6', screen: 'hsd' })

    const nulTerminated = new Uint8Array([...text, 0, 0x41, 0x3d, 0x42])
    expect(parseBootEnv(nulTerminated)).toEqual({ device_rev: '0.6', screen: 'hsd' })
  })

  it('残留的二进制垃圾不会混进结果', () => {
    expect(parseBootEnv(new Uint8Array(64).fill(0xff))).toEqual({})
  })
})

describe('toRgb565le', () => {
  it('R>>3<<11 | G>>2<<5 | B>>3，小端序', () => {
    const image = {
      width: 2,
      height: 1,
      data: new Uint8ClampedArray([
        255, 0, 0, 255, // 纯红 -> 0xf800
        0, 255, 0, 255, // 纯绿 -> 0x07e0
      ]),
    } as ImageData
    expect([...toRgb565le(image)]).toEqual([0x00, 0xf8, 0xe0, 0x07])
  })
})
