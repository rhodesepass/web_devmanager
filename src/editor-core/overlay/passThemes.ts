// 对齐 drm_app_neo/src/overlay/pass_stage.c、pass_celestial.c、pass_signal.c、pass_verdict.c 的七套主题通行证。

import type { C8Palette } from './c8pal'
import type { ArgbImage, C8Surface, GlyphRasterizer } from './fbdraw'
import {

  createC8Surface,
  fbBlendPx,
  fbCopyRect,
  FBDRAW_BAYER8,
  fbDrawText,
  fbFillRect,
  fbWritePx,
  fitImage,
  LV_TRIGO_SIN_MAX,
  lvTrigoSin,
  OVERLAY_WIDTH,
  S,
  THEME_ONE,
  themeBox,
  themeDisc,
  themeEase,
  themeLine,
  themePhase,
  themeRing,
  themeScale,
  themeStar,
  themeText,
  UI_SCALE,
} from './fbdraw'

export interface PassProfile {
  name: string
  alias: string
  group: string
  role: string
  code: string
  tag: string
  quote: string
  detail: string
  rating: number
}

export interface PassImages {
  icon?: ArgbImage | null
  logo?: ArgbImage | null
}

export interface PassCardState {
  type: ThemeDesignId
  art: C8Surface
  accent: number
  hasLogo: boolean
  verdict?: VerdictLayers
}

export interface ThemeFrame {
  card: PassCardState
  screen: C8Surface
  part: C8Surface
  x: number
  y: number
  ms: number
  prevMs: number
  exitMs: number
  idleMs: number
}

export type ThemeDesignId
  = | 'bangdream'
    | 'manosaba'
    | 'starrail'
    | 'genshin'
    | 'zzz'
    | 'wuwa'
    | 'danganronpa_v3'

export interface PassDesign {
  accent: number
  colors: readonly number[]
  prepare: (card: PassCardState, profile: PassProfile, images: PassImages, raster: GlyphRasterizer) => void
  draw: (f: ThemeFrame) => void
  idle: (f: ThemeFrame) => void
}

export function themeRegion (f: ThemeFrame, x: number, y: number, w: number, h: number): C8Surface {
  if (x < 0 || y < 0 || w <= 0 || h <= 0 || w > 360 - x || h > 640 - y || w * h > 66_000) {
    f.part.width = 0
    f.part.height = 0
    return f.part
  }
  f.x = S(x)
  f.y = S(y)
  f.part.width = S(w)
  f.part.height = S(h)
  f.part.pixels.fill(0, 0, f.part.width * f.part.height)
  return f.part
}

export function themeReveal (f: ThemeFrame, xIn: number, yIn: number, wIn: number, hIn: number, dx: number, dy: number) {
  let x = xIn
  let y = yIn
  let w = wIn
  let h = hIn
  if (x < 0) {
    w += x
    x = 0
  }
  if (y < 0) {
    h += y
    y = 0
  }
  const width = Math.min(S(w), f.part.width - S(x))
  const height = Math.min(S(h), f.part.height - S(y))
  if (width <= 0 || height <= 0) {
    return
  }
  fbCopyRect(f.card.art, f.x + S(x), f.y + S(y), width, height, f.part, S(x) + S(dx), S(y) + S(dy), width, height)
}

export function themePresent (f: ThemeFrame) {
  if (f.part.width <= 0 || f.part.height <= 0) {
    return
  }
  fbCopyRect(f.part, 0, 0, f.part.width, f.part.height, f.screen, f.x, f.y, f.part.width, f.part.height)
}

function idlePatch (f: ThemeFrame, x: number, y: number, w: number, h: number): C8Surface {
  const fb = themeRegion(f, x, y, w, h)
  themeReveal(f, 0, 0, w, h, 0, 0)
  return fb
}

function passImg (fb: C8Surface, img: ArgbImage | null | undefined, x: number, y: number, w: number, h: number): boolean {
  if (!img || x < 0 || y < 0 || w <= 0 || h <= 0 || S(x + w) > fb.width || S(y + h) > fb.height) {
    return false
  }
  return fitImage(fb, img, x, y, w, h)
}

const WHITE = 0xFF_FF_FF_FF

// ============================================================================
// 1. BanG Dream! & 2. 魔法少女的魔女审判 (pass_stage.c)
// ============================================================================

const STAGE_NIGHT = 0xFF_18_15_30
const STAGE_VELVET = 0xFF_30_25_50
const STAGE_LILAC = 0xFF_DD_D5_FE
const STAGE_AQUA = 0xFF_73_F3_EE
const STAGE_SHADE = 0x60_00_00_00
const STAGE_GROOVE = 0xFF_61_44_88
const STAGE_IRIS = 0xFF_93_6D_CC
const BEAM_START = 8
const BEAM_STEPS = 9

const STAGE_COLORS = [
  STAGE_NIGHT, STAGE_VELVET, STAGE_LILAC, STAGE_AQUA, STAGE_SHADE, 0xE8_18_15_30, STAGE_GROOVE, STAGE_IRIS,
  0x0A_FF_72_BC, 0x14_FF_72_BC, 0x21_FF_72_BC, 0x2F_FF_72_BC, 0x3F_FF_72_BC,
  0x52_FF_72_BC, 0x68_FF_72_BC, 0x82_FF_72_BC, 0xA3_FF_72_BC,
  0x0A_73_F3_EE, 0x14_73_F3_EE, 0x21_73_F3_EE, 0x2F_73_F3_EE, 0x3F_73_F3_EE,
  0x52_73_F3_EE, 0x68_73_F3_EE, 0x82_73_F3_EE, 0xA3_73_F3_EE,
] as const

function contrastingInk (color: number): number {
  const light = 3 * ((color >>> 16) & 255) + 6 * ((color >>> 8) & 255) + (color & 255)
  return light >= 1250 ? STAGE_NIGHT : WHITE
}

function beat (t: number, period: number): number {
  return Math.trunc((Math.abs(lvTrigoSin(Math.trunc((t * 360) / period))) * THEME_ONE) / 32_768)
}

function barRest (i: number): number {
  return 2 + ((i * 19 + i * i * 7) % 13)
}

function barInk (i: number, accent: number): number {
  return i % 9 < 3 ? STAGE_AQUA : (i % 9 === 4 ? WHITE : accent)
}

function waveform (fb: C8Surface, y: number, t: number, height: number, pulse: number, accent: number) {
  for (let i = 0; i < 65; i++) {
    const dynamic = beat(t + 23 * i, 496) + beat(t + 87 * i, 780)
    const rest = barRest(i)
    const h = themeScale(rest + themeScale(Math.trunc(dynamic / 82) - rest, pulse), height)
    const x = 18 + i * 5
    if (h > 0) {
      themeBox(fb, x, y - h, 3, h, barInk(i, accent))
    }
    if (h > 6) {
      themeBox(fb, x, y - h - 3, 3, 1, WHITE)
    }
  }
}

function vinylGloss (fb: C8Surface, cx: number, cy: number, end: number, span: number) {
  for (let i = 0; i < span; i++) {
    const a = (end - i) % 360
    const x = lvTrigoSin(a + 90)
    const y = lvTrigoSin(a)
    const tone = i < 4 ? STAGE_IRIS : (i < 13 ? STAGE_GROOVE : STAGE_VELVET)
    for (let sign = -1; sign <= 1; sign += 2) {
      themeLine(
        fb,
        cx + Math.trunc((sign * 34 * x) / 32_768),
        cy + Math.trunc((sign * 34 * y) / 32_768),
        cx + Math.trunc((sign * 58 * x) / 32_768),
        cy + Math.trunc((sign * 58 * y) / 32_768),
        1,
        tone,
      )
    }
  }
}

function vinylSurface (fb: C8Surface, cx: number, cy: number, angle: number) {
  for (let r = 34; r < 59; r += 4) {
    themeRing(fb, cx, cy, r, 1, STAGE_VELVET)
  }
  vinylGloss(fb, cx, cy, angle, 24)
  themeStar(fb, cx - 41, cy - 30, 6, STAGE_AQUA)
  themeStar(fb, cx - 33, cy - 37, 3, WHITE)
}

function spotlights (f: ThemeFrame, fb: C8Surface) {
  const t = f.ms
  let power = themeScale(themePhase(t, 0, 360), THEME_ONE - themePhase(t, 1370, 2200))
  power = themeScale(power, THEME_ONE - themePhase(f.exitMs, 0, 260))
  const length = themeScale(96, power)
  if (!length) {
    return
  }
  for (let i = 0; i < 4; i++) {
    const x = i * 90 + 45
    const tilt = Math.trunc((lvTrigoSin((Math.trunc(t / 4) + 96 * i) % 360) * 84) / 32_768)
    const baseIdx = BEAM_START + (i % 2) * BEAM_STEPS
    for (let y = 0; y < length; y++) {
      const level = BEAM_STEPS - 1 - Math.trunc((y * (BEAM_STEPS - 1)) / length)
      const mid = x + Math.trunc((tilt * y) / 96)
      const r = 3 + Math.trunc(y / 4)
      themeBox(fb, mid - r, 54 + y, 2 * r, 1, STAGE_COLORS[baseIdx + level - 1]!)
      themeBox(fb, mid - Math.trunc(r / 2), 54 + y, r, 1, STAGE_COLORS[baseIdx + level]!)
    }
    const glint = themeScale(10, power)
    if (glint) {
      themeStar(fb, x, 57, glint, WHITE)
    }
  }
}

