import { describe, expect, it } from 'vitest'
import { docs, searchManual } from './manual'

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

  it('完整标题优先，正文也可跨空格和大小写搜索', () => {
    expect(searchManual('')).toHaveLength(docs.length)
    expect(searchManual('超长按')[0]?.path).toBe('/docs/gestures#超长按')
    expect(searchManual('刷新匿名id')[0]?.path).toBe('/docs/streetpass#擦身名册与未读角标')
    expect(searchManual('下滑关机')[0]?.path).toBe('/docs/gestures#关机与取消')
  })
})
