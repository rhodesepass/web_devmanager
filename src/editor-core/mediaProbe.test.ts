import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import { iterBoxes } from './isobmff'
import {
  buildTranscodeCommand,
  bytesReader,
  describeImportProblem,
  judgeSupport,
  probeMedia,
  sniffContainer,
} from './mediaProbe'

const fixturesDir = join(dirname(fileURLToPath(import.meta.url)), '__fixtures__')

function fixture (name: string): Uint8Array {
  return new Uint8Array(readFileSync(join(fixturesDir, name)))
}

function probe (name: string) {
  return probeMedia(bytesReader(fixture(name)))
}

/** 复刻 Chrome 149 的回答：H.264/VP8/VP9/AV1 可解，HEVC 与 MPEG-4 Part 2 不可 */
function chromeCanPlayType (type: string): string {
  const codec = type.match(/codecs="([^"]+)"/)?.[1] ?? ''
  const ok = /^(avc1|avc3|vp0?8|vp09|av01)/.test(codec)
  return ok ? 'probably' : ''
}

const safariCanPlayType = () => 'probably'

function bytes (...values: number[]): Uint8Array {
  return new Uint8Array(values)
}

/** 把 moov 挪到文件末尾，模拟没加 +faststart 的普通 ffmpeg 产物 */
function moveMoovToEnd (data: Uint8Array): Uint8Array {
  const boxes = [...iterBoxes(data, 0, data.length)]
    .map(box => ({ type: box.type, bytes: data.subarray(box.start - 8, box.end) }))
  const moov = boxes.find(b => b.type === 'moov')!
  const ordered = [...boxes.filter(b => b.type !== 'moov'), moov]
  const out = new Uint8Array(ordered.reduce((sum, b) => sum + b.bytes.length, 0))
  let offset = 0
  for (const box of ordered) {
    out.set(box.bytes, offset)
    offset += box.bytes.length
  }
  return out
}

describe('sniffContainer', () => {
  it('认出 MP4/MOV 品牌', () => {
    expect(sniffContainer(fixture('good.mp4').subarray(0, 64))).toBe('mp4')
    const qt = fixture('good.mp4').slice(0, 64)
    qt.set([0x71, 0x74, 0x20, 0x20], 8)
    expect(sniffContainer(qt)).toBe('quicktime')
  })

  it('认出 Matroska 与 WebM', () => {
    expect(sniffContainer(fixture('hevc.mkv').subarray(0, 64))).toBe('matroska')
    const webm = fixture('hevc.mkv').slice(0, 64)
    // EBML DocType 值改成 webm；sniff 只看头部有没有这个词
    webm.set([0x77, 0x65, 0x62, 0x6D], 24)
    expect(sniffContainer(webm)).toBe('webm')
  })

  it('认出浏览器打不开的容器', () => {
    const avi = new Uint8Array(16)
    avi.set([0x52, 0x49, 0x46, 0x46], 0)
    avi.set([0x41, 0x56, 0x49, 0x20], 8)
    expect(sniffContainer(avi)).toBe('avi')
    expect(sniffContainer(bytes(0x47, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0))).toBe('mpegts')
    expect(sniffContainer(bytes(0, 0, 0, 1, 0x67, 0, 0, 0, 0, 0, 0, 0))).toBe('elementary')
    expect(sniffContainer(bytes(1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12))).toBe('unknown')
  })
})

