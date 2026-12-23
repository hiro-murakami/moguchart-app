import type { DependencyType, ProjectGranularity, TaskDependency, TaskDependencyLink } from '@functions/types/shared'
import dayjs from 'dayjs'

export const toDateString = (value?: string | Date | dayjs.Dayjs, format: string = 'YYYY-MM-DD'): string => {
  return dayjs(value).format(format)
}

export const toDateTimeString = (value?: string | Date | dayjs.Dayjs): string => {
  return toDateString(value, 'YYYY-MM-DDTHH:mm:ss')
}

/**
 * 日付文字列をローカルタイムゾーンのDateオブジェクトに変換する。
 * new Date("YYYY-MM-DD") はUTCとして解釈されるが、dayjsはローカルタイムゾーンでパースする。
 */
export const toLocalDate = (value: string | Date): Date => {
  return dayjs(value).toDate()
}

export const getContrastColor = (hex: string): string => {
  if (!hex || hex.length !== 7) return '#000000'
  const r = parseInt(hex.substring(1, 3), 16)
  const g = parseInt(hex.substring(3, 5), 16)
  const b = parseInt(hex.substring(5, 7), 16)
  const yiq = (r * 299 + g * 587 + b * 114) / 1000
  return yiq >= 128 ? '#000000' : '#ffffff'
}

export const granularityToInputType = (granularity?: string): 'month' | 'datetime-local' | 'date' => {
  return granularity === 'monthly' ? 'month' : granularity === 'hourly' ? 'datetime-local' : 'date'
}

const ISO_DATE_PREFIX_PATTERN = /^(\d{4,})-(\d{2})(?:-(\d{2}))?(?:[T ](\d{2}):(\d{2})(?::(\d{2}))?)?/

const padYear = (year: number): string => String(year).padStart(4, '0')
const pad2 = (n: number): string => String(n).padStart(2, '0')

/**
 * 日付・日時文字列を HTML input (month / date / datetime-local) 用の値に整形する。
 * TZ変換の介入を避けるため文字列ベースで正規化する。
 */
export const formatValueForDateInput = (
  value: string | undefined | null,
  inputType: 'month' | 'date' | 'datetime-local' = 'date',
): string => {
  if (!value) return ''
  const normalized = value.replace(' ', 'T')
  if (inputType === 'month') {
    const match = /^(\d{4,}-\d{2})/.exec(normalized)
    return match ? match[1] : normalized.slice(0, 7)
  }
  if (inputType === 'datetime-local') {
    const match = /^(\d{4,}-\d{2}-\d{2}T\d{2}:\d{2})/.exec(normalized)
    return match ? match[1] : normalized.slice(0, 16)
  }
  const match = /^(\d{4,}-\d{2}-\d{2})/.exec(normalized)
  return match ? match[1] : normalized.slice(0, 10)
}

/**
 * YYYY-MM(-DD) 文字列の年月を deltaMonths だけ加減算し、その月の1日 (YYYY-MM-01) を返す。
 * dayjs / new Date(year, ...) は 0〜99 年を 1900+year として解釈するため、直接算術計算する。
 */
export const shiftMonthStart = (value: string, deltaMonths: number): string => {
  const match = ISO_DATE_PREFIX_PATTERN.exec(value)
  if (!match) {
    return dayjs(value).add(deltaMonths, 'month').startOf('month').format('YYYY-MM-DD')
  }
  const year = Number(match[1])
  const month = Number(match[2])
  const totalMonths = year * 12 + (month - 1) + deltaMonths
  if (totalMonths < 0) {
    return `${padYear(year)}-${pad2(month)}-01`
  }
  const nextYear = Math.floor(totalMonths / 12)
  const nextMonth = (totalMonths % 12) + 1
  return `${padYear(nextYear)}-${pad2(nextMonth)}-01`
}

/**
 * 月単位の半開区間終端（翌月1日など）を、表示・入力用の包含的終了月 (YYYY-MM-01) に変換する。
 * 1日の場合は前月1日、2日以降の場合は同月1日を返す。
 */
