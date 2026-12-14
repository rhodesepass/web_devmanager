import { expect, it } from 'vitest'
import { filterIcons, parseIcons } from './iconCatalog'

it('动态分类可与名称、别名和文件名组合搜索', () => {
  const entry = { name: '罗德岛', category: '新增分类', file: 'rhodes.png', keywords: ['RI'] }
  const icons = parseIcons([entry])
  expect(filterIcons(icons, '', ' 罗德  ri RHODES 新增 ')).toEqual([entry])
  expect(filterIcons(icons, '新增分类', '')).toEqual([entry])
  expect(filterIcons(icons, '其他', 'ri')).toEqual([])
  expect(() => parseIcons([entry, entry])).toThrow()
  expect(() => parseIcons([{ ...entry, file: '../other.png' }])).toThrow()
})
