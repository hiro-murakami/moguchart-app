import { clearGoogleSheetsAccessTokenCache, getGoogleSheetsAccessToken } from './auth'
import { batchUpdateSpreadsheet, createSpreadsheet, type FetchLike } from './client'
import { buildGoogleSpreadsheetPlan, chunkSpreadsheetRequests } from './requestBuilder'
import {
  GoogleSheetsApiError,
  type GoogleSheetsExportOptions,
  type GoogleSheetsExportResult,
} from './types'

export {
  GOOGLE_SHEETS_SCOPE,
  clearGoogleSheetsAccessTokenCache,
  getGoogleSheetsAccessToken,
} from './auth'
export {
  GoogleSheetsApiError,
  GoogleSheetsAuthError,
  GoogleSheetsLimitError,
  type GoogleSheetsExportOptions,
  type GoogleSheetsExportResult,
  type SheetsTimelineScale,
} from './types'
export {
  buildGoogleSpreadsheetPlan,
  chunkSpreadsheetRequests,
  sanitizeSheetsTitle,
} from './requestBuilder'

/**
 * ガントチャートデータを Google Sheets API v4 でネイティブに新規スプレッドシートとして出力する
 */
export async function exportToGoogleSheets(
  options: GoogleSheetsExportOptions,
  deps?: {
    getAccessToken?: (opts?: { forceConsent?: boolean }) => Promise<string>
    fetchFn?: FetchLike
  },
): Promise<GoogleSheetsExportResult> {
  // 1. 先にリクエスト構築・セル数/列数上限バリデーションを実施（上限超過時に不要な認可ポップアップを出さない）
  const plan = buildGoogleSpreadsheetPlan(options)
  const requestChunks = chunkSpreadsheetRequests(plan.updateRequests)

  // 2. OAuth アクセストークンをオンデマンド取得
  const tokenProvider = deps?.getAccessToken ?? getGoogleSheetsAccessToken
  const accessToken = await tokenProvider({ forceConsent: options.forceConsent })

  const fetchFn = deps?.fetchFn ?? fetch

  try {
    // 3. スプレッドシートの枠組みを作成
    const created = await createSpreadsheet(accessToken, plan.createRequest, fetchFn)

    // 4. 値・書式・タイムラインバー・結合・フィルター・条件付き書式をチャンク単位で適用
    for (const chunk of requestChunks) {
      await batchUpdateSpreadsheet(accessToken, created.spreadsheetId, chunk, fetchFn)
    }

    return {
      spreadsheetId: created.spreadsheetId,
      spreadsheetUrl: created.spreadsheetUrl,
      title: plan.title,
    }
  } catch (error) {
    // 認証切れ・スコープ不足の場合はキャッシュを破棄して次回再認可を促す
    if (error instanceof GoogleSheetsApiError && (error.isAuthError || error.isScopeError)) {
      clearGoogleSheetsAccessTokenCache()
    }
    throw error
  }
}
