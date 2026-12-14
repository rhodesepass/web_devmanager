const themes: Record<string, string> = {
  arknights: '明日方舟', bluearchive: '蔚蓝档案', endfield: '终末地',
  bangdream: 'BanG Dream!', starrail: '星穹铁道', manosaba: '魔女审判',
  genshin: '原神', zzz: '绝区零', wuwa: '鸣潮', danganronpa_v3: '弹丸论破 V3',
  image: '图片叠加', custom: '自定义', none: '无叠加',
}

function record (value: unknown): Record<string, unknown> {
  return value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : {}
}

export function parseOpinfo (overlay: unknown, fallback: string) {
  const root = record(overlay)
  const nested = record(root.opinfo)
  const type = String(nested.type ?? root.type ?? 'none')
  const options = record(nested.options ?? root.options ?? nested)
  const text = (key: string) => typeof options[key] === 'string' ? options[key].trim() : ''
  const title = type === 'bluearchive'
    ? [text('family_name'), text('given_name')].filter(Boolean).join(' ') || text('english_name')
    : text('operator_name') || text('name')
  const fields = ['operator_code', 'staff_text', 'aux_text', 'english_name', 'school', 'club', 'birthday',
    'cv', 'alias', 'group', 'role', 'code', 'tag', 'detail', 'quote'].map(key => text(key)).filter(Boolean)
  const rating = Number(options.rating)
  if (Number.isInteger(rating) && rating > 0 && rating <= 5) {
    fields.push('★'.repeat(rating))
  }
  const images = ['image', 'logo', 'operator_class_icon', 'school_logo', 'club_logo', 'icon'].map(key => text(key)).filter(Boolean)
  const label = Object.hasOwn(themes, type) ? themes[type]! : type
  const appearUs = typeof options.appear_time === 'number' && options.appear_time > 0 ? options.appear_time : 0
  const color = /^#[\da-f]{6}$/i.test(text('color')) ? text('color') : undefined
  const search = [type, label, ...fields, ...Object.values(options).filter(v => typeof v === 'string')].join(' ').toLowerCase()
  return { type, label, title: title || fallback, fields, images, appearUs, color, options, search }
}

export type Opinfo = ReturnType<typeof parseOpinfo>
