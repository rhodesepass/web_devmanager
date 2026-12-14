// 对齐 drm_app_neo/src/prts/operators.c、src/overlay/opinfo.c 与 pass_cards.c 的通行证与图片叠加渲染引擎。

import type { ArknightsOverlay, OverlayConfig } from '../model'
import type { ProfileOverlay } from '../profile'
import type { C8Asset } from './c8assets'
import type { ArgbImage, C8Surface, GlyphRasterizer } from './fbdraw'
import type { PassCardState, PassDesign, PassProfile, ThemeDesignId, ThemeFrame } from './passThemes'
import { getC8Assets } from './c8assets'
import {
  C8ColorPool,
  C8PAL_COLOR_RAMP_LEVELS,
  C8PAL_DYN_BASE,
  C8PAL_DYN_QUOTA,
  C8PAL_IMAGE_BASE,
  C8PAL_IMAGE_QUOTA,
  C8PAL_QUOTA_AKLOGO,
  C8PAL_QUOTA_CLASS,
  C8PAL_QUOTA_CUSTOM_IMG,
  C8PAL_THEME_RAMP_LEVELS,
  C8Palette,
  poolQuantizeImage,
} from './c8pal'
import {
  blendOverAt,
  createC8Surface,
  easeInOutOffsetY,
  fbCopyArgbRect,
  fbCopyRect,
  FBDRAW_BAYER8,
  fbDrawBarcodeRot90,
  fbDrawText,
  fbDrawTextRot90,
  fbDrawTextRot90Split,
  fbFillRect,
  fitImage,
  lvTrigoSin,
  OVERLAY_BUF_PIXELS,
  OVERLAY_HEIGHT,
  OVERLAY_WIDTH,
  profileGlyphs,
  S,
  textLine,
  THEME_ONE,
  themeBox,
  themeEase,
  themePhase,
  themeScale,
  themeText,
  UI_SCALE,
} from './fbdraw'
import { PASS_DESIGNS, themePresent, themeRegion, themeReveal } from './passThemes'

export const OPINFO_PASS_DURATION_US = 3_000_000
export const PASS_END_MS = 3000
export const PASS_EXIT_MS = 500
export const PASS_STEP_US = Math.trunc(1_000_000 / 30)

const ICE = 0xFF_8F_EE_FF
const SKY = 0xFF_3D_BD_FF
const BLUE = 0xFF_11_75_E4
const SUN = 0xFF_FF_DF_16
const INK = 0xFF_17_19_1C
const WHITE = 0xFF_FF_FF_FF

const ARK_RECT_OFFSET_X = S(55)
const ARK_BTM_INFO_OFFSET_X = S(70)
const ARK_OPNAME_OFFSET_Y = S(415)
const ARK_UPPERLINE_OFFSET_Y = S(455)
const ARK_LOWERLINE_OFFSET_Y = S(475)
const ARK_LINE_WIDTH = S(280)
const ARK_OPCODE_OFFSET_Y = S(460)
const ARK_STAFF_TEXT_OFFSET_Y = S(481)
const ARK_CLASS_ICON_OFFSET_Y = S(525)
const ARK_AK_BAR_OFFSET_Y = S(577)
const ARK_AUX_TEXT_OFFSET_Y = S(592)
const ARK_BARCODE_OFFSET_Y = S(450)
const ARK_BARCODE_WIDTH = S(50)
const ARK_BARCODE_HEIGHT = S(180)
const ARK_TOP_RIGHT_ARROW_OFFSET_Y = S(100)
const ARK_CORNER_RADIUS = 192

const ARK_LEFT_W = S(97)
const ARK_LEFT_H = S(416)
const ARK_RIGHT_W = S(64)
const ARK_RIGHT_H = S(446)
const ARK_X = ARK_BTM_INFO_OFFSET_X
const ARK_Y = ARK_OPNAME_OFFSET_Y - S(5)
const ARK_W = OVERLAY_WIDTH - ARK_X
const ARK_H = OVERLAY_HEIGHT - ARK_Y
const ARK_ONE = 1024
const ARK_LEFT_END = 840
const ARK_RIGHT_END = 630
const ARK_BARCODE_END = 1440

export interface OverlayDecodedImages {
  classIcon?: ArgbImage | null
  logo?: ArgbImage | null
  icon?: ArgbImage | null
  schoolLogo?: ArgbImage | null
  clubLogo?: ArgbImage | null
  fullImage?: ArgbImage | null
}

interface AcademyProfile {
  familyName: string
  familyReading: string
  givenName: string
  englishName: string
  shortName: string
  school: string
  club: string
  birthday: string
  cv: string
}

interface ArkEndfieldParams {
  operatorName: string
  operatorCode: string
  barcodeText: string
  staffText: string
  auxText: string
  rhodesText: string
  topRightBarText: string
  opaquePanel: boolean
  color: number
  classImg: ArgbImage | null
  logoImg: ArgbImage | null
}

interface ArkScanState {
  params: ArkEndfieldParams
  nameW: number
  staffW: number
  codePoints: string[]
  accent: number
  ramp: Uint8Array
  left: C8Surface
  right: C8Surface
  barcode: C8Surface
}

interface CardRuntimeState extends PassCardState {
  kind: 'theme' | 'bluearchive' | 'endfield'
  design: PassDesign | null
  railCells: number
  structured: boolean
}

const utf8Encoder = new TextEncoder()
const utf8Decoder = new TextDecoder()

export function isAcademyPass (desc: string): boolean {
  return desc === 'Blue Archive.' || desc === 'Blue Archive' || desc.startsWith('Blue Archive - ')
}

export function isTalosPass (label: string | null | undefined): boolean {
  if (!label) {
    return false
  }
  const prefixLen = 'ENDFIELD TALOS-II'.length
  if (!label.startsWith('ENDFIELD TALOS-II') && !label.startsWith('ENDFILED TALOS-II')) {
    return false
  }
  return /^[ \t]*$/.test(label.slice(prefixLen))
}

function safeStrcpyUtf8 (text: string, cap: number): string {
  if (!text || cap <= 1) {
    return ''
  }
  const bytes = utf8Encoder.encode(text)
  if (bytes.length < cap) {
    return text
  }
  let n = cap - 1
  while (n > 0 && (bytes[n]! & 0xC0) === 0x80) {
    n--
  }
  return utf8Decoder.decode(bytes.subarray(0, n))
}

function profileText (raw: string | undefined, cap: number): string {
  if (!raw || cap <= 1) {
    return ''
  }
  const trimmedStart = raw.replace(/^[ \t\r\n]+/, '')
  const bytes = utf8Encoder.encode(trimmedStart)
  let n = bytes.length
  if (n >= cap) {
    n = cap - 1
    while (n > 0 && (bytes[n]! & 0xC0) === 0x80) {
      n--
    }
  }
  while (n > 0) {
    const b = bytes[n - 1]!
    if (b === 0x20 || b === 0x09 || b === 0x0A || b === 0x0D || b === 0x0B || b === 0x0C) {
      n--
    } else {
      break
    }
  }
  return utf8Decoder.decode(bytes.subarray(0, n))
}

function parseHexColor (raw: string | undefined, allowMissingHash = false): number | null {
  if (!raw) {
    return null
  }
  const s = raw.trim()
  const m = allowMissingHash ? /^#?([\da-fA-F]{6})$/.exec(s) : /^#([\da-fA-F]{6})$/.exec(s)
  if (!m) {
    return null
  }
  return (0xFF_00_00_00 | Number.parseInt(m[1]!, 16)) >>> 0
}

function cloneImage (img: ArgbImage | null | undefined): ArgbImage | null {
  if (!img || img.width <= 0 || img.height <= 0 || img.pixels.length === 0) {
    return null
  }
  return {
    width: img.width,
    height: img.height,
    pixels: img.pixels.slice(),
  }
}

function assetSurface (asset: C8Asset, pal: C8Palette): C8Surface {
  return {
    pixels: asset.pixels,
    width: asset.width,
    height: asset.height,
    pal,
  }
}

function arkPhase (ms: number, begin: number, end: number): number {
  if (ms <= begin) {
    return 0
  }
  if (ms >= end) {
    return ARK_ONE
  }
  return Math.trunc(((ms - begin) * ARK_ONE) / (end - begin))
}

function arkOut (p: number): number {
  const rest = ARK_ONE - p
  return ARK_ONE - Math.trunc((rest * rest) / ARK_ONE)
}

function arkScale (size: number, p: number): number {
  return Math.trunc((size * p) / ARK_ONE)
}

function arkCopy (to: C8Surface, x: number, y: number, from: C8Surface, sy: number, h: number) {
  if (h <= 0) {
    return
  }
  fbCopyRect(from, 0, sy, from.width, h, to, x, y, from.width, h)
}

