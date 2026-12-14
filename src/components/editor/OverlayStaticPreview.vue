<template>
  <v-card class="pa-3 mt-4" variant="tonal">
    <div class="d-flex align-center justify-space-between mb-2 ga-2">
      <div class="text-body-2">叠加预览 · 设备 720×1280 C8 渲染</div>

      <div v-if="project.overlay.type !== 'none'" class="d-flex align-center ga-1">
        <v-btn
          density="compact"
          :prepend-icon="animating ? 'mdi-stop' : 'mdi-play'"
          size="small"
          variant="tonal"
          @click="toggleAnim"
        >
          {{ animating ? '静止终态' : '预览动画' }}
        </v-btn>

        <v-btn
          v-if="animating"
          density="compact"
          icon="mdi-replay"
          size="x-small"
          title="从入场重播"
          variant="text"
          @click="restartAnim"
        />
      </div>
    </div>

    <div ref="containerRef" class="preview-box" />
  </v-card>
</template>

<script setup lang="ts">
  import Konva from 'konva'
  import { onBeforeUnmount, onMounted, ref, watch } from 'vue'
  import { useEditorProject } from '@/composables/useEditorProject'
  import { OPINFO_PASS_DURATION_US, PASS_STEP_US } from '@/editor-core/overlay/passEngine'
  import { ArknightsOverlayPreview } from './overlayPreview'

  const { project } = useEditorProject()
  const containerRef = ref<HTMLDivElement>()
  const animating = ref(false)

  const STAGE_W = 240

  let stage: Konva.Stage | undefined
  let bgLayer: Konva.Layer | undefined
  let overlayLayer: Konva.Layer | undefined
  let preview: ArknightsOverlayPreview | undefined
  let rafId = 0
  let animStartMs = 0

  function restingElapsedUs (): number {
    return project.value.overlay.type === 'image'
      ? Math.max(project.value.overlay.durationUs, 1)
      : OPINFO_PASS_DURATION_US
  }

  function layout () {
    if (!stage || !bgLayer) {
      return
    }
    const { width: cw, height: ch } = project.value.canvas
    const scale = STAGE_W / cw
    stage.size({ width: STAGE_W, height: Math.round(ch * scale) })
    stage.scale({ x: scale, y: scale })
    bgLayer.destroyChildren()
    bgLayer.add(new Konva.Rect({ x: 0, y: 0, width: cw, height: ch, fill: '#101010', listening: false }))
    stage.batchDraw()
  }

  function stepAnim (nowMs: number) {
    if (!animating.value || !preview) {
      return
    }
    if (project.value.overlay.type === 'none') {
      stopAnim()
      return
    }
    if (!animStartMs) {
      animStartMs = nowMs
    }
    const rawUs = Math.max(0, (nowMs - animStartMs) * 1000)
    const stepUs = project.value.overlay.type === 'image' ? 20_000 : PASS_STEP_US
    const quantizedUs = Math.trunc(rawUs / stepUs) * stepUs
    preview.renderFrame(true, quantizedUs)
    rafId = requestAnimationFrame(stepAnim)
  }

  function startAnim () {
    if (project.value.overlay.type === 'none') {
      return
    }
    cancelAnimationFrame(rafId)
    animating.value = true
    animStartMs = 0
    preview?.renderFrame(true, 0)
    rafId = requestAnimationFrame(stepAnim)
  }

  function stopAnim () {
    animating.value = false
    cancelAnimationFrame(rafId)
    rafId = 0
    preview?.renderFrame(project.value.overlay.type !== 'none', restingElapsedUs())
  }

  function toggleAnim () {
    if (animating.value) {
      stopAnim()
    } else {
      startAnim()
    }
  }

  function restartAnim () {
    startAnim()
  }

  function refreshConfig () {
    if (!preview) {
      return
    }
    preview.setScale(project.value.canvas.width / 360)
    if (project.value.overlay.type === 'none' && animating.value) {
      stopAnim()
    }
    if (!animating.value) {
      preview.renderFrame(project.value.overlay.type !== 'none', restingElapsedUs())
    }
    void preview.setConfig(project.value.overlay, project.value.name, project.value.description)
  }

  onMounted(() => {
    stage = new Konva.Stage({ container: containerRef.value!, width: STAGE_W, height: 10 })
    bgLayer = new Konva.Layer({ listening: false })
    overlayLayer = new Konva.Layer({ listening: false })
    stage.add(bgLayer, overlayLayer)
    preview = new ArknightsOverlayPreview(overlayLayer)
    layout()
    refreshConfig()
  })

  onBeforeUnmount(() => {
    cancelAnimationFrame(rafId)
    preview?.destroy()
    stage?.destroy()
  })

  watch(
    () => [project.value.name, project.value.description, JSON.stringify(project.value.overlay), project.value.canvas.width] as const,
    () => {
      layout()
      refreshConfig()
    },
  )
</script>

<style scoped>
.preview-box {
  display: flex;
  justify-content: center;
}
</style>
