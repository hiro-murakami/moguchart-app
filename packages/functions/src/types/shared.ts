// フロントエンドと共有する型定義
// 注意: ここにはバックエンド固有のライブラリ(firebase-admin等)をimportしないでください。

/** バージョン */
export const VERSION = '1.12.0'

/** Cloud Functions の呼び出しパラメータ */
export interface FunctionParam {
  /** 呼び出す関数名 */
  name: string
  /** 関数に渡すパラメータ */
  param: Object
}

/** Cloud Functions の呼び出し結果 */
export interface FunctionResult {
  /** 処理結果のステータス */
  status: 'succeeded' | 'failed'
  /** エラーメッセージなどの補足情報 */
  message?: string
  /** レスポンスデータ */
  data?: any
  /** サーバーのバージョン */
  version?: string
}

/** 利用可能な Cloud Functions の関数名一覧 */
export type FunctionName =
  | 'selectProjects'
  | 'selectProject'
  | 'selectGanttChart'
  | 'selectGanttRows'
  | 'upsertGanttTasks'
  | 'upsertGanttRow'
  | 'deleteProject'
  | 'deleteGanttRow'
  | 'deleteGanttTask'
  | 'updateGanttRowOrder'
  | 'upsertProject'
  | 'duplicateProject'
  | 'selectUser'
  | 'selectProjectUsers'
  | 'selectCollaborators'
  | 'upsertUser'
  | 'getGanttDataJson'
  | 'downloadProjectZip'
  | 'exportProjectZip'
  | 'exportSnapshotZip'
  | 'deleteTempExport'
  | 'restoreProject'
  | 'selectTaskComments'
  | 'upsertTaskComment'
  | 'deleteTaskComment'
  | 'selectComments'
  | 'upsertComment'
  | 'deleteComment'
  | 'createSnapshot'
  | 'loadSnapshot'
  | 'listSnapshots'
  | 'getSnapshotDownloadUrl'
  | 'deleteSnapshot'
  | 'updateSnapshot'
  | 'deleteProjectImages'

/** ユーザーの権限ロール */
export type Role = 'owner' | 'editor' | 'viewer'

/** 線の種類 */
export type BorderType = 'solid_thin' | 'solid_thick' | 'dashed_thin' | 'dashed_thick' | 'dotted_thin' | 'dotted_thick'

/** タスクバーの配色パレット */
export type ColorPalette = {
  /** パレット名 */
  name?: string
  /** テキスト色 */
  color: string
  /** 背景色 */
  backgroundColor: string
  /** 背景パターン（ストライプ等） */
  pattern?: {
    /** パターンの種類 */
    type: string
    /** パターンの色 */
    color: string
  }
  /** 枠線の種類 */
  borderType?: BorderType
  /** 枠線の色 */
  borderColor?: string
}

/** 共通カラーパレット (16色固定) */
export const DEFAULT_COLOR_PALETTES: ColorPalette[] = [
  { name: 'Black', color: '#ffffff', backgroundColor: '#000000' }, // Black
  { name: 'Red', color: '#ffffff', backgroundColor: '#ef5350' }, // Red 400
  { name: 'Pink', color: '#ffffff', backgroundColor: '#ec407a' }, // Pink 400
  { name: 'Purple', color: '#ffffff', backgroundColor: '#ab47bc' }, // Purple 400
  { name: 'Deep Purple', color: '#ffffff', backgroundColor: '#7e57c2' }, // Deep Purple 400
  { name: 'Indigo', color: '#ffffff', backgroundColor: '#5c6bc0' }, // Indigo 400
  { name: 'Blue', color: '#ffffff', backgroundColor: '#42a5f5' }, // Blue 400
  { name: 'Light Blue', color: '#000000', backgroundColor: '#29b6f6' }, // Light Blue 400
  { name: 'Cyan', color: '#000000', backgroundColor: '#26c6da' }, // Cyan 400
  { name: 'Teal', color: '#ffffff', backgroundColor: '#26a69a' }, // Teal 400
  { name: 'Green', color: '#000000', backgroundColor: '#66bb6a' }, // Green 400
  { name: 'Light Green', color: '#000000', backgroundColor: '#9ccc65' }, // Light Green 400
  { name: 'Lime', color: '#000000', backgroundColor: '#d4e157' }, // Lime 400
  { name: 'Yellow', color: '#000000', backgroundColor: '#ffee58' }, // Yellow 400
  { name: 'Orange', color: '#000000', backgroundColor: '#ffa726' }, // Orange 400
  { name: 'Brown', color: '#ffffff', backgroundColor: '#8d6e63' }, // Brown 400
]

export type Label = {
  /** ラベル名 */
  name: string
  /** カラーコード */
  color: string
}

/** プロジェクトに付与するタグ */
export type ProjectTag = {
  /** タグ名 */
  name: string
  /** カラーコード */
  color: string
}