function arkTextWidth (text: string, role: 'body' | 'display', basePx: number, raster: GlyphRasterizer): number {
  const width = raster.measureWidth(text, role, S(basePx), 0) + S(3)
  return Math.min(ARK_W, width)
}

function isArkBeamLit (distance: number, x: number): boolean {
  if (distance < S(6)) {
    return true
  }
  if (distance >= S(8) && distance < S(9)) {
    return true
  }
  return distance >= S(12) && distance < S(20) && (x % S(8)) < S(1)
}

function star (fb: C8Surface, x: number, y: number, r: number) {
  if (r < 1) {
    return
  }
  for (let i = -r; i <= r; i++) {
    const d = r - Math.abs(i)
    const w = Math.trunc((d * d) / (r * 2))
    fbFillRect(fb, x - w, y + i, w * 2 + 1, 1, Math.abs(i) > Math.trunc(r / 2) ? ICE : WHITE)
  }
}

function shard (fb: C8Surface, x: number, y: number, r: number, color: number) {
  for (let i = 0; i < r; i++) {
    fbFillRect(fb, x - Math.trunc(i / 2), y + i, r - i, 1, color)
  }
}

function halo (fb: C8Surface, cx: number, cy: number, radius: number, angle: number, arc: number) {
  if (radius < S(2) || !arc) {
    return
  }
  let x = cx
  let y = cy
  for (let i = 0; i < arc; i++) {
    const a = (((angle - arc + i) % 360) + 360) % 360
    const u = Math.trunc((radius * lvTrigoSin(a + 90)) / 32_768)
    const v = Math.trunc((radius * lvTrigoSin(a)) / 98_304)
    x = cx + u
    y = cy + v - Math.trunc(u / 4)
    const pen = i < Math.trunc(arc / 4) ? S(1) : S(2)
    fbFillRect(fb, x, y, pen, pen, i < Math.trunc(arc / 4) ? SKY : ICE)
  }
  star(fb, x, y, S(5))
}

function studentRail (card: CardRuntimeState, name: string, raster: GlyphRasterizer) {
  if (!name) {
    return
  }
  const clean = profileGlyphs(name, 'body', 12, raster, 199)
  const chars = Array.from(clean)
  const count = chars.length
  if (count === 0) {
    return
  }
  const visible = Math.min(count, 32)
  card.railCells = Math.max(14, visible)
  for (let i = 0; i < visible; i++) {
    const glyph = (i === visible - 1 && count > visible) ? '…' : chars[i]!
    const center = Math.trunc(((2 * i + 1) * 508) / (2 * card.railCells))
    themeText(card.art, 320, center - 6, 36, 12, glyph, WHITE, 'center', raster)
  }
}

function academyArt (
  card: CardRuntimeState,
  academy: AcademyProfile,
  color: number,
  schoolLogo: ArgbImage | null,
  clubLogo: ArgbImage | null,
  logo: ArgbImage | null,
  raster: GlyphRasterizer,
) {
  const fb = card.art
  card.structured = true
  card.accent = (color | 0xFF_00_00_00) >>> 0
  let top = academy.familyReading ? 42 : 60
  if (academy.familyReading) {
    themeText(fb, 8, top, 164, 20, academy.familyReading, WHITE, 'left', raster)
    top += 30
  }
  if (academy.familyName) {
    themeText(fb, 7, top, 172, 36, academy.familyName, WHITE, 'left', raster)
    top += 40
  }
  if (academy.givenName) {
    themeText(fb, 7, top, 172, 36, academy.givenName, WHITE, 'left', raster)
    top += 40
  }
  top += 10
  if (academy.shortName) {
    fbFillRect(fb, S(9), S(top + 4), S(7), S(7), card.accent)
    themeText(fb, 21, top, 154, 14, academy.shortName, WHITE, 'left', raster)
    top += 20
  }
  if (academy.club) {
    let width = Math.trunc(raster.measureWidth(academy.club, 'body', S(12), 0) / UI_SCALE) + 28
    width = Math.min(171, Math.max(92, width))
    for (let i = 0; i < S(17); i++) {
      fbFillRect(fb, S(8), S(top) + i, S(width) - Math.trunc(i / 2), 1, WHITE)
    }
    themeText(fb, 12, top + 2, width - 16, 12, academy.club, INK, 'center', raster)
    top += 20
  }
  if (academy.birthday) {
    themeText(fb, 8, top, 169, 10, `BIRTHDAY  ${academy.birthday}`, WHITE, 'left', raster)
    top += 15
  }
  if (academy.cv) {
    themeText(fb, 8, top, 169, 14, `CV  ${academy.cv}`, WHITE, 'left', raster)
  }
  studentRail(card, academy.englishName, raster)
  const hasClub = fitImage(fb, clubLogo, 94, 576, 112, 58)
  if (!fitImage(fb, schoolLogo, 8, 568, 80, 66) && academy.school) {
    const y = hasClub ? 545 : 606
    fbFillRect(fb, S(9), S(y - 6), S(29), S(2), card.accent)
    themeText(fb, 8, y, 198, 16, academy.school, WHITE, 'left', raster)
  }
  card.hasLogo = fitImage(fb, logo, 224, 576, 132, 60)
}

function stripes (fb: C8Surface, x: number, y: number, count: number, h: number, color: number) {
  for (let i = 0; i < count; i++) {
    for (let j = 0; j < S(h); j++) {
      fbFillRect(fb, S(x + i * 6) + Math.trunc((S(h) - j) / 2), S(y) + j, S(3), 1, color)
    }
  }
}

function endfieldArt (card: CardRuntimeState, opt: ArkEndfieldParams, raster: GlyphRasterizer) {
  const fb = card.art
  for (let y = 0; y < S(34); y++) {
    fbFillRect(fb, 0, S(14) + y, S(154) - Math.trunc(y / 2), 1, 0xE0_00_00_00)
  }
  stripes(fb, 9, 23, 3, 16, SUN)
  textLine(fb, 37, 19, 65, 'ENDFIELD', 'display', 20, 18, WHITE, raster)
  fbFillRect(fb, S(100), S(23), S(1), S(16), 0x80_FF_FF_FF)
  textLine(fb, 108, 24, 27, 'TALOS-II', 'display', 12, 9, SUN, raster)
  if (opt.logoImg) {
    for (let y = 0; y < S(34); y++) {
      fbFillRect(fb, S(270) - Math.trunc(y / 2), S(14) + y, S(108), 1, 0xC0_00_00_00)
    }
    fitImage(fb, opt.logoImg, 271, 14, 80, 34)
  }
  for (let i = 0; i <= 36; i++) {
    const y = S(68 + i * 11)
    const len = i % 6 ? S(3) : S(9)
    const c = i % 6 ? 0x80_FF_FF_FF : WHITE
    fbFillRect(fb, S(6), y, len, S(1), c)
    fbFillRect(fb, OVERLAY_WIDTH - S(6) - len, y, len, S(1), c)
    if (i % 12 === 0) {
      fbFillRect(fb, S(10), y - S(4), S(1), S(9), SUN)
      fbFillRect(fb, OVERLAY_WIDTH - S(11), y - S(4), S(1), S(9), SUN)
    }
  }

  for (let y = 0; y < S(176); y++) {
    const alpha = 32 + (opt.opaquePanel
      ? themeScale(223, themePhase(y, 0, S(16)))
      : themeScale(184, themePhase(y, 0, S(95))))
    const step = (255 - alpha) * C8PAL_THEME_RAMP_LEVELS
    const level = Math.trunc(step / 255)
    const hiAlpha = Math.trunc((255 * (C8PAL_THEME_RAMP_LEVELS - level)) / C8PAL_THEME_RAMP_LEVELS)
    const loAlpha = Math.trunc((255 * (C8PAL_THEME_RAMP_LEVELS - level - 1)) / C8PAL_THEME_RAMP_LEVELS)
    const hi = fb.pal.findExact((hiAlpha << 24) >>> 0)
    const lo = fb.pal.findExact((loAlpha << 24) >>> 0)
    if (hi >= 0 && lo >= 0) {
      const rowOff = (S(464) + y) * OVERLAY_WIDTH
      const bayerRow = FBDRAW_BAYER8[y & 7]!
      const thresh = step % 255
      for (let x = 0; x < OVERLAY_WIDTH; x++) {
        fb.pixels[rowOff + x] = bayerRow[x & 7]! * 4 < thresh ? lo : hi
      }
      continue
    }
    fbFillRect(fb, 0, S(464) + y, OVERLAY_WIDTH, 1, (alpha << 24) >>> 0)
  }

  fbFillRect(fb, S(16), S(480), S(61), S(14), SUN)
  textLine(fb, 21, 480, 52, 'OPERATOR   /   ID', 'display', 12, 10, INK, raster)
  textLine(fb, 85, 480, 200, opt.barcodeText, 'display', 12, 10, WHITE, raster)
  stripes(fb, 301, 483, 7, 7, SUN)
  textLine(fb, 16, 496, 241, opt.operatorName, 'display', 40, 22, WHITE, raster)
  fbFillRect(fb, S(17), S(544), S(4), S(14), card.accent)
  textLine(fb, 28, 541, 234, opt.operatorCode, 'body', 16, 11, WHITE, raster)
  if (opt.classImg) {
    fbFillRect(fb, S(282), S(502), S(61), S(58), 0xC0_00_00_00)
    fitImage(fb, opt.classImg, 288, 506, 49, 49)
    fbFillRect(fb, S(282), S(502), S(12), S(2), SUN)
    fbFillRect(fb, S(282), S(502), S(2), S(12), SUN)
    fbFillRect(fb, S(331), S(558), S(12), S(2), SUN)
    fbFillRect(fb, S(341), S(548), S(2), S(12), SUN)
  }
  fbFillRect(fb, S(16), S(568), S(327), S(1), 0x80_FF_FF_FF)
  fbFillRect(fb, S(16), S(568), S(48), S(2), SUN)
  textLine(fb, 16, 577, 327, opt.staffText, 'body', 14, 11, WHITE, raster)

  let rest = opt.auxText.replace(/^[ \t\r\n]+/, '')
  for (let i = 0; i < 3 && rest.length > 0; i++) {
    const m = /[\r\n]/.exec(rest)
    const line = m ? rest.slice(0, m.index) : rest
    textLine(fb, 17, 598 + 11 * i, 326, line, 'body', 10, 10, 0xC0_FF_FF_FF, raster)
    rest = m ? rest.slice(m.index).replace(/^[ \t\r\n]+/, '') : ''
  }

  fbFillRect(fb, 0, S(635), S(110), S(5), card.accent)
  fbFillRect(fb, S(113), S(635), S(16), S(5), SUN)
  stripes(fb, 267, 634, 15, 6, WHITE)
}

