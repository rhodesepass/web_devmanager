const appHost = 'epnext.iccmc.cc'
const appId = 'cc.iccmc.epassnext.manager'
export const appPage = `https://${appHost}/app`

function intent (path: '/app' | '/pair', fragment = '') {
  // 回落只指向本页安装区，避免把临时票据带到安装包或第三方应用商店。
  const fallback = encodeURIComponent(`https://${appHost}${path}#install`)
  return `intent://${appHost}${path}${fragment}#Intent;scheme=https;package=${appId};S.browser_fallback_url=${fallback};end`
}

export const appIntent = intent('/app')

export function pairLink (fragment: string) {
  if (!fragment || fragment.length > 1400 || !/^#[\w.~-]+=[\w%.~-]*(?:&[\w.~-]+=[\w%.~-]*)*$/.test(fragment)) {
    return
  }
  try {
    decodeURIComponent(fragment)
  } catch {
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
  } else if (!validCast(fields, mode)) {
    return
  }
  return { mode, href: intent('/pair', fragment) }
}

function validCast (fields: URLSearchParams, mode: string) {
  const match = fields.get('url')?.match(/^https?:\/\/((?:\d{1,3}\.){3}\d{1,3})(?::(\d{1,5}))?\/?$/)
  if (!match || (match[2] && (!Number(match[2]) || Number(match[2]) > 65_535))) {
    return false
  }
  const parts = match[1]!.split('.')
  if (parts.some(s => String(Number(s)) !== s || +s > 255)) {
    return false
  }
  const [a, b] = parts.map(Number)
  if (!(a === 10 || (a === 192 && b === 168) || (a === 172 && b! >= 16 && b! <= 31))) {
    return false
  }
  if (!/^[\w-]{1,64}$/.test(fields.get('id') || '')) {
    return false
  }
  const bytes = new TextEncoder().encode(fields.get('ssid') || '').length
  if ((fields.has('ssid') && !bytes) || bytes > 32) {
    return false
  }
  return mode === 'ap' ? bytes > 0 && /^[ -~]{8,63}$/.test(fields.get('psk') || '') : !fields.has('psk')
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
