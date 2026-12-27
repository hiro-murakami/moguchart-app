import {
  DEFAULT_BAR_HEIGHT,
  DEFAULT_PX_PER_DAY,
  DEFAULT_PX_PER_HOUR,
  DEFAULT_PX_PER_MONTH,
  DEFAULT_ROW_HEADER_WIDTH,
  ZOOM_PERCENT,
} from '@/modules/constants'
import type {
  BarLabelPosition,
  FloatDisplayMode,
  ProjectDefaultDisplaySettings,
  ProjectGranularity,
  ProjectSettings,
} from '@functions/types/shared'

export type BarShadowLevel = 'none' | 'small' | 'medium' | 'large'

export const ALL_GRID_COLUMN_IDS = [
  'wbs',
  'name',
  'assignees',
  'startDate',
  'endDate',
  'deadline',
  'duration',
  'workingDays',
  'progress',
  'totalFloat',
  'freeFloat',
] as const

export const DEFAULT_GRID_COLUMNS: readonly string[] = [
  'name',
  'assignees',
  'startDate',
  'endDate',
  'duration',
  'workingDays',
  'progress',
]

export interface ResolvedDisplaySettings {
  showHiddenRows: boolean
  showCurrentTimeLine: boolean
  showQuarters: boolean
  showSummaryTasks: boolean
  showDeadlines: boolean
  showTimeRanges: boolean
  showProgressLine: boolean
  progressLineBaseDate: string
  showFloat: boolean
  floatMode: FloatDisplayMode
  showFloatLabel: boolean
  showCriticalPath: boolean
  showMinimap: boolean
  minimapOpacity: number
  gridEnabled: boolean
  gridEditable: boolean
  gridShowFooter: boolean
  gridColumns: string[]
  gridColumnWidths: Record<string, number>
  zoomPercent: number
  basePxPerDay: number
  basePxPerMonth: number
  basePxPerHour: number
  baseRowHeaderWidth: number
  baseBarHeight: number
  barShadowLevel: BarShadowLevel
  barLabelPosition: BarLabelPosition
}

export const SYSTEM_DEFAULT_DISPLAY_SETTINGS: Readonly<ResolvedDisplaySettings> = {
  showHiddenRows: false,
  showCurrentTimeLine: true,
  showQuarters: false,
  showSummaryTasks: true,
  showDeadlines: true,
  showTimeRanges: true,
  showProgressLine: false,
  progressLineBaseDate: '',
  showFloat: false,
  floatMode: 'both',
  showFloatLabel: true,
  showCriticalPath: false,
  showMinimap: true,
  minimapOpacity: 1,
  gridEnabled: false,
  gridEditable: true,
  gridShowFooter: false,
  gridColumns: [...DEFAULT_GRID_COLUMNS],
  gridColumnWidths: {},
  zoomPercent: ZOOM_PERCENT.default,
  basePxPerDay: DEFAULT_PX_PER_DAY,
  basePxPerMonth: DEFAULT_PX_PER_MONTH,
  basePxPerHour: DEFAULT_PX_PER_HOUR,
  baseRowHeaderWidth: DEFAULT_ROW_HEADER_WIDTH,
  baseBarHeight: DEFAULT_BAR_HEIGHT,
  barShadowLevel: 'medium',
  barLabelPosition: 'inside',
}

/** プロジェクトデフォルト表示設定の対象キー一覧 */
export const DISPLAY_SETTING_KEYS: readonly (keyof ProjectDefaultDisplaySettings)[] = [
  'showHiddenRows',
  'showCurrentTimeLine',
  'showQuarters',
  'showSummaryTasks',
  'showDeadlines',
  'showTimeRanges',
  'showProgressLine',
  'progressLineBaseDate',
  'showFloat',
  'floatMode',
  'showFloatLabel',
  'showCriticalPath',
  'showMinimap',
  'minimapOpacity',
  'gridEnabled',
  'gridEditable',
  'gridShowFooter',
  'gridColumns',
  'gridColumnWidths',
  'zoomPercent',
  'basePxPerDay',
  'basePxPerMonth',
  'basePxPerHour',
  'baseRowHeaderWidth',
  'baseBarHeight',
  'barShadowLevel',
  'barLabelPosition',
]

/** 後方互換・派生値としてユーザー設定に残存しうるレガシー表示キー一覧 */
const LEGACY_DISPLAY_OVERRIDE_KEYS: readonly (keyof ProjectSettings)[] = [
  'pxPerDay',
  'pxPerMonth',
  'pxPerHour',
  'rowHeaderWidth',
  'gridRowHeaderWidth',
  'baseGridRowHeaderWidth',
  'barHeight',
  'showBarShadow',
]

