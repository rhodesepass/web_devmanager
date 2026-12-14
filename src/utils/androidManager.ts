import { siteLinks } from '@/config/site'

export interface AndroidManagerVersion {
  bytes: number
  sha256: string
  versionCode: number
  versionName: string
  apkUrl: string
  changelog: string
}

interface RawAndroidManagerVersion {
  available?: unknown
  applicationId?: unknown
  bytes?: unknown
  sha256?: unknown
  versionCode?: unknown
  versionName?: unknown
  apkUrl?: unknown
  changelog?: unknown
}

export async function fetchAndroidManagerVersion (): Promise<AndroidManagerVersion | null> {
  const res = await fetch(siteLinks.androidManagerVersion, { cache: 'no-cache' })
  if (!res.ok) {
    throw new Error(`获取 App 版本信息失败 (${res.status})`)
  }
  const raw = await res.json() as RawAndroidManagerVersion
  if (raw.applicationId === 'cc.iccmc.epassnext.manager' && raw.available === false) {
    return null
  }
  return parseManagerVersion(raw)
}

export function parseManagerVersion (raw: RawAndroidManagerVersion): AndroidManagerVersion {
  if (raw.applicationId !== 'cc.iccmc.epassnext.manager'
    || typeof raw.versionCode !== 'number' || !Number.isSafeInteger(raw.versionCode) || raw.versionCode < 1
    || typeof raw.versionName !== 'string' || !/^\d+\.\d+\.\d+$/.test(raw.versionName)
    || raw.apkUrl !== `https://epmanifest.iccmc.cc/android/ePass-Next-${raw.versionName}.apk`
    || typeof raw.sha256 !== 'string' || !/^[a-f\d]{64}$/.test(raw.sha256)
    || typeof raw.bytes !== 'number' || !Number.isSafeInteger(raw.bytes) || raw.bytes < 1) {
    throw new TypeError('Next 管理器更新清单无效')
  }
  return {
    versionCode: raw.versionCode,
    versionName: raw.versionName,
    bytes: raw.bytes,
    sha256: raw.sha256,
    apkUrl: raw.apkUrl,
    changelog: typeof raw.changelog === 'string' ? raw.changelog : '',
  }
}
