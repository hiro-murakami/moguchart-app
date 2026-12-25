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

const IMAGE_STORAGE_PATH_REGEX =
  /^images\/([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})\/([^/\\\0]+)$/i

export interface SafeImageTarget {
  /** 対象プロジェクトID */
  projectId: string
  /** Cloud Storage 上のオブジェクトパス (`images/{projectId}/{fileName}`) */
  storagePath: string
  /** ファイル名 (`{uuid}.{ext}`) */
  fileName: string
}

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
 * Firebase Storage ダウンロード URL または Storage パス文字列 (`images/{projectId}/{fileName}`) から、
 * 安全に検証されたプロジェクト画像ターゲットを抽出する
 */
export const extractSafeImageTarget = (url: string): SafeImageTarget | null => {
  if (typeof url !== 'string' || !url) return null

  let candidatePath = extractStoragePathFromUrl(url)
  if (!candidatePath && url.startsWith('images/')) {
    candidatePath = url
  }

  if (!candidatePath || candidatePath.includes('..')) return null

  const match = candidatePath.match(IMAGE_STORAGE_PATH_REGEX)
  if (!match?.[1] || !match?.[2]) return null

  const projectId = match[1]
  const fileName = match[2]
  if (!isSafeProjectImageStoragePath(candidatePath, projectId)) return null

  return {
    projectId,
    storagePath: candidatePath,
    fileName,
  }
}

/**
 * Firebase Storage のダウンロード URL を構築する
 */
export const buildStorageDownloadUrl = (
  bucketName: string,
  storagePath: string,
  token: string,
): string => {
  const emulatorHost =
    process.env.FIREBASE_STORAGE_EMULATOR_HOST || process.env.STORAGE_EMULATOR_HOST
  const encodedPath = encodeURIComponent(storagePath)
  if (emulatorHost) {
    return `http://${emulatorHost}/v0/b/${bucketName}/o/${encodedPath}?alt=media&token=${token}`
  }
  return `https://firebasestorage.googleapis.com/v0/b/${bucketName}/o/${encodedPath}?alt=media&token=${token}`
}

export interface ProjectImageReferenceSources {
  rows?: ReadonlyArray<{ attribute?: unknown }>
  tasks?: ReadonlyArray<{ attribute?: unknown }>
  projectAttribute?: unknown
}

/**
 * 指定プロジェクト内の行・タスク・テンプレートの attribute.imageUrls から、
 * 現在参照されている同一プロジェクト配下の Cloud Storage パス集合を収集する
 */
export const collectReferencedProjectImagePaths = (
  projectId: string,
  sources: ProjectImageReferenceSources,
): Set<string> => {
  const referenced = new Set<string>()
  if (!projectId || !UUID_REGEX.test(projectId)) {
    return referenced
  }
  const normalizedProjectId = projectId.toLowerCase()

  const collectFromUrls = (imageUrls: unknown) => {
    if (!Array.isArray(imageUrls)) return
    for (const url of imageUrls) {
      if (typeof url !== 'string') continue
      const target = extractSafeImageTarget(url)
      if (target && target.projectId.toLowerCase() === normalizedProjectId) {
        referenced.add(target.storagePath)
      }
    }
  }

  if (sources.rows) {
    for (const row of sources.rows) {
      collectFromUrls((row?.attribute as Record<string, unknown> | null | undefined)?.imageUrls)
    }
  }

  if (sources.tasks) {
    for (const task of sources.tasks) {
      collectFromUrls((task?.attribute as Record<string, unknown> | null | undefined)?.imageUrls)
    }
  }

  const projectAttr = sources.projectAttribute as Record<string, unknown> | null | undefined
  if (Array.isArray(projectAttr?.newTaskTemplates)) {
    for (const template of projectAttr.newTaskTemplates) {
      collectFromUrls(
        (template as { attribute?: Record<string, unknown> } | null | undefined)?.attribute
          ?.imageUrls,
      )
    }
  }

  return referenced
}

/**
 * imageUrls 配列内の URL を storagePath ベースのマッピングで新しい URL に置換する
 */
export const replaceImageUrlsByStoragePath = (
  imageUrls: unknown,
  storagePathToNewUrl: ReadonlyMap<string, string>,
): unknown => {
  if (!Array.isArray(imageUrls) || storagePathToNewUrl.size === 0) {
    return imageUrls
  }
  return imageUrls.map((url) => {
    if (typeof url !== 'string') return url
    const target = extractSafeImageTarget(url)
    if (!target) return url
    return storagePathToNewUrl.get(target.storagePath) ?? url
  })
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