describe('probeMedia + judgeSupport', () => {
  it('H.264 MP4 判为可用，codec string 带精确 profile/level', async () => {
    const result = await probe('good.mp4')
    expect(result.container.kind).toBe('mp4')
    expect(result.video?.family).toBe('h264')
    expect(result.video?.tag).toBe('avc1')
    expect(result.video?.mimeCodec).toMatch(/^video\/mp4; codecs="avc1\.[\dA-F]{6}"$/)
    expect(result.video?.width).toBe(360)
    expect(result.video?.height).toBe(640)
    expect(judgeSupport(result, chromeCanPlayType).verdict).toBe('supported')
  })

  it('HEVC MP4 在 Chrome 判为编码不支持，在支持 HEVC 的浏览器判为可用', async () => {
    const result = await probe('hevc.mp4')
    expect(result.video?.family).toBe('hevc')
    expect(result.video?.tag).toBe('hvc1')
    expect(result.video?.bitDepth).toBe(8)
    // 构造串已在支持 HEVC 的引擎里验证过：写坏格式 canPlayType 返回空串，这个返回 probably
    expect(result.video?.mimeCodec).toBe('video/mp4; codecs="hvc1.1.6.L30.90"')

    const chrome = judgeSupport(result, chromeCanPlayType)
    expect(chrome.verdict).toBe('unsupported')
    expect(chrome.blocker).toBe('codec')
    expect(judgeSupport(result, safariCanPlayType).verdict).toBe('supported')
  })

  it('10bit HEVC 的 profile_idc 与位深都反映在结论里', async () => {
    const result = await probe('hevc10.mp4')
    expect(result.video?.bitDepth).toBe(10)
    // Main 10 → profile_idc=2，浏览器可能只支持 8bit，串必须区分开
    expect(result.video?.mimeCodec).toBe('video/mp4; codecs="hvc1.2.4.L30.90"')
  })

  it('老编码没有可探测的 codec string，不硬判死但诊断文案点名编码', async () => {
    const result = await probe('mp4v.mp4')
    expect(result.video?.family).toBe('mpeg4')
    expect(result.video?.mimeCodec).toBeNull()
    const judgement = judgeSupport(result, chromeCanPlayType)
    expect(judgement.verdict).toBe('unknown')
    expect(judgement.blocker).toBe('undetermined')

    const hint = describeImportProblem('a.mp4', result, judgement)
    expect(hint.summary).toContain('MPEG-4 Part 2')
    expect(hint.detail).not.toContain('损坏')
  })

  it('MKV 容器可 demux，按 CodecID 判编码', async () => {
    const h264 = await probe('h264.mkv')
    expect(h264.container.kind).toBe('matroska')
    expect(h264.container.demuxable).toBe(true)
    expect(h264.video?.family).toBe('h264')
    expect(judgeSupport(h264, chromeCanPlayType).verdict).toBe('supported')

    const hevc = await probe('hevc.mkv')
    expect(hevc.video?.family).toBe('hevc')
    expect(judgeSupport(hevc, chromeCanPlayType).blocker).toBe('codec')
  })

  it('容器不可 demux 时不再追究编码', async () => {
    const avi = new Uint8Array(64)
    avi.set([0x52, 0x49, 0x46, 0x46], 0)
    avi.set([0x41, 0x56, 0x49, 0x20], 8)
    const result = await probeMedia(bytesReader(avi))
    const judgement = judgeSupport(result, chromeCanPlayType)
    expect(judgement.verdict).toBe('unsupported')
    expect(judgement.blocker).toBe('container')
  })

  it('读不出视频轨时给 unknown 而不是误判不支持', async () => {
    const result = await probeMedia(bytesReader(fixture('good.mp4').subarray(0, 200)))
    const judgement = judgeSupport(result, chromeCanPlayType)
    expect(judgement.verdict).toBe('unknown')
    expect(judgement.blocker).toBe('undetermined')
  })

  it('moov 在 mdat 之后也能找到（非 faststart 文件）', async () => {
    const result = await probeMedia(bytesReader(moveMoovToEnd(fixture('good.mp4'))))
    expect(result.video?.family).toBe('h264')
    expect(result.video?.width).toBe(360)
  })
})

describe('转码建议', () => {
  it('命令固定到 H.264 high/yuv420p，且只留首条视频轨', () => {
    const command = buildTranscodeCommand('我的 素材.mkv', 'matroska')
    expect(command).toContain('-i "我的 素材.mkv"')
    expect(command).toContain('-c:v libx264')
    expect(command).toContain('-profile:v high')
    expect(command).toContain('-pix_fmt yuv420p')
    expect(command).toContain('-map 0:v:0')
    expect(command).toContain('"我的 素材_h264.mp4"')
    expect(command).not.toContain('-r 30')
  })

  it('裸流补默认帧率', () => {
    expect(buildTranscodeCommand('a.h265', 'elementary')).toContain('-r 30')
  })

  it('文案区分容器问题与编码问题', async () => {
    const hevc = await probe('hevc.mp4')
    const codecHint = describeImportProblem('a.mp4', hevc, judgeSupport(hevc, chromeCanPlayType))
    expect(codecHint.summary).toContain('H.265')
    expect(codecHint.detail).toContain('容器 MP4 没问题')

    const mkvHevc = await probe('hevc.mkv')
    const mkvHint = describeImportProblem('a.mkv', mkvHevc, judgeSupport(mkvHevc, chromeCanPlayType))
    expect(mkvHint.command).toContain('"a_h264.mp4"')

    const avi = new Uint8Array(64)
    avi.set([0x52, 0x49, 0x46, 0x46], 0)
    avi.set([0x41, 0x56, 0x49, 0x20], 8)
    const aviProbe = await probeMedia(bytesReader(avi))
    const aviHint = describeImportProblem('a.avi', aviProbe, judgeSupport(aviProbe, chromeCanPlayType))
    expect(aviHint.summary).toContain('AVI')
    expect(aviHint.detail).toContain('容器格式')
  })
})
