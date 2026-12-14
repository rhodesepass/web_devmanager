import { decode, digest, hex } from './next'

function check (valid: unknown, message = '软件包结构无效或内容已损坏'): asserts valid {
  if (!valid) {
    throw new Error(message)
  }
}

class Adb {
  view: DataView
  constructor (readonly data: Uint8Array) {
    this.view = new DataView(data.buffer, data.byteOffset, data.byteLength)
  }

  word (at: number) {
    return this.view.getUint32(at, true)
  }

  object (v: number) {
    const offset = v & 0xf_ff_ff_ff
    check([13, 14].includes(v >>> 28) && offset >= 8 && !(offset % 4))
    const size = this.word(offset)
    check(size >= 1 && size <= 16_385 && offset + size * 4 <= this.data.length)
    return Array.from({ length: size }, (_, i) => this.word(offset + i * 4))
  }

  number (v = 0) {
    const offset = v & 0xf_ff_ff_ff
    const tag = v >>> 28
    check(v === 0 || tag >= 1 && tag <= 3)
    return tag === 3 ? Number(this.view.getBigUint64(offset, true)) : (tag === 2 ? this.word(offset) : offset)
  }

  blob (v: number, limit: number) {
    const offset = v & 0xf_ff_ff_ff
    const tag = v >>> 28
    check(offset >= 8 && tag >= 8 && tag <= 10)
    const length = tag === 8 ? this.view.getUint8(offset) : (tag === 9 ? this.view.getUint16(offset, true) : this.word(offset))
    const start = offset + (1 << (tag - 8))
    check(length <= limit && start + length <= this.data.length)
    return this.data.subarray(start, start + length)
  }

  text (v: number, max = 256) {
    if (!v) {
      return ''
    }
    const text = new TextDecoder('utf-8', { fatal: true }).decode(this.blob(v, max))
    check(!text.includes('\0'))
    return text
  }
}

async function unpack (file: Blob) {
  check(file.size && file.size <= 256 * 1_048_576, '请选择不超过 256 MiB 的软件包')
  const header = new Uint8Array(await file.slice(0, 6).arrayBuffer())
  const magic = decode(header.slice(0, 4))
  if (magic === 'ADB.') {
    return new Uint8Array(await file.arrayBuffer())
  }
  check(magic === 'ADBd' || magic === 'ADBc' && header[4]! <= 1, '请选择 ePass 的 .eppk 软件包')
  if (magic === 'ADBc' && !header[4]) {
    return new Uint8Array(await file.slice(6).arrayBuffer())
  }
  const reader = file.slice(magic === 'ADBd' ? 4 : 6).stream().pipeThrough(new DecompressionStream('deflate-raw')).getReader()
  const parts: Uint8Array<ArrayBuffer>[] = []
  let total = 0
  try {
    for (;;) {
      const { value, done } = await reader.read()
      if (done) {
        break
      }
      total += value.byteLength
      check(total <= 260 * 1_048_576, '软件包展开后过大')
      parts.push(value)
    }
    return new Uint8Array(await new Blob(parts).arrayBuffer())
  } finally {
    await reader.cancel().catch(() => {})
  }
}

function abiList (db: Adb, deps: number[]) {
  const values = deps.map(d => {
    const row = db.object(d)
    const v = db.text(row[2]!)
    check(db.text(row[1]!) === 'epass-abi' && /^[1-9]\d*$/.test(v) && +v <= 65_535)
    return { op: db.number(row[3]), value: +v }
  })
  if (values.length === 1 && values[0]!.op <= 1) {
    return [values[0]!.value]
  }
  const lo = values.find(v => v.op === 5)?.value
  const hi = values.find(v => v.op === 3)?.value
  const exclude = new Set(values.filter(v => v.op === 17).map(v => v.value))
  check(lo && hi && hi > lo && hi - lo < 256 && exclude.size === values.length - 2 && [...exclude].every(v => v > lo && v < hi))
  return Array.from({ length: hi - lo + 1 }, (_, i) => i + lo).filter(v => !exclude.has(v))
}

function part (s: string) {
  return /^[a-z0-9_.+@ -]+$/i.test(s) && !/[ .]$/.test(s) && !/^(con|prn|aux|nul|com[1-9]|lpt[1-9])(\.|$)/i.test(s)
}

