// 对齐 drm_app_neo/src/utils/code128.c 的 GS1 Code128 最短路径编码实现。

const QUIET_ZONE_LEN = 10
const CHAR_LEN = 11
const STOP_CODE_LEN = 13

const START_CODE_A = 103
const START_CODE_B = 104
const START_CODE_C = 105
const FNC1 = '\u00F1'

const PATTERNS = [
  1740, 1644, 1638, 1176, 1164, 1100, 1224, 1220, 1124, 1608, 1604, 1572,
  1436, 1244, 1230, 1484, 1260, 1254, 1650, 1628, 1614, 1764, 1652, 1902,
  1868, 1836, 1830, 1892, 1844, 1842, 1752, 1734, 1590, 1304, 1112, 1094,
  1416, 1128, 1122, 1672, 1576, 1570, 1464, 1422, 1134, 1496, 1478, 1142,
  1910, 1678, 1582, 1768, 1762, 1774, 1880, 1862, 1814, 1896, 1890, 1818,
  1914, 1602, 1930, 1328, 1292, 1200, 1158, 1068, 1062, 1424, 1412, 1232,
  1218, 1076, 1074, 1554, 1616, 1978, 1556, 1146, 1340, 1212, 1182, 1508,
  1268, 1266, 1956, 1940, 1938, 1758, 1782, 1974, 1400, 1310, 1118, 1512,
  1506, 1960, 1954, 1502, 1518, 1886, 1966, 1668, 1680, 1692,
] as const

const STOP_PATTERN = 6379

type Mode = 'a' | 'b' | 'c'

interface Step {
  prevIx: number
  pos: number
  len: number
  mode: Mode
  code: number
}

function switchCode (fromMode: Mode, toMode: Mode): number {
  if (fromMode === 'a') {
    return toMode === 'b' ? 100 : 99
  }
  if (fromMode === 'b') {
    return toMode === 'a' ? 101 : 99
  }
  return toMode === 'b' ? 100 : 101
}

function codeA (ch: string): number {
  if (ch === FNC1) {
    return 102
  }
  const c = ch.codePointAt(0) ?? -1
  if (c >= 32 && c <= 95) {
    return c - 32
  }
  if (c >= 0 && c < 32) {
    return c + 64
  }
  return -1
}

function codeB (ch: string): number {
  if (ch === FNC1) {
    return 102
  }
  const c = ch.codePointAt(0) ?? -1
  if (c >= 32 && c <= 127) {
    return c - 32
  }
  return -1
}

function codeC (s: string, pos: number): { code: number, advance: number } | null {
  if (s[pos] === FNC1) {
    return { code: 102, advance: 1 }
  }
  if (pos + 1 < s.length) {
    const c0 = (s.codePointAt(pos) ?? 0) - 48
    const c1 = (s.codePointAt(pos + 1) ?? 0) - 48
    if (c0 >= 0 && c0 <= 9 && c1 >= 0 && c1 <= 9) {
      return { code: c0 * 10 + c1, advance: 2 }
    }
  }
  return null
}

function appendPattern (pattern: number, length: number, out: Uint8Array, offset: number): number {
  for (let i = length - 1; i >= 0; i--) {
    out[offset++] = (pattern & (1 << i)) ? 255 : 0
  }
  return offset
}