export const themeBangdream: PassDesign = {
  accent: 0xFF_FF_47_8C,
  colors: STAGE_COLORS,
  prepare (card, p, images, raster) {
    const fb = card.art
    const color = card.accent
    const ink = contrastingInk(color)
    for (let y = 0; y < 31; y++) {
      const x = 23 - Math.trunc(y / 3)
      themeBox(fb, x, 17 + y, 222, 1, 0xE8_18_15_30)
      themeBox(fb, x, 17 + y, 52, 1, color)
      themeBox(fb, x + 224, 17 + y, 4, 1, STAGE_AQUA)
      themeBox(fb, x + 230, 17 + y, 2, 1, WHITE)
    }
    themeDisc(fb, 30, 32, 3, ink)
    themeText(fb, 39, 25, 31, 13, 'LIVE', ink, 'left', raster)
    themeText(fb, 79, 25, 149, 14, p.group || 'LIVE SESSION', WHITE, 'left', raster)
    if (!passImg(fb, images.logo, 261, 9, 86, 44)) {
      for (let i = 0; i < 15; i++) {
        const h = 4 + Math.trunc(beat(i * 90, 960) / 55)
        themeBox(fb, 270 + i * 5, 32 - Math.trunc(h / 2), 3, h, STAGE_SHADE)
        themeBox(fb, 269 + i * 5, 31 - Math.trunc(h / 2), 3, h, i < 8 ? STAGE_AQUA : color)
      }
    }

    waveform(fb, 493, 0, THEME_ONE, 0, color)
    themeDisc(fb, 77, 562, 62, STAGE_SHADE)
    themeDisc(fb, 74, 559, 62, STAGE_NIGHT)
    themeRing(fb, 74, 559, 62, 2, color)
    vinylSurface(fb, 74, 559, 156)
    themeDisc(fb, 74, 559, 30, color)
    themeRing(fb, 74, 559, 27, 1, ink)
    if (!passImg(fb, images.icon, 58, 538, 32, 26)) {
      themeDisc(fb, 74, 550, 7, ink)
      themeDisc(fb, 74, 550, 3, color)
    }
    themeText(fb, 52, 564, 44, 10, p.code || 'SIDE A', ink, 'center', raster)

    for (let y = 0; y < 128; y++) {
      const bevel = Math.max(0, y - 113)
      themeBox(fb, 145, 499 + y, 203 - bevel, 1, STAGE_SHADE)
      themeBox(fb, 142, 496 + y, 203 - bevel, 1, y < 77 ? STAGE_NIGHT : STAGE_VELVET)
      themeBox(fb, 340 - bevel, 496 + y, 5, 1, color)
    }
    for (let y = 0; y < 18; y++) {
      themeBox(fb, 142, 496 + y, 89 - Math.trunc(y / 2), 1, color)
    }
    themeText(fb, 148, 498, 73, 12, p.tag || 'ARTIST', ink, 'left', raster)
    themeText(fb, 234, 499, 98, 12, p.role, STAGE_LILAC, 'right', raster)
    themeText(fb, 151, p.alias ? 518 : 528, 182, 32, p.name, WHITE, 'left', raster)
    themeText(fb, 152, 553, 179, 12, p.alias, STAGE_AQUA, 'left', raster)
    themeText(fb, 152, p.detail ? 578 : 589, 179, 14, p.quote, WHITE, 'left', raster)
    themeText(fb, 152, p.quote ? 600 : 589, p.rating ? 127 : 172, 12, p.detail, STAGE_LILAC, 'left', raster)
    for (let i = 0; i < p.rating; i++) {
      themeStar(fb, 322 - i * 8, 607, 3, STAGE_AQUA)
    }
  },
  draw (f) {
    const t = f.ms
    const exit = f.exitMs
    if (f.prevMs < 2200 || exit >= 0) {
      const head = themeRegion(f, 0, 0, 360, 150)
      spotlights(f, head)
      const slide = themeEase(themePhase(t, 140, 660))
      const leave = themePhase(exit, 10, 345)
      const offset = themeScale(260, THEME_ONE - slide) + themeScale(260, leave)
      themeReveal(f, 0, 8, 255, 47, -offset, 0)
      const logo = themeEase(themePhase(t, 370, 820))
      themeReveal(f, 255, 8, 105, 47, themeScale(106, THEME_ONE - logo + leave), 0)
      themePresent(f)
    }

    const ticket = themeRegion(f, 0, 460, 360, 180)
    const intro = themeEase(themePhase(t, 530, 1220))
    const fall = themePhase(exit, 100, 500)
    let dy = themeScale(147, THEME_ONE - intro) + themeScale(146, themeScale(fall, fall))
    const bounce = THEME_ONE - Math.abs(2 * themePhase(t, 1060, 1410) - THEME_ONE)
    dy -= themeScale(6, bounce)
    const vinyl = themeEase(themePhase(t, 340, 1000))
    const split = themeEase(themePhase(exit, 0, 380))
    const dx = -themeScale(142, THEME_ONE - vinyl + split)
    themeReveal(f, 0, 36, 141, 144, dx, 0)
    themeReveal(f, 141, 36, 219, 144, 0, dy)
    if (vinyl && t < 2820) {
      const spin = themeEase(themePhase(t, 340, 2820))
      const end = 456 + themeScale(780, spin)
      const span = themeScale(28, THEME_ONE - themePhase(t, 2200, 2820))
      vinylGloss(ticket, 74 + dx, 99, end, span)
    }
    const height = themeScale(themePhase(t, 300, 850), THEME_ONE - themePhase(exit, 0, 260))
    const pulse = THEME_ONE - themePhase(t, 2240, 3000)
    waveform(ticket, 33, t, height, pulse, f.card.accent)
    themePresent(f)
  },
  idle (f) {
    const t = f.idleMs % 4000
    const pulse = beat(t, 8000)
    let fb = themeRegion(f, 18, 465, 323, 28)
    themeReveal(f, 0, 0, 323, 28, 0, 0)
    for (let i = 0; i < 65; i++) {
      const mix = Math.trunc((beat(t + 23 * i, 1000) + beat(t + 87 * i, 1600)) / 2)
      const rise = themeScale(11, themeScale(mix, pulse))
      if (!rise) {
        continue
      }
      const x = 5 * i
      const y = 28 - barRest(i)
      themeBox(fb, x, y - 3, 3, 1, 0)
      themeBox(fb, x, y - rise, 3, rise, barInk(i, f.card.accent))
      if (y - rise < 22) {
        themeBox(fb, x, y - rise - 3, 3, 1, WHITE)
      }
    }
    themePresent(f)

    fb = themeRegion(f, 14, 499, 121, 121)
    themeReveal(f, 0, 0, 121, 121, 0, 0)
    const turn = Math.trunc(((f.idleMs % 12_000) * 360) / 12_000)
    if (turn) {
      themeRing(fb, 60, 60, 59, 27, STAGE_NIGHT)
      vinylSurface(fb, 60, 60, 156 + turn)
    }
    themePresent(f)
  },
}

const FILE_WINE = 0xFF_56_15_2C
const FILE_GILT = 0xFF_CB_98_56
const FILE_IVORY = 0xFF_FF_F1_D4
const FILE_FIBRE = 0xFF_ED_D9_B6
const FILE_EDGE = 0xFF_A7_84_61
const FILE_INK = 0xFF_33_20_27
const FILE_COPPER = 0xFF_91_64_45

const FILE_COLORS = [
  FILE_WINE, FILE_GILT, FILE_IVORY, FILE_FIBRE, FILE_EDGE, FILE_INK, FILE_COPPER, STAGE_NIGHT, STAGE_SHADE,
] as const

function solidDiamond (fb: C8Surface, x: number, y: number, r: number, ink: number) {
  for (let j = -r; j <= r; j++) {
    const w = r - Math.abs(j)
    themeBox(fb, x - w, y + j, 2 * w + 1, 1, ink)
  }
}

export const themeManosaba: PassDesign = {
  accent: 0xFF_B3_26_49,
  colors: FILE_COLORS,
  prepare (card, p, images, raster) {
    const fb = card.art
    for (let y = 0; y < 35; y++) {
      const span = 178 + Math.abs(17 - y)
      themeBox(fb, 0, 19 + y, span, 1, FILE_WINE)
      themeBox(fb, span - 7, 19 + y, 2, 1, FILE_GILT)
    }
    themeBox(fb, 0, 22, 184, 1, FILE_GILT)
    themeBox(fb, 0, 50, 184, 1, FILE_GILT)
    themeBox(fb, 0, 57, 145, 1, FILE_GILT)
    solidDiamond(fb, 145, 57, 3, FILE_GILT)
    solidDiamond(fb, 154, 57, 2, FILE_IVORY)
    solidDiamond(fb, 161, 57, 1, FILE_GILT)
    solidDiamond(fb, 20, 36, 9, FILE_GILT)
    solidDiamond(fb, 20, 36, 7, FILE_WINE)
    themeStar(fb, 20, 36, 5, FILE_IVORY)
    themeText(fb, 37, 28, 128, 14, p.group || 'ARCHIVE', FILE_IVORY, 'left', raster)

    for (let x = 0; x < 48; x++) {
      const h = 71 + Math.trunc((Math.abs(x - 24) * 2) / 3)
      themeBox(fb, 290 + x, 0, 1, h, FILE_WINE)
      themeBox(fb, 290 + x, h - 5, 1, 2, FILE_GILT)
    }
    themeBox(fb, 293, 0, 1, 80, FILE_GILT)
    themeBox(fb, 334, 0, 1, 80, FILE_GILT)
    if (!passImg(fb, images.logo, 298, 18, 32, 42)) {
      themeLine(fb, 314, 0, 314, 18, 1, FILE_GILT)
      solidDiamond(fb, 314, 39, 21, FILE_GILT)
      solidDiamond(fb, 314, 39, 19, FILE_WINE)
      themeRing(fb, 314, 39, 12, 1, FILE_GILT)
      themeStar(fb, 314, 39, 10, FILE_IVORY)
      themeDisc(fb, 314, 39, 2, FILE_WINE)
      themeDisc(fb, 314, 65, 2, FILE_IVORY)
    }

    themeBox(fb, 15, 486, 335, 147, STAGE_SHADE)
    themeBox(fb, 11, 482, 335, 147, FILE_WINE)
    for (let i = 0; i < 14; i++) {
      themeBox(fb, 27 + i, 468 + i, 103 - 2 * i, 1, FILE_WINE)
    }
    themeText(fb, 39, 469, 78, 10, 'CASE FILE', FILE_IVORY, 'center', raster)
    let grain = 1707
    let tear = 3
    for (let x = 0; x < 325; x++) {
      grain = (Math.imul(grain, 1_664_525) + 1_013_904_223) >>> 0
      tear = Math.min(6, Math.max(0, tear + (grain % 3) - 1))
      const rough = 1 + ((grain >>> 8) % 3)
      themeBox(fb, 16 + x, 484, 1, 134 + tear, FILE_IVORY)
      themeBox(fb, 16 + x, 618 + tear - rough, 1, rough, FILE_FIBRE)
    }
    for (let i = 0; i < 140; i++) {
      themeBox(fb, 18 + ((i * 97) % 319), 488 + ((i * 31 + i * i * 7) % 125), 1 + (i % 3), 1, FILE_FIBRE)
    }
    themeBox(fb, 23, 484, 2, 136, FILE_EDGE)
    themeBox(fb, 27, 484, 1, 136, FILE_FIBRE)
    for (let i = 0; i < 4; i++) {
      const y = 499 + i * 34
      themeDisc(fb, 22, y, 4, FILE_COPPER)
      themeBox(fb, 7, y - 2, 17, 5, FILE_INK)
      themeBox(fb, 8, y - 1, 14, 2, FILE_GILT)
    }
    themeText(fb, 38, p.alias ? 490 : 501, 197, 32, p.name, FILE_INK, 'left', raster)
    themeText(fb, 39, 527, 200, 12, p.alias, FILE_WINE, 'left', raster)
    themeText(fb, 240, 493, 87, 13, p.code, FILE_WINE, 'right', raster)
    themeBox(fb, 39, 547, 190, 1, FILE_EDGE)
    solidDiamond(fb, 229, 547, 3, FILE_COPPER)
    if (p.role) {
      solidDiamond(fb, 43, 563, 4, FILE_WINE)
      themeText(fb, 54, 554, 179, 14, p.role, FILE_WINE, 'left', raster)
    }
    themeText(fb, 39, 575, 196, 14, p.quote, FILE_INK, 'left', raster)
    themeText(fb, 39, 599, 198, 11, p.detail, FILE_COPPER, 'left', raster)
    for (let i = 0; i < p.rating; i++) {
      solidDiamond(fb, 286 + (2 * i - p.rating + 1) * 6, 607, 3, FILE_WINE)
    }

    const cx = 286
    const cy = 557
    const ink = contrastingInk(card.accent)
    themeDisc(fb, cx + 1, cy + 2, 39, FILE_EDGE)
    themeDisc(fb, cx, cy, 39, FILE_WINE)
    themeDisc(fb, cx, cy, 36, card.accent)
    themeRing(fb, cx, cy, 33, 1, ink)
    themeRing(fb, cx, cy, 30, 1, ink)
    for (let i = 0; i < 20; i++) {
      const deg = i * 18
      const x = cx + Math.trunc((32 * lvTrigoSin(deg + 90)) / 32_768)
      const y = cy + Math.trunc((32 * lvTrigoSin(deg)) / 32_768)
      themeDisc(fb, x, y, 1, ink)
    }
    if (!passImg(fb, images.icon, cx - 10, cy - 26, 20, 19)) {
      themeStar(fb, cx, cy - 17, 7, ink)
      themeStar(fb, cx - 12, cy - 14, 3, ink)
      themeStar(fb, cx + 12, cy - 14, 3, ink)
    }
    themeBox(fb, cx - 42, cy - 7, 84, 20, FILE_WINE)
    themeBox(fb, cx - 41, cy - 5, 82, 1, FILE_GILT)
    themeBox(fb, cx - 41, cy + 10, 82, 1, FILE_GILT)
    themeText(fb, cx - 38, cy - 3, 76, 12, p.tag || 'FILED', FILE_IVORY, 'center', raster)
    solidDiamond(fb, cx, cy + 21, 4, ink)
    themeBox(fb, cx - 12, cy + 21, 25, 1, ink)
  },
  draw (f) {
    const t = f.ms
    const exit = f.exitMs
    if (f.prevMs < 1010 || exit >= 0) {
      themeRegion(f, 0, 0, 360, 112)
      const group = themeEase(themePhase(t, 130, 755))
      const retreat = themeEase(themePhase(exit, 85, 480))
      themeReveal(f, 0, 0, 204, 112, -themeScale(204, THEME_ONE - group + retreat), 0)
      const mark = themeEase(themePhase(t, 0, 680))
      const sway = THEME_ONE - Math.abs(2 * themePhase(t, 580, 1010) - THEME_ONE)
      const lift = themeEase(themePhase(exit, 0, 340))
      themeReveal(f, 279, 0, 81, 112, themeScale(4, sway), -themeScale(90, THEME_ONE - mark + lift))
      themePresent(f)
    }
    const fb = themeRegion(f, 0, 460, 360, 180)
    const unfold = themeEase(themePhase(t, 360, 1580))
    const close = themeScale(180, themeEase(themePhase(exit, 0, 480)))
    const edge = themeScale(180, unfold) - close
    if (edge > 0) {
      themeReveal(f, 0, 0, 360, edge, 0, 0)
      if (t < 1940 && edge > 55) {
        themeBox(fb, 242, 55, 89, Math.min(86, edge - 55), FILE_IVORY)
      }
      if (edge > 86 && t < 1890) {
        const x = 39 + themeScale(190, themePhase(t, 1330, 1890))
        themeBox(fb, x, 84, 233 - x, 7, FILE_IVORY)
      }
      if (edge < 170) {
        themeBox(fb, 15, edge - 6, 329, 7, FILE_EDGE)
        themeBox(fb, 15, edge - 7, 329, 5, FILE_FIBRE)
        themeBox(fb, 15, edge - 6, 329, 2, FILE_IVORY)
      }
    }
    if (exit <= 0) {
      const pen = themePhase(t, 1330, 1890)
      if (pen && pen < THEME_ONE) {
        const x = 39 + themeScale(190, pen)
        themeLine(fb, x, 87, x + 14, 65, 2, FILE_WINE)
        themeLine(fb, x + 6, 77, x + 14, 65, 4, FILE_GILT)
      }
      const hit = themePhase(t, 1760, 1940)
      if (hit && hit < THEME_ONE) {
        const r = 39 + themeScale(27, THEME_ONE - hit)
        themeRing(fb, 286, 97, r, 2, FILE_WINE)
        themeRing(fb, 286, 97, r - 5, 1, FILE_GILT)
      }
      const spread = themePhase(t, 1940, 2620)
      if (spread && spread < THEME_ONE) {
        const r = 41 + themeScale(24, themeEase(spread))
        for (let i = 0; i < 10; i++) {
          const x = 286 + Math.trunc((r * lvTrigoSin(90 + 36 * i)) / 32_768)
          const y = 97 + Math.trunc((r * lvTrigoSin(36 * i)) / 32_768)
          const radius = themeScale(5, THEME_ONE - spread)
          if (radius) {
            themeStar(fb, x, y, radius, i % 2 ? FILE_WINE : FILE_GILT)
          }
        }
      }
      const flash = themePhase(t, 2350, 3000)
      const glint = themeScale(7, THEME_ONE - Math.abs(2 * flash - THEME_ONE))
      if (glint) {
        themeStar(fb, 259 + themeScale(54, flash), 78 - themeScale(12, flash), glint, WHITE)
      }
    }
    themePresent(f)
  },
  idle (f) {
    const t = f.idleMs % 8000
    let fb = themeRegion(f, 246, 516, 80, 34)
    themeReveal(f, 0, 0, 80, 34, 0, 0)
    const q = themePhase(t, 0, 5600)
    if (q && q < THEME_ONE) {
      const angle = 205 + themeScale(130, q)
      const size = themeScale(5, beat(t, 11_200))
      for (let i = 0; i < size * 3; i++) {
        const x = 40 + Math.trunc((34 * lvTrigoSin(angle - i + 90)) / 32_768)
        const y = 41 + Math.trunc((34 * lvTrigoSin(angle - i)) / 32_768)
        if (i === 0) {
          themeStar(fb, x, y, size, FILE_IVORY)
        } else {
          themeBox(fb, x, y, 1, 1, i < 5 ? FILE_IVORY : FILE_GILT)
        }
      }
    }
    themePresent(f)

    fb = themeRegion(f, 285, 62, 58, 28)
    themeReveal(f, 0, 0, 58, 28, 0, 0)
    const fold = themePhase(t, 4100, 8000)
    if (fold) {
      const x = themeScale(47, fold)
      const size = themeScale(4, beat(t - 4100, 7800))
      themeStar(fb, 5 + x, 5 + Math.trunc((Math.abs(x - 24) * 2) / 3), size, FILE_IVORY)
    }
    themePresent(f)
  },
}

