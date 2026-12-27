import type * as moguchart from '@mogura/moguchart-core'
import type { ProjectGranularity, TimeRange } from '@functions/types/shared'
import dayjs from 'dayjs'
import { displayMonthToExclusiveEnd, shiftDateStart, shiftMonthStart, toLocalDate } from '@/modules/utils'

const DEFAULT_TIME_RANGE_COLOR = '#3B82F6'

const parseHexRgb = (color: string): { r: number; g: number; b: number } | null => {
  const trimmed = (color || '').trim()
  const hex6 = /^#([0-9a-fA-F]{6})$/.exec(trimmed)
  if (hex6 && hex6[1]) {
    const val = hex6[1]
    return {
      r: parseInt(val.slice(0, 2), 16),
      g: parseInt(val.slice(2, 4), 16),
      b: parseInt(val.slice(4, 6), 16),
    }
  }
  const hex3 = /^#([0-9a-fA-F]{3})$/.exec(trimmed)
  if (hex3 && hex3[1]) {
    const val = hex3[1]
    return {
      r: parseInt(val[0] + val[0], 16),
      g: parseInt(val[1] + val[1], 16),
      b: parseInt(val[2] + val[2], 16),
    }
  }
  return null
}

/**
 * ユーザーが選択したベース色（HEX等）から、タイムライン期間帯用の
 * 背景色（半透明）・境界線色・ラベル文字色をライト／ダークテーマに合わせて算出する。
 */
export const toTimeRangeDisplayColors = (
  baseColor: string | undefined,
  isDark: boolean,
): { bgColor: string; borderColor: string; textColor: string } => {
  const raw = (baseColor || '').trim() || DEFAULT_TIME_RANGE_COLOR
  const rgb = parseHexRgb(raw)
  if (!rgb) {
    return {
      bgColor: raw,
      borderColor: raw,
      textColor: raw,
    }
  }
  const { r, g, b } = rgb
  const bgAlpha = isDark ? 0.16 : 0.1
  const borderAlpha = isDark ? 0.6 : 0.5

  // ダークテーマでは暗すぎる色を少し明るく補正してラベル視認性を確保
  const textColor = isDark
    ? `rgb(${Math.min(255, Math.round(r + (255 - r) * 0.35))}, ${Math.min(255, Math.round(g + (255 - g) * 0.35))}, ${Math.min(255, Math.round(b + (255 - b) * 0.35))})`
    : raw

  return {
    bgColor: `rgba(${r}, ${g}, ${b}, ${bgAlpha})`,
    borderColor: `rgba(${r}, ${g}, ${b}, ${borderAlpha})`,
    textColor,
  }
}

/**
 * プロジェクト属性に保存された TimeRange 配列を、
 * moguchart-core の GanttChartTimeRange 配列へ変換する。
 * - daily: 包含的終了日 (YYYY-MM-DD) を翌日 00:00 の半開区間へ変換
 * - monthly: 包含的終了月 (YYYY-MM) を翌月1日の半開区間へ変換
 * - hourly: 開始・終了日時をそのまま変換
 */
export const convertProjectTimeRangesToGantt = (
  timeRanges: TimeRange[] | undefined,
  granularity: ProjectGranularity = 'daily',
  isDark = false,
): moguchart.GanttChartTimeRange[] => {
  if (!Array.isArray(timeRanges) || timeRanges.length === 0) return []

  const result: moguchart.GanttChartTimeRange[] = []

  for (let i = 0; i < timeRanges.length; i++) {
    const tr = timeRanges[i]
    if (!tr || !tr.start || !tr.end) continue

    let startDate: Date
    let endDate: Date

    if (granularity === 'monthly') {
      startDate = toLocalDate(shiftMonthStart(tr.start, 0))
      endDate = toLocalDate(displayMonthToExclusiveEnd(tr.end))
    } else if (granularity === 'hourly') {
      startDate = toLocalDate(tr.start)
      endDate = toLocalDate(tr.end)
    } else {
      startDate = toLocalDate(tr.start)
      const parsedEnd = dayjs(tr.end)
      if (!parsedEnd.isValid()) continue
      // 時刻が明示されていない（または 00:00 の）日付指定は、その日の終わりまで包含するよう翌日 00:00 へ変換
      const hasNonZeroTime = parsedEnd.hour() !== 0 || parsedEnd.minute() !== 0 || parsedEnd.second() !== 0
      endDate = hasNonZeroTime ? parsedEnd.toDate() : toLocalDate(shiftDateStart(tr.end, 1))
    }

    if (Number.isNaN(startDate.getTime()) || Number.isNaN(endDate.getTime())) continue
    if (endDate.getTime() <= startDate.getTime()) continue

    const { bgColor, borderColor, textColor } = toTimeRangeDisplayColors(tr.color, isDark)

    result.push({
      id: tr.id || `time-range-${i}`,
      name: tr.name,
      start: startDate,
      end: endDate,
      color: bgColor,
      borderColor,
      textColor,
      borderStyle: tr.borderStyle ?? 'dashed',
      pattern: tr.pattern ?? 'none',
      labelPosition: tr.labelPosition ?? 'header',
    })
  }

  return result
}

/**
 * 全体スケジュールスライド時に、TimeRange 配列の start / end を指定ミリ秒だけシフトする。
 */
export const slideProjectTimeRanges = (
  timeRanges: TimeRange[] | undefined,
  diffMs: number,
  granularity: ProjectGranularity = 'daily',
): TimeRange[] => {
  if (!Array.isArray(timeRanges) || timeRanges.length === 0) return []
  const format = granularity === 'hourly' ? 'YYYY-MM-DDTHH:mm' : granularity === 'monthly' ? 'YYYY-MM' : 'YYYY-MM-DD'

  return timeRanges.map((tr) => {
    const nextStart = tr.start ? dayjs(tr.start).add(diffMs, 'millisecond') : null
    const nextEnd = tr.end ? dayjs(tr.end).add(diffMs, 'millisecond') : null
    return {
      ...tr,
      start: nextStart && nextStart.isValid() ? nextStart.format(format) : tr.start,
      end: nextEnd && nextEnd.isValid() ? nextEnd.format(format) : tr.end,
    }
  })
}
