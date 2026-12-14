import type { ClaimedDfuInterface } from './dfu'
import type { RenderedLogo } from './logo'
import type { FlashEvent, FlashFiles, FlashSelection, FlashTarget } from './types'
import type { OpenedUsb } from './usbFlash'
import { DFU_PRODUCT_ID, DFU_VENDOR_ID } from './constants'
import { DDR_PAYLOAD } from './ddrPayload'
import {
  detachDfuDevice,
  DfuClient,
  downloadDfuImage,
  findAndClaimDfuAlt,
  listDfuAlts,
  releaseDfuInterface,
  uploadDfuImage,
} from './dfu'
import { F1c100sChip } from './f1c100s'
import { FelClient, recoverFelClient } from './fel'
import { DTBS_SLOT_SIZE, Fit, NAND_PAGE, parseBootEnv, scanLogos, screenResolution } from './fit'
import { renderLogo } from './logo'
import { SpiNand } from './spiNand'
import { FLASH_FLAG_NAND_SCRUB, FLASH_FLAG_WIPE_USERDATA } from './types'
import {
  awaitDfuAuthorized,
  closeUsb,
  connectDfuInteractive,
  connectFelInteractive,
  getAuthorizedDevice,
  openUsbDevice,
} from './usbFlash'

export type FlashEventHandler = (event: FlashEvent) => void

// 新方法（flash.py 方案）用到的固定地址
const DDR_PAYLOAD_ADDR = 0x00_00_88_00
const DDR_MAILBOX = 0x5c
const DDR_MAILBOX_MAGIC = 0x58
const DRAM_BOOTINFO_ADDR = 0x80_00_00_00
const DRAM_UBOOT_ADDR = 0x81_70_00_00
const FEL_WRITE_CHUNK = 64 * 1024

function buildBootEnv (rev: string, screen: string): Uint8Array {
  const text = `device_rev=${rev}\nscreen=${screen}\n`
  const encoded = new TextEncoder().encode(text)
  const out = new Uint8Array(encoded.length + 1)
  out.set(encoded)
  out[encoded.length] = 0
  return out
}

/**
 * 构造 flash.py 里 make_bootinfo 写的 .bootinfo.txt（Mostima_ 信箱 header）：
 *   0x00 magic "Mostima_" / 0x08 boot_type / 0x09 flags / 0x0a 2B padding
 *   0x0c u32 LE payload 长度（含结尾 NUL）/ 0x10 payload（env 文本）
 */
function buildBootInfo (
  payload: Uint8Array,
  bootType: number,
  flags: number,
): Uint8Array {
  const out = new Uint8Array(8 + 4 + 4 + payload.length)
  out.set(new TextEncoder().encode('Mostima_'), 0)
  out[8] = bootType
  out[9] = flags & 0xff
  new DataView(out.buffer).setUint32(12, payload.length, true)
  out.set(payload, 16)
  return out
}

/** 上传 DDR 初始化 payload 并执行（等价 xfel ddr），返回容量 MB */
async function initDdr (fel: FelClient): Promise<number> {
  await fel.write32(DDR_MAILBOX, 0)
  await fel.write(DDR_PAYLOAD_ADDR, DDR_PAYLOAD)
  await fel.exec(DDR_PAYLOAD_ADDR)
  const mailbox = await fel.read32(DDR_MAILBOX)
  if ((mailbox >>> 24) !== DDR_MAILBOX_MAGIC) {
    throw new Error('DDR 初始化失败：payload 自检未通过（信箱无成功标记）')
  }
  return mailbox & 0xff_ff_ff
}

/** 分块写内存并上报进度（FelClient.write 内部虽已分块，但不回调进度） */
async function felWriteWithProgress (
  fel: FelClient,
  address: number,
  data: Uint8Array,
  onEvent: FlashEventHandler,
): Promise<void> {
  for (let off = 0; off < data.length; off += FEL_WRITE_CHUNK) {
    const end = Math.min(off + FEL_WRITE_CHUNK, data.length)
    await fel.write(address + off, data.subarray(off, end))
    onEvent({ type: 'progress', done: end, total: data.length })
  }
}

