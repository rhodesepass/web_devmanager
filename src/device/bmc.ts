import type { BootFlash } from './esp'
import type { Progress, Release } from './firmware'
import type { DeviceClient } from './types'
import { md5 } from '@noble/hashes/legacy'
import { gunzipSync } from 'fflate'
import { crc32 } from '@/protocol'
import { decode, digest, hex, run, utf8 } from './next'

const SLOT_SIZE = 0x18_00_00
const SLOTS = [0x2_00_00, 0x1a_00_00] as const
const BANKS = [0x32_00_00, 0x36_00_00] as const
const MAGIC = 0x31_4c_38_43
const MAX_LOGO = 65_536
const RAW_SIZE = 1024 + 480 * 480
const view = (b: Uint8Array) => new DataView(b.buffer, b.byteOffset, b.length)
const word = (b: Uint8Array, i: number) => view(b).getUint32(i, true)
const equal = (a: Uint8Array, b: Uint8Array) => a.length === b.length && a.every((v, i) => v === b[i])

export interface BootInfo {
  length: number
  checksum: number
  capacity: number
  build: string
  firmware: Uint8Array
}

export interface BmcImage extends BootInfo {
  bytes: Uint8Array
  version: string
  sha: string
}

export interface Receipt {
  slot: number
  build: string
  logo?: { size: number, egonLength: number, checksum: number, baseLength: number, baseChecksum: number }
}

export class LogoFallbackError extends Error {
  constructor () {
    super('开机图已写入并通过 Flash 回读，但本次启动使用了内置图。可以只重启系统并复核，无需重复写入。')
  }
}

export function sumWords (data: Uint8Array) {
  let sum = 0
  for (const [i, value] of data.entries()) {
    sum = (sum + (value << ((i % 4) * 8))) >>> 0
  }
  return sum
}

function dromSize (app: Uint8Array) {
  if (app.length < 32 || app[0] !== 0xe9 || app[1]! < 1 || app[1]! > 16
    || view(app).getUint16(12, true) !== 5) {
    throw new Error('请选择 ESP32-C3 的 ePass BMC 应用镜像')
  }
  const address = word(app, 24)
  const size = word(app, 28)
  if (address < 0x3c_00_00_00 || address + size > 0x3c_80_00_00 || size < 256 || size > SLOT_SIZE - 32) {
    throw new Error('BMC 的 DROM 段无效')
  }
  return size
}

function bootInfo (app: Uint8Array) {
  const size = dromSize(app)
  const drom = app.subarray(32, 32 + size)
  if (drom.length !== size || word(drom, 0) !== 0xab_cd_54_32
    || decode(drom.subarray(48, 80)).split('\0')[0] !== 'epass_bmc') {
    throw new Error('BMC 应用描述不匹配')
  }
  const firmware = drom.slice(144, 176)
  const magic = utf8.encode('eGON.BT0')
  for (let pos = 0; pos + 96 <= size; pos++) {
    if (drom[pos + 4] !== magic[0] || !equal(drom.subarray(pos + 4, pos + 12), magic)
      || word(drom, pos + 48) !== 0x4c_38_43_53) {
      continue
    }
    const length = word(drom, pos + 16)
    const limit = word(drom, pos + 56)
    const checksum = word(drom, pos + 12)
    const spl = drom.subarray(pos, pos + length)
    if (length < 2048 || length > limit || limit > 0x1_e0_00 || length % 1024 || limit % 1024
      || length !== spl.length || word(spl, 52) !== length || word(spl, 60)
      || ((sumWords(spl) - checksum + 0x5f_0a_6c_39) >>> 0) !== checksum) {
      throw new Error('srgnboot 布局或校验和无效')
    }
    return { length, checksum, capacity: Math.min(limit - length, MAX_LOGO), firmware,
      build: hex(firmware.slice(0, 8)), version: decode(drom.subarray(16, 48)).split('\0')[0]!, spl }
  }
  throw new Error('BMC 中没有找到支持 C8 开机图的 srgnboot')
}

