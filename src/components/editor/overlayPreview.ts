import type { LogoPreset, OperatorClass, OverlayConfig } from '@/editor-core/model'
import type { ArgbImage, FontRole, GlyphRasterizer, RasterizedLine } from '@/editor-core/overlay/fbdraw'
import type { OverlayDecodedImages } from '@/editor-core/overlay/passEngine'
import Konva from 'konva'
import casterIcon from '@/assets/editor/overlay/class_icons/caster.png'
import defenderIcon from '@/assets/editor/overlay/class_icons/defender.png'
import guardIcon from '@/assets/editor/overlay/class_icons/guard.png'
import medicIcon from '@/assets/editor/overlay/class_icons/medic.png'
import sniperIcon from '@/assets/editor/overlay/class_icons/sniper.png'
import specialistIcon from '@/assets/editor/overlay/class_icons/specialist.png'
import supporterIcon from '@/assets/editor/overlay/class_icons/supporter.png'
import vanguardIcon from '@/assets/editor/overlay/class_icons/vanguard.png'
import arknightsLogo from '@/assets/editor/overlay/logo/arknights.png'
import starrailLogo from '@/assets/editor/overlay/logo/starrail.png'
import { OVERLAY_HEIGHT, OVERLAY_WIDTH } from '@/editor-core/overlay/fbdraw'
import { OPINFO_PASS_DURATION_US, OpinfoSession } from '@/editor-core/overlay/passEngine'
import { fitOverlayMarks } from './fitMarks'
import '@fontsource/bebas-neue'
import '@fontsource/source-sans-3'

export const CLASS_ICON_URLS: Record<OperatorClass, string> = {
  vanguard: vanguardIcon,
  guard: guardIcon,
  defender: defenderIcon,
  sniper: sniperIcon,
  caster: casterIcon,
  medic: medicIcon,
  supporter: supporterIcon,
  specialist: specialistIcon,
}

export const LOGO_URLS: Record<LogoPreset, string> = {
  arknights: arknightsLogo,
  starrail: starrailLogo,
}

const FONT_STACK_DISPLAY = '"Bebas Neue", sans-serif'
const FONT_STACK_BODY = '"Source Han Sans SC", "Noto Sans SC", "Noto Sans CJK SC", "思源黑体", "PingFang SC", "Microsoft YaHei", "Source Sans 3", sans-serif'
const FONT_STACK_TITLE = '"Source Han Serif SC", "Noto Serif SC", "Noto Serif CJK SC", "思源宋体", "Songti SC", "SimSun", Georgia, serif'

function fontCss (role: FontRole, px: number): string {
  if (role === 'display') {
    return `400 ${px}px ${FONT_STACK_DISPLAY}`
  }
  if (role === 'title') {
    return `900 ${px}px ${FONT_STACK_TITLE}`
  }
  return `400 ${px}px ${FONT_STACK_BODY}`
}

class CanvasGlyphRasterizer implements GlyphRasterizer {
  private readonly canvas: HTMLCanvasElement
  private readonly ctx: CanvasRenderingContext2D
  private readonly glyphWidthCache = new Map<string, number>()
  private readonly lineCache = new Map<string, RasterizedLine>()

  constructor () {
    this.canvas = document.createElement('canvas')
    this.canvas.width = 1024
    this.canvas.height = 256
    this.ctx = this.canvas.getContext('2d', { willReadFrequently: true })!
  }

  clearCaches () {
    this.glyphWidthCache.clear()
    this.lineCache.clear()
  }

  hasGlyph (cp: number, role: FontRole, _px: number): boolean {
    if (cp < 0x20) {
      return false
    }
    if (cp >= 0xD8_00 && cp <= 0xDF_FF) {
      return false
    }
    if (cp >= 0xE0_00 && cp <= 0xF8_FF) {
      return false
    }
    if (cp >= 0xF_00_00) {
      return false
    }
    if (role === 'display') {
      return cp < 0x01_00
    }
    // SourceHanSansSC-Regular 不含 SMP 彩色 Emoji（0x10000..0x1FFFF），设备端由 profile_glyphs 替换为中点。
    if (cp >= 0x1_00_00 && cp < 0x2_00_00) {
      return false
    }
    return true
  }

  measureGlyphWidth (cp: number, role: FontRole, px: number): number {
    const key = `${role}:${px}:${cp}`
    let cached = this.glyphWidthCache.get(key)
    if (cached === undefined) {
      this.ctx.font = fontCss(role, px)
      cached = Math.round(this.ctx.measureText(String.fromCodePoint(cp)).width)
      if (this.glyphWidthCache.size >= 4096) {
        this.glyphWidthCache.clear()
      }
      this.glyphWidthCache.set(key, cached)
    }
    return cached
  }

