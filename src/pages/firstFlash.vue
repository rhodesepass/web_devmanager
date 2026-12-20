<template>
  <PageHeader subtitle="为 srgncity 通行证安装完整系统。只想升级并保留数据，请用「系统更新」。" title="首次刷机" />

  <div class="first-flash split">
    <v-alert class="warning" title="将清空系统盘和 BMC" type="error" variant="tonal">
      用户文件、已安装应用、设置和蓝牙配对将丢失，无法撤销。SD 卡不受影响。只连接一台通行证，全程保持供电。
    </v-alert>

    <section class="panel stack">
      <div class="row">
        <h2 class="panel-title"><v-icon>mdi-cloud-download-outline</v-icon>线上固件</h2>

        <v-btn
          v-if="!active"
          :disabled="loading"
          prepend-icon="mdi-refresh"
          variant="text"
          @click="load()"
        >重新获取</v-btn>
      </div>

      <div v-if="loading" class="stack" role="status">
        {{ version ? '正在下载并校验 ' + version.version + ' · ' + formatBytes(version.artifact.bytes) : '正在获取线上固件清单' }}
        <v-progress-linear color="primary" indeterminate />
      </div>

      <v-alert v-if="fault" type="error" variant="tonal">{{ fault }}</v-alert>

      <template v-if="images && version">
        <div class="row">
          <strong class="numeric">{{ version.version }} · {{ formatBytes(version.artifact.bytes) }}</strong>
          <span>SHA-256 校验通过</span>
        </div>

        <div class="row"><span>系统盘</span><span>OpenSBI · boot · rootfs</span></div>
        <div class="row"><span>BMC · {{ images.bmc.version }}</span><span>引导程序、分区表、型号、OTA 数据、应用和开机图</span></div>
        <div class="row"><span>触控 · {{ images.system.meta.esp_firmware.touch_version }}</span><span>重启后由 srgnboot 按需更新</span></div>
      </template>
    </section>

    <section class="panel stack">
      <template v-if="!active">
        <h2 class="panel-title"><v-icon>mdi-usb</v-icon>待刷设备</h2>
        <p v-if="device">已连接 {{ devInfo?.model }}。开始后通行证会重启进入 FEL。</p>
        <p v-else>空板可直接开始。已能开机时，在通行证「主菜单 → 设置 → 连接与设备 → USB 模式」选择「管理 APP」，再点网页顶栏「连接 USB」。</p>

        <v-text-field
          v-model="model"
          :error-messages="invalid ? '型号须为 1 至 48 个可打印 ASCII 字符，首尾不能有空格' : []"
          hint="留空使用 ArkEPassNext。要保留原型号，请填写原值。"
          label="设备型号"
          persistent-hint
          :placeholder="defaultModel"
          variant="outlined"
        />

        <label class="actions"><input v-model="fs" type="checkbox">USB 全速模式（DFU 不稳定时）</label>
        <v-alert v-if="!isSupported" type="warning">请在电脑上使用支持 WebUSB 的 Chrome 或 Edge。</v-alert>

        <div class="actions">
          <v-btn color="error" :disabled="!factory || !isSupported || lock.active.value" @click="flow?.beginFactory(fs)">开始首次刷机</v-btn>
          <v-btn to="/system" variant="text">返回系统更新</v-btn>
        </div>
      </template>

      <b v-else>设备型号 · {{ flow?.activeModel || factory?.model }}</b>
      <FlashSession ref="flow" :factory="factory" factory-page />
    </section>
  </div>
</template>

<script setup lang="ts">
  import { computed, onMounted, ref, shallowRef } from 'vue'
  import FlashSession from '@/components/FlashSession.vue'
  import PageHeader from '@/components/PageHeader.vue'
  import { useDevice } from '@/composables/useDevice'
  import { useNext } from '@/composables/useNext'
  import { defaultModel, type FactoryImages, factoryImages, validModel } from '@/device/factory'
  import { parseSystem } from '@/device/firmware'
  import { defaultSource, fetchFile, repository, type Version } from '@/device/packages'
  import { formatBytes } from '@/utils/format'

  const { devInfo, device, lock } = useNext()
  const { isSupported } = useDevice()
  const flow = ref<InstanceType<typeof FlashSession>>()
  const active = computed(() => !!flow.value?.active)
  const loading = ref(false)
  const fault = ref('')
  const version = shallowRef<Version>()
  const images = shallowRef<FactoryImages>()
  const fs = ref(false)
  const model = ref('')
  const invalid = computed(() => !!model.value && !validModel(model.value))
  const factory = computed(() => images.value && version.value && !invalid.value
    ? {
      ...images.value, sha: version.value.artifact.sha256, version: version.value.version, model: model.value || defaultModel,
    }
    : undefined)

  async function load () {
    if (active.value || loading.value) return
    loading.value = true
    fault.value = ''
    images.value = version.value = undefined
    try {
      const feed = await repository(defaultSource)
      const latest = feed.firmware.find(v => v.compatibility.platforms.includes('srgncity') && v.compatibility.arch.includes('riscv64'))
      if (!latest) throw new Error('未找到适用于 srgncity 的线上固件')
      version.value = latest
      images.value = await factoryImages(await parseSystem(await fetchFile(defaultSource, latest.artifact)))
    } catch (error) {
      fault.value = error instanceof Error ? error.message : String(error)
    } finally {
      loading.value = false
    }
  }

  onMounted(load)
</script>

<style scoped>
.first-flash {grid-template-columns:repeat(auto-fit,minmax(min(100%,390px),1fr));align-items:stretch}
.warning {grid-column:1/-1}
.panel {align-content:start;gap:14px}
.panel .row {gap:6px 14px}
.panel .panel-title {margin-bottom:0}
</style>
