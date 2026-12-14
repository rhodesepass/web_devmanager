import type { ProfileType } from './profile'
import { describe, expect, it } from 'vitest'
import { buildEpconfig } from './epconfig'
import { CANVAS_360, createProject } from './model'
import { buildMaterialFiles } from './package'
import { createProfile, fitRect, markSize, profileFields, profileImages, profiles } from './profile'
import { deserializeProject, serializeProject } from './serialize'

const png = 'data:image/png;base64,iVBORw0KGgo='

describe('Next 通行证', () => {
  it('完整保留宽图，居中补透明边，切换模板时从原图重新取样', () => {
    const source = { width: 900, height: 300 }
    expect(fitRect(source, { width: 100, height: 100 })).toEqual({ width: 100, height: 33, x: 0, y: 33 })
    expect(fitRect(source, markSize('manosaba', 'logo'))).toEqual({ width: 64, height: 21, x: 0, y: 31 })
    expect(fitRect(source, markSize('zzz', 'logo'))).toEqual({ width: 218, height: 73, x: 0, y: 1 })
    expect(fitRect({ width: 150, height: 70 }, { width: 224, height: 112 }, false))
      .toEqual({ width: 150, height: 70, x: 0, y: 0 })
  })

  it.each(Object.keys(profiles) as ProfileType[])('%s 字段、附件与配置一致', type => {
    const project = createProject()
    const profile = createProfile(type)
    const keys = Object.keys(profileFields(type))
    for (const key of keys) {
      profile.text[key] = '资料'
    }
    for (const key of Object.keys(profileImages(profile))) {
      if (key !== 'image') {
        const { width, height } = markSize(type, key)
        expect(width).toBeGreaterThan(0)
        expect(height).toBeGreaterThan(0)
        profile.images[key] = png
      }
    }
    profile.rating = 4
    profile.opaquePanel = true
    project.overlay = profile
    const files = buildMaterialFiles({
      project: deserializeProject(serializeProject(project)), uuid: 'demo',
      loopMp4: new Uint8Array([1]), introMp4: null, projectJson: null, iconPng: new Uint8Array([2]),
      logoPng: null, classIconPng: null, overlayImagePng: null,
    })
    const config = JSON.parse(new TextDecoder().decode(files[0].data))
    expect(config).toMatchObject({ version: 3, screen: '720x1280', icon: 'icon.png', overlay: { type } })
    const options = config.overlay.options
    expect(options.appear_time).toBe(500_000)
    expect(options.color).toBe(profiles[type].color)
    expect(options.rating).toBe(profiles[type].labels.length > 0 ? 4 : undefined)
    expect(options.opaque_panel).toBe(type === 'endfield' ? true : undefined)
    for (const key of keys) {
      expect(options[key]).toBe('资料')
    }
    for (const key of Object.keys(profile.images)) {
      expect(options[key]).toBe(`overlay_${key}.png`)
      expect(files.find(f => f.name === options[key])?.data.length).toBe(8)
    }
  })

  it('蔚蓝档案整图模式仅引用整图', () => {
    const project = createProject()
    project.overlay = { ...createProfile('bluearchive'), text: { school: '学校' }, images: { image: png, school_logo: png } }
    const json = buildEpconfig(project, { uuid: 'demo', hasIcon: false })
    expect(JSON.parse(json).overlay.options).toEqual({ appear_time: 500_000, image: 'overlay_image.png' })
  })

  it('不允许无效时间、星级和外部图片', () => {
    const project = createProject()
    const profile = createProfile('genshin')
    for (const invalid of [{ rating: 6 }, { appearTimeUs: 0 }, { images: { icon: 'external.png' } }]) {
      project.overlay = { ...profile, ...invalid }
      expect(() => buildEpconfig(project, { uuid: 'demo', hasIcon: false })).toThrow()
    }
  })

  it('编辑中的颜色允许保存草稿，导出时提示修正', () => {
    const project = createProject()
    project.overlay = { ...createProfile('wuwa'), color: '#7B' }
    const draft = deserializeProject(serializeProject(project))
    expect(draft.overlay).toEqual(project.overlay)
    expect(() => buildEpconfig(draft, { uuid: 'demo', hasIcon: false })).toThrow(/主题色/)
  })

  it('导入小画布工程后输出画布固定为 720×1280', () => {
    const project = createProject(CANVAS_360)
    expect(deserializeProject(serializeProject(project)).canvas).toEqual({ width: 720, height: 1280 })
  })
})
