// 对齐 drm_app_neo/src/render/fbdraw.c、pass_theme.c 与 pass_cards.c 的 720x1280 C8 绘图原语。

import type { C8Palette } from './c8pal'
import { code128EncodeGs1 } from './code128'

export const UI_SCALE = 2
export const OVERLAY_WIDTH = 720
export const OVERLAY_HEIGHT = 1280
export const OVERLAY_BUF_PIXELS = OVERLAY_WIDTH * OVERLAY_HEIGHT
export const THEME_ONE = 1024

export type FontRole = 'body' | 'title' | 'display'
export type TextAlign = 'left' | 'center' | 'right'

export function S (v: number): number {
  return v * UI_SCALE
}

export const FBDRAW_BAYER8 = [
  [0, 32, 8, 40, 2, 34, 10, 42],
  [48, 16, 56, 24, 50, 18, 58, 26],
  [12, 44, 4, 36, 14, 46, 6, 38],
  [60, 28, 52, 20, 62, 30, 54, 22],
  [3, 35, 11, 43, 1, 33, 9, 41],
  [51, 19, 59, 27, 49, 17, 57, 25],
  [15, 47, 7, 39, 13, 45, 5, 37],
  [63, 31, 55, 23, 61, 29, 53, 21],
] as const

const SIN0_90 = [
  0, 572, 1144, 1715, 2286, 2856, 3425, 3993, 4560, 5126, 5690, 6252, 6813, 7371, 7927, 8481,
  9032, 9580, 10_126, 10_668, 11_207, 11_743, 12_275, 12_803, 13_328, 13_848, 14_365, 14_876, 15_384, 15_886, 16_384, 16_877,
  17_364, 17_847, 18_324, 18_795, 19_261, 19_720, 20_174, 20_622, 21_063, 21_498, 21_926, 22_348, 22_763, 23_170, 23_571, 23_965,
  24_351, 24_730, 25_102, 25_466, 25_822, 26_170, 26_510, 26_842, 27_166, 27_482, 27_789, 28_088, 28_378, 28_660, 28_932, 29_197,
  29_452, 29_698, 29_935, 30_163, 30_382, 30_592, 30_792, 30_983, 31_164, 31_336, 31_499, 31_651, 31_795, 31_928, 32_052, 32_166,
  32_270, 32_365, 32_449, 32_524, 32_588, 32_643, 32_688, 32_723, 32_748, 32_763, 32_768,
] as const

export const LV_TRIGO_SIN_MAX = 32_767

export function lvTrigoSin (angle: number): number {
  let a = Math.trunc(angle) % 360
  if (a < 0) {
    a += 360
  }
  let ret: number
  if (a < 90) {
    ret = SIN0_90[a]!
  } else if (a < 180) {
    ret = SIN0_90[180 - a]!
  } else if (a < 270) {
    ret = -SIN0_90[a - 180]!
  } else {
    ret = -SIN0_90[360 - a]!
  }
  if (ret === 32_767) {
    return 32_768
  }
  if (ret === -32_767) {
    return -32_768
  }
  return ret
}

const CUBIC_BITS = 10
export const LV_BEZIER_VAL_MAX = 1 << CUBIC_BITS

function doCubicBezier (t: number, a: number, b: number, c: number): number {
  let ret = a
  ret = (ret * t) >> CUBIC_BITS
  ret += b
  ret = (ret * t) >> CUBIC_BITS
  ret += c
  ret = (ret * t) >> CUBIC_BITS
  return ret
}

