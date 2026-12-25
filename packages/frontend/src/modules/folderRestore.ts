import { MAX_IMPORT_FILE_BYTES } from '@/modules/zipTransfer'

/**
 * 「バックアップから復元」用：展開済みフォルダの検証および復元用 ZIP 生成モジュール
 *
 * バックアップ ZIP（exportProjectZip で生成）の標準構成:
 *   {プロジェクト名}.json       … メインのプロジェクトデータ（必須）
 *   images/{ファイル名}          … 画像ファイル（任意）
 *   images/metadata.json        … 画像メタデータ（任意）
 *   snapshots/{名前}.json.zip    … スナップショット（任意）
 *   snapshots/metadata.json     … スナップショットメタデータ（任意）
 */

export const MAX_ZIP_ENTRIES = 1000
export const MAX_ZIP_SINGLE_ENTRY_BYTES = 150 * 1024 * 1024 // 150MB
export const MAX_ZIP_TOTAL_UNCOMPRESSED_BYTES = 500 * 1024 * 1024 // 500MB
export const MAX_IMAGE_BYTES = 10 * 1024 * 1024 // 10MB
const MAX_METADATA_BYTES = 2 * 1024 * 1024 // 2MB
const MAX_WRAPPER_UNWRAP_DEPTH = 3

const ALLOWED_IMAGE_MIME_TYPES = new Set([
  'image/png',
  'image/jpeg',
  'image/gif',
  'image/webp',
])

const EXT_TO_IMAGE_MIME: Record<string, string> = {
  png: 'image/png',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  gif: 'image/gif',
  webp: 'image/webp',
}

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

interface FolderEntry {
  /** 選択フォルダのルートからの相対パスセグメント */
  segments: string[]
  file: File
}

interface ImageMetadataEntry {
  fileName: string
  contentType?: string
  createdAt?: string
}

interface SnapshotMetadataEntry {
  fileName: string
  displayName?: string
  createdAt?: string
}

interface ZipTargetItem {
  /** ZIP 内のエントリパス */
  entryName: string
  file: File
  /** テキスト系ファイルは DEFLATE 圧縮を試行する */
  compress: boolean
}

export interface FolderRestoreInspection {
  projectName: string
  mainJsonName: string
  imageCount: number
  snapshotCount: number
  /** メタデータまたは JSON 内で参照されているがフォルダ内に見つからなかった画像ファイル名 */
  missingImages: string[]
  /** メタデータに記載されているがフォルダ内に見つからなかったスナップショットファイル名 */
  missingSnapshots: string[]
  /** サイズ上限超過や空ファイルのためスキップされた画像ファイル名 */
  skippedImages: string[]
  /** 検証済みファイルから復元用 ZIP ファイルを組み立てる */
  buildZip: () => Promise<File>
}

/** OS 自動生成ファイル・隠しファイル等の除外判定 */
const isJunkPath = (segments: string[]): boolean =>
  segments.some((segment) => {
    const lower = segment.toLowerCase()
    return (
      segment.startsWith('.') ||
      segment === '__MACOSX' ||
      lower === 'thumbs.db' ||
      lower === 'desktop.ini'
    )
  })

const isSafeStorageFileName = (name: string): boolean => {
  if (!name || name.length > 255) return false
  if (name.includes('/') || name.includes('\\') || name.includes('..') || name.includes('\0')) {
    return false
  }
  return name !== '.' && name !== '..'
}

const isSafeZipEntryName = (entryName: string): boolean => {
  if (!entryName || entryName.length > 512) return false
  if (
    entryName.startsWith('/') ||
    entryName.startsWith('\\') ||
    entryName.includes('..') ||
    entryName.includes('\0') ||
    /^[A-Za-z]:/.test(entryName)
  ) {
    return false
  }
  return true
}

const resolveSafeImageMimeType = (
  declaredType: string | undefined,
  fileName: string,
): string | null => {
  const normalized = declaredType?.trim().toLowerCase()
  if (normalized && ALLOWED_IMAGE_MIME_TYPES.has(normalized)) {
    return normalized
  }
  const dotIndex = fileName.lastIndexOf('.')
  if (dotIndex === -1) return null
  const ext = fileName.slice(dotIndex + 1).toLowerCase()
  return EXT_TO_IMAGE_MIME[ext] ?? null
}

