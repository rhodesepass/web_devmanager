<template>
  <div class="stack home">
    <header class="heading"><h1>设备概览</h1><span class="eyebrow">01 &nbsp; / &nbsp; DEVICE</span></header>

    <section class="hero">
      <div class="hero-content">
        <span class="status" :class="{ live: connected }"><i />{{ connected ? 'USB 已连接' : '等待连接' }}</span>
        <h2>{{ info?.name || 'ePass Next' }}</h2>
        <p v-if="connected">{{ devInfo?.model || '设备型号未知' }}<br>{{ info?.default_name }} {{ devInfo?.kernel }}</p>
        <p v-else-if="isSupported">用数据线连接通行证，在设备的 USB 菜单中<br class="wide">选择「管理 APP」，然后授权浏览器访问。</p>
        <p v-else>当前环境无法使用 WebUSB。请在支持 WebUSB 的浏览器中用 HTTPS 或 localhost 打开。</p>

        <div class="actions">
          <v-btn
            v-if="!connected"
            color="primary"
            :disabled="!isSupported"
            :loading="connecting"
            prepend-icon="mdi-usb"
            size="large"
            @click="connect().catch(() => {})"
          >连接设备</v-btn>

          <v-btn
            v-else
            color="primary"
            :loading="loading"
            prepend-icon="mdi-refresh"
            size="large"
            @click="refresh()"
          >刷新状态</v-btn>

          <v-btn v-if="connected" variant="text" @click="disconnect">断开连接</v-btn>
          <router-link v-else class="help" to="/docs">使用文档 <v-icon size="17">mdi-arrow-top-right</v-icon></router-link>
        </div>
      </div>

      <PassIllustration class="product" />
      <div class="corner" />
    </section>

    <section v-if="connected" class="metrics">
      <div v-if="next"><small>电池 · {{ charge }}</small><strong class="numeric">{{ info ? info.battery + '%' : '—' }}</strong></div>

      <div v-for="disk in disks" :key="disk.name">
        <small>{{ disk.name }}</small>
        <strong class="numeric">{{ disk.total ? formatBytes(disk.free) + ' / ' + formatBytes(disk.total) : '未挂载' }}</strong>
        <v-progress-linear v-if="disk.total" color="secondary" :model-value="(1-disk.free/disk.total)*100" />
      </div>

      <div><small>系统版本</small><strong class="numeric">{{ version }}</strong></div>
    </section>

    <div class="heading"><h3>常用功能</h3><span class="eyebrow">QUICK ACCESS</span></div>

    <nav class="shortcuts">
      <router-link v-for="[path,icon,title,desc] in shortcuts" :key="path" class="shortcut" :to="path">
        <v-icon class="glyph" size="26">mdi-{{ icon }}</v-icon>
        <div><b>{{ title }}</b><p class="sub">{{ desc }}</p></div>
        <v-icon class="arrow" size="18">mdi-arrow-top-right</v-icon>
      </router-link>
    </nav>

    <div class="foot"><span>WebUSB · 直连通行证</span><a :href="siteLinks.github" rel="noopener" target="_blank">项目主页 ↗</a></div>
  </div>
</template>

<script setup lang="ts">
  import { computed, ref, watch } from 'vue'
  import PassIllustration from '@/components/PassIllustration.vue'
  import { supportsDeviceRoute, useDevice } from '@/composables/useDevice'
  import { getDevicePlatform } from '@/config/devicePlatforms'
  import { siteLinks } from '@/config/site'
  import { summary } from '@/device/next'
  import { formatBytes } from '@/utils/format'

  const { connected, isSupported, connecting, connect, disconnect, client, devInfo, refreshDevInfo } = useDevice()
  const info = ref<Awaited<ReturnType<typeof summary>>>()
  const next = computed(() => getDevicePlatform(devInfo.value) === 'next')
  const loading = ref(false)
  const version = computed(() => devInfo.value?.rootfs?.match(/PRETTY_NAME="?([^"\n]+)/)?.[1] ?? devInfo.value?.kernel ?? '—')
  const charge = computed(() => ({ Full: '已充满', Charging: '充电中', Discharging: '放电中' }[info.value?.charge ?? ''] || info.value?.charge || '未知'))
  const disks = computed(() => ['nand', 'sd'].map(key => ({
    name: key === 'sd' ? 'SD 卡可用空间' : '系统盘可用空间',
    free: Number(devInfo.value?.[key + '_free_bytes']), total: Number(devInfo.value?.[key + '_total_bytes']),
  })))
  const shortcuts = computed(() => [
    ['/files', 'folder-outline', '文件管理', '浏览目录，上传与下载'],
    ['/packages', 'apps', '应用管理', '查看版本与安装应用'],
    ['/operators', 'account-box-multiple-outline', '干员素材', '导入、导出与管理素材'],
    ['/dispimg', 'image-multiple-outline', '扩列图', '制作与管理个人名片'],
    ['/streetpass', 'contactless-payment-circle-outline', '擦身通信', '绘制徽章，查看名册'],
    ['/settings', 'tune-variant', '通行证设置', '显示、播放与时间'],
  ].filter(([path]) => supportsDeviceRoute(path!)))
  async function refresh (full = true) {
    const current = client.value
    if (!current) return
    loading.value = true
    try {
      if (full) await refreshDevInfo()
      const value = next.value ? await summary(current) : undefined
      if (client.value === current) info.value = value
    } catch {
      info.value = undefined
    } finally {
      loading.value = false
    }
  }
  watch(client, () => {
    info.value = undefined; void refresh(false)
  }, { immediate: true })
