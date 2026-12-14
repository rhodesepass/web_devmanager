import type { BoxRange } from './isobmff'
import {
  boxType,
  findAllBoxes,
  findBox,
  findVideoTrak,
  readU32,
} from './isobmff'

/** 设备 VDEC_OUTPUT_BUF_SIZE：单 sample 硬上限 */
export const MAX_SAMPLE_SIZE = 512 * 1024

export interface Mp4Summary {
  width: number
  height: number
  codec: string
  fps: number
  durationSec: number
  sampleCount: number
  maxSampleSize: number
  hvcCSize: number
}

export interface Mp4VerifyResult {
  ok: boolean
  errors: string[]
  warnings: string[]
  summary: Mp4Summary | null
}

export function verifyMp4 (data: Uint8Array): Mp4VerifyResult {
  const errors: string[] = []
  const warnings: string[] = []

  const moov = findBox(data, 0, data.length, ['moov'])
  if (!moov) {
    return { ok: false, errors: ['找不到 moov box（不是合法 MP4？）'], warnings, summary: null }
  }
  if (findAllBoxes(data, 0, data.length, 'moof').length > 0) {
    errors.push('检测到 moof：设备不支持 fragmented MP4')
  }

  const videoTrak = findVideoTrak(data, moov)
  if (!videoTrak) {
    return { ok: false, errors: ['没有视频轨'], warnings, summary: null }
  }

  // tkhd：rotation 矩阵必须是单位阵（素材一律正向）
  const tkhd = findBox(data, videoTrak.start, videoTrak.end, ['tkhd'])
  let width = 0
  let height = 0
  if (tkhd) {
    const version = data[tkhd.start]
    const matrixOffset = tkhd.start + (version === 1 ? 4 + 8 + 8 + 4 + 4 + 4 + 8 + 8 + 2 + 2 + 2 + 2 : 4 + 4 + 4 + 4 + 4 + 4 + 8 + 2 + 2 + 2 + 2)
    const a = readU32(data, matrixOffset)
    const b = readU32(data, matrixOffset + 4)
    const c = readU32(data, matrixOffset + 12)
    const d = readU32(data, matrixOffset + 16)
    if (!(a === 0x00_01_00_00 && d === 0x00_01_00_00 && b === 0 && c === 0)) {
      errors.push('tkhd 带旋转矩阵：素材必须正向存储，不要预旋转')
    }
    width = readU32(data, matrixOffset + 36) >>> 16
    height = readU32(data, matrixOffset + 40) >>> 16
  }

  const stbl = findBox(data, videoTrak.start, videoTrak.end, ['mdia', 'minf', 'stbl'])
  if (!stbl) {
    return { ok: false, errors: ['找不到 stbl'], warnings, summary: null }
  }

  if (width !== 720 || height !== 1280 || findAllBoxes(data, moov.start, moov.end, 'trak').length !== 1) {
    errors.push('只允许单轨 720×1280 视频')
  }
  const stsd = findBox(data, stbl.start, stbl.end, ['stsd'])
  let codec = '?'
  let hvcCSize = 0
  if (stsd) {
    const entryCount = readU32(data, stsd.start + 4)
    if (entryCount !== 1) {
      errors.push(`stsd 有 ${entryCount} 个 sample entry（应为 1，分段编码参数可能不一致）`)
    }
    const entryStart = stsd.start + 8
    codec = boxType(data, entryStart + 4)
    if (codec === 'hvc1') {
      hvcCSize = checkHevc(data, entryStart, stsd.end, errors)
    } else {
      errors.push(`视频编码是 ${codec}，应为 H.265 (hvc1)`)
    }
  } else {
    errors.push('找不到 stsd')
  }

  // stsz：单 sample ≤ 512KB
  const stsz = findBox(data, stbl.start, stbl.end, ['stsz'])
  let maxSampleSize = 0
  let sampleCount = 0
  if (stsz) {
    const uniformSize = readU32(data, stsz.start + 4)
    sampleCount = readU32(data, stsz.start + 8)
    if (uniformSize > 0) {
      maxSampleSize = uniformSize
    } else {
      for (let i = 0; i < sampleCount; i++) {
        const s = readU32(data, stsz.start + 12 + i * 4)
        if (s > maxSampleSize) {
          maxSampleSize = s
        }
      }
    }
    if (maxSampleSize > MAX_SAMPLE_SIZE) {
      errors.push(
        `最大 sample ${(maxSampleSize / 1024).toFixed(0)}KB 超过设备解码 buffer 上限 512KB，`
        + '建议提高 crf（降码率）或降低画面复杂度后重新导出',
      )
    }
  } else {
    errors.push('找不到 stsz')
  }

  // ISO-BMFF 允许全关键帧视频省略 stss。
  const sync = findBox(data, stbl.start, stbl.end, ['stss'])
  if (!sampleCount || (sync && (!readU32(data, sync.start + 4) || readU32(data, sync.start + 8) !== 1))) {
    errors.push('视频必须从关键帧开始')
  }

  // mdhd + stts：CFR 帧率
  const { fps, durationSec } = checkTiming(data, videoTrak, stbl, sampleCount, warnings)

  if (![30, 60].includes(fps) || warnings.length > 0) {
    errors.push('视频需要 30 或 60 fps 恒定帧率')
  }
  const summary: Mp4Summary = {
    width,
    height,
    codec,
    fps,
    durationSec,
    sampleCount,
    maxSampleSize,
    hvcCSize,
  }
  return { ok: errors.length === 0, errors, warnings, summary }
}

