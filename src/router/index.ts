import { createRouter, createWebHistory } from 'vue-router'
import { supportsDeviceRoute } from '@/composables/useDevice'
import { useTransferLock } from '@/composables/useTransferLock'
import { capturePair } from '@/device/pair'

capturePair()
const router = createRouter({
  history: createWebHistory(import.meta.env.BASE_URL),
  routes: [
    { path: '/docs/:topic?', component: () => import('@/pages/connection.vue') },
    { path: '/app', component: () => import('@/pages/mobile.vue') },
    { path: '/pair', component: () => import('@/pages/mobile.vue') },
    { path: '/materials/share', component: () => import('@/pages/materialShare.vue'), meta: { embedCapable: true } },
    { path: '/settings', component: () => import('@/pages/settings.vue') },
    { path: '/diagnostics', component: () => import('@/pages/diagnostics.vue') },
    { path: '/streetpass', component: () => import('@/pages/streetpass.vue') },
    { path: '/studio', component: () => import('@/pages/studio.vue') },
    { path: '/packages', component: () => import('@/pages/packages.vue') },
    { path: '/system', component: () => import('@/pages/packages.vue'), props: { system: true } },
    { path: '/first-flash', component: () => import('@/pages/firstFlash.vue') },
    { path: '/operators', component: () => import('@/pages/operators.vue') },
    {
      path: '/',
      component: () => import('@/pages/connection.vue'),
    },
    {
      path: '/files',
      component: () => import('@/pages/files.vue'),
    },
    { path: '/materials', redirect: '/operators' },
    { path: '/apps', redirect: '/packages' },
    {
      path: '/editor',
      component: () => import('@/pages/editor.vue'),
    },
    {
      path: '/editor/cut/:segment(loop|intro)',
      component: () => import('@/pages/editorCut.vue'),
      meta: { fullscreen: true },
    },
    {
      path: '/dispimg',
      component: () => import('@/pages/dispImg.vue'),
    },
    {
      path: '/terminal',
      component: () => import('@/pages/terminal.vue'),
    },
    { path: '/flash', redirect: '/system' },
    { path: '/bootlogo', redirect: '/studio' },
    { path: '/:pathMatch(.*)*', redirect: '/' },
  ],
})

router.beforeEach((to, from) => {
  // 文档挂在当前页右侧，地址仍接受 /docs/topic，但不换掉正在用的功能页。
  if (to.path === '/docs' || to.path.startsWith('/docs/')) {
    const raw = to.params.topic
    const topic = (Array.isArray(raw) ? raw[0] : raw) || 'start'
    const stay = from.matched.length > 0 && !from.path.startsWith('/docs')
    const query = { ...(stay ? from.query : to.query), manual: topic + to.hash }
    return { path: stay ? from.path : '/', query, hash: stay ? from.hash : '' }
  }
  const manual = from.query.manual
  if (typeof manual === 'string' && manual && to.query.manual == null && to.path !== from.path) {
    return { path: to.path, query: { ...to.query, manual }, hash: to.hash }
  }
  const { active } = useTransferLock()
  if (active.value && to.path !== from.path) {
    return false
  }
  if (!supportsDeviceRoute(to.path)) {
    return '/'
  }
})

export default router
