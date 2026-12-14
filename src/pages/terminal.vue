<template>
  <div class="terminal-page d-flex flex-column">
    <PageHeader
      title="USB 终端"
      subtitle="每条命令在设备的独立 Shell 中执行。"
    />

    <TerminalView :client="client" class="flex-grow-1" />
  </div>
</template>

<script lang="ts" setup>
import { useUsb } from '@/composables/useUsb'
import TerminalView from '@/components/TerminalView.vue'
import PageHeader from '@/components/PageHeader.vue'

const { client } = useUsb()
</script>

<style scoped>
.terminal-page {
  height: calc(100vh - 120px);
  min-height: 360px;
}
</style>
