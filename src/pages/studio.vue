<template>
  <PageHeader subtitle="480 × 480 · C8 索引图 · gzip" title="开机 Logo" />

  <div class="panel stack mb-4">
    <div v-if="!flow?.active" class="row">
      <div>
        <b>{{ status ? (status.size ? '自定义开机图' : '设备默认开机图') : device ? '读取开机图信息' : '离线制作' }}</b>
        <p class="sub">{{ status ? '当前附加图 ' + status.size + ' B · 可用上限 ' + status.capacity + ' B' : '连接通行证后读取首级容量，写入前会再次核对。' }}</p>
      </div>
      <div v-if="device" class="actions">
        <v-btn :loading="loading" variant="outlined" @click="refresh">重新读取</v-btn>
        <v-btn :disabled="!status?.size || loading" variant="text" @click="restore">恢复设备默认 Logo</v-btn>
      </div>
      <v-btn v-else variant="outlined" to="/">连接设备</v-btn>
    </div>
    <v-alert v-if="fault" type="warning" variant="tonal">{{ fault }}</v-alert>
    <FlashSession ref="flow" @verified="update" />
  </div>

  <div v-show="!flow?.active" class="split">
    <section class="panel stack">
      <h2 class="panel-title mb-0">图片取景</h2>
      <div class="stage"><img ref="image" alt="裁剪原图" :src="source" @load="ready"></div>

      <div class="actions">
        <input
          ref="picker"
          accept="image/*"
          hidden
          type="file"
          @change="choose"
        >

        <v-btn variant="outlined" @click="picker?.click()">选择图片</v-btn>
        <v-btn variant="text" @click="crop?.rotate(90)">旋转</v-btn>
        <v-btn variant="text" @click="crop?.reset()">重置</v-btn>
        <v-btn variant="text" @click="full">使用全图</v-btn>
      </div>

      <label class="row">调色板上限<select v-model.number="bits"><option v-for="n in [8,7,6,5,4]" :key="n" :value="n">{{ 2**n }} 色</option></select></label>

      <label class="row">容量上限（字节）<input
        v-model.number="capacity"
        class="field"
        :max="status?.capacity ?? 65536"
        min="1"
        type="number"
      ></label>

      <v-btn color="primary" :disabled="!crop" @click="generate">生成预览</v-btn>
    </section>

    <section class="panel stack">
      <h2 class="panel-title mb-0">编码结果</h2>
      <canvas ref="preview" aria-label="开机图预览" height="480" width="480" />

      <template v-if="result">
        <span class="numeric">{{ result.used }} 色 · {{ result.data.length }} B · {{ 480/result.step }} px 采样</span>
        <div class="actions">
          <v-btn color="primary" :disabled="!status || loading || !device" @click="write">写入开机 Logo</v-btn>
          <v-btn variant="outlined" @click="download">导出 boot-logo.c8.gz</v-btn>
        </div>
      </template>

      <span v-else>调整取景后生成预览。</span>
      <p class="sub">写入时通行证会重启。系统先校验备用区的图片，再切换到新图，最后核对启动记录。</p>
    </section>
  </div>
</template>
<script lang="ts" setup>
  import Cropper from 'cropperjs'
  import { onUnmounted, ref, shallowRef, watch } from 'vue'
  import silk from '@/assets/epass-next.png'
  import FlashSession from '@/components/FlashSession.vue'
  import { useNext } from '@/composables/useNext'
  import { runtime, type Runtime } from '@/device/bmc'
  import PageHeader from '@/components/PageHeader.vue'
  import { useNotifications } from '@/composables/useNotifications'
  import { logo } from '@/device/logo'
  import { triggerBlobDownload } from '@/utils/zipMaterial'
  import 'cropperjs/dist/cropper.css'
  const { device } = useNext()
  const flow = ref<InstanceType<typeof FlashSession>>()
  const status = ref<Runtime>()
  const fault = ref('')
  const loading = ref(false)
  const source = ref(silk)
  const image = ref<HTMLImageElement>()
  const picker = ref<HTMLInputElement>()
  const crop = shallowRef<Cropper>()
  const preview = ref<HTMLCanvasElement>()
  const bits = ref(8)
  const capacity = ref(65_536)
  const result = shallowRef<ReturnType<typeof logo>>()
  const { notify } = useNotifications()
  function update (value?: Runtime) {
    status.value = value
    if (value && capacity.value > value.capacity) capacity.value = value.capacity
  }
  async function refresh () {
    const c = device.value
    status.value = undefined
    fault.value = ''
    if (!c || flow.value?.active) return
    loading.value = true
    try {
      const live = await runtime(c)
      if (c === device.value) update(live)
    } catch (error) {
      if (c === device.value) fault.value = String(error)
    } finally {
      loading.value = false
    }
  }
  function write () {
    if (result.value && status.value) flow.value?.begin({ targets: [], logo: result.value.data })
  }
  function restore () {
    flow.value?.begin({ targets: [], logo: new Uint8Array() })
  }
  watch(device, refresh, { immediate: true })
  watch(() => flow.value?.active, active => {
    if (active === false && device.value && !status.value) void refresh()
  })
  function ready () {
    crop.value = new Cropper(image.value!, { aspectRatio: 1, autoCropArea: 1, viewMode: 0, background: false,
                                             crop: () => {
                                               result.value = undefined
                                             }, ready: () => {
                                               full(); generate()
                                             } })
  }
  function full () {
    const c = crop.value!
    c.reset()
    const size = c.getImageData()
    const length = Math.max(size.naturalWidth, size.naturalHeight)
    c.setData({ x: (size.naturalWidth - length) / 2, y: (size.naturalHeight - length) / 2, width: length, height: length })
  }
  function dispose () {
    crop.value?.destroy()
    crop.value = undefined
    if (source.value.startsWith('blob:')) URL.revokeObjectURL(source.value)
  }
  function choose () {
    const file = picker.value?.files?.[0]
    if (!file) return
    dispose()
    result.value = undefined
    source.value = URL.createObjectURL(file)
    picker.value!.value = ''
  }
  function generate () {
    try {
      if (status.value && capacity.value > status.value.capacity) throw new Error('超过当前设备容量')
      const src = crop.value!.getCroppedCanvas({ width: 480, height: 480, fillColor: '#000' })
      const pixels = src.getContext('2d')!.getImageData(0, 0, 480, 480)
      result.value = logo(pixels.data, capacity.value, bits.value)
      const raw = result.value.raw
      for (let i = 0; i < 480 * 480; i++) {
        const k = raw[1024 + i]! * 4
        for (let j = 0; j < 3; j++) pixels.data[i * 4 + j] = raw[k + 2 - j]!
        pixels.data[i * 4 + 3] = 255
      }
      preview.value!.getContext('2d')!.putImageData(pixels, 0, 0)
    } catch (error) {
      notify(String(error), 'error')
    }
  }
  function download () {
    triggerBlobDownload(new Blob([new Uint8Array(result.value!.data)]), 'boot-logo.c8.gz')
  }
  watch([capacity, bits], () => {
    result.value = undefined
  })
  onUnmounted(dispose)
</script>
<style scoped>
.stage,canvas {background:#000;display:block;aspect-ratio:1;max-width:100%;width:min(100%,420px);margin:auto}
.stage img {display:block;max-width:100%}
</style>
