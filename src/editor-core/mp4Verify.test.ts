import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import { verifyMp4 } from './mp4Verify'

const fixturesDir = join(dirname(fileURLToPath(import.meta.url)), '__fixtures__')

function fixture (name: string): Uint8Array {
  return new Uint8Array(readFileSync(join(fixturesDir, name)))
}

describe('verifyMp4', () => {
  it('合规产物通过并给出正确摘要', () => {
    const result = verifyMp4(fixture('next.mp4'))
    expect(result.errors).toEqual([])
    expect(result.ok).toBe(true)
    const s = result.summary!
    expect(s.width).toBe(720)
    expect(s.height).toBe(1280)
    expect(s.codec).toBe('hvc1')
    expect(s.fps).toBeCloseTo(60, 1)
    expect(s.sampleCount).toBe(30)
    expect(s.hvcCSize).toBeGreaterThan(0)
    expect(s.hvcCSize).toBeLessThan(64 * 1024)
    expect(s.maxSampleSize).toBeGreaterThan(0)
  })

  it('拒绝其他尺寸和 10 位 HEVC', () => {
    expect(verifyMp4(fixture('hevc.mp4')).errors.join(',')).toContain('720×1280')
    expect(verifyMp4(fixture('hevc10.mp4')).errors.join(',')).toContain('8 位')
  })

  it('拒绝带旋转元数据的产物', () => {
    const result = verifyMp4(fixture('rotated.mp4'))
    expect(result.ok).toBe(false)
    expect(result.errors.join(',')).toContain('旋转')
  })

  it.each(['mp4v.mp4', 'good.mp4'])('拒绝非 H.265 编码 %s', name => {
    const result = verifyMp4(fixture(name))
    expect(result.ok).toBe(false)
    expect(result.errors.join(',')).toContain('H.265')
  })

  it('拒绝 fragmented MP4', () => {
    const result = verifyMp4(fixture('frag.mp4'))
    expect(result.ok).toBe(false)
    expect(result.errors.join(',')).toContain('fragmented')
  })

  it('拒绝非 MP4 数据', () => {
    const result = verifyMp4(new Uint8Array([1, 2, 3, 4, 5, 6, 7, 8]))
    expect(result.ok).toBe(false)
    expect(result.errors.join(',')).toContain('moov')
  })
})