/** リセット時にユーザー設定から除去すべき全表示関連キー（内部マイグレーションフラグ含む） */
const ALL_USER_DISPLAY_KEYS_TO_STRIP: readonly (keyof ProjectSettings)[] = [
  ...DISPLAY_SETTING_KEYS,
  ...LEGACY_DISPLAY_OVERRIDE_KEYS,
  'gridWorkingDaysInitialized',
]

const VALID_GRID_COLUMN_SET = new Set<string>(ALL_GRID_COLUMN_IDS)

const CANONICAL_GRID_COLUMN_ALIAS: Readonly<Record<string, string>> = {
  startMonth: 'startDate',
  startDateTime: 'startDate',
  endMonth: 'endDate',
  endDateTime: 'endDate',
}

const isValidPositiveNumber = (val: unknown): val is number =>
  typeof val === 'number' && Number.isFinite(val) && val > 0

const isValidRowHeaderWidth = (val: unknown): val is number =>
  typeof val === 'number' && Number.isFinite(val) && val >= 50

const isValidZoomPercent = (val: unknown): val is number =>
  typeof val === 'number' && Number.isFinite(val) && val >= ZOOM_PERCENT.min && val <= ZOOM_PERCENT.max

const isValidMinimapOpacity = (val: unknown): val is number =>
  typeof val === 'number' && Number.isFinite(val) && val >= 0.1 && val <= 1

const isValidBarShadowLevel = (val: unknown): val is BarShadowLevel =>
  val === 'none' || val === 'small' || val === 'medium' || val === 'large'

const isValidBarLabelPosition = (val: unknown): val is BarLabelPosition =>
  val === 'inside' || val === 'auto' || val === 'right'

const isValidFloatDisplayMode = (val: unknown): val is FloatDisplayMode =>
  val === 'total' || val === 'free' || val === 'both'

/**
 * マルチカラムグリッドのカラム並び順を正規化する
 */
export const normalizeGridColumnOrder = (order?: string[]): string[] => {
  const result: string[] = []
  if (Array.isArray(order)) {
    for (const id of order) {
      if (VALID_GRID_COLUMN_SET.has(id) && !result.includes(id)) {
        result.push(id)
      }
    }
  }
  for (const id of ALL_GRID_COLUMN_IDS) {
    if (!result.includes(id)) {
      result.push(id)
    }
  }
  return result
}

/**
 * 表示カラム配列を正規化する（有効IDのみ抽出・重複除去・'name' を必須化）
 */
export const normalizeGridColumns = (
  columns: readonly string[],
  options?: { applyWorkingDaysMigration?: boolean },
): string[] => {
  const result: string[] = []
  for (const id of columns) {
    if (VALID_GRID_COLUMN_SET.has(id) && !result.includes(id)) {
      result.push(id)
    }
  }
  if (!result.includes('name')) {
    result.unshift('name')
  }
  if (options?.applyWorkingDaysMigration && !result.includes('workingDays')) {
    const durationIdx = result.indexOf('duration')
    if (durationIdx !== -1) {
      result.splice(durationIdx + 1, 0, 'workingDays')
    } else {
      result.push('workingDays')
    }
  }
  return result
}

/**
 * マルチカラムグリッドの各カラム幅マップを正規化する（有効IDのみ・エイリアス統合・正の整数px）
 */
export const normalizeGridColumnWidths = (
  widths?: Record<string, number> | null,
): Record<string, number> => {
  const result: Record<string, number> = {}
  if (!widths || typeof widths !== 'object' || Array.isArray(widths)) {
    return result
  }
  for (const [rawId, rawWidth] of Object.entries(widths)) {
    const canonicalId = CANONICAL_GRID_COLUMN_ALIAS[rawId] ?? rawId
    if (!VALID_GRID_COLUMN_SET.has(canonicalId)) continue
    if (!isValidPositiveNumber(rawWidth)) continue
    // 正規IDのエントリが明示的に存在する場合はそれを優先し、エイリアスは未登録時のみ補完
    if (rawId === canonicalId || result[canonicalId] === undefined) {
      result[canonicalId] = Math.round(rawWidth)
    }
  }
  return result
}

/**
 * プロジェクトにデフォルト表示設定が1項目以上定義されているか判定する
 */