const extractStoragePathFromUrl = (url: string): string | null => {
  if (!url || typeof url !== 'string') return null
  const match = url.match(/\/o\/([^?]+)/)
  if (!match?.[1]) return null
  try {
    return decodeURIComponent(match[1])
  } catch {
    return null
  }
}

const isValidDateValue = (value: unknown): boolean => {
  if (typeof value !== 'string' && typeof value !== 'number') return false
  if (typeof value === 'string' && value.trim() === '') return false
  const timestamp = new Date(value).getTime()
  return Number.isFinite(timestamp)
}

const isValidProjectPayload = (
  parsed: unknown,
): parsed is { project: { id?: string; name: string; start: string | number; end: string | number }; rows: any[] } => {
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return false
  const candidate = parsed as Record<string, unknown>
  if (!candidate.project || typeof candidate.project !== 'object' || Array.isArray(candidate.project)) {
    return false
  }
  if (!Array.isArray(candidate.rows)) return false

  const project = candidate.project as Record<string, unknown>
  if (typeof project.name !== 'string') return false
  if (!isValidDateValue(project.start) || !isValidDateValue(project.end)) return false

  return true
}

/**
 * プロジェクト JSON 内の行・タスクから参照されている画像ファイル名一覧を抽出する
 * （Firebase Storage のプロジェクト画像 URL およびローカル相対参照を対象とし、Data URL や外部 URL は除外）
 */