export const exclusiveEndToDisplayMonth = (value: string): string => {
  const match = ISO_DATE_PREFIX_PATTERN.exec(value)
  if (!match) {
    return dayjs(value).subtract(1, 'day').startOf('month').format('YYYY-MM-DD')
  }
  const year = Number(match[1])
  const month = Number(match[2])
  const day = Number(match[3] ?? '1')
  if (day > 1) {
    return `${padYear(year)}-${pad2(month)}-01`
  }
  return shiftMonthStart(value, -1)
}

/**
 * 月単位の表示・入力用の終了月 (YYYY-MM または YYYY-MM-01) を、半開区間終端（翌月1日 YYYY-MM-01）に変換する。
 */
export const displayMonthToExclusiveEnd = (value: string): string => {
  return shiftMonthStart(value, 1)
}

/**
 * YYYY-MM-DD 文字列を deltaDays 日だけ加減算して返す。
 * Date#setUTCFullYear を使用することで 0〜99 年の 1900 年加算やローカルTZ/DST の影響を回避する。
 */
export const shiftDateStart = (value: string, deltaDays: number, withTime: boolean = false): string => {
  const match = ISO_DATE_PREFIX_PATTERN.exec(value)
  if (!match) {
    const shifted = dayjs(value).add(deltaDays, 'day').startOf('day')
    return shifted.format(withTime ? 'YYYY-MM-DDTHH:mm:ss' : 'YYYY-MM-DD')
  }
  const year = Number(match[1])
  const month = Number(match[2])
  const day = Number(match[3] ?? '1')
  const d = new Date(0)
  d.setUTCFullYear(year, month - 1, day + deltaDays)
  if (d.getUTCFullYear() < 0) {
    const fallbackDate = `${padYear(year)}-${pad2(month)}-${pad2(day)}`
    return withTime ? `${fallbackDate}T00:00:00` : fallbackDate
  }
  const datePart = `${padYear(d.getUTCFullYear())}-${pad2(d.getUTCMonth() + 1)}-${pad2(d.getUTCDate())}`
  return withTime ? `${datePart}T00:00:00` : datePart
}

/**
 * 日単位の半開区間終端を、表示・入力用の包含的終了日 (YYYY-MM-DD) に変換する。
 * 時刻が 00:00（または時刻省略）の場合は前日、それ以外は同日を返す。
 */
export const exclusiveEndToDisplayDate = (value: string): string => {
  const match = ISO_DATE_PREFIX_PATTERN.exec(value)
  if (!match) {
    const d = dayjs(value)
    if (!d.isValid()) return value
    if (d.hour() === 0 && d.minute() === 0) {
      return d.subtract(1, 'day').format('YYYY-MM-DD')
    }
    return d.format('YYYY-MM-DD')
  }
  const year = Number(match[1])
  const month = Number(match[2])
  const day = Number(match[3] ?? '1')
  const hour = Number(match[4] ?? '0')
  const minute = Number(match[5] ?? '0')
  if (hour === 0 && minute === 0) {
    return shiftDateStart(value, -1, false)
  }
  return `${padYear(year)}-${pad2(month)}-${pad2(day)}`
}

/**
 * 日単位の表示・入力用の終了日 (YYYY-MM-DD) を、半開区間終端（翌日 00:00:00）に変換する。
 */
export const displayDateToExclusiveEnd = (value: string): string => {
  return shiftDateStart(value, 1, true)
}

/** メールアドレス形式かどうかを判定する */
export const isEmailFormat = (value: string): boolean => {
  return /^[\w\-._]+@[\w\-._]+\.[A-Za-z]+$/.test(value)
}

/**
 * 匿名ユーザーの識別子（uid）かどうかを判定する。
 * メールアドレス形式でなければ匿名ユーザーのuidとみなす。
 */
export const isAnonymousIdentifier = (value: string): boolean => {
  return !!value && !isEmailFormat(value)
}

/** 匿名ユーザーの識別子を表示用のラベルに変換する */
export const toDisplayIdentifier = (value: string): string => {
  return isAnonymousIdentifier(value) ? '匿名ユーザー' : value
}

/** HTML特殊文字をエスケープする（v-html等でのXSS防止用） */
export const escapeHtml = (str: string): string => {
  return str
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;')
}

/** ラグ入力用の時間単位 */
export type LagUnit = 'days' | 'hours' | 'minutes'

