<template>
  <PageHeader subtitle="ePass Next · Android" :title="pairing?'连接通行证':'手机 App'" />

  <div class="split">
    <section class="panel stack">
      <h2 class="panel-title"><v-icon>mdi-cellphone-link</v-icon>{{ title }}</h2>

      <template v-if="pair">
        <p>已读取{{ title }}二维码。请在安装了 ePass Next 的 Android 手机上打开管理器，按手机提示继续。</p>
        <p class="sub">配对信息仅在此页临时使用。刷新、离开页面或凭据过期后，请重新扫码。</p>
      </template>

      <v-alert v-else-if="pairing" type="warning" variant="tonal">配对信息缺失或已失效。请在设备上重新显示二维码，再用手机管理器扫码。</v-alert>

      <template v-else>
        <p>手机管理器可配对通行证、管理素材和应用，也可以使用无线投屏。</p>
        <p>首次使用，在通行证上打开「设置 → 连接与设备 → 蓝牙与设备 → 配对新设备」，在 Android 管理器中选择「扫码配对新设备」。</p>
      </template>

      <v-btn v-if="android && (!pairing || pair)" color="primary" :href="pair?.href || appLink" prepend-icon="mdi-android">打开已安装的 Android 管理器</v-btn>
      <p v-else-if="!android" class="sub">请在 Android 手机上使用配对功能。电脑可以通过 USB 直接管理通行证。</p>
      <p class="sub">本站暂未提供 Next 正式安装包。</p>
    </section>

    <section class="panel stack">
      <h2 class="panel-title"><v-icon>mdi-usb</v-icon>使用电脑管理</h2>
      <p>用数据线连接电脑，在设备的 USB 菜单选择「管理 APP」，然后在本网站连接设备。无需安装手机 App。</p>

      <div class="actions">
        <v-btn color="primary" to="/">前往设备管理</v-btn>
        <v-btn to="/docs/pairing" variant="outlined">查看配对说明</v-btn>
      </div>
    </section>
  </div>
</template>
<script setup lang="ts">
  import { computed } from 'vue'
  import { useRoute } from 'vue-router'
  import PageHeader from '@/components/PageHeader.vue'
  import { takePair } from '@/device/pair'
  import { isAndroid } from '@/utils/browser'
  const route = useRoute()
  const pairing = computed(() => route.path.startsWith('/pair'))
  const pending = takePair()
  const pair = computed(() => pairing.value ? pending : undefined)
  const android = isAndroid()
  const title = computed(() => ({ ap: '热点投屏', sta: '局域网投屏', ble: '蓝牙配对' }[pair.value?.mode || ''] || '手机管理器'))
  const appLink = 'intent://epnext.iccmc.cc/app#Intent;scheme=https;package=cc.iccmc.epassnext.manager;end'
</script>