function copyPixelRegion (p: ThemeFrame, x: number, y: number, w: number, h: number, dx: number, dy: number) {
  if (w <= 0 || h <= 0) {
    return
  }
  fbCopyRect(p.card.art, p.x + x, p.y + y, w, h, p.part, x + dx, y + dy, w, h)
}

function academyRowStart (row: number): number {
  if (row < 69) {
    return 190
  }
  if (row < 109) {
    return 370
  }
  if (row < 154) {
    return 540
  }
  if (row < 180) {
    return 750
  }
  if (row < 201) {
    return 920
  }
  return row < 218 ? 1100 : 1250
}

function academyIdentityDraw (p: ThemeFrame, card: CardRuntimeState) {
  const t = p.ms
  const out = themeEase(themePhase(p.exitMs, 0, 410))
  themeRegion(p, 0, 0, 190, 264)
  const drift = themeScale(S(205), out)
  for (let y = 0; y < p.part.height; y++) {
    const row = Math.trunc(y / UI_SCALE)
    const start = card.structured ? academyRowStart(row) : 240 + row * 4
    const q = themeEase(themePhase(t, start, start + 600))
    const edge = themeScale(S(204), q) - Math.trunc(((row % 40) * UI_SCALE) / 3)
    const w = Math.min(edge, p.part.width)
    const dx = -themeScale(S(19), THEME_ONE - q) - drift
    copyPixelRegion(p, 0, y, w, 1, dx, 0)
    if (q && q < THEME_ONE && edge < S(152)) {
      fbFillRect(p.part, edge + dx, y, S(3), 1, card.structured ? card.accent : SKY)
    }
  }
  const grow = themeEase(themePhase(t, 0, 640))
  const tail = THEME_ONE - themePhase(t, 740, 1480)
  if (tail && grow) {
    halo(p.part, S(62) - drift, S(101), themeScale(S(62), grow), Math.trunc((t * 3) / 5), themeScale(320, themeScale(grow, tail)))
    halo(p.part, S(62) - drift, S(101), themeScale(S(69), grow), 180 + Math.trunc((t * 3) / 5), themeScale(146, themeScale(grow, tail)))
  }
  for (let i = 0; i < 7; i++) {
    const q = themePhase(t, 220 + i * 160, 1020 + i * 160)
    if (!q || q === THEME_ONE) {
      continue
    }
    const r = themeScale(S(8), THEME_ONE - Math.abs(2 * q - THEME_ONE))
    const x = S(102 + ((i * 31) % 59)) - drift + themeScale(S(12), q)
    const y = S(56 + i * 26) - themeScale(S(37), themeEase(q))
    if (i & 1) {
      star(p.part, x, y, r)
    } else {
      shard(p.part, x, y, r * 2, i % 3 ? ICE : BLUE)
    }
  }
  if (out && out < THEME_ONE && t > 240) {
    halo(p.part, S(70) - Math.trunc(drift / 3), S(120), themeScale(S(65), THEME_ONE - out), 360 - Math.trunc(out / 4), 240)
  }
  themePresent(p)
}

function academyRailDraw (p: ThemeFrame, card: CardRuntimeState) {
  themeRegion(p, 312, 0, 48, 508)
  for (let y = 0; y < p.part.height; y++) {
    const cells = card.railCells
    const cell = cells ? Math.trunc((y * cells) / S(508)) : Math.trunc(y / S(36))
    const delay = cells ? Math.trunc((cell * 1470) / cells) : cell * 105
    const start = 400 + delay
    const q = themeEase(themePhase(p.ms, start, start + 480))
    const stagger = cells ? Math.trunc((cell * 168) / cells) : cell * 12
    const exit = themePhase(p.exitMs, stagger, 310 + stagger)
    const x = themeScale(S(38), THEME_ONE - q) + themeScale(S(48), exit)
    copyPixelRegion(p, 0, y, p.part.width, 1, x, 0)
  }
  const q = themePhase(p.ms, 360, 2200)
  if (q && q < THEME_ONE) {
    const y = themeScale(S(508), q)
    shard(p.part, S(22), y, S(9), SKY)
    star(p.part, S(26), y - S(14), S(4))
  }
  themePresent(p)
}

function academySealsDraw (p: ThemeFrame, card: CardRuntimeState) {
  themeRegion(p, 0, 508, 360, 132)
  const rise = themeEase(themePhase(p.ms, 1320, 2240))
  const stamp = themeEase(themePhase(p.ms, 1830, 2650))
  const fall = themePhase(p.exitMs, 100, PASS_EXIT_MS)
  const left = themeScale(S(132), THEME_ONE - rise) + themeScale(S(132), themeScale(fall, fall))
  const right = themeScale(S(132), THEME_ONE - stamp) + themeScale(S(132), fall)
  copyPixelRegion(p, 0, 0, S(218), S(132), 0, left)
  copyPixelRegion(p, S(218), 0, S(142), S(132), 0, right)
  const glint = themePhase(p.ms, 2220, PASS_END_MS)
  if (glint && glint < THEME_ONE && !fall && card.hasLogo) {
    const x = S(218) + themeScale(S(132), glint)
    const y = S(126) - themeScale(S(53), glint)
    const size = themeScale(S(11), THEME_ONE - Math.abs(2 * glint - THEME_ONE))
    star(p.part, x, y, size)
    star(p.part, x - S(17), y - S(12), Math.trunc(size / 2))
  }
  if (fall && fall < THEME_ONE) {
    for (let i = 0; i < 8; i++) {
      if (!card.hasLogo && i >= 5) {
        break
      }
      const y = S(92 + ((i * 27) % 36)) - themeScale(S(80), fall)
      shard(p.part, S(20 + i * 44), y, themeScale(S(12), THEME_ONE - fall), i % 2 ? ICE : SKY)
    }
  }
  themePresent(p)
}

function academyDraw (p: ThemeFrame, card: CardRuntimeState) {
  if (p.prevMs < 2000 || p.exitMs >= 0) {
    academyIdentityDraw(p, card)
  }
  if ((p.prevMs < 2350 || p.exitMs >= 0) && (!card.structured || card.railCells > 0)) {
    academyRailDraw(p, card)
  }
  if (p.ms >= 1320) {
    academySealsDraw(p, card)
  }
  if (card.structured) {
    return
  }
  if (p.ms >= 1500 && (p.prevMs < 1500 || p.exitMs >= 0)) {
    if (p.exitMs < 200) {
      fbCopyRect(card.art, S(190), 0, S(122), S(264), p.screen, S(190), 0, S(122), S(264))
      fbCopyRect(card.art, 0, S(264), S(312), S(244), p.screen, 0, S(264), S(312), S(244))
    } else {
      fbFillRect(p.screen, S(190), 0, S(122), S(264), 0)
      fbFillRect(p.screen, 0, S(264), S(312), S(244), 0)
    }
  }
}

