import type { DownloadProjectZip } from '../types/shared.js'
import { getStorageBucket } from './common/commonFunctions.js'
import { buildProjectZipBuffer, sanitizeArchiveBaseName } from './common/streamingZip.js'
import getGanttDataJson from './getGanttDataJson.js'

const downloadProjectZip: DownloadProjectZip = async (projectId, email) => {
  if (!projectId) {
    throw new Error('Project ID is required')
  }

  // ガントチャート情報の取得（権限チェック含む）
  const ganttData = await getGanttDataJson(projectId, email)

  const projectName = ganttData.project?.name || 'project'
  const safeProjectName = sanitizeArchiveBaseName(projectName)
  const bucket = getStorageBucket()

  const zipBuffer = await buildProjectZipBuffer({
    bucket,
    ganttData,
    includeImages: true,
    includeSnapshots: true,
    jsonFileName: `${safeProjectName}.json`,
  })

  // Base64で返す（REST API および後方互換用）
  return zipBuffer.toString('base64')
}

export default downloadProjectZip
