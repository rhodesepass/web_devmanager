<template>
  <div class="manual">
    <nav aria-label="手册章节" class="panel chapters">
      <button
        aria-controls="guide-index"
        :aria-expanded="expanded"
        class="index-toggle"
        type="button"
        @click="expanded = !expanded"
      >
        <v-icon size="19">mdi-book-open-page-variant-outline</v-icon>
        目录与搜索
        <v-icon size="18">{{ expanded ? 'mdi-chevron-up' : 'mdi-chevron-down' }}</v-icon>
      </button>

      <div id="guide-index" :class="{ expanded }">
        <input
          v-model.trim="search"
          aria-label="搜索使用文档"
          class="field"
          placeholder="搜索功能或操作"
          type="search"
        >

        <router-link
          v-for="item in matches"
          :key="item.path"
          class="topic"
          :class="{ chosen: search ? item.path === route.fullPath : item.id === current.id }"
          :to="item.path"
          @click="expanded = false"
        >
          <span><small v-if="item.chapter">{{ item.chapter }}</small>{{ item.title }}</span>
          <v-icon size="16">mdi-chevron-right</v-icon>
        </router-link>

        <p v-if="matches.length === 0" class="sub">没有找到相关操作，试试「长按」或「名片」。</p>
      </div>
    </nav>

    <article ref="article" class="panel reading">
      <div class="chapter-line">
        <span class="eyebrow">EPASS NEXT　/　使用文档</span>
        <span class="numeric">{{ String(index + 1).padStart(2, '0') }} / {{ docs.length }}</span>
      </div>

      <h1>{{ current.name }}</h1>

      <nav aria-label="本章目录" class="outline">
        <router-link
          v-for="section in current.sections.slice(1)"
          :key="section.hash"
          :class="{ selected: route.hash === section.hash }"
          :to="{ path: '/docs/' + current.id, hash: section.hash }"
        >{{ section.title }}</router-link>
      </nav>

      <div class="contents" @click="follow" @input="filterFields" v-html="current.html" />

      <footer class="row">
        <router-link v-if="previous" :to="'/docs/' + previous.id">← {{ previous.name }}</router-link>
        <router-link v-if="next" :to="'/docs/' + next.id">{{ next.name }} →</router-link>
      </footer>
    </article>
  </div>

  <v-dialog
    aria-label="文档截图"
    max-width="1140"
    :model-value="!!preview"
    @keydown.left.prevent="move(-1)"
    @keydown.right.prevent="move(1)"
    @update:model-value="shot = -1"
  >
    <div v-if="preview" class="viewer">
      <img :alt="preview.caption" :src="preview.src">

      <div class="controls">
        <v-btn
          aria-label="上一张"
          :disabled="shot === 0"
          icon="mdi-chevron-left"
          variant="text"
          @click="move(-1)"
        />

        <span aria-live="polite">{{ shot + 1 }} / {{ current.images.length }}　{{ preview.caption }}</span>

        <v-btn
          aria-label="下一张"
          :disabled="shot + 1 === current.images.length"
          icon="mdi-chevron-right"
          variant="text"
          @click="move(1)"
        />

        <v-btn aria-label="关闭截图" icon="mdi-close" variant="text" @click="shot = -1" />
      </div>
    </div>
  </v-dialog>
</template>

