<template>
  <v-app>
    <v-app-bar v-if="shell" class="topbar" flat height="58">
      <v-app-bar-nav-icon v-if="mobile" aria-label="导航菜单" @click="drawer = !drawer" />

      <div class="crumb">
        <span class="eyebrow">EPASS &nbsp; / &nbsp; MANAGER</span>
        <span class="crumb-label">{{ pageTitle }}</span>
      </div>

      <v-spacer />

      <button
        aria-label="使用文档"
        class="bar-button"
        :class="{ on: manualOpen }"
        title="使用文档"
        @click="toggleManual()"
      >
        <v-icon>mdi-book-open-page-variant-outline</v-icon>
      </button>

      <button aria-label="连接帮助" class="bar-button" title="连接帮助" @click="open()"><v-icon>mdi-help-circle-outline</v-icon></button>

      <button aria-label="切换主题" class="bar-button" title="切换主题" @click="toggleTheme">
        <v-icon>{{ dark ? 'mdi-white-balance-sunny' : 'mdi-weather-night' }}</v-icon>
      </button>

      <button class="link-state" :disabled="locked || connecting || !isSupported" @click="toggle">
        <i :class="{ online: connected }" />{{ connected ? '断开 USB' : connecting ? '连接中' : '连接 USB' }}
      </button>
    </v-app-bar>

    <v-navigation-drawer
      v-if="shell"
      v-model="drawer"
      class="sidebar"
      :order="-1"
      :permanent="!mobile"
      :temporary="mobile"
      width="222"
    >
      <template #prepend>
        <router-link class="brand" to="/"><img alt="ePass Next" :src="silk"><span>设备管理器</span></router-link>
      </template>

      <nav v-for="section in sections" :key="section.title">
        <div class="nav-caption">{{ section.title }}</div>

        <router-link
          v-for="[path, icon, label] in section.items"
          :key="path"
          class="nav-row"
          :to="path"
          @click="mobile && (drawer = false)"
        >
          <v-icon size="21">mdi-{{ icon }}</v-icon>{{ label }}
        </router-link>
      </nav>

      <template #append>
        <div class="rail-end"><span class="eyebrow">WEBUSB</span><span>{{ connected ? '已连接' : '未连接' }}</span></div>
      </template>
    </v-navigation-drawer>

    <v-navigation-drawer
      v-if="shell"
      v-model="manualShown"
      class="manual-drawer"
      disable-resize-watcher
      disable-route-watcher
      location="end"
      :mobile-breakpoint="0"
      :order="1"
      :width="manualWidth"
    >
      <ManualPanel v-if="manualOpen" />
    </v-navigation-drawer>

    <v-main :inert="manualOpen && mobile" scrollable>
      <v-container class="workspace" :class="{ edge: !shell }" fluid>
        <MobileAppNotice v-if="shell && !locked && !connected && !/^\/(?:app|pair)\/?$/.test(route.path)" />
        <router-view />
      </v-container>
    </v-main>

    <TransferLockOverlay />
    <PlatformNoticeDialog v-model="notice" :kind="kind" @dismiss="dismiss" />

    <v-snackbar-queue
      v-model="notifications"
      closable
      location="bottom"
      :timeout="4500"
      :z-index="2500"
    />
  </v-app>
</template>

<script lang="ts" setup>
  import { computed, ref, watchEffect } from 'vue'
  import { useRoute, useRouter } from 'vue-router'
  import { useDisplay, useTheme } from 'vuetify'
  import silk from '@/assets/epass-next.png'
  import ManualPanel from '@/components/ManualPanel.vue'
  import MobileAppNotice from '@/components/MobileAppNotice.vue'
  import PlatformNoticeDialog from '@/components/PlatformNoticeDialog.vue'
  import TransferLockOverlay from '@/components/TransferLockOverlay.vue'
  import { supportsDeviceRoute, useDevice } from '@/composables/useDevice'
  import { useEmbedMode } from '@/composables/useEmbedMode'
  import { useManualPanel } from '@/composables/useManualPanel'
  import { useNotifications } from '@/composables/useNotifications'
  import { usePlatformNotice } from '@/composables/usePlatformNotice'
  import { useTransferLock } from '@/composables/useTransferLock'
  import { groups } from '@/config/navigation'
  import { THEME_STORAGE_KEY } from '@/plugins/vuetify'
  import '@/styles/manager.css'

  const { notifications } = useNotifications()
  const { connected, isSupported, connecting, connect, disconnect } = useDevice()
  const { isEmbed } = useEmbedMode()
  const route = useRoute()
  const router = useRouter()
  const shell = computed(() => !isEmbed.value && !route.meta.fullscreen)
  const { active: locked } = useTransferLock()
  const { show: notice, kind, dismiss, open } = usePlatformNotice(true)
  const { smAndDown: mobile, width: viewport } = useDisplay()
  const { open: manualOpen, toggle: toggleManual, close: closeManual } = useManualPanel()
  const manualShown = computed({
    get: () => manualOpen.value,
    set: (value: boolean) => {
      if (!value) void closeManual()
    },
  })
  const manualWidth = computed(() => mobile.value ? Math.max(280, Math.round(viewport.value)) : 480)
  const drawer = ref(!mobile.value)
  const theme = useTheme()
  const dark = computed(() => theme.global.current.value.dark)
  const sections = computed(() => groups.map(group => ({
    title: group.title,
    items: group.items.filter(([path]) => supportsDeviceRoute(path)),
  })).filter(g => g.items.length))
  const pageTitle = computed(() => groups.flatMap(g => [...g.items]).find(([path]) => path === route.path)?.[2] || '设备配对')

  watchEffect(() => {
    document.documentElement.classList.toggle('sable-dark', dark.value)
    document.documentElement.classList.toggle('lt-light', !dark.value)
    if (!locked.value && !supportsDeviceRoute(route.path)) void router.replace('/')
  })
  function toggleTheme () {
    const next = dark.value ? 'light' : 'dark'
    theme.change(next)
    localStorage.setItem(THEME_STORAGE_KEY, next)
  }
  async function toggle () {
    await (connected.value ? disconnect() : connect().catch(() => {}))
  }
</script>
