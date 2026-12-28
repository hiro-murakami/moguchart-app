import type {
  SheetsHolidayChecker,
  SheetsRgbColor,
  SheetsTimelineScale,
} from './types'

/** Google Sheets の日付シリアル値エポック（1899-12-30 00:00:00 UTC） */
const SHEETS_EPOCH_UTC_MS = Date.UTC(1899, 11, 30, 0, 0, 0, 0)
const MS_PER_DAY = 86_400_000

/** タイムライン列の安全上限（Google Sheets 上限 18,278 列からテーブル列分を引いた余裕値） */
export const MAX_SHEETS_TIMELINE_COLUMNS = 18_000

const DAY_NAMES_JA = ['日', '月', '火', '水', '木', '金', '土'] as const

const NAMED_HEX_COLORS: Record<string, string> = {
  black: '#000000',
  white: '#FFFFFF',
  red: '#FF0000',
  green: '#008000',
  blue: '#0000FF',
  yellow: '#FFFF00',
  orange: '#FFA500',
  purple: '#800080',
  teal: '#008080',
  cyan: '#00FFFF',
  navy: '#000080',
  gray: '#808080',
  grey: '#808080',
  lightgray: '#D3D3D3',
  lightgrey: '#D3D3D3',
  darkgray: '#A9A9A9',
  darkgrey: '#A9A9A9',
}

export const DEFAULT_THEME_RGB: SheetsRgbColor = { red: 0.2314, green: 0.5098, blue: 0.9647 } // #3B82F6
export const DEFAULT_HOLIDAY_RGB: SheetsRgbColor = { red: 0.9961, green: 0.8863, blue: 0.8863 } // #FEE2E2
export const SATURDAY_BG_RGB: SheetsRgbColor = { red: 0.9373, green: 0.9647, blue: 1 } // #EFF6FF
export const SATURDAY_TEXT_RGB: SheetsRgbColor = { red: 0.1451, green: 0.3882, blue: 0.9216 } // #2563EB
export const HOLIDAY_TEXT_RGB: SheetsRgbColor = { red: 0.8627, green: 0.149, blue: 0.149 } // #DC2626
export const TODAY_BG_RGB: SheetsRgbColor = { red: 0.9961, green: 0.9529, blue: 0.7804 } // #FEF3C7
export const TODAY_TEXT_RGB: SheetsRgbColor = { red: 0.7059, green: 0.3255, blue: 0.0353 } // #B45309
export const SUMMARY_BAR_RGB: SheetsRgbColor = { red: 0.2, green: 0.2549, blue: 0.3333 } // #334155
export const MILESTONE_BAR_RGB: SheetsRgbColor = { red: 0.5451, green: 0.3608, blue: 0.9647 } // #8B5CF6
export const WHITE_RGB: SheetsRgbColor = { red: 1, green: 1, blue: 1 }
export const BLACK_RGB: SheetsRgbColor = { red: 0, green: 0, blue: 0 }

function roundColor(v: number): number {
  return Math.round(Math.min(1, Math.max(0, v)) * 10000) / 10000
}

/**
 * CSS カラー文字列 (HEX / rgb / rgba / カラー名) を Google Sheets の RgbColor (0..1) に変換する
 */