function academyIdle (p: ThemeFrame) {
  const t = p.idleMs % 6000
  const rad = themeScale(29, themeEase(themePhase(t, 0, 740)))
  const arc = themeScale(304, themeScale(themePhase(t, 0, 1500), THEME_ONE - themePhase(t, 3760, 5560)))
  const fb = themeRegion(p, 6, 0, 134, 40)
  if (arc) {
    halo(fb, S(39), S(18), S(rad), Math.trunc((t * 360) / 3200), arc)
  }
  for (let i = 0; i < 3; i++) {
    const q = themePhase(t, 580 + i * 1260, 2160 + i * 1260)
    const size = themeScale(S(6), THEME_ONE - Math.abs(2 * q - THEME_ONE))
    if (size) {
      star(fb, S(77 + i * 19), S(27) - themeScale(S(16), q), size)
    }
  }
  for (let y = 0; y < fb.height; y++) {
    const srcOff = (p.y + y) * OVERLAY_WIDTH + p.x
    const dstOff = y * fb.width
    for (let x = 0; x < fb.width; x++) {
      const idx = p.card.art.pixels[srcOff + x]!
      if (idx !== 0) {
        fb.pixels[dstOff + x] = idx
      }
    }
  }
  themePresent(p)
}

function shutters (p: ThemeFrame, delay: number) {
  const fb = p.part
  if (p.exitMs <= delay) {
    return
  }
  for (let y = 0; y < fb.height; y += S(12)) {
    const stripe = Math.trunc(y / S(12))
    const q = themePhase(p.exitMs, delay + (stripe % 3) * 32, PASS_EXIT_MS - (2 - (stripe % 3)) * 25)
    const cut = themeScale(fb.width, q)
    if (!cut) {
      continue
    }
    const edge = stripe % 2 ? fb.width - cut : cut
    fbFillRect(fb, stripe % 2 ? edge : 0, y, cut, S(12), 0)
    if (q < THEME_ONE) {
      fbFillRect(fb, edge, y, S(2), S(12), SUN)
    }
  }
}

function endfieldDraw (p: ThemeFrame) {
  const t = p.ms
  if (p.prevMs < 780 || p.exitMs >= 0) {
    themeRegion(p, 0, 0, 360, 60)
    const a = themeEase(themePhase(t, 0, 560))
    const b = themeEase(themePhase(t, 160, 780))
    copyPixelRegion(p, 0, 0, S(180), S(60), -themeScale(S(160), THEME_ONE - a), 0)
    copyPixelRegion(p, S(180), 0, S(180), S(60), themeScale(S(110), THEME_ONE - b), 0)
    shutters(p, 100)
    themePresent(p)
  }
  if (p.prevMs < 1450 || p.exitMs >= 0) {
    const h = themeScale(S(404), themeEase(themePhase(t, 160, 1300)))
    for (let side = 0; side < 2; side++) {
      themeRegion(p, side ? 340 : 0, 60, 20, 404)
      const y = side ? S(404) - h : 0
      copyPixelRegion(p, 0, y, S(20), h, 0, 0)
      if (h && t < 1450) {
        fbFillRect(p.part, 0, side ? y : h - S(3), S(20), S(3), SUN)
      }
      const cover = themeScale(S(404), themePhase(p.exitMs, 90, 420))
      fbFillRect(p.part, 0, side ? 0 : S(404) - cover, S(20), cover, 0)
      themePresent(p)
    }
  }
  if (t < 460) {
    return
  }
  themeRegion(p, 0, 464, 360, 176)
  const fb = p.part
  const cuts = [0, 32, 76, 103, 111] as const
  for (let i = 0; i < 4; i++) {
    const y = S(cuts[i]!)
    const h = S(cuts[i + 1]! - cuts[i]!)
    const q = themeEase(themePhase(t, 460 + i * 140, 1060 + i * 140))
    const edge = themeScale(S(270), q)
    copyPixelRegion(p, 0, y, edge, h, 0, 0)
    if (q && q < THEME_ONE) {
      fbFillRect(fb, edge, y, S(3), h, SUN)
      fbFillRect(fb, edge + S(5), y, S(1), h, WHITE)
    }
  }
  for (let i = 0; i < 9; i++) {
    const y = S(i * 13)
    const h = Math.min(S(13), S(111) - y)
    const q = themeEase(themePhase(t, 980 + i * 45, 1590 + i * 45))
    const shift = themeScale(S(90), THEME_ONE - q)
    copyPixelRegion(p, S(270), y, S(90), h, shift, 0)
    if (q && q < THEME_ONE) {
      fbFillRect(fb, S(270) + shift, y, S(2), h, SUN)
    }
  }
  const readout = themeEase(themePhase(t, 1490, 2260))
  copyPixelRegion(p, 0, S(111), themeScale(S(360), readout), S(22), 0, 0)
  for (let i = 0; i < 3; i++) {
    const q = themeEase(themePhase(t, 1850 + i * 145, 2480 + i * 145))
    copyPixelRegion(p, 0, S(133 + i * 12), themeScale(S(360), q), S(12), 0, 0)
  }
  const meter = themePhase(t, 2040, PASS_END_MS)
  const length = themeScale(S(360), meter)
  copyPixelRegion(p, 0, S(169), length, S(7), 0, 0)
  if (meter && meter < THEME_ONE) {
    fbFillRect(fb, length, S(169), S(7), S(7), SUN)
    for (let i = 0; i < 3; i++) {
      fbFillRect(fb, length - i * S(4), S(104), S(2), S(2), SUN)
    }
  }
  shutters(p, 0)
  themePresent(p)
}

function endfieldIdle (p: ThemeFrame) {
  const t = p.idleMs % 8000
  for (let side = 0; side < 2; side++) {
    const fb = themeRegion(p, side ? 340 : 0, 60, 20, 404)
    themeReveal(p, 0, 0, 20, 404, 0, 0)
    const q = themePhase(t, side * 740, 6040 + side * 740)
    if (q && q < THEME_ONE) {
      const pos = themeScale(428, q) - 12
      const y = side ? 404 - pos : pos
      for (let i = 0; i < 3; i++) {
        const span = 15 - 4 * i
        themeBox(fb, side ? 19 - span : 1, y + (side ? 1 : -1) * i * 4, span, 2, i ? SUN : WHITE)
      }
    }
    themePresent(p)
  }
  const meter = themeRegion(p, 0, 635, 130, 5)
  themeReveal(p, 0, 0, 130, 5, 0, 0)
  const x = Math.trunc(((t % 4000) * 158) / 4000) - 26
  themeBox(meter, x, 0, 20, 5, WHITE)
  themeBox(meter, x - 5, 0, 3, 5, SUN)
  themePresent(p)
}

function trimField (map: Record<string, string>, key: string): string {
  return map[key]?.trim() ?? ''
}

function buildArkEndfieldParams (
  overlay: ArknightsOverlay | ProfileOverlay,
  effectiveName: string,
  images: OverlayDecodedImages,
): { isEndfield: boolean, params: ArkEndfieldParams } {
  const rawRhodes = overlay.type === 'arknights' ? overlay.topLeftRhodes : ''
  const isEndfield = overlay.type !== 'arknights' || isTalosPass(rawRhodes)
  const opn = overlay.type === 'arknights' ? overlay.operatorName : trimField(overlay.text, 'operator_name')
  const opc = overlay.type === 'arknights' ? overlay.operatorCode : trimField(overlay.text, 'operator_code')
  const bct = overlay.type === 'arknights' ? overlay.barcodeText : trimField(overlay.text, 'barcode_text')
  const aux = overlay.type === 'arknights' ? overlay.auxText : trimField(overlay.text, 'aux_text')
  const stf = overlay.type === 'arknights' ? overlay.staffText : trimField(overlay.text, 'staff_text')
  const trbt = overlay.type === 'arknights' ? overlay.topRightBarText : ''
  const defaultAux = isEndfield
    ? 'Operator of Talos-II'
    : 'Operator of Rhodes Island\nUndefined/Rhodes Island\n Hypergryph'
  return {
    isEndfield,
    params: {
      operatorName: safeStrcpyUtf8(opn || 'OPERATOR', 20),
      operatorCode: safeStrcpyUtf8(opc || (isEndfield ? effectiveName : 'ARKNIGHT - UNK0'), 40),
      barcodeText: safeStrcpyUtf8(bct || (isEndfield ? '' : 'OPERATOR - ARKNIGHTS'), 40),
      auxText: safeStrcpyUtf8(aux || defaultAux, 256),
      staffText: safeStrcpyUtf8(stf || (isEndfield ? '' : 'STAFF'), 40),
      rhodesText: safeStrcpyUtf8(rawRhodes, 40),
      topRightBarText: safeStrcpyUtf8(trbt, 40),
      opaquePanel: overlay.type !== 'arknights' && overlay.opaquePanel,
      color: parseHexColor(overlay.color, overlay.type === 'arknights') ?? 0xFF_00_00_00,
      classImg: cloneImage(images.classIcon),
      logoImg: cloneImage(images.logo),
    },
  }
}