const DFU_CLAIM_RETRY_MS = 20_000

function sleep (ms: number): Promise<void> {
  return new Promise(resolve => setTimeout(resolve, ms))
}

/**
 * 连接/claim 阶段的失败（设备正在擦除、刚重新枚举、授权已失效等）。
 * 调用方据此回到「等待点击」状态让用户重试，而不是把整次烧录判死。
 */
export class DfuNotReadyError extends Error {}

/**
 * 在已打开的句柄上 claim 目标 alt 并用 GETSTATUS 探活；失败则丢掉句柄，
 * 从 getDevices() 重新取设备对象重试（设备重新枚举后旧句柄必然失效）。
 *
 * 注意 Chrome 的 WebUSB 授权按 (VID, PID, iSerial) 记忆——本机 gadget
 * 没有 iSerial，授权只对当次枚举有效，重新枚举后 getDevices() 会拿不到
 * 设备。这里不弹窗（弹窗必须在用户手势里），拿不到就抛 DfuNotReadyError
 * 让用户再点一次按钮。
 */
async function claimDfuWithRetry (
  initial: OpenedUsb,
  altName: string,
  log: (message: string) => void,
): Promise<{ opened: OpenedUsb, claim: ClaimedDfuInterface }> {
  const deadline = Date.now() + DFU_CLAIM_RETRY_MS
  let opened: OpenedUsb | null = initial
  let lastMessage = ''
  let first = true
  while (true) {
    try {
      if (!opened) {
        const device = await getAuthorizedDevice(DFU_VENDOR_ID, DFU_PRODUCT_ID)
        if (!device) {
          throw new Error('设备重新枚举后授权已失效')
        }
        opened = await openUsbDevice(device, { requireBulk: false, claimInterface: false })
      }
      const claim = await findAndClaimDfuAlt(opened, altName, first ? log : undefined)
      await new DfuClient(opened.device, claim.interfaceNumber).getStatus()
      return { opened, claim }
    } catch (error: unknown) {
      const message = error instanceof Error ? error.message : String(error)
      if (first || message !== lastMessage) {
        log(`DFU 设备尚未就绪（${message}），重试中...`)
      }
      lastMessage = message
      first = false
      if (opened) {
        await closeUsb(opened, false)
        opened = null
      }
      if (Date.now() >= deadline) {
        throw new DfuNotReadyError(`DFU(${altName}) 设备未就绪：${lastMessage}`)
      }
      await sleep(1000)
    }
  }
}

async function dfuWriteClaimed (
  opened: OpenedUsb,
  claim: ClaimedDfuInterface,
  stepTitle: string,
  data: Uint8Array,
  onEvent: FlashEventHandler,
  log: (message: string) => void,
): Promise<void> {
  onEvent({ type: 'step', title: stepTitle })
  await downloadDfuImage(
    opened.device,
    claim.interfaceNumber,
    data,
    2048,
    (done, total) => onEvent({ type: 'progress', done, total }),
    log,
  )
  await releaseDfuInterface(opened.device, claim)
}

/**
 * Probe FEL with no destructive operations. Reads the chip id only.
 * MUST be called synchronously from a user gesture.
 */
export async function probeFel (onEvent: FlashEventHandler): Promise<void> {
  onEvent({ type: 'log', message: '正在请求 FEL 设备授权...' })
  const opened = await connectFelInteractive()
  try {
    const fel = new FelClient(opened)
    const version = await fel.version()
    onEvent({
      type: 'log',
      message: `FEL chip id=0x${version.id.toString(16).padStart(8, '0')}`,
    })
  } finally {
    await closeUsb(opened)
  }
}

/**
 * Probe DFU with no destructive operations. Lists boot/rootfs alt settings.
 * MUST be called synchronously from a user gesture.
 */
