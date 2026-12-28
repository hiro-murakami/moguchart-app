/**
 * Google Sheets API v4 の型定義およびエクスポートオプション型
 * ※ セキュリティ（数式インジェクション防止）のため ExtendedValue に formulaValue は定義しない
 */

export interface SheetsRgbColor {
  red: number
  green: number
  blue: number
  alpha?: number
}

export interface SheetsColorStyle {
  rgbColor?: SheetsRgbColor
}

export type SheetsBorderStyle =
  | 'STYLE_UNSPECIFIED'
  | 'DOTTED'
  | 'DASHED'
  | 'SOLID'
  | 'SOLID_MEDIUM'
  | 'SOLID_THICK'
  | 'NONE'
  | 'DOUBLE'

export interface SheetsBorder {
  style: SheetsBorderStyle
  colorStyle?: SheetsColorStyle
}

export interface SheetsBorders {
  top?: SheetsBorder
  bottom?: SheetsBorder
  left?: SheetsBorder
  right?: SheetsBorder
}

export type SheetsNumberFormatType = 'TEXT' | 'NUMBER' | 'PERCENT' | 'CURRENCY' | 'DATE' | 'TIME' | 'DATE_TIME' | 'SCIENTIFIC'

export interface SheetsNumberFormat {
  type: SheetsNumberFormatType
  pattern?: string
}

export interface SheetsTextFormat {
  foregroundColorStyle?: SheetsColorStyle
  fontFamily?: string
  fontSize?: number
  bold?: boolean
  italic?: boolean
}

export type SheetsHorizontalAlign = 'LEFT' | 'CENTER' | 'RIGHT'
export type SheetsVerticalAlign = 'TOP' | 'MIDDLE' | 'BOTTOM'
export type SheetsWrapStrategy = 'OVERFLOW_CELL' | 'CLIP' | 'WRAP'

export interface SheetsCellFormat {
  backgroundColorStyle?: SheetsColorStyle
  borders?: SheetsBorders
  horizontalAlignment?: SheetsHorizontalAlign
  verticalAlignment?: SheetsVerticalAlign
  wrapStrategy?: SheetsWrapStrategy
  numberFormat?: SheetsNumberFormat
  textFormat?: SheetsTextFormat
  padding?: {
    top?: number
    right?: number
    bottom?: number
    left?: number
  }
}

/**
 * セルの値定義（formulaValue は数式インジェクション防止のため意図的に除外）
 */
export interface SheetsExtendedValue {
  numberValue?: number
  stringValue?: string
  boolValue?: boolean
}

export interface SheetsCellData {
  userEnteredValue?: SheetsExtendedValue
  userEnteredFormat?: SheetsCellFormat
}

export interface SheetsRowData {
  values: SheetsCellData[]
}

export interface SheetsGridRange {
  sheetId: number
  startRowIndex?: number
  endRowIndex?: number
  startColumnIndex?: number
  endColumnIndex?: number
}

export interface SheetsGridCoordinate {
  sheetId: number
  rowIndex: number
  columnIndex: number
}

export interface SheetsDimensionRange {
  sheetId: number
  dimension: 'ROWS' | 'COLUMNS'
  startIndex: number
  endIndex: number
}

export interface SheetsConditionValue {
  userEnteredValue?: string
}

export interface SheetsBooleanCondition {
  type:
    | 'NUMBER_GREATER'
    | 'NUMBER_GREATER_THAN_EQ'
    | 'NUMBER_LESS'
    | 'NUMBER_LESS_THAN_EQ'
    | 'NUMBER_EQ'
    | 'NUMBER_BETWEEN'
  values?: SheetsConditionValue[]
}

export interface SheetsConditionalFormatRule {
  ranges: SheetsGridRange[]
  booleanRule: {
    condition: SheetsBooleanCondition
    format: SheetsCellFormat
  }
}

export interface SheetsRequest {
  updateCells?: {
    rows: SheetsRowData[]
    fields: string
    start?: SheetsGridCoordinate
    range?: SheetsGridRange
  }
  repeatCell?: {
    range: SheetsGridRange
    cell: SheetsCellData
    fields: string
  }
  updateBorders?: {
    range: SheetsGridRange
    top?: SheetsBorder
    bottom?: SheetsBorder
    left?: SheetsBorder
    right?: SheetsBorder
    innerHorizontal?: SheetsBorder
    innerVertical?: SheetsBorder
  }
  mergeCells?: {
    range: SheetsGridRange
    mergeType: 'MERGE_ALL' | 'MERGE_COLUMNS' | 'MERGE_ROWS'
  }
  updateDimensionProperties?: {
    range: SheetsDimensionRange
    properties: {
      pixelSize: number
    }
    fields: 'pixelSize'
  }
  setBasicFilter?: {
    filter: {
      range: SheetsGridRange
    }
  }
  addConditionalFormatRule?: {
    rule: SheetsConditionalFormatRule
    index: number
  }
}

