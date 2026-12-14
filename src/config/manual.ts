import type { Tokens } from 'marked'
import { Marked, Renderer } from 'marked'

const files = import.meta.glob<string>('../manual/*.md', { query: '?raw', import: 'default', eager: true })
const shots = import.meta.glob<string>('../manual/screens/*.webp', { query: '?url', import: 'default', eager: true })

function normalize (value: string) {
  return value.replaceAll(/\s+/g, '').toLowerCase()
}

function escapeText (text: string) {
  return text.replaceAll('&', '&amp;').replaceAll('"', '&quot;').replaceAll('<', '&lt;').replaceAll('>', '&gt;')
}

function chapter (file: string, source: string) {
  const id = file.split('/').pop()!.slice(3, -3)
  const name = source.split('\n')[0]!.replace(/^# /, '')
  const sections = source.split(/^## /m).map((part, i) => {
    const title = i ? part.split('\n')[0]! : name
    const body = part.replaceAll(/\]\([^)]+\)/g, ']').replaceAll(/[*`]/g, '')
    return { title, hash: i ? '#' + title.replaceAll(/\s+/g, '') : '', text: normalize(body) }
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
entries.sort(([a], [b]) => a.localeCompare(b))
export const docs = entries.map(([file, text]) => chapter(file, text))

export function searchManual (input: string) {
  const query = normalize(input)
  const results = docs.flatMap(doc => doc.sections
    .filter(s => query ? s.text.includes(query) : !s.hash)
    .map(s => ({
      id: doc.id,
      path: '/docs/' + doc.id + s.hash,
      title: s.title,
      chapter: s.hash ? doc.name : '',
      score: Number(normalize(s.title) === query) + Number(normalize(s.title).includes(query))
        + Number(doc.id === 'epconfig' && s.text.includes(`"type":"${query}"`)),
    })))
  results.sort((a, b) => b.score - a.score)
  return results
}