  measureWidth (text: string, role: FontRole, px: number, letterSpace: number): number {
    if (!text) {
      return 0
    }
    if (letterSpace === 0) {
      this.ctx.font = fontCss(role, px)
      return Math.round(this.ctx.measureText(text).width)
    }
    let width = 0
    let count = 0
    for (const ch of text) {
      const w = this.measureGlyphWidth(ch.codePointAt(0) ?? 0, role, px)
      if (w > 0) {
        width += w + letterSpace
        count++
      }
    }
    if (count > 0 && width > 0) {
      width -= letterSpace
    }
    return width
  }

  rasterizeLine (text: string, role: FontRole, px: number, letterSpace: number): RasterizedLine {
    const cacheKey = `${role}:${px}:${letterSpace}:${text}`
    const hit = this.lineCache.get(cacheKey)
    if (hit) {
      return hit
    }

    const css = fontCss(role, px)
    this.ctx.font = css
    const m = this.ctx.measureText(text)
    const advWidth = this.measureWidth(text, role, px, letterSpace)
    const rightBound = letterSpace === 0
      ? Math.max(advWidth, Math.ceil(m.actualBoundingBoxRight || 0))
      : advWidth + Math.ceil(px * 0.2)
    const width = Math.min(2048, Math.max(1, rightBound + 2))
    const ascent = Math.max(Math.ceil(m.actualBoundingBoxAscent || px), px)
    const descent = Math.max(Math.ceil(m.actualBoundingBoxDescent || Math.ceil(px * 0.35)), Math.ceil(px * 0.35))
    const height = Math.min(512, Math.max(1, ascent + descent + 2))

    if (this.canvas.width < width || this.canvas.height < height) {
      this.canvas.width = Math.max(this.canvas.width, width)
      this.canvas.height = Math.max(this.canvas.height, height)
    }

    this.ctx.clearRect(0, 0, width, height)
    this.ctx.font = css
    this.ctx.textBaseline = 'alphabetic'
    this.ctx.fillStyle = '#ffffff'

    if (letterSpace === 0) {
      this.ctx.fillText(text, 0, ascent)
    } else {
      let x = 0
      for (const ch of text) {
        this.ctx.fillText(ch, x, ascent)
        const gw = this.measureGlyphWidth(ch.codePointAt(0) ?? 0, role, px)
        x += gw + letterSpace
      }
    }

    const rgba = this.ctx.getImageData(0, 0, width, height).data
    const alpha = new Uint8Array(width * height)
    for (let i = 0, j = 3; i < alpha.length; i++, j += 4) {
      alpha[i] = rgba[j]!
    }

    const line: RasterizedLine = {
      width,
      height,
      baselineOffset: ascent,
      alpha,
    }
    if (this.lineCache.size >= 256) {
      const oldest = this.lineCache.keys().next().value
      if (oldest !== undefined) {
        this.lineCache.delete(oldest)
      }
    }
    this.lineCache.set(cacheKey, line)
    return line
  }
}

let sharedRasterizer: CanvasGlyphRasterizer | null = null

function getRasterizer (): CanvasGlyphRasterizer {
  if (!sharedRasterizer) {
    sharedRasterizer = new CanvasGlyphRasterizer()
  }
  return sharedRasterizer
}

const imageCache = new Map<string, Promise<HTMLImageElement>>()
const argbCache = new Map<string, Promise<ArgbImage>>()

function loadImage (url: string): Promise<HTMLImageElement> {
  let cached = imageCache.get(url)
  if (!cached) {
    cached = new Promise((resolve, reject) => {
      const img = new Image()
      img.src = url
      img.addEventListener('load', () => resolve(img), { once: true })
      img.addEventListener('error', () => reject(new Error(`overlay 资源加载失败: ${url}`)), { once: true })
    })
    if (imageCache.size >= 32) {
      imageCache.delete(imageCache.keys().next().value!)
    }
    imageCache.set(url, cached)
  }
  return cached
}