export interface SheetsGridProperties {
  rowCount: number
  columnCount: number
  frozenRowCount?: number
  frozenColumnCount?: number
  hideGridlines?: boolean
}

export interface SheetsSheetProperties {
  sheetId: number
  title: string
  index?: number
  gridProperties: SheetsGridProperties
}

export interface CreateSpreadsheetRequest {
  properties: {
    title: string
    locale: string
    timeZone: string
  }
  sheets: Array<{
    properties: SheetsSheetProperties
  }>
}

export interface CreateSpreadsheetResponse {
  spreadsheetId: string
  spreadsheetUrl: string
  sheets?: Array<{
    properties?: {
      sheetId?: number
      title?: string
    }
  }>
}

export type SheetsTimelineScale = 'hour' | 'day' | 'week' | 'month'

export type SheetsHolidayCheckerResult =
  | boolean
  | {
      name?: string
      color?: string
      backgroundColor?: string
    }
  | null
  | undefined

export type SheetsHolidayChecker = (date: Date) => SheetsHolidayCheckerResult

export interface GoogleSheetsExportOptions {
  /** プロジェクト名（スプレッドシートタイトルおよびシート名のベース） */
  projectName: string
  /** エクスポート対象の行配列（フィルタ適用後データ） */
  rows: any[]
  /** タイムラインの粒度 */
  timelineScale: SheetsTimelineScale
  /** スナップ単位（分） */
  snapDurationMinutes?: number
  /** 画面上の基準カレンダー列幅（px） */
  baseCalendarPx?: number
  /** タイムライン表示開始日 */
  startDate?: Date
  /** タイムライン表示終了日 */
  endDate?: Date
  /** 祝祭日・カスタム定休日判定関数 */
  isHoliday?: SheetsHolidayChecker
  /** 土日を含めるか（デフォルト: true） */
  includeWeekends?: boolean
  /** 本日ハイライトを行うか（デフォルト: true） */
  highlightToday?: boolean
  /** ヘッダー・標準バーのテーマカラー（HEX） */
  themeColor?: string
  /** 祝祭日・日曜日背景色（HEX） */
  holidayColor?: string
  /** 工程表シートで固定する左端列数（未指定時は全テーブル列を固定） */
  frozenColumns?: number
  /** ユーザーID/メールアドレスを表示名に変換する関数 */
  resolveUserDisplayName?: (identifier: string) => string
  /** 認可画面を強制再表示するか（権限不足リトライ時など） */
  forceConsent?: boolean
  /** 現在日時（テスト用DI） */
  now?: Date
}

export interface GoogleSheetsExportResult {
  spreadsheetId: string
  spreadsheetUrl: string
  title: string
}

export type GoogleSheetsAuthErrorCode =
  | 'not-authenticated'
  | 'anonymous-user'
  | 'not-google-user'
  | 'cancelled'
  | 'popup-blocked'
  | 'user-mismatch'
  | 'missing-token'
  | 'unknown'

export class GoogleSheetsAuthError extends Error {
  readonly code: GoogleSheetsAuthErrorCode
  readonly userEmail?: string

  constructor(code: GoogleSheetsAuthErrorCode, message: string, userEmail?: string) {
    super(message)
    this.name = 'GoogleSheetsAuthError'
    this.code = code
    this.userEmail = userEmail
  }
}

export class GoogleSheetsApiError extends Error {
  readonly status: number
  readonly apiStatus?: string
  readonly isAuthError: boolean
  readonly isScopeError: boolean
  readonly isRateLimit: boolean
  readonly isLimitError: boolean

  constructor(params: {
    message: string
    status: number
    apiStatus?: string
    isAuthError?: boolean
    isScopeError?: boolean
    isRateLimit?: boolean
    isLimitError?: boolean
  }) {
    super(params.message)
    this.name = 'GoogleSheetsApiError'
    this.status = params.status
    this.apiStatus = params.apiStatus
    this.isAuthError = Boolean(params.isAuthError)
    this.isScopeError = Boolean(params.isScopeError)
    this.isRateLimit = Boolean(params.isRateLimit)
    this.isLimitError = Boolean(params.isLimitError)
  }
}

export class GoogleSheetsLimitError extends Error {
  readonly totalCells: number
  readonly totalColumns: number

  constructor(message: string, totalCells: number, totalColumns: number) {
    super(message)
    this.name = 'GoogleSheetsLimitError'
    this.totalCells = totalCells
    this.totalColumns = totalColumns
  }
}