/** プロジェクトごとの設定 */
export type ProjectSettings = {
  /** ズームレベル（1日あたりのpx数）: 日単位表示時に使用 */
  pxPerDay?: number
  /** 基準カレンダー幅（1日あたりのpx数）: 日単位表示時に使用（倍率100%基準） */
  basePxPerDay?: number
  /** ズームレベル（1月あたりのpx数）: 月単位表示時に使用 */
  pxPerMonth?: number
  /** 基準カレンダー幅（1月あたりのpx数）: 月単位表示時に使用（倍率100%基準） */
  basePxPerMonth?: number
  /** ズームレベル（1時間あたりのpx数）: 時間単位表示時に使用 */
  pxPerHour?: number
  /** 基準カレンダー幅（1時間あたりのpx数）: 時間単位表示時に使用（倍率100%基準） */
  basePxPerHour?: number
  /** 選択されたラベル（フィルタリング用） */
  selectedLabels?: string[]
  /** 非表示行を表示するかどうか */
  showHiddenRows?: boolean
  /** 行ヘッダーの幅 */
  rowHeaderWidth?: number
  /** 基準行ヘッダーの幅 (px)（倍率100%基準） */
  baseRowHeaderWidth?: number
  /** 表示倍率 (%) */
  zoomPercent?: number
  /** ガントバーの高さ (px) */
  barHeight?: number
  /** 基準ガントバーの高さ (px)（倍率100%基準） */
  baseBarHeight?: number
  /** コメントサイドバーの開閉状態 */
  commentSidebarOpen?: boolean
  /** コメントサイドバーの幅 (px) */
  commentSidebarWidth?: number
  /** 現在時刻線の表示可否フラグ */
  showCurrentTimeLine?: boolean
  /** 読み取り専用モードフラグ */
  readonlyMode?: boolean
  /** ガントバーの影の段階（none/small/medium/large） */
  barShadowLevel?: 'none' | 'small' | 'medium' | 'large'
  /** クリティカルパスを表示するかどうか */
  showCriticalPath?: boolean
  /** サマリータスク（自動集計バー）を表示するかどうか */
  showSummaryTasks?: boolean
  /** デッドライン（期限マーカー）を表示するかどうか */
  showDeadlines?: boolean
  /** タイムライン期間ハイライト（Time Ranges）を表示するかどうか */
  showTimeRanges?: boolean
  /** イナズマ線（進捗線 / Progress Line）を表示するかどうか */
  showProgressLine?: boolean
  /** イナズマ線の基準日（'YYYY-MM-DD'。空または未指定時は当日） */
  progressLineBaseDate?: string
  /** フロート／スラック（余裕日数バー）を表示するかどうか */
  showFloat?: boolean
  /** フロート表示モード（'total' | 'free' | 'both'） */
  floatMode?: FloatDisplayMode
  /** フロートバー終端の余裕日数ラベルを表示するかどうか */
  showFloatLabel?: boolean
  /** ミニマップ（全体鳥瞰）を表示するかどうか */
  showMinimap?: boolean
  /** ミニマップの幅 (px) */
  minimapWidth?: number
  /** ミニマップの不透明度 (0.1 〜 1.0) */
  minimapOpacity?: number
  /** ミニマップが最小化（折りたたみ）されているかどうか */
  minimapCollapsed?: boolean
  /** マルチカラムグリッドを表示するかどうか */
  gridEnabled?: boolean
  /** マルチカラムグリッドのインライン編集を有効にするかどうか */
  gridEditable?: boolean
  /** マルチカラムグリッドで表示するカラムIDの配列 */
  gridColumns?: string[]
  /** マルチカラムグリッドのカラム表示順序（カラムID配列） */
  gridColumnOrder?: string[]
  /** マルチカラムグリッドの「稼働日」カラム初期追加マイグレーション済みフラグ */
  gridWorkingDaysInitialized?: boolean
  /** マルチカラムグリッドの各カラム幅 (columnId -> px) */
  gridColumnWidths?: Record<string, number>
  /** マルチカラムグリッドの集計フッター行を表示するかどうか */
  gridShowFooter?: boolean
  /** マルチカラムグリッド有効時の行ヘッダー全体幅 (px) */
  gridRowHeaderWidth?: number
  /** マルチカラムグリッド有効時の基準行ヘッダー全体幅 (px)（倍率100%基準） */
  baseGridRowHeaderWidth?: number
  /** カレンダーヘッダーに四半期（Q1〜Q4）を表示するかどうか */
  showQuarters?: boolean
  /** タスクバー上のタスク名ラベル表示位置 ('inside' | 'auto' | 'right') */
  barLabelPosition?: BarLabelPosition
  /** スター付きフラグ */
  starred?: boolean
  /** @deprecated barShadowLevel に移行済み。後方互換のため残存 */
  showBarShadow?: boolean
}

/** タスクバーのタスク名ラベル表示位置 */
export type BarLabelPosition = 'inside' | 'auto' | 'right'

/** フロート／スラックの表示モード */
export type FloatDisplayMode = 'total' | 'free' | 'both'