export const hasProjectDefaultDisplaySettings = (
  projectDefaults?: ProjectDefaultDisplaySettings | null,
): boolean => {
  if (!projectDefaults || typeof projectDefaults !== 'object') return false
  return DISPLAY_SETTING_KEYS.some((key) => {
    const val = projectDefaults[key]
    if (val === undefined) return false
    if (key === 'gridColumnWidths') {
      return Object.keys(normalizeGridColumnWidths(val as Record<string, number>)).length > 0
    }
    return true
  })
}

/**
 * プロジェクトデフォルト → システム標準 の優先順位で有効デフォルト値を解決する
 */
export const resolveEffectiveDisplayDefaults = (
  projectDefaults?: ProjectDefaultDisplaySettings | null,
): ResolvedDisplaySettings => {
  const p = projectDefaults ?? undefined
  return {
    showHiddenRows: p?.showHiddenRows ?? SYSTEM_DEFAULT_DISPLAY_SETTINGS.showHiddenRows,
    showCurrentTimeLine: p?.showCurrentTimeLine ?? SYSTEM_DEFAULT_DISPLAY_SETTINGS.showCurrentTimeLine,
    showQuarters: p?.showQuarters ?? SYSTEM_DEFAULT_DISPLAY_SETTINGS.showQuarters,
    showSummaryTasks: p?.showSummaryTasks ?? SYSTEM_DEFAULT_DISPLAY_SETTINGS.showSummaryTasks,
    showDeadlines: p?.showDeadlines ?? SYSTEM_DEFAULT_DISPLAY_SETTINGS.showDeadlines,
    showTimeRanges: p?.showTimeRanges ?? SYSTEM_DEFAULT_DISPLAY_SETTINGS.showTimeRanges,
    showProgressLine: p?.showProgressLine ?? SYSTEM_DEFAULT_DISPLAY_SETTINGS.showProgressLine,
    progressLineBaseDate:
      typeof p?.progressLineBaseDate === 'string'
        ? p.progressLineBaseDate
        : SYSTEM_DEFAULT_DISPLAY_SETTINGS.progressLineBaseDate,
    showFloat: p?.showFloat ?? SYSTEM_DEFAULT_DISPLAY_SETTINGS.showFloat,
    floatMode: isValidFloatDisplayMode(p?.floatMode)
      ? p.floatMode
      : SYSTEM_DEFAULT_DISPLAY_SETTINGS.floatMode,
    showFloatLabel: p?.showFloatLabel ?? SYSTEM_DEFAULT_DISPLAY_SETTINGS.showFloatLabel,
    showCriticalPath: p?.showCriticalPath ?? SYSTEM_DEFAULT_DISPLAY_SETTINGS.showCriticalPath,
    showMinimap: p?.showMinimap ?? SYSTEM_DEFAULT_DISPLAY_SETTINGS.showMinimap,
    minimapOpacity: isValidMinimapOpacity(p?.minimapOpacity)
      ? p.minimapOpacity
      : SYSTEM_DEFAULT_DISPLAY_SETTINGS.minimapOpacity,
    gridEnabled: p?.gridEnabled ?? SYSTEM_DEFAULT_DISPLAY_SETTINGS.gridEnabled,
    gridEditable: p?.gridEditable ?? SYSTEM_DEFAULT_DISPLAY_SETTINGS.gridEditable,
    gridShowFooter: p?.gridShowFooter ?? SYSTEM_DEFAULT_DISPLAY_SETTINGS.gridShowFooter,
    gridColumns:
      Array.isArray(p?.gridColumns) && p.gridColumns.length > 0
        ? normalizeGridColumns(p.gridColumns)
        : [...SYSTEM_DEFAULT_DISPLAY_SETTINGS.gridColumns],
    gridColumnWidths: normalizeGridColumnWidths(p?.gridColumnWidths),
    zoomPercent: isValidZoomPercent(p?.zoomPercent)
      ? p.zoomPercent
      : SYSTEM_DEFAULT_DISPLAY_SETTINGS.zoomPercent,
    basePxPerDay: isValidPositiveNumber(p?.basePxPerDay)
      ? p.basePxPerDay
      : SYSTEM_DEFAULT_DISPLAY_SETTINGS.basePxPerDay,
    basePxPerMonth: isValidPositiveNumber(p?.basePxPerMonth)
      ? p.basePxPerMonth
      : SYSTEM_DEFAULT_DISPLAY_SETTINGS.basePxPerMonth,
    basePxPerHour: isValidPositiveNumber(p?.basePxPerHour)
      ? p.basePxPerHour
      : SYSTEM_DEFAULT_DISPLAY_SETTINGS.basePxPerHour,
    baseRowHeaderWidth: isValidRowHeaderWidth(p?.baseRowHeaderWidth)
      ? Math.round(p.baseRowHeaderWidth)
      : SYSTEM_DEFAULT_DISPLAY_SETTINGS.baseRowHeaderWidth,
    baseBarHeight: isValidPositiveNumber(p?.baseBarHeight)
      ? p.baseBarHeight
      : SYSTEM_DEFAULT_DISPLAY_SETTINGS.baseBarHeight,
    barShadowLevel: isValidBarShadowLevel(p?.barShadowLevel)
      ? p.barShadowLevel
      : SYSTEM_DEFAULT_DISPLAY_SETTINGS.barShadowLevel,
    barLabelPosition: isValidBarLabelPosition(p?.barLabelPosition)
      ? p.barLabelPosition
      : SYSTEM_DEFAULT_DISPLAY_SETTINGS.barLabelPosition,
  }
}

