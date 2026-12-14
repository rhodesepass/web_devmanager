import { gzipSync } from 'fflate'

export function logo (pixels: Uint8ClampedArray, capacity: number, bits = 8) {
  if (pixels.length !== 480 * 480 * 4 || !Number.isInteger(capacity) || capacity > 65_536 || capacity <= 0) {
    throw new Error('开机图尺寸或容量无效')
  }
  // 在不同的采样密度下重新统计颜色，使渐变和照片也能落入引导程序的容量限制。
  for (const step of [1, 2, 3, 4, 6, 8, 12, 20, 30, 60, 120, 480]) {
    for (const n of [bits, Math.max(bits - 2, 2), 2, 1]) {
      const raw = new Uint8Array(1024 + 480 * 480)
      const sums = new Uint32Array(1024)
      const r = Math.floor((n + 1) / 3), g = Math.ceil(n / 3), b = n - r - g
      for (let y = 0; y < 480; y += step) {
        for (let x = 0; x < 480; x += step) {
          const p = 4 * ((y + (step >> 1)) * 480 + x + (step >> 1))
          const k = ((pixels[p]! >> (8 - r)) << (g + b)) | ((pixels[p + 1]! >> (8 - g)) << b) | (pixels[p + 2]! >> (8 - b))
          for (let j = 0; j < 3; j++) {
            sums[4 * k + j]! += pixels[p + 2 - j]!
          }
          sums[4 * k + 3]!++
          for (let dy = 0; dy < step; dy++) {
            const i = 1024 + (y + dy) * 480 + x
            raw.fill(k, i, i + step)
          }
        }
      }
      let used = 0
      for (let k = 0; k < 1024; k += 4) {
        const count = sums[k + 3]!
        if (count) {
          used++
          for (let j = 0; j < 3; j++) {
            raw[k + j] = Math.round(sums[k + j]! / count)
          }
        }
        raw[k + 3] = 255
      }
      const data = gzipSync(raw, { level: 9, mtime: 0 })
      if (data.length <= capacity) {
        return { data, raw, used, step }
      }
    }
  }
  throw new Error('容量不足，无法编码')
}