function encodeRaw (raw: string): Uint8Array {
  if (raw.length === 0) {
    return new Uint8Array(0)
  }
  const estLen = QUIET_ZONE_LEN * 2 + CHAR_LEN * (2 + Math.trunc((raw.length * 11) / 10)) + STOP_CODE_LEN
  const overhead = QUIET_ZONE_LEN * 2 + CHAR_LEN + STOP_CODE_LEN
  if (estLen < overhead + CHAR_LEN * 2) {
    return new Uint8Array(0)
  }

  let maxLength = estLen - overhead
  let bestIx = -1
  const steps: Step[] = [
    { prevIx: -1, pos: 0, len: CHAR_LEN, mode: 'c', code: START_CODE_C },
    { prevIx: -1, pos: 0, len: CHAR_LEN, mode: 'a', code: START_CODE_A },
    { prevIx: -1, pos: 0, len: CHAR_LEN, mode: 'b', code: START_CODE_B },
  ]

  for (let curIx = 0; curIx < steps.length; curIx++) {
    const step = steps[curIx]!
    if (step.pos >= raw.length) {
      if (step.len < maxLength || (bestIx < 0 && step.len === maxLength)) {
        bestIx = curIx
        maxLength = step.len
      }
      continue
    }
    if (step.len >= maxLength) {
      continue
    }

    let modeCWorked = false
    const cStep = codeC(raw, step.pos)
    if (cStep) {
      steps.push({
        prevIx: curIx,
        pos: step.pos + cStep.advance,
        len: step.len + CHAR_LEN + (step.mode === 'c' ? 0 : CHAR_LEN),
        mode: 'c',
        code: cStep.code,
      })
      modeCWorked = true
    }

    const ch = raw[step.pos]!
    if (step.mode === 'a') {
      const ca = codeA(ch)
      if (ca >= 0) {
        steps.push({ prevIx: curIx, pos: step.pos + 1, len: step.len + CHAR_LEN, mode: 'a', code: ca })
      } else {
        const cb = codeB(ch)
        if (cb >= 0) {
          steps.push({ prevIx: curIx, pos: step.pos + 1, len: step.len + CHAR_LEN * 2, mode: 'b', code: cb })
        }
      }
    } else if (step.mode === 'b') {
      const cb = codeB(ch)
      if (cb >= 0) {
        steps.push({ prevIx: curIx, pos: step.pos + 1, len: step.len + CHAR_LEN, mode: 'b', code: cb })
      } else {
        const ca = codeA(ch)
        if (ca >= 0) {
          steps.push({ prevIx: curIx, pos: step.pos + 1, len: step.len + CHAR_LEN * 2, mode: 'a', code: ca })
        }
      }
    } else if (!modeCWorked) {
      const ca = codeA(ch)
      if (ca >= 0) {
        steps.push({ prevIx: curIx, pos: step.pos + 1, len: step.len + CHAR_LEN * 2, mode: 'a', code: ca })
      }
      const cb = codeB(ch)
      if (cb >= 0) {
        steps.push({ prevIx: curIx, pos: step.pos + 1, len: step.len + CHAR_LEN * 2, mode: 'b', code: cb })
      }
    }
  }

  if (bestIx < 0) {
    return new Uint8Array(0)
  }

  const numCodes = Math.trunc(maxLength / CHAR_LEN)
  const codes = new Int32Array(numCodes)
  let step = steps[bestIx]!
  for (let i = numCodes - 1; i > 0; i--) {
    const prev = steps[step.prevIx]!
    codes[i] = step.code
    if (step.mode !== prev.mode) {
      i--
      codes[i] = switchCode(prev.mode, step.mode)
    }
    step = prev
  }
  codes[0] = step.code

  const out = new Uint8Array(maxLength + overhead)
  let offset = QUIET_ZONE_LEN
  for (let i = 0; i < numCodes; i++) {
    offset = appendPattern(PATTERNS[codes[i]!]!, CHAR_LEN, out, offset)
  }
  let sum = codes[0]!
  for (let i = 1; i < numCodes; i++) {
    sum += codes[i]! * i
  }
  offset = appendPattern(PATTERNS[sum % 103]!, CHAR_LEN, out, offset)
  appendPattern(STOP_PATTERN, STOP_CODE_LEN, out, offset)
  return out
}

export function code128EncodeGs1 (str: string): Uint8Array {
  let raw = ''
  for (let i = 0; i < str.length; i++) {
    if (str.startsWith('[FNC1]', i)) {
      raw += FNC1
      i += 5
    } else if (str[i] !== ' ') {
      raw += str[i]
    }
  }
  return encodeRaw(raw)
}
