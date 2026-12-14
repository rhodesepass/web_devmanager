import type { OverlayConfig } from '@/editor-core/model'
import type { MarkSize } from '@/editor-core/profile'
import { fitRect, markSize, profileFiles } from '@/editor-core/profile'

async function renderMark (url: string, box: MarkSize, pad: boolean) {
  const src = new Image()
  src.src = url
  await src.decode()
  const rect = fitRect(src, box, pad)
  if (src.width === rect.width && src.height === rect.height && (!pad || (src.width === box.width && src.height === box.height))) {
    return url
  }
  const out = document.createElement('canvas')
  out.width = pad ? box.width : rect.width
  out.height = pad ? box.height : rect.height
  const ctx = out.getContext('2d')!
  ctx.imageSmoothingQuality = 'high'
  ctx.drawImage(src, rect.x, rect.y, rect.width, rect.height)
  return out.toDataURL('image/png')
}

// 编辑文字时预览频繁重建，仅保留最近使用的几张图。
const recent = new Map<string, Promise<string>>()

function fitMark (url: string, box: MarkSize, pad = true) {
  const key = [box.width, box.height, pad, url].join(':')
  let result = recent.get(key)
  if (!result) {
    result = renderMark(url, box, pad)
    if (recent.size >= 8) {
      recent.delete(recent.keys().next().value!)
    }
    recent.set(key, result)
  }
  return result
}

// 多个模板共用 icon 和 logo 字段，切换时始终从工程原图取样。
export async function fitOverlayMarks (overlay: OverlayConfig): Promise<OverlayConfig> {
  if (overlay.type === 'none' || overlay.type === 'image') {
    return overlay
  }
  if (overlay.type === 'arknights') {
    const result = { ...overlay }
    if (overlay.customClassIcon) {
      result.customClassIcon = await fitMark(overlay.customClassIcon, { width: 100, height: 100 })
    }
    if (overlay.customLogo) {
      // 右下标志按图片边缘定位，不能用透明边把图案推离角落。
      result.customLogo = await fitMark(overlay.customLogo, { width: 224, height: 112 }, false)
    }
    return result
  }
  const images = { ...overlay.images }
  for (const { key, url } of profileFiles(overlay)) {
    if (key !== 'image') {
      images[key] = await fitMark(url!, markSize(overlay.type, key))
    }
  }
  return { ...overlay, images }
}
