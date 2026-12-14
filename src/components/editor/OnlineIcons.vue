<template>
  <v-btn block prepend-icon="mdi-cloud-outline" variant="tonal" @click="open = true">在线图标</v-btn>

  <v-dialog v-model="open" max-width="580" scrollable>
    <v-card>
      <v-card-title class="d-flex align-center">
        在线图标
        <v-spacer />

        <v-btn
          aria-label="关闭"
          icon="mdi-close"
          size="small"
          variant="text"
          @click="open = false"
        />
      </v-card-title>

      <div class="px-4 pb-2">
        <v-text-field
          v-model="query"
          clearable
          density="compact"
          hide-details
          placeholder="搜索名称、分类或关键词"
          prepend-inner-icon="mdi-magnify"
          variant="outlined"
        />

        <v-chip-group v-model="category" mandatory show-arrows>
          <v-chip value="">全部</v-chip>
          <v-chip v-for="type in categories" :key="type" :value="type">{{ type }}</v-chip>
        </v-chip-group>

        <v-progress-linear v-if="loading" indeterminate />

        <v-alert v-else-if="error" density="compact" type="warning">
          图标库加载失败
          <v-btn size="small" variant="text" @click="load">重试</v-btn>
        </v-alert>

        <div v-else class="text-caption">{{ results.length > 0 ? results.length + ' 个图标' : '没有匹配的图标' }}</div>
      </div>

      <v-card-text>
        <div class="icons">
          <button
            v-for="item in results"
            :key="item.file"
            class="text-body-2"
            type="button"
            @click="pick($event)"
          >
            <img
              alt=""
              crossorigin="anonymous"
              loading="lazy"
              :src="base + item.file"
              @error="failed.add(item.file)"
              @load="failed.delete(item.file)"
            >
            {{ item.name }}
            <span v-if="failed.has(item.file)"> · 重试</span>
          </button>
        </div>
      </v-card-text>
    </v-card>
  </v-dialog>
</template>

<script setup lang="ts">
  import type { CatalogIcon } from '@/editor-core/iconCatalog'
  import { computed, ref, watch } from 'vue'
  import { filterIcons, parseIcons } from '@/editor-core/iconCatalog'

  const emit = defineEmits<{ pick: [url: string, width: number, height: number] }>()
  const base = 'https://epmanifest.iccmc.cc/eprv/opinfo-icons/'
  const open = ref(false)
  const query = ref('')
  const category = ref('')
  const icons = ref<CatalogIcon[]>([])
  const failed = ref(new Set<string>())
  const loading = ref(false)
  const error = ref(false)
  const categories = computed(() => [...new Set(icons.value.map(icon => icon.category))])
  const results = computed(() => filterIcons(icons.value, category.value, query.value ?? ''))

  async function load () {
    loading.value = true
    error.value = false
    try {
      const response = await fetch(base + 'manifest.json', { cache: 'no-cache', signal: AbortSignal.timeout(12_000) })
      if (!response.ok) {
        throw new Error('图标清单请求失败')
      }
      icons.value = parseIcons(await response.json())
      if (!categories.value.includes(category.value)) {
        category.value = ''
      }
    } catch {
      error.value = true
    } finally {
      loading.value = false
    }
  }

  watch(open, value => {
    if (value && !loading.value) {
      load()
    }
  })

  function pick (event: MouseEvent) {
    const img = (event.currentTarget as HTMLElement).querySelector('img')!
    if (!img.complete || !img.naturalWidth) {
      img.src = img.src
      return
    }
    const canvas = document.createElement('canvas')
    canvas.width = img.naturalWidth
    canvas.height = img.naturalHeight
    canvas.getContext('2d')!.drawImage(img, 0, 0)
    emit('pick', canvas.toDataURL(), canvas.width, canvas.height)
    open.value = false
  }
</script>

<style scoped>
.icons {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(96px, 1fr));
  gap: 14px 10px;
}
.icons img {
  display: block;
  width: 100%;
  height: 76px;
  padding: 12px;
  background: #45505e;
  object-fit: contain;
  border-radius: 8px;
  margin-bottom: 4px;
}
.icons button:is(:hover, :focus-visible) img {
  outline: 2px solid rgb(var(--v-theme-primary));
}
</style>
