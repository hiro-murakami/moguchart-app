import crypto from 'node:crypto'
import type { ExportProjectZip } from '../types/shared.js'
import { getStorageBucket } from './common/commonFunctions.js'
import { pipeProjectZipToStorage, sanitizeArchiveBaseName } from './common/streamingZip.js'
import getGanttDataJson from './getGanttDataJson.js'

const exportProjectZip: ExportProjectZip = async (projectId, email, authContext) => {
  if (!projectId) {
    throw new Error('Project ID is required')
  }
  const uid = authContext?.uid
  if (!uid) {
    throw new Error('Permission denied')
  }

  // ガントチャート情報の取得（権限チェック含む）
  const ganttData = await getGanttDataJson(projectId, email)

  const projectName = ganttData.project?.name || 'project'
  const safeProjectName = sanitizeArchiveBaseName(projectName)
  const bucket = getStorageBucket()

  const storagePath = `temp/exports/${uid}/${crypto.randomUUID()}.json.zip`
  const destFile = bucket.file(storagePath)

  const sizeBytes = await pipeProjectZipToStorage({
    bucket,
    destFile,
    ganttData,
    includeImages: true,
    includeSnapshots: true,
    jsonFileName: `${safeProjectName}.json`,
  })

  return {
    storagePath,
    fileName: `${safeProjectName}.json.zip`,
    sizeBytes,
  }
}

export default exportProjectZip
