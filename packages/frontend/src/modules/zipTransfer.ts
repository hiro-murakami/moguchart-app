import { getBlob, ref as storageRef, uploadBytesResumable } from 'firebase/storage'
import { auth, storage } from '@/firebase'
import { deleteTempExport } from '@/modules/scripts'

export const MAX_IMPORT_FILE_BYTES = 200 * 1024 * 1024 // 200MB

/**
 * Cloud Storage の一時エクスポートファイルを Firebase Storage SDK (認証・Storage Rules 強制) で取得し、
 * ブラウザへファイル保存後、一時ファイルをベストエフォートで即時削除する
 */
export const downloadBlobFromStorage = async (
  storagePath: string,
  fileName: string,
): Promise<void> => {
  try {
    const fileRef = storageRef(storage, storagePath)
    const blob = await getBlob(fileRef)
    const url = URL.createObjectURL(blob)
    const a = document.createElement('a')
    a.href = url
    a.download = fileName
    document.body.appendChild(a)
    a.click()
    document.body.removeChild(a)
    URL.revokeObjectURL(url)
  } finally {
    deleteTempExport(storagePath).catch((err) => {
      console.warn('[zipTransfer] Failed to clean up temporary export file:', err)
    })
  }
}

/**
 * バックアップ復元用ファイル（ZIP / JSON）を Cloud Storage の一時インポート領域
 * (`temp/imports/{uid}/{uuid}.{zip|json}`) へ直接アップロードし、ストレージパスを返す
 */
export const uploadRestoreFileToStorage = async (
  file: File,
  onProgress?: (percent: number) => void,
): Promise<string> => {
  const uid = auth.currentUser?.uid
  if (!uid) {
    throw new Error('ログインが必要です')
  }

  const lowerName = file.name.toLowerCase()
  const isZip = lowerName.endsWith('.zip')
  const isJson = lowerName.endsWith('.json')
  if (!isZip && !isJson) {
    throw new Error('ZIP または JSON ファイルのみ復元できます')
  }

  if (file.size === 0) {
    throw new Error('ファイルが空です')
  }
  if (file.size >= MAX_IMPORT_FILE_BYTES) {
    throw new Error('ファイルサイズが上限（200MB）を超えています')
  }

  const ext = isZip ? 'zip' : 'json'
  const storagePath = `temp/imports/${uid}/${crypto.randomUUID()}.${ext}`
  const fileRef = storageRef(storage, storagePath)

  await new Promise<void>((resolve, reject) => {
    const uploadTask = uploadBytesResumable(fileRef, file, {
      contentType: isZip ? 'application/zip' : 'application/json',
    })
    uploadTask.on(
      'state_changed',
      (snapshot) => {
        if (onProgress && snapshot.totalBytes > 0) {
          onProgress(Math.round((snapshot.bytesTransferred / snapshot.totalBytes) * 100))
        }
      },
      (error) => reject(error),
      () => resolve(),
    )
  })

  return storagePath
}
