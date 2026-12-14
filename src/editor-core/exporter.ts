import type { FrameProvider } from './frameSource'
import type { SegmentView } from './model'
import type { Mp4VerifyResult } from './mp4Verify'
import { totalFrames } from './model'
import { verifyMp4 } from './mp4Verify'
import { OfflineRenderer } from './renderer'

export interface ExportProgress {
  phase: 'render' | 'encode' | 'mux' | 'verify'
  ratio: number
  detail: string
}

export interface ExportResult {
  mp4: Uint8Array
  verify: Mp4VerifyResult
}

async function encode (view: SegmentView, provider: FrameProvider, frames: number, onProgress?: (p: ExportProgress) => void) {
  const renderer = new OfflineRenderer(view, provider)
  const worker = new Worker(new URL('x265.worker.ts', import.meta.url), { type: 'module' })
  // 一次只送一帧，限制高分辨率工程的峰值内存。
  function send (message: unknown, transfer: Transferable[] = []) {
    return new Promise<Uint8Array | null>((resolve, reject) => {
      const controller = new AbortController()
      worker.addEventListener('message', ({ data }) => {
        controller.abort()
        if (typeof data === 'string') {
          reject(new Error(data))
        } else {
          resolve(data)
        }
      }, { signal: controller.signal })
      worker.addEventListener('error', event => {
        controller.abort()
        reject(new Error(event.message || '无法加载 x265 编码器'))
      }, { signal: controller.signal })
      worker.postMessage(message, transfer)
    })
  }
  try {
    await send({ fps: view.fps, preset: view.encodePreset })
    for (let i = 0; i < frames; i++) {
      const image = await renderer.renderFrame(i)
      await send(image, [image.data.buffer])
      onProgress?.({ phase: 'encode', ratio: (i + 1) / frames * 0.94, detail: `H.265 编码 ${i + 1}/${frames}` })
    }
    onProgress?.({ phase: 'mux', ratio: 0.95, detail: '封装 MP4' })
    const stream = await send('finish')
    if (!stream?.length) {
      throw new Error('x265 未输出视频')
    }
    return stream
  } finally {
    worker.terminate()
    renderer.dispose()
  }
}

export async function exportSegmentMp4 (
  view: SegmentView,
  provider: FrameProvider,
  onProgress?: (p: ExportProgress) => void,
): Promise<ExportResult> {
  const frames = totalFrames(view)
  if (view.canvas.width !== 720 || view.canvas.height !== 1280 || ![30, 60].includes(view.fps) || frames <= 0) {
    throw new Error('导出需要 720×1280 画布、30 或 60 fps 和有效片段')
  }
  const mp4 = await encode(view, provider, frames, onProgress)
  const verify = verifyMp4(mp4)
  if (verify.summary?.sampleCount !== frames || verify.summary.fps !== view.fps) {
    throw new Error('导出视频的帧数或帧率与工程不符')
  }
  onProgress?.({ phase: 'verify', ratio: 1, detail: '完成' })
  return { mp4, verify }
}
