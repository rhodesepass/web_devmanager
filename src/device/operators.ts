import type { DeviceClient } from './types'
import type { MaterialStorage } from '@/types/material'
import { MsgType } from '@/protocol'
import { assertStorageCapacity } from '@/utils/deviceStorage'
import { type Opinfo, parseOpinfo } from '@/utils/opinfo'
import { buildStoredZip, type ExtractedMaterial } from '@/utils/zipMaterial'
import { digest, manage, newId, poll, readJson, relative } from './next'

export interface Operator {
  bytes?: number
  config?: { overlay?: unknown }
  opinfo?: Opinfo
  storage: MaterialStorage
  uuid: string
  name: string
  description: string
  path: string
  dirName: string
  iconVersion: string
}
type Report = (label: string, n?: number, total?: number) => void
const op = MsgType.OPERATOR_MANAGE
export async function operators (c: DeviceClient) {
  const path = await c.exchange(MsgType.OPERATOR_CATALOG, '/')
  const data = await readJson<{ items: Operator[] }>(c, path)
  return data.items.map(item => ({ ...item, opinfo: parseOpinfo(item.config?.overlay, item.name) }))
}
export async function publish (c: DeviceClient, storage: MaterialStorage, items: ExtractedMaterial[], report: Report, done?: (uuid: string) => void) {
  const batch = newId()
  const root = (storage === 'sd' ? 'sd/' : '') + 'assets/.epass-operators-' + batch
  let total = 0
  for (const item of items) {
    for (const f of item.files) {
      if (relative(f.name) !== f.name) {
        throw new Error('素材文件名无效')
      }
      total += Math.ceil(f.data.length / 4096) * 4096
    }
  }
  await assertStorageCapacity(c, storage, total + 8192 * items.length)
  await manage(c, op, { action: 'begin', batch })
  let keeping = false
  const timer = setInterval(async () => {
    if (keeping) {
      return
    }
    keeping = true
    try {
      await manage(c, op, { action: 'keep', batch })
    } catch { /* 提交时由设备复核租约 */ } finally {
      keeping = false
    }
  }, 4000)
  const end = () => {
    clearInterval(timer)
    return manage(c, op, { action: 'end', batch })
  }
  try {
    for (const [i, item] of items.entries()) {
      const prefix = `${i + 1}/${items.length} · ${item.name}`
      const stage = await manage(c, op, { action: 'prepare', storage, uuid: item.uuid, batch })
      if (relative(stage.stage!) !== root + '/data' || relative(stage.manifest!) !== root + '/manifest.json') {
        throw new Error('暂存目录与批次不匹配')
      }
      const files = []
      for (const f of item.files) {
        files.push({ path: f.name, size: f.data.length, sha256: await digest(f.data) })
        await c.filePut(new File([new Uint8Array(f.data)], f.name), root + '/data/' + f.name, (n, t) => report(prefix + ' · ' + f.name, n, t), { batch })
      }
      await c.filePut(new File([JSON.stringify({ files })], 'manifest.json'), root + '/manifest.json')
      report(prefix + ' · 设备校验与发布', 0, 0)
      const job = newId()
      await manage(c, op, { action: 'commit', batch, job })
      await poll(c, op, job)
      done?.(item.uuid)
    }
  } catch (error) {
    await end().catch(() => {})
    throw error
  }
  await end()
}
export async function exportOperator (c: DeviceClient, item: Operator, report: Report) {
  const job = newId()
  await manage(c, op, { action: 'export', storage: item.storage, dirName: item.dirName, job })
  const reply = await poll(c, op, job)
  const path = reply.result?.manifest
  if (!path || !/^\/run\/epass-operators\/pack-[0-9a-f]{64}\.json$/.test(path)) {
    throw new Error('素材清单路径无效')
  }
  const manifest = await readJson<{ files: { path: string, size: number, sha256: string }[] }>(c, path)
  const entries = []
  for (const f of manifest.files) {
    const name = relative(f.path)
    const data = await c.fileGet(relative(item.path) + '/' + name, (n, t) => report(name, n, t))
    if (data.length !== f.size || await digest(data) !== f.sha256) {
      throw new Error(name + ' 校验失败，请重新导出')
    }
    entries.push({ name, data })
  }
  return buildStoredZip(entries)
}
