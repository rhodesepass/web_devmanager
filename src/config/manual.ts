import type { Tokens } from 'marked'
import { Marked, Renderer } from 'marked'

// 子目录去掉开头的序号后成为目录树；`NN-id.md` 的 id 仍是 /docs/id。截图固定在 screens/。
const files = import.meta.glob<string>('../manual/**/*.md', { query: '?raw', import: 'default', eager: true })
const shots = import.meta.glob<string>('../manual/screens/*.webp', { query: '?url', import: 'default', eager: true })

function normalize (value: string) {
  return value.replaceAll(/\s+/g, '').toLowerCase()
}

function escapeText (text: string) {
  return text.replaceAll('&', '&amp;').replaceAll('"', '&quot;').replaceAll('<', '&lt;').replaceAll('>', '&gt;')
}

function stripOrder (name: string) {
  const dash = name.indexOf('-')
  const prefix = name.slice(0, dash)
  return dash > 0 && /^\d+$/.test(prefix) ? name.slice(dash + 1) : name
}

function docId (filename: string) {
  return stripOrder(filename.slice(0, -3))
}

function plainText (body: string) {
  return body
    .replaceAll(/!\[[^\]]*]\([^)]*\)/g, ' ')
    .replaceAll(/\[([^\]]*)]\([^)]*\)/g, '$1')
    .replaceAll(/<[^>]+>/g, ' ')
    .replaceAll(/^#{1,6}\s+/gm, '')
    .replaceAll(/^>\s?/gm, '')
    .replaceAll(/[*_`]/g, '')
    .replaceAll(/\s+/g, ' ')
    .trim()
}

function clip (plain: string, at: number, len = 24) {
  const start = Math.max(0, at - 18)
  const end = Math.min(plain.length, at + Math.max(len, 24) + 36)
  const slice = plain.slice(start, end).trim()
  return (start > 0 ? '…' : '') + slice + (end < plain.length ? '…' : '')
}

function excerptAround (plain: string, query: string) {
  const q = query.trim()
  if (!q) {
    return clip(plain, 0)
  }
  const direct = plain.toLowerCase().indexOf(q.toLowerCase())
  if (direct !== -1) {
    return clip(plain, direct, q.length)
  }
  const folded = normalize(q)
  let norm = ''
  const map: number[] = []
  let index = 0
  for (const ch of plain) {
    if (!/\s/.test(ch)) {
      map.push(index)
      norm += ch.toLowerCase()
    }
    index += ch.length
  }
  const at = norm.indexOf(folded)
  if (at === -1) {
    return clip(plain, 0)
  }
  const start = map[at] ?? 0
  const end = map[at + folded.length - 1] ?? start
  return clip(plain, start, end - start + 1)
}

function chapter (file: string, source: string, id: string) {
  const name = source.split('\n')[0]!.replace(/^# /, '')
  const sections = source.split(/^## /m).map((part, i) => {
    const title = i ? part.split('\n')[0]! : name
    const body = part.replaceAll(/\]\([^)]+\)/g, ']').replaceAll(/[*`]/g, '')
    return { title, hash: i ? '#' + title.replaceAll(/\s+/g, '') : '', text: normalize(body), plain: plainText(part) }
  })
  const images: { src: string, caption: string }[] = []
  function figure (href: string, caption: string) {
    const src = shots['../manual/' + href]
    if (!src) {
      throw new Error(`${file} 缺少配图 ${href}`)
    }
    const index = images.push({ src, caption }) - 1
    const wide = href.startsWith('screens/web-')
    const label = escapeText(caption)
    return `<figure class="${wide ? 'wide' : 'device'}">
      <button type="button" data-shot="${index}" aria-label="放大查看${label}">
        <img src="${escapeText(src)}" alt="${label}" ${wide ? '' : 'loading="lazy"'} decoding="async">
      </button>
      <figcaption>${label}</figcaption>
    </figure>`
  }

  // 只解析随站点发布的 Markdown 和截图，不接受设备文件或远端清单。
  const renderer = new Marked({
    renderer: {
      heading ({ depth, text }) {
        if (depth !== 2) {
          return false
        }
        return `<h2 id="${escapeText(text.replaceAll(/\s+/g, ''))}">${escapeText(text)}</h2>`
      },
      paragraph ({ tokens }) {
        const items = tokens.filter(t => t.raw.trim())
        if (items.length === 0 || !items.every(t => t.type === 'image')) {
          return false
        }
        const figures = items.map(t => {
          const { href, text } = t as Tokens.Image
          return figure(href, text)
        })
        return '<div class="screens">' + figures.join('') + '</div>'
      },
      code ({ lang, text }) {
        if (lang !== 'json epconfig') {
          return false
        }
        const { overlay, name, screen } = JSON.parse(text)
        const preview = figure('screens/pass-' + overlay.type + '.webp', name + ' · ' + screen.replace('x', ' × '))
        return `<div class="pass-example">
          ${preview}
          <div>
            <div class="actions">
              <b>epconfig.json</b>
              <button type="button" data-config="copy">复制</button>
              <button type="button" data-config="save">下载 JSON</button>
            </div>
            <pre tabindex="0"><code>${escapeText(text)}</code></pre>
          </div>
        </div>`
      },
      table (token) {
        if (id !== 'epconfig' || token.header[0]?.text !== '字段与类型') {
          return false
        }
        return `<div class="pass-fields">
          <div class="row">
            <input type="search" aria-label="筛选本表字段" class="field" placeholder="筛选本表字段、用途或默认值">
            <output class="sub">${token.rows.length} 项</output>
          </div>
          ${Renderer.prototype.table.call(this, token)}
        </div>`
      },
    },
  })
  return { id, name, sections, images, html: renderer.parse(source.slice(source.indexOf('\n')), { async: false }) }
}