/** プロジェクトごとのデフォルト表示設定 */
export type ProjectDefaultDisplaySettings = {
  /** 非表示行を表示するかどうか */
  showHiddenRows?: boolean
  /** 現在時刻線の表示可否フラグ */
  showCurrentTimeLine?: boolean
  /** カレンダーヘッダーに四半期（Q1〜Q4）を表示するかどうか */
  showQuarters?: boolean
  /** サマリータスク（自動集計バー）を表示するかどうか */
  showSummaryTasks?: boolean
  /** デッドライン（期限マーカー）を表示するかどうか */
  showDeadlines?: boolean
  /** タイムライン期間ハイライト（Time Ranges）を表示するかどうか */
  showTimeRanges?: boolean
  /** イナズマ線（進捗線 / Progress Line）を表示するかどうか */
  showProgressLine?: boolean
  /** イナズマ線の基準日（'YYYY-MM-DD'。空または未指定時は当日） */
  progressLineBaseDate?: string
  /** フロート／スラック（余裕日数バー）を表示するかどうか */
  showFloat?: boolean
  /** フロート表示モード（'total' | 'free' | 'both'） */
  floatMode?: FloatDisplayMode
  /** フロートバー終端の余裕日数ラベルを表示するかどうか */
  showFloatLabel?: boolean
  /** クリティカルパスを表示するかどうか */
  showCriticalPath?: boolean
  /** ミニマップ（全体鳥瞰）を表示するかどうか */
  showMinimap?: boolean
  /** ミニマップの不透明度 (0.2 〜 1.0) */
  minimapOpacity?: number
  /** マルチカラムグリッドを表示するかどうか */
  gridEnabled?: boolean
  /** マルチカラムグリッドのインライン編集を有効にするかどうか */
  gridEditable?: boolean
  /** マルチカラムグリッドの集計フッター行を表示するかどうか */
  gridShowFooter?: boolean
  /** マルチカラムグリッドで表示するカラムIDの配列 */
  gridColumns?: string[]
  /** マルチカラムグリッドの各カラム幅 (columnId -> px) */
  gridColumnWidths?: Record<string, number>
  /** 表示倍率 (%) */
  zoomPercent?: number
  /** 基準カレンダー幅（1日あたりのpx数）: 日単位表示時に使用 */
  basePxPerDay?: number
  /** 基準カレンダー幅（1月あたりのpx数）: 月単位表示時に使用 */
  basePxPerMonth?: number
  /** 基準カレンダー幅（1時間あたりのpx数）: 時間単位表示時に使用 */
  basePxPerHour?: number
  /** 基準行ヘッダーの幅 (px)（倍率100%基準） */
  baseRowHeaderWidth?: number
  /** 基準ガントバーの高さ (px) */
  baseBarHeight?: number
  /** ガントバーの影の段階（none/small/medium/large） */
  barShadowLevel?: 'none' | 'small' | 'medium' | 'large'
  /** タスクバー上のタスク名ラベル表示位置 ('inside' | 'auto' | 'right') */
  barLabelPosition?: BarLabelPosition
}

/** 会計年度の開始月 (1〜12) */
export type QuarterStartMonth = 1 | 2 | 3 | 4 | 5 | 6 | 7 | 8 | 9 | 10 | 11 | 12

/** チュートリアルのキー一覧 */
export type TutorialKey = 'duplicateBtn' | 'userSetting' | 'displaySetting'

/** ユーザー固有の設定属性 */
export type UserAttribute = {
  /** UIテーマ設定（light / dark / system） */
  theme?: 'light' | 'dark' | 'system'
  /** プロジェクトごとの設定 */
  projectSettings?: Record<string, ProjectSettings>
  /** 最終ログイン日時（ISO 8601形式） */
  lastLoginAt?: string
  /** 完了したチュートリアル */
  tutorialCompleted?: Partial<Record<TutorialKey, boolean>>
  /** プロフィール画像のURL */
  photoURL?: string | null
  /** アプリのバージョン */
  appVersion?: string
  /** 権限設定で過去に入力したことのあるメールアドレスの履歴 */
  authorityInputHistory?: string[]
}

export type NewTaskTemplate = {
  /** タスク名 */
  name: string
  /** タスク期間（日数。マイルストーンの場合は 0） */
  duration: number
  /** タスクの追加属性 */
  attribute: TaskAttribute
}

export type Milestone = {
  /** マイルストーン名 */
  name: string
  /** マイルストーン日時 */
  datetime: string
  /** マイルストーンの色 */
  color: string
}

/** タイムライン期間ハイライト（Time Range / スパン帯）のラベル表示位置 */
export type TimeRangeLabelPosition = 'header' | 'body-top' | 'both' | 'none'

/** タイムライン期間ハイライト（Time Range / スパン帯）の境界線スタイル */
export type TimeRangeBorderStyle = 'solid' | 'dashed' | 'none'

/** タイムライン期間ハイライト（Time Range / スパン帯）の背景パターン */
export type TimeRangePattern = 'none' | 'hatched'

