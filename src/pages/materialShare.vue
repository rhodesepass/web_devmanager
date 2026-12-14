<template>
  <PageHeader
    v-if="!isEmbed"
    subtitle="按作品、角色或编号查找素材。点封面查看通行证资料和循环预览。"
    title="在线素材库"
  />

  <div ref="library" class="stack" :class="{ 'pa-4': isEmbed }">
    <section class="panel controls">
      <div class="actions search-tools">
        <input
          v-model="query"
          aria-label="搜索素材"
          class="field"
          placeholder="搜索角色、学校、社团或编号"
          type="search"
        >

        <select v-model="theme" aria-label="作品或叠加类型" class="field">
          <option value="">全部作品与类型</option>
          <option v-for="entry in themes" :key="entry" :value="entry">{{ entry }}</option>
        </select>

        <select v-model="order" aria-label="素材排序" class="field">
          <option value="default">默认排序</option>
          <option value="small">从小到大</option>
          <option value="large">从大到小</option>
        </select>

        <v-btn
          :disabled="busy"
          :loading="loading"
          prepend-icon="mdi-refresh"
          variant="text"
          @click="load"
        >刷新</v-btn>

        <v-btn v-if="!isEmbed" prepend-icon="mdi-account-box-multiple-outline" to="/operators" variant="outlined">干员素材</v-btn>
      </div>

      <div class="row filters">
        <div class="actions">
          <div aria-label="素材版本" class="editions" role="group">
            <button
              v-for="label in ['', '高清重制', 'AI动态', '原版']"
              :key="label"
              :aria-pressed="edition === label"
              type="button"
              @click="edition = label"
            >{{ label || '全部' }}</button>
          </div>

          <label class="actions"><input v-model="intro" type="checkbox">有入场动画</label>
        </div>

        <span class="sub">{{ filtered.length }} 套 · <span class="numeric">{{ formatBytes(total(filtered)) }}</span></span>
      </div>
    </section>

    <v-alert v-if="error" type="error" variant="tonal">{{ error }}</v-alert>
    <v-progress-linear v-if="loading" indeterminate />

    <div v-if="!isEmbed && assets.length > 0" class="actions toolbar">
      <v-btn :color="selecting ? undefined : 'primary'" :disabled="busy" :prepend-icon="selecting ? 'mdi-close' : 'mdi-checkbox-multiple-marked-outline'" @click="toggleMode">
        {{ selecting ? '退出选择' : '批量选择' }}
      </v-btn>

      <template v-if="selecting">
        <v-btn :disabled="busy || pageItems.length === 0" variant="outlined" @click="selectPage">{{ pageSelected ? '取消本页' : '全选本页' }}</v-btn>
        <v-btn :disabled="busy || filtered.length === 0" variant="text" @click="selectFiltered">全选筛选结果</v-btn>
        <span>已选 {{ selection.length }} 套 · <span class="numeric">{{ formatBytes(total(selection)) }}</span></span>
        <v-spacer />
        <v-btn color="primary" :disabled="busy || selection.length === 0" @click="choose(selection)">下载或传入</v-btn>
      </template>

      <template v-else>
        <span class="sub">每套标注 ZIP 下载大小</span>
        <v-spacer />
        <span class="numeric sub">{{ filtered.length > 0 ? first + 1 : 0 }} – {{ first + pageItems.length }} / {{ filtered.length }}</span>
      </template>
    </div>

    <div v-if="pageItems.length > 0" class="library-grid">
      <SharedMaterialCard
        v-for="item in pageItems"
        :key="item.uuid"
        :asset="item"
        :disabled="busy"
        :downloading="current === item.uuid"
        :selectable="selecting"
        :selected="selected.has(item.uuid)"
        @download="choose([item])"
        @toggle="toggle(item)"
      />
    </div>

    <div v-else-if="!loading && !error" class="panel row">
      没有匹配的素材
      <v-btn variant="outlined" @click="resetFilters">清除筛选</v-btn>
    </div>

    <v-pagination
      v-if="pages > 1"
      :length="pages"
      :model-value="page"
      :total-visible="6"
      @update:model-value="turn"
    />

    <v-dialog v-model="dialog" max-width="430">
      <v-card title="下载素材">
        <v-card-text class="stack">
          <b>{{ pending.length === 1 ? pending[0]?.name : '已选 ' + pending.length + ' 套素材' }}</b>
          <span class="numeric">ZIP · {{ formatBytes(total(pending)) }}</span>
          <v-btn color="primary" prepend-icon="mdi-download" @click="download(false)">下载到本地</v-btn>

          <template v-if="device">
            <select v-model="storage" aria-label="素材目标盘" class="field">
              <option value="nand">系统盘</option>
              <option :disabled="devInfo?.sd_mounted !== '1'" value="sd">SD 卡</option>
            </select>

            <v-btn prepend-icon="mdi-usb" variant="outlined" @click="download(true)">传入通行证</v-btn>
          </template>

          <v-btn v-else-if="!isEmbed" to="/" variant="outlined">连接设备后传入</v-btn>
        </v-card-text>

        <v-card-actions><v-btn variant="text" @click="dialog = false">取消</v-btn></v-card-actions>
      </v-card>
    </v-dialog>
  </div>