// ============================================================================
// 3. 崩坏：星穹铁道 & 4. 原神 (pass_celestial.c)
// ============================================================================

const CEL_NIGHT = 0xFF_18_25_3E
const CEL_BLUE_INK = 0xFF_34_47_62
const CEL_PAPER = 0xFF_FF_F0_D0
const CEL_WATERMARK = 0xFF_F1_DF_B7
const CEL_BRASS = 0xFF_B5_8B_46
const CEL_GOLD = 0xFF_FF_CF_76
const CEL_SILK = 0xFF_FF_EF_B6
const CEL_TRAIL = 0x92_FF_D9_96
const CEL_SHADE = 0x90_07_12_28

const TICKET_COLORS = [
  CEL_NIGHT, CEL_BLUE_INK, CEL_PAPER, CEL_WATERMARK, CEL_BRASS, CEL_GOLD, CEL_SILK, CEL_TRAIL, CEL_SHADE,
] as const

function accelerate (p: number): number {
  return themeScale(p, p)
}

function wireDiamond (fb: C8Surface, x: number, y: number, w: number, h: number, color: number) {
  themeLine(fb, x - w, y, x, y - h, 1, color)
  themeLine(fb, x, y - h, x + w, y, 1, color)
  themeLine(fb, x + w, y, x, y + h, 1, color)
  themeLine(fb, x, y + h, x - w, y, 1, color)
}

function caption (
  fb: C8Surface,
  x: number,
  y: number,
  w: number,
  size: number,
  s: string,
  color: number,
  align: 'left' | 'center' | 'right',
  raster: GlyphRasterizer,
) {
  if (!s) {
    return
  }
  themeText(fb, x + 1, y + 1, w, size, s, CEL_SHADE, align, raster)
  themeText(fb, x, y, w, size, s, color, align, raster)
}

function railY (x: number): number {
  return 94 - Math.trunc((x * x) / 1800)
}

const TICKET_Y = 460
const TICKET_H = 180
const TICKET_SEAM = 263

export const themeStarrail: PassDesign = {
  accent: 0xFF_83_DB_EA,
  colors: TICKET_COLORS,
  prepare (c, info, images, raster) {
    const fb = c.art
    themeBox(fb, 16, 18, 3, 34, CEL_GOLD)
    caption(fb, 27, 16, 196, 10, 'INTERSTELLAR   /   LINE', CEL_SILK, 'left', raster)
    caption(fb, 27, 30, 201, 16, info.group, WHITE, 'left', raster)
    passImg(fb, images.logo, 238, 7, 56, 26)
    for (let x = 0; x < 360; x += 6) {
      const y = railY(x)
      const y2 = railY(x + 6)
      themeLine(fb, x, y + 2, x + 6, y2 + 2, 1, CEL_SHADE)
      themeLine(fb, x, y, x + 6, y2, 1, CEL_GOLD)
      themeLine(fb, x, y + 8, x + 6, y2 + 8, 1, CEL_TRAIL)
      themeLine(fb, x, y + 5, x + 1, y + 7, 1, CEL_TRAIL)
    }
    const stops = [38, 123, 201, 304] as const
    for (const [i, x] of stops.entries()) {
      const y = railY(x)
      const r = i === 2 ? 8 : 5
      themeDisc(fb, x, y, r, CEL_NIGHT)
      themeRing(fb, x, y, r, 1, CEL_SILK)
      if (i === 2) {
        wireDiamond(fb, x, y, 11, 14, CEL_GOLD)
        themeStar(fb, x, y, 6, c.accent)
      } else {
        themeDisc(fb, x, y, 2, c.accent)
      }
    }
    themeStar(fb, 92, 71, 3, CEL_SILK)
    themeStar(fb, 315, 63, 4, CEL_SILK)
    themeStar(fb, 150, 107, 2, WHITE)

    for (let y = 481; y < 624; y++) {
      const bevel = Math.max(0, Math.abs(y - 552) - 65)
      themeBox(fb, 12 + bevel, y, TICKET_SEAM - 12 - bevel, 1, y < 506 ? CEL_GOLD : CEL_PAPER)
      themeBox(fb, TICKET_SEAM, y, 85 - bevel, 1, CEL_NIGHT)
    }
    themeBox(fb, 18, 506, 2, 102, CEL_BRASS)
    themeBox(fb, 18, 608, 18, 1, CEL_BRASS)
    themeBox(fb, 18, 615, 232, 2, CEL_BRASS)
    themeBox(fb, 18, 615, 42, 2, CEL_NIGHT)
    themeBox(fb, 23, 489, 4, 8, CEL_NIGHT)
    themeText(fb, 32, 487, 131, 12, 'BOARDING PASS', CEL_NIGHT, 'left', raster)
    themeText(fb, 164, 487, 83, 12, info.role, CEL_NIGHT, 'right', raster)

    themeRing(fb, 210, 553, 40, 1, CEL_WATERMARK)
    themeRing(fb, 210, 553, 35, 1, CEL_WATERMARK)
    for (let i = 0; i < 24; i++) {
      const a = i * 0.261_799_387_8
      const r = i % 3 ? 32 : 26
      themeLine(fb, 210 + Math.cos(a) * r, 553 + Math.sin(a) * r, 210 + Math.cos(a) * 36, 553 + Math.sin(a) * 36, 1, CEL_WATERMARK)
    }
    wireDiamond(fb, 210, 553, 20, 31, CEL_WATERMARK)
    wireDiamond(fb, 210, 553, 31, 20, CEL_WATERMARK)
    themeText(fb, 28, info.alias ? 512 : 520, 216, 28, info.name, CEL_NIGHT, 'left', raster)
    themeText(fb, 29, 547, info.rating ? 143 : 215, 14, info.alias, CEL_BLUE_INK, 'left', raster)
    for (let i = 0; i < info.rating; i++) {
      themeStar(fb, 239 - i * 13, 554, 5, CEL_BRASS)
    }
    themeBox(fb, 29, 570, 216, 1, CEL_BRASS)
    themeText(fb, 29, info.detail ? 577 : 585, 217, 14, info.quote, CEL_NIGHT, 'left', raster)
    themeText(fb, 29, 597, 217, 10, info.detail, CEL_BLUE_INK, 'left', raster)

    themeText(fb, 270, 490, 70, 12, info.code, CEL_SILK, 'center', raster)
    themeRing(fb, 305, 533, 23, 1, CEL_BRASS)
    if (!passImg(fb, images.icon, 289, 517, 32, 32)) {
      themeRing(fb, 305, 533, 17, 1, CEL_GOLD)
      themeLine(fb, 281, 544, 329, 522, 1, c.accent)
      themeStar(fb, 305, 533, 11, CEL_SILK)
      themeDisc(fb, 323, 525, 3, c.accent)
    }
    themeText(fb, 270, 562, 70, 12, info.tag, WHITE, 'center', raster)
    for (let i = 0; i < 16; i++) {
      themeBox(fb, 274 + i * 4, 586, 1 + ((i * i + i * 7 + 1) % 3), 21 - (i % 4), i % 5 ? CEL_SILK : CEL_GOLD)
    }
    themeBox(fb, 274, 612, 62, 1, c.accent)

    for (let y = 492; y < 613; y += 6) {
      themeBox(fb, TICKET_SEAM - 1, y, 2, 3, CEL_BRASS)
    }
    themeDisc(fb, TICKET_SEAM, 481, 6, 0)
    themeDisc(fb, TICKET_SEAM, 623, 6, 0)
    themeDisc(fb, 12, 552, 7, 0)
    themeDisc(fb, 347, 552, 7, 0)
  },
  draw (f) {
    const t = f.ms
    const exit = f.exitMs
    if (f.prevMs < 1210 || exit >= 0) {
      const fb = themeRegion(f, 0, 0, 360, 116)
      const track = themePhase(t, 0, 1210)
      const x = themeScale(408, track)
      const dy = -themeScale(116, accelerate(themePhase(exit, 0, 380)))
      themeReveal(f, 0, 0, Math.min(360, x), 116, 0, dy)
      if (track && track < THEME_ONE) {
        for (let i = 4; i > 0; i--) {
          const tail = x - i * 11
          if (tail >= 0) {
            themeLine(fb, tail, railY(tail) + dy, tail + 10, railY(tail + 10) + dy, 1 + (4 - i), i > 2 ? CEL_GOLD : CEL_SILK)
          }
        }
        themeStar(fb, x, railY(x) + dy, 8, WHITE)
      }
      themePresent(f)
    }
    if (t < 470) {
      return
    }
    const fb = themeRegion(f, 0, TICKET_Y, 360, TICKET_H)
    const mainIn = themeEase(themePhase(t, 470, 1460))
    const stubIn = themeEase(themePhase(t, 1080, 1900))
    const tear = themePhase(exit, 0, 180)
    const mainOut = accelerate(themePhase(exit, 130, 500))
    const stubOut = accelerate(themePhase(exit, 45, 395))
    const x1 = -themeScale(TICKET_SEAM, THEME_ONE - mainIn) - themeScale(TICKET_SEAM, mainOut) - themeScale(5, tear)
    const x2 = themeScale(36, THEME_ONE - stubIn) + themeScale(98, stubOut) + themeScale(8, tear)
    const y2 = themeScale(167, THEME_ONE - stubIn) - themeScale(32, stubOut)
    themeReveal(f, 0, 0, TICKET_SEAM, TICKET_H, x1, themeScale(21, mainOut))
    themeReveal(f, TICKET_SEAM, 0, 360 - TICKET_SEAM, TICKET_H, x2, y2)
    if (tear && tear < THEME_ONE && stubIn === THEME_ONE) {
      const cut = themeScale(132, tear)
      for (let i = 0; i < 4; i++) {
        const y = 26 + cut - i * 10
        if (y >= 26) {
          themeBox(fb, TICKET_SEAM + x1 - i, y, 4 + i * 2, 2, CEL_GOLD)
        }
      }
      themeStar(fb, TICKET_SEAM, 26 + cut, 5, WHITE)
    }
    const punch = themePhase(t, 1890, 2340)
    if (punch && punch < THEME_ONE && exit <= 0) {
      const y = 27 + themeScale(130, punch)
      themeDisc(fb, TICKET_SEAM, y, 5, CEL_NIGHT)
      themeRing(fb, TICKET_SEAM, y, 5, 1, f.card.accent)
      themeStar(fb, TICKET_SEAM, y, 4, WHITE)
    }
    const glint = themePhase(t, 2130, 3000)
    if (glint && glint < THEME_ONE && exit <= 0) {
      const x = 16 + themeScale(324, glint)
      const size = themeScale(9, THEME_ONE - Math.abs(2 * glint - THEME_ONE))
      themeStar(fb, x, 155, size, WHITE)
      if (x > TICKET_SEAM) {
        themeStar(fb, 305, 50, size, CEL_GOLD)
      }
    }
    themePresent(f)
  },
  idle (f) {
    const ms = f.idleMs % 8000
    const head = themeScale(420, themePhase(ms, 0, 6100)) - 10
    for (let x = 0; x < 360; x += 90) {
      const top = railY(x + 90) - 9
      const fb = idlePatch(f, x, top, 90, railY(x) + 10 - top)
      if (head >= x - 7 && head <= x + 125) {
        for (let k = 4; k > 0; k--) {
          const tail = head - 8 * k
          themeLine(fb, tail - x, railY(tail) - top, tail + 8 - x, railY(tail + 8) - top, k === 1 ? 2 : 1, k > 2 ? CEL_TRAIL : f.card.accent)
        }
        themeDisc(fb, head - x, railY(head) - top, 3, f.card.accent)
        themeStar(fb, head - x, railY(head) - top, 7, WHITE)
      }
      themePresent(f)
    }
    const fb = idlePatch(f, 271, 607, 68, 12)
    const q = themePhase(ms, 5700, 8000)
    const r = themeScale(5, THEME_ONE - Math.abs(2 * q - THEME_ONE))
    if (r) {
      themeStar(fb, 3 + themeScale(61, q), 5, r, WHITE)
    }
    themePresent(f)
  },
}