/** タイムライン期間ハイライト（Time Range / スパン帯）定義 */
export type TimeRange = {
  /** 一意な識別子（任意） */
  id?: string
  /** 帯に表示する名称（例: スプリント1、リリースフリーズ） */
  name: string
  /** 開始日/月/日時（daily: 'YYYY-MM-DD', monthly: 'YYYY-MM', hourly: 'YYYY-MM-DDTHH:mm'） */
  start: string
  /** 終了日/月/日時（包含的表現） */
  end: string
  /** ベース色（HEXカラー等） */
  color: string
  /** 左右境界線のスタイル（デフォルト: 'dashed'） */
  borderStyle?: TimeRangeBorderStyle
  /** 背景パターン（デフォルト: 'none'） */
  pattern?: TimeRangePattern
  /** ラベル表示位置（デフォルト: 'header'） */
  labelPosition?: TimeRangeLabelPosition
}

/** カスタム定休日・休日定義 */
export type CustomNonWorkingDate = {
  /** 開始日 ('YYYY-MM-DD') */
  start: string
  /** 終了日（包含、'YYYY-MM-DD'。単一日指定の場合は start と同日または省略可） */
  end?: string
  /** 休日の名称（任意） */
  name?: string
  /** カレンダー・行背景のカスタム背景色（CSSカラー文字列・任意。未指定時は標準の休日色） */
  color?: string
}

/** プロジェクトの表示粒度 */
export type ProjectGranularity = 'daily' | 'monthly' | 'hourly'

/**
 * 依存関係の種別
 * - 'FS': Finish-to-Start（先行タスク終了後に後続タスク開始、デフォルト）
 * - 'SS': Start-to-Start（先行タスク開始と同時に後続タスク開始）
 * - 'FF': Finish-to-Finish（先行タスク終了と同時に後続タスク終了）
 * - 'SF': Start-to-Finish（先行タスク開始後に後続タスク終了）
 */
export type DependencyType = 'FS' | 'SS' | 'FF' | 'SF'

/** 拡張された依存関係リンク定義 */
export type TaskDependencyLink = {
  /** 先行タスク（依存元）のID */
  taskId: string
  /** 依存関係の種別 (デフォルト: 'FS') */
  type?: DependencyType
  /** ラグ（遅延）またはリード（前倒し）期間（分単位、デフォルト: 0） */
  lag?: number
}

/** タスクの依存関係指定（タスクID文字列、または詳細オブジェクト） */
export type TaskDependency = string | TaskDependencyLink

/**
 * 自動スケジューリングの制約モード
 * - 'push-only': 依存制約に違反（逆転）する場合のみ後続タスクを後ろへ押し出す（デフォルト）
 * - 'strict': 先行タスクの移動量・ラグに合わせて後続タスクを常に厳密に追従させる
 */
export type AutoScheduleMode = 'push-only' | 'strict'

/**
 * 自動スケジューリングの稼働日（休日除外）計算モード
 * - 'calendar': カレンダー通り（土日・祝日を含めて計算、デフォルト）
 * - 'weekends': 営業日ベース（土日を非営業日として除外）
 * - 'weekends-holidays': 営業日ベース（土日および祝日を非営業日として除外）
 */
export type AutoScheduleCalendarMode = 'calendar' | 'weekends' | 'weekends-holidays'