export function cssColorToRgb(color?: string, fallback: SheetsRgbColor = DEFAULT_THEME_RGB): SheetsRgbColor {
  if (!color || typeof color !== 'string') return fallback
  const trimmed = color.trim()
  const lower = trimmed.toLowerCase()

  if (NAMED_HEX_COLORS[lower]) {
    return cssColorToRgb(NAMED_HEX_COLORS[lower], fallback)
  }

  const rgbMatch = lower.match(/^rgba?\s*\(\s*(\d+)\s*,\s*(\d+)\s*,\s*(\d+)(?:\s*,\s*[\d.]+)?\s*\)$/)
  if (rgbMatch) {
    return {
      red: roundColor(parseInt(rgbMatch[1], 10) / 255),
      green: roundColor(parseInt(rgbMatch[2], 10) / 255),
      blue: roundColor(parseInt(rgbMatch[3], 10) / 255),
    }
  }

  const clean = trimmed.replace(/^#/, '')
  if (clean.length === 3 && /^[0-9a-fA-F]{3}$/.test(clean)) {
    const r = parseInt(clean[0] + clean[0], 16)
    const g = parseInt(clean[1] + clean[1], 16)
    const b = parseInt(clean[2] + clean[2], 16)
    return { red: roundColor(r / 255), green: roundColor(g / 255), blue: roundColor(b / 255) }
  }
  if (clean.length === 4 && /^[0-9a-fA-F]{4}$/.test(clean)) {
    const r = parseInt(clean[0] + clean[0], 16)
    const g = parseInt(clean[1] + clean[1], 16)
    const b = parseInt(clean[2] + clean[2], 16)
    return { red: roundColor(r / 255), green: roundColor(g / 255), blue: roundColor(b / 255) }
  }
  if ((clean.length === 6 || clean.length === 8) && /^[0-9a-fA-F]+$/.test(clean)) {
    const r = parseInt(clean.substring(0, 2), 16)
    const g = parseInt(clean.substring(2, 4), 16)
    const b = parseInt(clean.substring(4, 6), 16)
    return { red: roundColor(r / 255), green: roundColor(g / 255), blue: roundColor(b / 255) }
  }

  return fallback
}

/**
 * 背景色の輝度から視認性の高いコントラスト文字色（黒または白）を返す
 */
export function getContrastRgb(bg: SheetsRgbColor): SheetsRgbColor {
  const luminance = 0.299 * bg.red + 0.587 * bg.green + 0.114 * bg.blue
  return luminance > 0.65 ? BLACK_RGB : WHITE_RGB
}

/**
 * RgbColor の等価比較キー
 */
export function rgbColorKey(c: SheetsRgbColor): string {
  return `${c.red},${c.green},${c.blue}`
}

/**
 * タスクオブジェクトからバー背景色 (SheetsRgbColor) を抽出する
 */
export function extractTaskBarRgb(
  task: any,
  isParent = false,
  themeRgb: SheetsRgbColor = DEFAULT_THEME_RGB,
): SheetsRgbColor {
  const isSummary = isParent || task?.type === 'summary' || task?.isAutoSummary
  const isMilestone = task?.type === 'milestone' || task?.attribute?.type === 'milestone'
  const fallback = isSummary ? SUMMARY_BAR_RGB : isMilestone ? MILESTONE_BAR_RGB : themeRgb

  if (!task) return fallback

  if (typeof task.style === 'string' && task.style) {
    const bgMatch = task.style.match(/(?:^|;)\s*background(?:-color)?\s*:\s*([^;!]+)/i)
    if (bgMatch?.[1]) {
      const colorVal = bgMatch[1].trim()
      if (colorVal && !['inherit', 'initial', 'transparent'].includes(colorVal.toLowerCase())) {
        return cssColorToRgb(colorVal, fallback)
      }
    }
  }

  const paletteBg = task.attribute?.colorPalette?.backgroundColor || task.colorPalette?.backgroundColor
  if (typeof paletteBg === 'string' && paletteBg.trim()) {
    return cssColorToRgb(paletteBg, fallback)
  }

  if (typeof task.progressColor === 'string' && task.progressColor.trim()) {
    return cssColorToRgb(task.progressColor, fallback)
  }

  const directColor = task.backgroundColor || task.color
  if (typeof directColor === 'string' && directColor.trim()) {
    return cssColorToRgb(directColor, fallback)
  }

  return fallback
}

/**
 * Date オブジェクトを Google Sheets のシリアル日付値（1899-12-30 エポック）に変換する
 * ブラウザのタイムゾーンや DST に影響されず、ローカル見た目通りの正確なシリアル値を返す
 */
export function toSheetsSerialDate(date: Date, includeTime = false): number {
  const utcMs = includeTime
    ? Date.UTC(
        date.getFullYear(),
        date.getMonth(),
        date.getDate(),
        date.getHours(),
        date.getMinutes(),
        date.getSeconds(),
        date.getMilliseconds(),
      )
    : Date.UTC(date.getFullYear(), date.getMonth(), date.getDate(), 0, 0, 0, 0)
  return (utcMs - SHEETS_EPOCH_UTC_MS) / MS_PER_DAY
}

/**
 * 値を安全に Date へパースする
 */
export function parseDateSafe(value: unknown): Date | null {
  if (!value) return null
  if (value instanceof Date) {
    return Number.isNaN(value.getTime()) ? null : value
  }
  if (typeof value === 'string' || typeof value === 'number') {
    // YYYY-MM-DD は UTC 解釈を避けてローカル日付として構築する
    if (typeof value === 'string') {
      const dateOnly = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value.trim())
      if (dateOnly) {
        return new Date(Number(dateOnly[1]), Number(dateOnly[2]) - 1, Number(dateOnly[3]), 0, 0, 0, 0)
      }
    }
    const d = new Date(value)
    return Number.isNaN(d.getTime()) ? null : d
  }
  return null
}

