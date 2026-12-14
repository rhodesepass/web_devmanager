<template>
  <div class="manual-panel">
    <header class="manual-head">
      <div class="toc-anchor" @pointerenter="enterToc" @pointerleave="leaveToc">
        <button
          aria-controls="manual-tree"
          :aria-expanded="toc"
          class="bar-button"
          :class="{ on: toc }"
          title="目录"
          type="button"
          @click="toggleToc"
        >
          <v-icon size="20">mdi-format-list-bulleted</v-icon>
        </button>

        <nav v-if="toc" id="manual-tree" aria-label="手册目录" class="toc">
          <ManualTree
            :collapsed="collapsed"
            :current="current?.id ?? ''"
            :nodes="manualTree"
            @pick="id => pick(id)"
            @toggle="toggleFolder"
          />
        </nav>
      </div>

      <strong>使用文档</strong>

      <button
        aria-label="关闭使用文档"
        class="bar-button"
        title="关闭"
        type="button"
        @click="close()"
      >
        <v-icon size="20">mdi-close</v-icon>
      </button>
    </header>

    <input
      v-model.trim="search"
      aria-label="搜索使用文档"
      class="field"
      placeholder="搜索功能或操作"
      type="search"
      @keydown.esc.stop="search ? search = '' : close()"
    >

    <div v-if="search" class="results">
      <button
        v-for="item in matches"
        :key="item.path"
        class="result"
        type="button"
        @click="openHit(item)"
      >
        <small v-if="item.chapter">{{ item.chapter }}</small>
        <span>{{ item.title }}</span>

        <em>
          <template v-for="(part, i) in pieces(item.excerpt)" :key="i">
            <mark v-if="part.hit">{{ part.text }}</mark>
            <template v-else>{{ part.text }}</template>
          </template>
        </em>
      </button>

      <p v-if="matches.length === 0" class="sub miss">没有找到相关操作，试试「长按」或「名片」。</p>
    </div>

    <template v-else>
      <button
        v-if="toc && !canHover"
        aria-label="关闭目录"
        class="toc-scrim"
        tabindex="-1"
        type="button"
        @click="toc = false"
      />

      <div ref="scroller" class="manual-body">
        <article v-if="current" ref="article" class="reading">
          <div class="chapter-line">
            <span class="eyebrow">{{ current.dir.join(' / ') || '使用文档' }}</span>
            <span class="numeric">{{ String(index + 1).padStart(2, '0') }} / {{ docs.length }}</span>
          </div>

          <h1>{{ current.name }}</h1>

          <nav aria-label="本章目录" class="outline">
            <button
              v-for="section in current.sections.slice(1)"
              :key="section.hash"
              :class="{ selected: target?.hash === section.hash }"
              type="button"
              @click="pick(current.id, section.hash)"
            >{{ section.title }}</button>
          </nav>

          <div class="contents" @click="follow" @input="filterFields" v-html="current.html" />

          <footer class="row">
            <button v-if="previous" type="button" @click="pick(previous.id)">← {{ previous.name }}</button>
            <button v-if="next" type="button" @click="pick(next.id)">{{ next.name }} →</button>
          </footer>
        </article>

        <p v-else class="sub miss">没有这篇文档。从目录里另选一节。</p>
      </div>
    </template>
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

        <span aria-live="polite">{{ shot + 1 }} / {{ current?.images.length }}　{{ preview.caption }}</span>

        <v-btn
          aria-label="下一张"
          :disabled="!current || shot + 1 === current.images.length"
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
  import { computed, nextTick, onBeforeUnmount, ref, watch } from 'vue'
  import { useRoute, useRouter } from 'vue-router'
  import ManualTree from '@/components/ManualTree.vue'
  import { useManualPanel } from '@/composables/useManualPanel'
  import { useNotifications } from '@/composables/useNotifications'
  import { docs, manualTree, searchManual } from '@/config/manual'
  import { triggerBlobDownload } from '@/utils/zipMaterial'

  const route = useRoute()
  const router = useRouter()
  const { notify } = useNotifications()
  const { target, show, close } = useManualPanel()
  const canHover = window.matchMedia('(hover: hover) and (pointer: fine)').matches
  const article = ref<HTMLElement>()
  const scroller = ref<HTMLElement>()
  const search = ref('')
  const toc = ref(false)
  const collapsed = ref<string[]>([])
  let hideTimer = 0
  const shot = ref(-1)
  const matches = computed(() => search.value ? searchManual(search.value) : [])
  const index = computed(() => docs.findIndex(d => d.id === target.value?.id))
  const current = computed(() => docs[index.value])
  const previous = computed(() => docs[index.value - 1])
  const next = computed(() => docs[index.value + 1])
  const preview = computed(() => current.value?.images[shot.value] ?? null)

  function enterToc (event: PointerEvent) {
    if (!canHover || event.pointerType === 'touch') return
    window.clearTimeout(hideTimer)
    toc.value = true
  }

  function leaveToc (event: PointerEvent) {
    if (!canHover || event.pointerType === 'touch') return
    window.clearTimeout(hideTimer)
    hideTimer = window.setTimeout(() => {
      toc.value = false
    }, 140)
  }

  function toggleToc (event: MouseEvent) {
    if (canHover && event.detail !== 0) return
    window.clearTimeout(hideTimer)
    toc.value = !toc.value
  }

  onBeforeUnmount(() => window.clearTimeout(hideTimer))

  function reveal (id: string) {
    const doc = docs.find(d => d.id === id)
    if (!doc) return
    const chain: string[] = []
    const paths = new Set<string>()
    for (const name of doc.dir) {
      chain.push(name)
      paths.add(chain.join('/'))
    }
    collapsed.value = collapsed.value.filter(path => !paths.has(path))
  }

  function toggleFolder (path: string) {
    collapsed.value = collapsed.value.includes(path)
      ? collapsed.value.filter(item => item !== path)
      : [...collapsed.value, path]
  }

  function pick (id: string, hash = '') {
    toc.value = false
    search.value = ''
    reveal(id)
    void show(id, hash)
  }

  function openHit (item: { id: string, path: string }) {
    const hash = item.path.includes('#') ? item.path.slice(item.path.indexOf('#')) : ''
    pick(item.id, hash)
  }

  function pieces (excerpt: string) {
    const q = search.value.trim()
    const at = q ? excerpt.toLowerCase().indexOf(q.toLowerCase()) : -1
    if (at < 0) return [{ hit: false, text: excerpt }]
    return [
      { hit: false, text: excerpt.slice(0, at) },
      { hit: true, text: excerpt.slice(at, at + q.length) },
      { hit: false, text: excerpt.slice(at + q.length) },
    ].filter(part => part.text)
  }

  function move (offset: number) {
    if (current.value && current.value.images[shot.value + offset]) shot.value += offset
  }

  function filterFields (event: Event) {
    const input = event.target
    if (!(input instanceof HTMLInputElement)) return
    const fields = input.closest('.pass-fields')
    if (!fields) return
    const query = input.value.toLowerCase().trim()
    let count = 0
    for (const row of fields.querySelectorAll('tbody tr')) {
      const matched = row.textContent.toLowerCase().includes(query)
      row.toggleAttribute('hidden', !matched)
      if (matched) count++
    }
    fields.querySelector('output')!.value = count ? count + ' 项' : '没有匹配的字段'
  }

  async function follow (event: MouseEvent) {
    const hit = event.target as Element
    const button = hit.closest<HTMLElement>('[data-shot]')
    if (button) {
      shot.value = Number(button.dataset.shot)
      return
    }
    const action = hit.closest<HTMLElement>('[data-config]')?.dataset.config
    if (action) {
      const code = hit.closest('.pass-example')!.querySelector('code')!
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
    const a = hit.closest('a')
    if (!a || a.origin !== location.origin || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return
    event.preventDefault()
    const path = a.pathname.replace(/\/$/, '') || '/'
    if (path === '/docs' || path.startsWith('/docs/')) {
      const id = path === '/docs' ? 'start' : decodeURIComponent(path.slice('/docs/'.length))
      pick(id, a.hash)
      return
    }
    void router.push({ path: a.pathname, query: { ...route.query }, hash: a.hash })
  }

  watch(() => route.query.manual, async value => {
    shot.value = -1
    const id = target.value?.id
    if (id) reveal(id)
    await nextTick()
    const root = article.value
    const box = scroller.value
    if (!root || !box) return
    const hash = target.value?.hash
    const section = hash && root.querySelector('#' + CSS.escape(hash.slice(1)))
    if (!section) {
      box.scrollTop = 0
      return
    }
    // 设备图固定为 9:16，目标上方的网页截图和字体加载完成后才能确定最终位置。
    const before = Array.from(root.querySelectorAll<HTMLImageElement>('.wide img'))
      .filter(img => img.compareDocumentPosition(section) & Node.DOCUMENT_POSITION_FOLLOWING)
    await Promise.allSettled([document.fonts.ready, ...before.map(img => img.decode())])
    if (route.query.manual !== value || !section.isConnected) return
    const top = section.getBoundingClientRect().top - box.getBoundingClientRect().top + box.scrollTop
    box.scrollTo({ top: Math.max(0, top - 8) })
  }, { immediate: true })
</script>

<style scoped>
.manual-panel {position:relative;container-type:inline-size;flex:1;min-height:0;display:flex;flex-direction:column;background:var(--sheet);color:var(--ink)}
.manual-head {display:flex;align-items:center;gap:2px;padding:6px 8px 0;position:relative;z-index:6}
.manual-head strong {flex:1;font-size:15px;font-weight:650}
.toc-anchor {position:relative}
.toc {position:absolute;top:calc(100% + 4px);left:0;z-index:2;width:min(440px,calc(100cqi - 16px));max-height:min(68dvh,520px);overflow:auto;padding:6px 4px;background:var(--sheet);border:1px solid var(--line);box-shadow:0 16px 36px rgba(0,0,0,.32)}
.toc-scrim {position:absolute;inset:0;z-index:4;border:0;background:transparent;padding:0}
.manual-panel .field {width:auto;margin:8px 12px 10px}
.results,.manual-body {flex:1;min-height:0;overflow:auto}
.result {width:100%;display:flex;flex-direction:column;align-items:flex-start;gap:2px;text-align:left;background:none;border:none;color:inherit;font:inherit;padding:10px 14px;border-bottom:1px solid var(--line)}
.result:hover {background:var(--wash)}
.result small,.result em {color:var(--muted);font-style:normal;font-size:13px;line-height:1.5}
.result mark {background:transparent;color:var(--signal);font-weight:650}
.miss {padding:12px 16px}
.reading {padding:8px 16px 28px;line-height:1.75;font-size:15px}
.chapter-line {display:flex;align-items:center;justify-content:space-between;gap:12px;font-size:12px;color:var(--muted)}
.outline {display:flex;flex-wrap:wrap;gap:4px 14px;margin:10px 0 16px;font-size:14px}
.outline button,footer button {background:none;border:none;color:var(--data);font:inherit;text-align:left;padding:0;text-decoration:none}
.outline button:hover,.outline button.selected,footer button:hover {text-decoration:underline;text-underline-offset:4px}
.reading :deep(h1) {font-size:22px;line-height:1.35;margin:8px 0 12px}
.reading :deep(h2) {font-size:18px;line-height:1.5;margin:28px 0 8px;padding-top:12px;border-top:1px solid var(--line);scroll-margin-top:8px}
.reading :deep(h2:target) {color:var(--data)}
.reading :deep(p) {margin:10px 0}
.reading :deep(li) {padding-left:4px;margin-bottom:6px}
.reading :deep(ol),.reading :deep(ul) {padding-left:22px}
.reading :deep(code) {background:var(--wash);padding:2px 5px;white-space:pre-wrap;font:13px/1.7 var(--mono)}
.reading :deep(pre) {padding:10px;background:var(--wash);overflow:auto}
.reading :deep(pre code) {background:transparent}
.reading :deep(a) {color:var(--data);text-underline-offset:4px}
.reading :deep(blockquote) {border-left:3px solid var(--signal);padding:2px 14px;background:var(--wash);margin:14px 0}
.reading :deep(table) {display:block;overflow-x:auto;width:100%;border-collapse:collapse;font-size:14px;line-height:1.6;margin:12px 0}
.reading :deep(th),.reading :deep(td) {border-bottom:1px solid var(--line);padding:8px;text-align:left;vertical-align:top}
.reading :deep(th) {background:var(--wash)}
.reading :deep(.screens) {display:flex;justify-content:flex-start;gap:10px;margin:16px 0;align-items:flex-start;overflow-x:auto}
.reading :deep(figure) {flex:1;min-width:0;margin:0}
.reading :deep(.device) {flex:0 0 46%;max-width:46%}
.reading :deep(figure button) {display:block;width:100%;cursor:zoom-in;background:none;border:none;padding:0}
.reading :deep(figure img) {display:block;width:100%;box-shadow:0 0 0 1px var(--line)}
.reading :deep(.wide) {flex:1 1 100%}
.reading :deep(.wide img) {width:auto;max-width:100%;max-height:320px;margin:auto}
.reading :deep(.device img) {aspect-ratio:9/16;object-fit:contain;background:#0a1017}
.reading :deep(figcaption) {margin-top:8px;font-size:12px;line-height:1.55;color:var(--muted);text-align:center}
.reading :deep(.pass-example) {display:grid;grid-template-columns:minmax(0,1fr);gap:10px;margin:16px 0}
.reading :deep(.pass-example .device) {width:58%;max-width:none;flex:none;margin-inline:auto}
.reading :deep(.pass-example .actions) {margin-bottom:8px;font-size:14px}
.reading :deep(.pass-example b) {margin-right:auto;font-family:var(--mono)}
.reading :deep(.pass-example .actions button) {color:var(--data);min-height:36px;text-decoration:underline;text-underline-offset:4px}
.reading :deep(.pass-example pre) {max-height:240px;line-height:1.5}
.reading :deep(.pass-example pre code) {padding:0;font:12px/1.6 var(--mono)}
.reading :deep(.pass-fields .row) {flex-wrap:nowrap}
.reading :deep(.pass-fields .field) {width:auto;flex:1;min-width:0;margin:0;font-size:14px}
.reading :deep(.pass-fields output) {flex-shrink:0}
.reading :deep(.pass-fields table) {margin-top:0}
.reading :deep(.pass-fields thead) {position:absolute;clip-path:inset(50%)}
.reading :deep(.pass-fields tbody tr:not([hidden])) {display:grid;border-top:1px solid var(--line);padding:8px 0}
.reading :deep(.pass-fields td) {width:100%;padding:3px 0;border:0}
.reading :deep(.pass-fields td:first-child) {display:flex;align-items:baseline;gap:8px;flex-wrap:wrap}
.reading :deep(.pass-fields td:last-child:not(:has(strong))::before) {content:'默认值　';color:var(--muted)}
.reading :deep(.pass-fields small) {display:block;color:var(--muted);margin:0}
.reading :deep(.color-chip) {display:inline-block;width:.85em;height:.85em;margin-right:5px;vertical-align:baseline;border:1px solid var(--line)}
.viewer {background:rgb(var(--v-theme-surface));color:rgb(var(--v-theme-on-surface))}
.viewer img {display:block;width:100%;height:calc(100dvh - 180px);object-fit:contain;background:#080c10}
.controls {display:flex;align-items:center;gap:6px;padding:8px}
.controls span {flex:1;line-height:1.5;text-align:center;font-size:14px}
footer {margin-top:28px;border-top:1px solid var(--line);font-size:14px;align-items:flex-start}
footer button {padding:6px 0}
</style>