export async function checkEspImage (bytes: Uint8Array) {
  if (bytes.length < 32 || bytes[0] !== 0xe9 || !bytes[1] || bytes[1] > 16 || view(bytes).getUint16(12, true) !== 5) {
    throw new Error('ESP32-C3 镜像头无效')
  }
  let pos = 24
  let checksum = 0xef
  for (let i = 0; i < bytes[1]!; i++) {
    if (pos + 8 > bytes.length) {
      throw new Error('BMC 段头不完整')
    }
    const count = word(bytes, pos + 4)
    pos += 8
    if (count % 4 || pos + count > bytes.length) {
      throw new Error('BMC 数据段长度错误')
    }
    for (const v of bytes.subarray(pos, pos + count)) {
      checksum ^= v
    }
    pos += count
  }
  const end = (Math.floor(pos / 16) + 1) * 16
  if (bytes[end - 1] !== checksum || bytes[23] !== 1 || bytes.length !== end + 32
    || await digest(bytes.subarray(0, end)) !== hex(bytes.slice(end))) {
    throw new Error('BMC 镜像校验失败')
  }
}

export async function checkBmc (bytes: Uint8Array, release?: Release): Promise<BmcImage> {
  if (bytes.length > SLOT_SIZE || bytes.length < 256) {
    throw new Error('BMC 应用大小超出槽位限制')
  }
  const { spl, ...info } = bootInfo(bytes)
  await checkEspImage(bytes)
  const sha = await digest(bytes)
  if (release) {
    const m = release.meta.esp_firmware
    if (m?.chip !== 'esp32c3' || m.ota_file !== 'epass_bmc.bin' || m.ota_target !== 'bmc'
      || m.artifacts?.['epass_bmc.bin']?.sha256 !== sha || m.srgnboot_sha256 !== await digest(spl)
      || !equal(spl, release.archive['srgnboot.bin']!)) {
      throw new Error('BMC 镜像与系统包中的首级或发布清单不匹配')
    }
  }
  return { ...info, sha, bytes }
}

function checkLogoArea (start: number, end: number, kind: number, type: number, name: string, flags: number) {
  // 早期布局允许 BMC 在这段未分配的空隙上动态注册 boot_logo。
  if ((start >= 0x3a_00_00 || end <= BANKS[0]) && name !== 'boot_logo' && name !== 'd1s_spl') {
    return
  }
  const known = (type === 0x41 && name === 'boot_logo') || (type === 0x40 && name === 'd1s_spl')
  if (!known || start !== BANKS[0] || end !== 0x3a_00_00 || kind !== 1 || flags) {
    throw new Error('开机图区域与已有分区冲突')
  }
}

export function checkTable (table: Uint8Array) {
  if (table.length !== 4096) {
    throw new Error('ESP 分区表不完整')
  }
  const partitions: [number, number][] = []
  const slots = new Set<number>()
  let ota = false
  for (let i = 0; i < table.length; i += 32) {
    const magic = view(table).getUint16(i, true)
    if (magic === 0xeb_eb) {
      if (!equal(md5(table.subarray(0, i)), table.subarray(i + 16, i + 32))
        || !table.subarray(i + 32).every(v => v === 255)) {
        throw new Error('ESP 分区表 MD5 不一致')
      }
      if (slots.size !== 2 || !ota) {
        throw new Error('ESP 分区表缺少应用槽或 OTA 元数据')
      }
      return
    }
    const kind = table[i + 2]!
    const type = table[i + 3]!
    const start = word(table, i + 4)
    const length = word(table, i + 8)
    const end = start + length
    const name = decode(table.subarray(i + 12, i + 28)).split('\0')[0]
    if (magic !== 0x50_aa || !length || start < 0x90_00 || start % 4096 || length % 4096
      || end > 0x40_00_00 || partitions.some(([a, b]) => start < b && end > a)) {
      throw new Error('ESP 分区边界或布局无效')
    }
    partitions.push([start, end])
    if (kind === 0) {
      if (SLOTS[type - 0x10] !== start || length !== SLOT_SIZE || word(table, i + 28)) {
        throw new Error('设备的应用槽与 srgncity 不兼容')
      }
      slots.add(start)
    }
    if (kind === 1 && type === 0) {
      if (ota || start !== 0xf0_00 || length !== 8192 || word(table, i + 28)) {
        throw new Error('OTA 元数据分区错误')
      }
      ota = true
    }
    checkLogoArea(start, end, kind, type, name!, word(table, i + 28))
  }
  throw new Error('ESP 分区表缺少校验记录')
}

