import AdmZip from 'adm-zip'
import crypto from 'node:crypto'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { Transform } from 'node:stream'
import { pipeline } from 'node:stream/promises'
import type { RestoreProject } from '../types/shared.js'
import {
  assertSafeSnapshotName,
  checkProjectPermission,
  getCreateCommonColumns,
  getStorageBucket,
  getUpdateCommonColumns,
  prisma,
  syncProjectAclToFirestore,
} from './common/commonFunctions.js'
import {
  IMAGE_MIME_TO_EXT,
  MAX_IMAGE_BYTES,
  extractStoragePathFromUrl,
  resolveSafeImageMimeType,
} from './common/imageHelpers.js'
import { openValidatedZipFile, type ValidatedZipFileHandle } from './common/streamingZip.js'
import {
  MAX_ZIP_COMPRESSED_BYTES,
  MAX_ZIP_SINGLE_ENTRY_BYTES,
  openValidatedZip,
} from './common/zipHelpers.js'
import { sanitizeAuthority, syncProjectMembers } from './upsertProject.js'

const DATA_URL_UPLOAD_CONCURRENCY = 5
const LIGHTWEIGHT_SNAPSHOT_REWRITE_MAX_BYTES = 5 * 1024 * 1024 // 5MB 以下の軽量スナップショットのみ URL 書き換え対象
const TEMP_IMPORT_FILE_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.(zip|json)$/i

const isSafeStorageFileName = (name: string): boolean => {
  if (!name || name.length > 255) return false
  if (name.includes('/') || name.includes('\\') || name.includes('..') || name.includes('\0')) {
    return false
  }
  return name !== '.' && name !== '..'
}

const isValidTempImportPath = (storagePath: string, uid: string): boolean => {
  if (!storagePath || !uid) return false
  const prefix = `temp/imports/${uid}/`
  if (!storagePath.startsWith(prefix)) return false
  return TEMP_IMPORT_FILE_REGEX.test(storagePath.slice(prefix.length))
}

// UUID v4 形式かどうかを判定するヘルパー
const isUUID = (value: string): boolean => {
  return /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(value)
}

// Firebase Storage のダウンロード URL を構築するヘルパー
const buildDownloadUrl = (bucketName: string, storagePath: string, token: string): string => {
  const emulatorHost = process.env.FIREBASE_STORAGE_EMULATOR_HOST || process.env.STORAGE_EMULATOR_HOST
  const encodedPath = encodeURIComponent(storagePath)
  if (emulatorHost) {
    return `http://${emulatorHost}/v0/b/${bucketName}/o/${encodedPath}?alt=media&token=${token}`
  }
  return `https://firebasestorage.googleapis.com/v0/b/${bucketName}/o/${encodedPath}?alt=media&token=${token}`
}

// 依存関係の ID を書き換えるためのヘルパー
const updateDependencies = (attribute: any, taskIdMap: Map<string, string>): any => {
  if (!attribute || !attribute.dependencies || !Array.isArray(attribute.dependencies)) {
    return attribute
  }

  const newDependencies = attribute.dependencies
    .map((dep: any) => {
      if (typeof dep === 'string' || typeof dep === 'number') {
        return taskIdMap.get(String(dep))
      }
      if (dep && typeof dep === 'object' && dep.taskId != null) {
        const newTaskId = taskIdMap.get(String(dep.taskId))
        if (!newTaskId) return undefined
        return {
          ...dep,
          taskId: newTaskId,
        }
      }
      return undefined
    })
    .filter((entry: any): entry is NonNullable<typeof entry> => entry !== undefined)

  return {
    ...attribute,
    dependencies: newDependencies,
  }
}

