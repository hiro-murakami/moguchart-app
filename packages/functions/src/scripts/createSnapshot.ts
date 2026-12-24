import dayjs from 'dayjs'
import utc from 'dayjs/plugin/utc.js'
import timezone from 'dayjs/plugin/timezone.js'
import crypto from 'node:crypto'

dayjs.extend(utc)
dayjs.extend(timezone)
import type { CreateSnapshot, ProjectAttribute } from '../types/shared.js'
import { checkProjectPermission, getStorageBucket } from './common/commonFunctions.js'
import { pipeProjectZipToStorage, sanitizeArchiveBaseName } from './common/streamingZip.js'
import getGanttDataJson from './getGanttDataJson.js'

const createSnapshot: CreateSnapshot = async (params, email) => {
  const { projectId, displayName } = params

  if (!projectId) {
    throw new Error('Project ID is required')
  }

  await checkProjectPermission(projectId, email, 'editor')

  // ガントチャート情報の取得（権限チェック含む・軽量JSONのまま保持）
  const ganttData = await getGanttDataJson(projectId, email)

  const projectName = ganttData.project?.name || 'project'
  const safeProjectName = sanitizeArchiveBaseName(projectName)

  // Storageへストリーミングアップロード
  const bucket = getStorageBucket()
  const snapshotId = crypto.randomUUID()
  const storagePath = `snapshots/${projectId}/${snapshotId}.json.zip`
  const file = bucket.file(storagePath)

  const downloadToken = crypto.randomUUID()

  // 表示名: 指定があればトリムして利用、なければ日時のタイムスタンプをデフォルトとする
  const trimmedDisplayName = displayName?.trim()
  const finalDisplayName = trimmedDisplayName || dayjs().tz('Asia/Tokyo').format('YYYYMMDD_HHmmss')

  const customMetadata: Record<string, string> = {
    firebaseStorageDownloadTokens: downloadToken,
    displayName: finalDisplayName,
  }

  // 自動履歴の場合、保持期間に基づいてcustomTimeを設定（GCSライフサイクルで自動削除）
  let customTime: string | undefined
  if (finalDisplayName.startsWith('自動履歴')) {
    const attribute = (ganttData.project?.attribute ?? {}) as ProjectAttribute
    const retentionDays = attribute.historyRetentionDays
    if (retentionDays && retentionDays > 0) {
      customTime = dayjs().add(retentionDays, 'day').toISOString()
    }
  }

  await pipeProjectZipToStorage({
    bucket,
    destFile: file,
    ganttData,
    includeImages: false,
    includeSnapshots: false,
    jsonFileName: `${safeProjectName}_snapshot.json`,
    customMetadata,
    customTime,
  })

  return snapshotId
}

export default createSnapshot