/** プロジェクトの追加属性 */
export type ProjectAttribute = {
  /** プロジェクトの説明 */
  description?: string
  /** プロジェクトに付与するタグ一覧 */
  tags?: ProjectTag[]
  /** プロジェクトで使用可能なカラーパレット一覧 */
  colorPalettes?: ColorPalette[]
  /** プロジェクトで使用可能なラベル一覧 */
  labels?: Label[]
  /** 新規タスクテンプレート一覧 */
  newTaskTemplates?: NewTaskTemplate[]
  /** 変更履歴の自動保存インターバル（分）。0またはundefinedの場合は無効。 */
  historyIntervalMinutes?: number
  /** 自動履歴の保持期間（日）。0またはundefinedの場合は無期限。 */
  historyRetentionDays?: number
  /** マイルストーン一覧 */
  milestones?: Milestone[]
  /** タイムライン期間ハイライト（Time Ranges / スパン帯）一覧 */
  timeRanges?: TimeRange[]
  /** アーカイブ済みフラグ */
  archived?: boolean
  /** アーカイブ日時（ISO 8601形式） */
  archivedAt?: string
  /**
   * チャートの表示粒度（作成時に決定し、変更不可）
   * 'daily': 日単位表示（デフォルト）
   * 'monthly': 月単位表示
   * 'hourly': 時間単位表示
   */
  granularity?: ProjectGranularity
  /**
   * スナップ単位（分）。hourlyモード時に有効。
   * 60: 60分（デフォルト） / 30: 30分 / 15: 15分 / 6: 6分
   */
  snapDurationMinutes?: number
  /**
   * 行の入れ替えを禁止するかどうか（trueの場合、ドラッグ＆ドロップによる行の並び替えを無効化）
   */
  disableRowReorder?: boolean
  /**
   * タスクの移動を横方向に限定するかどうか（trueの場合、ドラッグ＆ドロップによるタスクの行間移動を無効化）
   */
  disableCrossRowMove?: boolean
  /**
   * 進捗率管理を行うかどうか（trueの場合、進捗バー・ラベル・ハンドル等の進捗管理機能を有効化）
   */
  enableProgress?: boolean
  /**
   * タスクテンプレートを表示するかどうか（trueの場合、画面右側にタスクテンプレートサイドバーを表示）
   */
  showTaskTemplates?: boolean
  /**
   * サマリータスク（自動集計バー）の既定色 (CSSカラー文字列、未指定時は #334155)
   */
  summaryTaskColor?: string
  /**
   * 自動スケジューリングを行うかどうか（trueの場合、先行タスクの変更時に後続タスクを自動連動）
   */
  autoSchedule?: boolean
  /**
   * 自動スケジューリングの制約モード（'push-only' | 'strict'、未指定時は 'push-only'）
   */
  autoScheduleMode?: AutoScheduleMode
  /**
   * 自動スケジューリングの稼働日（休日除外）計算モード（'calendar' | 'weekends' | 'weekends-holidays'、未指定時は 'calendar'）
   */
  autoScheduleCalendarMode?: AutoScheduleCalendarMode
  /**
   * 非営業日（定休日）とする曜日の配列（0=日曜, 1=月曜, ..., 6=土曜。未指定時は [0, 6]）
   */
  nonWorkingDays?: number[]
  /**
   * カスタム定休日・休日（特定日・期間）の配列
   */
  nonWorkingDates?: CustomNonWorkingDate[]
  /**
   * タスクのドラッグ移動時に稼働日数を維持するかどうか（trueの場合、休日を跨いでも稼働日数が変わらないよう終了日を自動調整）
   */
  preserveWorkingDaysOnDrag?: boolean
  /**
   * 四半期（Q1〜Q4）表示時の会計年度の開始月（1=1月始まり/暦年, 4=4月始まり/日本年度 等、未指定時は 1）
   */
  quarterStartMonth?: QuarterStartMonth
  /**
   * タスクをカレンダー左右端へ移動・編集した際にプロジェクト期間（開始日・終了日）を自動拡張するかどうか
   */
  autoExtendCalendar?: boolean
  /**
   * プロジェクトのデフォルト表示設定（ユーザー固有設定が未設定の場合の初期値）
   */
  defaultDisplaySettings?: ProjectDefaultDisplaySettings
}

/** マーカーの種類 */
export type MarkerTypeValue = 'triangle-up' | 'triangle-down' | 'triangle-left' | 'triangle-right' | 'diamond' | 'square'

/** マーカーのアンカー位置 */
export type AnchorTypeValue = 'start' | 'end' | 'center'

/** マーカーのフォントサイズ */
export type MarkerFontSizeValue = 'xs' | 'sm' | 'md' | 'lg' | 'xl'

/** マーカーの属性（行の attribute JSON に格納） */
export type MarkerAttribute = {
  /** マーカーの一意なID */
  id: string
  /** マーカーの表示名 */
  name?: string
  /** マーカーの日時（ISO 8601形式） */
  date: string
  /** マーカーのアンカー位置 */
  anchor?: AnchorTypeValue
  /** マーカーの種類 */
  type: MarkerTypeValue
  /** マーカーの色 (CSS color string) */
  color?: string
  /** マーカーのラベルのフォントサイズ ('xs'=極小, 'sm'=小, 'md'=中, 'lg'=大, 'xl'=特大) */
  fontSize?: MarkerFontSizeValue
}

/** 行（グループ）の追加属性 */
export type RowAttribute = {
  /** 行の説明 */
  description?: string
  /** 行に適用するラベル */
  labels?: Label[]
  /** 行に設定されたマーカー */
  markers?: MarkerAttribute[]
  /** 行ヘッダーに表示する画像のURL配列 */
  imageUrls?: string[]
  /** 親行ID (WBS階層用。nullまたは未設定時はルート行) */
  parentId?: number | null
  /** 折りたたみ状態 (true: 配下の子行を折りたたむ, false: 展開) */
  collapsed?: boolean
  /** サマリー行（グループ行）かどうか */
  isSummary?: boolean
  /** サマリータスクバーのカスタム色 (CSSカラー文字列) */
  summaryColor?: string
}

/**
 * タスクのスケジュール制約タイプ
 * - 'SNET': Start No Earlier Than（指定日以降に開始）
 * - 'FNLT': Finish No Later Than（指定日までに終了）
 */
export type TaskConstraintType = 'SNET' | 'FNLT'

