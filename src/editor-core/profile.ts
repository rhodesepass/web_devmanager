export const profiles = {
  bluearchive: { title: '蔚蓝档案', color: '#72B3FC', labels: [] },
  endfield: { title: '终末地', color: '#FFDF16', labels: [] },
  bangdream: { title: 'BanG Dream!', color: '#FF478C', labels: ['乐队', '乐器或分工', '演出编号', '舞台'] },
  starrail: { title: '崩坏：星穹铁道', color: '#83DBEA', labels: ['航线或阵营', '命途', '票号', '属性'] },
  manosaba: { title: '魔法少女的魔女审判', color: '#B32649', labels: ['审判庭', '魔法', '档案编号', '印章短文'] },
  genshin: { title: '原神', color: '#93E5DB', labels: ['地区', '身份', '图鉴编号', '元素'] },
  zzz: { title: '绝区零', color: '#C4FF3D', labels: ['阵营', '定位', '录像带编号', '属性'] },
  wuwa: { title: '鸣潮', color: '#7BF4F1', labels: ['组织', '职能', '频段编号', '属性'] },
  danganronpa_v3: { title: '弹丸论破 V3', color: '#FF2084', labels: ['班级', '才能', '学号', '状态'] },
} as const

export type ProfileType = keyof typeof profiles

// 与 drm_app_neo 的 theme_image 和 fit_image 绘制框一致，避免设备再用最近邻缩小。
const markSizes: Record<ProfileType, Record<string, [number, number]>> = {
  bluearchive: { club_logo: [224, 116], school_logo: [160, 132], logo: [264, 120] },
  endfield: { operator_class_icon: [98, 98], logo: [160, 68] },
  bangdream: { icon: [64, 52], logo: [172, 88] },
  starrail: { icon: [64, 64], logo: [112, 52] },
  manosaba: { icon: [40, 38], logo: [64, 84] },
  genshin: { icon: [52, 52], logo: [184, 68] },
  zzz: { icon: [70, 70], logo: [218, 76] },
  wuwa: { icon: [64, 64], logo: [168, 86] },
  danganronpa_v3: { icon: [76, 76], logo: [164, 96] },
}

export interface MarkSize { width: number, height: number }

export function fitRect (source: MarkSize, box: MarkSize, pad = true) {
  const scale = Math.min(box.width / source.width, box.height / source.height, pad ? Infinity : 1)
  const width = Math.max(1, Math.round(source.width * scale))
  const height = Math.max(1, Math.round(source.height * scale))
  return {
    width,
    height,
    x: pad ? Math.floor((box.width - width) / 2) : 0,
    y: pad ? Math.floor((box.height - height) / 2) : 0,
  }
}

export function markSize (type: ProfileType, key: string) {
  const [width, height] = markSizes[type][key]!
  return { width, height }
}

export interface ProfileOverlay {
  type: ProfileType
  appearTimeUs: number
  color: string
  text: Record<string, string>
  images: Record<string, string>
  rating: number
  opaquePanel: boolean
}

export function createProfile (type: ProfileType, previous?: ProfileOverlay | null): ProfileOverlay {
  const color = profiles[type].color
  if (previous && profiles[type].labels.length > 0 && profiles[previous.type].labels.length > 0) {
    return { ...previous, type, color: previous.color === profiles[previous.type].color ? color : previous.color }
  }
  return { type, color, appearTimeUs: 500_000, text: {}, images: {}, rating: 0, opaquePanel: false }
}

export function profileFields (type: ProfileType): Record<string, string> {
  if (type === 'bluearchive') {
    return {
      family_reading: '姓氏读音', family_name: '姓', given_name: '名', english_name: '英文名',
      short_name: '简称', school: '学校', club: '社团', birthday: '生日', cv: '声优',
    }
  }
  if (type === 'endfield') {
    return { operator_name: '干员名', operator_code: '副标题', barcode_text: '档案编号', staff_text: '台词', aux_text: '辅助说明' }
  }
  const [group, role, code, tag] = profiles[type].labels
  return { name: '姓名', alias: '别名', group, role, code, tag, quote: '台词', detail: '补充说明' }
}

export function profileImages (overlay: ProfileOverlay): Record<string, string> {
  if (overlay.type === 'bluearchive') {
    const image = '整图（选择后替代资料排版）'
    return overlay.images.image ? { image } : { image, school_logo: '校徽', club_logo: '社团徽标', logo: '作品标志' }
  }
  return overlay.type === 'endfield'
    ? { operator_class_icon: '职业图标', logo: '阵营标志' }
    : { icon: '图标', logo: '标志' }
}

export function profileFiles (overlay: ProfileOverlay) {
  return Object.keys(profileImages(overlay)).filter(key => overlay.images[key]).map(key => ({
    key, name: `overlay_${key}.png`, url: overlay.images[key],
  }))
}

export function profileOptions (overlay: ProfileOverlay) {
  const { type, text, images, color, rating, opaquePanel } = overlay
  const result: Record<string, unknown> = { appear_time: overlay.appearTimeUs }
  for (const { key, name } of profileFiles(overlay)) {
    result[key] = name
  }
  if (type === 'bluearchive' && images.image) {
    return result
  }
  for (const key of Object.keys(profileFields(type))) {
    if (text[key]?.trim()) {
      result[key] = text[key].trim()
    }
  }
  if (!/^#[\da-f]{6}$/i.test(color)) {
    throw new Error('请填写有效的通行证主题色 #RRGGBB')
  }
  result.color = color.toUpperCase()
  if (type === 'endfield') {
    result.opaque_panel = opaquePanel
  } else if (type !== 'bluearchive') {
    result.rating = rating
  }
  return result
}

export function validateProfile (overlay: ProfileOverlay) {
  if (!Object.hasOwn(profiles, overlay.type) || !overlay.text || !overlay.images
    || typeof overlay.opaquePanel !== 'boolean' || typeof overlay.color !== 'string'
    || !Number.isInteger(overlay.rating) || overlay.rating < 0 || overlay.rating > 5
    || Object.values(overlay.text).some(v => typeof v !== 'string')
    || Object.values(overlay.images).some(v => typeof v !== 'string' || !v.startsWith('data:image/png;base64,'))) {
    throw new Error('通行证模板或资料无效')
  }
}
