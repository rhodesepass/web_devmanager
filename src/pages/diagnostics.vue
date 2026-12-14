<template>
  <PageHeader subtitle="通过 USB 读取 Linux 日志与当前显示画面。" title="调试工具" />
  <v-alert v-if="!device" variant="tonal">请先连接通行证。<v-btn to="/" variant="text">连接设备</v-btn></v-alert>

  <div v-else class="stack">
    <div class="panel actions">
      <v-btn :disabled="busy" prepend-icon="mdi-monitor-screenshot" variant="outlined" @click="capture">抓取画面</v-btn>
      <v-btn prepend-icon="mdi-console" to="/terminal" variant="outlined">USB 终端</v-btn>
      <v-btn :disabled="busy" variant="text" @click="control('重启主界面','epassctl app exit restart')">重启主界面</v-btn>
      <v-btn :disabled="busy" variant="text" @click="control('重启系统','reboot')">重启系统</v-btn>
      <v-btn color="error" :disabled="busy" variant="text" @click="control('关机','epassctl app exit shutdown')">关机</v-btn>
    </div>

    <div v-if="image" class="panel">
      <img alt="设备画面" :src="image" style="max-width:100%;max-height:60vh;display:block;margin:auto">
      <a download="epass.jpg" :href="image">保存 JPEG</a>
    </div>

    <section class="panel">
      <div class="row">
        <h2 class="panel-title">诊断采集</h2>

        <div class="actions">
          <v-btn :loading="busy" @click="refresh">刷新</v-btn>
          <v-btn variant="outlined" @click="live=!live">{{ live ? '暂停日志' : '实时日志' }}</v-btn>
          <v-btn :disabled="!log" variant="outlined" @click="download">导出 TXT</v-btn>
        </div>
      </div>

      <p class="sub mb-3">系统日志可能含设备标识与文件名。分享前请检查内容。</p>
      <pre class="log">{{ log || '正在读取…' }}</pre>
    </section>
  </div>
</template>
<script setup lang="ts">
  import { onUnmounted, ref, watch } from 'vue'
  import PageHeader from '@/components/PageHeader.vue'
  import { useNext } from '@/composables/useNext'
  import { newId, run } from '@/device/next'
  import { triggerBlobDownload } from '@/utils/zipMaterial'

  const { busy, device, task } = useNext()
  const log = ref('')
  const image = ref('')
  const live = ref(false)
  function refresh () {
    void task(async c => {
      const value = await run(c, 'uname -a; uptime; free; df -h / /root; epassctl json ui get_screen; epassctl json prts status; echo \'[Linux]\'; dmesg | tail -100; echo \'[服务]\'; logread 2>/dev/null | tail -120')
      if (device.value === c) log.value = value
    })
  }
  function download () {
    triggerBlobDownload(new Blob([log.value], { type: 'text/plain' }), 'epass-diagnostics.txt')
  }
  function clear () {
    URL.revokeObjectURL(image.value)
    image.value = ''
  }
  function capture () {
    void task(async c => {
      const path = 'tmp/epass-web-' + newId() + '.jpg'
      try {
        await run(c, 'epass-screenshot /' + path)
        const data = await c.fileGet(path)
        if (device.value !== c) return
        clear()
        image.value = URL.createObjectURL(new Blob([new Uint8Array(data)], { type: 'image/jpeg' }))
      } finally {
        await c.fileDelete(path).catch(() => {})
      }
    }, '抓取画面')
  }
  function control (title: string, command: string) {
    if (!confirm('确认' + title + '？正在运行的任务可能中断。')) return
    live.value = false
    void task(async c => {
      await run(c, command)
    }, '请求' + title)
  }
  const timer = setInterval(() => {
    if (live.value && !document.hidden) refresh()
  }, 2500)
  watch(device, () => {
    live.value = false; clear(); log.value = ''; refresh()
  }, { immediate: true })
  onUnmounted(() => {
    clearInterval(timer); clear()
  })
</script>
