import {
  DEFAULT_BAR_HEIGHT,
  DEFAULT_PX_PER_DAY,
  DEFAULT_PX_PER_HOUR,
  DEFAULT_PX_PER_MONTH,
  ZOOM_PERCENT,
} from '@/modules/constants'
import type {
  BarLabelPosition,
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
  showCriticalPath: boolean
  showMinimap: boolean
  minimapOpacity: number
  gridEnabled: boolean
  gridEditable: boolean
  gridShowFooter: boolean
  gridColumns: string[]
  zoomPercent: number
  basePxPerDay: number
  basePxPerMonth: number
  basePxPerHour: number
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
  showCriticalPath: false,
  showMinimap: true,
  minimapOpacity: 1,
  gridEnabled: false,
  gridEditable: true,
  gridShowFooter: false,
  gridColumns: [...DEFAULT_GRID_COLUMNS],
  zoomPercent: ZOOM_PERCENT.default,
  basePxPerDay: DEFAULT_PX_PER_DAY,
  basePxPerMonth: DEFAULT_PX_PER_MONTH,
  basePxPerHour: DEFAULT_PX_PER_HOUR,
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
  'showCriticalPath',
  'showMinimap',
  'minimapOpacity',
  'gridEnabled',
  'gridEditable',
  'gridShowFooter',
  'gridColumns',
  'zoomPercent',
  'basePxPerDay',
  'basePxPerMonth',
  'basePxPerHour',
  'baseBarHeight',
  'barShadowLevel',
  'barLabelPosition',
]

/** 後方互換・派生値としてユーザー設定に残存しうるレガシー表示キー一覧 */
const LEGACY_DISPLAY_OVERRIDE_KEYS: readonly (keyof ProjectSettings)[] = [
  'pxPerDay',
  'pxPerMonth',
  'pxPerHour',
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

const isValidPositiveNumber = (val: unknown): val is number =>
  typeof val === 'number' && Number.isFinite(val) && val > 0

const isValidZoomPercent = (val: unknown): val is number =>
  typeof val === 'number' && Number.isFinite(val) && val >= ZOOM_PERCENT.min && val <= ZOOM_PERCENT.max

const isValidMinimapOpacity = (val: unknown): val is number =>
  typeof val === 'number' && Number.isFinite(val) && val >= 0.1 && val <= 1

const isValidBarShadowLevel = (val: unknown): val is BarShadowLevel =>
  val === 'none' || val === 'small' || val === 'medium' || val === 'large'

const isValidBarLabelPosition = (val: unknown): val is BarLabelPosition =>
  val === 'inside' || val === 'auto' || val === 'right'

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
 * プロジェクトにデフォルト表示設定が1項目以上定義されているか判定する
 */
export const hasProjectDefaultDisplaySettings = (
  projectDefaults?: ProjectDefaultDisplaySettings | null,
): boolean => {
  if (!projectDefaults || typeof projectDefaults !== 'object') return false
  return DISPLAY_SETTING_KEYS.some((key) => projectDefaults[key] !== undefined)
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

  return {
    showHiddenRows: userSettings.showHiddenRows ?? defaults.showHiddenRows,
    showCurrentTimeLine: userSettings.showCurrentTimeLine ?? defaults.showCurrentTimeLine,
    showQuarters: userSettings.showQuarters ?? defaults.showQuarters,
    showSummaryTasks: userSettings.showSummaryTasks ?? defaults.showSummaryTasks,
    showDeadlines: userSettings.showDeadlines ?? defaults.showDeadlines,
    showCriticalPath: userSettings.showCriticalPath ?? defaults.showCriticalPath,
    showMinimap: userSettings.showMinimap ?? defaults.showMinimap,
    minimapOpacity: isValidMinimapOpacity(userSettings.minimapOpacity)
      ? userSettings.minimapOpacity
      : defaults.minimapOpacity,
    gridEnabled: userSettings.gridEnabled ?? defaults.gridEnabled,
    gridEditable: userSettings.gridEditable ?? defaults.gridEditable,
    gridShowFooter: userSettings.gridShowFooter ?? defaults.gridShowFooter,
    gridColumns,
    zoomPercent: isValidZoomPercent(userSettings.zoomPercent) ? userSettings.zoomPercent : defaults.zoomPercent,
    basePxPerDay,
    basePxPerMonth,
    basePxPerHour,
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
  const payload: ProjectDefaultDisplaySettings = {
    showHiddenRows: current.showHiddenRows,
    showCurrentTimeLine: current.showCurrentTimeLine,
    showSummaryTasks: current.showSummaryTasks,
    showDeadlines: current.showDeadlines,
    showCriticalPath: current.showCriticalPath,
    showMinimap: current.showMinimap,
    minimapOpacity: current.minimapOpacity,
    gridEnabled: current.gridEnabled,
    gridEditable: current.gridEditable,
    gridShowFooter: current.gridShowFooter,
    gridColumns: normalizeGridColumns(current.gridColumns),
    zoomPercent: current.zoomPercent,
    baseBarHeight: current.baseBarHeight,
    barShadowLevel: current.barShadowLevel,
    barLabelPosition: current.barLabelPosition,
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
    DISPLAY_SETTING_KEYS.some((key) => userSettings[key] !== undefined) ||
    LEGACY_DISPLAY_OVERRIDE_KEYS.some((key) => userSettings[key] !== undefined)
  )
}

const sameGridColumnSet = (a: readonly string[], b: readonly string[]): boolean => {
  const normA = normalizeGridColumns(a).sort()
  const normB = normalizeGridColumns(b).sort()
  if (normA.length !== normB.length) return false
  return normA.every((id, idx) => id === normB[idx])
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
    current.showCriticalPath !== effectiveDefaults.showCriticalPath ||
    current.showMinimap !== effectiveDefaults.showMinimap ||
    Math.abs(current.minimapOpacity - effectiveDefaults.minimapOpacity) > 0.001 ||
    current.gridEnabled !== effectiveDefaults.gridEnabled ||
    current.gridEditable !== effectiveDefaults.gridEditable ||
    current.gridShowFooter !== effectiveDefaults.gridShowFooter ||
    !sameGridColumnSet(current.gridColumns, effectiveDefaults.gridColumns) ||
    current.zoomPercent !== effectiveDefaults.zoomPercent ||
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