export class OpinfoSession {
  readonly palette = new C8Palette()
  readonly c8 = new Uint8Array(OVERLAY_BUF_PIXELS)
  readonly abgr32 = new Uint32Array(OVERLAY_BUF_PIXELS)

  private readonly screen: C8Surface
  private readonly arkPanelBuf = new Uint8Array(ARK_W * ARK_H)
  private readonly scratchBuf = new Uint8Array(66_000 * UI_SCALE * UI_SCALE)

  private mode: 'none' | 'image' | 'arknights' | 'card' = 'none'
  private raster: GlyphRasterizer | null = null
  private imageDurationUs = 1_000_000
  private ark: ArkScanState | null = null
  private card: CardRuntimeState | null = null

  private prevMs = -1
  private lastElapsedUs = -1
  private lastExitMs = -1

  constructor () {
    this.screen = createC8Surface(OVERLAY_WIDTH, OVERLAY_HEIGHT, this.palette, this.c8)
  }

  resetTimeline () {
    this.prevMs = -1
    this.lastElapsedUs = -1
    this.lastExitMs = -1
  }

  prepare (
    overlay: OverlayConfig,
    materialName: string,
    materialDescription: string,
    images: OverlayDecodedImages,
    raster: GlyphRasterizer,
  ) {
    this.resetTimeline()
    this.raster = raster
    this.ark = null
    this.card = null
    this.c8.fill(0)
    this.abgr32.fill(0)

    if (overlay.type === 'none') {
      this.mode = 'none'
      return
    }

    const effectiveName = materialName.trim() || '未命名素材'
    const effectiveDesc = materialDescription.trim() || '(无描述)'

    if (overlay.type === 'image') {
      this.prepareImageOverlay(overlay.durationUs, effectiveDesc, images.fullImage)
      return
    }
    if (overlay.type === 'arknights' || overlay.type === 'endfield') {
      this.prepareArkOrEndfield(overlay, effectiveName, images, raster)
      return
    }
    if (overlay.type === 'bluearchive') {
      this.prepareBlueArchive(overlay, effectiveName, images, raster)
      return
    }
    this.prepareThemeCard(overlay.type as ThemeDesignId, overlay.text, overlay.color, overlay.rating, effectiveName, images, raster)
  }

  render (elapsedUsIn: number, exitMsIn = -1): { visible: boolean, offsetY: number } {
    if (this.mode === 'none') {
      return { visible: false, offsetY: 0 }
    }
    const elapsedUs = Math.max(0, Math.trunc(elapsedUsIn))
    const exitMs = Math.trunc(exitMsIn)

    if (this.mode === 'image') {
      const offsetY = easeInOutOffsetY(elapsedUs, this.imageDurationUs, OVERLAY_HEIGHT)
      return { visible: true, offsetY }
    }

    if (elapsedUs === this.lastElapsedUs && exitMs === this.lastExitMs && this.lastElapsedUs >= 0) {
      return { visible: true, offsetY: 0 }
    }

    const backward = elapsedUs < this.lastElapsedUs || (this.lastExitMs >= 0 && exitMs < 0)
    const prev = backward ? -1 : this.prevMs

    if (this.mode === 'card' && this.card) {
      this.drawCard(this.card, Math.trunc(elapsedUs / 1000), prev, exitMs)
    } else if (this.mode === 'arknights' && this.ark && this.raster) {
      if (exitMs >= 0) {
        if (this.lastExitMs < 0) {
          this.drawArk(this.ark, elapsedUs, prev, this.raster)
        }
        this.drawArkExit(this.ark, elapsedUs, exitMs)
      } else {
        this.drawArk(this.ark, elapsedUs, prev, this.raster)
      }
    }

    this.palette.expandToAbgr32(this.c8, this.abgr32)
    this.lastElapsedUs = elapsedUs
    this.lastExitMs = exitMs
    this.prevMs = exitMs >= 0 ? -1 : Math.min(Math.trunc(elapsedUs / 1000), PASS_END_MS)
    return { visible: true, offsetY: 0 }
  }

  private prepareImageOverlay (durationUs: number, effectiveDesc: string, rawImage: ArgbImage | null | undefined) {
    if (isAcademyPass(effectiveDesc)) {
      this.prepareBlueArchiveFullImage(rawImage)
      return
    }
    const full = cloneImage(rawImage)
    if (!full) {
      this.mode = 'none'
      return
    }
    this.mode = 'image'
    this.imageDurationUs = durationUs > 0 ? Math.trunc(durationUs) : 1_000_000
    const pool = new C8ColorPool(C8PAL_IMAGE_QUOTA)
    poolQuantizeImage(pool, full.pixels, full.width, full.height, C8PAL_IMAGE_QUOTA)
    this.palette.restoreBaked()
    this.palette.writeRange(C8PAL_IMAGE_BASE, pool.colors, pool.count)
    this.palette.commit()
    fbCopyArgbRect(full, 0, 0, full.width, full.height, this.screen, 0, 0, full.width, full.height)
    this.palette.expandToAbgr32(this.c8, this.abgr32)
  }

  private prepareArkOrEndfield (
    overlay: ArknightsOverlay | ProfileOverlay,
    effectiveName: string,
    images: OverlayDecodedImages,
    raster: GlyphRasterizer,
  ) {
    const { isEndfield, params } = buildArkEndfieldParams(overlay, effectiveName, images)
    const { classImg, logoImg } = params

    const pool = new C8ColorPool(C8PAL_DYN_QUOTA)
    if (isEndfield) {
      pool.add([SUN, INK], 2)
      pool.addRamp(0xFF_00_00_00, C8PAL_THEME_RAMP_LEVELS)
    }
    pool.addRamp((params.color | 0xFF_00_00_00) >>> 0, C8PAL_THEME_RAMP_LEVELS)
    if (classImg) {
      poolQuantizeImage(pool, classImg.pixels, classImg.width, classImg.height, C8PAL_QUOTA_CLASS)
    }
    if (logoImg) {
      poolQuantizeImage(pool, logoImg.pixels, logoImg.width, logoImg.height, C8PAL_QUOTA_AKLOGO)
    }
    this.palette.restoreBaked()
    this.palette.writeRange(C8PAL_DYN_BASE, pool.colors, pool.count)
    this.palette.commit()

    if (isEndfield) {
      const rgb = params.color & 0xFF_FF_FF
      const card: CardRuntimeState = {
        type: 'bangdream',
        kind: 'endfield',
        design: null,
        art: createC8Surface(OVERLAY_WIDTH, OVERLAY_HEIGHT, this.palette),
        accent: rgb ? ((0xFF_00_00_00 | rgb) >>> 0) : SUN,
        hasLogo: Boolean(logoImg),
        railCells: 0,
        structured: true,
      }
      endfieldArt(card, params, raster)
      this.palette.resetOpaqueCache()
      this.card = card
      this.mode = 'card'
      return
    }

    this.ark = this.prepareArk(params, raster)
    this.mode = 'arknights'
  }

  private prepareBlueArchive (
    overlay: ProfileOverlay,
    effectiveName: string,
    images: OverlayDecodedImages,
    raster: GlyphRasterizer,
  ) {
    if (overlay.images.image || images.fullImage) {
      this.prepareBlueArchiveFullImage(images.fullImage)
      return
    }
    const t = overlay.text
    const familyName = profileText(t.family_name, 64)
    let givenName = profileText(t.given_name, 64)
    const englishName = profileText(t.english_name, 96)
    let shortName = profileText(t.short_name, 64)
    if (!givenName && !familyName) {
      givenName = profileText(effectiveName, 64)
    }
    if (!shortName) {
      const lastSpace = englishName.lastIndexOf(' ')
      shortName = profileText(lastSpace === -1 ? englishName : englishName.slice(lastSpace + 1), 64)
    }
    const academy: AcademyProfile = {
      familyName,
      familyReading: profileText(t.family_reading, 64),
      givenName,
      englishName,
      shortName,
      school: profileText(t.school, 96),
      club: profileText(t.club, 96),
      birthday: profileText(t.birthday, 24),
      cv: profileText(t.cv, 80),
    }
    const color = parseHexColor(overlay.color) ?? 0xFF_72_B3_FC
    const schoolLogo = cloneImage(images.schoolLogo)
    const clubLogo = cloneImage(images.clubLogo)
    const logo = cloneImage(images.logo)

    const pool = new C8ColorPool(C8PAL_DYN_QUOTA)
    pool.add([ICE, SKY, BLUE], 3)
    pool.add([INK, (color | 0xFF_00_00_00) >>> 0], 2)
    for (const img of [schoolLogo, clubLogo, logo]) {
      if (img) {
        poolQuantizeImage(pool, img.pixels, img.width, img.height, C8PAL_QUOTA_CUSTOM_IMG)
      }
    }
    this.palette.restoreBaked()
    this.palette.writeRange(C8PAL_DYN_BASE, pool.colors, pool.count)
    this.palette.commit()

    const card: CardRuntimeState = {
      type: 'bangdream',
      kind: 'bluearchive',
      design: null,
      art: createC8Surface(OVERLAY_WIDTH, OVERLAY_HEIGHT, this.palette),
      accent: (color | 0xFF_00_00_00) >>> 0,
      hasLogo: false,
      railCells: 0,
      structured: true,
    }
    academyArt(card, academy, color, schoolLogo, clubLogo, logo, raster)
    this.palette.resetOpaqueCache()
    this.card = card
    this.mode = 'card'
  }

