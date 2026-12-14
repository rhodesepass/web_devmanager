<template>
  <PageHeader subtitle="徽章可以离线绘制。名片和收发策略分别写入通行证。" title="擦身通信" />

  <div class="stack">
    <div class="panel row">
      <template v-if="state && device">
        <b>{{ state.enabled?'已开启':'已关闭' }} · {{ state.rf }} · {{ state.unread }} 条未读</b>

        <div class="actions">
          <select aria-label="广播策略" :disabled="busy" :value="state.mode" @change="mode(($event.target as HTMLSelectElement).value)">
            <option value="awake">仅开机时</option><option value="auto">自动</option>
          </select>

          <v-btn :disabled="busy" variant="outlined" @click="toggle">{{ state.enabled?'关闭擦身':'开启擦身' }}</v-btn>
        </div>
      </template>

      <span v-else>{{ device?'正在读取擦身状态':'离线编辑 · 连接通行证后可写入名片' }}</span>

      <div class="actions">
        <v-btn href="/docs/streetpass" rel="noopener" target="_blank" variant="text">擦身通信指南</v-btn>
        <v-btn v-if="device" :loading="busy" variant="text" @click="refresh">重新读取</v-btn>
        <v-btn v-else to="/" variant="outlined">连接设备</v-btn>
      </div>
    </div>

    <v-alert v-if="error" type="error" variant="tonal">{{ error }}</v-alert>

    <div class="split">
      <section class="panel stack">
        <h2 class="panel-title mb-0">我的名片</h2>

        <div class="actions">
          <img
            alt="徽章预览"
            class="pixel"
            height="72"
            :src="preview(card.icon)"
            width="72"
          >

          <div><strong>{{ card.name || '未命名' }}</strong><p class="sub">{{ card.bio || '还没有签名' }}</p></div>
        </div>

        <v-text-field v-model="card.name" :hint="utf8.encode(card.name).length+' / 48 字节'" label="昵称" persistent-hint />
        <v-text-field v-model="card.bio" :hint="utf8.encode(card.bio).length+' / '+(card.icon.length===2?240:153)+' 字节'" label="签名" persistent-hint />
        <div class="row"><span class="numeric">{{ card.id }}</span><v-btn variant="text" @click="card.id=newId(8)">更换匿名 ID</v-btn></div>
        <v-btn color="primary" :disabled="!device || !state || busy || !card.name.trim()" @click="save">写入名片并回读</v-btn>
        <p class="sub">写入不会改变擦身开关。更换匿名 ID 在写入后生效。</p>
      </section>

      <section class="panel stack">
        <h2 class="panel-title mb-0">像素徽章 · 32 × 32</h2>

        <div class="actions">
          <button
            v-for="(v,i) in palette"
            :key="i"
            :aria-label="'色号 '+i"
            class="swatch"
            :class="{ chosen:ink===i }"
            :style="{background:v}"
            @click="ink=i"
          />

          <input aria-label="调色" type="color" :value="palette[ink]" @change="recolor(($event.target as HTMLInputElement).value)">
          <button aria-label="撤销" :disabled="undo.length === 0" @click="back(undo,redo)"><v-icon>mdi-undo</v-icon></button>
          <button aria-label="重做" :disabled="redo.length === 0" @click="back(redo,undo)"><v-icon>mdi-redo</v-icon></button>
        </div>

        <div class="draw" :class="{grid}">
          <canvas
            ref="canvas"
            aria-label="徽章画布"
            class="pixel"
            height="32"
            width="32"
            @lostpointercapture="finish"
            @pointercancel="finish"
            @pointerdown="start"
            @pointermove="move"
            @pointerup="finish"
          />
        </div>

        <div class="row">
          <select v-model="tool" aria-label="绘图工具"><option v-for="t in ['画笔','直线','填充','取色','橡皮']" :key="t">{{ t }}</option></select>
          <label v-for="(text,i) in ['网格','左右对称','上下对称']" :key="i" class="actions"><input v-model="flags[i]" type="checkbox">{{ text }}</label>
        </div>

        <div class="actions">
          <v-btn size="small" @click="input?.click()">导入图片</v-btn>

          <input
            ref="input"
            accept="image/*"
            hidden
            type="file"
            @change="importImage"
          >

          <v-btn size="small" @click="transform('rotate')">旋转</v-btn>
          <v-btn size="small" @click="transform('flip')">翻转</v-btn>
          <v-btn size="small" @click="transform('clear')">清空</v-btn>
          <v-btn size="small" @click="collect(card.icon)">保存到徽章库</v-btn>
        </div>
      </section>
    </div>

    <section class="panel">
      <h2 class="panel-title">本机徽章库</h2>

      <div v-for="(b,i) in library" :key="b.data" class="row">
        <button class="actions" @click="replace(from64(b.data))"><img alt="" class="pixel" :src="preview(from64(b.data))" width="40">{{ b.name }}</button>
        <div class="actions"><v-btn :disabled="!i" variant="text" @click="reorder(i)">前移</v-btn><v-btn variant="text" @click="rename(i)">改名</v-btn><v-btn color="error" variant="text" @click="erase(i)">删除</v-btn></div>
      </div>

      <p class="sub mb-3">预设徽章 · 选择后可绘制副本</p>

      <div class="presets">
        <button v-for="([name],i) in badges" :key="name" @click="replace(preset(i))">
          <img alt="" class="pixel" :src="presetImages[i]" width="48"><br>{{ name }}
        </button>
      </div>
    </section>

    <section class="panel">
      <h2 class="panel-title">擦身名册 · {{ history.length }}</h2>
      <p v-if="history.length === 0" class="sub">暂无已同步的名片</p>

      <div v-for="item in history" :key="item.card.id" class="row">
        <div class="actions"><img alt="" class="pixel" :src="preview(item.card.icon)" width="48">
          <div><b>{{ item.card.name }}</b>　{{ item.count }} 次 · {{ item.rssi }} dBm<p>{{ item.card.bio }}</p></div>
        </div>

        <v-btn variant="text" @click="collect(item.card.icon)">收藏徽章</v-btn>
      </div>
    </section>
  </div>