export function activeSlot (metadata: Uint8Array): 0 | 1 {
  if (metadata.length !== 8192) {
    throw new Error('OTA 数据不完整')
  }
  if (metadata.every(b => b === 255)) {
    return 0
  }
  let best = 0
  for (const pos of [0, 4096]) {
    const seq = word(metadata, pos)
    if (seq && seq !== 0xff_ff_ff_ff && [0, 1, 2, 0xff_ff_ff_ff].includes(word(metadata, pos + 24))
      && crc32(metadata.slice(pos, pos + 4), 0xff_ff_ff_ff) === word(metadata, pos + 28)) {
      best = Math.max(seq, best)
    }
  }
  if (!best) {
    throw new Error('设备没有有效的 OTA 槽位选择，已停止写入')
  }
  return best % 2 ? 0 : 1
}

export function validateLogo (data: Uint8Array, capacity: number) {
  if (data.length === 0) {
    return
  }
  if (data.length < 18 || data.length > Math.min(capacity, MAX_LOGO) || word(data, data.length - 4) !== RAW_SIZE) {
    throw new Error('开机图尺寸无效或超过设备容量，请重新生成')
  }
  const raw = gunzipSync(data, { out: new Uint8Array(RAW_SIZE + 1) })
  if (raw.length !== RAW_SIZE || crc32(raw) !== word(data, data.length - 8)) {
    throw new Error('开机图 gzip 校验失败')
  }
  for (let i = 3; i < 1024; i += 4) {
    if (raw[i] !== 255) {
      throw new Error('开机图调色板含透明色')
    }
  }
}

function newestBank (headers: Uint8Array[]) {
  let active = -1
  let generation = 0
  for (const [index, header] of headers.entries()) {
    if (header.length !== 72) {
      throw new Error('Logo 区记录不完整')
    }
    if (word(header, 0) !== MAGIC || word(header, 8) > MAX_LOGO
      || crc32(header.subarray(0, 68)) !== word(header, 68)) {
      continue
    }
    const seq = word(header, 4)
    const delta = (seq - generation) >>> 0
    if (active < 0 || (delta > 0 && delta < 0x80_00_00_00)) {
      active = index
      generation = seq
    }
  }
  return { active, generation }
}

export function logoRecord (seq: number, data: Uint8Array, base: BootInfo) {
  validateLogo(data, base.capacity)
  const length = Math.ceil((base.length + data.length) / 1024) * 1024
  const total = sumWords(data)
  const checksum = (base.checksum + length - base.length + data.length + total) >>> 0
  const record = new Uint8Array(72)
  const out = view(record)
  const fields = [MAGIC, seq, data.length, crc32(data), total, base.length, base.checksum, length, checksum]
  for (const [i, n] of fields.entries()) {
    out.setUint32(4 * i, n, true)
  }
  record.set(base.firmware, 36)
  out.setUint32(68, crc32(record.subarray(0, 68)), true)
  return { record, receipt: { size: data.length, egonLength: length, checksum, baseLength: base.length, baseChecksum: base.checksum } }
}

export async function readBack (port: BootFlash, at: number, expected: Uint8Array, progress?: Progress) {
  const actual = await port.read(at, expected.length, progress)
  if (await digest(actual) !== await digest(expected)) {
    throw new Error('Flash 回读 SHA-256 不一致，已停止')
  }
}

export async function writeLogo (port: BootFlash, data: Uint8Array, base: BootInfo, progress: Progress) {
  const headers = []
  for (const addr of BANKS) {
    headers.push(await port.read(addr, 72))
  }
  const { active, generation } = newestBank(headers)
  const target = BANKS[active === 0 ? 1 : 0]
  const { record, receipt } = logoRecord(generation + 1, data, base)
  const pending = record.slice()
  pending.fill(255, 0, 4)
  progress('暂存 Logo 记录')
  await port.write(target, pending)
  await readBack(port, target, pending)
  if (data.length > 0) {
    await port.write(target + 4096, data, (_, n, size) => progress('写入开机图', n, size))
    await readBack(port, target + 4096, data, (_, n, size) => progress('回读开机图', n, size))
  }
  progress('提交并回读 Logo 记录')
  await port.commitLogo(target)
  await readBack(port, target, record)
  return receipt
}

export interface Runtime {
  slot: number
  build: string
  size: number
  capacity: number
  checksum: number
  length: number
  base: number
}

