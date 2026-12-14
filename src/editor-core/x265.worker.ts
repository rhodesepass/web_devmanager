import type { EncodePreset } from './model'
import wasmUrl from '@enaium/x265-kmp/x265_wasm.wasm?url'
import { openX265 } from './x265'
import { rgbaToI420 } from './y4m'

let encoder: Awaited<ReturnType<typeof openX265>>
type Request = { fps: number, preset: EncodePreset } | ImageData | 'finish'

globalThis.addEventListener('message', async ({ data }: MessageEvent<Request>) => {
  try {
    if (data === 'finish') {
      const bytes = await encoder.finish()
      globalThis.postMessage(bytes, { transfer: [bytes.buffer] })
      return
    }
    if (data instanceof ImageData) {
      await encoder.encode(rgbaToI420(data.data, data.width, data.height))
    } else {
      const response = await fetch(wasmUrl)
      if (!response.ok) {
        throw new Error('无法加载 x265')
      }
      encoder = await openX265(await response.arrayBuffer(), data.preset, data.fps)
    }
    globalThis.postMessage(null)
  } catch (error) {
    globalThis.postMessage(String(error))
  }
})