export async function probeDfu (onEvent: FlashEventHandler): Promise<void> {
  onEvent({ type: 'log', message: '正在请求 DFU 设备授权...' })
  const opened = await connectDfuInteractive()
  const log = (message: string) => onEvent({ type: 'log', message })
  try {
    const alts = await listDfuAlts(opened)
    onEvent({
      type: 'log',
      message: `DFU 共 ${alts.length} 个 alt: ${alts.map(a =>
        `${a.alternateSetting}=${a.interfaceName ?? '<none>'}`,
      ).join(', ')}`,
    })

    const boot = await findAndClaimDfuAlt(opened, 'boot', log)
    await releaseDfuInterface(opened.device, boot)

    const root = await findAndClaimDfuAlt(opened, 'rootfs', log)
    await releaseDfuInterface(opened.device, root)
  } finally {
    await closeUsb(opened, false)
  }
}

/**
 * Run the FEL stage: erase NAND, write U-Boot/bootenv, then watchdog reset
 * the device into DFU mode. MUST be called synchronously from a user gesture
 * (the FEL chooser will appear if the device is not yet authorized).
 *
 * After this call returns, the device will reboot into DFU mode and the user
 * must press a "continue" button in a fresh user gesture to proceed.
 */
export async function runFlashFelStage (
  selection: FlashSelection,
  files: Pick<FlashFiles, 'uboot'>,
  onEvent: FlashEventHandler,
): Promise<void> {
  onEvent({ type: 'log', message: '正在请求 FEL 设备授权...' })
  let opened: OpenedUsb
  try {
    opened = await connectFelInteractive()
  } catch (error: unknown) {
    const msg = error instanceof Error ? error.message : String(error)
    throw new Error(`FEL 授权失败：${msg}`, { cause: error })
  }

  try {
    const fel = new FelClient(opened)
    let version
    try {
      version = await fel.version()
    } catch (error: unknown) {
      const msg = error instanceof Error ? error.message : String(error)
      throw new Error(`FEL 探测失败：${msg}（请确认设备已进入 FEL 模式）`, { cause: error })
    }
    onEvent({
      type: 'log',
      message: `FEL chip id=0x${version.id.toString(16).padStart(8, '0')}`,
    })

    const chip = new F1c100sChip(fel)
    const nand = new SpiNand(fel, chip)
    const ctx = await nand.initialize()
    onEvent({ type: 'log', message: `SPI NAND: ${ctx.info.name}` })

    const bootEnv = buildBootEnv(selection.rev, selection.screen)

    onEvent({ type: 'step', title: '擦除 SPI NAND' })
    await nand.erase(ctx, 0x10_00_00, 0xC0_00_00, (done, total) => {
      onEvent({ type: 'progress', done, total })
    })

    onEvent({ type: 'step', title: '写入 U-Boot' })
    await nand.write(ctx, 0, files.uboot, (done, total) => {
      onEvent({ type: 'progress', done, total })
    })

    onEvent({ type: 'step', title: '写入 bootenv' })
    await nand.write(ctx, 0xF_A0_00, bootEnv, (done, total) => {
      onEvent({ type: 'progress', done, total })
    })

    onEvent({ type: 'step', title: '重启到 DFU' })
    await chip.resetWithWatchdog()
  } finally {
    await closeUsb(opened)
  }

  onEvent({
    type: 'log',
    message: '设备已重启进入 DFU 模式，请点击「继续 DFU 烧录」按钮以授权 DFU 设备并继续。',
  })
}

/**
 * Run the DFU stage: download boot, then rootfs. The first boot DFU connect
 * MUST be called synchronously from a user gesture; the rootfs stage will
 * automatically reuse the same authorized device (no extra prompt).
 */
