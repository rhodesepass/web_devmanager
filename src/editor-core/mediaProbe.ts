/**
 * 导入素材前的容器/编码探测。
 *
 * 取帧全程走 HTMLVideoElement（见 useEditorProject.loadVideoMeta），所以「能不能用」
 * 由浏览器解码器说话，而不是由我们的 wasm core 决定。浏览器失败时只给一个 error 事件，
 * 分不清是编码不支持、容器不支持还是文件坏了 —— 这里解析文件头补出这个信息，
 * 并给出一条能就地执行的 ffmpeg 转码命令。
 *
 * 实测（Chrome 149 / Linux）两个维度各自独立卡人：
 *   容器：mp4 / mov / mkv / webm 可 demux；avi / mpeg-ts / 裸流不可
 *   编码：H.264 / VP8 / VP9 / AV1 可解；H.265 与 MPEG-4 Part 2 不可
 */

import { boxType, findBox, findVideoTrak, readU32 } from './isobmff'

/** moov 解析上限：超过这个尺寸放弃探测（正常 moov 远小于此，防御畸形文件） */
const MAX_MOOV_BYTES = 64 * 1024 * 1024
/** Matroska 头部扫描范围：CodecID 落在 Tracks 元素里，紧跟文件头 */
const MATROSKA_SCAN_BYTES = 512 * 1024

export type ContainerKind
  = | 'mp4'
    | 'quicktime'
    | 'matroska'
    | 'webm'
    | 'avi'
    | 'mpegts'
    | 'flv'
    | 'asf'
    | 'ogg'
    | 'elementary'
    | 'unknown'

export type CodecFamily
  = | 'h264'
    | 'hevc'
    | 'vp8'
    | 'vp9'
    | 'av1'
    | 'mpeg4'
    | 'mpeg2'
    | 'h263'
    | 'mjpeg'
    | 'prores'
    | 'vc1'
    | 'dolbyVision'
    | 'unknown'

export interface ContainerInfo {
  kind: ContainerKind
  label: string
  /** 浏览器能否 demux 这个容器 */
  demuxable: boolean
}

export interface VideoCodecInfo {
  family: CodecFamily
  /** MP4 sample entry fourcc 或 Matroska CodecID，诊断文案里原样给出 */
  tag: string
  label: string
  /** 传给 canPlayType 的完整 type；构造不出来时 null */
  mimeCodec: string | null
  width: number
  height: number
  bitDepth: number
}

export interface MediaProbe {
  container: ContainerInfo
  /** 解析不出视频轨时 null（容器不支持、moov 缺失、畸形文件都会这样） */
  video: VideoCodecInfo | null
}

export type SupportVerdict = 'supported' | 'unsupported' | 'unknown'

export interface SupportJudgement {
  verdict: SupportVerdict
  /** 卡在哪一层，供文案区分「换容器就行」和「必须重编码」 */
  blocker: 'container' | 'codec' | 'undetermined' | null
  reason: string
}

export interface ByteReader {
  readonly size: number
  read: (offset: number, length: number) => Promise<Uint8Array>
}

export function blobReader (blob: Blob): ByteReader {
  return {
    size: blob.size,
    async read (offset, length) {
      const end = Math.min(offset + length, blob.size)
      if (end <= offset) {
        return new Uint8Array(0)
      }
      return new Uint8Array(await blob.slice(offset, end).arrayBuffer())
    },
  }
}

export function bytesReader (bytes: Uint8Array): ByteReader {
  return {
    size: bytes.length,
    async read (offset, length) {
      return bytes.subarray(offset, Math.min(offset + length, bytes.length))
    },
  }
}

const containerLabels: Record<ContainerKind, { label: string, demuxable: boolean }> = {
  mp4: { label: 'MP4', demuxable: true },
  quicktime: { label: 'QuickTime MOV', demuxable: true },
  matroska: { label: 'Matroska MKV', demuxable: true },
  webm: { label: 'WebM', demuxable: true },
  avi: { label: 'AVI', demuxable: false },
  mpegts: { label: 'MPEG-TS', demuxable: false },
  flv: { label: 'FLV', demuxable: false },
  asf: { label: 'ASF/WMV', demuxable: false },
  ogg: { label: 'Ogg', demuxable: true },
  elementary: { label: 'H.264/H.265 裸码流', demuxable: false },
  unknown: { label: '未识别的格式', demuxable: false },
}

