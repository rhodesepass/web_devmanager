import type { DeviceClient } from './types'
import { describe, expect, it, vi } from 'vitest'
import { MsgType } from '@/protocol'
import { poll, utf8 } from './next'
import { submit } from './packages'

const snapshot = { sdMount: 2 ** 32 + 1, sdBoot: '00000000-0000-0000-0000-000000000001\n' }
const file = new File(['package'], 'app.eppk')
const queue = '/overlay/persist/packages/jobs/'
const sdQueue = '/sd/.epass/packages/.jobs/'

function device (options: {
  stage?: string
  record?: Record<string, unknown>
  lost?: string
  prepareError?: number
  receipt?: Record<string, unknown>
} = {}) {
  const log: Record<string, unknown>[] = []
  const fileGet = vi.fn(async () => utf8.encode(JSON.stringify({ ...log[0], ...options.record })))
  const filePut = vi.fn(async () => {})
  const devinfo = vi.fn(async () => ({ sd_mounted: '1', sd_free_bytes: '16777216', nand_free_bytes: '0' }))
  const exchange = vi.fn(async (op: MsgType, text: string) => {
    expect(op).toBe(34)
    const request = JSON.parse(text)
    log.push(request)
    const { action, storage, job } = request
    if (action === options.lost) {
      throw new Error('lost reply')
    }
    if (action === 'prepare') {
      const path = options.stage ?? (storage === 'sd' ? sdQueue : queue)
      return JSON.stringify({ stage: path + job + '/image.eppk', error: options.prepareError })
    }
    if (action === 'poll') {
      return JSON.stringify({ job, pending: false, request: log[0], ...options.receipt })
    }
    return '{}'
  })
  const client = { fileGet, filePut, devinfo, exchange } as unknown as DeviceClient
  const remember = vi.fn()
  const install = () => submit(client, snapshot, 'app', 'sd', 'install', file, {}, vi.fn(), remember)
  return { client, log, fileGet, filePut, devinfo, remember, install, actions: () => log.map(r => r.action) }
}

describe('USB 软件包作业', () => {
  it('SD 安装只检查卡上余量，核对作业记录后在卡上暂存', async () => {
    const d = device()
    await d.install()
    expect(d.actions()).toEqual(['prepare', 'install', 'poll'])
    const job = d.log[0]!.job
    expect(job).toMatch(/^[\da-f]{32}$/)
    expect(d.log[0]).toEqual({ action: 'prepare', storage: 'sd', scope: 'app', bytes: 7, job, mount: snapshot.sdMount, boot: snapshot.sdBoot })
    expect(d.fileGet).toHaveBeenCalledWith(queue.slice(1) + job + '/request.json')
    expect(d.filePut).toHaveBeenCalledWith(file, sdQueue.slice(1) + job + '/image.eppk', expect.any(Function), { preparedStorage: 'sd' })
    expect(d.remember).toHaveBeenCalledWith(job)
  })

  it('系统包使用系统盘，不依赖 SD 卡身份', async () => {
    const d = device()
    d.devinfo.mockResolvedValue({ sd_mounted: '0', nand_free_bytes: '16777216', sd_free_bytes: '0' })
    await submit(d.client, { sdMount: 0 }, 'system', 'nand', 'plan', file, {}, vi.fn(), d.remember)
    expect(d.actions()).toEqual(['prepare', 'plan', 'poll'])
    expect(d.log[0]).not.toHaveProperty('mount')
    expect(d.fileGet).not.toHaveBeenCalled()
    expect(d.filePut).toHaveBeenCalledWith(file, queue.slice(1) + d.log[0]!.job + '/image.eppk', expect.any(Function), { preparedStorage: 'nand' })
  })

  it.each([{ mount: 1 }, { boot: snapshot.sdBoot.trim() }, { job: 'other' }, { scope: 'system' }, { storage: 'nand' }])('旧设备忽略传入标识时停止并释放暂存 %o', async record => {
    const d = device({ record })
    await expect(d.install()).rejects.toThrow('SD 卡已改变')
    expect(d.actions()).toEqual(['prepare', 'discard'])
    expect(d.filePut).not.toHaveBeenCalled()
    expect(d.remember).not.toHaveBeenCalled()
  })

  it.each([queue, sdQueue + '../', sdQueue + 'other/'])('拒绝错误的 SD 暂存路径 %s', async stage => {
    const d = device({ stage })
    await expect(d.install()).rejects.toThrow('安装暂存位置')
    expect(d.filePut).not.toHaveBeenCalled()
    expect(d.actions()).toEqual(['prepare', 'discard'])
  })

  it('移除时不用上传，也须核对卡和本次开机标识', async () => {
    const d = device({ record: { mount: 3 } })
    const remove = (sdMount: number) => submit(d.client, { ...snapshot, sdMount }, 'app', 'sd', 'remove', undefined, { id: 'app' }, vi.fn(), d.remember)
    await expect(remove(2 ** 53)).rejects.toThrow('SD 卡已改变')
    expect(d.actions()).toEqual([])
    await expect(remove(snapshot.sdMount)).rejects.toThrow('SD 卡已改变')
    expect(d.log[0]).not.toHaveProperty('bytes')
    expect(d.actions()).toEqual(['prepare', 'discard'])
    expect(d.devinfo).not.toHaveBeenCalled()
    expect(d.filePut).not.toHaveBeenCalled()
  })

  it('上传失败且清理失败时保留原始异常，已提交时只保留作业号供查询', async () => {
    const before = device({ lost: 'discard' })
    before.filePut.mockRejectedValue(new Error('upload interrupted'))
    await expect(before.install()).rejects.toThrow('upload interrupted')
    expect(before.actions()).toEqual(['prepare', 'discard'])
    expect(before.remember).not.toHaveBeenCalled()
    const after = device({ lost: 'install' })
    await expect(after.install()).rejects.toThrow('lost reply')
    expect(after.actions()).toEqual(['prepare', 'install'])
    expect(after.remember).toHaveBeenCalledWith(after.log[0]!.job)
  })

  it('区分换卡、空间不足和启用失败，拒绝其他作业的回执', async () => {
    await expect(device({ prepareError: 116 }).install()).rejects.toThrow('SD 卡已改变')
    await expect(device({ receipt: { error: 28 } }).install()).rejects.toThrow('SD 卡空间不足')
    const d = device({ receipt: { activated: false, error: 28, message: '服务回退失败' } })
    await expect(d.install()).rejects.toThrow('服务回退失败')
    expect(d.actions()).toEqual(['prepare', 'install', 'poll'])
    const other = device({ receipt: { job: 'a'.repeat(32) } })
    await expect(poll(other.client, MsgType.PACKAGE_MANAGE, 'b'.repeat(32))).rejects.toThrow('作业状态')
  })
})