<script setup lang="ts">
  import { computed, nextTick, ref, watch } from 'vue'
  import { useRoute, useRouter } from 'vue-router'
  import { useNotifications } from '@/composables/useNotifications'
  import { docs, searchManual } from '@/config/manual'
  import { triggerBlobDownload } from '@/utils/zipMaterial'

  const route = useRoute()
  const router = useRouter()
  const { notify } = useNotifications()
  const article = ref<HTMLElement>()
  const search = ref('')
  const expanded = ref(false)
  const matches = computed(() => searchManual(search.value))
  const index = computed(() => Math.max(0, docs.findIndex(d => d.id === route.params.topic)))
  const current = computed(() => docs[index.value]!)
  const previous = computed(() => docs[index.value - 1])
  const next = computed(() => docs[index.value + 1])
  const shot = ref(-1)
  const preview = computed(() => current.value.images[shot.value])

  function move (offset: number) {
    if (current.value.images[shot.value + offset]) shot.value += offset
  }

  function filterFields (event: Event) {
    const input = event.target
    if (!(input instanceof HTMLInputElement)) return
    const fields = input.closest('.pass-fields')
    if (!fields) return
    const query = input.value.toLowerCase().trim()
    let count = 0
    for (const row of fields.querySelectorAll('tbody tr')) {
      const matches = row.textContent.toLowerCase().includes(query)
      row.toggleAttribute('hidden', !matches)
      if (matches) count++
    }
    fields.querySelector('output')!.value = count ? count + ' 项' : '没有匹配的字段'
  }

  async function follow (event: MouseEvent) {
    const target = event.target as Element
    const button = target.closest<HTMLElement>('[data-shot]')
    if (button) {
      shot.value = Number(button.dataset.shot)
      return
    }
    const action = target.closest<HTMLElement>('[data-config]')?.dataset.config
    if (action) {
      const code = target.closest('.pass-example')!.querySelector('code')!
      if (action === 'save') {
        triggerBlobDownload(new Blob([code.textContent + '\n'], { type: 'application/json' }), 'epconfig.json')
        return
      }
      try {
        await navigator.clipboard.writeText(code.textContent)
        notify('已复制 epconfig.json', 'success', 2000)
      } catch {
        window.getSelection()?.selectAllChildren(code)
        notify('已选中示例，请手动复制', 'warning')
      }
      return
    }
    const a = target.closest('a')
    if (!a || a.origin !== location.origin || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return
    event.preventDefault()
    void router.push(a.pathname + a.search + a.hash)
  }

  watch(() => route.fullPath, async path => {
    expanded.value = false
    shot.value = -1
    await nextTick()
    if (!article.value) return
    const section = route.hash && article.value.querySelector('#' + CSS.escape(route.hash.slice(1)))
    if (!section) {
      article.value.closest('.workspace')?.scrollIntoView({ block: 'start' })
      return
    }
    // 设备图固定为 9:16，目标上方的网页截图和字体加载完成后才能确定最终位置。
    const before = Array.from(article.value.querySelectorAll<HTMLImageElement>('.wide img'))
      .filter(img => img.compareDocumentPosition(section) & Node.DOCUMENT_POSITION_FOLLOWING)
    await Promise.allSettled([document.fonts.ready, ...before.map(img => img.decode())])
    if (path === route.fullPath && section.isConnected) section.scrollIntoView({ block: 'start' })
  }, { immediate: true })
</script>

<style scoped>
.manual {display:grid;grid-template-columns:230px minmax(0,1fr);gap:20px;align-items:start}
.chapters {padding:12px;position:sticky;top:16px;max-height:calc(100dvh - 100px);overflow:auto}
.chapters input {width:100%;margin-bottom:10px}
.index-toggle {display:none;background:none;border:none;color:inherit}
.topic {color:inherit;padding:11px 6px 11px 10px;text-decoration:none;display:flex;align-items:center;justify-content:space-between;font-size:14px;border-left:3px solid transparent}
.topic small {display:block;color:var(--muted);margin-bottom:2px}
.topic.chosen,.topic:hover {background:var(--wash);color:var(--data)}
.topic.chosen {border-left-color:var(--signal);font-weight:650}
.reading {padding:clamp(20px,3vw,48px);line-height:1.85}
.chapter-line {display:flex;align-items:center;justify-content:space-between;font-size:12px;color:var(--muted)}
.outline {display:flex;flex-wrap:wrap;gap:4px 18px;margin:12px 0 22px;font-size:14px}
.outline a {text-decoration:none}
.outline a:hover,.outline a.selected {text-decoration:underline}
.reading :deep(h1) {font-size:clamp(24px,2.2vw,32px);line-height:1.35;margin:10px 0 16px}
.reading :deep(h2) {font-size:21px;line-height:1.5;margin:36px 0 10px;padding-top:16px;border-top:1px solid var(--line);scroll-margin-top:14px}
.reading :deep(h2:target) {color:var(--data)}
.reading :deep(p) {margin:12px 0}
.reading :deep(li) {padding-left:4px;margin-bottom:6px}
.reading :deep(ol),.reading :deep(ul) {padding-left:24px}
.reading :deep(code) {background:var(--wash);padding:2px 5px;white-space:pre-wrap;font:14px/1.8 var(--mono)}
.reading :deep(pre) {padding:12px;background:var(--wash);overflow:auto}
.reading :deep(pre code) {background:transparent}
.reading :deep(a) {color:var(--data);text-underline-offset:4px}
.reading :deep(blockquote) {border-left:3px solid var(--signal);padding:2px 16px;background:var(--wash);margin:18px 0}
.reading :deep(table) {width:100%;border-collapse:collapse;font-size:15px;line-height:1.65;margin:16px 0}
.reading :deep(th),.reading :deep(td) {border-bottom:1px solid var(--line);padding:10px;text-align:left;vertical-align:top}
.reading :deep(th) {background:var(--wash)}
.reading :deep(td:first-child) {width:32%}
.reading :deep(.screens) {display:flex;justify-content:center;gap:clamp(10px,2vw,24px);margin:22px 0;align-items:flex-start}
.reading :deep(figure) {flex:1;min-width:0;margin:0}
.reading :deep(.device) {max-width:220px}
.reading :deep(figure button) {display:block;width:100%;cursor:zoom-in;background:none;border:none;padding:0}
.reading :deep(figure img) {display:block;width:100%;box-shadow:0 0 0 1px var(--line)}
.reading :deep(.wide img) {width:auto;max-width:100%;max-height:640px;margin:auto}
.reading :deep(.device img) {aspect-ratio:9/16;object-fit:contain;background:#0a1017}
.reading :deep(figcaption) {margin-top:9px;font-size:13px;line-height:1.6;color:var(--muted);text-align:center}
.reading :deep(.pass-example) {display:grid;grid-template-columns:minmax(140px,25%) minmax(0,1fr);gap:20px;margin:20px 0}
.reading :deep(.pass-example .actions) {margin-bottom:8px;font-size:14px}
.reading :deep(.pass-example b) {margin-right:auto;font-family:var(--mono)}
.reading :deep(.pass-example .actions button) {color:var(--data);min-height:36px;text-decoration:underline;text-underline-offset:4px}
.reading :deep(.pass-example pre) {max-height:340px;line-height:1.5}
.reading :deep(.pass-example pre code) {padding:0;font:13px/1.65 var(--mono)}
.reading :deep(.pass-fields .row) {flex-wrap:nowrap}
.reading :deep(.pass-fields .field) {width:17em;min-width:0}
.reading :deep(.pass-fields output) {flex-shrink:0}
.reading :deep(.pass-fields table) {margin-top:0;table-layout:fixed}
.reading :deep(.pass-fields th:first-child) {width:32%}
.reading :deep(.pass-fields th:last-child) {width:24%}
.reading :deep(.pass-fields small) {display:block;color:var(--muted);margin-top:4px}
.reading :deep(.color-chip) {display:inline-block;width:.85em;height:.85em;margin-right:5px;vertical-align:baseline;border:1px solid var(--line)}
.viewer {background:rgb(var(--v-theme-surface));color:rgb(var(--v-theme-on-surface))}
.viewer img {display:block;width:100%;height:calc(100dvh - 180px);object-fit:contain;background:#080c10}
.controls {display:flex;align-items:center;gap:6px;padding:8px}
.controls span {flex:1;line-height:1.5;text-align:center;font-size:14px}
footer {margin-top:36px;border-top:1px solid var(--line);font-size:14px}
@media(max-width:960px){
  .manual{grid-template-columns:minmax(0,1fr);gap:12px}
  .chapters{position:static;max-height:55dvh}
  .index-toggle{display:flex;width:100%;align-items:center;gap:8px;min-height:28px}
  .index-toggle i:last-child{margin-left:auto}
  #guide-index:not(.expanded){display:none}
  #guide-index{padding-top:12px}
}
@media(max-width:600px){
  .reading{padding:16px;font-size:15px}
  .reading :deep(.pass-example){grid-template-columns:minmax(0,1fr);gap:10px}
  .reading :deep(.pass-example .device){width:58%;margin-inline:auto}
  .reading :deep(.pass-example pre){max-height:240px}
  .reading :deep(.pass-fields .field){flex:1;font-size:14px}
  .reading :deep(.pass-fields thead){position:absolute;clip-path:inset(50%)}
  .reading :deep(.pass-fields tbody tr:not([hidden])){display:grid;border-top:1px solid var(--line);padding:10px 0}
  .reading :deep(.pass-fields td){width:100%;padding:3px 0;border:0}
  .reading :deep(.pass-fields td:first-child){display:flex;align-items:baseline;gap:8px;flex-wrap:wrap}
  .reading :deep(.pass-fields td:last-child:not(:has(strong))::before){content:'默认值　';color:var(--muted)}
  .reading :deep(.pass-fields small){margin:0}
  .reading :deep(.color-chip + code){font-size:12px;padding:0;white-space:nowrap}
  .reading :deep(th),.reading :deep(td){padding:8px 5px;font-size:14px}
  .reading :deep(.screens){overflow-x:auto;justify-content:flex-start;scroll-snap-type:x proximity;padding:1px 1px 10px}
  .reading :deep(.device){flex:0 0 63%;scroll-snap-align:start}
  .reading :deep(figure:only-child){margin-inline:auto}
  .controls{gap:0;padding:4px}
  .controls span{font-size:13px}
}
</style>