/**
 * MP4 sample entry fourcc → 编码。
 * probeCodec 为探测用的代表性 codec string：这些编码浏览器要么整族支持要么整族不支持，
 * 用固定 profile 串探测足够；H.264/HEVC 例外，按 avcC/hvcC 精确构造（profile 与位深会
 * 影响结论）。
 */
const mp4CodecTable: Record<string, { family: CodecFamily, label: string, probeCodec?: string }> = {
  'avc1': { family: 'h264', label: 'H.264 / AVC' },
  'avc3': { family: 'h264', label: 'H.264 / AVC' },
  'hvc1': { family: 'hevc', label: 'H.265 / HEVC' },
  'hev1': { family: 'hevc', label: 'H.265 / HEVC' },
  'dvh1': { family: 'dolbyVision', label: 'Dolby Vision (HEVC)' },
  'dvhe': { family: 'dolbyVision', label: 'Dolby Vision (HEVC)' },
  'vp08': { family: 'vp8', label: 'VP8', probeCodec: 'video/mp4; codecs="vp8"' },
  'vp09': { family: 'vp9', label: 'VP9', probeCodec: 'video/mp4; codecs="vp09.00.10.08"' },
  'av01': { family: 'av1', label: 'AV1', probeCodec: 'video/mp4; codecs="av01.0.04M.08"' },
  'mp4v': { family: 'mpeg4', label: 'MPEG-4 Part 2 (Xvid/DivX)' },
  'mp2v': { family: 'mpeg2', label: 'MPEG-2' },
  's263': { family: 'h263', label: 'H.263' },
  'h263': { family: 'h263', label: 'H.263' },
  'jpeg': { family: 'mjpeg', label: 'Motion JPEG' },
  'mjpa': { family: 'mjpeg', label: 'Motion JPEG' },
  'mjpb': { family: 'mjpeg', label: 'Motion JPEG' },
  'apcn': { family: 'prores', label: 'Apple ProRes 422' },
  'apch': { family: 'prores', label: 'Apple ProRes 422 HQ' },
  'apcs': { family: 'prores', label: 'Apple ProRes 422 LT' },
  'apco': { family: 'prores', label: 'Apple ProRes Proxy' },
  'ap4h': { family: 'prores', label: 'Apple ProRes 4444' },
  'vc-1': { family: 'vc1', label: 'VC-1' },
}

/** Matroska CodecID → 编码（EBML 里是 ASCII 字符串，不是 fourcc） */
const matroskaCodecTable: { id: string, family: CodecFamily, label: string, probeCodec?: string }[] = [
  { id: 'V_MPEG4/ISO/AVC', family: 'h264', label: 'H.264 / AVC', probeCodec: 'video/mp4; codecs="avc1.640028"' },
  { id: 'V_MPEGH/ISO/HEVC', family: 'hevc', label: 'H.265 / HEVC', probeCodec: 'video/mp4; codecs="hvc1.1.6.L93.B0"' },
  { id: 'V_VP9', family: 'vp9', label: 'VP9', probeCodec: 'video/webm; codecs="vp9"' },
  { id: 'V_VP8', family: 'vp8', label: 'VP8', probeCodec: 'video/webm; codecs="vp8"' },
  { id: 'V_AV1', family: 'av1', label: 'AV1', probeCodec: 'video/mp4; codecs="av01.0.04M.08"' },
  { id: 'V_MPEG4/ISO/ASP', family: 'mpeg4', label: 'MPEG-4 Part 2 (Xvid/DivX)' },
  { id: 'V_MPEG4/ISO/SP', family: 'mpeg4', label: 'MPEG-4 Part 2 (Xvid/DivX)' },
  { id: 'V_MPEG2', family: 'mpeg2', label: 'MPEG-2' },
  { id: 'V_MS/VFW/FOURCC', family: 'unknown', label: 'VfW 封装（编码未知）' },
]

function ascii (data: Uint8Array, offset: number, length: number): string {
  let out = ''
  for (let i = 0; i < length && offset + i < data.length; i++) {
    out += String.fromCodePoint(data[offset + i])
  }
  return out
}

function readU16 (data: Uint8Array, offset: number): number {
  return data[offset] << 8 | data[offset + 1]
}