/** タスクの追加属性 */
export type TaskAttribute = {
  /** タスク種別（'task': 通常タスク, 'milestone': マイルストーン。未指定時は 'task'） */
  type?: 'task' | 'milestone'
  /** タスクの説明 */
  description?: string
  /** タスクバーに適用するカラーパレット */
  colorPalette?: ColorPalette
  /** タスクに適用するラベル */
  labels?: Label[]
  /** タスクのロック状態（trueの場合、移動・リサイズ・削除が不可） */
  lock?: boolean
  /** タスクの進捗率（0〜100） */
  progress?: number
  /** 担当者のメールアドレス配列 */
  assignees?: string[]
  /** 依存タスクのIDまたは依存リンク定義の配列 */
  dependencies?: TaskDependency[]
  /** タスクバーに表示する画像のURL配列 */
  imageUrls?: string[]
  /** タスクの期限（デッドライン）日時 */
  deadline?: string
  /** スケジュール制約タイプ ('SNET' | 'FNLT') */
  constraintType?: TaskConstraintType
  /** スケジュール制約の基準日時 */
  constraintDate?: string
}

/** フロントエンドの編集用：行データ */
export interface EditingRowData {
  id: number
  name: string
  description?: string
  labels?: Label[]
  imageUrls?: string[]
  /** サマリータスクバーのカスタム色 (CSSカラー文字列) */
  summaryColor?: string
}

/** フロントエンドの編集用：タスクデータ */
export interface EditingTaskData {
  id: string
  rowId: string
  name: string
  start: string
  end: string
  /** タスク種別（'task': 通常タスク, 'milestone': マイルストーン。未指定時は 'task'） */
  type?: 'task' | 'milestone'
  description?: string
  colorPalette?: ColorPalette
  labels?: Label[]
  /** タスクのロック状態（trueの場合、移動・リサイズ・削除が不可） */
  lock?: boolean
  /** タスクの進捗率（0〜100） */
  progress?: number
  /** 担当者のメールアドレス配列 */
  assignees?: string[]
  /** 依存タスクのIDまたは依存リンク定義の配列 */
  dependencies?: TaskDependency[]
  /** タスクバーに表示する画像のURL配列 */
  imageUrls?: string[]
  /** タスクの期限（デッドライン）日時 */
  deadline?: string
  /** スケジュール制約タイプ ('SNET' | 'FNLT') */
  constraintType?: TaskConstraintType
  /** スケジュール制約の基準日時 */
  constraintDate?: string
}

/** 簡易的な行情報（ドロップダウン選択用など） */
export interface SimpleRowData {
  id: string | number
  name: string
  tasks?: { id: string | number; name?: string; type?: string }[]
}

/** プロジェクトのアクセス権限管理 */
export type Authority = {
  /** オーナー権限を持つユーザーのメールアドレス一覧 */
  owners?: string[]
  /** 編集権限を持つユーザーのメールアドレス一覧 */
  editors?: string[]
  /** 閲覧権限を持つユーザーのメールアドレス一覧 */
  viewers?: string[]
}

/** ユーザー情報 */
export interface User {
  /** ユーザーID（Firebase Auth UID） */
  id: string
  /** メールアドレス */
  email?: string
  /** 表示名 */
  displayName?: string
  /** ユーザー固有の設定 */
  attribute: UserAttribute
}

/** プロジェクト情報 */
export interface Project {
  /** プロジェクトID */
  id: string
  /** プロジェクト名 */
  name: string
  /** プロジェクト開始日（YYYY-MM-DD形式） */
  start: string
  /** プロジェクト終了日（YYYY-MM-DD形式） */
  end: string
  /** プロジェクトの追加属性 */
  attribute: ProjectAttribute
  /** 公開フラグ */
  public: boolean
  /** アクセス権限 */
  authority: Authority
  /** 現在のユーザーのロール */
  role: Role
  /** 複製元プロジェクトのID */
  originalId?: string
  /** コメント件数 */
  commentCount?: number
}

/** ガントチャートの行（タスクグループ） */
export interface GanttRow {
  /** 行ID */
  id: number
  /** 所属プロジェクトID */
  projectId: string
  /** 行名 */
  name: string
  /** 表示順序 */
  order: number
  /** 表示/非表示フラグ */
  visible: boolean
  /** 行の追加属性 */
  attribute: RowAttribute
  /** 行に含まれるタスク一覧 */
  tasks: GanttTask[]
  /** コメント件数 */
  commentCount?: number
}

/** ガントチャートのタスク */
export interface GanttTask {
  /** タスクID */
  id: number
  /** 所属する行のID */
  rowId: number
  /** タスク名 */
  name: string
  /** タスク開始日（YYYY-MM-DD形式） */
  start: string
  /** タスク終了日（YYYY-MM-DD形式） */
  end: string
  /** タスクの追加属性 */
  attribute: TaskAttribute
  /** コメント件数 */
  commentCount?: number
}

/** ガントチャートの行並び順 */
export type GanttRowOrder = {
  /** 行ID */
  id: number
  /** 表示順序 */
  order: number
}