/**
 * ユーザー個別設定 → プロジェクトデフォルト → システム標準 の優先順位で表示設定を解決する
 */
export const resolveDisplaySettings = (
  userSettings?: ProjectSettings | null,
  projectDefaults?: ProjectDefaultDisplaySettings | null,
): ResolvedDisplaySettings => {
  const defaults = resolveEffectiveDisplayDefaults(projectDefaults)
  if (!userSettings) return defaults

  // 旧バージョン（zoomPercent導入前）の pxPerDay 等へのフォールバックは
  // basePxPer* も zoomPercent も保存されていないレガシーデータに限定する
  const allowLegacyPxFallback = userSettings.zoomPercent === undefined

  const basePxPerDay = isValidPositiveNumber(userSettings.basePxPerDay)
    ? userSettings.basePxPerDay
    : allowLegacyPxFallback && isValidPositiveNumber(userSettings.pxPerDay)
      ? userSettings.pxPerDay
      : defaults.basePxPerDay

  const basePxPerMonth = isValidPositiveNumber(userSettings.basePxPerMonth)
    ? userSettings.basePxPerMonth
    : allowLegacyPxFallback && isValidPositiveNumber(userSettings.pxPerMonth)
      ? userSettings.pxPerMonth
      : defaults.basePxPerMonth

  const basePxPerHour = isValidPositiveNumber(userSettings.basePxPerHour)
    ? userSettings.basePxPerHour
    : allowLegacyPxFallback && isValidPositiveNumber(userSettings.pxPerHour)
      ? userSettings.pxPerHour
      : defaults.basePxPerHour

  const baseRowHeaderWidth = isValidRowHeaderWidth(userSettings.baseRowHeaderWidth)
    ? Math.round(userSettings.baseRowHeaderWidth)
    : isValidRowHeaderWidth(userSettings.rowHeaderWidth)
      ? Math.round(userSettings.rowHeaderWidth)
      : defaults.baseRowHeaderWidth

  const baseBarHeight = isValidPositiveNumber(userSettings.baseBarHeight)
    ? userSettings.baseBarHeight
    : allowLegacyPxFallback && isValidPositiveNumber(userSettings.barHeight)
      ? userSettings.barHeight
      : defaults.baseBarHeight

  const barShadowLevel: BarShadowLevel = isValidBarShadowLevel(userSettings.barShadowLevel)
    ? userSettings.barShadowLevel
    : userSettings.showBarShadow !== undefined
      ? userSettings.showBarShadow
        ? 'medium'
        : 'none'
      : defaults.barShadowLevel

  const gridColumns =
    Array.isArray(userSettings.gridColumns) && userSettings.gridColumns.length > 0
      ? normalizeGridColumns(userSettings.gridColumns, {
          applyWorkingDaysMigration: !userSettings.gridWorkingDaysInitialized,
        })
      : [...defaults.gridColumns]

  const userGridColumnWidths = normalizeGridColumnWidths(userSettings.gridColumnWidths)
  const gridColumnWidths =
    Object.keys(userGridColumnWidths).length > 0
      ? { ...defaults.gridColumnWidths, ...userGridColumnWidths }
      : { ...defaults.gridColumnWidths }

  return {
    showHiddenRows: userSettings.showHiddenRows ?? defaults.showHiddenRows,
    showCurrentTimeLine: userSettings.showCurrentTimeLine ?? defaults.showCurrentTimeLine,
    showQuarters: userSettings.showQuarters ?? defaults.showQuarters,
    showSummaryTasks: userSettings.showSummaryTasks ?? defaults.showSummaryTasks,
    showDeadlines: userSettings.showDeadlines ?? defaults.showDeadlines,
    showTimeRanges: userSettings.showTimeRanges ?? defaults.showTimeRanges,
    showProgressLine: userSettings.showProgressLine ?? defaults.showProgressLine,
    progressLineBaseDate:
      typeof userSettings.progressLineBaseDate === 'string'
        ? userSettings.progressLineBaseDate
        : defaults.progressLineBaseDate,
    showFloat: userSettings.showFloat ?? defaults.showFloat,
    floatMode: isValidFloatDisplayMode(userSettings.floatMode) ? userSettings.floatMode : defaults.floatMode,
    showFloatLabel: userSettings.showFloatLabel ?? defaults.showFloatLabel,
    showCriticalPath: userSettings.showCriticalPath ?? defaults.showCriticalPath,
    showMinimap: userSettings.showMinimap ?? defaults.showMinimap,
    minimapOpacity: isValidMinimapOpacity(userSettings.minimapOpacity)
      ? userSettings.minimapOpacity
      : defaults.minimapOpacity,
    gridEnabled: userSettings.gridEnabled ?? defaults.gridEnabled,
    gridEditable: userSettings.gridEditable ?? defaults.gridEditable,
    gridShowFooter: userSettings.gridShowFooter ?? defaults.gridShowFooter,
    gridColumns,
    gridColumnWidths,
    zoomPercent: isValidZoomPercent(userSettings.zoomPercent) ? userSettings.zoomPercent : defaults.zoomPercent,
    basePxPerDay,
    basePxPerMonth,
    basePxPerHour,
    baseRowHeaderWidth,
    baseBarHeight,
    barShadowLevel,
    barLabelPosition: isValidBarLabelPosition(userSettings.barLabelPosition)
      ? userSettings.barLabelPosition
      : defaults.barLabelPosition,
  }
}

