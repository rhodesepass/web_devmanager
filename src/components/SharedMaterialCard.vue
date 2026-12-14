<template>
  <v-card
    class="shared-material-card h-100 d-flex flex-column"
    :class="{ 'shared-material-card--selected': selectable && selected }"
    :ripple="selectable"
    variant="outlined"
    @click="selectable && $emit('toggle', asset)"
  >
    <button
      :aria-label="(selectable ? '选择 ' : '预览 ') + asset.name"
      class="card-preview"
      type="button"
      @click.stop="selectable ? $emit('toggle', asset) : open = true"
    >
      <img v-if="asset.poster" alt="" loading="lazy" :src="asset.poster">
      <v-icon class="preview-action">{{ selectable ? selected ? 'mdi-checkbox-marked' : 'mdi-checkbox-blank-outline' : 'mdi-play' }}</v-icon>
      <span class="preview-label">{{ asset.badges[0] }}</span>
    </button>

    <v-card-text class="pa-3 pb-1">
      <strong class="d-block text-truncate" :title="asset.name">{{ asset.name }}</strong>

      <div class="card-spec">
        <span class="text-truncate">{{ asset.opinfo.label }}</span>
        <span class="numeric">{{ formatBytes(asset.bytes) }}</span>
      </div>
    </v-card-text>

    <v-dialog v-model="open" max-width="660" scrollable>
      <v-card v-if="open" :title="asset.name">
        <template #append>
          <v-btn aria-label="关闭" icon="mdi-close" variant="text" @click="open = false" />
        </template>

        <v-card-text class="pass-view">
          <video
            v-if="asset.preview && playing"
            autoplay
            controls
            loop
            muted
            playsinline
            :poster="asset.poster ?? undefined"
            :src="asset.preview"
          />

          <img v-else-if="asset.poster" :alt="asset.name" :src="asset.poster">

          <div>
            <v-btn
              v-if="asset.preview"
              class="mb-4"
              :prepend-icon="playing ? 'mdi-card-account-details' : 'mdi-play'"
              variant="tonal"
              @click="playing = !playing"
            >
              {{ playing ? '查看封面' : '播放循环预览' }}
            </v-btn>

            <p class="text-caption">{{ asset.badges.join(' · ') }}</p>
            <h3 class="my-2 pass-title" :style="{ borderColor: asset.opinfo.color }">{{ asset.opinfo.title }}</h3>
            <p v-for="(line, i) in asset.opinfo.fields" :key="i" class="text-body-2 mb-1">{{ line }}</p>
            <p v-if="asset.opinfo.appearUs" class="text-caption mt-3">循环开始 {{ asset.opinfo.appearUs / 1e6 }} 秒后入场</p>
            <p class="text-caption text-medium-emphasis mt-2">epconfig v{{ asset.version }} · {{ formatBytes(asset.bytes) }}</p>
            <p class="text-caption mt-2">{{ asset.desc }}</p>
          </div>
        </v-card-text>

        <v-card-actions>
          <v-btn
            block
            color="primary"
            :disabled="disabled"
            variant="flat"
            @click="open = false; $emit('download', asset)"
          >下载</v-btn>
        </v-card-actions>
      </v-card>
    </v-dialog>

    <v-card-actions v-if="!selectable" class="pt-0">
      <v-btn
        block
        :disabled="!asset.download_url || disabled"
        :loading="downloading"
        prepend-icon="mdi-download"
        size="small"
        variant="outlined"
        @click="$emit('download', asset)"
      >
        下载
      </v-btn>
    </v-card-actions>
  </v-card>
</template>

<script lang="ts" setup>
  import type { SharedMaterialAsset } from '@/types/material'
  import { ref, watch } from 'vue'
  import { formatBytes } from '@/utils/format'

  defineProps<{
    asset: SharedMaterialAsset
    disabled?: boolean
    downloading?: boolean
    selectable?: boolean
    selected?: boolean
  }>()

  defineEmits<{
    download: [asset: SharedMaterialAsset]
    toggle: [asset: SharedMaterialAsset]
  }>()

  const open = ref(false)
  const playing = ref(false)
  watch(open, () => {
    playing.value = false
  })
</script>

<style scoped>
.shared-material-card {
  overflow: hidden;
  min-width: 0;
  background: var(--sheet);
  border: 1px solid var(--line);
}
.shared-material-card:hover { border-color: var(--data); }
.card-spec { display: flex; gap: 4px; justify-content: space-between; font-size: 13px; color: var(--muted); }
.card-spec .numeric { white-space: nowrap; color: var(--data); font-size: 12px; }
.card-preview .preview-label, .card-preview .preview-action { color: white; }

.shared-material-card--selected {
  outline: 2px solid rgb(var(--v-theme-primary));
  outline-offset: -2px;
}

.card-preview {
  display: block;
  position: relative;
  width: 100%;
  aspect-ratio: 9 / 16;
  background: #141924;
  color: white;
}

.card-preview img, .pass-view img, .pass-view video {
  display: block;
  width: 100%;
  aspect-ratio: 9 / 16;
  object-fit: contain;
}

.preview-label, .preview-action {
  position: absolute;
  background: #10141dcc;
  border-radius: 4px;
}

.preview-label {
  left: 8px;
  bottom: 8px;
  padding: 3px 7px;
  font-size: 12px;
}

.preview-action {
  right: 8px;
  bottom: 8px;
  width: 32px;
  height: 32px;
}

.pass-view {
  display: grid;
  grid-template-columns: minmax(0, 48%) minmax(0, 1fr);
  gap: 20px;
  overflow-wrap: anywhere;
  white-space: pre-line;
}

.pass-title {
  border-left: 4px solid;
  padding-left: 10px;
}

@media (max-width: 540px) {
  .pass-view { display: block; }
  .pass-view img, .pass-view video { max-height: 46vh; margin-bottom: 12px; }
}
</style>
