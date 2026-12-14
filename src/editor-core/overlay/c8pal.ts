// 对齐 drm_app_neo/src/render/c8pal.c 与 c8pal_baked.h 的 256 色调色板与抖动量化器。

export const C8PAL_BAKED_COUNT = 96
export const C8PAL_IDX_TRANSPARENT = 0
export const C8PAL_IDX_BLACK = 1
export const C8PAL_IDX_WHITE = 2

export const C8PAL_DYN_BASE = 96
export const C8PAL_DYN_QUOTA = 159
export const C8PAL_IMAGE_BASE = 1
export const C8PAL_IMAGE_QUOTA = 254

export const C8PAL_QUOTA_CLASS = 16
export const C8PAL_QUOTA_AKLOGO = 24
export const C8PAL_QUOTA_CUSTOM_IMG = 32
export const C8PAL_THEME_RAMP_LEVELS = 32
export const C8PAL_COLOR_RAMP_LEVELS = 8

const C8PAL_BAKED = new Uint32Array([
  0x00_00_00_00, 0xFF_00_00_00, 0xFF_FF_FF_FF, 0xE0_FF_FF_FF,
  0xC0_FF_FF_FF, 0xA0_FF_FF_FF, 0x80_FF_FF_FF, 0x60_FF_FF_FF,
  0x40_FF_FF_FF, 0x28_FF_FF_FF, 0x10_FF_FF_FF, 0xE0_00_00_00,
  0xC0_00_00_00, 0xA0_00_00_00, 0x80_00_00_00, 0x60_00_00_00,
  0x40_00_00_00, 0x28_00_00_00, 0x10_00_00_00, 0xFF_11_11_11,
  0xFF_22_22_22, 0xFF_33_33_33, 0xFF_44_44_44, 0xFF_55_55_55,
  0xFF_66_66_66, 0xFF_77_77_77, 0xFF_88_88_88, 0xFF_99_99_99,
  0xFF_AA_AA_AA, 0xFF_BB_BB_BB, 0xFF_CC_CC_CC, 0xFF_DD_DD_DD,
  0xFF_EE_EE_EE, 0xFF_1A_1A_1A, 0x23_00_00_00, 0xFF_FF_FF_FF,
  0xFF_00_00_00, 0xFF_00_00_00, 0xE9_00_00_00, 0x5C_00_00_00,
  0x27_FF_FF_FF, 0x2B_00_00_00, 0xFF_A5_89_20, 0xFF_00_00_00,
  0xEE_FF_FF_FF, 0xC0_FF_FF_FF, 0xF6_00_00_00, 0x84_FF_FF_FF,
  0x5F_FF_FF_FF, 0x48_FF_FF_FF, 0x8F_1A_1A_1A, 0x0C_FF_FF_FF,
  0x13_17_17_17, 0xFF_FC_FD_FE, 0xFF_00_00_00, 0xC5_AC_8B_07,
  0xFF_00_00_00, 0xA4_FF_FF_FF, 0xA3_FF_FF_FF, 0xFE_FF_FF_FF,
  0xFF_00_00_00, 0xFE_FF_FF_FF, 0xFD_FF_FF_FF, 0xFD_FF_FF_FF,
  0xFF_00_00_00, 0xFD_FF_FF_FF, 0xFF_00_00_00, 0xFD_FF_FF_FF,
  0xC3_AA_93_46, 0xFF_00_00_00, 0xFE_FE_FE_FE, 0x1E_99_86_4A,
  0xFF_9D_C0_DD, 0xB1_DF_DF_D9, 0xFA_05_04_00, 0xE4_35_2B_06,
  0xDD_43_3D_29, 0x3F_FF_FF_FF, 0x49_FF_FF_FF, 0x52_FD_FD_FD,
  0xFF_00_00_00, 0xFF_00_00_00, 0xFF_03_02_01, 0xFF_19_19_18,
  0xCA_8A_A6_CC, 0xFF_45_77_8D, 0x1D_D7_E4_F4, 0xFF_9F_96_A0,
  0x86_FE_FE_FE, 0x2C_00_00_00, 0x27_51_40_00, 0x1E_AC_88_00,
  0xCF_FD_FE_FE, 0x82_09_09_09, 0x1C_8F_75_10, 0x1F_9C_A2_A3,
])

function palDist (c: number, r: number, g: number, b: number, a: number): number {
  const dr = ((c >>> 16) & 0xFF) - r
  const dg = ((c >>> 8) & 0xFF) - g
  const db = (c & 0xFF) - b
  const da = (c >>> 24) - a
  return dr * dr + dg * dg + db * db + 4 * da * da
}

