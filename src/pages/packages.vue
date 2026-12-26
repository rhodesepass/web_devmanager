<template>
  <PageHeader :subtitle="system?'比对固件版本，管理系统组件与 ROM 更新。':'查看已装应用，或打开本机的 .eppk 软件包。'" :title="system?'系统更新':'应用管理'" />

  <div class="stack">
    <v-alert v-if="!device && !fw?.active" variant="tonal">可离线检查软件包，安装时请连接通行证。<v-btn to="/" variant="text">连接设备</v-btn></v-alert>

    <div v-if="system && data" class="panel">
      <div class="row"><strong>{{ data.firmware.model }}</strong><span class="numeric">{{ data.firmware.platform }} · {{ data.firmware.arch }} · ABI {{ data.abi }}</span></div>
      <div class="row"><span>Linux {{ data.firmware.linux }}</span><span>BMC {{ data.firmware.bmc_version }} · {{ data.firmware.bmc_slot }}</span><span>触控 {{ data.firmware.touchVersion }} {{ data.firmware.touchOK?'已匹配':'待核对' }}</span></div>
      <details><summary>启动与镜像信息</summary><div v-for="(v,k) in data.firmware" :key="k" class="row numeric">{{ k }} <span>{{ v }}</span></div></details>
    </div>

    <FirmwareUpdate v-if="system" ref="fw" :current="current" />

    <template v-if="!fw?.active">
      <div v-if="system" class="row">
        <span class="sub">空板或需要清空系统盘和 BMC 的通行证，请使用首次刷机。</span>
        <v-btn prepend-icon="mdi-chip" to="/first-flash" variant="outlined">首次刷机</v-btn>
      </div>

      <div class="actions">
        <v-btn color="primary" :disabled="busy" prepend-icon="mdi-package-up" @click="picker?.click()">打开 .eppk</v-btn>

        <input
          ref="picker"
          accept=".eppk"
          hidden
          type="file"
          @change="pick"
        >

        <v-btn :disabled="!device" :loading="busy" @click="refresh">刷新设备</v-btn>
        <v-btn variant="outlined" @click="online=!online; if (online && !feed) sync()">{{ online?'收起软件源':'在线版本' }}</v-btn>
      </div>

      <v-alert v-if="problem || error" type="error" variant="tonal">{{ problem || error }}</v-alert>

      <section v-if="online" class="panel">
        <div class="actions mb-4">
          <input v-model.trim="url" aria-label="软件源" class="field flex-grow-1">
          <v-btn variant="outlined" @click="url=defaultSource">恢复默认</v-btn>
          <v-btn :loading="syncing" @click="sync">验证并刷新</v-btn>
        </div>

        <div v-for="entry in available" :key="entry.package" class="row">
          <div><b>{{ entry.releases[0]?.name || entry.package }}</b><p class="sub">{{ entry.package }}</p></div>

          <div class="actions">
            <select v-model="selected[entry.package]" aria-label="软件版本">
              <option v-for="(release,i) in entry.releases" :key="i" :value="i">{{ release.version }}{{ compatible(release)?'':' · 不兼容' }}</option>
            </select>

            <v-btn :disabled="syncing || !compatible(entry.releases[selected[entry.package]!]!)" variant="outlined" @click="download(entry.package,entry.releases[selected[entry.package]!]!)">下载并检查</v-btn>
          </div>
        </div>
      </section>

      <section v-if="pkg" class="panel stack">
        <div class="actions">
          <img v-if="icon" alt="" :src="icon" width="52">
          <b>{{ pkg.name }} · {{ pkg.version }}</b><span>{{ formatBytes(pkg.file.size) }}</span>
          <v-btn variant="text" @click="clear">取消</v-btn>
        </div>

        <div>{{ pkg.description }}<p class="sub">{{ pkg.package }} · {{ pkg.platforms.join(', ') }} / {{ pkg.arch }} · ABI {{ pkg.abi.join(', ') }}</p></div>
        <v-alert v-if="mismatch" type="warning" variant="tonal">{{ mismatch }}</v-alert>

        <div v-if="device && data && !mismatch" class="actions">
          <label class="row">安装位置<select v-model="storage" :disabled="busy">
            <option value="nand">系统盘</option>
            <option v-if="!system && pkg.sd && data.sdMount" value="sd">SD 卡</option>
          </select></label>

          <v-btn :disabled="busy" variant="outlined" @click="install('plan')">仅预检</v-btn>
          <v-btn color="primary" :disabled="busy" @click="install('install')">安装</v-btn>
          <v-btn :disabled="busy" variant="text" @click="install('repair')">修复</v-btn>
        </div>
      </section>

      <div v-if="lastJob" class="panel">
        <div class="row"><span class="numeric">作业 {{ lastJob }}</span><v-btn :disabled="!device || busy" @click="query">重新查询</v-btn></div>
        <p>{{ receipt }}</p>
      </div>

      <section class="panel">
        <h2 class="panel-title">{{ system?'系统组件':'已安装应用' }} · {{ items.length }}</h2>
        <p v-if="items.length === 0" class="sub">{{ device ? (busy?'正在读取…':'没有已安装的项目') : '等待 USB 连接' }}</p>

        <div v-for="item in items" :key="item.package+item.source" class="row">
          <div class="actions">
            <img v-if="item.iconVersion && icons[item.iconVersion]" alt="" :src="icons[item.iconVersion]" width="42">
            <v-icon v-else color="secondary" size="30">mdi-package-variant-closed</v-icon>
            <div><b>{{ item.name }}</b>　{{ item.version }}<p class="sub">{{ item.package }} · {{ item.source }} · {{ item.selected?'已选用':item.state }} {{ item.running?'运行中':'' }}</p></div>
          </div>

          <div class="actions">
            <v-btn v-if="item.uuid && !system && !item.selected && ['nand','sd'].includes(item.source)" variant="text" @click="prefer(item)">优先使用此盘</v-btn>
            <v-btn v-if="['nand','sd'].includes(item.source)" color="error" variant="text" @click="remove(item)">{{ system?'移除更新':'卸载' }}</v-btn>
          </div>
        </div>
      </section>
    </template>
  </div>