export function lvCubicBezier (t: number, x1: number, y1: number, x2: number, y2: number): number {
  if (t <= 0) {
    return 0
  }
  if (t >= LV_BEZIER_VAL_MAX) {
    return LV_BEZIER_VAL_MAX
  }
  const cx = 3 * x1
  const bx = 3 * (x2 - x1) - cx
  const ax = LV_BEZIER_VAL_MAX - cx - bx
  const cy = 3 * y1
  const by = 3 * (y2 - y1) - cy
  const ay = LV_BEZIER_VAL_MAX - cy - by

  let guess = t
  for (let i = 0; i < 8; i++) {
    const x = doCubicBezier(guess, ax, bx, cx) - t
    if (Math.abs(x) <= 1) {
      break
    }
    let dx = 3 * ax
    dx = (dx * guess) >> CUBIC_BITS
    dx += 2 * bx
    dx = (dx * guess) >> CUBIC_BITS
    dx += cx
    if (dx === 0) {
      break
    }
    guess -= Math.trunc((x << CUBIC_BITS) / dx)
    if (guess < 0) {
      guess = 0
    }
    if (guess > LV_BEZIER_VAL_MAX) {
      guess = LV_BEZIER_VAL_MAX
    }
  }
  return doCubicBezier(guess, ay, by, cy)
}

export function easeInOutOffsetY (elapsedUs: number, durationUs: number, height: number): number {
  const dur = durationUs > 0 ? durationUs : 1_000_000
  const stepCount = Math.trunc(dur / 20_000)
  if (stepCount <= 0 || elapsedUs >= dur) {
    return 0
  }
  const stepIdx = Math.min(Math.max(Math.trunc(elapsedUs / 20_000), 0), stepCount - 1)
  if (stepIdx === stepCount - 1) {
    return 0
  }
  const t = Math.trunc((stepIdx * LV_BEZIER_VAL_MAX) / stepCount)
  const bez = lvCubicBezier(
    t,
    Math.round(0.42 * LV_BEZIER_VAL_MAX),
    0,
    Math.round(0.58 * LV_BEZIER_VAL_MAX),
    LV_BEZIER_VAL_MAX,
  )
  return height + ((bez * -height) >> CUBIC_BITS)
}

export interface RasterizedLine {
  width: number
  height: number
  baselineOffset: number
  alpha: Uint8Array
}

export interface GlyphRasterizer {
  measureWidth: (text: string, role: FontRole, px: number, letterSpace: number) => number
  measureGlyphWidth: (cp: number, role: FontRole, px: number) => number
  hasGlyph: (cp: number, role: FontRole, px: number) => boolean
  rasterizeLine: (text: string, role: FontRole, px: number, letterSpace: number) => RasterizedLine
}

// 与 font_registry.c + FreeType 实测完全一致的 (line_height, base_line) 计算。
export function fontMetrics (role: FontRole, basePx: number): { px: number, lineHeight: number, baseLine: number } {
  const px = S(basePx)
  const lhPct = role === 'body' ? 110 : 115
  const descPer1000 = role === 'body' ? 288 : (role === 'title' ? 286 : 300)
  const lineHeight = Math.trunc((px * lhPct) / 100)
  const baseLine = Math.ceil((px * descPer1000) / 1000)
  return { px, lineHeight, baseLine }
}

export function blendOverAt (dst: number, sr: number, sg: number, sb: number, sa: number): number {
  if (sa === 0) {
    return dst >>> 0
  }
  if (sa === 255) {
    return (0xFF_00_00_00 | (sr << 16) | (sg << 8) | sb) >>> 0
  }
  const da = (dst >>> 24) & 0xFF
  const dr = (dst >>> 16) & 0xFF
  const dg = (dst >>> 8) & 0xFF
  const db = dst & 0xFF
  const invSa = 255 - sa
  const outA = sa + Math.trunc((da * invSa + 127) / 255)
  if (outA === 0) {
    return 0
  }
  const halfA = outA >> 1
  const outR = Math.trunc((sr * sa + Math.trunc((dr * da * invSa + 127) / 255) + halfA) / outA)
  const outG = Math.trunc((sg * sa + Math.trunc((dg * da * invSa + 127) / 255) + halfA) / outA)
  const outB = Math.trunc((sb * sa + Math.trunc((db * da * invSa + 127) / 255) + halfA) / outA)
  return ((outA << 24) | (outR << 16) | (outG << 8) | outB) >>> 0
}