function clamp255 (v: number): number {
  return v < 0 ? 0 : (Math.min(v, 255))
}

export class C8Palette {
  private readonly shadow = new Uint32Array(256)
  private readonly abgr = new Uint32Array(256)
  private readonly lutOp = new Uint8Array(32 * 32 * 32)
  private readonly lutTr = new Uint8Array(16 * 16 * 16 * 16)

  constructor () {
    this.restoreBaked()
    this.shadow[255] = 0xFF_00_00_00
    this.commit()
  }

  restoreBaked () {
    this.shadow.fill(0)
    this.shadow.set(C8PAL_BAKED, 0)
    this.shadow[255] = 0xFF_00_00_00
  }

  writeRange (base: number, colors: ArrayLike<number>, count: number) {
    if (base < 0 || base + count > 255) {
      return
    }
    for (let i = 0; i < count; i++) {
      this.shadow[base + i] = colors[i]! >>> 0
    }
  }

  resetOpaqueCache () {
    this.lutOp.fill(0xFF)
  }

  commit () {
    this.resetOpaqueCache()
    this.lutTr.fill(0xFF)
    for (let i = 0; i < 256; i++) {
      const c = this.shadow[i]!
      const a = (c >>> 24) & 0xFF
      const r = (c >>> 16) & 0xFF
      const g = (c >>> 8) & 0xFF
      const b = c & 0xFF
      this.abgr[i] = ((a << 24) | (b << 16) | (g << 8) | r) >>> 0
    }
    this.abgr[0] = 0
  }

  color (idx: number): number {
    return this.shadow[idx & 0xFF]!
  }

  findExact (argb: number): number {
    const u = argb >>> 0
    for (let i = 0; i < 255; i++) {
      if (this.shadow[i] === u) {
        return i
      }
    }
    return -1
  }

  index (argb: number): number {
    const u = argb >>> 0
    const a = u >>> 24
    if (a < 8) {
      return C8PAL_IDX_TRANSPARENT
    }
    if (a >= 240) {
      const key = ((u >>> 9) & 0x7C_00) | ((u >>> 6) & 0x3_E0) | ((u >>> 3) & 0x1F)
      let v = this.lutOp[key]!
      if (v === 0xFF) {
        v = this.scanNearest((u >>> 16) & 0xFF, (u >>> 8) & 0xFF, u & 0xFF, 255)
        this.lutOp[key] = v
      }
      return v
    }
    const key = ((a >>> 4) << 12) | (((u >>> 20) & 0xF) << 8) | (((u >>> 12) & 0xF) << 4) | ((u >>> 4) & 0xF)
    let v = this.lutTr[key]!
    if (v === 0xFF) {
      v = this.scanNearest(((u >>> 16) & 0xF0) | 8, ((u >>> 8) & 0xF0) | 8, (u & 0xF0) | 8, (a & 0xF0) | 8)
      this.lutTr[key] = v
    }
    return v
  }

  expandToAbgr32 (c8: Uint8Array, outAbgr32: Uint32Array) {
    const lut = this.abgr
    const n = c8.length
    for (let i = 0; i < n; i++) {
      outAbgr32[i] = lut[c8[i]!]!
    }
  }

  private scanNearest (r: number, g: number, b: number, a: number): number {
    let bestD = 0xFF_FF_FF_FF
    let best = C8PAL_IDX_TRANSPARENT
    for (let i = 0; i < 255; i++) {
      const d = palDist(this.shadow[i]!, r, g, b, a)
      if (d < bestD) {
        bestD = d
        best = i
      }
    }
    return best
  }
}

export class C8ColorPool {
  readonly colors: Uint32Array
  count = 0

  constructor (readonly cap: number) {
    this.colors = new Uint32Array(cap)
  }

  reset () {
    this.count = 0
  }

  add (items: ArrayLike<number>, cnt: number = items.length) {
    for (let i = 0; i < cnt; i++) {
      const c = items[i]! >>> 0
      let dup = false
      for (let j = 0; j < this.count; j++) {
        if (this.colors[j] === c) {
          dup = true
          break
        }
      }
      if (dup) {
        continue
      }
      if (this.count >= this.cap) {
        return
      }
      this.colors[this.count++] = c
    }
  }

  addRamp (color: number, levels: number) {
    const u = color >>> 0
    const rgb = u & 0x00_FF_FF_FF
    const baseA = u >>> 24
    this.add([u], 1)
    for (let i = 1; i <= levels; i++) {
      const a = Math.trunc((baseA * (levels - i)) / levels)
      if (a === 0) {
        continue
      }
      this.add([((a << 24) | rgb) >>> 0], 1)
    }
  }
}