</template>
<script setup lang="ts">
  import type { DeviceClient } from '@/device/types'
  import { computed, onUnmounted, ref, shallowRef, watch } from 'vue'
  import FirmwareUpdate from '@/components/FirmwareUpdate.vue'
  import PageHeader from '@/components/PageHeader.vue'
  import { useNext } from '@/composables/useNext'
  import { inspectPackage } from '@/device/eppk'
  import { digest, type Job, manage, poll } from '@/device/next'
  import { catalog, type Catalog, defaultSource, type Feed, fetchFile, type Item, repository, submit, type Version } from '@/device/packages'
  import { MsgType } from '@/protocol'
  import { formatBytes } from '@/utils/format'

  const props = defineProps<{ system?: boolean }>()
  const scope = computed(() => props.system ? 'system' : 'app')
  const { device, busy, lock, task, error } = useNext()
  const data = shallowRef<Catalog>()
  const picker = ref<HTMLInputElement>()
  const fw = ref<InstanceType<typeof FirmwareUpdate>>()
  const pkg = shallowRef<Awaited<ReturnType<typeof inspectPackage>>>()
  const storage = ref<'nand' | 'sd'>('nand')
  const lastJob = ref(sessionStorage.getItem('epass.job') || '')
  const receipt = ref('')
  const online = ref(false)
  const source = ref(localStorage.getItem('epass.source') || defaultSource)
  const url = ref(source.value)
  const syncing = ref(false)
  const problem = ref('')
  const feed = shallowRef<Feed>()
  const selected = ref<Record<string, number>>({})
  const items = computed(() => data.value?.items.filter(i => i.scope === scope.value) || [])
  const current = computed(() => Object.fromEntries(items.value.filter(i => i.selected).map(i => [i.package, i.version])))
  const icons = ref<Record<string, string>>({})
  const icon = ref('')
  const available = computed(() => {
    const list = feed.value?.packages.filter(p => p.scope === scope.value) || []
    if (props.system && feed.value?.firmware.length) list.push({ package: '系统固件', scope: 'system', releases: feed.value.firmware })
    return list
  })
  const mismatch = computed(() => {
    const p = pkg.value, d = data.value
    if (!p || !d) return ''
    if (p.arch !== d.firmware.arch || !p.platforms.includes(String(d.firmware.platform)) || !p.abi.includes(d.abi)) return '包与设备的平台、架构或 ABI 不匹配'
    const builtin = d.items.some(i => i.package === p.package && i.source === 'rom')
    if (builtin !== !!props.system) return builtin ? '请在系统更新页打开内置组件' : '此包不是本机的系统组件，请检查应用管理页'
    return ''
  })
  function compatible (v?: Version) {
    if (!v) return false
    const d = data.value
    return !d || v.compatibility.platforms.includes(String(d.firmware.platform)) && v.compatibility.arch.includes(String(d.firmware.arch))
      && (v.artifact.path.endsWith('.zip') || !!v.compatibility.abi?.includes(d.abi))
  }
  function selectVersions () {
    selected.value = Object.fromEntries(available.value.map(r => [r.package, Math.max(0, r.releases.findIndex(compatible))]))
  }
  async function sync () {
    syncing.value = true
    problem.value = ''
    try {
      const validated = url.value
      feed.value = await repository(validated)
      source.value = validated
      localStorage.setItem('epass.source', validated)
      selectVersions()
    } catch (error_) {
      problem.value = String(error_)
    } finally {
      syncing.value = false
    }
  }
  async function download (name: string, v: Version) {
    syncing.value = true
    problem.value = ''
    try {
      const file = await fetchFile(source.value, v.artifact)
      await (name === '系统固件' ? fw.value?.load(file) : open(file, name, v.version))
    } catch (error_) {
      problem.value = String(error_)
    } finally {
      syncing.value = false
    }
  }
  function clear () {
    pkg.value = undefined
    storage.value = 'nand'
    URL.revokeObjectURL(icon.value)
    icon.value = ''
  }
  async function open (file: File, name?: string, version?: string) {
    clear()
    problem.value = ''
    const checked = await inspectPackage(file)
    if (name && (checked.package !== name || checked.version !== version)) throw new Error('包名或版本与仓库不符')
    if (checked.icon) icon.value = URL.createObjectURL(checked.icon)
    pkg.value = checked
  }
  function pick () {
    const f = picker.value?.files?.[0]
    if (f) void open(f).catch(error_ => {
      problem.value = String(error_)
    })
    if (picker.value) picker.value.value = ''
  }
  function remember (id: string) {
    lastJob.value = id
    sessionStorage.setItem('epass.job', id)
    receipt.value = '已提交，断线后请重新查询'
  }
  function show (r: Job) {
    receipt.value = `${r.package || ''}　${r.currentVersion || '未安装'} → ${r.version || '—'}　${r.downgrade ? '降级' : '作业成功'}`
    if (r.reloadPending && r.message) receipt.value += '　' + r.message
  }
  async function load (c: DeviceClient) {
    const result = await catalog(c)
    if (device.value !== c) return
    if (result.sdBoot !== data.value?.sdBoot || result.sdMount !== data.value?.sdMount) storage.value = 'nand'
    data.value = result
    selectVersions()
    for (const { iconVersion: key } of items.value) {
      if (!key || !/^[a-f0-9]{64}$/.test(key) || icons.value[key]) continue
      const bytes = await c.fileGet('run/epass-packages/icons/' + key).catch(() => null)
      if (bytes && await digest(bytes) === key && device.value === c) icons.value[key] = URL.createObjectURL(new Blob([new Uint8Array(bytes)]))
    }
  }
  function refresh () {
    void task(load)
  }
  async function reloadCatalog (c: DeviceClient) {
    if (device.value !== c) return
    // 已完成的作业会改变目录。后续读取失败也不能继续操作旧列表。
    data.value = undefined
    releaseIcons()
    await load(c)
  }
  function install (action: 'plan' | 'install' | 'repair') {
    const p = pkg.value
    const snapshot = data.value
    if (!p || mismatch.value || !snapshot) return
    const disk = storage.value
    const preview = action === 'plan'
    if (!confirm(`${preview ? '上传并预检' : '安装'} ${p.name} ${p.version} 到 ${disk.toUpperCase()}？${preview ? '不会修改已装版本。' : '请仅安装可信来源的包。'}`)) return
    void task(async c => {
      const submitAction = (approval: Record<string, string | boolean>) => submit(c, snapshot, scope.value, disk, action, p.file, approval, lock.update, remember)
      let r = await submitAction({ targetPackage: p.package, targetVersion: p.version })
      if (r.error && r.downgrade) {
        if (!r.currentVersion || r.version !== p.version || r.package !== p.package) throw new Error('设备返回的降级目标不匹配')
        if (!confirm(`确认降级 ${p.package}　${r.currentVersion} → ${p.version}？`)) {
          receipt.value = '已取消降级'; return
        }
        r = await submitAction({ allowDowngrade: true, fromVersion: r.currentVersion, targetPackage: p.package, targetVersion: p.version })
      }
      if (r.error) throw new Error(r.message)
      show(r)
      if (!preview) {
        clear()
        await reloadCatalog(c)
      }
    }, preview ? '设备预检' : '处理软件包')
  }
  function remove (item: Item) {
    const snapshot = data.value
    if (!snapshot || !snapshot.items.includes(item)) return
    if (!confirm(`移除 ${item.name} ${item.version}（${item.source}）？`)) return
    void task(async c => {
      show(await submit(c, snapshot, scope.value, item.source === 'sd' ? 'sd' : 'nand', 'remove', undefined, { id: item.id, targetPackage: item.package, targetVersion: item.version }, lock.update, remember))
      await reloadCatalog(c)
    }, '移除软件包')
  }
  function prefer (item: Item) {
    void task(async c => {
      await manage(c, MsgType.PACKAGE_MANAGE, { action: 'prefer', uuid: item.uuid, storage: item.source })
      await load(c)
    }, '保存优先盘')
  }
  function query () {
    void task(async c => {
      show(await poll(c, MsgType.PACKAGE_MANAGE, lastJob.value))
      await reloadCatalog(c)
    })
  }
  function releaseIcons () {
    for (const url of Object.values(icons.value)) URL.revokeObjectURL(url); icons.value = {}
  }
  watch([device, scope], () => {
    data.value = undefined; releaseIcons(); storage.value = 'nand'; refresh()
  }, { immediate: true })
  watch(scope, () => {
    clear(); selectVersions()
  })
  watch(() => fw.value?.active, active => {
    if (active === false && device.value && !data.value) refresh()
  })
  onUnmounted(() => {
    clear(); releaseIcons()
  })
</script>