const WIND_LEAF = 0xFF_93_E5_DB
const WIND_BRONZE = 0xFF_BC_98_5E
const WIND_MOON = 0xFF_FF_F7_DD
const WIND_LATTICE = 0xBA_FF_DD_90
const WIND_ABYSS = 0xFF_11_28_38
const WIND_LIGHT = 0xFF_E8_FF_EF

const WIND_COLORS = [
  WIND_LEAF, WIND_BRONZE, WIND_MOON, WIND_LATTICE, WIND_ABYSS, WIND_LIGHT, CEL_GOLD, CEL_SILK, CEL_SHADE,
  0x10_09_20_32, 0x20_09_20_32, 0x30_09_20_32, 0x40_09_20_32,
  0x50_09_20_32, 0x60_09_20_32, 0x70_09_20_32, 0x80_09_20_32,
  0x90_09_20_32, 0xA0_09_20_32, 0xB0_09_20_32, 0xC0_09_20_32,
  0xD0_09_20_32, 0xE0_09_20_32, 0xF0_09_20_32,
] as const

const CONSTELLATION = [
  { x: 212, y: 79 },
  { x: 240, y: 39 },
  { x: 264, y: 59 },
  { x: 308, y: 15 },
  { x: 299, y: 69 },
  { x: 338, y: 85 },
] as const

const WIND_Y = 460
const WIND_H = 180

function crystal (fb: C8Surface, cx: number, cy: number, radius: number, accent: number) {
  const height = Math.trunc((radius * 3) / 2)
  for (let y = -height; y <= height; y++) {
    const w = Math.trunc(((height - Math.abs(y)) * radius) / height)
    themeBox(fb, cx - w, cy + y, w + 1, 1, y < 0 ? WIND_LIGHT : accent)
    themeBox(fb, cx + 1, cy + y, w, 1, y < 0 ? accent : WIND_ABYSS)
  }
  wireDiamond(fb, cx, cy, radius + 2, height + 2, CEL_SILK)
}

function vineY (distance: number): number {
  return 497 - Math.trunc(((distance - 64) * (distance - 64)) / 480)
}

function windsweptLeaf (fb: C8Surface, x: number, y: number, side: number, len: number, color: number) {
  const denom = Math.trunc((len * len) / 4)
  for (let i = 0; i < len; i++) {
    const w = 1 + Math.trunc((7 * (len - i) * i) / denom)
    const rise = Math.trunc((i * (2 * len - i)) / (2 * len))
    themeBox(fb, x + i * side, y - rise - Math.trunc(w / 2), 1, w, color)
    if (w >= 5) {
      themeBox(fb, x + i * side, y - rise + 1, 1, 1, WIND_ABYSS)
    }
  }
}

export const themeGenshin: PassDesign = {
  accent: WIND_LEAF,
  colors: WIND_COLORS,
  prepare (c, info, images, raster) {
    const fb = c.art
    themeLine(fb, 36, 0, 36, 100, 1, WIND_LATTICE)
    themeDisc(fb, 36, 14, 2, CEL_SILK)
    wireDiamond(fb, 36, 48, 22, 29, WIND_BRONZE)
    wireDiamond(fb, 36, 48, 26, 21, CEL_SILK)
    themeDisc(fb, 36, 48, 18, WIND_ABYSS)
    themeRing(fb, 36, 48, 18, 1, c.accent)
    crystal(fb, 36, 48, 8, c.accent)
    themeStar(fb, 36, 90, 5, CEL_GOLD)
    caption(fb, 71, 18, 130, 16, info.group, WIND_MOON, 'left', raster)
    caption(fb, 71, 41, 130, 12, info.role, CEL_SILK, 'left', raster)
    caption(fb, 71, 59, 130, 12, info.tag, WHITE, 'left', raster)
    passImg(fb, images.logo, 71, 81, 92, 34)

    for (let i = 1; i < 6; i++) {
      themeLine(fb, CONSTELLATION[i - 1]!.x, CONSTELLATION[i - 1]!.y, CONSTELLATION[i]!.x, CONSTELLATION[i]!.y, 1, WIND_LATTICE)
    }
    themeLine(fb, 264, 59, 299, 69, 1, WIND_LATTICE)
    for (const [i, pt] of CONSTELLATION.entries()) {
      if (i === 2 || i === 4) {
        wireDiamond(fb, pt.x, pt.y, 8, 11, c.accent)
      }
      themeStar(fb, pt.x, pt.y, i % 2 ? 5 : 7, CEL_SILK)
      themeDisc(fb, pt.x, pt.y, 1, WHITE)
    }
    themeStar(fb, 282, 16, 2, WIND_MOON)
    themeStar(fb, 337, 47, 3, WIND_LEAF)
    themeStar(fb, 234, 86, 3, WIND_LEAF)
    themeStar(fb, 300, 90, 2, CEL_SILK)
    caption(fb, 220, 101, 122, 10, info.code, CEL_SILK, 'right', raster)

    const rampStart = WIND_COLORS.length - 15
    for (let y = 0; y < S(WIND_H); y++) {
      const density = themeScale(15 * 64, themeEase(themePhase(y, 0, S(135))))
      const bayerRow = FBDRAW_BAYER8[y & 7]!
      for (let x = 0; x < S(360); x++) {
        const level = Math.trunc(density / 64) + (bayerRow[x & 7]! < (density % 64) ? 1 : 0)
        if (level > 0) {
          fbWritePx(fb, x, y + S(WIND_Y), WIND_COLORS[rampStart + level - 1]!)
        }
      }
    }

    for (let side = -1; side <= 1; side += 2) {
      for (let d = 20; d < 160; d += 5) {
        const x = 180 + side * d
        const y = vineY(d)
        themeLine(fb, x, y, x + side * 5, vineY(d + 5), 1, CEL_SILK)
        if (d < 145) {
          themeLine(fb, x, y + 3 + Math.trunc((d - 20) / 14), x + side * 5, vineY(d + 5) + 3 + Math.trunc((d - 15) / 14), 1, WIND_LATTICE)
        }
      }
      for (let i = 0; i < 3; i++) {
        const d = 35 + i * 20
        windsweptLeaf(fb, 180 + side * d, vineY(d) - 1, side, 23 - i * 3, i === 1 ? CEL_SILK : c.accent)
      }
      wireDiamond(fb, 180 + side * 116, vineY(116), 7, 5, WIND_BRONZE)
      themeStar(fb, 180 + side * 116, vineY(116), 3, WHITE)
      themeStar(fb, 180 + side * 160, vineY(160), 5, CEL_SILK)
      themeLine(fb, 180 + side * 160, vineY(160) + 5, 180 + side * 160, 531, 1, WIND_LATTICE)
      wireDiamond(fb, 180 + side * 160, 535, 3, 6, c.accent)
      themeLine(fb, 180 + side * 50, 576, 180 + side * 115, 576, 1, WIND_LATTICE)
      wireDiamond(fb, 180 + side * 122, 576, 6, 3, CEL_SILK)
      windsweptLeaf(fb, 180 + side * 129, 576, side, 17, c.accent)
    }
    themeDisc(fb, 180, 486, 23, WIND_ABYSS)
    themeRing(fb, 180, 486, 23, 1, CEL_GOLD)
    themeRing(fb, 180, 486, 19, 1, c.accent)
    themeStar(fb, 180, 464, 4, WIND_MOON)

    if (!passImg(fb, images.icon, 167, 473, 26, 26)) {
      wireDiamond(fb, 180, 486, 14, 14, c.accent)
      themeStar(fb, 180, 486, 15, WIND_MOON)
      themeLine(fb, 169, 486, 191, 486, 1, CEL_SILK)
      themeDisc(fb, 180, 486, 3, WIND_ABYSS)
      themeDisc(fb, 180, 486, 2, c.accent)
    }
    caption(fb, 37, info.alias ? 516 : 524, 286, 28, info.name, WIND_MOON, 'center', raster)
    caption(fb, 37, 549, 286, 14, info.alias, CEL_SILK, 'center', raster)
    if (info.rating) {
      for (let i = 0; i < info.rating; i++) {
        themeStar(fb, 180 + (2 * i + 1 - info.rating) * 9, 576, 6, CEL_GOLD)
      }
    } else {
      wireDiamond(fb, 180, 576, 24, 4, WIND_LATTICE)
      themeStar(fb, 180, 576, 5, c.accent)
    }
    caption(fb, 15, info.detail ? 590 : 598, 330, 14, info.quote, WHITE, 'center', raster)
    caption(fb, 15, 612, 330, 12, info.detail, WIND_LIGHT, 'center', raster)
  },
  draw (f) {
    const t = f.ms
    const exit = f.exitMs
    if (f.prevMs < 1390 || exit >= 0) {
      const fb = themeRegion(f, 0, 0, 360, 120)
      const drop = themeEase(themePhase(t, 60, 790))
      const fly = accelerate(themePhase(exit, 70, 460))
      const y = -themeScale(120, THEME_ONE - drop + fly)
      themeReveal(f, 0, 0, 205, 120, 0, y)
      const sweep = themePhase(t, 160, 1260)
      const wipe = themePhase(exit, 0, 390)
      const span = themeScale(155, themeScale(sweep, THEME_ONE - wipe))
      themeReveal(f, 205, 0, span, 120, 0, 0)
      for (const pt of CONSTELLATION) {
        const radius = 11 - Math.abs(205 + span - pt.x)
        if (radius > 0 && pt.x < 205 + span) {
          themeStar(fb, pt.x, pt.y, radius, WHITE)
        }
      }
      themePresent(f)
    }
    if (t < 570) {
      return
    }
    const fb = themeRegion(f, 0, WIND_Y, 360, WIND_H)
    let half = 0
    for (let y = 0; y < WIND_H; y++) {
      const delay = Math.max(0, y - 35) * 9
      const open = themeEase(themePhase(t, 570 + delay, 1580 + delay))
      const close = accelerate(themePhase(exit, 100 - Math.trunc(y / 2), 500 - y))
      const w = themeScale(180, themeScale(open, THEME_ONE - close))
      if (y === 0) {
        half = w
      }
      themeReveal(f, 180 - w, y, w * 2, 1, 0, 0)
      if (w > 0 && w < 165 && y >= 52 && y % 13 === 0) {
        themeStar(fb, 180 - w, y, 2, CEL_SILK)
        themeStar(fb, 180 + w, y, 2, CEL_SILK)
      }
    }
    if (half > 8 && half < 164) {
      for (let s = -1; s <= 1; s += 2) {
        const y = vineY(half) - WIND_Y
        themeStar(fb, 180 + s * half, y, 7, WHITE)
        themeStar(fb, 180 + s * (half + 10), y - 7, 2, f.card.accent)
      }
    }
    const glint = themePhase(t, 2240, 3000)
    if (glint && glint < THEME_ONE && exit <= 0) {
      const x = 40 + themeScale(280, glint)
      const size = themeScale(9, THEME_ONE - Math.abs(glint * 2 - THEME_ONE))
      themeStar(fb, x, 116, size, WHITE)
      themeStar(fb, x - 15, 111, Math.trunc(size / 3), f.card.accent)
    }
    themePresent(f)
  },
  idle (f) {
    let fb = idlePatch(f, 204, 4, 144, 94)
    const ms = f.idleMs % 6000
    if (ms > 0 && ms < 5400) {
      const i = Math.trunc(ms / 1080)
      const q = themePhase(ms % 1080, 0, 1080)
      const x0 = CONSTELLATION[i]!.x - 204
      const y0 = CONSTELLATION[i]!.y - 4
      const dx = CONSTELLATION[i + 1]!.x - 204 - x0
      const dy = CONSTELLATION[i + 1]!.y - 4 - y0
      const x = x0 + themeScale(dx, q)
      const y = y0 + themeScale(dy, q)
      const tail = Math.max(0, q - 260)
      const r = themeScale(8, themePhase(Math.min(ms, 5400 - ms), 0, 330))
      if (r > 0) {
        themeLine(fb, x0 + themeScale(dx, tail), y0 + themeScale(dy, tail), x, y, 1, f.card.accent)
        themeStar(fb, x, y, r, WHITE)
      }
    }
    themePresent(f)

    fb = idlePatch(f, 20, 27, 33, 43)
    const shine = f.idleMs % 4000
    const q = themePhase(shine, 400, 3600)
    const r = themeScale(7, THEME_ONE - Math.abs(2 * q - THEME_ONE))
    if (r) {
      const x = 16 + themeScale(8, THEME_ONE - Math.abs(2 * q - THEME_ONE))
      const y = 9 + themeScale(24, q)
      themeStar(fb, x, y, r, WHITE)
      themeStar(fb, 32 - x, 42 - y, Math.trunc(r / 2), CEL_GOLD)
    }
    themePresent(f)
  },
}