export async function inspectPackage (file: File) {
  const data = await unpack(file)
  const stream = new Adb(data)
  check(decode(data.slice(0, 8)) === 'ADB.pckg')
  const size = stream.word(8)
  check(size >= 12 && size <= 2_097_152)
  const db = new Adb(data.slice(12, 8 + size))
  check(db.data[0] === 0)
  const root = db.object(db.word(4))
  const header = db.object(root[1]!)
  const idBytes = db.blob(header[3]!, 20)
  const blank = db.data.slice()
  blank.fill(0, idBytes.byteOffset, idBytes.byteOffset + 20)
  check(idBytes.length === 20 && (await digest(blank)).startsWith(hex(idBytes)), '软件包标识校验失败')
  check(!root[3] && !root[4] && !header.slice(16, 19).some(Boolean))
  const pkg = db.text(header[1]!)
  const version = db.text(header[2]!, 64)
  check(/^\d+(\.\d+)*-r\d+$/.test(version))
  const arch = db.text(header[5]!)
  const abi = abiList(db, db.object(header[15]!).slice(1))
  const platforms = db.object(header[21]!).slice(1).map(v => {
    const tag = db.text(v)
    check(/^epass-platform-[a-z0-9_-]+$/.test(tag))
    return tag.slice('epass-platform-'.length)
  })
  check(platforms.length && new Set(platforms).size === platforms.length)
  const dirs = db.object(root[2]!)
  const paths = new Set<string>()
  const entries = new Map<string, { exe: boolean, bytes: Uint8Array }>()
  let base = '', pos = 8, signatures = 0
  function advance (length: number) {
    pos += length
    while (pos % 8) {
      check(data[pos++] === 0)
    }
    check(pos <= data.length)
  }
  advance(size)
  for (let i = 1; i < dirs.length; i++) {
    const dir = db.object(dirs[i]!)
    const path = db.text(dir[1]!)
    const components = path.split('/')
    check(!paths.has(path.toLowerCase()))
    paths.add(path.toLowerCase())
    if (components.length === 1) {
      check(['', 'app', 'components'].includes(path) && !dir[3])
      continue
    }
    if (!base) {
      check(/^(app|components)\/[a-z][a-z0-9_-]{0,33}$/.test(path) && components[1] !== 'platform'
        && pkg === 'epass-' + components[1]!.replaceAll('_', '-'))
      base = path
    }
    check((path === base || path.startsWith(base + '/')) && components.slice(2).every(part)
      && paths.has(path.slice(0, path.lastIndexOf('/')).toLowerCase()))
    if (!dir[3]) {
      continue
    }
    const files = db.object(dir[3])
    for (let j = 1; j < files.length; j++) {
      const row = db.object(files[j]!)
      const name = db.text(row[1]!)
      const full = path + '/' + name
      check(!row[6] && part(name) && full.length <= base.length + 193 && !paths.has(full.toLowerCase()) && entries.size < 16_384)
      paths.add(full.toLowerCase())
      const length = db.number(row[3])
      let bytes = new Uint8Array(0)
      if (length) {
        while (entries.size === 0 && stream.word(pos) >>> 30 === 1) {
          const n = stream.word(pos) & 0x3f_ff_ff_ff
          check(n >= 4 && n <= 2052 && ++signatures <= 16)
          advance(n)
        }
        check(stream.word(pos) === 0x80_00_00_00 + length + 12 && stream.word(pos + 4) === i && stream.word(pos + 8) === j)
        bytes = data.subarray(pos + 12, pos + 12 + length)
        advance(length + 12)
      }
      check(await digest(bytes) === hex(db.blob(row[5]!, 32)), name + ' 摘要校验失败')
      entries.set(full.slice(base.length + 1), { exe: !!(db.number(db.object(row[2]!)[1]) & 0x49), bytes })
    }
  }
  check(pos === data.length && entries.size)
  const id = base.split('/')[1]!
  const result = { file, id, package: pkg, version, arch, abi, platforms, name: id, description: db.text(header[4]!, 262_144), sd: false, uuid: '', icon: undefined as Blob | undefined }
  if (base.startsWith('app/')) {
    const cfgBytes = entries.get('appconfig.json')?.bytes
    check(cfgBytes?.length && cfgBytes.length <= 1_048_576, '应用配置缺失')
    const cfg = JSON.parse(decode(cfgBytes))
    const exe = typeof cfg.executable === 'string' ? cfg.executable : cfg.executable?.file
    check(cfg.version === 2 && String(cfg.app_ver) === version.split('-r')[0] && ['fg', 'fg_ext', 'bg'].includes(cfg.type)
      && /^[\da-f]{8}(-[\da-f]{4}){3}-[\da-f]{12}$/i.test(cfg.uuid) && part(exe) && !exe.includes('/')
      && entries.get(exe)?.exe && entries.get(exe)?.bytes.length && (!cfg.icon || entries.has(cfg.icon)), '应用配置或入口无效')
    for (const [key, expected] of Object.entries({ arch, abi, platforms })) {
      const v = cfg.compatibility?.[key]
      if (v !== undefined) {
        check(Array.isArray(expected) ? Array.isArray(v) && v.length === expected.length && expected.every(item => v.includes(item)) : v === expected)
      }
    }
    const icon = entries.get(cfg.icon)?.bytes
    if (icon && icon.length <= 2 * 1_048_576) {
      result.icon = new Blob([new Uint8Array(icon)], { type: 'image/png' })
    }
    Object.assign(result, { name: String(cfg.name || id), description: String(cfg.description || ''), sd: cfg.type !== 'bg', uuid: cfg.uuid })
  }
  return result
}