export interface C8Surface {
  pixels: Uint8Array
  width: number
  height: number
  pal: C8Palette
}

export interface ArgbImage {
  pixels: Uint32Array
  width: number
  height: number
}

export function createC8Surface (width: number, height: number, pal: C8Palette, buf?: Uint8Array): C8Surface {
  return {
    pixels: buf ?? new Uint8Array(width * height),
    width,
    height,
    pal,
  }
}

export function fbFillRect (fb: C8Surface, x: number, y: number, w: number, h: number, color: number) {
  let rx = Math.trunc(x)
  let ry = Math.trunc(y)
  let rw = Math.trunc(w)
  let rh = Math.trunc(h)
  if (rx < 0) {
    rw += rx
    rx = 0
  }
  if (ry < 0) {
    rh += ry
    ry = 0
  }
  if (rx + rw > fb.width) {
    rw = fb.width - rx
  }
  if (ry + rh > fb.height) {
    rh = fb.height - ry
  }
  if (rw <= 0 || rh <= 0) {
    return
  }

  const idx = fb.pal.index(color)
  const dst = fb.pixels
  for (let j = 0; j < rh; j++) {
    const start = (ry + j) * fb.width + rx
    dst.fill(idx, start, start + rw)
  }
}

export function fbWritePx (fb: C8Surface, x: number, y: number, argb: number) {
  if (x < 0 || x >= fb.width || y < 0 || y >= fb.height) {
    return
  }
  fb.pixels[y * fb.width + x] = fb.pal.index(argb)
}

export function fbBlendPx (fb: C8Surface, x: number, y: number, r: number, g: number, b: number, a: number) {
  if (a === 0 || x < 0 || x >= fb.width || y < 0 || y >= fb.height) {
    return
  }
  const pos = y * fb.width + x
  if (a === 255) {
    fb.pixels[pos] = fb.pal.index((0xFF_00_00_00 | (r << 16) | (g << 8) | b) >>> 0)
    return
  }
  const bg = fb.pal.color(fb.pixels[pos]!)
  fb.pixels[pos] = fb.pal.index(blendOverAt(bg, r, g, b, a))
}

export function fbCopyRect (
  src: C8Surface,
  sxIn: number,
  syIn: number,
  swIn: number,
  shIn: number,
  dst: C8Surface,
  dxIn: number,
  dyIn: number,
  dwIn: number = swIn,
  dhIn: number = shIn,
) {
  let w = Math.min(Math.trunc(swIn), Math.trunc(dwIn))
  let h = Math.min(Math.trunc(shIn), Math.trunc(dhIn))
  let sx = Math.trunc(sxIn)
  let sy = Math.trunc(syIn)
  let dx = Math.trunc(dxIn)
  let dy = Math.trunc(dyIn)

  if (sx < 0) {
    const d = -sx
    sx += d
    dx += d
    w -= d
  }
  if (dx < 0) {
    const d = -dx
    sx += d
    dx += d
    w -= d
  }
  if (sy < 0) {
    const d = -sy
    sy += d
    dy += d
    h -= d
  }
  if (dy < 0) {
    const d = -dy
    sy += d
    dy += d
    h -= d
  }
  if (sx + w > src.width) {
    w = src.width - sx
  }
  if (dx + w > dst.width) {
    w = dst.width - dx
  }
  if (sy + h > src.height) {
    h = src.height - sy
  }
  if (dy + h > dst.height) {
    h = dst.height - dy
  }
  if (w <= 0 || h <= 0) {
    return
  }

  const sp = src.pixels
  const dp = dst.pixels
  for (let j = 0; j < h; j++) {
    const sOff = (sy + j) * src.width + sx
    const dOff = (dy + j) * dst.width + dx
    dp.set(sp.subarray(sOff, sOff + w), dOff)
  }
}