// ============================================================================
// 5. 绝区零 & 6. 鸣潮 (pass_signal.c)
// ============================================================================

const TAPE_PAPER = 0xFF_F9_F9_EC
const TAPE_VINYL = 0xFF_11_12_17
const TAPE_RUBBER = 0xFF_27_29_32
const TAPE_STEEL = 0xFF_9B_9E_AB
const TAPE_LIME = 0xFF_C4_FF_3D
const TAPE_VERMILION = 0xFF_FF_64_2E
const TAPE_EMBER = 0xFF_B0_48_2B
const TAPE_OXIDE = 0xFF_85_36_29

const TAPE_PALETTE = [
  TAPE_PAPER, TAPE_VINYL, TAPE_RUBBER, TAPE_STEEL, TAPE_LIME, TAPE_VERMILION, TAPE_EMBER, TAPE_OXIDE,
] as const

function sine (angle: number, amplitude: number): number {
  return Math.trunc((lvTrigoSin(angle) * amplitude) / LV_TRIGO_SIN_MAX)
}

function inkOn (bg: number): number {
  const luma = ((bg >>> 16) & 255) * 3 + ((bg >>> 8) & 255) * 6 + (bg & 255)
  return luma > 1350 ? TAPE_VINYL : WHITE
}

function sticker (fb: C8Surface, x: number, y: number, w: number, h: number, slope: number, color: number) {
  for (let i = 0; i < S(h); i++) {
    const dx = Math.trunc((S(slope) * (S(h) - i)) / S(h))
    fbFillRect(fb, S(x) + dx, S(y) + i, S(w), 1, color)
  }
}

function playTriangle (fb: C8Surface, x: number, y: number, color: number) {
  for (let i = 0; i < 13; i++) {
    themeBox(fb, x, y + i, 12 - Math.abs(i - 6) * 2, 1, color)
  }
}

function spindle (fb: C8Surface, x: number, y: number, angle: number, accent: number) {
  themeDisc(fb, x, y, 16, TAPE_VINYL)
  themeRing(fb, x, y, 14, 1, TAPE_STEEL)
  themeDisc(fb, x, y, 10, TAPE_PAPER)
  themeDisc(fb, x, y, 5, TAPE_VINYL)
  for (let i = 0; i < 6; i++) {
    const a = angle + 60 * i
    themeDisc(fb, x + sine(a + 90, 8), y + sine(a, 8), 2, i ? TAPE_VINYL : TAPE_VERMILION)
  }
  themeLine(fb, x + sine(angle + 90, 12), y + sine(angle, 12), x + sine(angle + 90, 15), y + sine(angle, 15), 2, accent)
}

function tapeWindow (fb: C8Surface, x: number, y: number, t: number, tint: number) {
  themeBox(fb, x, y, 93, 38, TAPE_VINYL)
  themeBox(fb, x + 28, y + 11, 35, 15, TAPE_RUBBER)
  for (let j = 0; j < 5; j++) {
    themeBox(fb, x + 34 + j * 6, y + 12, 1, 5, TAPE_STEEL)
  }
  themeBox(fb, x + 34, y + 21, 24, 2, TAPE_STEEL)
  themeBox(fb, x + 48 + sine(Math.trunc(((t % 8000) * 360) / 8000), 6), y + 18, 3, 7, TAPE_VERMILION)
  spindle(fb, x + 19, y + 19, 30 + Math.trunc(((t % 6000) * 360) / 6000), tint)
  spindle(fb, x + 74, y + 19, 90 + Math.trunc(((t % 4000) * 360) / 4000), tint)
}

function tapeOff (f: ThemeFrame, fb: C8Surface) {
  const shut = themeEase(themePhase(f.exitMs, 25, 300))
  if (!shut) {
    return
  }
  const cut = themeScale(88, shut)
  themeBox(fb, 0, 0, 360, cut, 0)
  themeBox(fb, 0, 176 - cut, 360, cut, 0)
  const half = themeScale(177, THEME_ONE - themeEase(themePhase(f.exitMs, 290, 490)))
  if (half > 0) {
    themeBox(fb, 180 - half, cut, 2 * half, 1, TAPE_PAPER)
    themeBox(fb, 180 - half, 175 - cut, 2 * half, 1, f.card.accent)
  }
}

export const themeZzz: PassDesign = {
  accent: TAPE_LIME,
  colors: TAPE_PALETTE,
  prepare (card, p, images, raster) {
    const fb = card.art
    const tint = card.accent
    const ink = inkOn(tint)

    sticker(fb, 7, 18, 167, 26, 8, TAPE_VINYL)
    sticker(fb, 5, 15, 69, 26, 8, tint)
    playTriangle(fb, 18, 21, ink)
    themeText(fb, 33, 22, 37, 14, 'PLAY', ink, 'left', raster)
    themeText(fb, 85, 24, 74, 12, p.code || 'SP  /  01', TAPE_PAPER, 'left', raster)
    themeDisc(fb, 166, 29, 4, TAPE_VERMILION)
    card.hasLogo = passImg(fb, images.logo, 241, 12, 109, 38)
    if (!card.hasLogo) {
      for (let i = 0; i < 5; i++) {
        sticker(fb, 300 + 9 * i, 22, 5, 14, 5, i === 4 ? TAPE_VERMILION : TAPE_PAPER)
      }
    }

    sticker(fb, 10, 475, 169, 24, 8, TAPE_VINYL)
    themeBox(fb, 23, 483, 5, 7, TAPE_VERMILION)
    themeText(fb, 34, 480, 136, 13, p.group || 'VIDEO ARCHIVE', TAPE_PAPER, 'left', raster)
    sticker(fb, 200, 477, 138, 21, 7, TAPE_VERMILION)
    themeText(fb, 211, 482, 120, 12, p.role || 'SIDE  A', TAPE_VINYL, 'center', raster)

    themeBox(fb, 9, 496, 342, 125, TAPE_VINYL)
    themeBox(fb, 15, 501, 331, 58, TAPE_RUBBER)
    sticker(fb, 1, 499, 228, 57, 18, TAPE_VERMILION)
    sticker(fb, -2, 496, 226, 56, 18, tint)
    themeText(fb, 26, p.alias ? 501 : 509, 187, 32, p.name, ink, 'left', raster)
    if (p.alias) {
      themeText(fb, 26, 535, 187, 13, p.alias, ink, 'left', raster)
    }
    sticker(fb, 218, 497, 4, 54, 18, TAPE_VINYL)
    sticker(fb, 225, 497, 3, 54, 18, TAPE_VINYL)

    tapeWindow(fb, 247, 505, 0, tint)
    for (let i = 0; i < 5; i++) {
      sticker(fb, 258 + 14 * i, 548, 10, 5, 2, i < p.rating ? tint : TAPE_STEEL)
    }

    if (p.tag) {
      sticker(fb, 16, 565, 95, 16, 5, TAPE_PAPER)
      themeText(fb, 24, 568, 81, 12, p.tag, TAPE_VINYL, 'center', raster)
    }
    const start = p.tag ? 122 : 19
    themeBox(fb, start, 571, 332 - start, 3, TAPE_STEEL)
    themeBox(fb, start, 571, 46, 3, TAPE_VERMILION)
    themeBox(fb, start + 46, 569, 4, 7, tint)
    const hasIcon = passImg(fb, images.icon, 304, 580, 35, 35)
    const w = hasIcon ? 279 : 316
    themeText(fb, 19, 586, w, 14, p.quote, TAPE_PAPER, 'left', raster)
    themeText(fb, 19, 605, w, 11, p.detail, TAPE_STEEL, 'left', raster)
    themeBox(fb, 11, 621, 336, 4, TAPE_PAPER)
    themeBox(fb, 11, 621, 145, 4, tint)
    for (let j = 0; j < 8; j++) {
      sticker(fb, 281 + j * 8, 621, 4, 4, 2, TAPE_VINYL)
    }
    sticker(fb, 346, 621, 8, 4, 2, TAPE_VERMILION)
  },
  draw (f) {
    const t = f.ms
    const eject = themeEase(themePhase(f.exitMs, 0, 265))
    const tint = f.card.accent
    if (f.prevMs < 760 || f.exitMs >= 0) {
      const top = themeRegion(f, 0, 0, 360, 56)
      const a = themeEase(themePhase(t, 0, 410))
      const b = themeEase(themePhase(t, 270, 745))
      themeReveal(f, 0, 0, 192, 56, themeScale(192, a - eject - THEME_ONE), 0)
      themeReveal(f, 228, 0, 132, 56, themeScale(132, THEME_ONE - b + eject), 0)
      if (!eject && t > 410 && t < 720 && Math.trunc(t / 80) % 2 !== 0) {
        themeDisc(top, 166, 29, 4, TAPE_VINYL)
      }
      themePresent(f)
    }
    if (t < 260) {
      return
    }
    const fb = themeRegion(f, 0, 464, 360, 176)
    const tag = themeEase(themePhase(t, 260, 800))
    const role = themeEase(themePhase(t, 450, 930))
    themeReveal(f, 0, 0, 194, 32, themeScale(194, tag - THEME_ONE), 0)
    themeReveal(f, 194, 0, 166, 32, themeScale(166, THEME_ONE - role), 0)

    const body = themeEase(themePhase(t, 590, 1300))
    const shift = themeScale(360, body - THEME_ONE)
    for (let i = 0; i < 8; i++) {
      let jitter = 0
      if (t > 820 && t < 1270 && (i + Math.trunc(t / 43)) % 4 === 1) {
        jitter = (i & 1) ? -13 : 9
      }
      themeReveal(f, 0, 32 + i * 8, 360, 8, shift + jitter, 0)
      if (jitter) {
        themeBox(fb, 360 + shift - 17 * i, 33 + i * 8, 22, 2, (i & 1) ? tint : TAPE_VERMILION)
      }
    }
    if (t >= 1300 && t < 2920) {
      const spin = themeEase(themePhase(t, 1300, 2920))
      spindle(fb, 266, 60, 30 + themeScale(720, spin), tint)
      spindle(fb, 321, 60, 90 + themeScale(1080, spin), tint)
    }
    const track = themeEase(themePhase(t, 1030, 1710))
    const edge = themeScale(360, track)
    themeReveal(f, 0, 96, edge, 21, 0, 0)
    if (track && track < THEME_ONE) {
      themeBox(fb, edge, 96, 4, 21, tint)
    }
    const words = themeEase(themePhase(t, 1380, 2180))
    const detail = themeEase(themePhase(t, 1600, 2490))
    const tail = themeEase(themePhase(t, 1880, 2660))
    themeReveal(f, 0, 117, themeScale(360, words), 20, 0, 0)
    themeReveal(f, 0, 137, themeScale(360, detail), 20, 0, 0)
    themeReveal(f, 0, 157, 360, 19, themeScale(360, THEME_ONE - tail), 0)
    if (t >= 2080 && t < 3000) {
      const x = themeScale(388, themePhase(t, 2080, 3000)) - 28
      sticker(fb, x, 157, 18, 4, 2, WHITE)
    }
    tapeOff(f, fb)
    themePresent(f)
  },
  idle (f) {
    const t = f.idleMs
    const lamp = themeRegion(f, 161, 24, 11, 11)
    themeReveal(f, 0, 0, 11, 11, 0, 0)
    const level = sine(90 + Math.trunc(((t % 2400) * 360) / 2400), 100)
    if (level < 45) {
      themeDisc(lamp, 5, 5, 4, level < -65 ? TAPE_OXIDE : TAPE_EMBER)
    }
    themePresent(f)

    const deck = themeRegion(f, 247, 505, 93, 38)
    tapeWindow(deck, 0, 0, t, f.card.accent)
    themePresent(f)
  },
}