async function decodeArgb (url: string, mode: 'raw' | 'preset2x' | 'fullscreen'): Promise<ArgbImage> {
  const key = `${mode}:${url}`
  let cached = argbCache.get(key)
  if (!cached) {
    cached = (async () => {
      const img = await loadImage(url)
      let width = img.naturalWidth
      let height = img.naturalHeight
      let nearest = false
      if (mode === 'preset2x') {
        width *= 2
        height *= 2
        nearest = true
      } else if (mode === 'fullscreen') {
        if (width === 360 && height === 640) {
          nearest = true
        }
        width = OVERLAY_WIDTH
        height = OVERLAY_HEIGHT
      }
      const canvas = document.createElement('canvas')
      canvas.width = Math.max(1, width)
      canvas.height = Math.max(1, height)
      const ctx = canvas.getContext('2d')!
      ctx.imageSmoothingEnabled = !nearest
      if (!nearest) {
        ctx.imageSmoothingQuality = 'high'
      }
      ctx.drawImage(img, 0, 0, canvas.width, canvas.height)
      const rgba = ctx.getImageData(0, 0, canvas.width, canvas.height).data
      const pixels = new Uint32Array(canvas.width * canvas.height)
      for (let i = 0, j = 0; i < pixels.length; i++, j += 4) {
        pixels[i] = ((rgba[j + 3]! << 24) | (rgba[j]! << 16) | (rgba[j + 1]! << 8) | rgba[j + 2]!) >>> 0
      }
      return { width: canvas.width, height: canvas.height, pixels }
    })()
    if (argbCache.size >= 32) {
      argbCache.delete(argbCache.keys().next().value!)
    }
    argbCache.set(key, cached)
  }
  return cached
}

async function decodeOverlayImages (rawOverlay: OverlayConfig): Promise<OverlayDecodedImages> {
  if (rawOverlay.type === 'none') {
    return {}
  }
  if (rawOverlay.type === 'image') {
    return {
      fullImage: rawOverlay.image ? await decodeArgb(rawOverlay.image, 'fullscreen') : null,
    }
  }
  const overlay = await fitOverlayMarks(rawOverlay)
  if (overlay.type === 'arknights') {
    const logoPromise = overlay.customLogo
      ? decodeArgb(overlay.customLogo, 'raw')
      : (overlay.logoPreset ? decodeArgb(LOGO_URLS[overlay.logoPreset], 'preset2x') : Promise.resolve(null))
    const classPromise = overlay.customClassIcon
      ? decodeArgb(overlay.customClassIcon, 'raw')
      : (overlay.classIcon ? decodeArgb(CLASS_ICON_URLS[overlay.classIcon], 'preset2x') : Promise.resolve(null))
    const [logo, classIcon] = await Promise.all([logoPromise, classPromise])
    return { logo, classIcon }
  }
  if (overlay.type === 'none' || overlay.type === 'image') {
    return {}
  }
  if (overlay.type === 'bluearchive') {
    if (overlay.images.image) {
      return { fullImage: await decodeArgb(overlay.images.image, 'fullscreen') }
    }
    const [schoolLogo, clubLogo, logo] = await Promise.all([
      overlay.images.school_logo ? decodeArgb(overlay.images.school_logo, 'raw') : Promise.resolve(null),
      overlay.images.club_logo ? decodeArgb(overlay.images.club_logo, 'raw') : Promise.resolve(null),
      overlay.images.logo ? decodeArgb(overlay.images.logo, 'raw') : Promise.resolve(null),
    ])
    return { schoolLogo, clubLogo, logo }
  }
  if (overlay.type === 'endfield') {
    const [classIcon, logo] = await Promise.all([
      overlay.images.operator_class_icon ? decodeArgb(overlay.images.operator_class_icon, 'raw') : Promise.resolve(null),
      overlay.images.logo ? decodeArgb(overlay.images.logo, 'raw') : Promise.resolve(null),
    ])
    return { classIcon, logo }
  }
  const [icon, logo] = await Promise.all([
    overlay.images.icon ? decodeArgb(overlay.images.icon, 'raw') : Promise.resolve(null),
    overlay.images.logo ? decodeArgb(overlay.images.logo, 'raw') : Promise.resolve(null),
  ])
  return { icon, logo }
}

/**
 * 与设备 drm_app_neo 720×1280 C8 渲染逐像素对齐的 Konva 叠加预览。
 * group 按 360×640 逻辑坐标挂载单张 720×1280 位图，720 档下由 group.scale(2) 呈现 1:1 物理像素。
 */
export class ArknightsOverlayPreview {
  private readonly group: Konva.Group
  private readonly surfaceCanvas: HTMLCanvasElement
  private readonly surfaceCtx: CanvasRenderingContext2D
  private readonly imageData: ImageData
  private readonly imageDataU32: Uint32Array
  private readonly konvaImage: Konva.Image
  private readonly session = new OpinfoSession()
  private readonly fontsReady: Promise<unknown>