/** プロジェクト一覧を取得する関数の型 */
export type SelectProjects = (_?: any, email?: string) => Promise<Project[]>
/** 指定したIDのプロジェクト情報を取得する関数の型 */
export type SelectProject = (projectId: string, email?: string) => Promise<Project | null>
/** ガントチャートデータ（行・タスク）を取得する関数の型 */
export type SelectGanttChart = (projectId: string, email?: string) => Promise<GanttRow[]>
/** 指定した行ID一覧でガントチャートの行データ（タスク含む）を取得する関数の型 */
export type SelectGanttRows = (params: { projectId: string; rowIds: number[] }, email?: string) => Promise<GanttRow[]>
/** タスクを作成または更新する関数の型（作成時はタスクIDを返す） */
export type UpsertGanttTasks = (tasks: GanttTask[], email?: string) => Promise<number[]>
/** 行を作成または更新する関数の型（作成時は行IDを返す） */
export type UpsertGanttRow = (row: GanttRow | GanttRow[], email?: string) => Promise<number | number[]>
/** プロジェクトを削除する関数の型 */
export type DeleteProject = (id: string, email?: string) => Promise<void>
/** 行を一括削除する関数の型 */
export type DeleteGanttRow = (ids: number[], email?: string) => Promise<void>
/** タスクを一括削除する関数の型 */
export type DeleteGanttTask = (ids: number[], email?: string) => Promise<void>
/** 行の並び順を更新する関数の型 */
export type UpdateGanttRowOrder = (rowOrders: GanttRowOrder[], email?: string) => Promise<void>
/** プロジェクトを作成または更新する関数の型（プロジェクトIDを返す） */
export type UpsertProject = (project: Project, email?: string) => Promise<string>

/** プロジェクトを複製する関数の型（新しいプロジェクトIDを返す） */
export type DuplicateProject = (
  args: {
    /** 複製元プロジェクトID */
    originalProjectId: string
    /** 新しいプロジェクトのデータ */
    newProjectData: Project
    /** 新しい開始日（YYYY-MM-DD形式）。指定時、元の開始日との差分で全タスク・マイルストーンの日付をスライドする */
    newStartDate?: string
    /** trueの場合、全タスクの進捗率をクリアする */
    clearProgress?: boolean
  },
  email?: string,
) => Promise<string>

/** ユーザー情報を取得する関数の型（IDまたはemailで検索） */
export type SelectUser = (
  identifier: string,
  authUid?: string,
  authContext?: AuthContext,
) => Promise<User | null>

/** プロジェクトに関係するユーザー一覧（権限者およびタスク担当者）を取得する関数の型 */
export type SelectProjectUsers = (projectId: string, email?: string) => Promise<User[]>

/** ユーザーが過去に関わったコラボレーター（プロジェクトメンバー・担当者）一覧を取得する関数の型 */
export type SelectCollaborators = (param?: any, userIdentifier?: string) => Promise<User[]>

/** 認証コンテキスト（サーバー側で検証済みのトークン情報） */
export interface AuthContext {
  /** Firebase Auth UID */
  uid: string
  /** 検証済みメールアドレス（未検証または匿名の場合は undefined） */
  email?: string
  /** メールアドレス検証済みフラグ */
  emailVerified?: boolean
  /** 匿名認証ユーザーかどうか */
  isAnonymous?: boolean
}

/** ユーザー情報を作成または更新する関数の型 */
export type UpsertUser = (user: User, authUid?: string, authContext?: AuthContext) => Promise<void>

/** JSONとして出力・入力するガントチャートデータの型 */
export interface GanttDataJson {
  /** バージョン情報 */
  version: string
  /** プロジェクトデータ */
  project: any
  /** 行とタスクのデータ */
  rows: any[]
}

/** プロジェクトとガントチャートデータを取得する関数の型 */
export type GetGanttDataJson = (projectId: string, email?: string) => Promise<GanttDataJson>

/** Cloud Storage 一時ファイル経由のZIPエクスポート結果 */
export interface ExportZipResult {
  /** Cloud Storage 上の一時ファイルパス (`temp/exports/{uid}/{uuid}.json.zip`) */
  storagePath: string
  /** ダウンロード時の推奨ファイル名 */
  fileName: string
  /** ZIPファイルのバイトサイズ */
  sizeBytes: number
}

/** プロジェクトデータをzip圧縮してBase64で返す関数の型（REST API・後方互換用） */
export type DownloadProjectZip = (projectId: string, email?: string) => Promise<string>

/** プロジェクトデータをCloud Storage一時領域へストリーミングZIP出力しパスを返す関数の型 */
export type ExportProjectZip = (
  projectId: string,
  email?: string,
  authContext?: AuthContext,
) => Promise<ExportZipResult>

/** スナップショットZIPをCloud Storage一時領域へコピーしパスを返す関数の型 */
export type ExportSnapshotZip = (
  params: { projectId: string; snapshotName: string; displayName?: string },
  email?: string,
  authContext?: AuthContext,
) => Promise<ExportZipResult>

/** エクスポート完了後の一時ZIPファイルを削除する関数の型 */
export type DeleteTempExport = (
  storagePath: string,
  email?: string,
  authContext?: AuthContext,
) => Promise<void>