const QUANT_MAX_SAMPLES = 32_768

function exactPalette (px: Uint32Array, quota: number): Uint32Array | null {
  const seen = new Uint32Array(512)
  const pal = new Uint32Array(quota)
  let count = 0
  let clearTransparent = false
  for (const color of px) {
    if ((color >>> 24) < 8) {
      if (color !== 0) {
        clearTransparent = true
      }
      continue
    }
    let slot = Math.imul(color, 0x9E_37_79_B1) >>> 23
    while (seen[slot] !== 0 && seen[slot] !== color) {
      slot = (slot + 1) & 511
    }
    if (seen[slot] === color) {
      continue
    }
    if (count === quota) {
      return null
    }
    seen[slot] = color
    pal[count++] = color
  }
  if (count > 0 && clearTransparent) {
    for (let i = 0; i < px.length; i++) {
      if ((px[i]! >>> 24) < 8) {
        px[i] = 0
      }
    }
  }
  return pal.subarray(0, count)
}

function medianCut (samples: Uint32Array, count: number, maxN: number): Uint32Array {
  const starts = new Int32Array(256)
  const lens = new Int32Array(256)
  let nbox = 1
  starts[0] = 0
  lens[0] = count

  const shifts = [16, 8, 0, 24] as const
  const sliceBuf: number[] = []

  while (nbox < maxN) {
    let pick = -1
    let pickCh = 0
    let pickScore = 0
    for (let i = 0; i < nbox; i++) {
      const len = lens[i]!
      if (len < 2) {
        continue
      }
      const st = starts[i]!
      let lo0 = 255, lo1 = 255, lo2 = 255, lo3 = 255
      let hi0 = 0, hi1 = 0, hi2 = 0, hi3 = 0
      for (let j = 0; j < len; j++) {
        const c = samples[st + j]!
        const r = (c >>> 16) & 0xFF
        const g = (c >>> 8) & 0xFF
        const b = c & 0xFF
        const a = (c >>> 24) & 0xFF
        if (r < lo0) {
          lo0 = r
        }
        if (r > hi0) {
          hi0 = r
        }
        if (g < lo1) {
          lo1 = g
        }
        if (g > hi1) {
          hi1 = g
        }
        if (b < lo2) {
          lo2 = b
        }
        if (b > hi2) {
          hi2 = b
        }
        if (a < lo3) {
          lo3 = a
        }
        if (a > hi3) {
          hi3 = a
        }
      }
      const s0 = hi0 - lo0
      const s1 = hi1 - lo1
      const s2 = hi2 - lo2
      const s3 = (hi3 - lo3) * 2
      if (s0 > pickScore) {
        pickScore = s0
        pick = i
        pickCh = 0
      }
      if (s1 > pickScore) {
        pickScore = s1
        pick = i
        pickCh = 1
      }
      if (s2 > pickScore) {
        pickScore = s2
        pick = i
        pickCh = 2
      }
      if (s3 > pickScore) {
        pickScore = s3
        pick = i
        pickCh = 3
      }
    }
    if (pick < 0) {
      break
    }

    const st = starts[pick]!
    const len = lens[pick]!
    const shift = shifts[pickCh]!
    sliceBuf.length = len
    for (let j = 0; j < len; j++) {
      sliceBuf[j] = samples[st + j]!
    }
    sliceBuf.sort((a, b) => {
      const ca = (a >>> shift) & 0xFF
      const cb = (b >>> shift) & 0xFF
      if (ca !== cb) {
        return ca - cb
      }
      const ar = (a >>> 16) & 0xFF, br = (b >>> 16) & 0xFF
      if (ar !== br) {
        return ar - br
      }
      const ag = (a >>> 8) & 0xFF, bg = (b >>> 8) & 0xFF
      if (ag !== bg) {
        return ag - bg
      }
      const ab = a & 0xFF, bb = b & 0xFF
      if (ab !== bb) {
        return ab - bb
      }
      return ((a >>> 24) & 0xFF) - ((b >>> 24) & 0xFF)
    })
    for (let j = 0; j < len; j++) {
      samples[st + j] = sliceBuf[j]!
    }

    const half = len >> 1
    starts[nbox] = st + half
    lens[nbox] = len - half
    lens[pick] = half
    nbox++
  }

  const out = new Uint32Array(nbox)
  for (let i = 0; i < nbox; i++) {
    const st = starts[i]!
    const len = lens[i]!
    let sr = 0, sg = 0, sb = 0, sa = 0
    for (let j = 0; j < len; j++) {
      const c = samples[st + j]!
      sr += (c >>> 16) & 0xFF
      sg += (c >>> 8) & 0xFF
      sb += c & 0xFF
      sa += (c >>> 24) & 0xFF
    }
    const half = len >> 1
    const r = Math.trunc((sr + half) / len)
    const g = Math.trunc((sg + half) / len)
    const b = Math.trunc((sb + half) / len)
    const a = Math.trunc((sa + half) / len)
    out[i] = ((a << 24) | (r << 16) | (g << 8) | b) >>> 0
  }
  return out
}