export function sniffContainer (head: Uint8Array): ContainerKind {
  if (head.length < 12) {
    return 'unknown'
  }
  if (boxType(head, 4) === 'ftyp') {
    const brand = ascii(head, 8, 4)
    return brand === 'qt  ' ? 'quicktime' : 'mp4'
  }
  // Matroska/WebM 共用 EBML 头，DocType 决定是哪个；WebM 是 Matroska 的子集
  if (head[0] === 0x1A && head[1] === 0x45 && head[2] === 0xDF && head[3] === 0xA3) {
    return ascii(head, 0, Math.min(head.length, 64)).includes('webm') ? 'webm' : 'matroska'
  }
  if (ascii(head, 0, 4) === 'RIFF' && ascii(head, 8, 4) === 'AVI ') {
    return 'avi'
  }
  if (ascii(head, 0, 3) === 'FLV') {
    return 'flv'
  }
  if (ascii(head, 0, 4) === 'OggS') {
    return 'ogg'
  }
  // ASF GUID 头
  if (head[0] === 0x30 && head[1] === 0x26 && head[2] === 0xB2 && head[3] === 0x75) {
    return 'asf'
  }
  // TS：188 字节包同步字节
  if (head[0] === 0x47) {
    return 'mpegts'
  }
  // Annex-B 起始码：H.264/H.265 裸流
  if (head[0] === 0 && head[1] === 0 && (head[2] === 1 || (head[2] === 0 && head[3] === 1))) {
    return 'elementary'
  }
  return 'unknown'
}

/** avcC 前 4 字节 → avc1.PPCCLL（ISO/IEC 14496-15 Annex E） */
function avcCodecString (tag: string, avcC: Uint8Array): string | null {
  if (avcC.length < 4) {
    return null
  }
  const hex = [avcC[1], avcC[2], avcC[3]]
    .map(b => b.toString(16).padStart(2, '0'))
    .join('')
  return `video/mp4; codecs="${tag}.${hex.toUpperCase()}"`
}

/** compat flags 按规范以反转比特序的十六进制书写 */
function reverseBits32 (value: number): number {
  let out = 0
  for (let i = 0; i < 32; i++) {
    out = (out << 1) | ((value >>> i) & 1)
  }
  return out >>> 0
}

/** hvcC → hvc1.<profile>.<compat>.<tier><level>.<constraints>（ISO/IEC 14496-15 Annex E.3） */
function hevcCodecString (tag: string, hvcC: Uint8Array): string | null {
  if (hvcC.length < 13) {
    return null
  }
  const profileSpace = (hvcC[1] >> 6) & 0x03
  const tierFlag = (hvcC[1] >> 5) & 0x01
  const profileIdc = hvcC[1] & 0x1F
  const compat = reverseBits32(readU32(hvcC, 2)).toString(16)
  const constraints: string[] = []
  for (let i = 6; i <= 11; i++) {
    constraints.push(hvcC[i].toString(16).toUpperCase().padStart(2, '0'))
  }
  while (constraints.length > 0 && constraints.at(-1) === '00') {
    constraints.pop()
  }
  const space = profileSpace === 0 ? '' : String.fromCodePoint(0x40 + profileSpace)
  const parts = [
    `${space}${profileIdc}`,
    compat,
    `${tierFlag === 0 ? 'L' : 'H'}${hvcC[12]}`,
    ...constraints,
  ]
  return `video/mp4; codecs="${tag}.${parts.join('.')}"`
}

function hevcBitDepth (hvcC: Uint8Array): number {
  return hvcC.length > 17 ? (hvcC[17] & 0x07) + 8 : 8
}

/** 逐个 top-level box 跳跃找 moov（mdat 不读，非 faststart 文件的尾部 moov 也能命中） */
async function readMoov (reader: ByteReader): Promise<Uint8Array | null> {
  let offset = 0
  while (offset + 8 <= reader.size) {
    const head = await reader.read(offset, 16)
    if (head.length < 8) {
      return null
    }
    let size = readU32(head, 0)
    const type = boxType(head, 4)
    let headerSize = 8
    if (size === 1) {
      if (head.length < 16) {
        return null
      }
      headerSize = 16
      size = readU32(head, 8) * 2 ** 32 + readU32(head, 12)
    } else if (size === 0) {
      size = reader.size - offset
    }
    if (size < headerSize) {
      return null
    }
    if (type === 'moov') {
      const payload = size - headerSize
      if (payload > MAX_MOOV_BYTES) {
        return null
      }
      return reader.read(offset + headerSize, payload)
    }
    offset += size
  }
  return null
}

