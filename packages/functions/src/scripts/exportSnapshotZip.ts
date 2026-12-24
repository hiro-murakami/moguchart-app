import crypto from 'node:crypto'
import { pipeline } from 'node:stream/promises'
import type { ExportSnapshotZip } from '../types/shared.js'
import {
  assertSafeSnapshotName,
  checkProjectPermission,
  getStorageBucket,
} from './common/commonFunctions.js'
import { sanitizeArchiveBaseName } from './common/streamingZip.js'

const exportSnapshotZip: ExportSnapshotZip = async (params, email, authContext) => {
  const { projectId, snapshotName, displayName } = params
  if (!projectId || !snapshotName) {
    throw new Error('Project ID and Snapshot Name are required')
  }
  const uid = authContext?.uid
  if (!uid) {
    throw new Error('Permission denied')
  }

  assertSafeSnapshotName(snapshotName)
  await checkProjectPermission(projectId, email, 'viewer')

  const bucket = getStorageBucket()
  const srcPath = `snapshots/${projectId}/${snapshotName}.json.zip`
  const srcFile = bucket.file(srcPath)

  const [exists] = await srcFile.exists()
  if (!exists) {
    throw new Error('Snapshot not found')
  }

  let resolvedDisplayName = displayName?.trim()
  let sizeBytes = 0
  try {
    const [meta] = await srcFile.getMetadata()
    const customMeta = meta?.metadata as Record<string, string> | undefined
    if (!resolvedDisplayName && customMeta?.displayName) {
      resolvedDisplayName = customMeta.displayName
    }
    if (meta?.size != null && Number.isFinite(Number(meta.size))) {
      sizeBytes = Number(meta.size)
    }
  } catch {
    // メタデータ取得失敗時はデフォルト値を使用
  }

  const destPath = `temp/exports/${uid}/${crypto.randomUUID()}.json.zip`
  const destFile = bucket.file(destPath)

  // 元ファイルのダウンロードトークンや customTime を引き継がないようストリームコピーでクリーンな一時ファイルを作成
  const readStream = srcFile.createReadStream()
  const writeStream = destFile.createWriteStream({
    resumable: true,
    metadata: {
      contentType: 'application/zip',
    },
  })

  try {
    await pipeline(readStream, writeStream)
  } catch (err) {
    try {
      await destFile.delete({ ignoreNotFound: true })
    } catch {
      // ignore
    }
    throw err
  }

  const safeBaseName = sanitizeArchiveBaseName(resolvedDisplayName || snapshotName, 'snapshot')

  return {
    storagePath: destPath,
    fileName: `${safeBaseName}.json.zip`,
    sizeBytes,
  }
}

export default exportSnapshotZip