/**
 * 表示粒度に応じたタスク開始日の表示用 Date を算出
 */
export function getTaskDisplayStartDate(task: any, scale: SheetsTimelineScale): Date | null {
  const start = parseDateSafe(task?.start)
  if (!start) return null
  if (scale === 'month') {
    return new Date(start.getFullYear(), start.getMonth(), 1, 0, 0, 0, 0)
  }
  return start
}

/**
 * 表示粒度に応じたタスク終了日の表示用 Date を算出（日・月単位の半開区間終端を包含日へ補正）
 */
export function getTaskDisplayEndDate(task: any, scale: SheetsTimelineScale): Date | null {
  const isMilestone = task?.type === 'milestone' || task?.attribute?.type === 'milestone'
  const start = parseDateSafe(task?.start)
  if (isMilestone) {
    return start ? getTaskDisplayStartDate(task, scale) : null
  }
  const end = parseDateSafe(task?.end)
  if (!end) return null

  const startMs = start?.getTime() ?? 0
  const endMs = end.getTime()

  if (scale === 'month') {
    const target = startMs < endMs ? new Date(endMs - 1) : end
    return new Date(target.getFullYear(), target.getMonth(), 1, 0, 0, 0, 0)
  }

  if (scale === 'day') {
    if (startMs < endMs && end.getHours() === 0 && end.getMinutes() === 0 && end.getSeconds() === 0) {
      return new Date(end.getFullYear(), end.getMonth(), end.getDate() - 1, 0, 0, 0, 0)
    }
    return new Date(end.getFullYear(), end.getMonth(), end.getDate(), 0, 0, 0, 0)
  }

  return end
}

/**
 * タスク期間（日単位: 日数、時間単位: 時間数、マイルストーン: 0）を算出する
 */
export function calculateTaskDuration(task: any, scale: SheetsTimelineScale): number | null {
  const start = parseDateSafe(task?.start)
  const end = parseDateSafe(task?.end)
  if (!start || !end) return null

  const isMilestone = task?.type === 'milestone' || task?.attribute?.type === 'milestone'
  if (isMilestone) return 0

  const diffMs = end.getTime() - start.getTime()
  if (scale === 'hour') {
    return Math.max(0.1, Math.round((diffMs / 3_600_000) * 10) / 10)
  }
  return Math.max(1, Math.round(diffMs / MS_PER_DAY))
}

/** WBS 階層付きフラット行情報 */
export interface FlatWbsRow {
  row: any
  wbsNumber: string
  depth: number
  isParent: boolean
  tasks: any[]
}

/** シート出力用の1行エントリ（行 × タスク展開後） */
export interface SheetRowEntry {
  row: any
  task: any | null
  taskNo: number | null
  wbsNumber: string
  depth: number
  isParent: boolean
  kind: 'normal' | 'milestone' | 'summary' | 'empty'
}

function getRowParentId(row: any): string | null {
  const raw = row?.parentId ?? row?.attribute?.parentId
  if (raw === undefined || raw === null || raw === '') return null
  return String(raw)
}

/**
 * フィルタ状態を考慮しつつ WBS 階層構造（1, 1.1, 1.2...）と親子関係・自動サマリーを計算する
 */
