import type { FlashEvent, RenderedLogo } from '@/flash'
import type { FlashManifest, ManifestFile } from '@/types/flashManifest'
import { computed, ref, shallowRef, watch } from 'vue'
import {
  DfuNotReadyError,
  DTBS_SLOT_SIZE,
  isPoorlyCompressed,
  KNOWN_RESOLUTIONS,
  renderLogo,
  runSplashDfuStage,
  runSplashFelStage,
} from '@/flash'
import { isWebUsbSupported } from '@/utils/browser'
import {
  downloadManifestFile,
  fetchFlashManifest,
  getTargetFile,
} from '@/utils/flashManifest'
import { useNotifications } from './useNotifications'
import { useTransferLock } from './useTransferLock'

type Stage = 'idle' | 'fel-running' | 'awaiting-dfu' | 'dfu-running' | 'done' | 'failed'
export type FelbootSource = 'manifest' | 'manual'

/** manifest-v3 对任意 rev/screen 组合返回同一份文档，这里只影响服务端统计 */
const MANIFEST_STAT_REV = '0.6'
const MANIFEST_STAT_SCREEN = 'hsd'

export interface LogoPreview {
  width: number
  height: number
  gzBytes: number
  rawBytes: number
  /** 压缩率 > 50%，多半装不进 dtbs slot */
  poor: boolean
  dataUrl: string
}

function previewToDataUrl (logo: RenderedLogo): string {
  const canvas = document.createElement('canvas')
  canvas.width = logo.width
  canvas.height = logo.height
  canvas.getContext('2d')!.putImageData(logo.preview, 0, 0)
  return canvas.toDataURL('image/png')
}

