<template>
  <v-dialog max-width="520" :model-value="modelValue" @update:model-value="$emit('update:modelValue', $event)">
    <v-card class="pa-4">
      <div class="text-h6">{{ profile.label }} · H.265 Main</div>
      <p class="mt-2">720×1280 · {{ project.fps }} fps · 8 位 4:2:0 · 无音轨</p>
      <p class="my-2">循环和入场视频各自从关键帧开始。使用闭合 GOP，最长 2 秒，码率上限 14 Mbit/s。</p>
      <code class="text-caption">x265 {{ profile.preset }} · zerolatency · CRF {{ profile.crf }} · AQ {{ profile.aq }}</code>
      <v-btn class="align-self-end mt-3" variant="text" @click="$emit('update:modelValue', false)">关闭</v-btn>
    </v-card>
  </v-dialog>
</template>

<script setup lang="ts">
  import { computed } from 'vue'
  import { useEditorProject } from '@/composables/useEditorProject'
  import { encodeProfiles } from '@/config/encode-params'

  defineProps<{ modelValue: boolean }>()
  defineEmits<{ 'update:modelValue': [boolean] }>()
  const { project } = useEditorProject()
  const profile = computed(() => encodeProfiles[project.value.encodePreset])
</script>
