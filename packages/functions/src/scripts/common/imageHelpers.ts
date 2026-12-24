import type { GanttDataJson } from '../../types/shared.js'

export const MAX_IMAGE_BYTES = 10 * 1024 * 1024 // 10MB

export const ALLOWED_IMAGE_MIME_TYPES = new Set([
  'image/png',
  'image/jpeg',
  'image/gif',
  'image/webp',
])

export const IMAGE_MIME_TO_EXT: Record<string, string> = {
  'image/png': 'png',
  'image/jpeg': 'jpg',
  'image/gif': 'gif',
  'image/webp': 'webp',
}

export const EXT_TO_IMAGE_MIME: Record<string, string> = {
  png: 'image/png',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  gif: 'image/gif',
  webp: 'image/webp',
}

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

export interface ProjectImageTarget {
  /** 元のURL */
  url: string
  /** Cloud Storage 上のオブジェクトパス (`images/{projectId}/{fileName}`) */
  storagePath: string
  /** ファイル名 (`{uuid}.{ext}`) */
  fileName: string
}

/**
 * 指定された Storage パスが対象プロジェクト配下の安全な画像パス (`images/{projectId}/{fileName}`) であるか検証する
 */
export const isSafeProjectImageStoragePath = (storagePath: string, projectId: string): boolean => {
  if (!storagePath || !projectId || !UUID_REGEX.test(projectId)) {
    return false
  }
  const expectedPrefix = `images/${projectId}/`
  if (!storagePath.startsWith(expectedPrefix)) {
    return false
  }
  const fileName = storagePath.slice(expectedPrefix.length)
  if (!fileName || fileName.length > 255) {
    return false
  }
  if (
    fileName.includes('/') ||
    fileName.includes('\\') ||
    fileName.includes('..') ||
    fileName.includes('\0') ||
    fileName === '.'
  ) {
    return false
  }
  return true
}

/**
 * 宣言 MIME タイプまたはファイル拡張子から安全なラスタ画像 MIME タイプを解決する
 */
export const resolveSafeImageMimeType = (declaredType: string | undefined, filePathOrName: string): string | null => {
  const normalized = declaredType?.trim().toLowerCase()
  if (normalized && ALLOWED_IMAGE_MIME_TYPES.has(normalized)) {
    return normalized
  }
  const ext = filePathOrName.split('.').pop()?.toLowerCase() || ''
  return EXT_TO_IMAGE_MIME[ext] ?? null
}

/**
 * Firebase Storage ダウンロード URL からオブジェクトパスを抽出する
 */
export const extractStoragePathFromUrl = (url: string): string | null => {
  if (!url || typeof url !== 'string') {
    return null
  }
  const match = url.match(/\/o\/([^?]+)/)
  if (!match?.[1]) {
    return null
  }
  try {
    return decodeURIComponent(match[1])
  } catch {
    return null
  }
}

/**
 * GanttDataJson 内の行・タスクの attribute.imageUrls から、
 * 対象プロジェクトに属する安全な Cloud Storage 画像パス一覧を重複排除して抽出する
 */
export const extractSafeProjectImageTargets = (ganttData: GanttDataJson): ProjectImageTarget[] => {
  const projectId = ganttData?.project?.id
  if (!projectId || typeof projectId !== 'string') {
    return []
  }

  const expectedPrefix = `images/${projectId}/`
  const seenFileNames = new Set<string>()
  const targets: ProjectImageTarget[] = []

  const collectFromUrls = (imageUrls: unknown) => {
    if (!Array.isArray(imageUrls)) return
    for (const url of imageUrls) {
      if (typeof url !== 'string') continue
      const storagePath = extractStoragePathFromUrl(url)
      if (!storagePath || !isSafeProjectImageStoragePath(storagePath, projectId)) continue
      const fileName = storagePath.slice(expectedPrefix.length)
      if (seenFileNames.has(fileName)) continue
      seenFileNames.add(fileName)
      targets.push({ url, storagePath, fileName })
    }
  }

  if (Array.isArray(ganttData.rows)) {
    for (const row of ganttData.rows) {
      collectFromUrls((row as any)?.attribute?.imageUrls)
      if (Array.isArray(row?.tasks)) {
        for (const task of row.tasks) {
          collectFromUrls((task as any)?.attribute?.imageUrls)
        }
      }
    }
  }

  return targets
}
