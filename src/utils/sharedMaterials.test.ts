import { afterEach, expect, it, vi } from 'vitest'
import { parseEpConfig } from './epconfig'
import { downloadSharedMaterialZipFile, fetchSharedMaterialManifest, filterSharedMaterials } from './sharedMaterials'

afterEach(() => vi.unstubAllGlobals())

it('只读取 Next 清单，按目录解析预览并搜索通行证内容', async () => {
  const row = {
    name: '测试', desc: '', badges: ['AI动态'], poster: 'previews/1.jpg', preview: 'previews/1.mp4',
    version: 3, uuid: 'one', download_url: 'https://epassfile.slstudio.top/assets_next/one.zip',
    overlay: { type: 'bluearchive', options: { school: 'Trinity', club: '图书馆', school_logo: 'marks/school.png' } },
  }
  const fetch = vi.fn().mockResolvedValueOnce(Response.json([row]))
  vi.stubGlobal('fetch', fetch)
  const assets = await fetchSharedMaterialManifest()
  expect(String(fetch.mock.calls[0]![0])).toBe('https://epmanifest.iccmc.cc/operators/next/manifest.json')
  expect(assets[0]?.poster).toBe('https://epmanifest.iccmc.cc/operators/next/previews/1.jpg')
  expect(filterSharedMaterials(assets, 'trinity', ['AI动态'])).toHaveLength(1)
  expect(assets[0]?.opinfo.images).toEqual(['marks/school.png'])
  expect(parseEpConfig(JSON.stringify(row)).opinfo).toEqual(assets[0]?.opinfo)
  expect(() => parseEpConfig(JSON.stringify({ ...row, version: 4 }))).toThrow()
  fetch.mockResolvedValueOnce(new Response('abc'))
  await expect(downloadSharedMaterialZipFile({ ...assets[0]!, bytes: 3, sha256: 'wrong' })).rejects.toThrow('校验失败')
})
