<template>
  <aside v-if="visible" aria-label="手机管理建议" class="app-notice panel">
    <div>
      <strong><v-icon size="20">mdi-cellphone-link</v-icon> 推荐使用 Android 管理器</strong>
      <p class="sub">{{ android ? '用 App 扫码配对、无线传素材和投屏。' : 'iPhone 和 iPad 可浏览素材。连接通行证请用 Android 手机或电脑。' }}</p>
    </div>

    <div class="actions">
      <v-btn color="primary" size="small" to="/app">{{ android ? '下载 App' : '查看 Android 版' }}</v-btn>
      <v-btn v-if="android && !inApp" :href="appIntent" size="small" variant="outlined">打开 App</v-btn>
    </div>

    <v-btn
      aria-label="关闭手机提示"
      class="dismiss"
      icon="mdi-close"
      size="small"
      variant="text"
      @click="dismiss"
    />
  </aside>
</template>

<script setup lang="ts">
  import { ref } from 'vue'
  import { appIntent } from '@/device/pair'
  import { isAndroid, isInAppBrowser, isIOS } from '@/utils/browser'

  const android = isAndroid()
  const inApp = isInAppBrowser()
  const key = 'epnext-hide-app-notice'
  const visible = ref(android || isIOS())
  try {
    if (sessionStorage.getItem(key)) visible.value = false
  } catch { /* 隐私模式下仍可手动关闭。 */ }

  function dismiss () {
    visible.value = false
    try {
      sessionStorage.setItem(key, '1')
    } catch { /* 仅在当前页面关闭。 */ }
  }
</script>

<style scoped>
.app-notice {
  display: flex;
  position: relative;
  align-items: center;
  flex-wrap: wrap;
  gap: 10px 20px;
  padding: 14px 42px 14px 16px;
  margin-bottom: 20px;
  border-left: 3px solid var(--signal);
}
.app-notice .dismiss { position: absolute; top: 4px; right: 4px; }
.app-notice .v-icon { color: var(--data); margin-right: 4px; }
</style>