export async function runFlashDfuStage (
  files: Pick<FlashFiles, 'boot' | 'rootfs'>,
  onEvent: FlashEventHandler,
): Promise<void> {
  onEvent({ type: 'log', message: '正在请求 DFU 设备授权...' })
  let openedDfuBoot: OpenedUsb
  try {
    openedDfuBoot = await connectDfuInteractive()
  } catch (error: unknown) {
    const msg = error instanceof Error ? error.message : String(error)
    throw new Error(`DFU 授权失败：${msg}（请确认设备已重启进入 DFU 模式）`, { cause: error })
  }

  const log = (message: string) => onEvent({ type: 'log', message })
  try {
    const alts = await listDfuAlts(openedDfuBoot)
    log(`DFU 共 ${alts.length} 个 alt: ${alts.map(a =>
      `${a.alternateSetting}=${a.interfaceName ?? '<none>'}`,
    ).join(', ')}`)

    const bootClaim = await findAndClaimDfuAlt(openedDfuBoot, 'boot', log)
    onEvent({ type: 'step', title: '烧录 boot 分区' })
    await downloadDfuImage(
      openedDfuBoot.device,
      bootClaim.interfaceNumber,
      files.boot,
      2048,
      (done, total) => onEvent({ type: 'progress', done, total }),
      log,
    )
    await releaseDfuInterface(openedDfuBoot.device, bootClaim)
  } finally {
    await closeUsb(openedDfuBoot, false)
  }

  onEvent({ type: 'waiting', mode: 'DFU(rootfs)' })
  let openedDfuRoot: OpenedUsb
  try {
    openedDfuRoot = await awaitDfuAuthorized(60_000)
  } catch {
    const existing = await getAuthorizedDevice(DFU_VENDOR_ID, DFU_PRODUCT_ID)
    if (!existing) {
      throw new Error('rootfs 阶段未检测到已授权的 DFU 设备，请重新插拔后再试')
    }
    openedDfuRoot = await openUsbDevice(existing, { requireBulk: false, claimInterface: false })
  }

  try {
    const rootClaim = await findAndClaimDfuAlt(openedDfuRoot, 'rootfs', log)
    onEvent({ type: 'step', title: '烧录 rootfs 分区' })
    await downloadDfuImage(
      openedDfuRoot.device,
      rootClaim.interfaceNumber,
      files.rootfs,
      2048,
      (done, total) => onEvent({ type: 'progress', done, total }),
      log,
    )
    await releaseDfuInterface(openedDfuRoot.device, rootClaim)
  } finally {
    await closeUsb(openedDfuRoot, false)
  }

  onEvent({ type: 'done' })
}

// ===========================================================================
// 新烧录方法（移植自 ../buildroot/flash.py）
//
// 与老方法的差别只在 FEL 阶段：不再用 FEL 直接擦写 SPI NAND，而是先初始化
// DDR，把引导信息（Mostima 头 + bootenv）写到 DRAM 0x80000000，再把
// u-boot.bin 载入 0x81700000 执行。该 u-boot 起来后自身提供 DFU，
// 依次接收 uboot / boot / rootfs 三个分区并落盘（NAND 或 SD 由 boot_type 决定）。
// ===========================================================================

async function runFelStageNewBody (
  opened: OpenedUsb,
  selection: FlashSelection,
  target: FlashTarget,
  flags: number,
  files: Pick<FlashFiles, 'felboot'>,
  onEvent: FlashEventHandler,
): Promise<void> {
  const fel = new FelClient(opened)
  let version
  try {
    version = await fel.version()
  } catch (error: unknown) {
    const msg = error instanceof Error ? error.message : String(error)
    throw new Error(`FEL 探测失败：${msg}（请确认设备已进入 FEL 模式）`, { cause: error })
  }
  onEvent({
    type: 'log',
    message: `FEL chip id=0x${version.id.toString(16).padStart(8, '0')}`,
  })

  onEvent({ type: 'step', title: '初始化 DDR' })
  const sizeMb = await initDdr(fel)
  onEvent({ type: 'log', message: `DDR 初始化完成，容量 ${sizeMb}MB` })

  onEvent({ type: 'step', title: '写入引导信息' })
  const bootType = target === 'nand' ? 0x01 : 0x02
  // SD 流程只认 WIPE_USERDATA，scrub 是 NAND 专用（对齐 flash.py 的 flash_sd）
  const effectiveFlags = target === 'nand' ? flags : (flags & FLASH_FLAG_WIPE_USERDATA)
  await fel.write(DRAM_BOOTINFO_ADDR, buildBootInfo(
    buildBootEnv(selection.rev, selection.screen),
    bootType,
    effectiveFlags,
  ))
  onEvent({
    type: 'log',
    message: `引导目标：${target === 'nand' ? 'NAND(系统盘)' : 'SD(数据盘)'}，`
      + `device_rev=${selection.rev} screen=${selection.screen}`
      + `，flags=0x${effectiveFlags.toString(16).padStart(2, '0')}`,
  })
  if (effectiveFlags & FLASH_FLAG_NAND_SCRUB) {
    onEvent({ type: 'log', message: '已选择全片强制擦除并重扫坏块，该步骤耗时较长，中途请勿断电' })
  } else if (effectiveFlags & FLASH_FLAG_WIPE_USERDATA) {
    onEvent({ type: 'log', message: '已选择清除用户数据分区' })
  }

  onEvent({ type: 'step', title: '载入 U-Boot 到内存' })
  await felWriteWithProgress(fel, DRAM_UBOOT_ADDR, files.felboot, onEvent)

  onEvent({ type: 'step', title: '执行 U-Boot' })
  await fel.exec(DRAM_UBOOT_ADDR)
}