</template>

<script setup lang="ts">
  import type { SharedMaterialAsset as Asset, MaterialStorage } from '@/types/material'
  import { computed, nextTick, onMounted, ref, shallowRef, watch } from 'vue'
  import PageHeader from '@/components/PageHeader.vue'
  import SharedMaterialCard from '@/components/SharedMaterialCard.vue'
  import { useEmbedMode } from '@/composables/useEmbedMode'
  import { useNext } from '@/composables/useNext'
  import { operators, publish } from '@/device/operators'
  import { formatBytes } from '@/utils/format'
  import { downloadSharedMaterialZipFile, fetchSharedMaterialManifest, filterSharedMaterials } from '@/utils/sharedMaterials'
  import { extractMaterialFromZip, triggerBlobDownload } from '@/utils/zipMaterial'

  const { isEmbed } = useEmbedMode()
  const { device, devInfo, lock, notify } = useNext()
  const library = ref<HTMLElement>()
  const assets = shallowRef<Asset[]>([])
  const loading = ref(false)
  const error = ref('')
  const current = ref('')
  const busy = computed(() => loading.value || lock.active.value)
  const query = ref('')
  const theme = ref('')
  const edition = ref('')
  const intro = ref(false)
  const order = ref('default')
  const themes = computed(() => [...new Set(assets.value.map(a => a.opinfo.label))])
  const filtered = computed(() => {
    const badges = [edition.value, intro.value ? '有入场动画' : ''].filter(Boolean)
    const result = filterSharedMaterials(assets.value, query.value, badges).filter(a => !theme.value || a.opinfo.label === theme.value)
    if (order.value !== 'default') {
      result.sort((a, b) => order.value === 'small' ? a.bytes - b.bytes : b.bytes - a.bytes)
    }
    return result
  })
  const pageSize = 30
  const page = ref(1)
  const pages = computed(() => Math.ceil(filtered.value.length / pageSize))
  const first = computed(() => (page.value - 1) * pageSize)
  const pageItems = computed(() => filtered.value.slice(first.value, first.value + pageSize))
  watch(filtered, () => {
    page.value = 1
  })

  async function turn (value: number) {
    page.value = value
    await nextTick()
    library.value?.scrollIntoView({ block: 'start' })
  }

  function resetFilters () {
    query.value = theme.value = edition.value = ''
    intro.value = false
  }

  const selecting = ref(false)
  const selected = ref(new Set<string>())
  const selection = computed(() => assets.value.filter(a => selected.value.has(a.uuid)))
  const pageSelected = computed(() => pageItems.value.every(a => selected.value.has(a.uuid)))
  const total = (list: Asset[]) => list.reduce((sum, item) => sum + item.bytes, 0)
  const dialog = ref(false)
  const pending = shallowRef<Asset[]>([])
  const storage = ref<MaterialStorage>('nand')

  function toggleMode () {
    selecting.value = !selecting.value
    selected.value.clear()
  }

  function toggle (item: Asset) {
    if (!selected.value.delete(item.uuid)) selected.value.add(item.uuid)
  }

  function selectPage () {
    const remove = pageSelected.value
    for (const item of pageItems.value) {
      if (remove) selected.value.delete(item.uuid)
      else selected.value.add(item.uuid)
    }
  }

  function selectFiltered () {
    selected.value = new Set(filtered.value.map(a => a.uuid))
  }

  function choose (items: Asset[]) {
    pending.value = items
    storage.value = 'nand'
    dialog.value = true
  }

  async function load () {
    loading.value = true
    error.value = ''
    try {
      assets.value = await fetchSharedMaterialManifest()
      selected.value.clear()
    } catch (error_) {
      error.value = String(error_)
    } finally {
      loading.value = false
    }
  }

  async function download (send: boolean) {
    const client = device.value
    if (busy.value || (send && !client)) return
    dialog.value = false
    error.value = ''
    const items = pending.value
    lock.begin(send ? '传入通行证' : '下载素材')
    let done = 0
    try {
      if (send && client) {
        const installed = new Set((await operators(client)).filter(i => i.storage === storage.value).map(i => i.uuid))
        const existing = items.filter(a => installed.has(a.uuid))
        if (existing.length > 0 && !confirm('替换已有素材 ' + existing.map(a => a.name).join('、') + '？')) return
      }
      // 每次只保留一份解压包，批量下载可能超过浏览器可用内存。
      for (const item of items) {
        current.value = item.uuid
        const title = `[${done + 1}/${items.length}] ${item.name}`
        const file = await downloadSharedMaterialZipFile(item, (n, size) => lock.update(title, n, size ?? item.bytes))
        if (send && client) {
          const material = await extractMaterialFromZip(file)
          if (material.uuid !== item.uuid) throw new Error('素材标识与清单不符')
          if (device.value !== client) throw new Error('设备连接已改变')
          await publish(client, storage.value, [material], (label, n, t) => lock.update(title + ' · ' + label, n, t))
        } else {
          triggerBlobDownload(file, file.name)
        }
        selected.value.delete(item.uuid)
        done++
      }
      notify(`已${send ? '传入' : '下载'} ${done} 套素材`, 'success')
    } catch (error_) {
      error.value = `已完成 ${done}/${items.length}，${items[done]?.name} · ${String(error_)}`
      notify(error.value, 'error')
    } finally {
      current.value = ''
      lock.end()
    }
  }
  onMounted(load)