  private prepareThemeCard (
    designId: ThemeDesignId,
    t: Record<string, string>,
    rawColor: string,
    rawRating: number,
    effectiveName: string,
    images: OverlayDecodedImages,
    raster: GlyphRasterizer,
  ) {
    const design = PASS_DESIGNS[designId]
    let name = profileText(t.name, 96)
    if (!name) {
      name = profileText(effectiveName, 96)
    }
    const profile: PassProfile = {
      name,
      alias: profileText(t.alias, 96),
      group: profileText(t.group, 96),
      role: profileText(t.role, 96),
      tag: profileText(t.tag, 64),
      code: profileText(t.code, 48),
      quote: profileText(t.quote, 192),
      detail: profileText(t.detail, 160),
      rating: Number.isInteger(rawRating) && rawRating >= 0 && rawRating <= 5 ? rawRating : 0,
    }
    const parsedColor = parseHexColor(rawColor) ?? 0
    const accent = parsedColor || design.accent
    const icon = cloneImage(images.icon)
    const logo = cloneImage(images.logo)

    const pool = new C8ColorPool(C8PAL_DYN_QUOTA)
    pool.addRamp(accent, C8PAL_COLOR_RAMP_LEVELS)
    pool.add(design.colors, design.colors.length)
    for (const img of [icon, logo]) {
      if (img) {
        poolQuantizeImage(pool, img.pixels, img.width, img.height, C8PAL_QUOTA_CUSTOM_IMG)
      }
    }
    this.palette.restoreBaked()
    this.palette.writeRange(C8PAL_DYN_BASE, pool.colors, pool.count)
    this.palette.commit()

    const card: CardRuntimeState = {
      type: designId,
      kind: 'theme',
      design,
      art: createC8Surface(OVERLAY_WIDTH, OVERLAY_HEIGHT, this.palette),
      accent,
      hasLogo: false,
      railCells: 0,
      structured: true,
    }
    design.prepare(card, profile, { icon, logo }, raster)
    this.palette.resetOpaqueCache()
    this.card = card
    this.mode = 'card'
  }

  private prepareBlueArchiveFullImage (rawImage: ArgbImage | null | undefined) {
    const full = cloneImage(rawImage)
    if (!full) {
      this.mode = 'none'
      return
    }
    const pool = new C8ColorPool(C8PAL_DYN_QUOTA)
    pool.add([ICE, SKY, BLUE], 3)
    poolQuantizeImage(pool, full.pixels, full.width, full.height, C8PAL_DYN_QUOTA)
    this.palette.restoreBaked()
    this.palette.writeRange(C8PAL_DYN_BASE, pool.colors, pool.count)
    this.palette.commit()

    const art = createC8Surface(OVERLAY_WIDTH, OVERLAY_HEIGHT, this.palette)
    fbCopyArgbRect(full, 0, 0, full.width, full.height, art, 0, 0, full.width, full.height)
    this.palette.resetOpaqueCache()
    this.card = {
      type: 'bangdream',
      kind: 'bluearchive',
      design: null,
      art,
      accent: 0xFF_72_B3_FC,
      hasLogo: true,
      railCells: 0,
      structured: false,
    }
    this.mode = 'card'
  }

  private prepareArk (p: ArkEndfieldParams, raster: GlyphRasterizer): ArkScanState {
    const assets = getC8Assets()
    const left = createC8Surface(ARK_LEFT_W, ARK_LEFT_H, this.palette)
    const right = createC8Surface(ARK_RIGHT_W, ARK_RIGHT_H, this.palette)
    const barcode = createC8Surface(ARK_BARCODE_WIDTH, ARK_BARCODE_HEIGHT, this.palette)

    arkCopy(left, ARK_RECT_OFFSET_X, 0, assetSurface(assets.top_left_rect, this.palette), 0, left.height)
    if (p.rhodesText.length > 0) {
      fbDrawTextRot90(left, 0, S(5), S(67), ARK_OPNAME_OFFSET_Y - S(5), p.rhodesText, 'display', 72, WHITE, 0, raster)
    } else {
      arkCopy(left, 0, 0, assetSurface(assets.top_left_rhodes, this.palette), 0, left.height)
    }
    arkCopy(right, 0, 0, assetSurface(assets.top_right_bar, this.palette), 0, right.height)
    if (p.topRightBarText.length > 0) {
      fbFillRect(right, S(42), S(314), S(10), S(102), 0xFF_00_00_00)
      fbDrawTextRot90Split(right, S(42), S(314), 10, S(102), p.topRightBarText, 'display', 10, WHITE, 2, raster)
    }
    if (p.barcodeText.length > 0) {
      fbDrawBarcodeRot90(barcode, 0, 0, ARK_BARCODE_WIDTH, ARK_BARCODE_HEIGHT, p.barcodeText, 'body', 14, raster)
    }

    const ramp = new Uint8Array(C8PAL_THEME_RAMP_LEVELS + 1)
    for (let i = 0; i < C8PAL_THEME_RAMP_LEVELS; i++) {
      const alpha = Math.trunc((255 * (C8PAL_THEME_RAMP_LEVELS - i)) / C8PAL_THEME_RAMP_LEVELS)
      const argb = ((alpha << 24) | (p.color & 0xFF_FF_FF)) >>> 0
      const slot = this.palette.findExact(argb)
      ramp[i] = slot < 0 ? this.palette.index(argb) : slot
    }

    return {
      params: p,
      nameW: p.operatorName ? arkTextWidth(p.operatorName, 'display', 40, raster) : 0,
      staffW: p.staffText ? arkTextWidth(p.staffText, 'body', 14, raster) : 0,
      codePoints: Array.from(p.operatorCode),
      accent: (0xFF_00_00_00 | (p.color & 0xFF_FF_FF)) >>> 0,
      ramp,
      left,
      right,
      barcode,
    }
  }

  private drawCard (card: CardRuntimeState, elapsedMs: number, prevMs: number, exitMs: number) {
    if (exitMs >= PASS_EXIT_MS) {
      this.c8.fill(0)
      return
    }
    const frame: ThemeFrame = {
      card,
      screen: this.screen,
      part: createC8Surface(0, 0, this.palette, this.scratchBuf),
      x: 0,
      y: 0,
      ms: Math.min(elapsedMs, PASS_END_MS),
      prevMs: exitMs >= 0 ? Math.min(elapsedMs, PASS_END_MS) : prevMs,
      exitMs,
      idleMs: elapsedMs >= PASS_END_MS ? (elapsedMs - PASS_END_MS) % 120_000 : 0,
    }
    if (elapsedMs >= PASS_END_MS && exitMs <= 0) {
      if (prevMs < PASS_END_MS) {
        this.c8.set(card.art.pixels)
      }
      if (card.design) {
        card.design.idle(frame)
      } else if (card.kind === 'bluearchive') {
        academyIdle(frame)
      } else {
        endfieldIdle(frame)
      }
      return
    }
    if (prevMs < 0 || exitMs >= 0) {
      this.c8.fill(0)
    }
    if (card.design) {
      card.design.draw(frame)
    } else if (card.kind === 'bluearchive') {
      academyDraw(frame, card)
    } else {
      endfieldDraw(frame)
    }
  }

