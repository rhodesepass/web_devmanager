<template>
  <div v-if="props.factoryPage && interrupted && !device && !active" class="stack flow">
    <b>首次刷机未完成 · {{ interrupted.model }}</b>
    <p>保持供电。原桥仍连接时点「继续首次刷机」。设备已回到 FEL 时可重新加载 USB 桥。两种方式都会重新擦写 BMC，保留已写入的系统盘。</p>
    <v-btn :disabled="props.factory?.sha !== interrupted.sha" @click="resumeFactory(false)">继续首次刷机</v-btn>
    <v-btn :disabled="props.factory?.sha !== interrupted.sha" variant="outlined" @click="resumeFactory(true)">从 FEL 重新加载 USB 桥</v-btn>
  </div>

  <div v-if="!props.factoryPage && saved && !device && !active" class="stack flow">
    <b>上次 USB 桥操作未结束</b>

    <template v-if="saved.sha">
      <p class="sub">BMC 写入可能中断。保持供电，在系统更新页重新打开原文件，核对镜像摘要后可重新写入 BMC。其他分区请单独检查。</p>
      <div class="numeric sub">SHA-256 · {{ saved.sha }}</div>
      <v-btn :disabled="saved.sha !== retryImage?.sha" variant="outlined" @click="retry">重新写入同一份 BMC</v-btn>
    </template>

    <v-btn v-else variant="outlined" @click="leaveBridge">连接原来的桥并重启</v-btn>
  </div>

  <div v-if="active || message || fault" ref="panel" aria-live="polite" class="stack flow">
    <div v-if="step !== 'idle'" class="path">
      <span v-for="item in path" :key="item" :class="{ current: item === step }">{{ names[item] }}</span>
    </div>

    <div class="actions">
      <b>{{ message }}</b>
      <span v-if="total && !fault" class="numeric">{{ formatBytes(done) }} / {{ formatBytes(total) }}</span>
    </div>

    <v-progress-linear v-if="busy" color="primary" :indeterminate="!total" :model-value="total ? done * 100 / total : 0" />
    <v-alert v-if="fault" :type="fallback ? 'warning' : 'error'" variant="tonal">{{ fault }}</v-alert>

    <p v-if="step !== 'idle'" class="sub">
      {{ unsafe && !busy ? 'BMC 尚未通过回读。请保持供电，重新选择桥继续，切勿拔线或强制重启。' : '请保持供电并留在此页面。已授权且标识匹配的设备会自动接回。' }}
    </p>

    <div v-if="active && !busy" class="actions">
      <v-btn v-if="fallback && device" color="primary" @click="restartAndVerify">仅重启并复核</v-btn>
      <v-btn color="primary" :variant="fallback && device ? 'outlined' : 'flat'" @click="proceed()">{{ actions[step] }}</v-btn>
      <v-btn v-if="step === 'bridge' && !unsafe && !plan?.factory" variant="outlined" @click="leaveBridge">不写入并重启</v-btn>
      <v-btn v-if="!unsafe" variant="text" @click="stop">结束向导</v-btn>
    </div>
  </div>
</template>