export function fbCopyArgbRect (
  src: ArgbImage,
  sxIn: number,
  syIn: number,
  swIn: number,
  shIn: number,
  dst: C8Surface,
  dxIn: number,
  dyIn: number,
  dwIn: number = swIn,
  dhIn: number = shIn,
) {
  let w = Math.min(Math.trunc(swIn), Math.trunc(dwIn))
  let h = Math.min(Math.trunc(shIn), Math.trunc(dhIn))
  let sx = Math.trunc(sxIn)
  let sy = Math.trunc(syIn)
  let dx = Math.trunc(dxIn)
  let dy = Math.trunc(dyIn)

  if (sx < 0) {
    const d = -sx
    sx += d
    dx += d
    w -= d
  }
  if (dx < 0) {
    const d = -dx
    sx += d
    dx += d
    w -= d
  }
  if (sy < 0) {
    const d = -sy
    sy += d
    dy += d
    h -= d
  }
  if (dy < 0) {
    const d = -dy
    sy += d
    dy += d
    h -= d
  }
  if (sx + w > src.width) {
    w = src.width - sx
  }
  if (dx + w > dst.width) {
    w = dst.width - dx
  }
  if (sy + h > src.height) {
    h = src.height - sy
  }
  if (dy + h > dst.height) {
    h = dst.height - dy
  }
  if (w <= 0 || h <= 0) {
    return
  }

  const sp = src.pixels
  const dp = dst.pixels
  const pal = dst.pal
  for (let j = 0; j < h; j++) {
    const sOff = (sy + j) * src.width + sx
    const dOff = (dy + j) * dst.width + dx
    for (let i = 0; i < w; i++) {
      dp[dOff + i] = pal.index(sp[sOff + i]!)
    }
  }
}

export function fitImage (
  fb: C8Surface,
  src: ArgbImage | null | undefined,
  x: number,
  y: number,
  width: number,
  height: number,
): boolean {
  if (!src || src.width <= 0 || src.height <= 0 || src.pixels.length === 0) {
    return false
  }
  const w = src.width
  const h = src.height
  let dw = S(width)
  let dh = S(height)
  if (dw * h > dh * w) {
    dw = Math.trunc((dh * w) / h)
  } else {
    dh = Math.trunc((dw * h) / w)
  }
  if (dw <= 0 || dh <= 0) {
    return false
  }
  const left = S(x) + Math.trunc((S(width) - dw) / 2)
  const top = S(y) + Math.trunc((S(height) - dh) / 2)
  for (let j = 0; j < dh; j++) {
    const rowOff = Math.trunc((j * h) / dh) * w
    for (let i = 0; i < dw; i++) {
      const pixel = src.pixels[rowOff + Math.trunc((i * w) / dw)]!
      fbBlendPx(fb, left + i, top + j, (pixel >>> 16) & 0xFF, (pixel >>> 8) & 0xFF, pixel & 0xFF, (pixel >>> 24) & 0xFF)
    }
  }
  return true
}

