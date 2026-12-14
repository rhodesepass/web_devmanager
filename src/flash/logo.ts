/**
 * 开机 logo 渲染（移植自 buildroot/board/rhodesisland/epass/scripts/mklogo.py）：
 * 等比缩放放进 scanout 画布、黑边 letterbox、RGB565 LE、gzip level 9。
 *
 * gzip 用 fflate 而不是 CompressionStream：后者不能指定压缩级别，而 dtbs slot
 * 只有 1MiB，压缩率直接决定图片装不装得下。
 */

import { gzipSync } from 'fflate'

/** 现有设备的两种 scanout 分辨率（FIT 里 logo-<W>x<H> 的节点名） */
export const KNOWN_RESOLUTIONS = [
  { width: 360, height: 640 },
  { width: 720, height: 1280 },
] as const

/** 等比缩放居中 + 黑边 letterbox，返回 scanout 尺寸的画布 */
export function renderFrame (
  src: CanvasImageSource & { width: number, height: number },
  width: number,
  height: number,
): OffscreenCanvas {
  const canvas = new OffscreenCanvas(width, height)
  const ctx = canvas.getContext('2d')!
  ctx.fillStyle = '#000'
  ctx.fillRect(0, 0, width, height)

  const scale = Math.min(width / src.width, height / src.height)
  const nw = Math.max(1, Math.round(src.width * scale))
  const nh = Math.max(1, Math.round(src.height * scale))
  ctx.imageSmoothingEnabled = true
  ctx.imageSmoothingQuality = 'high'
  ctx.drawImage(src, Math.floor((width - nw) / 2), Math.floor((height - nh) / 2), nw, nh)
  return canvas
}

export function toRgb565le (image: ImageData): Uint8Array {
  const { data, width, height } = image
  const out = new Uint8Array(width * height * 2)
  for (let i = 0, o = 0; i < data.length; i += 4, o += 2) {
    const px = ((data[i] >> 3) << 11) | ((data[i + 1] >> 2) << 5) | (data[i + 2] >> 3)
    out[o] = px & 0xff
    out[o + 1] = px >> 8
  }
  return out
}

export interface RenderedLogo {
  width: number
  height: number
  raw: Uint8Array
  gz: Uint8Array
  /** 量化成 RGB565 后的画面，供 UI 预览 */
  preview: ImageData
}

/** 渲染 + RGB565 量化 + gzip，一次拿全（预览和写入共用同一份数据） */
export function renderLogo (
  src: CanvasImageSource & { width: number, height: number },
  width: number,
  height: number,
): RenderedLogo {
  const canvas = renderFrame(src, width, height)
  const ctx = canvas.getContext('2d')!
  const image = ctx.getImageData(0, 0, width, height)
  const raw = toRgb565le(image)

  const preview = new ImageData(width, height)
  for (let i = 0, o = 0; o < raw.length; i += 4, o += 2) {
    const px = raw[o] | (raw[o + 1] << 8)
    // 取高位复制到低位补齐 8bit，和设备扫出的观感一致
    const r = (px >> 11) & 0x1f
    const g = (px >> 5) & 0x3f
    const b = px & 0x1f
    preview.data[i] = (r << 3) | (r >> 2)
    preview.data[i + 1] = (g << 2) | (g >> 4)
    preview.data[i + 2] = (b << 3) | (b >> 2)
    preview.data[i + 3] = 255
  }

  return { width, height, raw, gz: gzipSync(raw, { level: 9, mtime: 0 }), preview }
}

/**
 * 压缩率 > 50% 基本等于没压动 —— 照片类图像截成 RGB565 后低位近似随机，
 * deflate 找不到重复串，这种图多半装不进 dtbs slot。
 */
export function isPoorlyCompressed (logo: RenderedLogo): boolean {
  return logo.gz.length > logo.raw.length / 2
}