export function buildFlatWbsRows(rows: any[]): FlatWbsRow[] {
  if (!Array.isArray(rows) || rows.length === 0) return []

  const isFiltered = rows.some((row) => Array.isArray(row?.tasks) && row.tasks.some((t: any) => t?._isFilteredOut))

  const rowMap = new Map<string, any>()
  const childrenMap = new Map<string, any[]>()
  const rootRows: any[] = []

  for (const row of rows) {
    if (!row || row.id === undefined || row.id === null) continue
    rowMap.set(String(row.id), row)
  }

  for (const row of rows) {
    if (!row || row.id === undefined || row.id === null) continue
    const pid = getRowParentId(row)
    if (pid && pid !== String(row.id) && rowMap.has(pid)) {
      const list = childrenMap.get(pid) ?? []
      list.push(row)
      childrenMap.set(pid, list)
    } else {
      rootRows.push(row)
    }
  }

  // 子孫に有効タスクを持つ行を事前収集（フィルタ適用時に必要な親行を保持し、自動サマリー集計にも使う）
  const descendantValidTasksCache = new Map<string, any[]>()
  const collectDescendantValidTasks = (rowId: string, stack = new Set<string>()): any[] => {
    const cached = descendantValidTasksCache.get(rowId)
    if (cached) return cached
    if (stack.has(rowId)) return []
    stack.add(rowId)

    const children = childrenMap.get(rowId) ?? []
    const collected: any[] = []
    for (const child of children) {
      const childId = String(child.id)
      const ownValid = (Array.isArray(child.tasks) ? child.tasks : []).filter(
        (t: any) => t && !t._isFilteredOut && t.type !== 'summary',
      )
      collected.push(...ownValid)
      collected.push(...collectDescendantValidTasks(childId, stack))
    }

    stack.delete(rowId)
    descendantValidTasksCache.set(rowId, collected)
    return collected
  }

  const visited = new Set<string>()
  const result: FlatWbsRow[] = []

  const traverse = (row: any, prefix: string, depth: number) => {
    const id = String(row.id)
    if (visited.has(id)) return
    visited.add(id)

    const children = childrenMap.get(id) ?? []
    const isParent = children.length > 0
    const rawTasks = Array.isArray(row.tasks) ? row.tasks : []
    const validTasks = rawTasks.filter((t: any) => t && !t._isFilteredOut)
    const descendantTasks = isParent ? collectDescendantValidTasks(id) : []

    // フィルタ適用中で自身にも子孫にも表示対象タスクがない場合は除外
    if (isFiltered && validTasks.length === 0 && descendantTasks.length === 0) {
      return
    }

    let resolvedTasks = validTasks
    if (isParent && validTasks.length === 0 && descendantTasks.length > 0) {
      // 親行にタスク（またはコア生成サマリー）が無い場合、子孫タスクから自動サマリーを生成
      let minStart: number | null = null
      let maxEnd: number | null = null
      let weightedProgressSum = 0
      let totalWeight = 0
      for (const dt of descendantTasks) {
        const s = parseDateSafe(dt.start)?.getTime()
        const e = parseDateSafe(dt.end)?.getTime()
        if (s !== undefined && (minStart === null || s < minStart)) minStart = s
        if (e !== undefined && (maxEnd === null || e > maxEnd)) maxEnd = e
        if (s !== undefined && e !== undefined) {
          const weight = Math.max(1, e - s)
          const prog = typeof dt.progress === 'number' ? dt.progress : 0
          weightedProgressSum += prog * weight
          totalWeight += weight
        }
      }
      if (minStart !== null && maxEnd !== null) {
        resolvedTasks = [
          {
            id: `summary-${id}`,
            name: row.name || '',
            start: new Date(minStart),
            end: new Date(maxEnd),
            progress: totalWeight > 0 ? Math.round(weightedProgressSum / totalWeight) : undefined,
            type: 'summary',
            isAutoSummary: true,
            backgroundColor: row.attribute?.summaryColor || row.summaryColor,
            attribute: { description: '配下タスクの自動集計サマリー' },
          },
        ]
      }
    }

    result.push({
      row,
      wbsNumber: prefix,
      depth,
      isParent,
      tasks: resolvedTasks,
    })

    let childIndex = 0
    for (const child of children) {
      const beforeLen = result.length
      traverse(child, `${prefix}.${childIndex + 1}`, depth + 1)
      if (result.length > beforeLen) {
        childIndex++
      }
    }
  }

  let rootIndex = 0
  for (const root of rootRows) {
    const beforeLen = result.length
    traverse(root, `${rootIndex + 1}`, 0)
    if (result.length > beforeLen) {
      rootIndex++
    }
  }

  // 循環参照などで未走査の行が残っていればフォールバック追加
  for (const row of rows) {
    if (!row || row.id === undefined || row.id === null) continue
    const id = String(row.id)
    if (!visited.has(id)) {
      const beforeLen = result.length
      traverse(row, `${rootIndex + 1}`, 0)
      if (result.length > beforeLen) {
        rootIndex++
      }
    }
  }

  return result
}

/**
 * フラット WBS 行からシート行エントリ一覧および taskId -> 通し番号マップを構築する
 */