export function fbDrawText (
  fb: C8Surface,
  rx: number,
  ry: number,
  rw: number,
  rh: number,
  text: string,
  role: FontRole,
  basePx: number,
  color: number,
  lineH: number,
  letterSpace: number,
  raster: GlyphRasterizer,
) {
  const colorA = (color >>> 24) & 0xFF
  if (colorA === 0 || !text) {
    return
  }
  const srcR = (color >>> 16) & 0xFF
  const srcG = (color >>> 8) & 0xFF
  const srcB = color & 0xFF
  const { px, lineHeight, baseLine } = fontMetrics(role, basePx)
  const stepY = lineH > 0 ? lineH : lineHeight
  const left = Math.max(0, Math.trunc(rx))
  const right = Math.min(fb.width, Math.trunc(rx + rw))
  const bottom = Math.min(fb.height, Math.trunc(ry + rh))
  if (left >= right) {
    return
  }

  const blended = new Uint16Array(256)
  const lines = text.split('\n')
  let cursorY = Math.trunc(ry)
  for (const rawLine of lines) {
    const line = rawLine.replace(/\r/g, '')
    if (line.length > 0) {
      const glyph = raster.rasterizeLine(line, role, px, letterSpace)
      if (glyph.width > 0 && glyph.height > 0) {
        const dstX0 = Math.trunc(rx)
        const dstY0 = cursorY + lineHeight - baseLine - glyph.baselineOffset
        const colFirst = Math.max(0, left - dstX0)
        const colEnd = Math.min(glyph.width, right - dstX0)
        // 与 fbdraw_text 一致：上方不按 rect->y 裁剪，仅裁到帧缓冲上边界 0。
        const rowFirst = Math.max(0, -dstY0)
        const rowEnd = Math.min(glyph.height, bottom - dstY0)
        for (let row = rowFirst; row < rowEnd; row++) {
          const aOff = row * glyph.width
          const fbOff = (dstY0 + row) * fb.width + dstX0
          for (let col = colFirst; col < colEnd; col++) {
            let pa = glyph.alpha[aOff + col]!
            if (colorA !== 255) {
              pa = Math.trunc((pa * colorA + 127) / 255)
            }
            if (pa === 0) {
              continue
            }
            const pos = fbOff + col
            const bg = pa === 255 ? 0 : fb.pixels[pos]!
            const hit = blended[pa]!
            if (hit !== 0 && (hit >>> 8) === bg) {
              fb.pixels[pos] = hit & 0xFF
            } else {
              const argb = blendOverAt(fb.pal.color(bg), srcR, srcG, srcB, pa)
              const idx = fb.pal.index(argb)
              fb.pixels[pos] = idx
              blended[pa] = (bg << 8) | idx
            }
          }
        }
      }
    }
    cursorY += stepY
  }
}

function drawTextToArgb (
  buf: Uint32Array,
  bufW: number,
  bufH: number,
  rx: number,
  ry: number,
  rw: number,
  rh: number,
  text: string,
  role: FontRole,
  basePx: number,
  color: number,
  letterSpace: number,
  raster: GlyphRasterizer,
) {
  const colorA = (color >>> 24) & 0xFF
  if (colorA === 0 || !text) {
    return
  }
  const srcR = (color >>> 16) & 0xFF
  const srcG = (color >>> 8) & 0xFF
  const srcB = color & 0xFF
  const { px, lineHeight, baseLine } = fontMetrics(role, basePx)
  const left = Math.max(0, Math.trunc(rx))
  const right = Math.min(bufW, Math.trunc(rx + rw))
  const bottom = Math.min(bufH, Math.trunc(ry + rh))
  if (left >= right) {
    return
  }

  const glyph = raster.rasterizeLine(text.replace(/\r/g, ''), role, px, letterSpace)
  if (glyph.width <= 0 || glyph.height <= 0) {
    return
  }
  const dstX0 = Math.trunc(rx)
  const dstY0 = Math.trunc(ry) + lineHeight - baseLine - glyph.baselineOffset
  const colFirst = Math.max(0, left - dstX0)
  const colEnd = Math.min(glyph.width, right - dstX0)
  const rowFirst = Math.max(0, -dstY0)
  const rowEnd = Math.min(glyph.height, bottom - dstY0)
  for (let row = rowFirst; row < rowEnd; row++) {
    const aOff = row * glyph.width
    const bOff = (dstY0 + row) * bufW + dstX0
    for (let col = colFirst; col < colEnd; col++) {
      let pa = glyph.alpha[aOff + col]!
      if (colorA !== 255) {
        pa = Math.trunc((pa * colorA + 127) / 255)
      }
      if (pa === 0) {
        continue
      }
      buf[bOff + col] = blendOverAt(buf[bOff + col]!, srcR, srcG, srcB, pa)
    }
  }
}