/**
 * 現在の表示設定からプロジェクトのデフォルト表示設定ペイロードを構築する
 */
export const extractProjectDefaultDisplaySettings = (
  current: ResolvedDisplaySettings,
  granularity: ProjectGranularity = 'daily',
): ProjectDefaultDisplaySettings => {
  const normalizedGridColumnWidths = normalizeGridColumnWidths(current.gridColumnWidths)
  const payload: ProjectDefaultDisplaySettings = {
    showHiddenRows: current.showHiddenRows,
    showCurrentTimeLine: current.showCurrentTimeLine,
    showSummaryTasks: current.showSummaryTasks,
    showDeadlines: current.showDeadlines,
    showTimeRanges: current.showTimeRanges,
    showProgressLine: current.showProgressLine,
    ...(current.progressLineBaseDate ? { progressLineBaseDate: current.progressLineBaseDate } : {}),
    showFloat: current.showFloat,
    floatMode: current.floatMode,
    showFloatLabel: current.showFloatLabel,
    showCriticalPath: current.showCriticalPath,
    showMinimap: current.showMinimap,
    minimapOpacity: current.minimapOpacity,
    gridEnabled: current.gridEnabled,
    gridEditable: current.gridEditable,
    gridShowFooter: current.gridShowFooter,
    gridColumns: normalizeGridColumns(current.gridColumns),
    zoomPercent: current.zoomPercent,
    baseRowHeaderWidth: Math.max(60, Math.round(current.baseRowHeaderWidth)),
    baseBarHeight: current.baseBarHeight,
    barShadowLevel: current.barShadowLevel,
    barLabelPosition: current.barLabelPosition,
  }

  if (Object.keys(normalizedGridColumnWidths).length > 0) {
    payload.gridColumnWidths = normalizedGridColumnWidths
  }

  if (granularity !== 'hourly') {
    payload.showQuarters = current.showQuarters
  }

  if (granularity === 'monthly') {
    payload.basePxPerMonth = current.basePxPerMonth
  } else if (granularity === 'hourly') {
    payload.basePxPerHour = current.basePxPerHour
  } else {
    payload.basePxPerDay = current.basePxPerDay
  }

  return payload
}

/**
 * ユーザーの ProjectSettings から表示設定関連キー（レガシーキー含む）のみを除去する。
 * starred / readonlyMode / selectedLabels / コメントサイドバー等の個人設定はそのまま保持する。
 */