export function useBootLogo () {
  const { notify } = useNotifications()
  const transferLock = useTransferLock()

  const isSupported = ref(isWebUsbSupported())

  const stage = ref<Stage>('idle')
  const status = ref('')
  const error = ref<string | null>(null)
  const logs = ref<string[]>([])
  const progressLabel = ref<string | null>(null)
  const progressDone = ref(0)
  const progressTotal = ref(0)

  const imageFile = ref<File | null>(null)
  const imageBitmap = shallowRef<ImageBitmap | null>(null)
  const previews = ref<LogoPreview[]>([])
  const rendering = ref(false)

  const felbootSource = ref<FelbootSource>('manifest')
  const felbootFile = ref<File | null>(null)
  const felbootBytes = shallowRef<Uint8Array | null>(null)
  const manifest = ref<FlashManifest | null>(null)
  const manifestLoading = ref(false)
  const manifestError = ref<string | null>(null)
  const downloadingFirmware = ref(false)

  const running = computed(() => stage.value === 'fel-running' || stage.value === 'dfu-running')
  const done = computed(() => stage.value === 'done')
  const awaitingDfu = computed(() => stage.value === 'awaiting-dfu')

  const manifestEntry = computed(() => manifest.value?.manifest[0] ?? null)

  const felbootReady = computed(() =>
    felbootSource.value === 'manifest' ? !!manifestEntry.value : !!felbootFile.value)

  const canStart = computed(() =>
    stage.value !== 'fel-running'
    && stage.value !== 'dfu-running'
    && stage.value !== 'awaiting-dfu'
    && !!imageBitmap.value
    && felbootReady.value)

  const progress = computed(() => {
    if (progressTotal.value <= 0) {
      return null
    }
    return Math.min(1, progressDone.value / progressTotal.value)
  })

  function appendLog (line: string, resetProgress = false) {
    logs.value = [...logs.value, line]
    status.value = line
    if (resetProgress) {
      progressLabel.value = line
      progressDone.value = 0
      progressTotal.value = 0
    }
  }

  function enableLockOverlay () {
    if (stage.value === 'fel-running' || stage.value === 'dfu-running') {
      transferLock.setOverlay(true)
    }
  }

  function handleEvent (event: FlashEvent) {
    switch (event.type) {
      case 'step': {
        appendLog(event.title, true)
        transferLock.update(event.title, 0, 0)
        enableLockOverlay()
        break
      }
      case 'log': {
        appendLog(event.message)
        break
      }
      case 'waiting': {
        const detail = `等待设备: ${event.mode}`
        appendLog(detail, true)
        transferLock.update(detail, 0, 0)
        break
      }
      case 'progress': {
        status.value = `${progressLabel.value ?? '进度'} ${event.done}/${event.total}`
        progressDone.value = event.done
        progressTotal.value = event.total
        transferLock.update(progressLabel.value ?? status.value, event.done, event.total)
        enableLockOverlay()
        break
      }
      case 'done': {
        appendLog('开机 Logo 已写入')
        stage.value = 'done'
        status.value = '完成，设备将继续启动并显示新 Logo'
        progressLabel.value = '完成'
        progressDone.value = 1
        progressTotal.value = 1
        transferLock.end()
        notify('开机 Logo 已更新', 'success')
        break
      }
      case 'failed': {
        reportFailure(event.reason)
        break
      }
    }
  }

  function reportFailure (msg: string) {
    error.value = msg
    appendLog(`失败: ${msg}`)
    stage.value = 'failed'
    status.value = '失败'
    transferLock.end()
    notify(msg.split('\n')[0], 'error')
  }

  async function setImage (file: File | null) {
    imageFile.value = file
    imageBitmap.value = null
    previews.value = []
    if (!file) {
      return
    }
    rendering.value = true
    try {
      const bitmap = await createImageBitmap(file)
      imageBitmap.value = bitmap
      previews.value = KNOWN_RESOLUTIONS.map(({ width, height }) => {
        const rendered = renderLogo(bitmap, width, height)
        return {
          width,
          height,
          gzBytes: rendered.gz.length,
          rawBytes: rendered.raw.length,
          poor: isPoorlyCompressed(rendered),
          dataUrl: previewToDataUrl(rendered),
        }
      })
    } catch (error_: unknown) {
      const msg = error_ instanceof Error ? error_.message : String(error_)
      notify(`图片解码失败：${msg}`, 'error')
      imageFile.value = null
    } finally {
      rendering.value = false
    }
  }

  async function loadManifest () {
    manifestLoading.value = true
    manifestError.value = null
    manifest.value = null
    felbootBytes.value = null
    try {
      manifest.value = await fetchFlashManifest(MANIFEST_STAT_REV, MANIFEST_STAT_SCREEN)
    } catch (error_: unknown) {
      manifestError.value = error_ instanceof Error ? error_.message : String(error_)
    } finally {
      manifestLoading.value = false
    }
  }

  /** 确保 felboot 就绪（清单下载或读本地文件）。下载完会缓存，重试不再拉网络 */
  async function prepareFelboot (): Promise<boolean> {
    if (felbootBytes.value) {
      return true
    }

    if (felbootSource.value === 'manual') {
      if (!felbootFile.value) {
        return false
      }
      felbootBytes.value = new Uint8Array(await felbootFile.value.arrayBuffer())
      return true
    }

    const entry = manifestEntry.value
    const mirror = manifest.value?.availableMirror[0]
    if (!entry || !mirror) {
      reportFailure('固件清单尚未加载')
      return false
    }
    // splash 模式不分 nand/sd，felboot 两个目标是同一个文件
    const meta: ManifestFile | undefined = getTargetFile(entry, 'nand', 'felboot')
    if (!meta) {
      reportFailure(`固件版本 ${entry.version} 缺少 FEL U-Boot 文件信息`)
      return false
    }

    downloadingFirmware.value = true
    transferLock.begin('下载 FEL U-Boot')
    try {
      appendLog(`正在下载 FEL U-Boot: ${meta.name}（${entry.title}）...`, true)
      felbootBytes.value = await downloadManifestFile(
        mirror,
        entry.version,
        meta,
        (loaded, total) => {
          progressDone.value = loaded
          progressTotal.value = total ?? 0
          transferLock.update(meta.name, loaded, total ?? 0)
        },
      )
      appendLog('FEL U-Boot 下载完成')
      return true
    } catch (error_: unknown) {
      const msg = error_ instanceof Error ? error_.message : String(error_)
      reportFailure(`下载 FEL U-Boot 失败：${msg}`)
      return false
    } finally {
      downloadingFirmware.value = false
      if (stage.value === 'idle' || stage.value === 'failed') {
        transferLock.end()
      }
    }
  }

  async function startFelStage (): Promise<void> {
    if (!canStart.value || !felbootBytes.value) {
      return
    }
    error.value = null
    logs.value = ['开始 FEL 阶段...']
    progressLabel.value = '准备'
    progressDone.value = 0
    progressTotal.value = 0
    stage.value = 'fel-running'
    transferLock.begin('更换开机 Logo', 'FEL 阶段', { overlay: false })

    try {
      await runSplashFelStage({ felboot: felbootBytes.value }, handleEvent)
      stage.value = 'awaiting-dfu'
      appendLog('FEL 阶段完成，等待 DFU 设备授权...', true)
      transferLock.setOverlay(false)
      transferLock.update('等待 DFU 设备授权…', 0, 0)
    } catch (error_: unknown) {
      const msg = error_ instanceof Error ? error_.message : String(error_)
      reportFailure(msg)
    }
  }

  async function continueDfuStage (): Promise<void> {
    if (stage.value !== 'awaiting-dfu' || !imageBitmap.value) {
      return
    }
    error.value = null
    stage.value = 'dfu-running'
    transferLock.update('DFU 阶段', 0, 0)
    appendLog('开始 DFU 阶段...', true)

    try {
      await runSplashDfuStage(imageBitmap.value, handleEvent)
    } catch (error_: unknown) {
      const msg = error_ instanceof Error ? error_.message : String(error_)
      if (error_ instanceof DfuNotReadyError) {
        stage.value = 'awaiting-dfu'
        appendLog(`${msg}；请等待设备就绪后再次点击按钮`, true)
        transferLock.setOverlay(false)
        transferLock.update('等待 DFU 设备授权…', 0, 0)
        notify('DFU 设备尚未就绪，请稍后重试', 'warning')
      } else {
        reportFailure(msg)
      }
    }
  }

  function resetState () {
    stage.value = 'idle'
    error.value = null
    status.value = ''
    logs.value = []
    progressLabel.value = null
    progressDone.value = 0
    progressTotal.value = 0
    transferLock.end()
  }

  watch(felbootSource, () => {
    felbootBytes.value = null
    if (felbootSource.value === 'manifest' && !manifest.value) {
      loadManifest()
    }
  })

  watch(felbootFile, () => {
    if (felbootSource.value === 'manual') {
      felbootBytes.value = null
    }
  })

  loadManifest()

  return {
    isSupported,
    slotSize: DTBS_SLOT_SIZE,
    stage,
    running,
    done,
    awaitingDfu,
    status,
    error,
    logs,
    progress,
    progressLabel,
    progressDone,
    progressTotal,
    imageFile,
    previews,
    rendering,
    felbootSource,
    felbootFile,
    manifestEntry,
    manifestLoading,
    manifestError,
    downloadingFirmware,
    canStart,
    setImage,
    loadManifest,
    prepareFelboot,
    startFelStage,
    continueDfuStage,
    resetState,
  }
}
