import {
  GoogleSheetsApiError,
  type CreateSpreadsheetRequest,
  type CreateSpreadsheetResponse,
  type SheetsRequest,
} from './types'

const SHEETS_API_BASE_URL = 'https://sheets.googleapis.com/v4/spreadsheets'

export type FetchLike = (input: RequestInfo | URL, init?: RequestInit) => Promise<Response>

interface GoogleErrorBody {
  error?: {
    code?: number
    message?: string
    status?: string
    errors?: Array<{ reason?: string; message?: string }>
    details?: Array<{ reason?: string; metadata?: Record<string, string> }>
  }
}

async function parseGoogleSheetsApiError(response: Response): Promise<GoogleSheetsApiError> {
  let body: GoogleErrorBody | null = null
  try {
    body = (await response.json()) as GoogleErrorBody
  } catch {
    body = null
  }

  const errObj = body?.error
  const apiStatus = errObj?.status
  const rawMessage = errObj?.message || `Google Sheets API error (HTTP ${response.status})`
  const lowerMessage = rawMessage.toLowerCase()

  const detailReasons = [
    ...(errObj?.errors?.map((e) => e.reason || '') ?? []),
    ...(errObj?.details?.map((d) => d.reason || '') ?? []),
  ]
    .join(' ')
    .toLowerCase()

  const isAuthError = response.status === 401
  const isScopeError =
    response.status === 403 &&
    (detailReasons.includes('insufficient') ||
      detailReasons.includes('access_token_scope_insufficient') ||
      lowerMessage.includes('insufficient') ||
      lowerMessage.includes('scope'))
  const isRateLimit = response.status === 429 || detailReasons.includes('ratelimitexceeded')
  const isLimitError =
    response.status === 400 &&
    (lowerMessage.includes('10000000') ||
      lowerMessage.includes('10,000,000') ||
      lowerMessage.includes('cells') ||
      lowerMessage.includes('columns') ||
      lowerMessage.includes('exceeds the limit'))

  let userMessage = 'Google スプレッドシートの作成に失敗しました。'
  if (isAuthError || isScopeError) {
    userMessage =
      'Google スプレッドシートの作成権限がありません。Google アカウントのアクセス許可を再度行ってください。'
  } else if (response.status === 403 && lowerMessage.includes('api has not been used')) {
    userMessage =
      'Google Sheets API が有効化されていません。管理者にお問い合わせください。'
  } else if (isRateLimit) {
    userMessage =
      'Google Sheets API のリクエスト上限に達しました。しばらく時間を置いてから再度お試しください。'
  } else if (isLimitError) {
    userMessage =
      'データ量が Google スプレッドシートの上限を超えています。プロジェクト期間または表示粒度を調整してください。'
  }

  return new GoogleSheetsApiError({
    message: userMessage,
    status: response.status,
    apiStatus,
    isAuthError,
    isScopeError,
    isRateLimit,
    isLimitError,
  })
}

/**
 * 新規 Google スプレッドシートの枠組みを作成する (spreadsheets.create)
 */
export async function createSpreadsheet(
  accessToken: string,
  body: CreateSpreadsheetRequest,
  fetchFn: FetchLike = fetch,
): Promise<CreateSpreadsheetResponse> {
  const url = `${SHEETS_API_BASE_URL}?fields=spreadsheetId,spreadsheetUrl,sheets.properties`
  const response = await fetchFn(url, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${accessToken}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify(body),
  })

  if (!response.ok) {
    throw await parseGoogleSheetsApiError(response)
  }

  const data = (await response.json()) as Partial<CreateSpreadsheetResponse>
  if (!data.spreadsheetId) {
    throw new GoogleSheetsApiError({
      message: 'スプレッドシート ID の取得に失敗しました。',
      status: response.status,
    })
  }

  return {
    spreadsheetId: data.spreadsheetId,
    spreadsheetUrl:
      data.spreadsheetUrl || `https://docs.google.com/spreadsheets/d/${encodeURIComponent(data.spreadsheetId)}/edit`,
    sheets: data.sheets,
  }
}

/**
 * 既存スプレッドシートへ一括更新リクエストを適用する (spreadsheets.batchUpdate)
 */
export async function batchUpdateSpreadsheet(
  accessToken: string,
  spreadsheetId: string,
  requests: SheetsRequest[],
  fetchFn: FetchLike = fetch,
): Promise<void> {
  if (requests.length === 0) return

  const url = `${SHEETS_API_BASE_URL}/${encodeURIComponent(spreadsheetId)}:batchUpdate`
  const response = await fetchFn(url, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${accessToken}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      requests,
      includeSpreadsheetInResponse: false,
    }),
  })

  if (!response.ok) {
    throw await parseGoogleSheetsApiError(response)
  }
}