<script setup lang="ts">
  import { computed, nextTick, onUnmounted, ref, shallowRef, watch } from 'vue'
  import { useDevice } from '@/composables/useDevice'
  import { useNext } from '@/composables/useNext'
  import { type BmcImage, LogoFallbackError, program, type Receipt, type Runtime, runtime, validateLogo, verifyPeripheral } from '@/device/bmc'
  import { bridgeFilter, EspBridge, matchBridge } from '@/device/esp'
  import { type FactoryPlan, programFactory, validModel, verifyFactory } from '@/device/factory'
  import { getBridge, partitions, readSerial, type Release, startDfu, type Target, verify, writeDfu } from '@/device/firmware'
  import { run, wait } from '@/device/next'
  import { formatBytes } from '@/utils/format'

  interface Plan {
    targets: Target[]
    system?: Release
    fs?: boolean
    bmc?: BmcImage
    logo?: Uint8Array
    factory?: FactoryPlan
    resume?: boolean
  }

  interface Pending {
    id: string
    before: Runtime
    sha?: string
  }

  const props = defineProps<{ retryImage?: BmcImage, factoryPage?: boolean, factory?: FactoryPlan }>()
  const factoryKey = 'epass.firstFlash'
  type Interrupted = { id: string, sha: string, model: string }
  const interrupted = shallowRef<Interrupted>()
  try {
    const p = JSON.parse(sessionStorage.getItem(factoryKey) || 'null')
    if (p && /^EP-[a-f0-9]{32}$/.test(p.id) && typeof p.model === 'string' && validModel(p.model)) interrupted.value = p
  } catch { /* 禁用站点存储时仍可在同一页面重试 */ }

  function saveFactory (pending?: Interrupted) {
    interrupted.value = pending
    try {
      if (pending) sessionStorage.setItem(factoryKey, JSON.stringify(pending))
      else sessionStorage.removeItem(factoryKey)
    } catch { /* 仅保留当前会话内存中的状态 */ }
  }
  const key = 'epass.pendingBridge'
  const saved = shallowRef<Pending>()
  const panel = ref<HTMLDivElement>()
  try {
    const pending: Pending | null = JSON.parse(sessionStorage.getItem(key) || 'null')
    if (pending && /^EP-[a-f0-9]{32}$/.test(pending.id) && [0, 1].includes(pending.before.slot)) saved.value = pending
  } catch { /* 禁用站点存储时仍可在同一页面重试 */ }

  function remember (pending?: Pending) {
    saved.value = pending
    try {
      if (pending) sessionStorage.setItem(key, JSON.stringify(pending))
      else sessionStorage.removeItem(key)
    } catch { /* 仅保留当前会话内存中的状态 */ }
  }

  const { device, lock } = useNext()
  const { connect, disconnect } = useDevice()
  const emit = defineEmits<{ verified: [status: Runtime | undefined] }>()
  const names = { idle: '', prepare: '核对设备', fel: 'FEL', dfu: 'DFU', bridge: 'USB 桥', restart: '重启', verify: '回读验证' }
  const actions = { idle: '', prepare: '', fel: '选择 D1s FEL', dfu: '选择 srgnboot DFU',
                    bridge: '选择 ePass Web Bridge', restart: '重新连接桥并重启', verify: '连接 APP 并回读' }
  type Stage = keyof typeof names
  const step = ref<Stage>('idle')
  const plan = shallowRef<Plan>()
  const busy = ref(false)
  const message = ref('')
  const fault = ref('')
  const fallback = ref(false)
  const done = ref(0)
  const total = ref(0)
  const unsafe = ref(false)
  const active = computed(() => step.value !== 'idle' || busy.value)
  watch(device, c => {
    if (c && saved.value && !active.value) {
      void readSerial(c).then(serial => {
        if (device.value === c && serial === saved.value?.id && !active.value) remember()
      }).catch(() => {})
    }
  }, { immediate: true })
  watch(step, async () => {
    await nextTick()
    panel.value?.scrollIntoView({ block: 'nearest' })
  })

  const path = computed(() => {
    const stages: Stage[] = ['prepare', 'fel']
    if (plan.value?.targets.length && !plan.value.resume) stages.push('dfu')
    if (plan.value?.bmc || plan.value?.logo) stages.push('bridge', 'restart')
    stages.push('verify')
    return stages
  })
  let id = ''
  let bridge: Uint8Array | undefined
  let previous: Runtime | undefined
  let receipt: Receipt | undefined
  let epoch = 0

  function report (label: string, bytes = 0, size = 0) {
    message.value = label
    done.value = bytes
    total.value = size
  }

  function guard (event: BeforeUnloadEvent) {
    event.preventDefault()
    event.returnValue = true
  }

  function end () {
    epoch++
    fallback.value = false
    unsafe.value = false
    step.value = 'idle'
    bridge = previous = receipt = undefined
    plan.value = undefined
    window.removeEventListener('beforeunload', guard)
    lock.end()
  }

  async function perform (work: () => Promise<void>) {
    if (busy.value || (lock.active.value && step.value === 'idle')) return
    busy.value = true
    fault.value = ''
    fallback.value = false
    window.addEventListener('beforeunload', guard)
    lock.begin('USB 更新', null, { overlay: false })
    try {
      await work()
    } catch (error) {
      fallback.value = error instanceof LogoFallbackError
      fault.value = error instanceof Error ? error.message : String(error)
      if (step.value === 'prepare') step.value = 'idle'
    } finally {
      busy.value = false
      if (step.value === 'idle') end()
    }
  }

  function clear () {
    if (!active.value) {
      report('')
      fault.value = ''
    }
  }

  function compare (release: Release, targets: Target[]) {
    if (!device.value || targets.length === 0 || active.value) return
    void perform(async () => {
      const c = device.value!
      report('核对设备，仅读取所选分区')
      await verify(c, await readSerial(c), release, targets, report)
      report('选中分区与系统 ZIP 的 SHA-256 一致')
    })
  }

  function begin (request: Plan) {
    if (!device.value || active.value || lock.active.value) return
    const c = device.value
    const labels: string[] = [...request.targets]
    if (request.bmc) labels.push('BMC ' + request.bmc.version)
    if (request.logo) labels.push(request.logo.length > 0 ? '开机 Logo' : '恢复默认 Logo')
    if (labels.length === 0) return
    if (!confirm('确认更新 ' + labels.join('、') + ' 并重启通行证？请确认文件来源，写入中断可能需要救援。')) return
    void perform(async () => {
      step.value = 'prepare'
      report('核对平台与芯片标识')
      id = await readSerial(c)
      if (request.targets.length > 0) {
        if (!request.system) throw new Error('请先选择系统 ZIP')
      }
      if (request.bmc || request.logo) {
        previous = await runtime(c)
        if (request.logo) validateLogo(request.logo, request.bmc?.capacity ?? previous.capacity)
        bridge = await getBridge()
      }
      plan.value = { ...request, targets: request.targets.slice(), logo: request.logo?.slice() }
      if (device.value !== c) throw new Error('连接已变化')
      await run(c, 'epnbmc fel')
      await disconnect()
      next('fel', '等待重启后选择 1f3a:efe8（D1s FEL）。')
    })
  }

  function firstPlan (factory: FactoryPlan, fs = false) {
    return { factory, fs, targets: [...partitions], system: factory.system, bmc: factory.bmc, logo: factory.logo }
  }

  function beginFactory (fs: boolean) {
    const f = props.factory
    if (!f || !validModel(f.model) || active.value || lock.active.value) return
    const c = device.value
    void perform(async () => {
      step.value = 'prepare'
      report('准备首次刷机')
      bridge = await getBridge()
      id = c ? await readSerial(c) : ''
      plan.value = firstPlan(f, fs)
      if (device.value !== c) throw new Error('连接已变化')
      if (c) {
        await run(c, 'epnbmc fel')
        await disconnect()
      }
      next('fel', '请选择待刷通行证的 D1s FEL（1f3a:efe8），核对芯片标识后再确认擦除。')
    })
  }

  function resumeFactory (fromFel: boolean) {
    const p = interrupted.value
    const f = props.factory
    if (!p || !f || p.sha !== f.sha || active.value || lock.active.value || device.value) return
    if (!confirm('确认继续首次刷机？将重新擦除原设备的 BMC 并写入型号 ' + p.model + '。')) return
    id = p.id
    plan.value = { ...firstPlan({ ...f, model: p.model }), resume: true }
    if (fromFel) {
      void perform(async () => {
        step.value = 'prepare'
        report('从 FEL 重新加载 USB 桥')
        const d = await navigator.usb.requestDevice({ filters: [{ vendorId: 0x1f_3a, productId: 0xef_e8 }] })
        await startDfu(d, id, undefined, [], false, report, await getBridge())
        next('bridge', '已加载 USB 桥，等待原通行证的 ePass Web Bridge。')
      })
      return
    }
    unsafe.value = true
    step.value = 'bridge'
    proceed()
  }

  function next (stage: 'fel' | 'dfu' | 'bridge' | 'verify', text: string) {
    report(text)
    step.value = stage
    const token = ++epoch
    if (stage === 'fel') return
    void (async () => {
      const attempts = stage === 'dfu' && plan.value?.factory ? 450 : 75
      for (let i = 0; i < attempts && token === epoch; i++) {
        await wait(400)
        const list = await navigator.usb.getDevices()
        if (token !== epoch) break
        const found = list.filter(d => d.serialNumber === id && (stage === 'bridge'
          ? matchBridge(d, id)
          : (stage === 'dfu'
            ? d.vendorId === 0x1f_3a && d.productId === 0x10_10
            : d.vendorId === 0x1d_6b && d.productId === 0x02_03)))
        if (found.length === 1 && !busy.value) {
          proceed(found[0])
          break
        }
      }
    })().catch(() => {})
  }

  function afterNand () {
    if (bridge) {
      const f = plan.value?.factory
      if (f) saveFactory({ id, model: f.model, sha: f.sha })
      else remember({ id, before: previous! })
      next('bridge', '等待外设桥。首次连接请选择 ePass Web Bridge。')
    } else next('verify', 'NAND 已写入。等待通行证返回管理模式后校验。')
  }

  function requestBridge () {
    return navigator.usb.requestDevice({ filters: [{ ...bridgeFilter, serialNumber: id }] })
  }

  async function writePeripheral (request: Plan, d: USBDevice) {
    const port = new EspBridge(d, id)
    try {
      await port.open()
      if (!receipt) {
        await port.start(report)
        if (request.factory) {
          unsafe.value = true
          receipt = await programFactory(port, request.factory, report)
        } else {
          receipt = await program(port, previous!, request.bmc, request.logo, report, () => {
            unsafe.value = !!request.bmc
            if (request.bmc) remember({ id, before: previous!, sha: request.bmc.sha })
          })
          remember({ id, before: previous! })
        }
        unsafe.value = false
      }
      step.value = 'restart'
      report('Flash 已验证，正在重启')
      await port.reboot()
      if (request.factory) {
        saveFactory()
        if (saved.value?.id === id) remember()
        next('verify', '首次刷机写入完成，BMC 回读通过。请等待触控检查和「快速上手」。可结束向导，或在通行证「主菜单 → 设置 → 连接与设备 → USB 模式」选择「管理 APP」后复核型号、系统和触控。')
      } else {
        remember()
        next('verify', '等待 APP 管理接口，核对实际启动结果。')
      }
    } finally {
      await port.close()
    }
  }

  function proceed (authorized?: USBDevice) {
    epoch++
    void perform(async () => {
      const request = plan.value!
      switch (step.value) {
        case 'fel': {
          const d = await navigator.usb.requestDevice({ filters: [{ vendorId: 0x1f_3a, productId: 0xef_e8 }] })
          const f = request.factory
          const confirmErase = f && ((sid: string) => confirm([
            '首次刷机 · ' + f.version, '芯片标识 ' + sid, '写入型号 ' + f.model,
            '确认这是 srgncity 通行证？将全片擦除系统盘和 BMC，所有用户数据、配置和蓝牙配对都会丢失。此操作无法撤销。',
          ].join('\n')))
          id = await startDfu(d, id, request.system, request.targets, !!request.fs, report, bridge, confirmErase)
          if (request.targets.length > 0) next('dfu', (f ? '正在全片擦除系统盘，设备可能暂时消失，请耐心等待。' : '') + '请选择 srgnboot DFU（1f3a:1010）。')
          else afterNand()
          break
        }
        case 'dfu': {
          const d = authorized ?? await navigator.usb.requestDevice({ filters: [{ vendorId: 0x1f_3a, productId: 0x10_10, serialNumber: id }] })
          await writeDfu(d, id, request.system!, request.targets, report)
          afterNand()
          break
        }
        case 'bridge':
        case 'restart': {
          await writePeripheral(request, authorized ?? await requestBridge())
          break
        }
        case 'verify': {
          if (!device.value) await connect(undefined, undefined, authorized)
          const c = device.value
          if (!c) throw new Error('请选择刚才的通行证')
          report('核对启动结果')
          if (await readSerial(c) !== id) {
            await disconnect()
            throw new Error('设备与本次更新不匹配，已断开')
          }
          const status = receipt ? await verifyPeripheral(c, receipt) : undefined
          if (request.targets.length > 0) await verify(c, id, request.system!, request.targets, report)
          const results: string[] = []
          if (request.factory) {
            const touch = await verifyFactory(c, request.factory)
            results.push('首次刷机验证通过', request.factory.model, '触控 ' + touch)
          }
          if (request.targets.length > 0) results.push('NAND 回读一致')
          if (request.bmc) results.push('BMC 回读一致，已启动 ' + status!.build)
          if (request.logo) results.push(status!.size > 0 ? '开机图已生效，启动头校验通过' : '默认开机图已生效')
          report(results.join(' · '))
          step.value = 'idle'
          emit('verified', status)
        }
      }
    })
  }

  function restartAndVerify () {
    const c = device.value
    if (!c || !fallback.value || step.value !== 'verify' || !receipt?.logo) return
    void perform(async () => {
      if (await readSerial(c) !== id || device.value !== c) throw new Error('设备与本次更新不匹配，已取消重启')
      report('正在重启主系统，不会重新写入')
      await run(c, 'sync; (sleep 1; reboot) </dev/null >/dev/null 2>&1 &')
      await disconnect()
      // 等旧 APP 消失，避免在延迟重启期间连回同一次启动。
      for (let i = 0; i < 40; i++) {
        const list = await navigator.usb.getDevices()
        if (!list.some(d => d.serialNumber === id && d.vendorId === 0x1d_6b && d.productId === 0x02_03)) {
          next('verify', '等待 APP 管理接口，重新核对启动结果。')
          return
        }
        await wait(250)
      }
      throw new Error('未检测到主系统重启，请重新连接并回读')
    })
  }

  function retry () {
    const pending = saved.value
    const bmc = props.retryImage
    if (!pending?.sha || !bmc || bmc.sha !== pending.sha || active.value || lock.active.value || device.value) return
    if (!confirm('确认连接原来的 WebUSB 桥，重新写入相同的 BMC 应用？')) return
    id = pending.id
    previous = pending.before
    plan.value = { targets: [], bmc }
    unsafe.value = true
    step.value = 'bridge'
    proceed()
  }

  function leaveBridge () {
    if (busy.value || unsafe.value || !confirm('放弃未完成的外设操作并重启？已写入的内容会保留。')) return
    if (saved.value?.sha) return
    if (saved.value) id = saved.value.id
    epoch++
    void perform(async () => {
      const port = new EspBridge(await requestBridge(), id)
      try {
        await port.open()
        await port.reboot()
        remember()
        step.value = 'idle'
        report('已请求设备重启，未完成项目请重新核对')
      } finally {
        await port.close()
      }
    })
  }

  function stop () {
    if (plan.value?.factory && step.value === 'verify' && !busy.value && !unsafe.value) {
      end()
      report('首次刷机写入完成，已结束向导，未完成启动复核。')
      return
    }
    if (busy.value || unsafe.value || !confirm('结束向导？停留在 FEL 或 DFU 的设备可能需要使用 epntool 恢复。')) return
    end()
    report('已结束向导，尚未完成回读')
  }

  onUnmounted(() => {
    if (active.value) end()
  })
  const activeModel = computed(() => plan.value?.factory?.model)
  defineExpose({ active, activeModel, begin, beginFactory, compare, clear })
</script>
<style scoped>
.flow {gap:12px;padding:16px;border-left:3px solid var(--signal);background:var(--wash)}
.path {display:flex;align-items:center;gap:12px;flex-wrap:wrap;font-size:13px;color:var(--muted)}
.path span + span::before {content:'›';margin-right:12px;color:var(--muted)}
.current {color:var(--data);font-weight:700}
</style>