</template>

<script setup lang="ts">
  import { computed, ref, watch, watchEffect } from 'vue'
  import PageHeader from '@/components/PageHeader.vue'
  import { useNext } from '@/composables/useNext'
  import { badges } from '@/device/badges'
  import { bmc, decode, from64, newId, to64, utf8 } from '@/device/next'
  import { badgeData, type Card, colors, decodeCard, encounters, paint, type PassState, pixel, preview, put, readCard, writeCard } from '@/device/street'

  const { device, task, busy, error, notify } = useNext()
  const state = ref<PassState>()
  const card = ref<Card>({ id: newId(8), name: '', bio: '', icon: Uint8Array.of(0, 0) })
  const history = ref<ReturnType<typeof encounters>>([])
  const input = ref<HTMLInputElement>()
  const canvas = ref<HTMLCanvasElement>()
  const flags = ref([true, false, false])
  const grid = computed(() => flags.value[0])
  const palette = computed(() => colors(badgeData(card.value.icon)))
  const preset = (i: number) => Uint8Array.of(i, 0)
  const presetImages = badges.map((_, i) => preview(Uint8Array.of(i, 0)))
  const ink = ref(1), tool = ref('画笔')
  const undo = ref<Uint8Array[]>([]), redo = ref<Uint8Array[]>([])
  const key = 'epass.badges'
  const library = ref<{ name: string, data: string }[]>(JSON.parse(localStorage.getItem(key) || '[]'))
  watch(library, rows => localStorage.setItem(key, JSON.stringify(rows)), { deep: true })
  watchEffect(() => {
    if (canvas.value) paint(canvas.value, card.value.icon)
  })
  function collect (icon: Uint8Array) {
    const data = to64(badgeData(icon))
    const existing = library.value.find(b => b.data === data)
    if (existing) return notify('已收藏为 ' + existing.name)
    const name = prompt('徽章名称', '画稿 ' + (library.value.length + 1))?.trim()
    if (name) library.value.push({ name, data })
  }
  function rename (i: number) {
    const row = library.value[i]!
    row.name = prompt('徽章名称', row.name)?.trim() || row.name
  }
  function erase (i: number) {
    if (confirm('从本机徽章库删除？')) library.value.splice(i, 1)
  }
  function reorder (i: number) {
    library.value.splice(i - 1, 0, library.value.splice(i, 1)[0]!)
  }
  function back (from: Uint8Array[], to: Uint8Array[]) {
    if (from.length > 0) {
      to.push(card.value.icon)
      card.value.icon = from.pop()!
    }
  }
  function replace (icon: Uint8Array) {
    undo.value.push(card.value.icon)
    if (undo.value.length > 80) undo.value.shift()
    redo.value = []
    card.value.icon = icon
  }
  function recolor (color: string) {
    const raw = badgeData(card.value.icon).slice(), n = Number.parseInt(color.slice(1), 16)
    new DataView(raw.buffer).setUint16(ink.value * 2, (n >> 8 & 0xf8_00) | (n >> 5 & 0x7_e0) | (n >> 3 & 31), true)
    replace(raw)
  }
  function transform (how: string) {
    const src = badgeData(card.value.icon), dst = src.slice()
    for (let i = 0; i < 1024; i++) put(dst, i, how === 'clear' ? 0 : pixel(src, how === 'flip' ? i ^ 31 : (31 - i % 32) * 32 + (i >> 5)))
    replace(dst)
  }
  async function importImage () {
    const file = input.value?.files?.[0]
    if (!file) return
    input.value!.value = ''
    try {
      const img = await createImageBitmap(file)
      const out = document.createElement('canvas')
      out.width = out.height = 32
      const ctx = out.getContext('2d')!
      const length = Math.min(img.width, img.height)
      ctx.fillStyle = palette.value[0]!
      ctx.fillRect(0, 0, 32, 32)
      ctx.drawImage(img, (img.width - length) / 2, (img.height - length) / 2, length, length, 0, 0, 32, 32)
      img.close()
      const pixels = ctx.getImageData(0, 0, 32, 32).data
      const raw = badgeData(card.value.icon).slice()
      const colors = palette.value.map(s => [1, 3, 5].map(i => Number.parseInt(s.slice(i, i + 2), 16)))
      for (let i = 0; i < 1024; i++) {
        const costs = colors.map(c => c.reduce((n, v, j) => n + (v - pixels[4 * i + j]!) ** 2, 0))
        put(raw, i, costs.indexOf(Math.min(...costs)))
      }
      replace(raw)
    } catch {
      notify('无法导入此图片', 'error')
    }
  }

  let drag: { id: number, x: number, y: number, base: Uint8Array } | undefined
  function point (e: PointerEvent) {
    const r = canvas.value!.getBoundingClientRect()
    const coord = (v: number) => Math.min(31, Math.max(0, Math.floor(v * 32 / r.width)))
    return { x: coord(e.clientX - r.left), y: coord(e.clientY - r.top) }
  }
  function start (e: PointerEvent) {
    if (drag) return
    const { x, y } = point(e), base = badgeData(card.value.icon)
    const old = pixel(base, y * 32 + x)
    if (tool.value === '取色') {
      ink.value = old
      tool.value = '画笔'
      return
    }
    if (tool.value === '填充') {
      if (old === ink.value) return
      const raw = base.slice(), queue = [y * 32 + x]
      while (queue.length > 0) {
        const i = queue.pop()!
        if (i < 0 || i >= 1024 || pixel(raw, i) !== old) continue
        put(raw, i, ink.value)
        queue.push(i + 32, i - 32)
        if (i % 32 > 0) queue.push(i - 1)
        if (i % 32 < 31) queue.push(i + 1)
      }
      replace(raw)
      return
    }
    canvas.value!.setPointerCapture(e.pointerId)
    drag = { id: e.pointerId, x, y, base }
    replace(base.slice())
    move(e)
  }
  function move (e: PointerEvent) {
    if (drag?.id !== e.pointerId) return
    const line = tool.value === '直线'
    const raw = (line ? drag.base : card.value.icon).slice()
    const p = point(e), dx = p.x - drag.x, dy = p.y - drag.y, n = Math.max(1, Math.abs(dx), Math.abs(dy))
    for (let i = 0; i <= n; i++) {
      const x = drag.x + Math.round(dx * i / n), y = drag.y + Math.round(dy * i / n)
      for (const a of flags.value[1] ? [x, 31 - x] : [x]) for (const b of flags.value[2] ? [y, 31 - y] : [y]) put(raw, b * 32 + a, tool.value === '橡皮' ? 0 : ink.value)
    }
    card.value.icon = raw
    if (!line) Object.assign(drag, p)
  }
  function finish () {
    drag = undefined
  }

  function refresh () {
    void task(async c => {
      const s: PassState = JSON.parse(await bmc(c, 'ble-pass-status'))
      const current = s.configured ? decodeCard(await readCard(c)) : undefined
      const inbox = await c.fileGet('root/.epass/streetpass/inbox.jsonl').catch(() => new Uint8Array())
      if (device.value !== c) return
      state.value = s
      history.value = encounters(decode(inbox))
      if (current && (!card.value.name || confirm('用设备中的名片替换当前草稿？'))) {
        card.value = current
        undo.value = []
        redo.value = []
      }
    })
  }
  function mode (value: string) {
    if (['awake', 'auto'].includes(value)) void task(async c => {
      state.value = JSON.parse(await bmc(c, 'ble-pass-mode ' + value))
    }, '保存广播策略')
  }
  function toggle () {
    const s = state.value!
    const first = !s.enabled && !s.confirmed
    if (first && !confirm('名片内容未经审核，公开后无法撤回。蓝牙广播可被关联追踪，自动模式关机后仍可能收发最多 24 小时。确认开启擦身？')) return
    void task(async c => {
      state.value = JSON.parse(await bmc(c, 'ble-pass-enable ' + (s.enabled ? 'off' : (first ? 'on confirm' : 'on'))))
      if (state.value?.enabled === s.enabled) throw new Error('设备未确认开关状态')
    }, '更新擦身开关')
  }
  function save () {
    if (confirm('将当前名片写入通行证？')) void task(async c => {
      state.value = await writeCard(c, card.value)
    }, '写入并核对名片')
  }
  watch(device, () => {
    state.value = undefined
    history.value = []
    refresh()
  }, { immediate: true })
</script>
<style scoped>
.pixel {image-rendering:pixelated}
.draw {width:min(100%,340px);margin:auto;position:relative}
.draw canvas {display:block;width:100%;touch-action:none;cursor:crosshair}
.grid:after {content:'';position:absolute;inset:0;background:linear-gradient(#8886 1px,transparent 1px),linear-gradient(90deg,#8886 1px,transparent 1px);background-size:3.125% 3.125%;pointer-events:none}
.swatch {width:32px;height:32px;border:1px solid var(--line)}
.chosen {outline:2px solid var(--signal);outline-offset:2px}
.presets {display:grid;grid-template-columns:repeat(auto-fit,minmax(96px,1fr));gap:12px}
.presets button {padding:10px 0;background:var(--wash);font-size:13px}
</style>
