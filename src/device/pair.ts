export function pairLink (fragment: string) {
  if (!fragment || fragment.length > 1400 || !/^#[\w%&=.-]+$/.test(fragment)) {
    return
  }
  const fields = new URLSearchParams(fragment.slice(1))
  const mode = fields.get('mode') || ''
  const names = new Set(['v', 'mode', 'id', 'ticket', 'url', 'ssid', 'psk'])
  for (const name of fields.keys()) {
    if (!names.has(name) || fields.getAll(name).length !== 1) {
      return
    }
  }
  if (fields.get('v') !== '1' || !['ble', 'ap', 'sta'].includes(mode) || !/^[\w-]{21}[AQgw]$/.test(fields.get('ticket') || '')) {
    return
  }
  if (mode === 'ble') {
    if (!/^[a-f\d]{12}$/i.test(fields.get('id') || '') || ['url', 'psk', 'ssid'].some(k => fields.has(k))) {
      return
    }
  } else {
    const match = fields.get('url')?.match(/^https?:\/\/((?:\d{1,3}\.){3}\d{1,3})(?::(\d{1,5}))?\/?$/)
    if (!match || match[2] && (!Number(match[2]) || Number(match[2]) > 65_535)) {
      return
    }
    const parts = match[1]!.split('.')
    if (parts.some(s => String(Number(s)) !== s || +s > 255)) {
      return
    }
    const [a, b] = parts.map(Number)
    if (!(a === 10 || a === 192 && b === 168 || a === 172 && b! >= 16 && b! <= 31)) {
      return
    }
    if (!/^[\w-]{1,64}$/.test(fields.get('id') || '')) {
      return
    }
    const bytes = new TextEncoder().encode(fields.get('ssid') || '').length
    if (bytes > 32 || (mode === 'ap' && (!bytes || !/^[ -~]{8,63}$/.test(fields.get('psk') || ''))) || mode === 'sta' && fields.has('psk')) {
      return
    }
  }
  return { mode, href: 'intent://epnext.iccmc.cc/pair' + fragment + '#Intent;scheme=https;package=cc.iccmc.epassnext.manager;end' }
}

let pending: ReturnType<typeof pairLink>
export function takePair () {
  const pair = pending
  pending = undefined
  return pair
}
export function capturePair () {
  if (location.pathname.replace(/\/$/, '') === '/pair' && location.hash) {
    pending = pairLink(location.hash)
    history.replaceState(history.state, '', '/pair')
  }
}