const extractReferencedImageFileNames = (
  projectId: string | undefined,
  rows: any[],
): string[] => {
  const seen = new Set<string>()
  const result: string[] = []

  const addFileName = (fileName: string) => {
    if (!isSafeStorageFileName(fileName)) return
    const key = fileName.normalize('NFC')
    if (seen.has(key)) return
    seen.add(key)
    result.push(fileName)
  }

  const inspectUrls = (imageUrls: unknown) => {
    if (!Array.isArray(imageUrls)) return
    for (const url of imageUrls) {
      if (typeof url !== 'string') continue
      const trimmed = url.trim()
      if (!trimmed || trimmed.startsWith('data:') || trimmed.startsWith('blob:')) continue

      // 1. Firebase Storage URL (`.../o/images%2F{projectId}%2F{fileName}?...`)
      const storagePath = extractStoragePathFromUrl(trimmed)
      if (storagePath) {
        const parts = storagePath.split('/')
        if (parts.length === 3 && parts[0] === 'images' && parts[1] && parts[2]) {
          const pathProjectId = parts[1]
          const fileName = parts[2]
          if ((projectId && pathProjectId === projectId) || UUID_REGEX.test(pathProjectId)) {
            addFileName(fileName)
          }
        }
        continue
      }

      // 外部 HTTP(S) URL はローカル画像ではないため対象外
      if (/^https?:\/\//i.test(trimmed)) continue

      // 2. ローカル相対パス (`images/{fileName}` または `{fileName}.{ext}`)
      const normalizedRel = trimmed.replace(/\\/g, '/').replace(/^\.\//, '')
      if (normalizedRel.startsWith('images/')) {
        const fileName = normalizedRel.slice('images/'.length)
        if (resolveSafeImageMimeType(undefined, fileName)) {
          addFileName(fileName)
        }
      } else if (!normalizedRel.includes('/') && resolveSafeImageMimeType(undefined, normalizedRel)) {
        addFileName(normalizedRel)
      }
    }
  }

  for (const row of rows) {
    inspectUrls(row?.attribute?.imageUrls)
    if (Array.isArray(row?.tasks)) {
      for (const task of row.tasks) {
        inspectUrls(task?.attribute?.imageUrls)
      }
    }
  }

  return result
}

/** メイン JSON の ZIP エントリ名をバックエンドの検索条件（末尾小文字 .json かつ安全なパス）に正規化する */
const normalizeMainJsonEntryName = (originalName: string): string => {
  const nfcName = originalName.normalize('NFC')
  const normalizedExt = nfcName.replace(/\.json$/i, '.json')
  if (
    isSafeStorageFileName(normalizedExt) &&
    isSafeZipEntryName(normalizedExt) &&
    normalizedExt.endsWith('.json')
  ) {
    return normalizedExt
  }
  return 'project.json'
}

/**
 * 選択されたフォルダ内のファイル群を検査し、復元可能なバックアップ構成が揃っているか検証する。
 * 必要なファイルが揃っていない場合は、理由を示す Error を投げる。
 */
export const inspectRestoreFolder = async (
  fileList: FileList | File[],
): Promise<FolderRestoreInspection> => {
  const files = Array.from(fileList)
  if (files.length === 0) {
    throw new Error('選択されたフォルダにファイルが見つかりませんでした。')
  }

  const firstRelPath = (files[0]?.webkitRelativePath || '').replace(/\\/g, '/')
  const selectedFolderName = firstRelPath.split('/').filter(Boolean)[0] || 'backup'

  // 1. 相対パスへ分解し、OS 生成ファイル等の不要エントリを除外
  let entries: FolderEntry[] = files
    .map((file) => {
      const rel = (file.webkitRelativePath || file.name).replace(/\\/g, '/')
      const parts = rel.split('/').filter(Boolean)
      return { segments: parts.length > 1 ? parts.slice(1) : parts, file }
    })
    .filter((entry) => entry.segments.length > 0 && !isJunkPath(entry.segments))

  if (entries.length === 0) {
    throw new Error('選択されたフォルダに復元できるファイルがありません。')
  }

  // 2. ZIP 解凍時に 1 階層以上ネストされた単一フォルダ（例: backup/project/project.json）を自動展開
  for (let depth = 0; depth < MAX_WRAPPER_UNWRAP_DEPTH; depth++) {
    const hasRootJson = entries.some(
      (e) => e.segments.length === 1 && e.segments[0]!.toLowerCase().endsWith('.json'),
    )
    if (hasRootJson) break

    const firstDir = entries[0]?.segments[0]
    if (
      !firstDir ||
      firstDir === 'images' ||
      firstDir === 'snapshots' ||
      !entries.every((e) => e.segments.length > 1 && e.segments[0] === firstDir)
    ) {
      break
    }
    entries = entries.map((e) => ({ ...e, segments: e.segments.slice(1) }))
  }

  // 3. ルート直下のプロジェクト JSON を探索・検証
  const rootJsonEntries = entries.filter(
    (e) => e.segments.length === 1 && e.segments[0]!.toLowerCase().endsWith('.json'),
  )

  if (rootJsonEntries.length === 0) {
    const hasRootZip = entries.some(
      (e) => e.segments.length === 1 && e.segments[0]!.toLowerCase().endsWith('.zip'),
    )
    if (hasRootZip) {
      throw new Error(
        'フォルダ内にプロジェクトの JSON ファイルが見つかりませんでした。ZIP ファイルを復元する場合は「ファイルから復元」を選択してください。',
      )
    }
    throw new Error('選択したフォルダに復元できるプロジェクトの JSON ファイルが見つかりませんでした。')
  }

  const validMainCandidates: Array<{
    entry: FolderEntry
    projectId?: string
    projectName: string
    rows: any[]
  }> = []
  let oversizedJsonCount = 0

  for (const entry of rootJsonEntries) {
    if (entry.file.size === 0) continue
    if (entry.file.size > MAX_ZIP_SINGLE_ENTRY_BYTES) {
      oversizedJsonCount++
      continue
    }
    try {
      const parsed = JSON.parse(await entry.file.text())
      if (isValidProjectPayload(parsed)) {
        validMainCandidates.push({
          entry,
          projectId: typeof parsed.project.id === 'string' ? parsed.project.id : undefined,
          projectName: parsed.project.name,
          rows: parsed.rows,
        })
      }
    } catch {
      // JSON パース失敗時は候補外
    }
  }

  if (validMainCandidates.length === 0) {
    if (oversizedJsonCount > 0) {
      throw new Error('プロジェクト JSON ファイルのサイズが上限（150MB）を超えています。')
    }
    throw new Error(
      '選択したフォルダに復元可能なプロジェクトデータ（project・rows を含む有効な JSON）が見つかりませんでした。',
    )
  }

  if (validMainCandidates.length > 1) {
    const names = validMainCandidates.map((c) => c.entry.segments[0]).join(', ')
    throw new Error(
      `フォルダ内に復元可能なプロジェクト JSON ファイルが複数あります（${names}）。1つのプロジェクトのみ含まれるフォルダを選択してください。`,
    )
  }

  const main = validMainCandidates[0]!
  const mainJsonName = normalizeMainJsonEntryName(main.entry.segments[0]!)

  // 4. images/ の収集と整合性検証
  const rawImageEntries = entries.filter((e) => e.segments.length === 2 && e.segments[0] === 'images')
  const imageMetadataEntry = rawImageEntries.find((e) => e.segments[1] === 'metadata.json')

  let imageMetadataList: ImageMetadataEntry[] = []
  const imageMetaMapByNfc = new Map<string, ImageMetadataEntry>()
  if (imageMetadataEntry && imageMetadataEntry.file.size > 0 && imageMetadataEntry.file.size <= MAX_METADATA_BYTES) {
    try {
      const parsedMeta = JSON.parse(await imageMetadataEntry.file.text())
      if (Array.isArray(parsedMeta)) {
        imageMetadataList = parsedMeta.filter(
          (m): m is ImageMetadataEntry =>
            Boolean(m && typeof m === 'object' && typeof m.fileName === 'string'),
        )
        for (const meta of imageMetadataList) {
          imageMetaMapByNfc.set(meta.fileName.normalize('NFC'), meta)
        }
      }
    } catch {
      // メタデータが壊れている場合は拡張子ベースにフォールバック
    }
  }

  // プロジェクト JSON 内で参照されている画像ファイル名マップ（NFC -> 参照元の期待ファイル名）
  const referencedImageFileNames = extractReferencedImageFileNames(main.projectId, main.rows)
  const expectedImageNameByNfc = new Map<string, string>()
  for (const name of referencedImageFileNames) {
    expectedImageNameByNfc.set(name.normalize('NFC'), name)
  }
  for (const meta of imageMetadataList) {
    const nfc = meta.fileName.normalize('NFC')
    if (!expectedImageNameByNfc.has(nfc)) {
      expectedImageNameByNfc.set(nfc, meta.fileName)
    }
  }

  const includedImages: ZipTargetItem[] = []
  const includedImageNfcSet = new Set<string>()
  const skippedImages: string[] = []

  for (const entry of rawImageEntries) {
    const rawFileName = entry.segments[1]!
    if (rawFileName === 'metadata.json') continue

    const nfcFileName = rawFileName.normalize('NFC')
    // macOS NFD ファイル名揺らぎがある場合、JSON / metadata.json が期待する名前に合わせる
    const targetFileName = expectedImageNameByNfc.get(nfcFileName) ?? nfcFileName
    if (!isSafeStorageFileName(targetFileName)) continue

    const meta = imageMetaMapByNfc.get(nfcFileName)
    const mimeType = resolveSafeImageMimeType(meta?.contentType, targetFileName)
    if (!mimeType) continue

    if (entry.file.size === 0 || entry.file.size > MAX_IMAGE_BYTES) {
      skippedImages.push(targetFileName)
      continue
    }

    if (includedImageNfcSet.has(nfcFileName)) continue
    includedImageNfcSet.add(nfcFileName)

    const entryName = `images/${targetFileName}`
    if (!isSafeZipEntryName(entryName)) continue

    includedImages.push({
      entryName,
      file: entry.file,
      compress: false, // ラスタ画像は既に圧縮済みのため STORE
    })
  }

  // 欠損画像の検出（metadata.json 記載分 + JSON 内参照分）
  const missingImages: string[] = []
  const missingImageNfcSet = new Set<string>()
  const skippedImageNfcSet = new Set(skippedImages.map((n) => n.normalize('NFC')))

  const checkMissingImage = (fileName: string) => {
    const nfc = fileName.normalize('NFC')
    if (includedImageNfcSet.has(nfc) || skippedImageNfcSet.has(nfc) || missingImageNfcSet.has(nfc)) {
      return
    }
    missingImageNfcSet.add(nfc)
    missingImages.push(fileName)
  }

  for (const meta of imageMetadataList) {
    checkMissingImage(meta.fileName)
  }
  for (const refName of referencedImageFileNames) {
    checkMissingImage(refName)
  }

  // 5. snapshots/ の収集と整合性検証
  const rawSnapshotEntries = entries.filter(
    (e) => e.segments.length === 2 && e.segments[0] === 'snapshots',
  )
  const snapshotMetadataEntry = rawSnapshotEntries.find((e) => e.segments[1] === 'metadata.json')

  let snapshotMetadataList: SnapshotMetadataEntry[] = []
  const expectedSnapshotNameByNfc = new Map<string, string>()
  if (
    snapshotMetadataEntry &&
    snapshotMetadataEntry.file.size > 0 &&
    snapshotMetadataEntry.file.size <= MAX_METADATA_BYTES
  ) {
    try {
      const parsedMeta = JSON.parse(await snapshotMetadataEntry.file.text())
      if (Array.isArray(parsedMeta)) {
        snapshotMetadataList = parsedMeta.filter(
          (m): m is SnapshotMetadataEntry =>
            Boolean(m && typeof m === 'object' && typeof m.fileName === 'string'),
        )
        for (const meta of snapshotMetadataList) {
          expectedSnapshotNameByNfc.set(meta.fileName.normalize('NFC'), meta.fileName)
        }
      }
    } catch {
      // メタデータ破損時は無視
    }
  }

  const includedSnapshots: ZipTargetItem[] = []
  const includedSnapshotNfcSet = new Set<string>()

  for (const entry of rawSnapshotEntries) {
    const rawFileName = entry.segments[1]!
    if (rawFileName === 'metadata.json') continue
    if (!rawFileName.toLowerCase().endsWith('.json.zip')) continue

    const nfcFileName = rawFileName.normalize('NFC')
    const matchedName = expectedSnapshotNameByNfc.get(nfcFileName) ?? nfcFileName
    const targetFileName = matchedName.replace(/\.json\.zip$/i, '.json.zip')

    if (!isSafeStorageFileName(targetFileName)) continue
    if (entry.file.size === 0 || entry.file.size > MAX_ZIP_SINGLE_ENTRY_BYTES) continue
    if (includedSnapshotNfcSet.has(nfcFileName)) continue

    const entryName = `snapshots/${targetFileName}`
    if (!isSafeZipEntryName(entryName)) continue

    includedSnapshotNfcSet.add(nfcFileName)
    includedSnapshots.push({
      entryName,
      file: entry.file,
      compress: false, // スナップショットは既に ZIP 圧縮済みのため STORE
    })
  }

  const missingSnapshots: string[] = []
  for (const meta of snapshotMetadataList) {
    const nfc = meta.fileName.normalize('NFC')
    if (!includedSnapshotNfcSet.has(nfc)) {
      missingSnapshots.push(meta.fileName)
    }
  }

  // 6. ZIP 対象エントリの確定と上限チェック
  const zipItems: ZipTargetItem[] = [
    {
      entryName: mainJsonName,
      file: main.entry.file,
      compress: true,
    },
    ...includedImages,
  ]

  if (
    includedImages.length > 0 &&
    imageMetadataEntry &&
    imageMetadataEntry.file.size > 0 &&
    imageMetadataEntry.file.size <= MAX_METADATA_BYTES
  ) {
    zipItems.push({
      entryName: 'images/metadata.json',
      file: imageMetadataEntry.file,
      compress: true,
    })
  }

  zipItems.push(...includedSnapshots)

  if (
    includedSnapshots.length > 0 &&
    snapshotMetadataEntry &&
    snapshotMetadataEntry.file.size > 0 &&
    snapshotMetadataEntry.file.size <= MAX_METADATA_BYTES
  ) {
    zipItems.push({
      entryName: 'snapshots/metadata.json',
      file: snapshotMetadataEntry.file,
      compress: true,
    })
  }

  if (zipItems.length > MAX_ZIP_ENTRIES) {
    throw new Error(`復元対象のファイル数が上限（${MAX_ZIP_ENTRIES}件）を超えています。`)
  }

  const totalUncompressedBytes = zipItems.reduce((sum, item) => sum + item.file.size, 0)
  if (totalUncompressedBytes > MAX_ZIP_TOTAL_UNCOMPRESSED_BYTES) {
    throw new Error('復元対象ファイルの合計サイズが上限（500MB）を超えています。')
  }

  // 無圧縮対象（画像・スナップショット）だけで既に 200MB 以上なら ZIP 化前に即エラー
  const incompressibleBytes = zipItems
    .filter((item) => !item.compress)
    .reduce((sum, item) => sum + item.file.size, 0)
  if (incompressibleBytes >= MAX_IMPORT_FILE_BYTES) {
    throw new Error('画像やスナップショットの合計サイズが上限（200MB）を超えています。')
  }

  const safeArchiveName = `${selectedFolderName.replace(/[\/\\:*?"<>|\u0000-\u001f]/g, '_') || 'backup'}.zip`

  return {
    projectName: main.projectName,
    mainJsonName,
    imageCount: includedImages.length,
    snapshotCount: includedSnapshots.length,
    missingImages,
    missingSnapshots,
    skippedImages,
    buildZip: async () => {
      const zipBlob = await createZipBlob(zipItems)
      if (zipBlob.size === 0) {
        throw new Error('復元用アーカイブの生成に失敗しました。')
      }
      if (zipBlob.size >= MAX_IMPORT_FILE_BYTES) {
        throw new Error('復元用アーカイブのサイズが上限（200MB）を超えています。')
      }
      return new File([zipBlob], safeArchiveName, { type: 'application/zip' })
    },
  }
}

// ---------------------------------------------------------------------------
// ブラウザ完結 ZIP ビルダー（STORE / raw DEFLATE 対応, UTF-8 ファイル名対応）
// ---------------------------------------------------------------------------

const CRC_TABLE = (() => {
  const table = new Uint32Array(256)
  for (let n = 0; n < 256; n++) {
    let c = n
    for (let k = 0; k < 8; k++) {
      c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1
    }
    table[n] = c >>> 0
  }
  return table
})()

const crc32 = (data: Uint8Array): number => {
  let crc = 0xffffffff
  for (let i = 0; i < data.length; i++) {
    crc = CRC_TABLE[(crc ^ data[i]!) & 0xff]! ^ (crc >>> 8)
  }
  return (crc ^ 0xffffffff) >>> 0
}

const toDosDateTime = (date: Date): { time: number; date: number } => {
  const rawYear = date.getFullYear()
  const year = Number.isFinite(rawYear) ? Math.min(Math.max(rawYear, 1980), 2107) : 1980
  const month = date.getMonth() + 1
  const day = date.getDate()
  const hours = date.getHours()
  const minutes = date.getMinutes()
  const seconds = date.getSeconds()
  return {
    time: ((hours & 0x1f) << 11) | ((minutes & 0x3f) << 5) | ((seconds >> 1) & 0x1f),
    date: (((year - 1980) & 0x7f) << 9) | ((month & 0x0f) << 5) | (day & 0x1f),
  }
}

/** CompressionStream('deflate-raw') を使って raw DEFLATE 圧縮する（非対応環境では null） */
const tryDeflateRaw = async (
  data: Uint8Array<ArrayBuffer>,
): Promise<Uint8Array<ArrayBuffer> | null> => {
  if (typeof CompressionStream === 'undefined' || data.byteLength === 0) {
    return null
  }
  try {
    const compressedStream = new Blob([data])
      .stream()
      .pipeThrough(new CompressionStream('deflate-raw'))
    const compressedBuffer = await new Response(compressedStream).arrayBuffer()
    return new Uint8Array(compressedBuffer)
  } catch {
    return null
  }
}

export const createZipBlob = async (items: ZipTargetItem[]): Promise<Blob> => {
  const encoder = new TextEncoder()
  const bodyParts: BlobPart[] = []
  const centralParts: Uint8Array<ArrayBuffer>[] = []
  let offset = 0

  for (const item of items) {
    const nameBytes = encoder.encode(item.entryName)
    const rawData = new Uint8Array(await item.file.arrayBuffer())
    const crc = crc32(rawData)
    const { time, date } = toDosDateTime(new Date(item.file.lastModified || Date.now()))

    let method = 0 // STORE
    let payload: Uint8Array<ArrayBuffer> = rawData
    if (item.compress && rawData.byteLength > 0) {
      const deflated = await tryDeflateRaw(rawData)
      if (deflated && deflated.byteLength < rawData.byteLength) {
        method = 8 // DEFLATE
        payload = deflated
      }
    }

    // Local File Header (30 bytes + fileName)
    const localHeader = new Uint8Array(30 + nameBytes.length)
    const lv = new DataView(localHeader.buffer)
    lv.setUint32(0, 0x04034b50, true)
    lv.setUint16(4, 20, true) // version needed to extract: 2.0
    lv.setUint16(6, 0x0800, true) // general purpose bit flag: UTF-8
    lv.setUint16(8, method, true)
    lv.setUint16(10, time, true)
    lv.setUint16(12, date, true)
    lv.setUint32(14, crc, true)
    lv.setUint32(18, payload.byteLength, true)
    lv.setUint32(22, rawData.byteLength, true)
    lv.setUint16(26, nameBytes.length, true)
    lv.setUint16(28, 0, true) // extra field length
    localHeader.set(nameBytes, 30)

    // Central Directory File Header (46 bytes + fileName)
    const centralHeader = new Uint8Array(46 + nameBytes.length)
    const cv = new DataView(centralHeader.buffer)
    cv.setUint32(0, 0x02014b50, true)
    cv.setUint16(4, 20, true) // version made by
    cv.setUint16(6, 20, true) // version needed to extract
    cv.setUint16(8, 0x0800, true) // general purpose bit flag: UTF-8
    cv.setUint16(10, method, true)
    cv.setUint16(12, time, true)
    cv.setUint16(14, date, true)
    cv.setUint32(16, crc, true)
    cv.setUint32(20, payload.byteLength, true)
    cv.setUint32(24, rawData.byteLength, true)
    cv.setUint16(28, nameBytes.length, true)
    cv.setUint16(30, 0, true) // extra field length
    cv.setUint16(32, 0, true) // file comment length
    cv.setUint16(34, 0, true) // disk number start
    cv.setUint16(36, 0, true) // internal file attributes
    cv.setUint32(38, 0, true) // external file attributes
    cv.setUint32(42, offset, true) // relative offset of local header
    centralHeader.set(nameBytes, 46)

    bodyParts.push(localHeader, payload)
    centralParts.push(centralHeader)
    offset += localHeader.byteLength + payload.byteLength
  }

  const centralSize = centralParts.reduce((sum, part) => sum + part.byteLength, 0)

  // End of Central Directory Record (22 bytes)
  const eocd = new Uint8Array(22)
  const ev = new DataView(eocd.buffer)
  ev.setUint32(0, 0x06054b50, true)
  ev.setUint16(4, 0, true) // number of this disk
  ev.setUint16(6, 0, true) // disk where central directory starts
  ev.setUint16(8, items.length, true) // entries on this disk
  ev.setUint16(10, items.length, true) // total entries
  ev.setUint32(12, centralSize, true)
  ev.setUint32(16, offset, true)
  ev.setUint16(20, 0, true) // comment length

  return new Blob([...bodyParts, ...centralParts, eocd], { type: 'application/zip' })
}