const TIDE_AQUA = 0xFF_7B_F4_F1
const TIDE_MIST = 0xFF_C1_E3_EB
const TIDE_PEARL = 0xFF_EF_FC_FE
const TIDE_ABYSS = 0xFF_0A_1F_32
const TIDE_WAKE = 0xA8_4A_D5_E9
const TIDE_RIPPLE = 0x60_5C_D5_F0
const TIDE_DEPTH = 0x8C_0A_1F_32
const TIDE_SILVER = 0xAA_C5_E4_EF

const TIDE_TOP = 148
const TIDE_BOTTOM = 472
const TIDE_AXIS = 512
const TIDE_TEXT = 548

const TIDE_PALETTE = [
  0x00_00_00_00, 0x20_0A_1F_32, 0x40_0A_1F_32, 0x60_0A_1F_32,
  0x80_0A_1F_32, 0xA0_0A_1F_32, 0xC0_0A_1F_32, 0xE0_0A_1F_32,
  TIDE_AQUA, TIDE_MIST, TIDE_PEARL, TIDE_ABYSS, TIDE_WAKE, TIDE_RIPPLE, TIDE_DEPTH, TIDE_SILVER,
] as const

function tideShade (fb: C8Surface, start: number, height: number, rising: boolean) {
  for (let y = 0; y < S(height); y++) {
    const row = S(start) + y
    const dist = rising ? y : S(height) - y
    const shade = themeScale(7 * 64, themeEase(themePhase(dist, 0, S(height))))
    const bayerRow = FBDRAW_BAYER8[row & 7]!
    for (let x = 0; x < S(360); x++) {
      const slot = Math.trunc(shade / 64) + (bayerRow[x & 7]! < (shade % 64) ? 1 : 0)
      fbWritePx(fb, x, row, TIDE_PALETTE[slot]!)
    }
  }
}

function tideWave (fb: C8Surface, axis: number, accent: number, spin: number, spread: number) {
  if (!spread) {
    return
  }
  const radius = themeScale(S(158), spread)
  let last = 0
  let echo = 0
  for (let dx = -radius; dx <= radius; dx++) {
    const u = Math.abs(dx)
    const center = Math.max(0, S(56) - u)
    const side = Math.max(0, S(32) - Math.abs(u - S(81)))
    const envelope = S(2) + Math.trunc(center / 2) + Math.trunc(side / 3)
    const angle = Math.trunc((dx * 7) / UI_SCALE) + spin
    const y = sine(angle, envelope) + sine(angle * 2 + 60, Math.trunc(envelope / 5))
    const e = sine(Math.trunc((dx * 5) / UI_SCALE) - spin + 165, Math.trunc((envelope * 2) / 3))
    const x = S(180) + dx
    if (dx === -radius) {
      last = y
      echo = e
    }
    if (dx % S(4) === 0) {
      const h = Math.trunc(envelope / 2) + Math.trunc(Math.abs(y) / 3)
      fbFillRect(fb, x, S(axis) - h, 1, h * 2 + 1, TIDE_RIPPLE)
    }
    fbFillRect(fb, x, S(axis) + Math.min(e, echo), 1, Math.abs(e - echo) + 1, TIDE_WAKE)
    fbFillRect(fb, x, S(axis) + Math.min(y, last), 1, Math.abs(y - last) + S(1), Math.abs(y) > S(12) ? TIDE_PEARL : accent)
    last = y
    echo = e
  }
  const r = Math.trunc(radius / UI_SCALE)
  const size = spread === THEME_ONE ? 2 : 5
  themeStar(fb, 180 - r, axis, size, TIDE_PEARL)
  themeStar(fb, 180 + r, axis, size, TIDE_PEARL)
}

export const themeWuwa: PassDesign = {
  accent: TIDE_AQUA,
  colors: TIDE_PALETTE,
  prepare (card, p, images, raster) {
    const fb = card.art
    const accent = card.accent
    tideShade(fb, 0, TIDE_TOP, false)
    tideShade(fb, TIDE_TEXT, 640 - TIDE_TEXT, true)
    themeStar(fb, 23, 23, 5, accent)
    themeBox(fb, 34, 23, 21, 1, accent)
    themeText(fb, 62, 16, 179, 12, p.code || 'RESONANCE', TIDE_MIST, 'left', raster)
    themeText(fb, 19, 36, 222, 32, p.name, TIDE_PEARL, 'left', raster)
    themeText(fb, 21, 76, 219, 14, p.alias, accent, 'left', raster)
    themeText(fb, 21, 99, 217, 12, p.group, TIDE_MIST, 'left', raster)

    const cx = 301
    const cy = 57
    themeDisc(fb, cx, cy, 32, TIDE_DEPTH)
    themeRing(fb, cx, cy, 33, 1, TIDE_SILVER)
    themeRing(fb, cx, cy, 24, 1, TIDE_RIPPLE)
    for (let i = 0; i < 36; i++) {
      const a = i * 10 + 5
      const x = cx + sine(a + 90, 37)
      const y = cy + sine(a, 37)
      if (i % 6 === 0) {
        themeLine(fb, x, y, cx + sine(a + 90, 41), cy + sine(a, 41), 1, accent)
      } else {
        themeBox(fb, x, y, 1, 1, TIDE_MIST)
      }
    }
    if (!passImg(fb, images.icon, cx - 16, cy - 16, 32, 32)) {
      for (let i = -6; i <= 6; i++) {
        const height = 3 + Math.abs(sine(90 + 32 * i, 14 - Math.abs(i)))
        themeBox(fb, cx + i * 3, cy - height, 1, height * 2 + 1, i % 3 ? accent : WHITE)
      }
    }

    themeText(fb, 255, 103, 92, 12, p.tag, TIDE_PEARL, 'center', raster)
    themeBox(fb, 22, 124, 315, 1, TIDE_SILVER)
    themeBox(fb, 22, 124, 36, 1, accent)
    themeStar(fb, 260, 124, 4, TIDE_PEARL)

    tideWave(fb, TIDE_AXIS, accent, 0, THEME_ONE)
    themeText(fb, 18, 553, 324, 16, p.quote, TIDE_PEARL, 'center', raster)
    themeBox(fb, 21, 587, 2, 37, accent)
    card.hasLogo = passImg(fb, images.logo, 254, 584, 84, 43)
    const width = card.hasLogo ? 206 : 302
    const marks = 12 * p.rating
    for (let i = 0; i < p.rating; i++) {
      themeStar(fb, 36 + i * 12, 595, 4, accent)
    }
    themeText(fb, 32 + marks, 588, width - marks, 13, p.role, TIDE_PEARL, 'left', raster)
    themeText(fb, 32, 609, width, 11, p.detail, TIDE_MIST, 'left', raster)
  },
  draw (f) {
    const t = f.ms
    const close = themeEase(themePhase(f.exitMs, 0, 465))
    const accent = f.card.accent
    if (f.prevMs < 1760 || f.exitMs >= 0) {
      const top = themeRegion(f, 0, 0, 360, TIDE_TOP)
      const sweep = themeEase(themePhase(t, 200, 1720))
      const edge = themeScale(250, sweep)
      const iris = themeEase(themePhase(t, 0, 910))
      const open = themeScale(110, iris)
      const swell = themeScale(15, THEME_ONE - Math.abs(2 * sweep - THEME_ONE))
      const crest = themeScale(11, THEME_ONE - Math.abs(2 * iris - THEME_ONE))
      for (let y = 0; y < TIDE_TOP; y++) {
        const left = edge + sine((y - 124) * 3, swell)
        const right = open - sine((y - 124) * 3, crest)
        themeReveal(f, 0, y, left, 1, 0, 0)
        themeReveal(f, 360 - right, y, right, 1, 0, 0)
      }
      if (edge > 0 && sweep < THEME_ONE) {
        themeStar(top, edge, 124, 5, TIDE_PEARL)
      }
      const pulse = themePhase(t, 180, 1620)
      if (pulse && pulse < THEME_ONE) {
        const angle = themeScale(540, pulse)
        const r = themeScale(7, THEME_ONE - pulse)
        themeStar(top, 301 + sine(angle + 90, 33), 57 + sine(angle, 33), r, TIDE_PEARL)
      }
      const cut = themeScale(360, close)
      themeBox(top, 0, 0, cut, TIDE_TOP, 0)
      if (cut && cut < 354) {
        themeStar(top, cut, 124, 5, accent)
      }
      themePresent(f)
    }
    if (t < 630) {
      return
    }
    const bottom = themeRegion(f, 0, TIDE_BOTTOM, 360, 640 - TIDE_BOTTOM)
    const spread = themeEase(themePhase(t, 630, 2150))
    const recede = themePhase(f.exitMs, 70, 495)
    const spin = themeScale(675, THEME_ONE - themeEase(themePhase(t, 630, 3000)))
    tideWave(bottom, TIDE_AXIS - TIDE_BOTTOM, accent, spin, themeScale(spread, THEME_ONE - recede))

    const reveal = themeEase(themePhase(t, 1210, 2280))
    const half = themeScale(180, themeScale(reveal, THEME_ONE - close))
    const y = TIDE_TEXT - TIDE_BOTTOM
    themeReveal(f, 180 - half, y, 2 * half, 580 - TIDE_TEXT, 0, 0)
    const depth = themeEase(themePhase(t, 1600, 2790))
    const slide = themeScale(60, THEME_ONE - depth + close)
    themeReveal(f, 0, 580 - TIDE_BOTTOM, 360, 60, 0, slide)
    themePresent(f)
  },
  idle (f) {
    const t = f.idleMs
    const phase = Math.trunc(((t % 8000) * 360) / 8000)
    const wave = themeRegion(f, 0, TIDE_BOTTOM, 360, TIDE_TEXT - TIDE_BOTTOM)
    tideWave(wave, TIDE_AXIS - TIDE_BOTTOM, f.card.accent, -phase, THEME_ONE)
    themePresent(f)

    const dial = themeRegion(f, 263, 19, 77, 77)
    themeReveal(f, 0, 0, 77, 77, 0, 0)
    const turn = Math.trunc(((t % 10_000) * 360) / 10_000)
    const size = sine(Math.trunc(turn / 2), 4)
    if (size) {
      for (let i = 1; i <= size * 4; i++) {
        themeBox(dial, 38 + sine(turn + 90 - i, 33), 38 + sine(turn - i, 33), 1, 1, f.card.accent)
      }
      themeStar(dial, 38 + sine(turn + 90, 33), 38 + sine(turn, 33), size, TIDE_PEARL)
    }
    themePresent(f)
  },
}