const entries = Object.entries(files)
entries.sort(([a], [b]) => a.localeCompare(b, 'en', { numeric: true }))
export const docs = entries.map(([file, text]) => {
  const rel = file.slice(file.indexOf('/manual/') + '/manual/'.length)
  const parts = rel.split('/')
  const filename = parts.pop()!
  return { ...chapter(file, text, docId(filename)), dir: parts.map(part => stripOrder(part)) }
})

const ids = docs.map(d => d.id)
if (new Set(ids).size !== ids.length) {
  throw new Error('使用文档 id 重复')
}

export type ManualDoc = (typeof docs)[number]
export type ManualFolder<T> = { kind: 'dir', name: string, path: string, children: ManualNode<T>[] }
export type ManualLeaf<T> = { kind: 'doc', doc: T }
export type ManualNode<T = ManualDoc> = ManualFolder<T> | ManualLeaf<T>

export function buildManualTree<T extends { dir: string[] }> (list: T[]): ManualNode<T>[] {
  const root: ManualNode<T>[] = []
  for (const doc of list) {
    let level = root
    const chain: string[] = []
    for (const name of doc.dir) {
      chain.push(name)
      const path = chain.join('/')
      let folder = level.find((node): node is ManualFolder<T> => node.kind === 'dir' && node.path === path)
      if (!folder) {
        folder = { kind: 'dir', name, path, children: [] }
        level.push(folder)
      }
      level = folder.children
    }
    level.push({ kind: 'doc', doc })
  }
  return root
}

export const manualTree = buildManualTree(docs)

export function searchManual (input: string) {
  const query = normalize(input)
  const results = docs.flatMap(doc => doc.sections
    .filter(s => query ? s.text.includes(query) : !s.hash)
    .map(s => ({
      id: doc.id,
      path: '/docs/' + doc.id + s.hash,
      title: s.title,
      chapter: s.hash ? (doc.dir.length > 0 ? doc.dir.join(' / ') + ' · ' + doc.name : doc.name) : doc.dir.join(' / '),
      excerpt: excerptAround(s.plain, input),
      score: Number(normalize(s.title) === query) + Number(normalize(s.title).includes(query))
        + Number(doc.id === 'epconfig' && s.text.includes(`"type":"${query}"`)),
    })))
  results.sort((a, b) => b.score - a.score)
  return results
}