export function fbDrawTextRot90 (
  fb: C8Surface,
  rx: number,
  ry: number,
  rw: number,
  rh: number,
  text: string,
  role: FontRole,
  basePx: number,
  color: number,
  letterSpace: number,
  raster: GlyphRasterizer,
) {
  const bufW = Math.trunc(rh)
  const bufH = Math.trunc(rw)
  if (bufW <= 0 || bufH <= 0 || !text) {
    return
  }
  const buf = new Uint32Array(bufW * bufH)
  drawTextToArgb(buf, bufW, bufH, 0, 0, bufW, bufH, text, role, basePx, color, letterSpace, raster)
  for (let y = ry; y < ry + rh; y++) {
    for (let x = rx; x < rx + rw; x++) {
      const localX = y - ry
      const localY = (rw - 1) - (x - rx)
      if (localX < 0 || localX >= bufW || localY < 0 || localY >= bufH) {
        continue
      }
      const pixel = buf[localY * bufW + localX]!
      const pa = (pixel >>> 24) & 0xFF
      if (pa === 0) {
        continue
      }
      fbBlendPx(fb, x, y, (pixel >>> 16) & 0xFF, (pixel >>> 8) & 0xFF, pixel & 0xFF, pa)
    }
  }
}

export function fbDrawTextRot90Split (
  fb: C8Surface,
  rx: number,
  ry: number,
  wLogical: number,
  rh: number,
  text: string,
  role: FontRole,
  basePx: number,
  color: number,
  letterSpaceLogical: number,
  raster: GlyphRasterizer,
) {
  const baseW = S(wLogical)
  const ls = S(letterSpaceLogical)
  const { px } = fontMetrics(role, basePx)
  const spaceIdx = text.indexOf(' ')
  if (spaceIdx === -1) {
    fbDrawTextRot90(fb, rx, ry, baseW, rh, text, role, basePx, color, ls, raster)
    fbDrawTextRot90(fb, rx + S(1), ry, baseW, rh, text, role, basePx, color, ls, raster)
  } else {
    const boldPart = text.slice(0, spaceIdx)
    const regPart = text.slice(spaceIdx + 1)
    let boldPx = raster.measureWidth(boldPart, role, px, ls)
    if (boldPx > rh) {
      boldPx = rh
    }
    const spaceGap = S(6)
    if (boldPx > 0 && boldPart.length > 0) {
      fbDrawTextRot90(fb, rx, ry, baseW, boldPx, boldPart, role, basePx, color, ls, raster)
      fbDrawTextRot90(fb, rx + S(1), ry, baseW, boldPx, boldPart, role, basePx, color, ls, raster)
    }
    const regY = ry + boldPx + spaceGap
    const regH = ry + rh - regY
    if (regH > 0 && regPart.length > 0) {
      fbDrawTextRot90(fb, rx, regY, baseW, regH, regPart, role, basePx, color, ls, raster)
    }
  }
}

export function fbDrawBarcodeRot90 (
  fb: C8Surface,
  rx: number,
  ry: number,
  rw: number,
  rh: number,
  str: string,
  role: FontRole,
  basePx: number,
  raster: GlyphRasterizer,
) {
  const bufW = Math.trunc(rh)
  const bufH = Math.trunc(rw)
  if (bufW <= 0 || bufH <= 0) {
    return
  }

  const buf = new Uint32Array(bufW * bufH)
  buf.fill(0xFF_FF_FF_FF)

  const { lineHeight: fontHeight } = fontMetrics(role, basePx)
  const barcodeHeight = bufH - fontHeight - S(3)
  if (barcodeHeight < 0) {
    return
  }

  const bars = code128EncodeGs1(str)
  let firstBarIndex = 0
  let firstBarOccurred = false
  for (const [i, bar] of bars.entries()) {
    const barIndex = i - firstBarIndex
    if (barIndex < 0) {
      continue
    }
    if (barIndex > Math.trunc(bufW / 2)) {
      break
    }
    if (bar! !== 0) {
      if (!firstBarOccurred) {
        firstBarIndex = i
        firstBarOccurred = true
      }
      const bx = (i - firstBarIndex) * 2
      if (bx + 1 < bufW) {
        for (let y = 0; y < barcodeHeight; y++) {
          const row = y * bufW + bx
          buf[row] = 0xFF_00_00_00
          buf[row + 1] = 0xFF_00_00_00
        }
      }
    }
  }

  drawTextToArgb(buf, bufW, bufH, 0, barcodeHeight + S(3), bufW, fontHeight, str, role, basePx, 0xFF_00_00_00, 0, raster)

  for (let y = ry; y < ry + rh; y++) {
    for (let x = rx; x < rx + rw; x++) {
      const localX = (rh - 1) - (y - ry)
      const localY = x - rx
      if (localX >= 0 && localX < bufW && localY >= 0 && localY < bufH) {
        fbWritePx(fb, x, y, buf[localY * bufW + localX]!)
      }
    }
  }
}