// ============================================================================
// 7. 弹丸论破 V3 (pass_verdict.c)
// ============================================================================

const V_INK = 0xFF_13_10_1C
const V_DARK = 0xFF_27_20_39
const V_PAPER = 0xFF_FF_F9_ED
const V_PINK = 0xFF_FF_20_84
const V_AQUA = 0xFF_43_F4_E3
const V_LEMON = 0xFF_FF_E4_77
const V_SMOKE = 0xC0_12_10_1C

const VERDICT_COLORS = [V_INK, V_DARK, V_PAPER, V_PINK, V_AQUA, V_LEMON, V_SMOKE] as const

const V_HEAD_H = 88
const V_FOOT_Y = 460
const V_FOOT_H = 640 - V_FOOT_Y
const V_NAME_W = 236
const V_MAX_LETTERS = 24

interface VerdictLayers {
  group: C8Surface
  number: C8Surface
  status: C8Surface
  logo: C8Surface
  name: C8Surface
  alias: C8Surface
  role: C8Surface
  badge: C8Surface
  quote: C8Surface
  detail: C8Surface
  letters: { x: number, w: number }[]
  rating: number
  hasStatus: boolean
  hasAlias: boolean
  hasDetail: boolean
  hasQuote: boolean
}

function vContrast (c: number): boolean {
  return 3 * ((c >>> 16) & 255) + 6 * ((c >>> 8) & 255) + (c & 255) > 1350
}

function vEnter (ms: number, at: number, duration: number): number {
  return themeEase(themePhase(ms, at, at + duration))
}

function vLeave (ms: number, at: number, end: number): number {
  const p = themePhase(ms, at, end)
  return themeScale(p, p)
}

function place (
  dst: C8Surface,
  src: C8Surface,
  sx: number,
  width: number,
  cx: number,
  cy: number,
  angle: number,
  zoom: number,
) {
  if (zoom <= 0 || width <= 0 || src.height <= 0) {
    return
  }
  const co = lvTrigoSin(angle + 90)
  const si = lvTrigoSin(angle)
  const rx = Math.trunc(((Math.trunc((width * Math.abs(co) + src.height * Math.abs(si)) / 32_768) + 2) * zoom) / (2 * THEME_ONE)) + 2
  const ry = Math.trunc(((Math.trunc((width * Math.abs(si) + src.height * Math.abs(co)) / 32_768) + 2) * zoom) / (2 * THEME_ONE)) + 2
  const left = Math.max(0, cx - rx)
  const right = Math.min(dst.width, cx + rx)
  const top = Math.max(0, cy - ry)
  const bottom = Math.min(dst.height, cy + ry)
  if (left >= right || top >= bottom) {
    return
  }
  const du = Math.trunc((co * 128) / zoom)
  const dv = Math.trunc((si * 128) / zoom)
  const blended = new Uint16Array(256)
  const dp = dst.pixels
  const sp = src.pixels

  for (let y = top; y < bottom; y++) {
    let u = width * 2048 + (left - cx) * du + (y - cy) * dv
    let v = src.height * 2048 + (y - cy) * du - (left - cx) * dv
    const rowOff = y * dst.width
    for (let x = left; x < right; x++, u += du, v -= dv) {
      const ix = u >> 12
      const iy = v >> 12
      if (ix < 0 || ix >= width || iy < 0 || iy >= src.height) {
        continue
      }
      const px = sp[iy * src.width + sx + ix]!
      if (px === 0) {
        continue
      }
      const bg = dp[rowOff + x]!
      if (bg === 0) {
        dp[rowOff + x] = px
        continue
      }
      const hit = blended[px]!
      if (hit !== 0 && (hit >>> 8) === bg) {
        dp[rowOff + x] = hit & 0xFF
        continue
      }
      const color = dst.pal.color(px)
      if ((color >>> 24) === 255) {
        dp[rowOff + x] = px
      } else {
        fbBlendPx(dst, x, y, (color >>> 16) & 0xFF, (color >>> 8) & 0xFF, color & 0xFF, (color >>> 24) & 0xFF)
      }
      blended[px] = (bg << 8) | dp[rowOff + x]!
    }
  }
}

function stamp (dst: C8Surface, src: C8Surface, x: number, y: number, angle: number, zoom: number) {
  place(dst, src, 0, src.width, S(x), S(y), angle, zoom)
}

function vDial (fb: C8Surface, cx: number, cy: number, radius: number, turn: number, tint: number) {
  if (radius < 4) {
    return
  }
  themeDisc(fb, cx, cy, radius, V_INK)
  themeRing(fb, cx, cy, radius, 2, V_PAPER)
  themeRing(fb, cx, cy, radius - 4, 3, tint)
  themeRing(fb, cx, cy, radius - 9, 1, V_PAPER)
  for (let i = 0; i < 36; i++) {
    const angle = turn + 10 * i
    const co = lvTrigoSin(angle + 90)
    const si = lvTrigoSin(angle)
    const start = radius - (i % 3 ? 6 : 9)
    themeLine(
      fb,
      cx + Math.trunc((start * co) / 32_768),
      cy + Math.trunc((start * si) / 32_768),
      cx + Math.trunc((radius * co) / 32_768),
      cy + Math.trunc((radius * si) / 32_768),
      1,
      i % 3 ? V_INK : V_PAPER,
    )
    if (i % 6 === 0) {
      const r = Math.trunc((radius * 66) / 100)
      const dot = Math.trunc((radius * 19) / 100)
      const x = cx + Math.trunc((r * co) / 32_768)
      const y = cy + Math.trunc((r * si) / 32_768)
      themeDisc(fb, x, y, dot, tint)
      themeRing(fb, x, y, dot, 1, V_PAPER)
      themeDisc(fb, x, y, Math.trunc(dot / 2), V_DARK)
    }
  }
}

function ribbonY (x: number): number {
  return 38 + Math.trunc((x * 123) / 1000)
}

function ribbonX (rise: number): number {
  return rise <= 0 ? 0 : Math.trunc((rise * 1000 + 122) / 123)
}

function ribbon (fb: C8Surface, offset: number, h: number, from: number, to: number, color: number) {
  const left = S(Math.max(0, from))
  const right = S(Math.min(360, to))
  if (left >= right) {
    return
  }
  const base = S(38 + offset)
  const end = base + Math.trunc(((right - 1) * 123) / 1000) + S(h)
  for (let y = base + Math.trunc((left * 123) / 1000); y < end; y++) {
    const x = Math.max(left, ribbonX(y - base - S(h) + 1))
    const limit = Math.min(right, ribbonX(y - base + 1))
    fbFillRect(fb, x, y, limit - x, 1, color)
  }
}

function reelAngle (idleMs: number): number {
  return 420 + Math.trunc(((idleMs % 12_000) * 360) / 12_000)
}

function vHeader (fb: C8Surface, c: PassCardState, t: number, out: number) {
  const l = c.verdict!
  const base = vEnter(t, 0, 370)
  const strip = vEnter(t, 130, 430)
  const id = vEnter(t, 350, 380)
  const lift = vLeave(out, 80, 430)
  const depart = vLeave(out, 0, 350)
  if (base) {
    const start = themeScale(240, THEME_ONE - base + lift)
    for (let i = 0; i < 14; i++) {
      const x = 7 + i * 9 - start
      themeBox(fb, x, 3, 9, 8, i % 2 ? V_INK : V_PAPER)
    }
    themeLine(fb, -start, 12, 221 - start, 12, 3, c.accent)
  }
  const x = 105 - themeScale(217, THEME_ONE - strip + lift)
  stamp(fb, l.group, x, 29, -themeScale(10, THEME_ONE - strip), THEME_ONE)
  if (strip) {
    for (let i = 0; i < 3; i++) {
      themeLine(fb, x + 100 + i * 8, 42, x + 114 + i * 8, 16, 3, i === 1 ? V_PAPER : c.accent)
    }
  }
  stamp(fb, l.number, 65, 57 - themeScale(80, depart), -themeScale(23, THEME_ONE - id), id)
  if (l.hasStatus) {
    stamp(fb, l.status, 164 + themeScale(220, depart), 57, 0, vEnter(t, 490, 360))
  }
  if (c.hasLogo) {
    stamp(fb, l.logo, 309, 34 - themeScale(70, THEME_ONE - vEnter(t, 240, 480) + lift), 0, THEME_ONE)
  }
}

