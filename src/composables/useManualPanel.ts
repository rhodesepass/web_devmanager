import { computed } from 'vue'
import { useRoute, useRouter } from 'vue-router'

const LAST = 'epass.manual'

export function manualTarget (value: unknown) {
  const raw = Array.isArray(value) ? value[0] : value
  if (typeof raw !== 'string' || !raw) {
    return null
  }
  const cut = raw.indexOf('#')
  if (cut === -1) {
    return { id: raw, hash: '' }
  }
  return { id: raw.slice(0, cut), hash: raw.slice(cut) }
}

function join (id: string, hash = '') {
  if (!hash) {
    return id
  }
  return id + (hash.startsWith('#') ? hash : '#' + hash)
}

export function useManualPanel () {
  const route = useRoute()
  const router = useRouter()
  const open = computed(() => route.query.manual != null)
  const target = computed(() => manualTarget(route.query.manual))

  function remember (manual: string) {
    sessionStorage.setItem(LAST, manual)
  }

  function show (id?: string, hash = '') {
    const manual = id ? join(id, hash) : (sessionStorage.getItem(LAST) || 'start')
    if (route.query.manual === manual) {
      remember(manual)
      return
    }
    remember(manual)
    return router.replace({ query: { ...route.query, manual } })
  }

  function close () {
    if (route.query.manual == null) {
      return
    }
    const query = { ...route.query }
    delete query.manual
    return router.replace({ query })
  }

  function toggle () {
    return open.value ? close() : show()
  }

  return { open, target, show, close, toggle }
}