export function buildSheetTaskEntries(flatRows: FlatWbsRow[]): {
  entries: SheetRowEntry[]
  taskIdToNoMap: Map<string, number>
} {
  const entries: SheetRowEntry[] = []
  const taskIdToNoMap = new Map<string, number>()
  let nextNo = 1

  for (const item of flatRows) {
    if (item.tasks.length === 0) {
      entries.push({
        row: item.row,
        task: null,
        taskNo: null,
        wbsNumber: item.wbsNumber,
        depth: item.depth,
        isParent: item.isParent,
        kind: 'empty',
      })
      continue
    }

    for (const task of item.tasks) {
      const taskNo = nextNo++
      if (task?.id !== undefined && task?.id !== null) {
        taskIdToNoMap.set(String(task.id), taskNo)
      }

      const isMilestone = task?.type === 'milestone' || task?.attribute?.type === 'milestone'
      const isSummary = item.isParent || task?.type === 'summary' || Boolean(task?.isAutoSummary)
      const kind: SheetRowEntry['kind'] = isMilestone ? 'milestone' : isSummary ? 'summary' : 'normal'

      entries.push({
        row: item.row,
        task,
        taskNo,
        wbsNumber: item.wbsNumber,
        depth: item.depth,
        isParent: item.isParent,
        kind,
      })
    }
  }

  return { entries, taskIdToNoMap }
}

/**
 * タスクの依存関係を通し番号ラベル文字列へ整形する（例: "1, 2 (SS)"）
 */
export function formatTaskDependencies(task: any, taskIdToNoMap: Map<string, number>): string {
  if (!task) return ''
  const rawDeps = task.dependencies ?? task.attribute?.dependencies
  if (Array.isArray(rawDeps) && rawDeps.length > 0) {
    return rawDeps
      .map((dep) => {
        const depId = typeof dep === 'object' && dep !== null && 'taskId' in dep ? dep.taskId : dep
        const depType = typeof dep === 'object' && dep !== null && 'type' in dep ? dep.type : undefined
        const depNo = taskIdToNoMap.get(String(depId))
        const label = depNo != null ? String(depNo) : String(depId)
        return depType && depType !== 'FS' ? `${label} (${depType})` : label
      })
      .join(', ')
  }
  if (rawDeps !== undefined && rawDeps !== null && rawDeps !== '') {
    const depNo = taskIdToNoMap.get(String(rawDeps))
    return depNo != null ? String(depNo) : String(rawDeps)
  }
  return ''
}

/**
 * タスクの担当者を表示名カンマ区切り文字列へ整形する
 */
export function formatTaskAssignees(
  task: any,
  resolveUserDisplayName: (identifier: string) => string = (id) => id,
): string {
  const assignees = task?.attribute?.assignees ?? task?.assignees
  if (Array.isArray(assignees)) {
    return assignees.filter(Boolean).map(resolveUserDisplayName).join(', ')
  }
  if (typeof assignees === 'string' && assignees.trim()) {
    return resolveUserDisplayName(assignees)
  }
  return ''
}

/**
 * タスクのラベルをカンマ区切り文字列へ整形する
 */
export function formatTaskLabels(task: any): string {
  const labels = task?.attribute?.labels ?? task?.labels
  if (!Array.isArray(labels) || labels.length === 0) return ''
  return labels
    .map((l: any) => (typeof l === 'string' ? l : l?.name || ''))
    .filter(Boolean)
    .join(', ')
}

/** タイムラインの1列定義 */
export interface SheetsTimelineItem {
  key: string
  startDate: Date
  endDate: Date
  groupLabel: string
  subLabel: string
  scale: SheetsTimelineScale
  isWeekend: boolean
  isSunday: boolean
  isSaturday: boolean
  isHoliday: boolean
  customHolidayBgRgb?: SheetsRgbColor
  isToday: boolean
}

/**
 * 1日または1時間あたりのタイムライン分割列数を算出する
 */
export function calculateColumnsPerUnit(scale: SheetsTimelineScale, snapDurationMinutes?: number): number {
  if (scale === 'month' || scale === 'week') return 1
  if (typeof snapDurationMinutes !== 'number' || !Number.isFinite(snapDurationMinutes) || snapDurationMinutes <= 0) {
    return 1
  }
  if (scale === 'day') {
    return Math.min(24, Math.max(1, Math.round(1440 / snapDurationMinutes)))
  }
  if (scale === 'hour') {
    return Math.min(12, Math.max(1, Math.round(60 / snapDurationMinutes)))
  }
  return 1
}

/**
 * 画面上のカレンダー基準ピクセル幅から Google Sheets タイムライン列の pixelSize を算出する
 */
