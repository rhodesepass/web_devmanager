import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { describe, expect, it } from 'vitest'
import { verifyMp4 } from '../editor-core/mp4Verify'
import { openX265 } from '../editor-core/x265'

describe('Next x265', () => {
  it.each(['animation', 'realistic', 'fast'] as const)('用 %s 实际编码 I420', async preset => {
    const path = createRequire(import.meta.url).resolve('@enaium/x265-kmp/x265_wasm.wasm')
    const encoder = await openX265(new Uint8Array(readFileSync(path)).buffer, preset, 60)
    const frame = new Uint8Array(720 * 1280 * 3 / 2).fill(128)
    await encoder.encode(frame)
    await encoder.encode(frame)
    const result = verifyMp4(await encoder.finish())
    expect(result.errors).toEqual([])
    expect(result.summary).toMatchObject({ codec: 'hvc1', sampleCount: 2, fps: 60, width: 720, height: 1280 })
  })
})
