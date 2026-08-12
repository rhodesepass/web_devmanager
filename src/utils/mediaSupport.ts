/**
 * 素材导入前后的浏览器侧胶水：把 editor-core/mediaProbe 的纯解析结果接到实际的
 * canPlayType 探测上。editor-core 不许碰 DOM，所以探测实现留在这一层。
 */

import {
  blobReader,
  describeImportProblem,
  judgeSupport,
  MediaImportError,
  probeMedia,
  sniffContainer,
} from '@/editor-core/mediaProbe'

function canPlayType (type: string): string {
  return document.createElement('video').canPlayType(type)
}

async function inspect (file: File) {
  const probe = await probeMedia(blobReader(file))
  return { probe, judgement: judgeSupport(probe, canPlayType) }
}

/**
 * 导入前预检：只有能明确判死才拦（canPlayType 对精确 codec string 返回空串）。
 * 拦在这里既省掉等浏览器加载的时间，也盖住「元数据读得到但解不出画面」那种
 * 更难查的情况。判不准一律放行，交给浏览器实际加载。
 */
export async function precheckVideoImport (file: File): Promise<MediaImportError | null> {
  const { probe, judgement } = await inspect(file)
  if (judgement.verdict !== 'unsupported') {
    return null
  }
  return new MediaImportError(describeImportProblem(file.name, probe, judgement))
}

/** 浏览器已经拒绝之后，补出具体原因 */
export async function explainVideoFailure (file: File): Promise<MediaImportError> {
  const { probe, judgement } = await inspect(file)
  return new MediaImportError(describeImportProblem(file.name, probe, judgement))
}

/**
 * 判断当作视频还是图片处理。
 * file.type 由系统 MIME 库给，.mkv/.ts/裸流经常是空的 —— 这类文件靠文件头兜底，
 * 否则会掉进图片分支报出「图片加载失败」这种完全误导的提示。
 */
export async function classifyMediaKind (file: File): Promise<'video' | 'image'> {
  if (file.type.startsWith('video/')) {
    return 'video'
  }
  if (file.type.startsWith('image/')) {
    return 'image'
  }
  const head = await blobReader(file).read(0, 64)
  return sniffContainer(head) === 'unknown' ? 'image' : 'video'
}
