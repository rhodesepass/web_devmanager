<template>
  <PageHeader
    :subtitle="pairing ? '蓝牙配对和无线投屏需要在 Android 手机上完成。' : '在手机上管理通行证、收发素材和无线投屏。'"
    :title="pairing ? '用手机连接通行证' : 'Next 手机管理器'"
  />

  <div class="split">
    <section class="panel stack">
      <div class="actions">
        <v-icon color="secondary" size="30">{{ pairing ? 'mdi-qrcode-scan' : 'mdi-cellphone-link' }}</v-icon>
        <h2>{{ title }}</h2>
      </div>

      <v-alert v-if="pairing && !pair" type="warning" variant="tonal">
        链接缺少有效配对信息。请在通行证上刷新二维码，再用手机管理器扫码。
      </v-alert>

      <p v-else-if="pair && android">已识别{{ title }}码。{{ pair.mode === 'ble' ? '请靠近通行证，按手机提示完成配对。' : '请在手机上确认网络连接和屏幕共享。' }}</p>

      <p v-else-if="pair">请用 Android 手机扫描通行证屏幕上的{{ title }}码，在 App 里继续。</p>

      <p v-else-if="android">首次使用请先下载安装。已安装管理器，可以直接打开。</p>

      <p v-else>用 Android 手机扫描下方二维码，安装或打开 ePass Next 管理器。</p>

      <v-alert v-if="inApp" type="info" variant="tonal">
        微信或 QQ 可能拦截 App 和下载。请点右上角菜单，选择「在浏览器中打开」{{ pairing ? '，再用管理器重新扫码' : '' }}。
      </v-alert>

      <template v-if="android">
        <v-btn
          v-if="!pairing || pair"
          block
          color="primary"
          :href="pair?.href ?? appIntent"
          prepend-icon="mdi-android"
          size="large"
          @click="attempted = true"
        >
          {{ pair ? '打开 App 继续' + title : '打开 ePass Next' }}
        </v-btn>

        <p v-if="attempted || route.hash === '#install'" class="sub" role="status">
          没有打开 App？请确认已安装，并在系统浏览器中点上方按钮。安装后请回到 App 重新扫码。
        </p>
      </template>

      <template v-else>
        <img alt="Android 管理器下载入口二维码" class="app-qr" :src="qrImage">
        <p class="sub">此码仅用于打开管理器入口，不含配对信息。</p>
      </template>

      <p v-if="pairing" class="sub">请勿转发配对码。离开本页、刷新或票据到期后，请重新扫码。</p>

      <div class="actions">
        <v-btn to="/docs/pairing" variant="outlined">配对说明</v-btn>
        <v-btn to="/" variant="text">继续使用网页版</v-btn>
      </div>
    </section>

    <section id="install" class="panel stack">
      <div class="actions">
        <v-icon color="secondary" size="30">mdi-android</v-icon>
        <h2>下载 Android 版</h2>
      </div>

      <v-progress-linear v-if="loading" indeterminate />

      <template v-else-if="release">
        <div class="numeric">v{{ release.versionName }} · {{ formatBytes(release.bytes) }} · ARM64</div>
        <p>{{ release.changelog }}</p>

        <v-btn
          block
          :color="pairing && pair && android ? undefined : 'primary'"
          download
          :href="release.apkUrl"
          prepend-icon="mdi-download"
          referrerpolicy="no-referrer"
          size="large"
          :variant="pairing && pair && android ? 'outlined' : 'flat'"
        >下载 APK</v-btn>

        <p class="sub">适用于 Android 10 及以上的 64 位 ARM 手机，可与老款 ePass 管理器并存。</p>

        <details>
          <summary>安装包 SHA-256</summary>
          <code class="numeric">{{ release.sha256 }}</code>
        </details>
      </template>

      <template v-else>
        <p role="status">{{ release === null ? 'Next 安装包尚未发布。已安装的管理器可以直接打开。' : '暂时无法获取安装包，请检查网络后重试。' }}</p>
        <v-btn variant="outlined" @click="load">重新获取</v-btn>
      </template>
    </section>
  </div>
</template>

<script setup lang="ts">
  import qrcode from 'qrcode-generator'
  import { computed, onMounted, ref } from 'vue'
  import { useRoute } from 'vue-router'
  import PageHeader from '@/components/PageHeader.vue'
  import { appIntent, appPage, takePair } from '@/device/pair'
  import { type AndroidManagerVersion, fetchAndroidManagerVersion } from '@/utils/androidManager'
  import { isAndroid, isInAppBrowser } from '@/utils/browser'
  import { formatBytes } from '@/utils/format'

  const route = useRoute()
  const pairing = computed(() => route.path.startsWith('/pair'))
  const pending = takePair()
  const pair = computed(() => pairing.value ? pending : undefined)
  const android = isAndroid()
  const inApp = isInAppBrowser()
  const attempted = ref(false)
  const title = computed(() => ({ ap: '热点投屏', sta: '局域网投屏', ble: '蓝牙配对' }[pair.value?.mode || ''] || (pairing.value ? '重新扫码' : '手机管理器')))
  const qrImage = computed(() => {
    const qr = qrcode(0, 'M')
    qr.addData(appPage)
    qr.make()
    return qr.createDataURL(6, 24)
  })
  const release = ref<AndroidManagerVersion | null>()
  const loading = ref(true)

  async function load () {
    loading.value = true
    try {
      release.value = await fetchAndroidManagerVersion()
    } catch {
      release.value = undefined
    } finally {
      loading.value = false
    }
  }

  onMounted(() => {
    void load()
    if (pair.value && android && !inApp && window.top === window.self) {
      attempted.value = true
      try {
        window.location.assign(pair.value.href)
      } catch { /* 浏览器可能只允许用户点击外部链接。 */ }
    }
  })
</script>

<style scoped>
h2 { font-size: 20px; }
.app-qr { width: 198px; max-width: 100%; justify-self: center; }
code { display: block; margin-top: 8px; overflow-wrap: anywhere; }
#install { scroll-margin-top: 16px; }
</style>