// 画像 URL リスト内の旧ファイル名参照を新しいダウンロード URL に置換するヘルパー
export const updateImageUrls = (imageUrls: any[], urlMap: Map<string, string>): string[] => {
  if (!Array.isArray(imageUrls) || urlMap.size === 0) return imageUrls

  const normalizedUrlMap = new Map<string, string>()
  for (const [fileName, newUrl] of urlMap.entries()) {
    normalizedUrlMap.set(fileName.normalize('NFC'), newUrl)
  }

  const lookupByFileName = (fileName: string | undefined): string | undefined => {
    if (!fileName) return undefined
    return urlMap.get(fileName) ?? normalizedUrlMap.get(fileName.normalize('NFC'))
  }

  return imageUrls.map((url) => {
    if (typeof url !== 'string') return url
    const trimmed = url.trim()
    if (!trimmed) return url

    // 1. Storage URL から抽出したファイル名での完全一致を優先
    const extractedPath = extractStoragePathFromUrl(trimmed)
    if (extractedPath) {
      const extractedFileName = extractedPath.split('/').pop()
      const matched = lookupByFileName(extractedFileName)
      if (matched) return matched
    }

    // 2. ローカル相対パス (`images/{fileName}`, `./images/{fileName}`, `{fileName}`) の完全一致
    const normalizedRel = trimmed.replace(/\\/g, '/').replace(/^\.\//, '')
    const relFileName = normalizedRel.startsWith('images/')
      ? normalizedRel.slice('images/'.length)
      : normalizedRel
    const directMatch = lookupByFileName(relFileName)
    if (directMatch) return directMatch

    // 3. フォールバック（クエリ除去・デコード後の末尾パスセグメント完全一致のみ許可し、部分一致誤爆を防止）
    const withoutQuery = trimmed.split(/[?#]/, 1)[0] ?? trimmed
    let decodedWithoutQuery = withoutQuery
    try {
      decodedWithoutQuery = decodeURIComponent(withoutQuery)
    } catch {
      // デコード不可な文字列はそのまま扱う
    }
    const tailFileName = decodedWithoutQuery.replace(/\\/g, '/').split('/').pop()
    const tailMatch = lookupByFileName(tailFileName)
    if (tailMatch) return tailMatch

    return url
  })
}

const applyImageUrlMapToRows = (rows: any[], urlMap: Map<string, string>): void => {
  if (!Array.isArray(rows) || urlMap.size === 0) return
  for (const row of rows) {
    if (row?.attribute?.imageUrls && Array.isArray(row.attribute.imageUrls)) {
      row.attribute.imageUrls = updateImageUrls(row.attribute.imageUrls, urlMap)
    }
    if (Array.isArray(row?.tasks)) {
      for (const task of row.tasks) {
        if (task?.attribute?.imageUrls && Array.isArray(task.attribute.imageUrls)) {
          task.attribute.imageUrls = updateImageUrls(task.attribute.imageUrls, urlMap)
        }
      }
    }
  }
}

/**
 * Cloud Storage のオブジェクトをローカル一時ファイルへサイズ上限付きでストリーミングダウンロードする
 */
const downloadStorageFileToTemp = async (
  storageFile: any,
  destPath: string,
  maxBytes: number,
): Promise<void> => {
  const [exists] = await storageFile.exists()
  if (!exists) {
    throw new Error('復元対象ファイルが見つかりませんでした')
  }

  try {
    const [meta] = await storageFile.getMetadata()
    if (meta?.size != null) {
      const declaredSize = Number(meta.size)
      if (!Number.isFinite(declaredSize) || declaredSize <= 0) {
        throw new Error('復元対象ファイルが空です')
      }
      if (declaredSize > maxBytes) {
        throw new Error('復元対象ファイルが許容サイズ上限を超えています')
      }
    }
  } catch (metaErr: any) {
    if (
      metaErr?.message === '復元対象ファイルが空です' ||
      metaErr?.message === '復元対象ファイルが許容サイズ上限を超えています'
    ) {
      throw metaErr
    }
    // メタデータ取得自体が失敗した場合はストリーム計測で検証
  }

  let receivedBytes = 0
  const limiter = new Transform({
    transform(chunk, _encoding, callback) {
      const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk)
      receivedBytes += buf.byteLength
      if (receivedBytes > maxBytes) {
        callback(new Error('復元対象ファイルが許容サイズ上限を超えています'))
        return
      }
      callback(null, buf)
    },
  })

  await pipeline(storageFile.createReadStream(), limiter, fs.createWriteStream(destPath))
  if (receivedBytes === 0) {
    throw new Error('復元対象ファイルが空です')
  }
}

/**
 * ZIP 内の images/ フォルダにある画像ファイルを1件ずつストリーミングで Cloud Storage へ復元し、
 * 「元ファイル名 → 新ダウンロードURL」のマッピングとロールバック用パス一覧を返す
 */
const restoreImagesFromZip = async (
  zipHandle: ValidatedZipFileHandle,
  targetProjectId: string,
  uploadedPaths: string[],
): Promise<Map<string, string>> => {
  const urlMap = new Map<string, string>()
  const imageEntries = zipHandle.entries.filter(
    (e) =>
      e.fileName.startsWith('images/') &&
      !e.fileName.endsWith('/') &&
      e.fileName !== 'images/metadata.json',
  )

  if (imageEntries.length === 0) return urlMap

  const metadataEntry = zipHandle.entries.find((e) => e.fileName === 'images/metadata.json')
  let metadataList: Array<{
    fileName: string
    contentType?: string
    createdAt?: string
  }> = []
  if (metadataEntry) {
    try {
      const metaBuf = await zipHandle.readEntryBuffer(metadataEntry, 2 * 1024 * 1024)
      metadataList = JSON.parse(metaBuf.toString('utf8'))
    } catch {
      // メタデータ読み込み失敗時は拡張子ベースで判定
    }
  }

  const bucket = getStorageBucket()

  for (const entry of imageEntries) {
    const origFileName = entry.fileName.slice('images/'.length)
    if (!isSafeStorageFileName(origFileName)) continue

    const normalizedOrigFileName = origFileName.normalize('NFC')
    const meta = metadataList.find((m) => m.fileName.normalize('NFC') === normalizedOrigFileName)
    const safeContentType = resolveSafeImageMimeType(meta?.contentType, origFileName)
    if (!safeContentType) continue

    const ext = IMAGE_MIME_TO_EXT[safeContentType]
    if (!ext) continue

    const declaredSize = Number(entry.uncompressedSize ?? 0)
    if (declaredSize === 0 || declaredSize > MAX_IMAGE_BYTES) continue

    // 上書き復元時の既存画像保護と安全なロールバックのため、常に新規 UUID で配置する
    const newFileName = `${crypto.randomUUID()}.${ext}`
    const storagePath = `images/${targetProjectId}/${newFileName}`
    const file = bucket.file(storagePath)
    const downloadToken = crypto.randomUUID()

    try {
      const readStream = await zipHandle.openEntryReadStream(entry, MAX_IMAGE_BYTES)
      const writeStream = file.createWriteStream({
        resumable: true,
        metadata: {
          contentType: safeContentType,
          metadata: {
            firebaseStorageDownloadTokens: downloadToken,
          },
        },
      })
      await pipeline(readStream, writeStream)
      uploadedPaths.push(storagePath)
      urlMap.set(origFileName, buildDownloadUrl(bucket.name, storagePath, downloadToken))
    } catch (imgErr) {
      console.warn(`[restoreProject] Failed to restore image ${origFileName}:`, imgErr)
      try {
        await file.delete({ ignoreNotFound: true })
      } catch {
        // ignore
      }
    }
  }

  return urlMap
}

/**
 * 旧形式バックアップ互換: JSON 内に埋め込まれた Base64 Data URL 画像を
 * 同時実行数制限付きで Cloud Storage に復元する
 */
const restoreDataUrlImages = async (
  projectId: string,
  dataUrls: Set<string>,
  uploadedPaths: string[],
): Promise<Map<string, string>> => {
  const urlMap = new Map<string, string>()
  if (dataUrls.size === 0) return urlMap

  const bucket = getStorageBucket()
  const items = Array.from(dataUrls)

  for (let i = 0; i < items.length; i += DATA_URL_UPLOAD_CONCURRENCY) {
    const batch = items.slice(i, i + DATA_URL_UPLOAD_CONCURRENCY)
    await Promise.all(
      batch.map(async (dataUrl) => {
        const commaIndex = dataUrl.indexOf(',')
        if (commaIndex === -1) return

        const metaPart = dataUrl.slice(0, commaIndex)
        const base64Data = dataUrl.slice(commaIndex + 1)
        if (!base64Data) return

        const match = metaPart.match(/^data:([^;,]+)/)
        const rawContentType = match?.[1]?.trim().toLowerCase() || 'image/png'
        const ext = IMAGE_MIME_TO_EXT[rawContentType]
        if (!ext) return

        const buffer = Buffer.from(base64Data, 'base64')
        if (buffer.byteLength === 0 || buffer.byteLength > MAX_IMAGE_BYTES) return

        const fileName = `${crypto.randomUUID()}.${ext}`
        const storagePath = `images/${projectId}/${fileName}`
        const file = bucket.file(storagePath)
        const downloadToken = crypto.randomUUID()

        await file.save(buffer, {
          metadata: {
            contentType: rawContentType,
            metadata: {
              firebaseStorageDownloadTokens: downloadToken,
            },
          },
        })

        uploadedPaths.push(storagePath)
        urlMap.set(dataUrl, buildDownloadUrl(bucket.name, storagePath, downloadToken))
      }),
    )
  }

  return urlMap
}

/**
 * 軽量スナップショット ZIP 内の JSON に含まれる画像 URL を新しい復元先 URL に再マッピングする
 */
const rewriteSnapshotZipImageUrls = (
  snapshotBuffer: Buffer,
  imageUrlMap: Map<string, string>,
): Buffer => {
  const { zip, readEntryBuffer } = openValidatedZip(snapshotBuffer, {
    maxEntries: 10,
    maxSingleEntryBytes: LIGHTWEIGHT_SNAPSHOT_REWRITE_MAX_BYTES,
    maxTotalUncompressedBytes: LIGHTWEIGHT_SNAPSHOT_REWRITE_MAX_BYTES,
  })

  const entries = zip.getEntries()
  const jsonEntry = entries.find((e) => !e.isDirectory && e.entryName.endsWith('.json'))
  if (!jsonEntry) {
    return snapshotBuffer
  }

  const parsed = JSON.parse(readEntryBuffer(jsonEntry).toString('utf8'))
  if (!Array.isArray(parsed?.rows)) {
    return snapshotBuffer
  }

  applyImageUrlMapToRows(parsed.rows, imageUrlMap)

  const newZip = new AdmZip()
  newZip.addFile(jsonEntry.entryName, Buffer.from(JSON.stringify(parsed), 'utf8'))
  return newZip.toBuffer()
}

/**
 * ZIP 内の snapshots/ を Cloud Storage へ復元するヘルパー
 */
const restoreSnapshotsFromZip = async (
  zipHandle: ValidatedZipFileHandle,
  projectId: string,
  imageUrlMap: Map<string, string>,
): Promise<void> => {
  const snapshotEntries = zipHandle.entries.filter(
    (e) =>
      e.fileName.startsWith('snapshots/') &&
      !e.fileName.endsWith('/') &&
      e.fileName.endsWith('.json.zip'),
  )

  if (snapshotEntries.length === 0) return

  const metadataEntry = zipHandle.entries.find((e) => e.fileName === 'snapshots/metadata.json')
  let metadataList: Array<{
    fileName: string
    displayName?: string
    createdAt?: string
  }> = []
  if (metadataEntry) {
    try {
      const metaBuf = await zipHandle.readEntryBuffer(metadataEntry, 2 * 1024 * 1024)
      metadataList = JSON.parse(metaBuf.toString('utf8'))
    } catch {
      // メタデータ読み込み失敗時は空のまま
    }
  }

  const bucket = getStorageBucket()

  for (const entry of snapshotEntries) {
    const snapshotFileName = entry.fileName.slice('snapshots/'.length)
    if (!isSafeStorageFileName(snapshotFileName)) continue

    const storagePath = `snapshots/${projectId}/${snapshotFileName}`
    const file = bucket.file(storagePath)
    const downloadToken = crypto.randomUUID()
    const metadata = metadataList.find((m) => m.fileName === snapshotFileName)

    const customMetadata: Record<string, string> = {
      firebaseStorageDownloadTokens: downloadToken,
    }
    if (metadata?.displayName) {
      customMetadata.displayName = metadata.displayName
    }

    const declaredSize = Number(entry.uncompressedSize ?? 0)
    // 新形式の軽量スナップショットかつ画像URL再マッピングがある場合は、JSON内URLを新URLへ更新して保存
    if (imageUrlMap.size > 0 && declaredSize > 0 && declaredSize <= LIGHTWEIGHT_SNAPSHOT_REWRITE_MAX_BYTES) {
      try {
        const rawBuf = await zipHandle.readEntryBuffer(entry, LIGHTWEIGHT_SNAPSHOT_REWRITE_MAX_BYTES)
        let outputBuf = rawBuf
        try {
          outputBuf = rewriteSnapshotZipImageUrls(rawBuf, imageUrlMap)
        } catch {
          // 書き換え失敗時は元バイナリをそのまま復元
        }
        await file.save(outputBuf, {
          metadata: {
            contentType: 'application/zip',
            metadata: customMetadata,
          },
        })
        continue
      } catch (err) {
        console.warn(`[restoreProject] Failed to rewrite snapshot ${snapshotFileName}:`, err)
        continue
      }
    }

    // 大容量（旧 Base64 埋め込み等）または URL 書き換え不要な場合は直接ストリーミング保存
    const readStream = await zipHandle.openEntryReadStream(entry)
    const writeStream = file.createWriteStream({
      resumable: true,
      metadata: {
        contentType: 'application/zip',
        metadata: customMetadata,
      },
    })
    await pipeline(readStream, writeStream)
  }
}

const restoreProject: RestoreProject = async (data, email, authContext) => {
  if (!email) {
    throw new Error('Permission denied')
  }

  let projectData: any
  let zipHandle: ValidatedZipFileHandle | undefined
  let localTempFilePath: string | undefined
  let tempImportStoragePath: string | undefined
  let shouldPreserveTempImport = false
  const uploadedImagePaths: string[] = []

  try {
    if ('storagePath' in data && data.storagePath) {
      const uid = authContext?.uid
      if (!uid || !isValidTempImportPath(data.storagePath, uid)) {
        throw new Error('Permission denied')
      }
      tempImportStoragePath = data.storagePath
      const bucket = getStorageBucket()
      const storageFile = bucket.file(tempImportStoragePath)
      const isJsonFile = tempImportStoragePath.toLowerCase().endsWith('.json')
      const ext = isJsonFile ? 'json' : 'zip'
      localTempFilePath = path.join(os.tmpdir(), `moguchart-import-${crypto.randomUUID()}.${ext}`)

      await downloadStorageFileToTemp(
        storageFile,
        localTempFilePath,
        isJsonFile ? MAX_ZIP_SINGLE_ENTRY_BYTES : MAX_ZIP_COMPRESSED_BYTES,
      )

      if (isJsonFile) {
        const jsonString = await fs.promises.readFile(localTempFilePath, 'utf8')
        projectData = JSON.parse(jsonString)
      } else {
        zipHandle = await openValidatedZipFile(localTempFilePath)
        const jsonEntry = zipHandle.entries.find(
          (e) =>
            !e.fileName.endsWith('/') &&
            e.fileName.endsWith('.json') &&
            !e.fileName.startsWith('snapshots/') &&
            !e.fileName.startsWith('snapshots\\') &&
            !e.fileName.startsWith('images/') &&
            !e.fileName.startsWith('images\\'),
        )
        if (!jsonEntry) {
          throw new Error('zipファイル内にJSONファイルが見つかりませんでした')
        }
        const jsonBuffer = await zipHandle.readEntryBuffer(jsonEntry)
        projectData = JSON.parse(jsonBuffer.toString('utf8'))
      }
    } else if ('snapshotRef' in data && data.snapshotRef) {
      const { projectId: snapProjectId, snapshotName } = data.snapshotRef
      if (!snapProjectId || !snapshotName) {
        throw new Error('Project ID and Snapshot Name are required')
      }
      assertSafeSnapshotName(snapshotName)
      await checkProjectPermission(snapProjectId, email, 'viewer')

      const bucket = getStorageBucket()
      const snapFile = bucket.file(`snapshots/${snapProjectId}/${snapshotName}.json.zip`)
      localTempFilePath = path.join(os.tmpdir(), `moguchart-snap-${crypto.randomUUID()}.zip`)
      await downloadStorageFileToTemp(snapFile, localTempFilePath, MAX_ZIP_COMPRESSED_BYTES)

      zipHandle = await openValidatedZipFile(localTempFilePath, {
        maxEntries: 10,
      })
      const jsonEntry = zipHandle.entries.find(
        (e) => !e.fileName.endsWith('/') && e.fileName.endsWith('.json'),
      )
      if (!jsonEntry) {
        throw new Error('スナップショットZIP内にJSONファイルが見つかりませんでした')
      }
      const jsonBuffer = await zipHandle.readEntryBuffer(jsonEntry)
      projectData = JSON.parse(jsonBuffer.toString('utf8'))
    } else if ('zipBase64' in data && data.zipBase64) {
      if (
        typeof data.zipBase64 !== 'string' ||
        data.zipBase64.length > Math.ceil(MAX_ZIP_COMPRESSED_BYTES * 1.4)
      ) {
        throw new Error('Zip archive exceeds maximum allowed size')
      }
      const zipBuffer = Buffer.from(data.zipBase64, 'base64')
      localTempFilePath = path.join(os.tmpdir(), `moguchart-b64-${crypto.randomUUID()}.zip`)
      await fs.promises.writeFile(localTempFilePath, zipBuffer)

      zipHandle = await openValidatedZipFile(localTempFilePath)
      const jsonEntry = zipHandle.entries.find(
        (e) =>
          !e.fileName.endsWith('/') &&
          e.fileName.endsWith('.json') &&
          !e.fileName.startsWith('snapshots/') &&
          !e.fileName.startsWith('snapshots\\') &&
          !e.fileName.startsWith('images/') &&
          !e.fileName.startsWith('images\\'),
      )
      if (!jsonEntry) {
        throw new Error('zipファイル内にJSONファイルが見つかりませんでした')
      }
      const jsonBuffer = await zipHandle.readEntryBuffer(jsonEntry)
      projectData = JSON.parse(jsonBuffer.toString('utf8'))
    } else {
      projectData = data
    }

    if (!projectData || !projectData.project || !projectData.rows) {
      throw new Error('復元データの形式が不正です（projectまたはrowsが見つかりません）')
    }

    const { project, rows, force, newId } = {
      ...projectData,
      force: data.force,
      newId: data.newId,
    }

    const { id: oldProjectId, ...projectDataBody } = project
    const isValidUUID = typeof oldProjectId === 'string' && isUUID(oldProjectId)

    // 既存プロジェクトのチェック（UUID形式の場合のみ）
    const existingProject = isValidUUID
      ? await prisma.project.findUnique({
          where: { id: oldProjectId },
        })
      : null

    let isOwnerOfExisting = false
    if (existingProject) {
      try {
        await checkProjectPermission(oldProjectId, email, 'owner')
        isOwnerOfExisting = true
      } catch {
        isOwnerOfExisting = false
      }
    }

    // Storage への書き込みや DB トランザクションに入る前に認可判定・復元先 ID 確定を行う
    let shouldOverwrite = false
    let shouldAppendCopySuffix = false
    let targetProjectId: string

    if (existingProject) {
      if (force) {
        if (!isOwnerOfExisting) {
          throw new Error('Permission denied')
        }
        shouldOverwrite = true
        targetProjectId = oldProjectId
      } else if (newId) {
        targetProjectId = crypto.randomUUID()
        shouldAppendCopySuffix = isOwnerOfExisting
      } else if (isOwnerOfExisting) {
        // フロントエンドからの「上書き／別IDで復元」再試行で同じ一時ファイルを再利用できるよう保持する
        shouldPreserveTempImport = true
        throw new Error('PROJECT_EXISTS')
      } else {
        // 他者のプロジェクトIDと衝突した場合は存在確認オラクルを防ぎつつ新規UUIDを採番
        targetProjectId = crypto.randomUUID()
      }
    } else {
      targetProjectId = isValidUUID ? oldProjectId : crypto.randomUUID()
    }

    // 1. 新形式 ZIP 内の images/ フォルダを先に Cloud Storage へストリーミング復元し、rows 内の URL を置換
    let zipImageUrlMap = new Map<string, string>()
    if (zipHandle) {
      const hasImages = zipHandle.entries.some(
        (e) =>
          e.fileName.startsWith('images/') &&
          !e.fileName.endsWith('/') &&
          e.fileName !== 'images/metadata.json',
      )
      if (hasImages) {
        try {
          zipImageUrlMap = await restoreImagesFromZip(zipHandle, targetProjectId, uploadedImagePaths)
          applyImageUrlMapToRows(rows, zipImageUrlMap)
        } catch (e) {
          console.warn('[restoreProject] Failed to restore images from zip:', e)
        }
      }
    }

    // 2. 旧形式互換: JSON 内に埋め込まれた Base64 Data URL 画像を抽出し Storage へ復元して URL に置換
    const dataUrls = new Set<string>()
    if (Array.isArray(rows)) {
      for (const row of rows) {
        const rowAttr = row.attribute
        if (rowAttr?.imageUrls && Array.isArray(rowAttr.imageUrls)) {
          for (const url of rowAttr.imageUrls) {
            if (typeof url === 'string' && url.startsWith('data:')) {
              dataUrls.add(url)
            }
          }
        }
        if (Array.isArray(row.tasks)) {
          for (const task of row.tasks) {
            const taskAttr = task.attribute
            if (taskAttr?.imageUrls && Array.isArray(taskAttr.imageUrls)) {
              for (const url of taskAttr.imageUrls) {
                if (typeof url === 'string' && url.startsWith('data:')) {
                  dataUrls.add(url)
                }
              }
            }
          }
        }
      }
    }

    if (dataUrls.size > 0) {
      try {
        const dataUrlMap = await restoreDataUrlImages(targetProjectId, dataUrls, uploadedImagePaths)
        for (const row of rows) {
          if (row.attribute?.imageUrls && Array.isArray(row.attribute.imageUrls)) {
            row.attribute.imageUrls = row.attribute.imageUrls.map((u: string) => dataUrlMap.get(u) || u)
          }
          if (Array.isArray(row.tasks)) {
            for (const task of row.tasks) {
              if (task.attribute?.imageUrls && Array.isArray(task.attribute.imageUrls)) {
                task.attribute.imageUrls = task.attribute.imageUrls.map(
                  (u: string) => dataUrlMap.get(u) || u,
                )
              }
            }
          }
        }
      } catch (e) {
        console.warn('[restoreProject] Failed to restore data URL images:', e)
      }
    }

    // 3. DB トランザクション実行（失敗時は今回アップロードした新規画像をロールバック削除）
    let newProjectId: string
    try {
      newProjectId = await prisma.$transaction(
        async (tx) => {
          const commonColumns = getCreateCommonColumns(email)
          const newAuthority = {
            owners: [email],
            editors: [],
            viewers: [],
          }

          let txProjectId: string

          if (shouldOverwrite && existingProject) {
            const preservedAuthority = sanitizeAuthority(existingProject.authority, email)
            await tx.project.update({
              where: { id: oldProjectId },
              data: {
                name: projectDataBody.name,
                start: new Date(projectDataBody.start),
                end: new Date(projectDataBody.end),
                attribute: projectDataBody.attribute ?? {},
                public: existingProject.public,
                authority: preservedAuthority,
                ...getUpdateCommonColumns(email),
              },
            })
            txProjectId = oldProjectId
            await syncProjectMembers(tx, txProjectId, preservedAuthority)

            // 既存データを依存関係の順序で削除
            await tx.comment.deleteMany({
              where: { projectId: txProjectId },
            })
            await tx.comment.deleteMany({
              where: {
                task: { row: { projectId: txProjectId } },
              },
            })
            await tx.comment.deleteMany({
              where: {
                row: { projectId: txProjectId },
              },
            })
            await tx.ganttTask.deleteMany({
              where: { row: { projectId: txProjectId } },
            })
            await tx.ganttRow.deleteMany({
              where: { projectId: txProjectId },
            })
          } else {
            const projectName = shouldAppendCopySuffix
              ? `${projectDataBody.name}のコピー`
              : projectDataBody.name
            const newProject = await tx.project.create({
              data: {
                id: targetProjectId,
                name: projectName,
                start: new Date(projectDataBody.start),
                end: new Date(projectDataBody.end),
                attribute: projectDataBody.attribute ?? {},
                public: false,
                authority: newAuthority,
                ...commonColumns,
              },
            })
            txProjectId = newProject.id
            await syncProjectMembers(tx, txProjectId, newAuthority)
          }

          const taskIdMap = new Map<string, string>()
          const createdTasks: { newId: number; attribute: any }[] = []
          const rowIdMap = new Map<number, number>()
          const createdRowsWithParentId: { newId: number; oldParentId: number; attribute: any }[] = []

          for (const row of rows) {
            const { id: oldRowId, tasks, ...rowData } = row

            const newRow = await tx.ganttRow.create({
              data: {
                projectId: txProjectId,
                name: rowData.name,
                order: rowData.order,
                visible: rowData.visible,
                attribute: rowData.attribute ?? {},
                ...commonColumns,
              },
            })

            rowIdMap.set(oldRowId, newRow.id)
            const oldParentId = (rowData.attribute as any)?.parentId
            if (oldParentId != null) {
              createdRowsWithParentId.push({
                newId: newRow.id,
                oldParentId: Number(oldParentId),
                attribute: rowData.attribute,
              })
            }

            if (Array.isArray(tasks)) {
              for (const task of tasks) {
                const { id: oldTaskId, comments: taskComments, ...taskData } = task

                const newTask = await tx.ganttTask.create({
                  data: {
                    rowId: newRow.id,
                    name: taskData.name,
                    start: new Date(taskData.start),
                    end: new Date(taskData.end),
                    attribute: taskData.attribute ?? {},
                    comments:
                      Array.isArray(taskComments)
                        ? {
                            create: taskComments.map((comment: any) => ({
                              content: comment.content,
                              createdBy: comment.createdBy || email,
                              updatedBy: comment.updatedBy || email,
                              createdAt: comment.createdAt ? new Date(comment.createdAt) : new Date(),
                              updatedAt: comment.updatedAt ? new Date(comment.updatedAt) : new Date(),
                            })),
                          }
                        : undefined,
                    ...commonColumns,
                  },
                })

                taskIdMap.set(String(oldTaskId), String(newTask.id))
                createdTasks.push({ newId: newTask.id, attribute: taskData.attribute })
              }
            }
          }

          // 依存関係の ID 更新
          for (const { newId, attribute } of createdTasks) {
            if (
              attribute &&
              Array.isArray(attribute.dependencies) &&
              attribute.dependencies.length > 0
            ) {
              const newAttribute = updateDependencies(attribute, taskIdMap)

              await tx.ganttTask.update({
                where: { id: newId },
                data: {
                  attribute: newAttribute,
                  ...getUpdateCommonColumns(email),
                },
              })
            }
          }

          // 行の親子関係（parentId）の ID 更新
          for (const { newId, oldParentId, attribute } of createdRowsWithParentId) {
            const newParentId = rowIdMap.get(oldParentId)
            if (newParentId != null) {
              await tx.ganttRow.update({
                where: { id: newId },
                data: {
                  attribute: {
                    ...attribute,
                    parentId: newParentId,
                  },
                  ...getUpdateCommonColumns(email),
                },
              })
            }
          }

          return txProjectId
        },
        { timeout: 60000 },
      )
    } catch (txErr) {
      if (uploadedImagePaths.length > 0) {
        try {
          const bucket = getStorageBucket()
          await Promise.all(
            uploadedImagePaths.map((p) => bucket.file(p).delete({ ignoreNotFound: true })),
          )
        } catch (rollbackErr) {
          console.warn('[restoreProject] Failed to rollback uploaded images:', rollbackErr)
        }
      }
      throw txErr
    }

    // 4. トランザクション完了後にスナップショットを復元
    if (zipHandle && !('snapshotRef' in data && data.snapshotRef)) {
      const hasSnapshots = zipHandle.entries.some(
        (e) =>
          e.fileName.startsWith('snapshots/') &&
          !e.fileName.endsWith('/') &&
          e.fileName.endsWith('.json.zip'),
      )
      if (hasSnapshots) {
        try {
          await restoreSnapshotsFromZip(zipHandle, newProjectId, zipImageUrlMap)
        } catch (e) {
          console.warn('[restoreProject] Failed to restore snapshots:', e)
        }
      }
    }

    await syncProjectAclToFirestore(newProjectId)

    return newProjectId
  } finally {
    if (zipHandle) {
      zipHandle.close()
    }
    if (localTempFilePath) {
      try {
        await fs.promises.unlink(localTempFilePath)
      } catch {
        // ignore
      }
    }
    if (tempImportStoragePath && !shouldPreserveTempImport) {
      try {
        const bucket = getStorageBucket()
        await bucket.file(tempImportStoragePath).delete({ ignoreNotFound: true })
      } catch (cleanupErr) {
        console.warn('[restoreProject] Failed to delete temp import file:', cleanupErr)
      }
    }
  }
}

export default restoreProject
