import { onSchedule } from 'firebase-functions/v2/scheduler'
import * as functions from 'firebase-functions/v2'
import { getStorageBucket } from './common/commonFunctions.js'

/** 一時ファイルの保持期間（ミリ秒）: 1時間 */
const TEMP_FILE_TTL_MS = 60 * 60 * 1000

const TEMP_PREFIXES = ['temp/exports/', 'temp/imports/']

/**
 * 定期実行: Cloud Storage 上の期限切れ一時ファイル（エクスポート／インポート用）を一括削除
 *
 * - 1時間ごとに実行
 * - 作成日時（timeCreated）から1時間以上経過した temp/exports/ および temp/imports/ 配下のファイルを削除
 */
export const cleanupTempFiles = onSchedule(
  {
    schedule: 'every 60 minutes',
    region: 'asia-northeast1',
    timeZone: 'Asia/Tokyo',
  },
  async () => {
    const cutoffMs = Date.now() - TEMP_FILE_TTL_MS
    let deletedCount = 0

    try {
      const bucket = getStorageBucket()

      for (const prefix of TEMP_PREFIXES) {
        const [files] = await bucket.getFiles({ prefix })
        const expiredFiles = files.filter((file) => {
          if (file.name.endsWith('/')) return false
          const created = file.metadata?.timeCreated
          if (!created) return false
          const createdMs = Date.parse(created)
          return Number.isFinite(createdMs) && createdMs < cutoffMs
        })

        if (expiredFiles.length > 0) {
          await Promise.all(
            expiredFiles.map((file) =>
              file.delete({ ignoreNotFound: true }).catch((err) => {
                functions.logger.warn(`[cleanupTempFiles] Failed to delete ${file.name}:`, err)
              }),
            ),
          )
          deletedCount += expiredFiles.length
        }
      }

      functions.logger.info(`[cleanupTempFiles] Deleted ${deletedCount} expired temporary files`)
    } catch (err) {
      functions.logger.error('[cleanupTempFiles] Failed:', err)
    }
  },
)