  private drawArk (a: ArkScanState, elapsedUs: number, prev: number, raster: GlyphRasterizer) {
    const fb = this.screen
    const ms = Math.min(Math.trunc(elapsedUs / 1000), PASS_END_MS)
    const assets = getC8Assets()

    if (prev < 0) {
      this.c8.fill(0)
    }
    if (prev < PASS_END_MS) {
      this.palette.resetOpaqueCache()
      this.palette.index(WHITE)
      this.palette.index(0xFF_00_00_00)
      this.palette.index(a.accent)
    }

    if (prev < ARK_LEFT_END) {
      const edge = arkScale(ARK_LEFT_H + S(48), arkOut(arkPhase(ms, 0, ARK_LEFT_END)))
      const old = arkScale(ARK_LEFT_H + S(48), arkOut(arkPhase(prev, 0, ARK_LEFT_END)))
      const first = Math.max(0, old - S(50))
      const last = Math.min(ARK_LEFT_H, edge + S(2))
      for (let y = first; y < last; y++) {
        let w = Math.min(ARK_LEFT_W, Math.max(0, (edge - y) * 2 + S(4)))
        if (y < S(39)) {
          w = ARK_LEFT_W
        }
        const srcOff = y * ARK_LEFT_W
        const dstOff = y * OVERLAY_WIDTH
        fb.pixels.set(a.left.pixels.subarray(srcOff, srcOff + w), dstOff)
        if (w > 0 && w < S(58)) {
          fbFillRect(fb, w - S(2), y, S(2), 1, a.accent)
        }
      }
    }

    const rightH = arkScale(ARK_RIGHT_H, arkOut(arkPhase(ms, 0, ARK_RIGHT_END)))
    if (prev < ARK_RIGHT_END) {
      const x = OVERLAY_WIDTH - ARK_RIGHT_W
      const old = arkScale(ARK_RIGHT_H, arkOut(arkPhase(prev, 0, ARK_RIGHT_END)))
      const first = Math.max(0, old - S(2))
      arkCopy(fb, x, first, a.right, first, rightH - first)
      if (rightH > 0 && rightH < ARK_RIGHT_H) {
        fbFillRect(fb, OVERLAY_WIDTH - S(20), rightH - S(2), S(20), S(2), a.accent)
      }
    }

    const arrows = assetSurface(assets.top_right_arrow, this.palette)
    if (arrows.height > 0 && rightH > ARK_TOP_RIGHT_ARROW_OFFSET_Y) {
      const x = OVERLAY_WIDTH - arrows.width
      const offset = Math.trunc(elapsedUs / PASS_STEP_US) % arrows.height
      const h = Math.min(arrows.height, rightH - ARK_TOP_RIGHT_ARROW_OFFSET_Y)
      arkCopy(fb, x, ARK_TOP_RIGHT_ARROW_OFFSET_Y, arrows, arrows.height - offset, Math.min(h, offset))
      arkCopy(fb, x, ARK_TOP_RIGHT_ARROW_OFFSET_Y + offset, arrows, 0, h - offset)
    }

    if (prev < ARK_BARCODE_END) {
      const bar = assetSurface(assets.btm_left_bar, this.palette)
      const h = arkScale(bar.height, arkOut(arkPhase(ms, 120, 760)))
      if (h > 0 && h <= ARK_H && bar.width <= ARK_W) {
        const strip = createC8Surface(bar.width, h, this.palette, this.arkPanelBuf)
        arkCopy(strip, 0, 0, bar, bar.height - h, h)
        if (h < bar.height) {
          fbFillRect(strip, 0, 0, bar.width, S(2), a.accent)
        }
        const phase = arkPhase(ms, 530, ARK_BARCODE_END)
        if (phase && a.params.barcodeText.length > 0) {
          const scan = arkScale(ARK_BARCODE_HEIGHT, phase)
          const top = ARK_BARCODE_OFFSET_Y - (OVERLAY_HEIGHT - h)
          arkCopy(strip, S(1), top, a.barcode, 0, scan)
          if (phase < ARK_ONE) {
            const y = top + scan
            for (let i = S(3); i < Math.min(scan, S(20)); i += S(3)) {
              fbFillRect(strip, S(1), y - i, ARK_BARCODE_WIDTH, 1, a.accent)
            }
            fbFillRect(strip, 0, y - S(2), ARK_BARCODE_WIDTH + S(6), S(3), a.accent)
            fbFillRect(strip, 0, y - S(2), ARK_BARCODE_WIDTH + S(6), S(1), WHITE)
            for (let i = 0; i < S(4); i++) {
              fbFillRect(strip, bar.width - 1 - i, y - i, 1, i * 2 + 1, a.accent)
            }
          }
        }
        arkCopy(fb, 0, OVERLAY_HEIGHT - h, strip, 0, h)
      }
    }

    if (ms < ARK_RIGHT_END || prev >= PASS_END_MS) {
      return
    }

    const panel = createC8Surface(ARK_W, ARK_H, this.palette, this.arkPanelBuf)
    this.arkPanelBuf.fill(0)
    arkCopy(panel, ARK_W - ARK_RIGHT_W, 0, a.right, ARK_Y, ARK_RIGHT_H - ARK_Y)
    this.drawArkCorner(a, panel, ms)
    this.drawArkIdentity(a, panel, ms, raster)
    this.drawArkClass(a, panel, ms)
    this.drawArkFooter(a, panel, ms, assets, raster)
    arkCopy(fb, ARK_X, ARK_Y, panel, 0, ARK_H)
  }

  private drawArkCorner (a: ArkScanState, panel: C8Surface, ms: number) {
    const p = a.params
    const radius = arkScale(ARK_CORNER_RADIUS, arkPhase(ms, 1200, 2220))
    if (radius < 2) {
      return
    }
    const beam = arkScale(S(ARK_CORNER_RADIUS + 20), arkPhase(ms, 1550, PASS_END_MS))
    const logoW = p.logoImg?.width ?? 0
    const logoH = p.logoImg?.height ?? 0
    const logoX = ARK_W - S(10) - logoW
    const logoY = ARK_H - S(10) - logoH

    const gradient = new Uint32Array(radius)
    const rampIdx0 = new Uint8Array(radius)
    const rampIdx1 = new Uint8Array(radius)
    const rampThresh = new Uint8Array(radius)
    const rgb = p.color & 0xFF_FF_FF
    for (let i = 0; i < radius; i++) {
      const fade = Math.trunc((i * 255) / radius)
      gradient[i] = (((255 - fade) << 24) | rgb) >>> 0
      const value = fade * C8PAL_THEME_RAMP_LEVELS
      const step = Math.trunc(value / 255)
      rampIdx0[i] = a.ramp[step]!
      rampIdx1[i] = a.ramp[step + 1]!
      rampThresh[i] = value % 255
    }

    const logoPx = p.logoImg?.pixels ?? null
    for (let dy = 0; dy < S(radius - 1); dy++) {
      const y = ARK_H - 1 - dy
      const dyLog = Math.trunc(dy / UI_SCALE)
      const span = S(radius - 1 - dyLog)
      const bayer = FBDRAW_BAYER8[(ARK_Y + y) & 7]!
      const rowOff = y * ARK_W
      for (let dx = 0; dx < span; dx++) {
        const x = ARK_W - 1 - dx
        const k = Math.trunc(dx / UI_SCALE) + dyLog
        panel.pixels[rowOff + x] = bayer[(ARK_X + x) & 7]! * 4 < rampThresh[k]! ? rampIdx1[k]! : rampIdx0[k]!
      }

      const edge = beam - dy
      if (edge < 0) {
        continue
      }
      const v = y - logoY
      const hasLogoRow = logoPx !== null && v >= 0 && v < logoH
      const logoRowOff = hasLogoRow ? v * logoW : 0
      let first = Math.max(0, edge - S(20) + 1)
      if (hasLogoRow) {
        first = Math.min(first, S(10))
      }
      for (let dx = first; dx < span && dx <= edge; dx++) {
        const x = ARK_W - 1 - dx
        const distance = edge - dx
        const lit = beam > 0 && isArkBeamLit(distance, x)
        const u = x - logoX
        const logo = (hasLogoRow && u >= 0 && u < logoW) ? logoPx![logoRowOff + u]! : 0
        const logoA = (logo >>> 24) & 0xFF
        if (!lit && logoA === 0) {
          continue
        }
        let pixel = lit
          ? (distance < S(1) ? WHITE : a.accent)
          : gradient[Math.trunc(dx / UI_SCALE) + dyLog]!
        if (logoA !== 0) {
          pixel = blendOverAt(pixel, (logo >>> 16) & 0xFF, (logo >>> 8) & 0xFF, logo & 0xFF, logoA)
        }
        panel.pixels[rowOff + x] = this.palette.index(pixel)
      }
    }
  }

  private drawArkRule (fb: C8Surface, y: number, phase: number, accent: number) {
    if (!phase) {
      return
    }
    const end = arkScale(ARK_LINE_WIDTH, arkOut(phase))
    fbFillRect(fb, 0, y, end, S(1), WHITE)
    if (phase === ARK_ONE) {
      return
    }
    const trail = arkScale(S(22), ARK_ONE - Math.abs(2 * phase - ARK_ONE))
    fbFillRect(fb, end - trail, y, trail, S(2), accent)
    fbFillRect(fb, end - S(1), y - S(2), S(3), S(5), WHITE)
    fbFillRect(fb, end + S(3), y, S(2), S(2), accent)
  }

  private drawArkText (fb: C8Surface, y: number, text: string, width: number, role: 'body' | 'display', basePx: number, raster: GlyphRasterizer) {
    if (width <= 0 || !text) {
      return
    }
    fbDrawText(fb, 0, y - ARK_Y, width, ARK_H, text, role, basePx, WHITE, 0, 0, raster)
  }

