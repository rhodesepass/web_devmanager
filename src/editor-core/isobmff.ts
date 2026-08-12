/** ISO-BMFF（MP4/MOV）box 遍历原语，导出产物校验与素材导入探测共用。 */

export interface BoxRange {
  type: string
  /** 载荷起点（跳过 box 头） */
  start: number
  end: number
}

export function readU32 (data: Uint8Array, offset: number): number {
  return (
    (data[offset] << 24 | data[offset + 1] << 16 | data[offset + 2] << 8 | data[offset + 3]) >>> 0
  )
}

export function writeU32 (data: Uint8Array, offset: number, value: number): void {
  data[offset] = (value >>> 24) & 0xFF
  data[offset + 1] = (value >>> 16) & 0xFF
  data[offset + 2] = (value >>> 8) & 0xFF
  data[offset + 3] = value & 0xFF
}

export function boxType (data: Uint8Array, offset: number): string {
  return String.fromCodePoint(data[offset], data[offset + 1], data[offset + 2], data[offset + 3])
}

/** 遍历 [start, end) 内的一层 box */
export function* iterBoxes (data: Uint8Array, start: number, end: number): Generator<BoxRange> {
  let offset = start
  while (offset + 8 <= end) {
    let size = readU32(data, offset)
    const type = boxType(data, offset + 4)
    let headerSize = 8
    if (size === 1) {
      // 64 位 largesize：高 32 位超界的文件不可能塞进内存，取低 32 位
      headerSize = 16
      size = readU32(data, offset + 12)
    } else if (size === 0) {
      size = end - offset
    }
    if (size < headerSize || offset + size > end) {
      return
    }
    yield { type, start: offset + headerSize, end: offset + size }
    offset += size
  }
}

export function findBox (
  data: Uint8Array,
  start: number,
  end: number,
  path: string[],
): BoxRange | null {
  let range: BoxRange | null = null
  let s = start
  let e = end
  for (const segment of path) {
    range = null
    for (const box of iterBoxes(data, s, e)) {
      if (box.type === segment) {
        range = box
        break
      }
    }
    if (!range) {
      return null
    }
    s = range.start
    e = range.end
  }
  return range
}

export function findAllBoxes (
  data: Uint8Array,
  start: number,
  end: number,
  type: string,
): BoxRange[] {
  const out: BoxRange[] = []
  for (const box of iterBoxes(data, start, end)) {
    if (box.type === type) {
      out.push(box)
    }
  }
  return out
}

/** 第一条 video trak（与设备 demuxer「取首条」的行为一致） */
export function findVideoTrak (data: Uint8Array, moov: BoxRange): BoxRange | null {
  for (const trak of findAllBoxes(data, moov.start, moov.end, 'trak')) {
    const hdlr = findBox(data, trak.start, trak.end, ['mdia', 'hdlr'])
    if (hdlr && boxType(data, hdlr.start + 8) === 'vide') {
      return trak
    }
  }
  return null
}
