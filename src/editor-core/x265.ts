import type { EncodePreset } from './model'
import { BufferTarget, EncodedPacket, EncodedVideoPacketSource, Mp4OutputFormat, Output } from 'mediabunny'
// eslint-disable-next-line no-restricted-imports
import { encodeProfiles, x265Options } from '@/config/encode-params'
import { CANVAS_720 } from './model'

interface X265 {
  memory: WebAssembly.Memory
  _initialize: () => void
  xky_params_create: (width: number, height: number, csp: number) => number
  xky_params_free: (p: number) => void
  xky_params_apply_preset: (p: number, name: number) => number
  xky_params_apply_tune: (p: number, name: number) => number
  xky_params_parse: (p: number, name: number, value: number) => number
  xky_encoder_open: (p: number) => number
  xky_encoder_headers: (e: number) => number
  xky_encoder_close: (e: number) => void
  xky_alloc: (size: number) => number
  xky_free: (ptr: number) => void
  xky_encode_planes: (e: number, y: number, u: number, v: number, sy: number, su: number, sv: number, w: number, h: number, csp: number, pts: bigint) => number
  xky_output_nal_count: (e: number) => number
  xky_output_nal_data: (e: number, index: number, size: number) => number
}

// 直接用平面接口，避免在每一帧上往返转换 Base64。此构建只使用内存，不访问文件。
export async function openX265 (bytes: ArrayBuffer, preset: EncodePreset, fps: number) {
  const unsupported = () => 52
  const { instance } = await WebAssembly.instantiate(bytes, {
    env: { emscripten_notify_memory_growth () {}, __syscall_unlinkat: unsupported, __syscall_renameat: unsupported },
    wasi_snapshot_preview1: {
      fd_write: unsupported, fd_close: unsupported, fd_seek: unsupported, fd_read: unsupported,
      environ_get: () => 0,
      environ_sizes_get (count: number, size: number) {
        const view = new DataView(api.memory.buffer)
        view.setUint32(count, 0, true)
        view.setUint32(size, 0, true)
        return 0
      },
      clock_time_get (_clock: number, _precision: bigint, out: number) {
        new DataView(api.memory.buffer).setBigUint64(out, BigInt(Math.floor(performance.now() * 1e6)), true)
        return 0
      },
    },
  })
  const api = instance.exports as unknown as X265
  api._initialize()
  const { width, height } = CANVAS_720
  const ySize = width * height
  const frameSize = ySize * 3 / 2
  const input = api.xky_alloc(frameSize)
  const p = api.xky_params_create(width, height, 1)
  if (!input || !p) {
    throw new Error('x265 内存不足')
  }
  const str = (s: string, offset = 0) => {
    new Uint8Array(api.memory.buffer, input + offset).set(new TextEncoder().encode(s + '\0'))
    return input + offset
  }
  if (api.xky_params_apply_preset(p, str(encodeProfiles[preset].preset)) || api.xky_params_apply_tune(p, str('zerolatency'))) {
    throw new Error('x265 预设无效')
  }
  for (const [key, value] of Object.entries(x265Options(preset, fps))) {
    if (api.xky_params_parse(p, str(key), str(String(value), 128))) {
      throw new Error('x265 参数无效 ' + key)
    }
  }
  const encoder = api.xky_encoder_open(p)
  api.xky_params_free(p)
  if (!encoder || api.xky_encoder_headers(encoder) !== 1) {
    throw new Error('无法启动 x265 编码器')
  }
  const output = new Output({ format: new Mp4OutputFormat({ fastStart: 'in-memory' }), target: new BufferTarget() })
  const source = new EncodedVideoPacketSource('hevc')
  output.addVideoTrack(source, { frameRate: fps })
  await output.start()
  const parts: Uint8Array[] = []
  // 首帧携带 Annex B 参数集，封装器从中提取 hvcC。
  function collect () {
    for (let i = 0; i < api.xky_output_nal_count(encoder); i++) {
      const ptr = api.xky_output_nal_data(encoder, i, input)
      const size = new DataView(api.memory.buffer).getUint32(input, true)
      if (!ptr || !size) {
        throw new Error('x265 NAL 为空')
      }
      const part = new Uint8Array(size + 4)
      part[3] = 1
      part.set(new Uint8Array(api.memory.buffer, ptr, size), 4)
      parts.push(part)
    }
  }
  collect()
  let frame = 0
  return {
    async encode (data: Uint8Array) {
      if (data.length !== frameSize) {
        throw new Error('编码输入必须为 720×1280 I420')
      }
      new Uint8Array(api.memory.buffer, input, frameSize).set(data)
      const u = input + ySize
      if (api.xky_encode_planes(encoder, input, u, u + ySize / 4, width, width / 2, width / 2, width, height, 1, BigInt(frame++)) !== 1) {
        throw new Error('x265 编码失败，帧号 ' + frame)
      }
      collect()
      const key = parts.some(part => [19, 20].includes((part[4] >> 1) & 63))
      const stream = new Uint8Array(parts.reduce((sum, part) => sum + part.length, 0))
      let offset = 0
      for (const part of parts) {
        stream.set(part, offset)
        offset += part.length
      }
      parts.length = 0
      const packet = new EncodedPacket(stream, key ? 'key' : 'delta', (frame - 1) / fps, 1 / fps)
      await source.add(packet, frame === 1
        ? { decoderConfig: { codec: 'hvc1.1.6.L120.B0', codedWidth: width, codedHeight: height } }
        : undefined)
    },
    async finish () {
      api.xky_encoder_close(encoder)
      api.xky_free(input)
      await output.finalize()
      return new Uint8Array(output.target.buffer!)
    },
  }
}
