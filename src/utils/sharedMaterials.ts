import type { SharedMaterialAsset } from '@/types/material'
import { siteLinks } from '@/config/site'
import { digest } from '@/device/next'
import { parseOpinfo } from './opinfo'

function normalizeBaseUrl (url: string): string {
  return url.endsWith('/') ? url : `${url}/`
}

function isAbsoluteUrl (url: string): boolean {
  return /^https?:\/\//i.test(url)
}

/** 将相对基址（如 /asset2share/）解析为可用于 URL 构造的绝对地址 */
function toAbsoluteBaseUrl (base: string): string {
  const normalized = normalizeBaseUrl(base)
  if (isAbsoluteUrl(normalized)) {
    return normalized
  }
  if (typeof window === 'undefined') {
    return normalized
  }
  return new URL(normalized, window.location.origin).href
}

/** 将 manifest 中的相对路径解析为完整 URL */
export function resolveSharedMaterialUrl (
  path: string | null | undefined,
  baseUrl?: string,
): string | null {
  if (!path) {
    return null
  }
  if (isAbsoluteUrl(path)) {
    return path
  }
  const base = toAbsoluteBaseUrl(baseUrl ?? siteLinks.sharedMaterialsBase)
  return new URL(path.replace(/^\//, ''), base).href
}

export async function fetchSharedMaterialManifest (): Promise<SharedMaterialAsset[]> {
  const base = siteLinks.sharedMaterialsBase
  const res = await fetch(new URL('manifest.json', base))
  if (!res.ok) {
    throw new Error(`加载素材清单失败 (${res.status})`)
  }
  const data: unknown = await res.json()
  if (!Array.isArray(data)) {
    throw new TypeError('Next 素材清单格式无效')
  }
  const assets = data as SharedMaterialAsset[]
  return assets.map(a => ({
    ...a,
    opinfo: parseOpinfo(a.overlay, a.name),
    poster: resolveSharedMaterialUrl(a.poster, base),
    icon: resolveSharedMaterialUrl(a.icon, base),
    preview: resolveSharedMaterialUrl(a.preview, base),
  }))
}

export async function downloadSharedMaterialZipFile (
  asset: SharedMaterialAsset,
  onProgress?: (loaded: number, total: number | null) => void,
): Promise<File> {
  const url = asset.download_url
  if (!url) {
    throw new Error('该素材没有下载地址')
  }

  const res = await fetch(url)
  if (!res.ok) {
    throw new Error(`下载失败 (${res.status})`)
  }

  const total = res.headers.get('Content-Length')
    ? Number.parseInt(res.headers.get('Content-Length')!, 10)
    : null

  async function checked (blob: Blob) {
    if (blob.size !== asset.bytes || await digest(new Uint8Array(await blob.arrayBuffer())) !== asset.sha256) {
      throw new Error('素材 ZIP 校验失败，请刷新清单后重试')
    }
    const filename = asset.zip || `${sanitizeDownloadName(asset.name)}.zip`
    return new File([blob], filename, { type: 'application/zip' })
  }

  if (!res.body) {
    const blob = await res.blob()
    onProgress?.(blob.size, blob.size)
    return checked(blob)
  }

  const reader = res.body.getReader()
  const chunks: Uint8Array[] = []
  let loaded = 0

  while (true) {
    const { done, value } = await reader.read()
    if (done) {
      break
    }
    chunks.push(value)
    loaded += value.byteLength
    onProgress?.(loaded, total)
  }

  const blob = new Blob(chunks as BlobPart[], { type: 'application/zip' })
  return checked(blob)
}

function sanitizeDownloadName (name: string): string {
  return name.replace(/[^\w\u4E00-\u9FFF.-]+/g, '_').slice(0, 80) || 'material'
}

export function filterSharedMaterials (
  assets: SharedMaterialAsset[],
  query: string,
  badges: string[] = [],
): SharedMaterialAsset[] {
  let result = assets
  if (badges.length > 0) {
    result = result.filter(a => badges.every(b => a.badges.includes(b)))
  }
  const q = (query || '').trim().toLowerCase()
  if (!q) {
    return result
  }
  return result.filter(
    a =>
      a.name.toLowerCase().includes(q)
      || a.desc.toLowerCase().includes(q)
      || a.opinfo.search.includes(q)
      || a.badges.some(b => b.toLowerCase().includes(q)),
  )
}