const FEL_STAGE_ATTEMPTS = 3

/**
 * FEL 阶段公共壳：授权 -> 跑 body -> 出错时 USB 端口复位后从头重试。
 * 必须在用户手势内同步调用（会弹 FEL 授权窗）。
 *
 * 首次进入 FEL 后第一笔大块 transferOut 偶发出错，而设备本身仍留在
 * FEL 模式——USB 端口复位（recoverFelClient）后从头重跑一遍即可恢复，
 * 故整个阶段自动重试（等价于用户手点第二次）。
 */
async function runFelWithRetry (
  onEvent: FlashEventHandler,
  body: (opened: OpenedUsb) => Promise<void>,
): Promise<void> {
  onEvent({ type: 'log', message: '正在请求 FEL 设备授权...' })
  let opened: OpenedUsb
  try {
    opened = await connectFelInteractive()
  } catch (error: unknown) {
    const msg = error instanceof Error ? error.message : String(error)
    throw new Error(`FEL 授权失败：${msg}`, { cause: error })
  }

  try {
    for (let attempt = 1; ; attempt++) {
      try {
        await body(opened)
        break
      } catch (error: unknown) {
        const msg = error instanceof Error ? error.message : String(error)
        if (attempt >= FEL_STAGE_ATTEMPTS || msg.includes('已断开')) {
          throw error
        }
        onEvent({
          type: 'log',
          message: `FEL 传输出错（${msg}），复位设备后自动重试（第 ${attempt + 1}/${FEL_STAGE_ATTEMPTS} 次）...`,
        })
        const recovered = await recoverFelClient(opened)
        opened = recovered.opened
      }
    }
  } finally {
    await closeUsb(opened)
  }
}

/**
 * 新方法 FEL 阶段：DDR 初始化 -> 写引导信息 -> 载入并执行 u-boot。
 * 必须在用户手势内同步调用（会弹 FEL 授权窗）。返回后设备会自行进入 DFU。
 */
export async function runFlashFelStageNew (
  selection: FlashSelection,
  target: FlashTarget,
  flags: number,
  files: Pick<FlashFiles, 'felboot'>,
  onEvent: FlashEventHandler,
): Promise<void> {
  await runFelWithRetry(onEvent, opened =>
    runFelStageNewBody(opened, selection, target, flags, files, onEvent))

  onEvent({
    type: 'log',
    message: '设备正在启动 U-Boot 并进入 DFU 模式，请点击「继续 DFU 烧录」按钮以授权 DFU 设备并继续。',
  })
}

export type DfuPartitionAlt = 'uboot' | 'boot' | 'rootfs'

const NEW_DFU_PARTITIONS: DfuPartitionAlt[] = ['uboot', 'boot', 'rootfs']