function fsDither (px: Uint32Array, w: number, h: number, pal: Uint32Array) {
  const n = pal.length
  const cache = new Uint8Array(16 * 16 * 16 * 16)
  cache.fill(0xFF)
  let cur = new Int16Array((w + 2) * 3)
  let nxt = new Int16Array((w + 2) * 3)

  for (let y = 0; y < h; y++) {
    nxt.fill(0)
    const rowOff = y * w
    for (let x = 0; x < w; x++) {
      const c = px[rowOff + x]!
      const a = c >>> 24
      if (a < 8) {
        px[rowOff + x] = 0
        continue
      }
      const cx = (x + 1) * 3
      const r = clamp255(((c >>> 16) & 0xFF) + Math.trunc(cur[cx]! / 16))
      const g = clamp255(((c >>> 8) & 0xFF) + Math.trunc(cur[cx + 1]! / 16))
      const b = clamp255((c & 0xFF) + Math.trunc(cur[cx + 2]! / 16))

      const key = ((a >>> 4) << 12) | ((r >>> 4) << 8) | ((g >>> 4) << 4) | (b >>> 4)
      let idx = cache[key]!
      if (idx === 0xFF) {
        let bestD = 0xFF_FF_FF_FF
        let best = 0
        for (let i = 0; i < n; i++) {
          const d = palDist(pal[i]!, r, g, b, a)
          if (d < bestD) {
            bestD = d
            best = i
          }
        }
        idx = best
        cache[key] = idx
      }
      const chosen = pal[idx]!
      px[rowOff + x] = chosen

      const er = r - ((chosen >>> 16) & 0xFF)
      const eg = g - ((chosen >>> 8) & 0xFF)
      const eb = b - (chosen & 0xFF)

      cur[cx + 3] = (cur[cx + 3]! + er * 7)
      cur[cx + 4] = (cur[cx + 4]! + eg * 7)
      cur[cx + 5] = (cur[cx + 5]! + eb * 7)

      nxt[cx - 3] = (nxt[cx - 3]! + er * 3)
      nxt[cx - 2] = (nxt[cx - 2]! + eg * 3)
      nxt[cx - 1] = (nxt[cx - 1]! + eb * 3)

      nxt[cx] = (nxt[cx]! + er * 5)
      nxt[cx + 1] = (nxt[cx + 1]! + eg * 5)
      nxt[cx + 2] = (nxt[cx + 2]! + eb * 5)

      nxt[cx + 3] = (nxt[cx + 3]! + er)
      nxt[cx + 4] = (nxt[cx + 4]! + eg)
      nxt[cx + 5] = (nxt[cx + 5]! + eb)
    }
    const tmp = cur
    cur = nxt
    nxt = tmp
  }
}

/**
 * 就地量化 ARGB8888 像素缓冲（Floyd-Steinberg 抖动），并将聚出的调色板写入 pool。
 */
export function poolQuantizeImage (pool: C8ColorPool, px: Uint32Array, w: number, h: number, quota: number) {
  if (px.length === 0 || w <= 0 || h <= 0) {
    return
  }
  const remain = pool.cap - pool.count
  const maxN = Math.min(quota, remain)
  if (maxN < 2) {
    return
  }

  const exact = exactPalette(px, maxN)
  if (exact) {
    if (exact.length > 0) {
      pool.add(exact, exact.length)
    }
    return
  }

  const total = w * h
  const stride = Math.trunc(total / QUANT_MAX_SAMPLES) + 1
  const samples = new Uint32Array(QUANT_MAX_SAMPLES + 1)
  let count = 0
  for (let i = 0; i < total; i += stride) {
    const c = px[i]!
    if ((c >>> 24) < 8) {
      continue
    }
    samples[count++] = c
  }
  if (count === 0) {
    return
  }

  const pal = medianCut(samples, count, maxN)
  if (pal.length > 0) {
    fsDither(px, w, h, pal)
    pool.add(pal, pal.length)
  }
}
