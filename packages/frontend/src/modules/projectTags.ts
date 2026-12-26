import type { Project, ProjectTag } from '@functions/types/shared'

/** プロジェクトタグの色プリセット */
export const PROJECT_TAG_COLOR_PRESETS = [
  '#5c6bc0', // Indigo
  '#42a5f5', // Blue
  '#26c6da', // Cyan
  '#26a69a', // Teal
  '#66bb6a', // Green
  '#9ccc65', // Light Green
  '#ffa726', // Orange
  '#ef5350', // Red
  '#ec407a', // Pink
  '#ab47bc', // Purple
  '#7e57c2', // Deep Purple
  '#8d6e63', // Brown
  '#78909c', // Blue Grey
] as const

export interface ProjectTagStat {
  name: string
  color: string
  count: number
}

const HEX_COLOR_REGEX = /^#[0-9a-fA-F]{6}$/

/** タグ名から安定したデフォルト色を決定する */
export const getDefaultTagColor = (tagName: string): string => {
  const normalized = tagName.trim().toLowerCase()
  if (!normalized) return PROJECT_TAG_COLOR_PRESETS[0]
  let hash = 0
  for (let i = 0; i < normalized.length; i++) {
    hash = (hash * 31 + normalized.charCodeAt(i)) >>> 0
  }
  return PROJECT_TAG_COLOR_PRESETS[hash % PROJECT_TAG_COLOR_PRESETS.length] ?? PROJECT_TAG_COLOR_PRESETS[0]
}

/** プロジェクトタグ配列を正規化（前後空白除去・空文字除去・重複排除・色補完）する */
export const normalizeProjectTags = (tags?: ProjectTag[] | null): ProjectTag[] => {
  if (!Array.isArray(tags)) return []
  const seen = new Set<string>()
  const result: ProjectTag[] = []

  for (const tag of tags) {
    if (!tag || typeof tag.name !== 'string') continue
    const name = tag.name.trim()
    if (!name) continue
    const key = name.toLowerCase()
    if (seen.has(key)) continue
    seen.add(key)

    const color =
      typeof tag.color === 'string' && HEX_COLOR_REGEX.test(tag.color.trim())
        ? tag.color.trim()
        : getDefaultTagColor(name)

    result.push({ name, color })
  }

  return result
}

/**
 * プロジェクト一覧からタグごとの件数と代表色を集計する。
 * 同名タグで複数色がある場合は出現回数が最多の色（同数なら先頭のプロジェクトの色）を代表色とする。
 */
export const collectTagStats = (projects: Project[]): ProjectTagStat[] => {
  const map = new Map<
    string,
    {
      name: string
      count: number
      colorCounts: Map<string, number>
      firstColor: string
    }
  >()

  for (const project of projects) {
    const tags = normalizeProjectTags(project.attribute?.tags)
    for (const tag of tags) {
      const key = tag.name.toLowerCase()
      const existing = map.get(key)
      if (!existing) {
        const colorCounts = new Map<string, number>()
        colorCounts.set(tag.color, 1)
        map.set(key, {
          name: tag.name,
          count: 1,
          colorCounts,
          firstColor: tag.color,
        })
      } else {
        existing.count += 1
        existing.colorCounts.set(tag.color, (existing.colorCounts.get(tag.color) ?? 0) + 1)
      }
    }
  }

  const stats: ProjectTagStat[] = []
  for (const entry of map.values()) {
    let bestColor = entry.firstColor
    let bestCount = -1
    for (const [color, c] of entry.colorCounts.entries()) {
      if (c > bestCount) {
        bestCount = c
        bestColor = color
      }
    }
    stats.push({
      name: entry.name,
      color: bestColor,
      count: entry.count,
    })
  }

  stats.sort((a, b) => {
    if (b.count !== a.count) return b.count - a.count
    return a.name.localeCompare(b.name, 'ja')
  })

  return stats
}

/** 全プロジェクトから補完候補となるタグ一覧（代表色付き）を抽出する */
export const collectAvailableTags = (projects: Project[]): ProjectTag[] => {
  return collectTagStats(projects).map(({ name, color }) => ({ name, color }))
}
