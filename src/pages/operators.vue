<template>
  <PageHeader subtitle="批量导入 ZIP，按 UUID 更新。设备逐包核对文件摘要，批次结束后重建播放索引。" title="干员素材" />

  <div class="stack">
    <div class="actions">
      <v-btn color="primary" prepend-icon="mdi-plus" @click="picker?.click()">导入素材包</v-btn>

      <input
        ref="picker"
        accept=".zip"
        hidden
        multiple
        type="file"
        @change="choose"
      >

      <v-btn to="/materials/share" variant="outlined">在线素材库</v-btn>
      <v-btn to="/editor" variant="outlined">素材编辑器</v-btn>
      <v-btn v-if="device" :loading="busy" variant="text" @click="refresh">刷新目录</v-btn>
      <v-btn v-if="device" :disabled="busy" variant="text" @click="rescan">重扫双盘</v-btn>
      <v-btn v-else to="/" variant="outlined">连接设备</v-btn>
    </div>

    <v-alert v-if="error" type="error" variant="tonal">{{ error }}</v-alert>

    <section v-if="queue.length > 0" class="panel">
      <h2 class="panel-title">待发送 · {{ queue.length }}</h2>

      <div v-for="(item,i) in queue" :key="item.uuid" class="row">
        <div>
          <b>{{ item.name }}</b>
          · {{ item.files.length }} 个文件 · {{ formatBytes(item.files.reduce((sum, f) => sum + f.data.length, 0)) }}
          <p v-if="item.opinfo" class="sub">
            {{ [item.opinfo.label, ...item.opinfo.fields].join(' · ') }}
            <span v-if="item.opinfo.appearUs"> · {{ item.opinfo.appearUs / 1e6 }} 秒后入场</span>
          </p>
        </div>

        <v-btn variant="text" @click="queue.splice(i,1)">移除</v-btn>
      </div>

      <div class="row">
        <select v-model="storage" aria-label="素材目标盘">
          <option value="nand">系统盘</option><option :disabled="devInfo?.sd_mounted!=='1'" value="sd">SD 卡</option>
        </select>

        <v-btn color="primary" :disabled="!device || busy" @click="send">发送到通行证</v-btn>
      </div>
    </section>

    <div class="panel">
      <div class="row">
        <h2 class="panel-title mb-0">通行证 · {{ items.length }}</h2>

        <input
          v-model.trim="search"
          aria-label="查找干员"
          class="field"
          placeholder="名称或 UUID"
          type="search"
        >
      </div>

      <p v-if="items.length === 0" class="sub mt-3">{{ !device?'连接后显示通行证中的干员。':busy?'正在读取目录…':'暂无已安装素材' }}</p>

      <div v-for="item in filtered" :key="item.path" class="row">
        <div class="actions">
          <img v-if="icons[item.iconVersion]" alt="" :src="icons[item.iconVersion]" width="52"><v-icon v-else size="42">mdi-account-box-outline</v-icon>

          <div>
            <b>{{ item.name }}</b> · {{ item.storage.toUpperCase() }}
            <span v-if="item.bytes != null" class="numeric"> · {{ formatBytes(item.bytes) }}</span>
            <p v-if="item.opinfo" class="sub">{{ item.opinfo.label }} · {{ item.opinfo.title }}</p>
            <p class="sub">{{ item.description }}</p>
          </div>
        </div>

        <div class="actions">
          <v-btn :disabled="busy" variant="outlined" @click="download(item)">导出 ZIP</v-btn>
          <v-btn color="error" :disabled="busy" variant="text" @click="erase(item)">删除</v-btn>
        </div>
      </div>
    </div>
  </div>
</template>

<script setup lang="ts">
  import type { DeviceClient } from '@/device/types'
  import { computed, onUnmounted, ref, shallowRef, watch } from 'vue'
  import PageHeader from '@/components/PageHeader.vue'
  import { useNext } from '@/composables/useNext'
  import { manage, relative } from '@/device/next'
  import { exportOperator, type Operator, operators, publish } from '@/device/operators'
  import { MsgType } from '@/protocol'
  import { formatBytes } from '@/utils/format'
  import { type ExtractedMaterial, extractMaterialFromZip, sanitizeZipFilename, triggerBlobDownload } from '@/utils/zipMaterial'
  const { device, devInfo, busy, task, error, lock, notify } = useNext()
  const items = shallowRef<Operator[]>([])
  const icons = ref<Record<string, string>>({})
  const picker = ref<HTMLInputElement>()
  const queue = ref<ExtractedMaterial[]>([])
  const storage = ref<'nand' | 'sd'>('nand')
  const search = ref('')
  const filtered = computed(() => items.value.filter(v => (v.name + v.uuid + (v.opinfo?.search ?? '')).toLowerCase().includes(search.value.toLowerCase())))
  async function choose () {
    const files = Array.from(picker.value?.files || [])
    picker.value!.value = ''
    for (const file of files) {
      try {
        const item = await extractMaterialFromZip(file)
        if (queue.value.some(i => i.uuid === item.uuid)) throw new Error('队列已有相同 UUID')
        queue.value.push(item)
      } catch (error_) {
        notify(file.name + ' · ' + String(error_), 'error')
      }
    }
  }
  function free () {
    for (const url of Object.values(icons.value)) URL.revokeObjectURL(url)
    icons.value = {}
  }
  async function load (c: DeviceClient) {
    const list = await operators(c)
    if (device.value !== c) return
    items.value = list
    for (const item of list) {
      if (!item.iconVersion || icons.value[item.iconVersion]) continue
      try {
        const path = await c.exchange(MsgType.OPERATOR_THUMBNAIL, item.path)
        if (!path.endsWith('/thumb-v1-' + item.iconVersion + '.jpg')) continue
        const data = await c.fileGet(relative(path))
        if (device.value !== c) break
        icons.value[item.iconVersion] = URL.createObjectURL(new Blob([new Uint8Array(data)], { type: 'image/jpeg' }))
      } catch {
        continue
      }
    }
  }
  function refresh () {
    void task(load)
  }
  function send () {
    const pending = queue.value.slice()
    const changes = pending.filter(p => items.value.some(i => i.uuid === p.uuid && i.storage === storage.value))
    if (changes.length > 0 && !confirm('替换已有素材 ' + changes.map(i => i.name).join('、') + '？')) return
    void task(async c => {
      try {
        await publish(c, storage.value, pending, lock.update, id => {
          queue.value = queue.value.filter(i => i.uuid !== id)
        })
      } finally {
        await load(c)
      }
    }, '发送素材')
  }
  function download (item: Operator) {
    void task(async c => {
      triggerBlobDownload(await exportOperator(c, item, lock.update), sanitizeZipFilename(item.name) + '.zip')
    }, '导出素材')
  }
  function erase (item: Operator) {
    if (!confirm('从 ' + item.storage + ' 删除 ' + item.name + '？')) return
    void task(async c => {
      await manage(c, MsgType.OPERATOR_MANAGE, { action: 'delete', storage: item.storage, dirName: item.dirName, uuid: item.uuid })
      await load(c)
    }, '删除素材')
  }
  function rescan () {
    void task(async c => {
      await manage(c, MsgType.OPERATOR_MANAGE, { action: 'rescan', storage: 'all' })
      await load(c)
    }, '重扫素材')
  }
  watch(device, () => {
    items.value = []
    free()
    storage.value = 'nand'
    refresh()
  }, { immediate: true })
  onUnmounted(free)
</script>
