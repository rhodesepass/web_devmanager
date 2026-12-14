<template>
  <div class="panel split mb-5">
    <div class="preview">
      <canvas ref="canvas" aria-label="扩列图预览" height="1280" width="720" />
      <div v-if="!hasContent"><v-icon size="48">mdi-image-plus-outline</v-icon><p>720 × 1280</p></div>
    </div>

    <div class="stack">
      <div class="actions">
        <v-btn prepend-icon="mdi-image-plus" variant="outlined" @click="picker?.click()">{{ image?'更换图片':'导入图片' }}</v-btn>

        <input
          ref="picker"
          accept="image/*"
          hidden
          type="file"
          @change="open"
        >

        <v-btn v-if="image" variant="text" @click="clear">移除图片</v-btn>
      </div>

      <div v-if="image">
        <label class="row">取景方式<select v-model="fill"><option :value="true">填满画布</option><option :value="false">完整显示</option></select></label>

        <label v-for="(title,i) in ['缩放','水平位置','垂直位置']" :key="i" class="row">{{ title }}
          <input
            :max="i?1:4"
            v-model.number="params[i]"
            :min="i?0:1"
            step="0.01"
            type="range"
          >
        </label>
      </div>

      <v-textarea
        v-model="caption"
        counter="160"
        label="名片文字"
        maxlength="160"
        rows="3"
      />

      <v-text-field
        v-model="qr"
        :error-messages="fault"
        :hint="utf8.encode(qr).length+' / 512 字节'"
        label="二维码内容或链接"
        persistent-hint
      />

      <div class="actions">
        <v-btn color="primary" :disabled="!hasContent || !!fault || !device" @click="save(true)">发送到通行证</v-btn>
        <v-btn :disabled="!hasContent || !!fault" variant="outlined" @click="save(false)">导出 JPEG</v-btn>
      </div>

      <p class="sub">预览和二维码均在本机生成。名片最多显示 6 行文字。</p>
    </div>
  </div>
</template>
<script setup lang="ts">
  import qrcode from 'qrcode-generator'
  import { computed, onUnmounted, ref, shallowRef, watchEffect } from 'vue'
  import { useDispImg } from '@/composables/useDispImg'
  import { useNext } from '@/composables/useNext'
  import { utf8 } from '@/device/next'
  import { encodeCroppedCanvas, nextDispImgFileName } from '@/utils/dispImgProcess'
  import { triggerBlobDownload } from '@/utils/zipMaterial'

  const { device, notify } = useNext()
  const { upload } = useDispImg()
  const qr = ref(''), caption = ref(''), fault = ref('')
  const canvas = ref<HTMLCanvasElement>(), picker = ref<HTMLInputElement>()
  const image = shallowRef<ImageBitmap>()
  const params = ref([1, 0.5, 0.5])
  const fill = ref(true)
  const hasContent = computed(() => image.value || caption.value.trim() || qr.value.trim())
  qrcode.stringToBytes = s => Array.from(utf8.encode(s))
  function clear () {
    image.value?.close(); image.value = undefined
  }
  async function open () {
    const file = picker.value?.files?.[0]
    if (!file) return
    picker.value!.value = ''
    try {
      const next = await createImageBitmap(file)
      clear()
      image.value = next
      params.value = [1, 0.5, 0.5]
    } catch {
      notify('无法解码图片', 'error')
    }
  }
  watchEffect(() => {
    const ctx = canvas.value?.getContext('2d')
    if (!ctx) return
    fault.value = ''
    ctx.fillStyle = '#18222e'
    ctx.fillRect(0, 0, 720, 1280)
    const photo = image.value
    if (photo) {
      const scale = (fill.value ? Math.max : Math.min)(720 / photo.width, 1280 / photo.height) * params.value[0]!
      const w = photo.width * scale, h = photo.height * scale
      ctx.drawImage(photo, (720 - w) * params.value[1]!, (1280 - h) * params.value[2]!, w, h)
    }
    if (qr.value.trim()) {
      if (utf8.encode(qr.value).length > 512) {
        fault.value = '二维码内容超过 512 字节'; return
      }
      const code = qrcode(0, 'M')
      code.addData(qr.value, 'Byte')
      code.make()
      const count = code.getModuleCount()
      const scale = Math.floor(288 / (count + 8)), side = scale * (count + 8)
      ctx.fillStyle = '#fff'
      ctx.fillRect(680 - side, 1240 - side, side, side)
      ctx.fillStyle = '#000'
      for (let y = 0; y < count; y++) for (let x = 0; x < count; x++) {
        if (code.isDark(y, x)) ctx.fillRect(680 - side + (x + 4) * scale, 1240 - side + (y + 4) * scale, scale, scale)
      }
    }
    if (caption.value.trim()) {
      ctx.font = '500 42px sans-serif'
      const lines: string[] = []
      let line = ''
      for (const ch of caption.value) {
        if (ch === '\n' || ctx.measureText(line + ch).width > 600) {
          lines.push(line)
          line = ''
        }
        if (ch !== '\n') line += ch
      }
      lines.push(line)
      if (lines.length > 6) {
        lines.length = 6; lines[5] = Array.from(lines[5]!).slice(0, -1).join('') + '…'
      }
      const height = lines.length * 56 + 42, top = (qr.value.trim() ? 926 : 1240) - height
      ctx.fillStyle = '#0a0d13bb'
      ctx.beginPath()
      ctx.roundRect(40, top, 640, height, 8)
      ctx.fill()
      ctx.fillStyle = '#fff'
      for (const [i, text] of lines.entries()) ctx.fillText(text, 60, top + 64 + i * 56, 600)
    }
  })
  async function save (send: boolean) {
    const c = device.value
    const file = await encodeCroppedCanvas(canvas.value!, { width: 720, height: 1280, value: '720', label: '高清' }, 0.92)
    const name = nextDispImgFileName()
    if (!send) return triggerBlobDownload(file, name)
    if (!c || c !== device.value) return
    await upload(file, name).catch(() => {})
  }
  onUnmounted(clear)
</script>
<style scoped>
.preview {position:relative;margin:auto;width:min(100%,300px);line-height:0}
canvas {width:100%}
.preview div {position:absolute;top:48%;text-align:center;width:100%;color:#aeb9c7;line-height:1.4}
</style>