function checkHevc (data: Uint8Array, entryStart: number, stsdEnd: number, errors: string[]) {
  const end = entryStart + readU32(data, entryStart)
  const hvcc = findBox(data, entryStart + 86, Math.min(end, stsdEnd), ['hvcC'])
  const size = hvcc ? hvcc.end - hvcc.start : 0
  if (readU32(data, entryStart + 32) !== (720 << 16 | 1280)) {
    errors.push('编码尺寸必须为 720×1280')
  }
  if (!hvcc || size < 23 || size > 65_536 || data[hvcc.start] !== 1
    || (data[hvcc.start + 1] & 31) !== 1 || (data[hvcc.start + 16] & 3) !== 1
    || (data[hvcc.start + 17] & 7) || (data[hvcc.start + 18] & 7)) {
    errors.push('hvcC 必须为 HEVC Main 8 位 4:2:0')
  }
  return size
}

function checkTiming (
  data: Uint8Array,
  videoTrak: BoxRange,
  stbl: BoxRange,
  sampleCount: number,
  warnings: string[],
): { fps: number, durationSec: number } {
  const mdhd = findBox(data, videoTrak.start, videoTrak.end, ['mdia', 'mdhd'])
  const stts = findBox(data, stbl.start, stbl.end, ['stts'])
  if (!mdhd || !stts) {
    return { fps: 0, durationSec: 0 }
  }
  const version = data[mdhd.start]
  const timescale = version === 1 ? readU32(data, mdhd.start + 20) : readU32(data, mdhd.start + 12)
  const sttsCount = readU32(data, stts.start + 4)
  const firstDelta = readU32(data, stts.start + 12)
  let fps = 0
  let durationSec = 0
  if (firstDelta > 0 && timescale > 0) {
    fps = timescale / firstDelta
    durationSec = sampleCount / fps
  }
  // muxer 可能把等值 delta 拆成多段（concat 常见），只有 delta 真不一致才算 VFR
  // 条目布局：entry_count 后每条 8 字节 (sample_count, sample_delta)
  const deltas = new Set<number>()
  for (let i = 0; i < sttsCount; i++) {
    deltas.add(readU32(data, stts.start + 12 + i * 8))
  }
  if (deltas.size > 1) {
    warnings.push(
      `stts 存在多种帧时长（${[...deltas].join('/')}@${timescale}）：疑似 VFR，设备会整段按首帧时长播`,
    )
  }
  return { fps, durationSec }
}

export function formatSummary (s: Mp4Summary): string {
  return `${s.width}x${s.height} ${s.codec} ${s.fps.toFixed(2)}fps `
    + `${s.durationSec.toFixed(2)}s ${s.sampleCount}帧 `
    + `最大sample ${(s.maxSampleSize / 1024).toFixed(1)}KB hvcC ${s.hvcCSize}B`
}