export function calculateTimelinePixelWidth(
  scale: SheetsTimelineScale,
  baseCalendarPx: number | undefined,
  columnsPerUnit: number,
): number {
  const validCols = Math.max(1, columnsPerUnit)
  if (scale === 'month') {
    const base = baseCalendarPx && baseCalendarPx > 0 ? baseCalendarPx : 40
    return Math.min(110, Math.max(36, Math.round(base * 1.25)))
  }
  if (scale === 'week') {
    const base = baseCalendarPx && baseCalendarPx > 0 ? baseCalendarPx : 28
    return Math.min(100, Math.max(48, Math.round(base * 2)))
  }
  if (scale === 'hour') {
    const base = baseCalendarPx && baseCalendarPx > 0 ? baseCalendarPx : 140
    const perCol = base / validCols
    const minPx = validCols > 1 ? 20 : 32
    return Math.min(120, Math.max(minPx, Math.round(perCol * 0.45)))
  }
  // day
  const base = baseCalendarPx && baseCalendarPx > 0 ? baseCalendarPx : 28
  const perCol = base / validCols
  const minPx = validCols > 1 ? 24 : 26
  return Math.min(72, Math.max(minPx, Math.round(perCol * 1.1)))
}

/**
 * タイムラインの開始日・終了日を決定し、粒度単位にスナップする
 */
export function resolveTimelineRange(
  entries: SheetRowEntry[],
  scale: SheetsTimelineScale,
  explicitStart?: Date,
  explicitEnd?: Date,
  now: Date = new Date(),
): { startDate: Date; endDate: Date } {
  let minTime = explicitStart && !Number.isNaN(explicitStart.getTime()) ? explicitStart.getTime() : Infinity
  let maxTime = explicitEnd && !Number.isNaN(explicitEnd.getTime()) ? explicitEnd.getTime() : -Infinity

  if (minTime === Infinity || maxTime === -Infinity) {
    for (const entry of entries) {
      if (!entry.task) continue
      const s = parseDateSafe(entry.task.start)?.getTime()
      const e = parseDateSafe(entry.task.end)?.getTime()
      if (minTime === Infinity && s !== undefined && s < minTime) minTime = s
      if (maxTime === -Infinity && e !== undefined && e > maxTime) maxTime = e
    }
  }

  // explicit 未指定の片側補完のため、タスク全体から最小・最大を拾い直す
  if (!explicitStart || !explicitEnd) {
    let taskMin = Infinity
    let taskMax = -Infinity
    for (const entry of entries) {
      if (!entry.task) continue
      const s = parseDateSafe(entry.task.start)?.getTime()
      const e = parseDateSafe(entry.task.end)?.getTime()
      if (s !== undefined && s < taskMin) taskMin = s
      if (e !== undefined && e > taskMax) taskMax = e
    }
    if (!explicitStart && taskMin !== Infinity) minTime = taskMin
    if (!explicitEnd && taskMax !== -Infinity) maxTime = taskMax
  }

  if (minTime === Infinity) {
    minTime = new Date(now.getFullYear(), now.getMonth(), 1, 0, 0, 0, 0).getTime()
  }
  if (maxTime === -Infinity || maxTime < minTime) {
    maxTime = minTime + 30 * MS_PER_DAY
  }

  const startDate = new Date(minTime)
  const endDate = new Date(maxTime)

  if (scale === 'month') {
    startDate.setDate(1)
    startDate.setHours(0, 0, 0, 0)
    endDate.setMonth(endDate.getMonth() + 1, 0)
    endDate.setHours(23, 59, 59, 999)
  } else if (scale === 'week') {
    const daysToMonday = (startDate.getDay() + 6) % 7
    startDate.setDate(startDate.getDate() - daysToMonday)
    startDate.setHours(0, 0, 0, 0)
    const daysToSunday = (7 - endDate.getDay()) % 7
    endDate.setDate(endDate.getDate() + daysToSunday)
    endDate.setHours(23, 59, 59, 999)
  } else if (scale === 'hour') {
    startDate.setMinutes(0, 0, 0)
    endDate.setMinutes(59, 59, 999)
  } else {
    startDate.setHours(0, 0, 0, 0)
    endDate.setHours(23, 59, 59, 999)
  }

  return { startDate, endDate }
}

function evaluateHoliday(
  date: Date,
  isHoliday?: SheetsHolidayChecker,
): { isHoliday: boolean; customBgRgb?: SheetsRgbColor } {
  if (!isHoliday) return { isHoliday: false }
  const res = isHoliday(date)
  if (!res) return { isHoliday: false }
  if (typeof res === 'object') {
    const customColor = res.backgroundColor || res.color
    return {
      isHoliday: true,
      customBgRgb: customColor ? cssColorToRgb(customColor, DEFAULT_HOLIDAY_RGB) : undefined,
    }
  }
  return { isHoliday: true }
}

/**
 * 粒度・期間・スナップ分割に応じたタイムライン列リストを生成する
 */