/**
 * 新方法 DFU 阶段：一次授权写完 uboot / boot / rootfs。设备在分区之间不再
 * 重新枚举，所以授权全程有效，只需一次用户手势（本函数内部按需弹授权窗，
 * 必须在手势内同步调用）。
 *
 * 三个分区写完后设备不会自己退出 DFU，要显式发 DFU_DETACH 告诉它收尾。
 *
 * 连接/claim 阶段的失败以 DfuNotReadyError 抛出（u-boot 可能还没起来），
 * 调用方应回到等待点击状态让用户稍后重试。
 */
export async function runFlashDfuStageNew (
  files: Pick<FlashFiles, 'uboot' | 'boot' | 'rootfs'>,
  onEvent: FlashEventHandler,
): Promise<void> {
  const log = (message: string) => onEvent({ type: 'log', message })

  onEvent({ type: 'log', message: '正在请求 DFU 设备授权...' })
  let initial: OpenedUsb
  try {
    initial = await connectDfuInteractive()
  } catch (error: unknown) {
    const msg = error instanceof Error ? error.message : String(error)
    throw new DfuNotReadyError(`DFU 授权失败：${msg}（请确认设备已进入 DFU 模式）`)
  }

  const alts = await listDfuAlts(initial)
  log(`DFU 共 ${alts.length} 个 alt: ${alts.map(a =>
    `${a.alternateSetting}=${a.interfaceName ?? '<none>'}`,
  ).join(', ')}`)

  let opened = initial
  let lastInterface: number | null = null
  try {
    for (const alt of NEW_DFU_PARTITIONS) {
      const claimed = await claimDfuWithRetry(opened, alt, log)
      opened = claimed.opened
      lastInterface = claimed.claim.interfaceNumber
      await dfuWriteClaimed(
        opened, claimed.claim, `烧录 ${alt} 分区`, files[alt], onEvent, log,
      )
    }

    if (lastInterface != null) {
      onEvent({ type: 'step', title: '通知设备退出 DFU' })
      await detachDfuDevice(opened.device, lastInterface, 1000, log)
    }
  } finally {
    await closeUsb(opened, false)
  }

  onEvent({ type: 'done' })
}

// ===========================================================================
// 开机 Logo 更换（移植自 buildroot 的 splashtool.py）
//
// FEL 阶段与新烧录方法一致，只是信箱 boot type = 3（splashflash）：该模式下
// u-boot 不擦任何东西，只暴露 dtbs / bootenv 两个 DFU alt，内核和 rootfs 碰不到。
// DFU 阶段把 dtbs slot（1MiB FIT）读回来，原地替换设备实际使用的那个分辨率的
// logo-* 节点，再写回去 —— 设备上的 DTB 版本不会被换掉。
// ===========================================================================

/** Mostima_ 信箱的 boot type：3 = 只刷 splash（见 buildroot epass README） */
const BOOT_TYPE_SPLASH = 0x03
const SPLASH_ALT_DTBS = 'dtbs'
const SPLASH_ALT_BOOTENV = 'bootenv'

/**
 * splash 版 FEL 阶段。与 runFlashFelStageNew 的差别只有信箱内容：
 * boot type 3，splashflash 不读 env payload，给个空的占位就行。
 */
export async function runSplashFelStage (
  files: Pick<FlashFiles, 'felboot'>,
  onEvent: FlashEventHandler,
): Promise<void> {
  await runFelWithRetry(onEvent, async opened => {
    const fel = new FelClient(opened)
    let version
    try {
      version = await fel.version()
    } catch (error: unknown) {
      const msg = error instanceof Error ? error.message : String(error)
      throw new Error(`FEL 探测失败：${msg}（请确认设备已进入 FEL 模式）`, { cause: error })
    }
    onEvent({
      type: 'log',
      message: `FEL chip id=0x${version.id.toString(16).padStart(8, '0')}`,
    })

    onEvent({ type: 'step', title: '初始化 DDR' })
    const sizeMb = await initDdr(fel)
    onEvent({ type: 'log', message: `DDR 初始化完成，容量 ${sizeMb}MB` })

    onEvent({ type: 'step', title: '写入引导信息' })
    await fel.write(
      DRAM_BOOTINFO_ADDR,
      buildBootInfo(new Uint8Array([0]), BOOT_TYPE_SPLASH, 0),
    )
    onEvent({ type: 'log', message: '引导模式：仅更换开机 Logo（不触碰内核与用户数据）' })

    onEvent({ type: 'step', title: '载入 U-Boot 到内存' })
    await felWriteWithProgress(fel, DRAM_UBOOT_ADDR, files.felboot, onEvent)

    onEvent({ type: 'step', title: '执行 U-Boot' })
    await fel.exec(DRAM_UBOOT_ADDR)
  })

  onEvent({
    type: 'log',
    message: '设备正在启动 U-Boot 并进入 DFU 模式，请点击「继续写入」按钮以授权 DFU 设备并继续。',
  })
}

