export const encodeProfiles = {
  animation: { label: '动画', preset: 'veryfast', crf: 21, aq: 3 },
  realistic: { label: '真实视频', preset: 'veryfast', crf: 19, aq: 2 },
  fast: { label: '快速', preset: 'ultrafast', crf: 21, aq: 1 },
} as const

export function x265Options (preset: keyof typeof encodeProfiles, fps: number) {
  const profile = encodeProfiles[preset]
  return {
    fps, 'crf': profile.crf, 'aq-mode': profile.aq, 'vbv-maxrate': 14_000, 'vbv-bufsize': 14_000,
    'open-gop': 0, 'keyint': fps * 2, 'ctu': 32, 'slices': 1, 'ref': 2, 'bframes': 0,
    'repeat-headers': 0, 'info': 0, 'colormatrix': 'smpte170m', 'log-level': 'error',
  }
}