export function profileGlyphs (src: string, role: FontRole, basePx: number, raster: GlyphRasterizer, maxBytes = 220): string {
  const { px } = fontMetrics(role, basePx)
  const encoder = new TextEncoder()
  let out = ''
  let usedBytes = 0
  for (const ch of src) {
    const cp = ch.codePointAt(0) ?? 0
    if (cp === 0xFE_0E || cp === 0xFE_0F || cp === 0x20_0D) {
      continue
    }
    let next = ch
    if (cp < 32 || cp === 0x30_00) {
      next = ' '
    } else if (!raster.hasGlyph(cp, role, px)) {
      next = '·'
    }
    const len = encoder.encode(next).length
    if (usedBytes + len >= maxBytes) {
      break
    }
    out += next
    usedBytes += len
  }
  return out
}

export function textLine (
  fb: C8Surface,
  x: number,
  y: number,
  w: number,
  rawText: string,
  roleIn: FontRole,
  sizeIn: number,
  minSize: number,
  color: number,
  raster: GlyphRasterizer,
) {
  const s = rawText.replace(/^[ \t\r\n]+/, '')
  if (!s) {
    return
  }
  let role = roleIn
  if (role === 'display') {
    for (let i = 0; i < s.length; i++) {
      if ((s.codePointAt(i) ?? 0) >= 128) {
        role = 'body'
        break
      }
    }
  }
  let size = sizeIn
  while (size > minSize && raster.measureWidth(s, role, S(size), 0) > S(w)) {
    size--
  }
  fbDrawText(fb, S(x), S(y), S(w), S(size + 3), s, role, size, color, 0, 0, raster)
}

export function themeText (
  fb: C8Surface,
  x: number,
  y: number,
  w: number,
  size: number,
  text: string,
  color: number,
  align: TextAlign,
  raster: GlyphRasterizer,
) {
  if (!text || w <= 0) {
    return
  }
  let clean = profileGlyphs(text, 'body', size, raster, 220)
  if (!clean) {
    return
  }

  let pxBase = size
  let width = raster.measureWidth(clean, 'body', S(pxBase), 0)
  const steps = [24, 20, 16, 14, 12, 10] as const
  for (const step of steps) {
    if (width <= S(w)) {
      break
    }
    if (step >= pxBase) {
      continue
    }
    pxBase = step
    width = raster.measureWidth(clean, 'body', S(pxBase), 0)
  }
  if (width > S(w)) {
    const room = S(w) - raster.measureWidth('…', 'body', S(pxBase), 0)
    let used = 0
    let acc = ''
    for (const ch of clean) {
      const gw = raster.measureGlyphWidth(ch.codePointAt(0) ?? 0, 'body', S(pxBase))
      if (used + gw > room) {
        acc += '…'
        break
      }
      used += gw
      acc += ch
    }
    clean = acc
    width = raster.measureWidth(clean, 'body', S(pxBase), 0)
  }

  const gap = Math.max(S(w) - width, 0)
  const left = S(x) + (align === 'right' ? gap : (align === 'center' ? Math.trunc(gap / 2) : 0))
  const top = S(y) + Math.trunc((S(size) - S(pxBase)) / 2)
  if ((color >>> 0) === 0xFF_FF_FF_FF) {
    fbDrawText(fb, left + S(1), top + S(1), S(w), S(pxBase + 3), clean, 'body', pxBase, 0x80_00_00_00, 0, 0, raster)
  }
  fbDrawText(fb, left, top, S(w), S(pxBase + 3), clean, 'body', pxBase, color, 0, 0, raster)
}

