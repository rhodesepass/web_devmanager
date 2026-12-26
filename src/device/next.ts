import type { DeviceClient } from './types'
import { MsgType } from '@/protocol'

export const utf8 = new TextEncoder()
export const decode = (bytes: Uint8Array) => new TextDecoder().decode(bytes)
export const hex = (bytes: Uint8Array) => Array.from(bytes, n => n.toString(16).padStart(2, '0')).join('')
export const newId = (size = 16) => hex(crypto.getRandomValues(new Uint8Array(size)))
export const wait = (ms: number) => new Promise(resolve => setTimeout(resolve, ms))
export const from64 = (s: string) => Uint8Array.from(atob(s), c => c.charCodeAt(0))
export const to64 = (data: Uint8Array) => btoa(String.fromCharCode(...data))
export const sysfs = '/sys/class/power_supply/epass-bmc'
export const quote = (s: string) => '\'' + s.replaceAll('\'', String.raw`'\''`) + '\''

export async function digest (data: Uint8Array) {
  return hex(new Uint8Array(await crypto.subtle.digest('SHA-256', new Uint8Array(data))))
}

export function relative (path: string) {
  const name = path.replace(/^\//, '')
  if (name.split('/').some(part => !part || part === '.' || part === '..') || /[\0\r\n\\]/.test(name)) {
    throw new Error('设备返回了无效路径')
  }
  return name
}

export async function run (c: DeviceClient, cmd: string) {
  const result = await c.commandExec(cmd)
  if (result.timedOut) {
    throw new Error('设备执行超时')
  }
  if (result.exitCode) {
    throw new Error(decode(result.stderr).trim() || `设备返回错误 ${result.exitCode}`)
  }
  return decode(result.stdout).trim()
}

// ble 是 Linux 驱动的本地 SPI 请求入口，浏览器只使用 USB。
export const bmc = (c: DeviceClient, command: string) => run(c, 'epnbmc ble ' + quote(command))

export async function summary (c: DeviceClient) {
  const rows = (await run(c, `cd ${sysfs} && cat capacity status voltage_now && epnbmc ble ble-name`)).split('\n')
  return { battery: Number(rows[0]), charge: rows[1], voltage: Number(rows[2]) / 1e6,
    ...JSON.parse(rows[3]!) as { name: string, default_name: string, id: string } }
}

export async function readJson<T> (c: DeviceClient, path: string): Promise<T> {
  return JSON.parse(decode(await c.fileGet(relative(path))))
}

export interface Job {
  job?: string
  request?: { storage?: string }
  recoveryRequired?: boolean
  activated?: boolean
  reloadPending?: boolean
  error?: number
  message?: string
  pending?: boolean
  stage?: string
  manifest?: string
  currentVersion?: string
  version?: string
  package?: string
  downgrade?: boolean
  result?: { manifest?: string }
}

export async function manage (c: DeviceClient, op: MsgType, body: Record<string, unknown>): Promise<Job> {
  const result: Job = JSON.parse(await c.exchange(op, JSON.stringify(body)))
  if (op === MsgType.PACKAGE_MANAGE) {
    if (body.action === 'poll' && result.job !== body.job) {
      throw new Error('作业状态不完整')
    }
    if (result.recoveryRequired || result.activated === false) {
      throw new Error(result.message || '作业失败')
    }
    if ((result.request?.storage ?? body.storage) === 'sd') {
      if (result.error === 116 || result.error === 19) {
        throw new Error('设备已重启或 SD 卡已改变，请刷新后重新选择。')
      }
      if (result.error === 28) {
        throw new Error('SD 卡空间不足，请为安装包和解包文件留出空间。')
      }
    }
  }
  if (result.error && !(result.downgrade && result.error === 114)) {
    throw new Error(result.error === 93 ? '平台、架构或 ABI 与设备不匹配' : `${result.message || '作业失败'} (errno ${result.error})`)
  }
  return result
}

export async function poll (c: DeviceClient, op: MsgType, job: string) {
  if (!/^[a-f0-9]{32}$/.test(job)) {
    throw new Error('作业编号无效')
  }
  for (let i = 0; i < 240; i++) {
    const result = await manage(c, op, { action: 'poll', job })
    if (result.pending === false) {
      return result
    }
    if (result.pending !== true) {
      throw new Error('作业状态不完整')
    }
    await wait(500)
  }
  throw new Error(`尚未收到完成回执，请重新查询作业 ${job}`)
}