export function generateSheetsTimelineList(params: {
  startDate: Date
  endDate: Date
  scale: SheetsTimelineScale
  includeWeekends?: boolean
  columnsPerUnit?: number
  isHoliday?: SheetsHolidayChecker
  now?: Date
}): SheetsTimelineItem[] {
  const {
    startDate,
    endDate,
    scale,
    includeWeekends = true,
    columnsPerUnit = 1,
    isHoliday,
    now = new Date(),
  } = params

  if (
    Number.isNaN(startDate.getTime()) ||
    Number.isNaN(endDate.getTime()) ||
    endDate.getTime() < startDate.getTime()
  ) {
    return []
  }

  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate(), 0, 0, 0, 0)
  const todayTime = today.getTime()
  const validCols = Math.max(1, Math.round(columnsPerUnit))
  const items: SheetsTimelineItem[] = []

  const pushItem = (item: SheetsTimelineItem) => {
    if (items.length >= MAX_SHEETS_TIMELINE_COLUMNS) {
      throw new RangeError(`Timeline exceeds maximum supported columns (${MAX_SHEETS_TIMELINE_COLUMNS})`)
    }
    items.push(item)
  }

  if (scale === 'month') {
    const cur = new Date(startDate.getFullYear(), startDate.getMonth(), 1, 0, 0, 0, 0)
    const endMonth = new Date(endDate.getFullYear(), endDate.getMonth(), 1, 0, 0, 0, 0)
    while (cur.getTime() <= endMonth.getTime()) {
      const year = cur.getFullYear()
      const month = cur.getMonth() + 1
      pushItem({
        key: `month-${year}-${month}`,
        startDate: new Date(year, month - 1, 1, 0, 0, 0, 0),
        endDate: new Date(year, month, 0, 23, 59, 59, 999),
        groupLabel: `${year}年`,
        subLabel: `${month}月`,
        scale: 'month',
        isWeekend: false,
        isSunday: false,
        isSaturday: false,
        isHoliday: false,
        isToday: today.getFullYear() === year && today.getMonth() + 1 === month,
      })
      cur.setMonth(cur.getMonth() + 1)
    }
    return items
  }

  if (scale === 'week') {
    const cur = new Date(startDate.getFullYear(), startDate.getMonth(), startDate.getDate(), 0, 0, 0, 0)
    const endTime = endDate.getTime()
    while (cur.getTime() <= endTime) {
      const wStart = new Date(cur)
      const wEnd = new Date(cur.getTime() + 7 * MS_PER_DAY - 1)
      const year = wStart.getFullYear()
      const month = wStart.getMonth() + 1
      const day = wStart.getDate()
      pushItem({
        key: `week-${year}-${month}-${day}`,
        startDate: wStart,
        endDate: wEnd,
        groupLabel: `${year}年${month}月`,
        subLabel: `${month}/${day}〜`,
        scale: 'week',
        isWeekend: false,
        isSunday: false,
        isSaturday: false,
        isHoliday: false,
        isToday: todayTime >= wStart.getTime() && todayTime <= wEnd.getTime(),
      })
      cur.setDate(cur.getDate() + 7)
    }
    return items
  }

  if (scale === 'hour') {
    const cur = new Date(startDate)
    cur.setMinutes(0, 0, 0)
    const endTime = endDate.getTime()
    const slotMinutes = 60 / validCols

    while (cur.getTime() <= endTime) {
      const hStart = new Date(cur)
      const dow = hStart.getDay()
      const isSunday = dow === 0
      const isSaturday = dow === 6
      const isWeekend = isSunday || isSaturday
      const holidayInfo = evaluateHoliday(hStart, isHoliday)

      if (includeWeekends || !isWeekend) {
        const year = hStart.getFullYear()
        const month = hStart.getMonth() + 1
        const day = hStart.getDate()
        const hour = hStart.getHours()
        const isToday =
          today.getFullYear() === year && today.getMonth() + 1 === month && today.getDate() === day
        const groupLabel = `${year}年${month}月${day}日`

        for (let sIdx = 0; sIdx < validCols; sIdx++) {
          const slotStart = new Date(hStart.getTime() + sIdx * slotMinutes * 60_000)
          const slotEnd = new Date(slotStart.getTime() + slotMinutes * 60_000 - 1)
          pushItem({
            key: `hour-${year}-${month}-${day}-${hour}-${sIdx}`,
            startDate: slotStart,
            endDate: slotEnd,
            groupLabel,
            subLabel: sIdx === 0 ? String(hour) : '',
            scale: 'hour',
            isWeekend,
            isSunday,
            isSaturday,
            isHoliday: holidayInfo.isHoliday,
            customHolidayBgRgb: holidayInfo.customBgRgb,
            isToday,
          })
        }
      }

      cur.setHours(cur.getHours() + 1)
    }
    return items
  }

  // デフォルト: 'day'
  const cur = new Date(startDate.getFullYear(), startDate.getMonth(), startDate.getDate(), 0, 0, 0, 0)
  const endTime = endDate.getTime()
  const slotMinutes = 1440 / validCols

  while (cur.getTime() <= endTime) {
    const dow = cur.getDay()
    const isSunday = dow === 0
    const isSaturday = dow === 6
    const isWeekend = isSunday || isSaturday
    const holidayInfo = evaluateHoliday(cur, isHoliday)

    if (includeWeekends || !isWeekend) {
      const year = cur.getFullYear()
      const month = cur.getMonth() + 1
      const day = cur.getDate()
      const dayName = DAY_NAMES_JA[dow]
      const isToday = cur.getTime() === todayTime

      if (validCols === 1) {
        pushItem({
          key: `day-${year}-${month}-${day}`,
          startDate: new Date(year, month - 1, day, 0, 0, 0, 0),
          endDate: new Date(year, month - 1, day, 23, 59, 59, 999),
          groupLabel: `${year}年${month}月`,
          subLabel: `${day}\n${dayName}`,
          scale: 'day',
          isWeekend,
          isSunday,
          isSaturday,
          isHoliday: holidayInfo.isHoliday,
          customHolidayBgRgb: holidayInfo.customBgRgb,
          isToday,
        })
      } else {
        for (let sIdx = 0; sIdx < validCols; sIdx++) {
          const slotStart = new Date(cur.getTime() + sIdx * slotMinutes * 60_000)
          const slotEnd = new Date(slotStart.getTime() + slotMinutes * 60_000 - 1)
          const hh = String(slotStart.getHours()).padStart(2, '0')
          const mm = String(slotStart.getMinutes()).padStart(2, '0')
          pushItem({
            key: `day-${year}-${month}-${day}-${sIdx}`,
            startDate: slotStart,
            endDate: slotEnd,
            groupLabel: `${year}年${month}月${day}日 (${dayName})`,
            subLabel: `${hh}:${mm}`,
            scale: 'day',
            isWeekend,
            isSunday,
            isSaturday,
            isHoliday: holidayInfo.isHoliday,
            customHolidayBgRgb: holidayInfo.customBgRgb,
            isToday,
          })
        }
      }
    }

    cur.setDate(cur.getDate() + 1)
  }

  return items
}