export async function runtime (c: DeviceClient): Promise<Runtime> {
  const output = await run(c, 'for a in 0x2000c 0x20010 0x20034 0x20038 0x2003c; do devmem "$a" 32 || exit 1; done; cat /sys/class/power_supply/epass-bmc/boot_ready; grep -E "^(bmc_slot|bmc_build)=" /proc/device-tree/chosen/srgn,bootinfo')
  const [checksum, length, base, limit, size, ready] = output.split('\n').map(Number)
  const slot = output.match(/^bmc_slot=ota_([01])$/m)
  const build = output.match(/^bmc_build=([0-9a-f]{16})$/m)
  if (!slot || !build || ready !== 1 || !checksum || !base || !length || !limit
    || base < 2048 || limit > 0x1_e0_00 || limit < base || limit % 1024 || base % 1024
    || !Number.isInteger(size) || size! > MAX_LOGO || length > limit
    || length !== Math.ceil((base + size!) / 1024) * 1024) {
    throw new Error('设备未就绪或启动头无效，请重试')
  }
  return { checksum, length, base, size: size!, capacity: Math.min(limit - base, MAX_LOGO), slot: Number(slot[1]), build: build[1]! }
}

export async function program (port: BootFlash, before: Runtime, bmc: BmcImage | undefined, logo: Uint8Array | undefined, report: Progress, writing: () => void) {
  report('核对分区表和活动槽')
  const table = await port.read(0x80_00, 4096)
  checkTable(table)
  const ota = await port.read(0xf0_00, 8192)
  const slot = activeSlot(ota)
  if (slot !== before.slot) {
    throw new Error('Flash 活动槽与运行时不一致')
  }
  const at = SLOTS[slot]
  let base: BootInfo
  if (bmc) {
    if (await digest(bmc.bytes) !== bmc.sha) {
      throw new Error('BMC 镜像已变化')
    }
    if (logo) {
      validateLogo(logo, bmc.capacity)
    }
    base = bmc
    writing()
    await port.write(at, bmc.bytes, (_, n, total) => report('写入 BMC 应用槽 ota_' + slot, n, total))
    await readBack(port, at, bmc.bytes, (_, n, total) => report('回读 BMC 并核对 SHA-256', n, total))
  } else {
    if (!logo) {
      throw new Error('没有选择外设写入目标')
    }
    const head = await port.read(at, 32)
    const drom = await port.read(at, 32 + dromSize(head), (_, n, total) => report('核对当前 BMC 内置首级', n, total))
    base = bootInfo(drom)
    if (base.build !== before.build || base.length !== before.base || base.capacity !== before.capacity) {
      throw new Error('启动首级或设备容量在操作中发生变化')
    }
  }
  const receipt: Receipt = { slot, build: base.build }
  if (logo) {
    validateLogo(logo, base.capacity)
    writing()
    receipt.logo = await writeLogo(port, logo, base, report)
  }
  report('确认分区表和 OTA 数据未变')
  await readBack(port, 0x80_00, table)
  await readBack(port, 0xf0_00, ota)
  return receipt
}

export async function verifyPeripheral (c: DeviceClient, receipt: Receipt) {
  const live = await runtime(c)
  if (live.slot !== receipt.slot || live.build !== receipt.build) {
    throw new Error('回读完成，但重启后的 BMC 构建标识或槽位不一致')
  }
  if (receipt.logo) {
    const dump = await run(c, 'od -An -v -tu1 /proc/device-tree/chosen/srgn,bootinfo')
    const bytes = dump.split(/\s+/).map(Number)
    if (bytes.length < 2 || bytes.length > 768 || bytes.at(-1) !== 0
      || bytes.slice(0, -1).some(v => !Number.isInteger(v) || v <= 0 || v > 255)) {
      throw new Error('启动信息回读无效，请重新连接并回读')
    }
    const { size, egonLength, checksum, baseLength, baseChecksum } = receipt.logo
    const bootSum = sumWords(Uint8Array.from(bytes))
    if (size && live.size === 0 && live.base === baseLength && live.length === baseLength
      && live.checksum === (baseChecksum + bootSum) >>> 0) {
      throw new LogoFallbackError()
    }
    if (live.base !== baseLength || live.size !== size || live.length !== egonLength
      || live.checksum !== (checksum + bootSum) >>> 0) {
      throw new Error('开机图已写入，但启动头回读不一致')
    }
  }
  return live
}
