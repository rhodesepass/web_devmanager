import { describe, expect, it } from 'vitest'
import { parseEpConfig } from '@/utils/epconfig'
import { buildManualTree, docs, manualTree, searchManual } from './manual'

describe('设备手册', () => {
  it('保留各章入口并且没有重复的章节或标题锚点', () => {
    const names = docs.map(d => d.id)
    expect(new Set(names).size).toBe(docs.length)
    expect(names).toContain('gestures')
    expect(names).toContain('streetpass')
    for (const doc of docs) {
      const headings = [...doc.html.matchAll(/<h2 id="([^"]+)"/g)].map(match => '#' + match[1])
      expect(headings).toEqual(doc.sections.slice(1).map(s => s.hash))
      expect(new Set(headings).size).toBe(headings.length)
    }
  })

  it('每个跨章链接都有相应章节和小节', () => {
    for (const doc of docs) {
      for (const link of doc.html.matchAll(/href="\/docs\/([^"]+)"/g)) {
        const [id, hash] = decodeURIComponent(link[1]!).split('#')
        const target = docs.find(d => d.id === id)
        expect(target?.sections.map(s => s.hash), doc.id + ' → ' + link[1]).toContain(hash ? '#' + hash : '')
      }
    }
  })

  it('截图使用本地资源，放大按钮与图注逐一对应', () => {
    const screens = import.meta.glob('../manual/screens/*.webp')
    const referenced = new Set<string>()
    for (const doc of docs) {
      const buttons = [...doc.html.matchAll(/data-shot="(\d+)"/g)]
      expect(buttons.map(b => Number(b[1]))).toEqual(doc.images.map((_, i) => i))
      for (const shot of doc.images) {
        expect(shot.src).toMatch(/^\//)
        expect(shot.caption.trim()).toBeTruthy()
        referenced.add(shot.src)
      }
    }
    expect(referenced.size).toBe(Object.keys(screens).length)
  })

  it('按子目录排成树，阅读顺序跟文件名走', () => {
    expect(docs.map(d => [d.dir.join('/'), d.id])).toEqual([
      ['开始', 'start'],
      ['开始', 'gestures'],
      ['设备', 'media'],
      ['设备', 'streetpass'],
      ['设备', 'apps'],
      ['设备', 'files'],
      ['设备', 'settings'],
      ['连接', 'pairing'],
      ['连接', 'firmware'],
      ['连接', 'rescue'],
      ['参考', 'development'],
      ['参考', 'epconfig'],
    ])
    const names = (nodes: typeof manualTree): string[] => nodes.flatMap(node => node.kind === 'dir' ? [node.name, ...names(node.children)] : [node.doc.id])
    expect(names(manualTree)).toEqual(['开始', 'start', 'gestures', '设备', 'media', 'streetpass', 'apps', 'files', 'settings', '连接', 'pairing', 'firmware', 'rescue', '参考', 'development', 'epconfig'])
    const nested = buildManualTree([
      { dir: ['甲', '子'], id: 'a' },
      { dir: ['甲', '子'], id: 'b' },
      { dir: ['甲'], id: 'c' },
      { dir: [], id: 'd' },
    ])
    expect(nested.map(node => node.kind === 'dir' ? node.name : node.doc.id)).toEqual(['甲', 'd'])
    const child = nested[0]
    expect(child?.kind).toBe('dir')
    if (child?.kind === 'dir') {
      expect(child.children.map(node => node.kind === 'dir' ? node.name : node.doc.id)).toEqual(['子', 'c'])
    }
  })

  it('完整标题优先，正文也可跨空格和大小写搜索', () => {
    expect(searchManual('')).toHaveLength(docs.length)
    expect(searchManual('超长按')[0]?.path).toBe('/docs/gestures#超长按')
    expect(searchManual('超长按')[0]?.excerpt).toContain('超长按')
    expect(searchManual('刷新匿名id')[0]?.path).toBe('/docs/streetpass#擦身名册与未读角标')
    expect(searchManual('下滑关机')[0]?.path).toBe('/docs/gestures#关机与取消')
    expect(searchManual('齿轮救援')[0]?.path).toBe('/docs/rescue')
  })

  it('十套通行证都有独立的配置、预览、字段表和可搜索入口', () => {
    const page = docs.find(d => d.id === 'epconfig')!
    const examples = [...page.html.matchAll(/<pre tabindex="0"><code>([\s\S]*?)<\/code><\/pre>/g)]
    const sizes = { arknights: 11, bluearchive: 15, endfield: 10, bangdream: 13, starrail: 13, manosaba: 13, genshin: 13, zzz: 13, wuwa: 13, danganronpa_v3: 13 }
    expect(examples).toHaveLength(Object.keys(sizes).length)
    expect(page.images).toHaveLength(examples.length)
    expect(page.html.match(/data-config="copy"/g)).toHaveLength(examples.length)
    expect(page.html.match(/data-config="save"/g)).toHaveLength(examples.length)
    const uuids = new Set<string>()
    const types: string[] = []
    for (const [i, match] of examples.entries()) {
      const raw = match[1]!.replaceAll('&quot;', '"').replaceAll('&lt;', '<').replaceAll('&gt;', '>').replaceAll('&amp;', '&')
      const { name, uuid } = parseEpConfig(raw)
      const { overlay: { type, options }, loop, version } = JSON.parse(raw)
      uuids.add(uuid)
      types.push(type)
      expect(version).toBe(3)
      const pass = parseEpConfig(raw).opinfo
      expect(pass.type).toBe(type)
      expect(pass.options).toEqual(options)
      expect(pass.appearUs).toBe(options.appear_time)
      expect(loop.file).toBeTruthy()
      expect(options.appear_time).toBeGreaterThan(0)
      expect(page.images[i]?.caption).toContain(name)
      const section = searchManual(type)[0]!
      expect(section.id).toBe('epconfig')
      const fields = page.html.split(`<h2 id="${section.path.split('#')[1]}">`)[1]!.split('</table>')[0]!
      expect(fields.match(/<td><code>\w+<\/code><small>/g)).toHaveLength(sizes[type as keyof typeof sizes])
      for (const field of Object.keys(options)) {
        expect(fields).toContain(`<td><code>${field}</code>`)
      }
    }
    expect(new Set(types)).toEqual(new Set(Object.keys(sizes)))
    expect(uuids.size).toBe(examples.length)
    expect(searchManual('school_logo')[0]?.path).toBe('/docs/epconfig#碧蓝档案')
  })
})