/** splash 装不进 slot 时把话说明白 —— 光报个字节数没人知道该改什么 */
function splashTooBigMessage (
  newTotal: number,
  logo: RenderedLogo,
  node: string,
  budget: number,
): string {
  const ratio = logo.gz.length / logo.raw.length * 100
  const lines = [
    `新 FIT ${newTotal} 字节，装不进 ${DTBS_SLOT_SIZE} 字节的 dtbs slot`
    + `（超出 ${newTotal - DTBS_SLOT_SIZE} 字节）。`,
    `${node} 压缩后 ${logo.gz.length} 字节（raw 的 ${ratio.toFixed(0)}%），`
    + `留给全部 logo 的预算约 ${budget} 字节。`,
    ratio > 50
      ? '这张图基本没压动 —— 照片类图像截成 RGB565 后低位近似随机，gzip 找不到重复串。'
      + '换成纯色块/少渐变/少纹理的图，或者把图缩小放在黑底中间（黑边几乎不占体积）。'
      : '把画面简化一些（减少颜色数和细节）就能压下去。']
  return lines.join('\n')
}

/**
 * splash 版 DFU 阶段：读 bootenv 拿 screen -> 读 dtbs slot -> 从该屏 overlay 的
 * srgn,panel-timing 推出分辨率 -> 只替换设备实际使用的 logo 节点 -> 写回 -> 退出
 * DFU 继续启动。大小超出 slot 时在写入前就中止，设备不会被碰。
 *
 * 必须在用户手势内同步调用（会弹 DFU 授权窗）。
 */