function vLower (fb: C8Surface, c: PassCardState, t: number, out: number, idleMs: number) {
  const l = c.verdict!
  fb.pal.resetOpaqueCache()
  fb.pal.index(V_INK)
  fb.pal.index(V_PAPER)
  fb.pal.index(c.accent)
  fb.pal.index(V_AQUA)
  fb.pal.index(V_LEMON)

  const open = vEnter(t, 60, 790)
  const shrink = vLeave(out, 120, 490)
  const radius = themeScale(81, themeScale(open, THEME_ONE - shrink))
  const cx = 280
  const cy = 83
  if (radius) {
    const turn = reelAngle(idleMs) - themeScale(240, THEME_ONE - open) + themeScale(140, shrink)
    vDial(fb, cx, cy, radius, turn, c.accent)
    if (open < THEME_ONE || shrink) {
      const r = radius + 7
      themeRing(fb, cx, cy, r, 1, c.accent)
      for (let i = 0; i < 7; i++) {
        const a = turn + i * 51
        const x = lvTrigoSin(a + 90)
        const y = lvTrigoSin(a)
        themeLine(
          fb,
          cx + Math.trunc((x * r) / 32_768),
          cy + Math.trunc((y * r) / 32_768),
          cx + Math.trunc((x * (r + 11)) / 32_768),
          cy + Math.trunc((y * (r + 11)) / 32_768),
          2,
          V_PAPER,
        )
      }
    }
  }

  const start = themeScale(393, vLeave(out, 165, 465))
  const ends = themeScale(394, vEnter(t, 250, 550))
  ribbon(fb, -32, 3, start, ends, V_AQUA)
  ribbon(fb, -28, 6, start, ends - 20, c.accent)
  const black = vEnter(t, 420, 530)
  const limit = 360 - themeScale(380, vLeave(out, 140, 450))
  ribbon(fb, -20, 44, 360 - themeScale(365, black), limit, V_INK)
  const fontline = vEnter(t, 870, 490)
  const retreat = vLeave(out, 40, 370)
  const bar = themeScale(385, fontline) - themeScale(390, retreat)
  ribbon(fb, 24, 28, 0, bar, V_PAPER)
  ribbon(fb, 52, 2, 0, bar, c.accent)
  ribbon(fb, 56, 1, 0, bar - 24, V_INK)

  if (l.hasAlias) {
    const a = vEnter(t, 580, 490)
    const x = 129 - themeScale(256, THEME_ONE - a + vLeave(out, 40, 365))
    if (a) {
      ribbon(fb, -38, 18, 0, x + 116, vContrast(c.accent) ? c.accent : V_AQUA)
      stamp(fb, l.alias, x, ribbonY(x) - 29, 7, THEME_ONE)
    }
  }

  const count = l.letters.length
  for (let i = 0; i < count; i++) {
    const delay = 670 + (count > 1 ? Math.trunc((i * 615) / (count - 1)) : 0)
    const progress = themePhase(t, delay, delay + 390)
    const retreatAt = 50 + Math.trunc(((count - 1 - i) * 112) / count)
    const release = vLeave(out, retreatAt, retreatAt + 228)
    if (!progress || release === THEME_ONE) {
      continue
    }
    const incoming = THEME_ONE - themeEase(Math.min(THEME_ONE, Math.trunc((progress * 4) / 3)))
    const bounce = lvTrigoSin(themeScale(180, themePhase(progress, 768, THEME_ONE)))
    const lift = themeScale(40, incoming) + themeScale(108, release)
    const letter = l.letters[i]!
    const x = S(19) + letter.x + Math.trunc(letter.w / 2)
    let y = S(39) + Math.trunc((x * 123) / 1000)
    const sign = (i & 1) ? -1 : 1
    y += sign * S(lift) - Math.trunc((S(3) * bounce) / 32_768)
    const angle = 7 + ((i % 3) - 1) * 3 + sign * themeScale(36, incoming + release)
    const zoom = THEME_ONE - themeScale(675, incoming) - themeScale(775, release) + Math.trunc(bounce / 350)
    place(fb, l.name, letter.x, letter.w, x, y, angle, zoom)
  }

  const role = vEnter(t, 1190, 560)
  if (role && retreat < THEME_ONE) {
    const x = 136 + themeScale(245, THEME_ONE - role) - themeScale(275, retreat)
    stamp(fb, l.role, x, ribbonY(x) + 38, 7, THEME_ONE)
  }

  const lock = vEnter(t, 1490, 540)
  const dialZoom = themeScale(lock, THEME_ONE - vLeave(out, 80, 340))
  if (dialZoom) {
    const r = themeScale(32, dialZoom)
    const y = ribbonY(294)
    themeDisc(fb, 294, y, r, c.accent)
    themeDisc(fb, 294, y, r - 2, V_INK)
    themeRing(fb, 294, y, r - 4, 1, V_PAPER)
    stamp(fb, l.badge, 294, y, themeScale(-130, THEME_ONE - dialZoom), dialZoom)
    const impact = themePhase(t, 1790, 2240)
    if (impact && impact < THEME_ONE && out <= 0) {
      const ring = 33 + themeScale(24, impact)
      themeRing(fb, 294, y, ring, 1, V_LEMON)
      themeStar(fb, 294 + ring, y, themeScale(8, THEME_ONE - impact), V_PAPER)
    }
  }

  const base = vEnter(t, 1670, 480)
  const down = vLeave(out, 0, 295)
  const lineY = 134 + themeScale(52, THEME_ONE - base + down)
  themeBox(fb, 0, lineY, 360, 46, V_INK)
  themeBox(fb, 0, lineY, 360, 2, c.accent)
  for (let i = 0; i < 3; i++) {
    themeLine(fb, 1, lineY + 13 + i * 8, 12, lineY + 2 + i * 8, 2, V_AQUA)
  }
  if (l.hasQuote) {
    const q = vEnter(t, 1900, 480)
    stamp(fb, l.quote, 179 - themeScale(355, THEME_ONE - q + down), lineY + (l.hasDetail || l.rating ? 14 : 23), 0, THEME_ONE)
  }
  if (l.hasDetail || l.rating) {
    const q = vEnter(t, 2130, 520)
    stamp(fb, l.detail, 179 + themeScale(345, THEME_ONE - q + down), lineY + (l.hasQuote ? 33 : 23), 0, THEME_ONE)
  }
  const shine = themePhase(t, 2240, 3000)
  if (shine && shine < THEME_ONE && out <= 0) {
    const x = themeScale(404, shine) - 20
    themeStar(fb, x, ribbonY(x) + 54, themeScale(6, THEME_ONE - Math.abs(2 * shine - THEME_ONE)), V_LEMON)
  }
}

function prepareVerdictName (l: VerdictLayers, rawName: string, accent: number, raster: GlyphRasterizer) {
  const cps: number[] = []
  for (const ch of rawName) {
    const c = ch.codePointAt(0) ?? 0
    if (c && c !== 0xFE_0F && c !== 0x20_0D) {
      if (cps.length < V_MAX_LETTERS) {
        cps.push(c)
      } else {
        cps[V_MAX_LETTERS - 1] = 0x20_26
        break
      }
    }
  }
  const sizes = [36, 28, 20, 14, 12] as const
  let size = 12
  for (const candidate of sizes) {
    size = candidate
    let width = 0
    for (const c of cps) {
      const w = raster.measureGlyphWidth(c, 'title', S(size))
      width += (w || S(size)) + S(2)
    }
    if (width <= S(V_NAME_W)) {
      break
    }
  }

  let x = 0
  let count = cps.length
  for (let i = 0; i < count; i++) {
    let c = cps[i]!
    let role: 'title' | 'body' = 'title'
    if (!raster.hasGlyph(c, 'title', S(size))) {
      role = 'body'
      if (!raster.hasGlyph(c, 'body', S(size))) {
        c = 0xB7
      }
    }
    let w = raster.measureGlyphWidth(c, role, S(size)) + S(2)
    if (x + w + (i + 1 < count ? S(size) : 0) > l.name.width) {
      c = 0x20_26
      w = raster.measureGlyphWidth(c, role, S(size)) + S(2)
      count = i + 1
    }
    if (x + w > l.name.width) {
      break
    }
    if (c !== 32 && c !== 0x30_00) {
      const slot = l.letters.length
      l.letters.push({ x, w })
      const word = String.fromCodePoint(c)
      fbDrawText(
        l.name,
        x + S(1),
        Math.trunc(S(46 - size) / 2),
        w - S(1),
        S(size + 5),
        word,
        role,
        size,
        slot === 0 ? accent : V_PAPER,
        0,
        0,
        raster,
      )
    }
    x += w
  }
}

export const themeDanganronpa: PassDesign = {
  accent: V_PINK,
  colors: VERDICT_COLORS,
  prepare (card, p, images, raster) {
    const pal: C8Palette = card.art.pal
    const hot = card.accent
    const l: VerdictLayers = {
      group: createC8Surface(S(196), S(30), pal),
      number: createC8Surface(S(86), S(20), pal),
      status: createC8Surface(S(104), S(20), pal),
      logo: createC8Surface(S(82), S(48), pal),
      name: createC8Surface(S(V_NAME_W), S(46), pal),
      alias: createC8Surface(S(220), S(18), pal),
      role: createC8Surface(S(238), S(26), pal),
      badge: createC8Surface(S(52), S(52), pal),
      quote: createC8Surface(S(320), S(21), pal),
      detail: createC8Surface(S(320), S(16), pal),
      letters: [],
      rating: p.rating,
      hasStatus: p.tag.length > 0,
      hasAlias: p.alias.length > 0,
      hasDetail: p.detail.length > 0,
      hasQuote: p.quote.length > 0,
    }
    card.verdict = l

    themeBox(l.group, 0, 0, 196, 30, V_INK)
    themeBox(l.group, 3, 3, 45, 24, hot)
    themeText(l.group, 4, 7, 43, 14, 'FILE', vContrast(hot) ? V_INK : V_PAPER, 'center', raster)
    themeText(l.group, 55, 7, 134, 14, p.group || 'CLASS RECORD', V_PAPER, 'left', raster)

    themeBox(l.number, 0, 0, 86, 20, V_LEMON)
    themeText(l.number, 3, 3, 80, 13, p.code || 'NO. 03', V_INK, 'center', raster)

    if (l.hasStatus) {
      themeBox(l.status, 0, 0, 104, 20, V_SMOKE)
      themeText(l.status, 4, 3, 96, 12, p.tag, V_PAPER, 'center', raster)
    }

    card.hasLogo = passImg(l.logo, images.logo, 0, 0, 82, 48)
    prepareVerdictName(l, p.name, vContrast(hot) ? hot : V_AQUA, raster)
    themeText(l.alias, 3, 3, 212, 13, p.alias, V_INK, 'left', raster)
    themeText(l.role, 3, 4, 230, 18, p.role || 'TALENT  /  UNKNOWN', V_INK, 'left', raster)

    if (!passImg(l.badge, images.icon, 7, 7, 38, 38)) {
      const m = /(\d+)$/.exec(p.code)
      const digits = m && m[1]!.length <= 3 ? m[1]! : '03'
      themeText(l.badge, 2, 10, 48, 26, digits, V_PAPER, 'center', raster)
      themeBox(l.badge, 16, 41, 20, 2, hot)
    }

    themeText(l.quote, 1, 2, 318, 15, p.quote, V_PAPER, 'left', raster)
    themeText(l.detail, 1, 1, 318 - l.rating * 11, 12, p.detail, V_LEMON, 'left', raster)
    for (let i = 0; i < l.rating; i++) {
      themeStar(l.detail, 314 - 11 * i, 8, 4, V_LEMON)
    }

    const headView: C8Surface = {
      pixels: card.art.pixels.subarray(0, S(V_HEAD_H) * OVERLAY_WIDTH),
      width: OVERLAY_WIDTH,
      height: S(V_HEAD_H),
      pal,
    }
    vHeader(headView, card, 3000, -1)

    const footStart = S(V_FOOT_Y) * OVERLAY_WIDTH
    const footView: C8Surface = {
      pixels: card.art.pixels.subarray(footStart, footStart + S(V_FOOT_H) * OVERLAY_WIDTH),
      width: OVERLAY_WIDTH,
      height: S(V_FOOT_H),
      pal,
    }
    vLower(footView, card, 3000, -1, 0)
  },
  draw (f) {
    if (f.prevMs < 900 || f.exitMs >= 0) {
      const fb = themeRegion(f, 0, 0, 360, V_HEAD_H)
      vHeader(fb, f.card, f.ms, f.exitMs)
      themePresent(f)
    }
    const fb = themeRegion(f, 0, V_FOOT_Y, 360, V_FOOT_H)
    vLower(fb, f.card, f.ms, f.exitMs, f.idleMs)
    themePresent(f)
  },
  idle (f) {
    const l = f.card.verdict!
    const LEFT = 194
    const WIDTH = 360 - LEFT
    const HEIGHT = 134
    let fb = themeRegion(f, LEFT, V_FOOT_Y, WIDTH, HEIGHT)
    vDial(fb, 280 - LEFT, 83, 81, reelAngle(f.idleMs), f.card.accent)
    for (let y = 0; y < S(HEIGHT); y++) {
      const dstOff = y * S(WIDTH)
      const artOff = (S(V_FOOT_Y) + y) * OVERLAY_WIDTH + S(LEFT)
      const left = Math.max(S(LEFT), ribbonX(y - S(95) + 1))
      let right = ribbonX(y - S(6) + 1)
      if (l.hasAlias) {
        right = Math.max(right, Math.min(S(245), ribbonX(y + 1)))
      }
      right = Math.min(S(360), right)
      if (left < right) {
        const dStart = dstOff + (left - S(LEFT))
        const aStart = artOff + (left - S(LEFT))
        fb.pixels.set(f.card.art.pixels.subarray(aStart, aStart + (right - left)), dStart)
      }
    }
    themePresent(f)

    fb = themeRegion(f, 0, 594, 360, 2)
    themeReveal(f, 0, 0, 360, 2, 0, 0)
    const x = Math.trunc(((f.idleMs % 4000) * 410) / 4000) - 30
    themeBox(fb, x, 0, 22, 2, V_AQUA)
    themeBox(fb, x + 24, 0, 5, 2, V_PAPER)
    themePresent(f)
  },
}

export const PASS_DESIGNS: Record<ThemeDesignId, PassDesign> = {
  bangdream: themeBangdream,
  manosaba: themeManosaba,
  starrail: themeStarrail,
  genshin: themeGenshin,
  zzz: themeZzz,
  wuwa: themeWuwa,
  danganronpa_v3: themeDanganronpa,
}

// 避免未引用告警（供扩展或调试直接取用）

export { blendOverAt } from './fbdraw'