function parseMp4Video (moov: Uint8Array): VideoCodecInfo | null {
  const trak = findVideoTrak(moov, { type: 'moov', start: 0, end: moov.length })
  if (!trak) {
    return null
  }
  const stsd = findBox(moov, trak.start, trak.end, ['mdia', 'minf', 'stbl', 'stsd'])
  if (!stsd || stsd.start + 16 > moov.length) {
    return null
  }
  const entryStart = stsd.start + 8
  const entrySize = readU32(moov, entryStart)
  const tag = boxType(moov, entryStart + 4)
  const known = mp4CodecTable[tag]
  // VisualSampleEntry：box 头 8 + reserved/dri 8 + pre_defined 16 后是 width/height
  const width = readU16(moov, entryStart + 8 + 24)
  const height = readU16(moov, entryStart + 8 + 26)
  const childStart = entryStart + 8 + 78
  const childEnd = Math.min(entryStart + entrySize, moov.length)

  let mimeCodec: string | null = known?.probeCodec ?? null
  let bitDepth = 8
  if (known?.family === 'h264') {
    const avcC = findBox(moov, childStart, childEnd, ['avcC'])
    if (avcC) {
      mimeCodec = avcCodecString(tag, moov.subarray(avcC.start, avcC.end))
    }
  } else if (known?.family === 'hevc' || known?.family === 'dolbyVision') {
    const hvcC = findBox(moov, childStart, childEnd, ['hvcC'])
    if (hvcC) {
      const payload = moov.subarray(hvcC.start, hvcC.end)
      // Dolby Vision 的 dvcC/dvvC 另有一套 codec string，这里按底层 HEVC 探测就够：
      // 浏览器解不了 HEVC 时 DV 必然也解不了
      mimeCodec = hevcCodecString(known.family === 'hevc' ? tag : 'hvc1', payload)
      bitDepth = hevcBitDepth(payload)
    }
  }

  return {
    family: known?.family ?? 'unknown',
    tag,
    label: known?.label ?? `未知编码 ${tag}`,
    mimeCodec,
    width,
    height,
    bitDepth,
  }
}

/** EBML 全解析没必要：CodecID 是明文 ASCII，头部直接搜已知取值 */
function parseMatroskaVideo (head: Uint8Array): VideoCodecInfo | null {
  const text = ascii(head, 0, head.length)
  for (const entry of matroskaCodecTable) {
    if (text.includes(entry.id)) {
      return {
        family: entry.family,
        tag: entry.id,
        label: entry.label,
        mimeCodec: entry.probeCodec ?? null,
        width: 0,
        height: 0,
        bitDepth: 8,
      }
    }
  }
  return null
}

export async function probeMedia (reader: ByteReader): Promise<MediaProbe> {
  const head = await reader.read(0, Math.min(reader.size, 64))
  const kind = sniffContainer(head)
  const container: ContainerInfo = { kind, ...containerLabels[kind] }

  let video: VideoCodecInfo | null = null
  if (kind === 'mp4' || kind === 'quicktime') {
    const moov = await readMoov(reader)
    if (moov) {
      video = parseMp4Video(moov)
    }
  } else if (kind === 'matroska' || kind === 'webm') {
    video = parseMatroskaVideo(await reader.read(0, Math.min(reader.size, MATROSKA_SCAN_BYTES)))
  }

  return { container, video }
}

/** 浏览器编码支持探测。editor-core 不碰 DOM，实现由宿主注入（见 utils/mediaSupport.ts） */
export type CanPlayTypeFn = (type: string) => string

/**
 * 只用带 codecs= 参数的精确 type 判断。
 * 裸容器 MIME 不可信：实测 Chrome 对 video/quicktime 返回空串，但 mov 里的 H.264 照播。
 */
export function judgeSupport (probe: MediaProbe, canPlayType: CanPlayTypeFn): SupportJudgement {
  if (!probe.container.demuxable) {
    return {
      verdict: 'unsupported',
      blocker: 'container',
      reason: `浏览器不能解封装 ${probe.container.label}`,
    }
  }
  if (!probe.video) {
    return { verdict: 'unknown', blocker: 'undetermined', reason: '没能从文件里读出视频轨信息' }
  }
  // 老编码（mp4v/mjpeg/prores…）没有标准 codec string 可探，不硬判死：预检不拦，
  // 等浏览器实际加载失败后再拿这里的编码名做诊断
  if (!probe.video.mimeCodec) {
    return {
      verdict: 'unknown',
      blocker: 'undetermined',
      reason: `无法预判 ${probe.video.label} 的浏览器支持情况`,
    }
  }
  const answer = canPlayType(probe.video.mimeCodec)
  if (answer === 'probably' || answer === 'maybe') {
    return { verdict: 'supported', blocker: null, reason: `浏览器可解码 ${probe.video.label}` }
  }
  return {
    verdict: 'unsupported',
    blocker: 'codec',
    reason: `浏览器不能解码 ${probe.video.label}`,
  }
}