export async function runSplashDfuStage (
  image: CanvasImageSource & { width: number, height: number },
  onEvent: FlashEventHandler,
): Promise<void> {
  const log = (message: string) => onEvent({ type: 'log', message })

  onEvent({ type: 'log', message: '正在请求 DFU 设备授权...' })
  let initial: OpenedUsb
  try {
    initial = await connectDfuInteractive()
  } catch (error: unknown) {
    const msg = error instanceof Error ? error.message : String(error)
    throw new DfuNotReadyError(`DFU 授权失败：${msg}（请确认设备已进入 DFU 模式）`)
  }

  let opened = initial
  try {
    const alts = await listDfuAlts(opened)
    log(`DFU 共 ${alts.length} 个 alt: ${alts.map(a =>
      `${a.alternateSetting}=${a.interfaceName ?? '<none>'}`,
    ).join(', ')}`)

    // findAndClaimDfuAlt 的兜底逻辑按 uboot/boot/rootfs 布局猜 alt 号，splash
    // 模式布局不同，必须按名字精确匹配到才能继续 —— 匹配不到多半是 felboot
    // 版本太老（不认识 boot type 3），走下去只会写坏别的分区。
    const names = new Set(alts.map(a => a.interfaceName))
    if (!names.has(SPLASH_ALT_DTBS) || !names.has(SPLASH_ALT_BOOTENV)) {
      throw new Error(
        `设备没有暴露 ${SPLASH_ALT_DTBS}/${SPLASH_ALT_BOOTENV} DFU alt，`
        + '可能 FEL U-Boot 版本太老不支持只刷 splash，请改用固件清单里的最新版本',
      )
    }

    onEvent({ type: 'step', title: '读取设备 bootenv' })
    const envClaim = await claimDfuWithRetry(opened, SPLASH_ALT_BOOTENV, log)
    opened = envClaim.opened
    const envBlob = await uploadDfuImage(
      opened.device, envClaim.claim.interfaceNumber, 2048, () => {}, log,
    )
    await releaseDfuInterface(opened.device, envClaim.claim)
    const env = parseBootEnv(envBlob)
    const screen = env.screen
    if (!screen) {
      throw new Error('bootenv 里没有 screen 变量，推不出设备的屏幕分辨率，请先完整刷机一次')
    }
    log(`设备 screen=${screen}${env.device_rev ? ` device_rev=${env.device_rev}` : ''}`)

    onEvent({ type: 'step', title: '读取设备 dtbs 分区' })
    const dtbsClaim = await claimDfuWithRetry(opened, SPLASH_ALT_DTBS, log)
    opened = dtbsClaim.opened
    const slot = await uploadDfuImage(
      opened.device,
      dtbsClaim.claim.interfaceNumber,
      2048,
      done => onEvent({ type: 'progress', done, total: DTBS_SLOT_SIZE }),
      log,
    )
    await releaseDfuInterface(opened.device, dtbsClaim.claim)

    let fit: Fit
    try {
      fit = new Fit(slot)
    } catch (error: unknown) {
      const msg = error instanceof Error ? error.message : String(error)
      throw new Error(`设备上的 dtbs 分区不是合法 FIT（${msg}），请先完整刷机一次`, { cause: error })
    }

    const resolution = screenResolution(fit, screen)
    if (!resolution) {
      throw new Error(
        `FIT 里没有 screen=${screen} 的 overlay 或它没有 srgn,panel-timing，推不出分辨率`,
      )
    }
    const key = `${resolution.width}x${resolution.height}`
    log(`屏幕分辨率 ${key}（来自 fdt-screen-${screen} 的 srgn,panel-timing）`)

    const logos = scanLogos(fit)
    const needed = logos.find(l => l.node === `logo-${key}`)
    if (!needed) {
      const available = logos.map(l => l.node).join(', ') || '(一个都没有)'
      throw new Error(`FIT 里没有 logo-${key} 节点，什么都没改。FIT 里可选: ${available}`)
    }

    onEvent({ type: 'step', title: '渲染并压缩 Logo' })
    const rendered = renderLogo(image, resolution.width, resolution.height)
    log(`${needed.node} ${rendered.gz.length} bytes gz `
      + `(${(rendered.gz.length / rendered.raw.length * 100).toFixed(0)}% of ${rendered.raw.length} raw)`)

    fit.setProp(needed.propIndex, rendered.gz)
    const newItb = fit.toBytes()
    if (newItb.length > DTBS_SLOT_SIZE) {
      const logoTotal = logos.reduce(
        (sum, l) => sum + (l === needed ? rendered.gz.length : l.gzBytes), 0,
      )
      const budget = DTBS_SLOT_SIZE - (newItb.length - logoTotal)
      throw new Error(splashTooBigMessage(newItb.length, rendered, needed.node, budget))
    }
    log(`新 FIT ${newItb.length} 字节（dtbs slot 用掉 ${(newItb.length / DTBS_SLOT_SIZE * 100).toFixed(0)}%）`)

    // 补到整页再写：DFU 最后一包不满页时 SPI-NAND 是部分页编程，能过但没必要
    // 冒险。0xFF 是擦除态，不会白耗 ECC。
    const paddedLen = Math.ceil(newItb.length / NAND_PAGE) * NAND_PAGE
    const padded = new Uint8Array(paddedLen).fill(0xff)
    padded.set(newItb)

    const writeClaim = await claimDfuWithRetry(opened, SPLASH_ALT_DTBS, log)
    opened = writeClaim.opened
    await dfuWriteClaimed(opened, writeClaim.claim, '写回 dtbs 分区', padded, onEvent, log)

    onEvent({ type: 'step', title: '通知设备退出 DFU' })
    await detachDfuDevice(opened.device, writeClaim.claim.interfaceNumber, 1000, log)
  } finally {
    await closeUsb(opened, false)
  }

  onEvent({ type: 'done' })
}