export function themePhase (ms: number, begin: number, end: number): number {
  if (ms <= begin) {
    return 0
  }
  if (ms >= end) {
    return THEME_ONE
  }
  return Math.trunc(((ms - begin) * THEME_ONE) / (end - begin))
}

export function themeScale (value: number, p: number): number {
  return Math.trunc((value * p) / THEME_ONE)
}

export function themeEase (p: number): number {
  const left = THEME_ONE - p
  return THEME_ONE - themeScale(left, left)
}

export function themeBox (fb: C8Surface, x: number, y: number, w: number, h: number, color: number) {
  if (w > 0 && h > 0) {
    fbFillRect(fb, S(x), S(y), S(w), S(h), color)
  }
}

export function themeLine (fb: C8Surface, x1: number, y1: number, x2: number, y2: number, width: number, color: number) {
  if (width < 1) {
    return
  }
  const pen = S(width)
  const half = Math.trunc(pen / 2)
  let x = S(Math.trunc(x1))
  let y = S(Math.trunc(y1))
  const tx = S(Math.trunc(x2))
  const ty = S(Math.trunc(y2))
  const dx = Math.abs(tx - x)
  const dy = Math.abs(ty - y)
  const sx = x < tx ? 1 : -1
  const sy = y < ty ? 1 : -1
  if (dx === 0 || dy === 0) {
    fbFillRect(fb, Math.min(x, tx) - half, Math.min(y, ty) - half, dx + pen, dy + pen, color)
    return
  }
  let error = dx - dy
  for (;;) {
    fbFillRect(fb, x - half, y - half, pen, pen, color)
    if (x === tx && y === ty) {
      break
    }
    const step = error * 2
    if (step > -dy) {
      error -= dy
      x += sx
    }
    if (step < dx) {
      error += dx
      y += sy
    }
  }
}

export function themeRing (fb: C8Surface, cx: number, cy: number, radius: number, width: number, color: number) {
  if (radius < 1 || width < 1) {
    return
  }
  const outer = S(Math.trunc(radius))
  const inner = S(Math.max(0, Math.trunc(radius) - Math.trunc(width)))
  const pcx = S(Math.trunc(cx))
  const pcy = S(Math.trunc(cy))
  let right = outer
  let hole = inner
  for (let dy = 0; dy <= outer; dy++) {
    while (right * right + dy * dy > outer * outer) {
      right--
    }
    while (hole > 0 && (hole - 1) * (hole - 1) + dy * dy >= inner * inner) {
      hole--
    }
    for (let sign = 1; sign >= (dy ? -1 : 1); sign -= 2) {
      const y = pcy + dy * sign
      if (hole === 0) {
        fbFillRect(fb, pcx - right, y, 2 * right + 1, 1, color)
      } else {
        fbFillRect(fb, pcx - right, y, right - hole + 1, 1, color)
        fbFillRect(fb, pcx + hole, y, right - hole + 1, 1, color)
      }
    }
  }
}

export function themeDisc (fb: C8Surface, cx: number, cy: number, radius: number, color: number) {
  themeRing(fb, cx, cy, radius, radius, color)
}

export function themeStar (fb: C8Surface, cx: number, cy: number, radius: number, color: number) {
  if (radius < 1) {
    return
  }
  const r = S(Math.trunc(radius))
  const pcx = S(Math.trunc(cx))
  const pcy = S(Math.trunc(cy))
  for (let y = -r; y <= r; y++) {
    const d = r - Math.abs(y)
    const w = Math.trunc((d * d) / (r * 2))
    fbFillRect(fb, pcx - w, pcy + y, 2 * w + 1, 1, color)
  }
}