/** 依存関係種別の選択肢 */
export const DEPENDENCY_TYPE_OPTIONS: {
  value: DependencyType
  title: string
  subtitle: string
  shortTitle: string
}[] = [
  {
    value: 'FS',
    title: 'FS（終了 → 開始）',
    subtitle: '先行タスクの終了後に後続タスクを開始',
    shortTitle: 'FS (終了→開始)',
  },
  {
    value: 'SS',
    title: 'SS（開始 → 開始）',
    subtitle: '先行タスクの開始と同時に後続タスクを開始',
    shortTitle: 'SS (開始→開始)',
  },
  {
    value: 'FF',
    title: 'FF（終了 → 終了）',
    subtitle: '先行タスクの終了と同時に後続タスクを終了',
    shortTitle: 'FF (終了→終了)',
  },
  {
    value: 'SF',
    title: 'SF（開始 → 終了）',
    subtitle: '先行タスクの開始後に後続タスクを終了',
    shortTitle: 'SF (開始→終了)',
  },
]

/** ラグ単位の選択肢 */
export const LAG_UNIT_OPTIONS: { value: LagUnit; title: string }[] = [
  { value: 'days', title: '日' },
  { value: 'hours', title: '時間' },
  { value: 'minutes', title: '分' },
]

/**
 * 分単位のラグ値を、プロジェクトの表示粒度に応じた数値と単位に分解する
 */
export const minutesToLagValueAndUnit = (
  lagMinutes: number | undefined,
  granularity?: ProjectGranularity,
): { value: number; unit: LagUnit } => {
  const defaultUnit: LagUnit = granularity === 'hourly' ? 'hours' : 'days'
  if (!lagMinutes || lagMinutes === 0 || Number.isNaN(lagMinutes)) {
    return { value: 0, unit: defaultUnit }
  }
  if (granularity === 'hourly') {
    if (lagMinutes % 60 === 0) {
      return { value: lagMinutes / 60, unit: 'hours' }
    }
    return { value: lagMinutes, unit: 'minutes' }
  }
  if (lagMinutes % 1440 === 0) {
    return { value: lagMinutes / 1440, unit: 'days' }
  }
  if (lagMinutes % 60 === 0) {
    return { value: lagMinutes / 60, unit: 'hours' }
  }
  return { value: lagMinutes, unit: 'minutes' }
}

/**
 * 数値と単位から分単位のラグ値に変換する
 */
export const lagValueAndUnitToMinutes = (value: number | null | undefined, unit: LagUnit): number => {
  if (value == null || Number.isNaN(Number(value))) return 0
  const num = Number(value)
  if (unit === 'days') return Math.round(num * 1440)
  if (unit === 'hours') return Math.round(num * 60)
  return Math.round(num)
}

/**
 * TaskDependency（文字列またはオブジェクト）を正規化された TaskDependencyLink に変換する
 */
export const normalizeTaskDependency = (dep: TaskDependency): Required<TaskDependencyLink> => {
  if (typeof dep === 'string') {
    return { taskId: dep, type: 'FS', lag: 0 }
  }
  return {
    taskId: String(dep.taskId),
    type: dep.type ?? 'FS',
    lag: typeof dep.lag === 'number' && !Number.isNaN(dep.lag) ? dep.lag : 0,
  }
}

/**
 * 後方互換性を保ちつつ TaskDependency エントリを生成する
 * ('FS' かつ lag === 0 の場合は文字列、それ以外はオブジェクト)
 */
export const toTaskDependencyEntry = (
  taskId: string,
  type: DependencyType = 'FS',
  lagMinutes: number = 0,
): TaskDependency => {
  const normalizedType: DependencyType = type || 'FS'
  const normalizedLag = typeof lagMinutes === 'number' && !Number.isNaN(lagMinutes) ? Math.round(lagMinutes) : 0
  if (normalizedType === 'FS' && normalizedLag === 0) {
    return String(taskId)
  }
  const entry: TaskDependencyLink = {
    taskId: String(taskId),
    type: normalizedType,
  }
  if (normalizedLag !== 0) {
    entry.lag = normalizedLag
  }
  return entry
}


