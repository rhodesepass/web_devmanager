<template>
  <ul class="tree">
    <li v-for="node in nodes" :key="node.kind === 'dir' ? node.path : node.doc.id">
      <button
        v-if="node.kind === 'dir'"
        :aria-expanded="!collapsed.includes(node.path)"
        class="folder"
        type="button"
        @click="emit('toggle', node.path)"
      >
        <v-icon size="16">{{ collapsed.includes(node.path) ? 'mdi-chevron-right' : 'mdi-chevron-down' }}</v-icon>
        <span>{{ node.name }}</span>
      </button>

      <button
        v-else
        :aria-current="node.doc.id === current ? 'page' : undefined"
        class="topic"
        :class="{ chosen: node.doc.id === current }"
        type="button"
        @click="emit('pick', node.doc.id)"
      >{{ node.doc.name }}</button>

      <ManualTree
        v-if="node.kind === 'dir' && !collapsed.includes(node.path)"
        :collapsed="collapsed"
        :current="current"
        :nodes="node.children"
        @pick="emit('pick', $event)"
        @toggle="emit('toggle', $event)"
      />
    </li>
  </ul>
</template>

<script setup lang="ts">
  import type { ManualNode } from '@/config/manual'
  import ManualTree from './ManualTree.vue'

  defineProps<{
    nodes: ManualNode[]
    current: string
    collapsed: string[]
  }>()

  const emit = defineEmits<{ pick: [id: string], toggle: [path: string] }>()
</script>

<style scoped>
.tree {list-style:none;margin:0;padding:0}
.tree .tree {padding-left:14px}
.folder,.topic {width:100%;display:flex;align-items:flex-start;gap:4px;text-align:left;background:none;border:none;color:inherit;font:inherit;line-height:1.45;padding:7px 8px;font-size:14px}
.folder {color:var(--muted);font-weight:650}
.topic.chosen {background:var(--wash);color:var(--data);font-weight:650;box-shadow:inset 3px 0 var(--signal)}
.topic:hover,.folder:hover {background:var(--wash)}
</style>