</script>

<style scoped>
.home {gap:20px}
.heading,.foot {display:flex;justify-content:space-between;align-items:center;gap:16px}
.heading span {color:var(--muted);font-size:11px}
.heading h1 {font-size:29px;line-height:1.3}
.heading h3 {font-size:20px}
.heading:before {content:'';height:19px;width:4px;background:var(--signal)}
.heading:after {content:'';border-top:1px solid var(--line);flex:1}
.heading span {order:1}
.hero {border:1px solid var(--line);min-height:310px;background-color:var(--sheet);position:relative;overflow:hidden;display:flex;align-items:center;margin-bottom:10px}
.hero:before {content:'';position:absolute;inset:0; background:linear-gradient(var(--line) 1px,transparent 1px), linear-gradient(90deg,var(--line) 1px,transparent 1px);background-size:24px 24px;mask-image:linear-gradient(90deg,transparent 25%,#000 90%);opacity:.38}
.hero-content {z-index:1;padding:32px 4.5%;width:55%}
.hero-content h2 {font-size:clamp(40px,4.5vw,68px);line-height:1.15;overflow-wrap:anywhere;margin:12px 0 10px!important;letter-spacing:-.055em!important}
.hero-content p {color:var(--muted);line-height:1.8;font-size:15px;margin-bottom:24px}
.status {display:flex;gap:10px;align-items:center;font-size:13px;font-weight:600}
.status i {background:var(--muted);width:8px;height:8px;border-radius:50%;box-shadow:0 0 0 4px var(--wash);margin-left:4px}
.live i {background:rgb(var(--v-theme-success))}
.help {text-decoration:none;color:var(--ink);margin-left:14px;font-size:14px}
.help:hover,.foot a:hover {text-decoration:underline}
.product {position:absolute;right:2%;width:49%;height:99%;bottom:0;color:var(--data)}
.corner {position:absolute;top:0;right:0;background:repeating-linear-gradient(-45deg,var(--signal) 0 3px,transparent 3px 7px);width:56px;height:10px}
.shortcuts {display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:14px}
.shortcut {display:flex;align-items:center;gap:16px;border:1px solid var(--line);background:var(--sheet);color:var(--ink);padding:23px 20px;text-decoration:none;position:relative;transition:border-color .18s, transform .18s}
.shortcut:hover {border-color:var(--signal);transform:translateY(-2px)}
.shortcut b {font-size:17px}
.shortcut p {font-size:13px;margin-top:4px}
.shortcut .glyph {width:46px!important;height:46px!important;flex-shrink:0;color:var(--data);background:rgba(var(--v-theme-secondary),.09)}
.arrow {position:absolute;right:14px;top:14px;color:var(--muted)}
.foot {font-size:13px;color:var(--muted)}
.foot a {color:inherit;text-decoration:none}
.metrics {display:grid;grid-template-columns:repeat(4,1fr);gap:16px;margin:0 0 12px}
.metrics>div {display:grid;align-content:start;gap:7px;font-size:15px}
.metrics small {color:var(--muted)}
@media(max-width:1120px){.shortcuts,.metrics{grid-template-columns:repeat(2,minmax(0,1fr))}.wide{display:none}}
@media(max-width:700px){
  .hero {min-height:0}.hero-content {width:100%;padding:20px}
  .product {width:130px;right:0;height:89px;top:12px}
  .hero-content h2 {font-size:34px;max-width:70%}
  .hero-content p {margin-top:24px;font-size:14px}
  .shortcuts {grid-template-columns:1fr;gap:10px}
  .shortcut {padding:13px 17px}
  .heading h1 {font-size:24px}
}
</style>