  private generation = 0
  private prepared = false
  private wantVisible = false
  private wantElapsedUs = OPINFO_PASS_DURATION_US
  private wantExitMs = -1
  private paintedGen = -1
  private paintedElapsedUs = -1
  private paintedExitMs = -1

  constructor (layer: Konva.Layer) {
    this.group = new Konva.Group({ listening: false })
    this.surfaceCanvas = document.createElement('canvas')
    this.surfaceCanvas.width = OVERLAY_WIDTH
    this.surfaceCanvas.height = OVERLAY_HEIGHT
    this.surfaceCtx = this.surfaceCanvas.getContext('2d')!
    this.imageData = this.surfaceCtx.createImageData(OVERLAY_WIDTH, OVERLAY_HEIGHT)
    this.imageDataU32 = new Uint32Array(this.imageData.data.buffer)
    this.konvaImage = new Konva.Image({
      image: this.surfaceCanvas,
      x: 0,
      y: 0,
      width: 360,
      height: 640,
      visible: false,
      listening: false,
    })
    this.group.add(this.konvaImage)
    layer.add(this.group)

    this.fontsReady = typeof document !== 'undefined' && 'fonts' in document
      ? Promise.allSettled([
          document.fonts.load('80px "Bebas Neue"'),
          document.fonts.load('28px "Source Sans 3"'),
        ]).then(() => {
          getRasterizer().clearCaches()
        })
      : Promise.resolve()
  }

  setScale (uiScale: number) {
    this.group.scale({ x: uiScale, y: uiScale })
  }

  destroy () {
    this.group.destroy()
  }

  /** 配置或素材名/描述变更时重新准备 C8 调色板与通行证底图 */
  async setConfig (overlay: OverlayConfig, materialName: string, materialDescription = ''): Promise<void> {
    const gen = ++this.generation
    if (overlay.type === 'none') {
      this.prepared = false
      this.konvaImage.visible(false)
      this.group.getLayer()?.batchDraw()
      return
    }
    await this.fontsReady
    const images = await decodeOverlayImages(overlay)
    if (gen !== this.generation) {
      return
    }
    this.session.prepare(overlay, materialName, materialDescription, images, getRasterizer())
    this.prepared = true
    this.paintedGen = -1
    this.renderFrame(this.wantVisible, this.wantElapsedUs, this.wantExitMs)
  }

  /** 按设备时间轴同步刷新当前帧（入场 0..3s、3s 后循环待机动画，或 image 滑入位移） */
  renderFrame (visible: boolean, elapsedUs: number, exitMs = -1) {
    this.wantVisible = visible
    this.wantElapsedUs = elapsedUs
    this.wantExitMs = exitMs
    if (!visible || !this.prepared) {
      if (this.konvaImage.visible()) {
        this.konvaImage.visible(false)
        this.group.getLayer()?.batchDraw()
      }
      return
    }

    const clampedUs = Math.max(0, Math.trunc(elapsedUs))
    const clampedExit = Math.trunc(exitMs)
    const needPaint = this.paintedGen !== this.generation
      || this.paintedElapsedUs !== clampedUs
      || this.paintedExitMs !== clampedExit

    const { visible: sessionVisible, offsetY } = this.session.render(clampedUs, clampedExit)
    if (!sessionVisible) {
      if (this.konvaImage.visible()) {
        this.konvaImage.visible(false)
        this.group.getLayer()?.batchDraw()
      }
      return
    }

    if (needPaint) {
      this.imageDataU32.set(this.session.abgr32)
      this.surfaceCtx.putImageData(this.imageData, 0, 0)
      this.paintedGen = this.generation
      this.paintedElapsedUs = clampedUs
      this.paintedExitMs = clampedExit
    }

    const targetY = offsetY / 2
    const changedPose = !this.konvaImage.visible() || this.konvaImage.y() !== targetY
    this.konvaImage.visible(true)
    this.konvaImage.y(targetY)
    if (needPaint || changedPose) {
      this.group.getLayer()?.batchDraw()
    }
  }

  /** 一步完成配置准备与指定时刻（默认 3s 入场完成态）的绘制 */
  async update (
    overlay: OverlayConfig,
    visible: boolean,
    materialName: string,
    materialDescription = '',
    elapsedUs: number = overlay.type === 'image' ? overlay.durationUs : OPINFO_PASS_DURATION_US,
  ): Promise<void> {
    this.wantVisible = visible
    this.wantElapsedUs = elapsedUs
    this.wantExitMs = -1
    await this.setConfig(overlay, materialName, materialDescription)
  }
}
