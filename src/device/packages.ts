import type { DeviceClient } from './types'
import { MsgType } from '@/protocol'
import { assertStorageCapacity } from '@/utils/deviceStorage'
import { digest, manage, newId, poll, readJson, run } from './next'

export const defaultSource = 'https://epmanifest.iccmc.cc/eprv/manifest.json'
export type Scope = 'system' | 'app'
export interface Item {
  name: string, id: string, package: string, version: string, scope: Scope, description: string
  source: string, selected: boolean, state: string, running: boolean, uuid?: string, iconVersion?: string
}
export interface Catalog {
  schema: number
  firmware: Record<string, string | number | boolean>
  abi: number
  items: Item[]
  sdMount: number
  sdBoot?: string
}
interface Artifact { path: string, bytes: number, sha256: string }
export interface Version {
  version: string, name?: string, description?: string, artifact: Artifact
  compatibility: { platforms: string[], arch: string[], abi?: number[] }
}
export interface Feed {
  packages: { package: string, scope: Scope, releases: Version[] }[], firmware: Version[]
}
export async function repository (source: string): Promise<Feed> {
  const url = new URL(source)
  if (url.protocol !== 'https:') {
    throw new Error('请输入 HTTPS 清单地址')
  }
  const response = await fetch(url, { credentials: 'omit', cache: 'no-store', signal: AbortSignal.timeout(15_000) })
  if (!response.ok) {
    throw new Error('清单下载失败 ' + response.status)
  }
  const feed = await response.json()
  if (feed.schema !== 3 || !Array.isArray(feed.packages) || !Array.isArray(feed.firmware)
    || feed.packages.some((p: Feed['packages'][number]) => !p.package || !p.releases?.length)) {
    throw new Error('需要 v3 软件源')
  }
  for (const row of [...feed.packages.flatMap((p: Feed['packages'][number]) => p.releases), ...feed.firmware]) {
    const a = row.artifact
    if (!row.version || !Array.isArray(row.compatibility?.arch) || !Array.isArray(row.compatibility.platforms)
      || !a || !/^[\da-f]{64}$/.test(a.sha256) || !Number.isSafeInteger(a.bytes) || a.bytes <= 0 || a.bytes > 256 * 1_048_576
      || !/^(packages|firmware)\/[a-zA-Z0-9_.-]+\.(eppk|zip)$/.test(a.path)) {
      throw new Error('软件源条目无效')
    }
  }
  return feed
}
export async function fetchFile (source: string, a: Artifact) {
  const response = await fetch(new URL(a.path, source), { credentials: 'omit', signal: AbortSignal.timeout(120_000) })
  if (!response.ok) {
    throw new Error('下载失败 ' + response.status)
  }
  const data = new Uint8Array(await response.arrayBuffer())
  if (data.length !== a.bytes || await digest(data) !== a.sha256) {
    throw new Error('下载内容与软件源摘要不匹配')
  }
  return new File([data], a.path.split('/').pop()!)
}

export async function catalog (c: DeviceClient) {
  await run(c, '/rom/usr/bin/epass-packages refresh')
  const data = await readJson<Catalog>(c, 'run/epass-packages/catalog.json')
  if (data.schema !== 3 || !Array.isArray(data.items)) {
    throw new Error('无效的 v3 软件清单')
  }
  return data
}

function sdIdentity ({ sdMount, sdBoot }: Pick<Catalog, 'sdMount' | 'sdBoot'>) {
  // 与设备目录中带换行的 boot_id 原文比较，重启后挂载号可能重复。
  if (!Number.isSafeInteger(sdMount) || sdMount <= 0 || typeof sdBoot !== 'string' || !/^[\da-f]{8}(-[\da-f]{4}){3}-[\da-f]{12}\n$/.test(sdBoot)) {
    throw new Error('设备已重启或 SD 卡已改变，请刷新后重新选择。')
  }
  return { mount: sdMount, boot: sdBoot }
}

export async function submit (c: DeviceClient, snapshot: Pick<Catalog, 'sdMount' | 'sdBoot'>, scope: Scope, storage: 'nand' | 'sd',
  action: 'plan' | 'install' | 'repair' | 'remove', file: File | undefined, extra: Record<string, string | boolean>,
  update: (message: string, n?: number, total?: number) => void, remember: (job: string) => void) {
  const op = MsgType.PACKAGE_MANAGE
  const card = storage === 'sd' ? sdIdentity(snapshot) : undefined
  const opts = { job: newId(), storage, scope, ...card }
  if (file) {
    await assertStorageCapacity(c, storage, file.size)
  }
  const prepared = await manage(c, op, { ...opts, action: 'prepare', bytes: file?.size })
  try {
    const dir = '/overlay/persist/packages/jobs/' + opts.job
    if (card) {
      // 旧版 prepare 可能忽略传入的挂载标识，核对工作进程实际读取的记录。
      const record = await readJson<Record<string, unknown>>(c, dir + '/request.json')
      if (record.job !== opts.job || record.action !== 'prepare' || record.scope !== scope
        || record.storage !== storage || record.mount !== card.mount || record.boot !== card.boot) {
        throw new Error('设备已重启或 SD 卡已改变，请刷新后重新选择。')
      }
    }
    if (file) {
      const path = (card ? '/sd/.epass/packages/.jobs/' + opts.job : dir) + '/image.eppk'
      if (prepared.stage !== path) {
        throw new Error('设备返回的安装暂存位置不正确，请更新设备固件后重试。')
      }
      await c.filePut(file, path.slice(1), (n, total) => update('正在传输 ' + file.name, n, total), { preparedStorage: storage })
    }
    update('等待设备校验与作业回执', 0, 0)
    remember(opts.job)
  } catch (error) {
    // 发出安装请求后，回执丢失也可能已有工作进程在使用暂存包。
    await manage(c, op, { ...opts, action: 'discard' }).catch(() => {})
    throw error
  }
  await manage(c, op, { ...extra, ...opts, action })
  return poll(c, op, opts.job)
}
