export interface CatalogIcon {
  category: string
  name: string
  file: string
  keywords?: string[]
}

export function parseIcons (data: unknown): CatalogIcon[] {
  if (!Array.isArray(data)) {
    throw new TypeError('无效的图标清单')
  }
  const entries = data.filter(entry =>
    typeof entry?.name === 'string' && entry.name.trim()
    && typeof entry.category === 'string' && entry.category.trim()
    && typeof entry.file === 'string' && /^[\w-]+\.png$/.test(entry.file)
    && (entry.keywords === undefined || (Array.isArray(entry.keywords)
      && entry.keywords.every((word: unknown) => typeof word === 'string'))))
  if (entries.length !== data.length || new Set(entries.map(item => item.file)).size !== entries.length) {
    throw new TypeError('图标信息无效或文件名重复')
  }
  return entries
}

export function filterIcons (icons: CatalogIcon[], category: string, query: string) {
  const terms = query.trim().toLowerCase().split(/\s+/)
  return icons.filter(icon => {
    const text = [icon.category, icon.name, icon.file, ...icon.keywords ?? []].join(' ').toLowerCase()
    return (!category || icon.category === category) && terms.every(term => text.includes(term))
  })
}