export interface TranscodeHint {
  /** 一句话结论 */
  summary: string
  /** 为什么不行 */
  detail: string
  /** 可直接粘进终端执行 */
  command: string
}

function shellQuote (value: string): string {
  return `"${value.replaceAll('"', String.raw`\"`)}"`
}

function outputName (fileName: string): string {
  const dot = fileName.lastIndexOf('.')
  const base = dot > 0 ? fileName.slice(0, dot) : fileName
  return `${base}_h264.mp4`
}

/**
 * 转成编辑器能读、且与导出链路一致的 H.264 8bit：
 * 只留首条视频轨（-map 0:v:0 -an），yuv420p high profile，faststart 便于 seek。
 * 分辨率不动，缩放交给导出时的 filter chain。
 */
export function buildTranscodeCommand (fileName: string, container: ContainerKind): string {
  const args = [
    'ffmpeg',
    // 裸流没有时基，不给帧率 ffmpeg 会按 25 猜
    ...(container === 'elementary' ? ['-r', '30'] : []),
    '-i', shellQuote(fileName),
    '-map', '0:v:0',
    '-c:v', 'libx264',
    '-profile:v', 'high',
    '-pix_fmt', 'yuv420p',
    '-crf', '18',
    '-an',
    '-movflags', '+faststart',
    shellQuote(outputName(fileName)),
  ]
  return args.join(' ')
}

/**
 * 组织给用户看的失败原因。调用点是「浏览器已经拒绝这个文件」之后，
 * 所以措辞可以直接下结论，不必再留「也许能播」的余地。
 */
export function describeImportProblem (
  fileName: string,
  probe: MediaProbe,
  judgement: SupportJudgement,
): TranscodeHint {
  const codecText = probe.video ? `${probe.video.label}（${probe.video.tag}）` : '未知编码'
  const bitDepthText = probe.video && probe.video.bitDepth > 8 ? `${probe.video.bitDepth}bit ` : ''

  let summary: string
  let detail: string
  switch (judgement.blocker) {
    case 'container': {
      summary = `浏览器打不开这种文件：${probe.container.label}`
      detail = probe.container.kind === 'elementary'
        ? '这是没有容器封装的裸码流，浏览器至少需要 MP4 这类容器才能读时长和帧位置。'
        : `卡在容器格式上（${probe.container.label}），里面用什么编码都读不到。`
      break
    }
    case 'codec': {
      summary = `浏览器不支持 ${bitDepthText}${probe.video?.label ?? '该编码'}`
      detail = `容器 ${probe.container.label} 没问题，卡在编码：`
        + `${bitDepthText}${codecText}当前浏览器无法解码，素材箱取不到画面。`
      break
    }
    case 'undetermined': {
      if (probe.video && probe.video.family !== 'unknown') {
        summary = `浏览器不支持 ${bitDepthText}${probe.video.label}`
        detail = `容器 ${probe.container.label}，编码 ${codecText}，浏览器解不了这个编码。`
      } else {
        summary = '这个视频浏览器读不了'
        detail = `容器 ${probe.container.label}，编码 ${codecText}。`
          + '可能是编码不受支持，也可能是文件本身损坏或被截断。'
      }
      break
    }
    default: {
      // 浏览器声明支持这个编码却仍然打不开
      summary = '视频打不开'
      detail = `容器 ${probe.container.label}、编码 ${codecText} 本该能读，`
        + '文件可能损坏、被截断或下载不完整。'
      break
    }
  }

  return {
    summary,
    detail: `${detail}转成 H.264 后即可导入（crf 18 接近视觉无损）：`,
    command: buildTranscodeCommand(fileName, probe.container.kind),
  }
}

/** 带转码建议的导入失败；UI 据此展示可复制的命令 */
export class MediaImportError extends Error {
  constructor (readonly hint: TranscodeHint) {
    super(hint.summary)
    this.name = 'MediaImportError'
  }
}