</script>

<style scoped>
.controls { padding: 18px 20px 12px; }
.controls select { appearance: auto; }
.controls input[type=search] { min-width: min(100%, 220px); }
.filters { border-top: 1px solid var(--line); margin-top: 14px; padding-bottom: 0; }
.filters label, .editions { font-size: 14px; }
.editions { display: flex; background: var(--wash); }
.editions button { padding: 8px 14px; }
.editions button[aria-pressed=true] {
  background: rgba(var(--v-theme-primary), .15);
  box-shadow: inset 0 -3px var(--signal);
  font-weight: bold;
}
.library-grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(174px, 1fr)); gap: 18px; }
.toolbar { position: sticky; top: 0; background: rgb(var(--v-theme-background)); z-index: 2; padding-block: 6px; }
@media (max-width: 700px) {
  .controls { padding: 12px; }
  .library-grid { grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 12px; }
  .editions button { padding: 8px; }
  .search-tools { display: grid; grid-template-columns: minmax(0, 1fr) minmax(0, 1fr); }
  .search-tools input[type=search] { grid-column: 1 / -1; width: 100%; }
  .controls select { width: 100%; min-width: 0; font-size: 14px; }
  .toolbar .sub:not(.numeric) { display: none; }
  .filters .actions { gap: 6px; }
  .filters { flex-wrap: wrap; gap: 8px; }
  .toolbar { position: static; }
}
</style>