/** プロジェクトとガントチャートデータを復元する関数の型 */
export type RestoreProject = (
  data: (
    | GanttDataJson
    | { zipBase64: string }
    | { storagePath: string }
    | { snapshotRef: { projectId: string; snapshotName: string } }
  ) & { force?: boolean; newId?: boolean },
  email?: string,
  authContext?: AuthContext,
) => Promise<string>

/** スナップショット作成パラメータ */
export interface CreateSnapshotParams {
  /** プロジェクトID */
  projectId: string
  /** スナップショットの表示名（省略時はタイムスタンプ） */
  displayName?: string
}

/** ガントチャートのスナップショットを作成しStorageURLを返す関数の型 */
export type CreateSnapshot = (params: CreateSnapshotParams, email?: string) => Promise<string>

/** スナップショットデータを取得して返す関数の型 */
export type LoadSnapshot = (
  params: { projectId: string; snapshotName: string },
  email?: string,
) => Promise<GanttDataJson>

/** スナップショット情報 */
export interface SnapshotInfo {
  /** スナップショットID（UUID） */
  name: string
  /** 作成日時（ISO 8601形式） */
  createdAt: string
  /** ユーザーが指定した表示名 */
  displayName?: string
}

/** スナップショット一覧を取得する関数の型 */
export type ListSnapshots = (projectId: string, email?: string) => Promise<SnapshotInfo[]>

/** スナップショットのダウンロードURLを取得する関数の型 */
export type GetSnapshotDownloadUrl = (
  params: { projectId: string; snapshotName: string },
  email?: string,
) => Promise<string>

/** スナップショットを削除する関数の型 */
export type DeleteSnapshot = (params: { projectId: string; snapshotName: string }, email?: string) => Promise<void>

/** スナップショット更新パラメータ */
export interface UpdateSnapshotParams {
  /** プロジェクトID */
  projectId: string
  /** スナップショットID（UUID） */
  snapshotName: string
  /** スナップショット表示名 */
  displayName?: string
}

/** スナップショット情報を更新する関数の型 */
export type UpdateSnapshot = (params: UpdateSnapshotParams, email?: string) => Promise<SnapshotInfo>

/** プロジェクト配下のStorage画像URL一覧を削除する関数の型 */
export type DeleteProjectImages = (urls: string[], email?: string) => Promise<void>

/** コメント（タスク・行・プロジェクト共通） */
export interface Comment {
  /** コメントID */
  id: number
  /** タスクID（タスクコメント時に設定） */
  taskId?: number
  /** 行ID（行コメント時に設定） */
  rowId?: number
  /** プロジェクトID（プロジェクトコメント時に設定） */
  projectId?: string
  /** コメント内容 */
  content: string
  /** 作成者email */
  createdBy?: string
  /** 作成者の表示名 */
  createdByDisplayName?: string
  /** 作成者のアバター画像URL */
  createdByPhotoURL?: string | null
  /** 作成日時（ISO 8601形式） */
  createdAt?: string
}

/** タスクコメント一覧を取得する関数の型 */
export type SelectTaskComments = (taskId: number, email?: string) => Promise<Comment[]>
/** タスクコメントを作成または更新する関数の型 */
export type UpsertTaskComment = (comment: Comment, email?: string) => Promise<number>
/** タスクコメントを削除する関数の型 */
export type DeleteTaskComment = (id: number, email?: string) => Promise<void>

/** コメント一覧を取得する関数の型 */
export type SelectComments = (
  params: { taskId?: number; rowId?: number; projectId?: string },
  email?: string,
) => Promise<Comment[]>
/** コメントを作成または更新する関数の型 */
export type UpsertComment = (comment: Comment, email?: string) => Promise<number>
/** コメントを削除する関数の型 */
export type DeleteComment = (id: number, email?: string) => Promise<void>

// --- フロントエンドとバックエンドで実装を共有しない型 ---

// --- リアルタイムコラボレーション用型定義 ---

/** 編集イベントの種類 */
export type EditEventType =
  | 'task_upsert'
  | 'task_delete'
  | 'row_upsert'
  | 'row_delete'
  | 'row_reorder'
  | 'full_reload'
  | 'comment_update'

/** プレゼンス情報（現在プロジェクトを開いているユーザー） */
export interface PresenceData {
  /** 表示名 */
  displayName: string
  /** 最終アクティブ日時（ISO 8601形式） */
  lastActiveAt: string
  /** アバター表示色 */
  color: string
  /** アバター画像URL（Google認証のプロフィール画像等） */
  avatarUrl?: string
  /** 現在編集中のタスクID一覧（ダイアログ表示中やドラッグ中のタスク） */
  editingTaskIds?: string[]
}

/** 編集イベント（Firestore経由でリアルタイム同期） */
export interface EditEvent {
  /** イベント種別 */
  type: EditEventType
  /** 操作を行ったユーザーのメールアドレス */
  userEmail: string
  /** イベント発生日時（ISO 8601形式） */
  timestamp: string
  /** 操作の詳細データ */
  payload?: Record<string, any>
}
