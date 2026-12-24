import type { DeleteTempExport } from '../types/shared.js'
import { getStorageBucket } from './common/commonFunctions.js'

const EXPORT_FILE_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.json\.zip$/i
const IMPORT_FILE_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.(zip|json)$/i

const isOwnedTempPath = (storagePath: string, uid: string): boolean => {
  if (!storagePath || !uid) return false
  const exportPrefix = `temp/exports/${uid}/`
  if (storagePath.startsWith(exportPrefix)) {
    return EXPORT_FILE_REGEX.test(storagePath.slice(exportPrefix.length))
  }
  const importPrefix = `temp/imports/${uid}/`
  if (storagePath.startsWith(importPrefix)) {
    return IMPORT_FILE_REGEX.test(storagePath.slice(importPrefix.length))
  }
  return false
}

const deleteTempExport: DeleteTempExport = async (storagePath, _email, authContext) => {
  const uid = authContext?.uid
  if (!uid) {
    throw new Error('Permission denied')
  }
  if (!isOwnedTempPath(storagePath, uid)) {
    throw new Error('Invalid temporary storage path')
  }

  const bucket = getStorageBucket()
  await bucket.file(storagePath).delete({ ignoreNotFound: true })
}

export default deleteTempExport