  private drawArkIdentity (a: ArkScanState, fb: C8Surface, ms: number, raster: GlyphRasterizer) {
    const p = a.params
    const name = arkOut(arkPhase(ms, ARK_RIGHT_END, 1290))
    if (name && a.nameW > 0) {
      const edge = arkScale(a.nameW + S(12), name) - S(6)
      this.drawArkText(fb, ARK_OPNAME_OFFSET_Y, p.operatorName, a.nameW, 'display', 40, raster)
      if (name < ARK_ONE) {
        const limitY = ARK_UPPERLINE_OFFSET_Y - ARK_Y
        for (let y = 0; y < limitY; y++) {
          const x = edge + S(6) - Math.trunc(y / 4)
          fbFillRect(fb, x, y, a.nameW - x, 1, 0)
          if (x > 0 && x < a.nameW) {
            fbFillRect(fb, x, y, S(3), 1, a.accent)
          }
        }
        const x = a.nameW + S(1) + arkScale(S(10), ARK_ONE - name)
        const y = limitY - S(5)
        fbFillRect(fb, 0, 0, S(9), S(1), a.accent)
        fbFillRect(fb, 0, 0, S(1), S(8), a.accent)
        fbFillRect(fb, x - S(8), y, S(9), S(1), a.accent)
        fbFillRect(fb, x, y - S(7), S(1), S(8), a.accent)
      }
    }

    this.drawArkRule(fb, ARK_UPPERLINE_OFFSET_Y - ARK_Y, arkPhase(ms, 710, 1390), a.accent)
    this.drawArkRule(fb, ARK_LOWERLINE_OFFSET_Y - ARK_Y, arkPhase(ms, 880, 1550), a.accent)

    const code = arkPhase(ms, 910, 1720)
    if (code && p.operatorCode.length > 0) {
      let text = p.operatorCode
      if (code < ARK_ONE) {
        const fixed = arkScale(a.codePoints.length, code)
        let out = a.codePoints.slice(0, fixed).join('')
        for (let i = 0; i < 3 && fixed + i < a.codePoints.length; i++) {
          const ch = a.codePoints[fixed + i]!
          out += ch === ' ' ? ' ' : String((Math.trunc(ms / 33) + 7 * i) % 10)
        }
        text = out
      }
      this.drawArkText(fb, ARK_OPCODE_OFFSET_Y, text, ARK_W, 'body', 14, raster)
    }

    const staff = arkOut(arkPhase(ms, 1130, 1830))
    if (staff && a.staffW > 0) {
      this.drawArkText(fb, ARK_STAFF_TEXT_OFFSET_Y, p.staffText, arkScale(a.staffW, staff), 'body', 14, raster)
    }
  }

  private drawArkClass (a: ArkScanState, fb: C8Surface, ms: number) {
    const cls = a.params.classImg
    const lock = arkPhase(ms, 1250, 1990)
    if (!lock || !cls || cls.width <= 0 || cls.height <= 0) {
      return
    }
    const x = 0
    const y = ARK_CLASS_ICON_OFFSET_Y - ARK_Y
    const w = Math.min(cls.width, ARK_W)
    const h = Math.min(cls.height, ARK_H - y)
    const scan = arkScale(h, arkPhase(ms, 1370, 1930))
    if (scan > 0) {
      fbCopyArgbRect(cls, 0, 0, cls.width, scan, fb, x, y, cls.width, scan)
    }
    if (lock === ARK_ONE) {
      return
    }
    const gap = S(2) + arkScale(S(10), ARK_ONE - arkOut(lock)) + arkScale(S(5), arkPhase(ms, 1890, 1990))
    for (let i = 0; i < 2; i++) {
      for (let j = 0; j < 2; j++) {
        const cx = i ? w + gap : 0
        const cy = y + (j ? h + gap : -gap)
        fbFillRect(fb, cx - (i ? S(7) : 0), cy, S(8), S(1), a.accent)
        fbFillRect(fb, cx, cy - (j ? S(7) : 0), S(1), S(8), a.accent)
      }
    }
    if (scan > 0 && scan < h) {
      for (let i = S(2); i < Math.min(scan, S(9)); i += S(2)) {
        fbFillRect(fb, x, y + scan - i, w, S(1), 0xFF_00_00_00)
      }
      fbFillRect(fb, x, y + scan, w, S(2), a.accent)
    }
  }

  private drawArkFooter (a: ArkScanState, fb: C8Surface, ms: number, assets: ReturnType<typeof getC8Assets>, raster: GlyphRasterizer) {
    const sweep = arkOut(arkPhase(ms, 1540, 2250))
    if (sweep) {
      const bar = assetSurface(assets.ak_bar, this.palette)
      const w = arkScale(bar.width, sweep)
      const y = ARK_AK_BAR_OFFSET_Y - ARK_Y
      if (w > 0) {
        fbCopyRect(bar, 0, 0, w, bar.height, fb, 0, y, w, bar.height)
      }
      if (sweep < ARK_ONE) {
        fbFillRect(fb, w, y, S(2), bar.height, a.accent)
      }
    }
    if (!a.params.auxText || ms < 1720) {
      return
    }
    const lines = a.params.auxText.split('\n')
    for (const [i, line] of lines.entries()) {
      const y = ARK_AUX_TEXT_OFFSET_Y + i * S(14)
      if (y >= OVERLAY_HEIGHT + S(4)) {
        break
      }
      const start = 1720 + i * 240
      const reveal = arkOut(arkPhase(ms, start, Math.min(start + 800, PASS_END_MS)))
      if (!reveal) {
        break
      }
      const text = line!
      const width = reveal === ARK_ONE ? ARK_W : arkTextWidth(text, 'body', 14, raster)
      this.drawArkText(fb, y, text, arkScale(width, reveal), 'body', 14, raster)
    }
  }

  private drawArkExit (a: ArkScanState, elapsedUs: number, ms: number) {
    const fb = this.screen
    const entered = Math.min(Math.trunc(elapsedUs / 1000), PASS_END_MS)
    const sweep = arkPhase(ms, 0, 335)
    const edge = arkScale(ARK_W + Math.trunc(ARK_H / 3), ARK_ONE - sweep)
    if (sweep) {
      for (let y = 0; y < ARK_H; y++) {
        const x = edge - Math.trunc(y / 3)
        if (x >= ARK_W) {
          continue
        }
        const cut = ARK_X + Math.max(0, x)
        fbFillRect(fb, cut, ARK_Y + y, OVERLAY_WIDTH - cut, 1, 0)
        if (x <= 0 || entered < 1290) {
          continue
        }
        fbFillRect(fb, cut, ARK_Y + y, S(2), 1, a.accent)
        fbFillRect(fb, cut + S(3), ARK_Y + y, S(1), 1, WHITE)
        if ((y % S(8)) < S(1)) {
          fbFillRect(fb, cut + S(6), ARK_Y + y, S(4), 1, a.accent)
        }
      }
    }

    const drop = arkPhase(ms, 80, 410)
    if (drop) {
      const y = ARK_LEFT_H + arkScale(OVERLAY_HEIGHT - ARK_LEFT_H, drop)
      fbFillRect(fb, 0, ARK_LEFT_H, ARK_X, y - ARK_LEFT_H, 0)
      if (drop < ARK_ONE && entered >= 760) {
        fbFillRect(fb, 0, y - S(3), ARK_BARCODE_WIDTH + S(7), S(3), a.accent)
        fbFillRect(fb, 0, y - S(1), ARK_BARCODE_WIDTH + S(7), S(1), WHITE)
      }
    }

    const right = arkPhase(ms, 95, 425)
    if (right) {
      const y = arkScale(ARK_Y, ARK_ONE - right)
      fbFillRect(fb, OVERLAY_WIDTH - ARK_RIGHT_W, y, ARK_RIGHT_W, ARK_Y - y, 0)
      if (y > 0 && entered >= ARK_RIGHT_END) {
        fbFillRect(fb, OVERLAY_WIDTH - S(22), y, S(22), S(2), a.accent)
      }
    }

    const left = arkPhase(ms, 155, PASS_EXIT_MS)
    if (left) {
      const y = arkScale(ARK_LEFT_H + S(32), ARK_ONE - left)
      const first = Math.max(0, y - S(32))
      for (let row = first; row < Math.min(y, ARK_LEFT_H); row++) {
        const x = (y - row) * 2
        const end = row < ARK_Y ? ARK_LEFT_W : ARK_X
        fbFillRect(fb, x, row, end - x, 1, 0)
        if (entered >= ARK_LEFT_END) {
          fbFillRect(fb, x, row, S(2), 1, a.accent)
        }
      }
      if (y < ARK_LEFT_H) {
        fbFillRect(fb, 0, y, ARK_X, ARK_LEFT_H - y, 0)
      }
      if (y < ARK_Y) {
        fbFillRect(fb, ARK_X, y, ARK_LEFT_W - ARK_X, ARK_Y - y, 0)
      }
    }
  }
}