export const stripUserDisplaySettings = (userSettings?: ProjectSettings | null): ProjectSettings => {
  if (!userSettings) return {}
  const next: ProjectSettings = { ...userSettings }
  for (const key of ALL_USER_DISPLAY_KEYS_TO_STRIP) {
    delete next[key]
  }
  return next
}

/**
 * ユーザー設定に表示設定の個別オーバーライドが保存されているか判定する
 */
export const hasSavedUserDisplayOverrides = (userSettings?: ProjectSettings | null): boolean => {
  if (!userSettings) return false
  return (
    DISPLAY_SETTING_KEYS.some((key) => {
      const val = userSettings[key]
      if (val === undefined) return false
      if (key === 'gridColumnWidths') {
        return Object.keys(normalizeGridColumnWidths(val as Record<string, number>)).length > 0
      }
      return true
    }) || LEGACY_DISPLAY_OVERRIDE_KEYS.some((key) => userSettings[key] !== undefined)
  )
}

const sameGridColumnSet = (a: readonly string[], b: readonly string[]): boolean => {
  const normA = normalizeGridColumns(a).sort()
  const normB = normalizeGridColumns(b).sort()
  if (normA.length !== normB.length) return false
  return normA.every((id, idx) => id === normB[idx])
}

const sameGridColumnWidths = (
  a?: Record<string, number> | null,
  b?: Record<string, number> | null,
): boolean => {
  const normA = normalizeGridColumnWidths(a)
  const normB = normalizeGridColumnWidths(b)
  const keysA = Object.keys(normA)
  const keysB = Object.keys(normB)
  if (keysA.length !== keysB.length) return false
  return keysA.every((key) => normA[key] === normB[key])
}

/**
 * 現在の表示状態と有効デフォルト値に差分があるか判定する
 */
export const hasDisplaySettingsDifference = (
  current: ResolvedDisplaySettings,
  effectiveDefaults: ResolvedDisplaySettings,
  granularity: ProjectGranularity = 'daily',
): boolean => {
  if (
    current.showHiddenRows !== effectiveDefaults.showHiddenRows ||
    current.showCurrentTimeLine !== effectiveDefaults.showCurrentTimeLine ||
    current.showSummaryTasks !== effectiveDefaults.showSummaryTasks ||
    current.showDeadlines !== effectiveDefaults.showDeadlines ||
    current.showTimeRanges !== effectiveDefaults.showTimeRanges ||
    current.showProgressLine !== effectiveDefaults.showProgressLine ||
    (current.progressLineBaseDate || '') !== (effectiveDefaults.progressLineBaseDate || '') ||
    current.showFloat !== effectiveDefaults.showFloat ||
    current.floatMode !== effectiveDefaults.floatMode ||
    current.showFloatLabel !== effectiveDefaults.showFloatLabel ||
    current.showCriticalPath !== effectiveDefaults.showCriticalPath ||
    current.showMinimap !== effectiveDefaults.showMinimap ||
    Math.abs(current.minimapOpacity - effectiveDefaults.minimapOpacity) > 0.001 ||
    current.gridEnabled !== effectiveDefaults.gridEnabled ||
    current.gridEditable !== effectiveDefaults.gridEditable ||
    current.gridShowFooter !== effectiveDefaults.gridShowFooter ||
    !sameGridColumnSet(current.gridColumns, effectiveDefaults.gridColumns) ||
    !sameGridColumnWidths(current.gridColumnWidths, effectiveDefaults.gridColumnWidths) ||
    current.zoomPercent !== effectiveDefaults.zoomPercent ||
    Math.round(current.baseRowHeaderWidth) !== Math.round(effectiveDefaults.baseRowHeaderWidth) ||
    current.baseBarHeight !== effectiveDefaults.baseBarHeight ||
    current.barShadowLevel !== effectiveDefaults.barShadowLevel ||
    current.barLabelPosition !== effectiveDefaults.barLabelPosition
  ) {
    return true
  }

  if (granularity !== 'hourly' && current.showQuarters !== effectiveDefaults.showQuarters) {
    return true
  }

  if (granularity === 'monthly') {
    if (current.basePxPerMonth !== effectiveDefaults.basePxPerMonth) return true
  } else if (granularity === 'hourly') {
    if (current.basePxPerHour !== effectiveDefaults.basePxPerHour) return true
  } else {
    if (current.basePxPerDay !== effectiveDefaults.basePxPerDay) return true
  }

  return false
}
