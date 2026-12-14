<template>
  <section class="panel stack">
    <div>
      <h2 class="panel-title"><v-icon>mdi-chip</v-icon>系统固件</h2>
      <p class="sub">选择可信的 srgncity 系统 ZIP 或单独的 epass_bmc.bin。仅写入勾选的目标，保留用户数据。</p>
    </div>

    <div class="actions">
      <input ref="picker" accept=".zip,.bin" hidden type="file" @change="pick">
      <v-btn :disabled="active" variant="outlined" prepend-icon="mdi-file-upload-outline" @click="picker?.click()">选择系统 ZIP 或 BMC</v-btn>
      <span>{{ filename }}</span>
    </div>
    <v-progress-linear v-if="loading" indeterminate color="primary" />
    <v-alert v-if="fault" type="error" variant="tonal">{{ fault }}</v-alert>

    <template v-if="image && !active">
      <div>
        <div class="row">
          <b>srgncity · ESP32-C3 {{ release ? '· riscv64 · ABI ' + release.catalog.abi : '' }}</b>
          <span class="sub">已验证镜像与首级摘要</span>
        </div>
        <div class="row"><span>BMC 应用</span><span class="numeric">{{ image.version }} · {{ image.build }}</span></div>
        <div v-if="release" class="row"><span>触控目标版本</span>{{ release.meta.esp_firmware.touch_version || '未标注' }}</div>
        <details v-if="release">
          <summary>内置组件版本对比</summary>
          <div v-for="entry in release.catalog.items" :key="entry.package" class="row">
            {{ entry.name }}<span>{{ current[entry.package] || '—' }} → {{ entry.version }}</span>
          </div>
        </details>
      </div>

      <div>
        <div v-if="release && !active" class="actions mb-3">
          <v-btn size="small" variant="tonal" @click="onlyBmc">只刷 BMC</v-btn>
          <v-btn size="small" variant="text" @click="defaults">恢复默认选择</v-btn>
        </div>
        <template v-if="release">
          <label v-for="t in partitions" :key="t" class="row">
            <span class="actions"><input v-model="targets" :disabled="active" type="checkbox" :value="t">{{ files[t] }}</span>
            <span class="numeric">{{ formatBytes(release.archive[files[t]]!.length) }}</span>
          </label>
        </template>
        <label class="row">
          <span class="actions"><input v-model="bmc" :disabled="!release" type="checkbox">BMC · epass_bmc.bin</span>
          <span class="numeric">{{ formatBytes(image.bytes.length) }}</span>
        </label>
        <label v-if="stock" class="row">
          <span class="actions"><input v-model="logo" :disabled="active" type="checkbox">使用包内开机 Logo</span>
          <span class="numeric">{{ formatBytes(stock.length) }}</span>
        </label>
        <label v-if="targets.length" class="row">USB 全速模式（DFU 不稳定时）<input v-model="fs" :disabled="active" type="checkbox"></label>
      </div>

      <v-alert v-if="bmc" variant="tonal" type="warning" density="compact">
        BMC 将写入当前活动应用槽，保留引导程序、型号和绑定信息。中途断电可能需要救援，请保持 USB 连接。
      </v-alert>
      <p v-if="logo" class="sub">包内 Logo 会替换现有开机图。也可在「开机 Logo」页选择自己的图片。</p>
      <div v-if="!active" class="actions">
        <v-btn color="primary" :disabled="!device || !selected" @click="begin">{{ actionLabel }}</v-btn>
        <v-btn v-if="release && targets.length" :disabled="!device" variant="outlined" @click="flow?.compare(release, targets)">仅回读 NAND</v-btn>
      </div>
    </template>
    <FlashSession ref="flow" :retry-image="image" />
  </section>
</template>

<script setup lang="ts">
  import { computed, ref, shallowRef } from 'vue'
  import { useNext } from '@/composables/useNext'
  import { type BmcImage, checkBmc } from '@/device/bmc'
  import { files, parseSystem, partitions, type Release, type Target } from '@/device/firmware'
  import { formatBytes } from '@/utils/format'
  import FlashSession from './FlashSession.vue'

  defineProps<{ current: Record<string, string> }>()
  const { device } = useNext()
  const flow = ref<InstanceType<typeof FlashSession>>()
  const picker = ref<HTMLInputElement>()
  const filename = ref('')
  const release = shallowRef<Release>()
  const image = shallowRef<BmcImage>()
  const targets = ref<Target[]>([])
  const bmc = ref(false)
  const fs = ref(false)
  const logo = ref(false)
  const loading = ref(false)
  const fault = ref('')
  const active = computed(() => loading.value || !!flow.value?.active)
  const stock = computed(() => release.value?.archive['boot-logo.c8.gz'])
  const selected = computed(() => !!targets.value.length || bmc.value || logo.value)
  const actionLabel = computed(() => {
    if (!targets.value.length && bmc.value) return logo.value ? '写入 BMC 和开机图' : '写入 BMC'
    if (!targets.value.length && logo.value) return '写入开机图'
    return '更新所选分区'
  })

  function onlyBmc () {
    targets.value = []
    bmc.value = true
    logo.value = false
    flow.value?.clear()
  }
  function defaults () {
    targets.value = ['boot', 'rootfs']
    bmc.value = logo.value = fs.value = false
    flow.value?.clear()
  }
  function begin () {
    flow.value?.begin({
      targets: targets.value, system: release.value, fs: fs.value,
      bmc: bmc.value ? image.value : undefined, logo: logo.value ? stock.value : undefined,
    })
  }
  async function load (file: File) {
    if (active.value) return
    image.value = undefined
    release.value = undefined
    filename.value = file.name
    loading.value = true
    fault.value = ''
    flow.value?.clear()
    try {
      if (/\.bin$/i.test(file.name)) {
        if (file.size > 0x180000) throw new Error('文件超过 BMC 应用槽大小')
        image.value = await checkBmc(new Uint8Array(await file.arrayBuffer()))
        onlyBmc()
      } else {
        const zip = await parseSystem(file)
        image.value = await checkBmc(zip.archive['esp/epass_bmc.bin']!, zip)
        release.value = zip
        defaults()
      }
    } catch (error) {
      fault.value = error instanceof Error ? error.message : String(error)
    } finally {
      loading.value = false
    }
  }
  defineExpose({ load, active })
  function pick () {
    const file = picker.value?.files?.[0]
    if (file) void load(file)
    if (picker.value) picker.value.value = ''
  }
</script>