/**
 * タイムライン列の背景色（日単位の土日・祝日・カスタム定休日）を決定する
 */
export function getTimelineColumnBgRgb(
  item: SheetsTimelineItem,
  holidayRgb: SheetsRgbColor = DEFAULT_HOLIDAY_RGB,
): SheetsRgbColor | null {
  if (item.scale !== 'day') return null
  if (item.isHoliday) {
    return item.customHolidayBgRgb ?? holidayRgb
  }
  if (item.isSunday) {
    return holidayRgb
  }
  if (item.isSaturday) {
    return SATURDAY_BG_RGB
  }
  return null
}

/**
 * タスク期間と重なるタイムライン列の連続インデックス区間 [startIdx, endIdx) のリストを返す
 */
export function findTaskTimelineSpans(
  task: any,
  timelineList: SheetsTimelineItem[],
): Array<{ startIdx: number; endIdx: number }> {
  const start = parseDateSafe(task?.start)?.getTime()
  const end = parseDateSafe(task?.end)?.getTime()
  if (start === undefined || end === undefined || timelineList.length === 0) {
    return []
  }

  const spans: Array<{ startIdx: number; endIdx: number }> = []
  let currentStart = -1

  for (let i = 0; i < timelineList.length; i++) {
    const item = timelineList[i]
    const itemStart = item.startDate.getTime()
    const itemEnd = item.endDate.getTime()

    const isInTask =
      start === end ? start >= itemStart && start <= itemEnd : start <= itemEnd && end > itemStart

    if (isInTask) {
      if (currentStart === -1) currentStart = i
    } else if (currentStart !== -1) {
      spans.push({ startIdx: currentStart, endIdx: i })
      currentStart = -1
    }
  }

  if (currentStart !== -1) {
    spans.push({ startIdx: currentStart, endIdx: timelineList.length })
  }

  return spans
}
