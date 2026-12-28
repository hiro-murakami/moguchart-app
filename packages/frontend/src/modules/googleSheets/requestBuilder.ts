import {
  GoogleSheetsLimitError,
  type CreateSpreadsheetRequest,
  type GoogleSheetsExportOptions,
  type SheetsBorder,
  type SheetsCellData,
  type SheetsCellFormat,
  type SheetsHorizontalAlign,
  type SheetsRequest,
  type SheetsRgbColor,
  type SheetsRowData,
  type SheetsTimelineScale,
} from './types'
import {
  buildFlatWbsRows,
  buildSheetTaskEntries,
  calculateColumnsPerUnit,
  calculateTaskDuration,
  calculateTimelinePixelWidth,
  cssColorToRgb,
  DEFAULT_HOLIDAY_RGB,
  DEFAULT_THEME_RGB,
  extractTaskBarRgb,
  findTaskTimelineSpans,
  formatTaskAssignees,
  formatTaskDependencies,
  formatTaskLabels,
  generateSheetsTimelineList,
  getContrastRgb,
  getTaskDisplayEndDate,
  getTaskDisplayStartDate,
  getTimelineColumnBgRgb,
  HOLIDAY_TEXT_RGB,
  parseDateSafe,
  resolveTimelineRange,
  rgbColorKey,
  SATURDAY_BG_RGB,
  SATURDAY_TEXT_RGB,
  TODAY_BG_RGB,
  TODAY_TEXT_RGB,
  toSheetsSerialDate,
  WHITE_RGB,
  type SheetRowEntry,
  type SheetsTimelineItem,
} from './timelineBuilder'

export const GANTT_SHEET_ID = 0
export const DATA_SHEET_ID = 1

/** Google スプレッドシートの最大列数・最大セル数上限 */
export const MAX_GOOGLE_SHEETS_COLUMNS = 18_278
export const MAX_GOOGLE_SHEETS_CELLS = 10_000_000

/** 1 回の batchUpdate リクエストあたりの推奨ペイロードバイト上限（公式推奨 2MB に余裕を持たせた 1.5MB） */
export const DEFAULT_MAX_BATCH_BYTES = 1_500_000

const TABLE_ROW_CHUNK_SIZE = 200
const TIMELINE_HEADER_COL_CHUNK_SIZE = 400

const BORDER_COLOR_RGB: SheetsRgbColor = { red: 0.8863, green: 0.9098, blue: 0.9412 } // #E2E8F0
const SUBHEADER_BG_RGB: SheetsRgbColor = { red: 0.9725, green: 0.9804, blue: 0.9882 } // #F8FAFC
const SUBHEADER_TEXT_RGB: SheetsRgbColor = { red: 0.2784, green: 0.3333, blue: 0.4118 } // #475569
const PARENT_ROW_BG_RGB: SheetsRgbColor = { red: 0.9725, green: 0.9804, blue: 0.9882 } // #F8FAFC
const PARENT_TEXT_RGB: SheetsRgbColor = { red: 0.1176, green: 0.1608, blue: 0.2314 } // #1E293B
const BODY_TEXT_RGB: SheetsRgbColor = { red: 0.2, green: 0.2549, blue: 0.3333 } // #334155

const THIN_BORDER: SheetsBorder = {
  style: 'SOLID',
  colorStyle: { rgbColor: BORDER_COLOR_RGB },
}

export interface BuiltSpreadsheetPlan {
  title: string
  ganttSheetTitle: string
  dataSheetTitle: string
  createRequest: CreateSpreadsheetRequest
  updateRequests: SheetsRequest[]
  stats: {
    ganttRows: number
    ganttCols: number
    dataRows: number
    dataCols: number
    totalCells: number
    entryCount: number
    timelineCount: number
  }
}

/**
 * スプレッドシートのファイル名・シート名として安全な文字列へサニタイズする
 */
export function sanitizeSheetsTitle(name: string | undefined, fallback: string, maxLen: number): string {
  const cleaned = (name || '')
    .replace(/[*?:\\/\[\]\u0000-\u001f]/g, '')
    .trim()
    .replace(/^'+|'+$/g, '')
    .trim()
  const base = cleaned || fallback
  return base.substring(0, maxLen)
}

function formatTimestampForTitle(date: Date): string {
  const pad = (n: number) => String(n).padStart(2, '0')
  return `${date.getFullYear()}${pad(date.getMonth() + 1)}${pad(date.getDate())}_${pad(date.getHours())}${pad(date.getMinutes())}${pad(date.getSeconds())}`
}

function getScaleHeadersAndFormats(scale: SheetsTimelineScale) {
  const isMonth = scale === 'month'
  const isHour = scale === 'hour'
  return {
    startHeader: isMonth ? '開始月' : isHour ? '開始日時' : '開始日',
    endHeader: isMonth ? '終了月' : isHour ? '終了日時' : '終了日',
    dateNumberFormat: isMonth
      ? ({ type: 'DATE', pattern: 'yyyy/mm' } as const)
      : isHour
        ? ({ type: 'DATE_TIME', pattern: 'yyyy/mm/dd hh:mm' } as const)
        : ({ type: 'DATE', pattern: 'yyyy/mm/dd' } as const),
    durationNumberFormat: isHour
      ? ({ type: 'NUMBER', pattern: '0.0"h"' } as const)
      : ({ type: 'NUMBER', pattern: '#,##0"日"' } as const),
    includeTime: isHour,
    dateColPx: isMonth ? 88 : isHour ? 136 : 102,
  }
}

interface TableColumnSpec {
  key: string
  header: string
  widthPx: number
  align: SheetsHorizontalAlign
}

function buildGanttTableColumns(scale: SheetsTimelineScale): TableColumnSpec[] {
  const sf = getScaleHeadersAndFormats(scale)
  return [
    { key: 'taskNo', header: 'No.', widthPx: 48, align: 'CENTER' },
    { key: 'wbs', header: 'WBS', widthPx: 68, align: 'CENTER' },
    { key: 'rowName', header: 'カテゴリ/行', widthPx: 145, align: 'LEFT' },
    { key: 'taskName', header: 'タスク名', widthPx: 240, align: 'LEFT' },
    { key: 'assignees', header: '担当者', widthPx: 135, align: 'LEFT' },
    { key: 'start', header: sf.startHeader, widthPx: sf.dateColPx, align: 'CENTER' },
    { key: 'end', header: sf.endHeader, widthPx: sf.dateColPx, align: 'CENTER' },
    { key: 'duration', header: '期間', widthPx: 72, align: 'RIGHT' },
    { key: 'progress', header: '進捗', widthPx: 68, align: 'RIGHT' },
    { key: 'dependencies', header: '先行タスク', widthPx: 108, align: 'LEFT' },
  ]
}

function buildDataSheetColumns(scale: SheetsTimelineScale): TableColumnSpec[] {
  const sf = getScaleHeadersAndFormats(scale)
  return [
    { key: 'taskNo', header: 'No.', widthPx: 48, align: 'CENTER' },
    { key: 'wbs', header: 'WBS', widthPx: 72, align: 'CENTER' },
    { key: 'rowName', header: 'カテゴリ/行', widthPx: 150, align: 'LEFT' },
    { key: 'taskName', header: 'タスク名', widthPx: 240, align: 'LEFT' },
    { key: 'kind', header: '種別', widthPx: 100, align: 'CENTER' },
    { key: 'assignees', header: '担当者', widthPx: 145, align: 'LEFT' },
    { key: 'start', header: sf.startHeader, widthPx: sf.dateColPx, align: 'CENTER' },
    { key: 'end', header: sf.endHeader, widthPx: sf.dateColPx, align: 'CENTER' },
    { key: 'deadline', header: '期限', widthPx: 102, align: 'CENTER' },
    { key: 'duration', header: '期間', widthPx: 74, align: 'RIGHT' },
    { key: 'progress', header: '進捗', widthPx: 72, align: 'RIGHT' },
    { key: 'labels', header: 'ラベル', widthPx: 150, align: 'LEFT' },
    { key: 'dependencies', header: '先行タスク', widthPx: 108, align: 'LEFT' },
    { key: 'description', header: '説明', widthPx: 280, align: 'LEFT' },
  ]
}

function headerCell(text: string, themeRgb: SheetsRgbColor, align: SheetsHorizontalAlign = 'CENTER'): SheetsCellData {
  return {
    userEnteredValue: { stringValue: text },
    userEnteredFormat: {
      backgroundColorStyle: { rgbColor: themeRgb },
      horizontalAlignment: align,
      verticalAlignment: 'MIDDLE',
      wrapStrategy: 'CLIP',
      textFormat: {
        bold: true,
        fontSize: 10,
        foregroundColorStyle: { rgbColor: WHITE_RGB },
      },
    },
  }
}

function subHeaderCell(
  item: SheetsTimelineItem,
  highlightToday: boolean,
  holidayRgb: SheetsRgbColor,
): SheetsCellData {
  let bgRgb = SUBHEADER_BG_RGB
  let textRgb = SUBHEADER_TEXT_RGB

  if (item.isToday && highlightToday) {
    bgRgb = TODAY_BG_RGB
    textRgb = TODAY_TEXT_RGB
  } else if (item.scale === 'day') {
    if (item.isHoliday) {
      bgRgb = item.customHolidayBgRgb ?? holidayRgb
      textRgb = HOLIDAY_TEXT_RGB
    } else if (item.isSunday) {
      bgRgb = holidayRgb
      textRgb = HOLIDAY_TEXT_RGB
    } else if (item.isSaturday) {
      bgRgb = SATURDAY_BG_RGB
      textRgb = SATURDAY_TEXT_RGB
    }
  }

  return {
    userEnteredValue: { stringValue: item.subLabel },
    userEnteredFormat: {
      backgroundColorStyle: { rgbColor: bgRgb },
      horizontalAlignment: 'CENTER',
      verticalAlignment: 'MIDDLE',
      wrapStrategy: 'WRAP',
      textFormat: {
        bold: true,
        fontSize: item.scale === 'hour' ? 9 : 8,
        foregroundColorStyle: { rgbColor: textRgb },
      },
    },
  }
}

function buildBodyCellFormat(
  align: SheetsHorizontalAlign,
  isParent: boolean,
  extra?: Partial<SheetsCellFormat>,
): SheetsCellFormat {
  const format: SheetsCellFormat = {
    horizontalAlignment: align,
    verticalAlignment: 'MIDDLE',
    wrapStrategy: extra?.wrapStrategy ?? 'CLIP',
    textFormat: {
      bold: isParent,
      fontSize: 10,
      foregroundColorStyle: { rgbColor: isParent ? PARENT_TEXT_RGB : BODY_TEXT_RGB },
    },
    ...(extra?.numberFormat ? { numberFormat: extra.numberFormat } : {}),
  }
  if (isParent) {
    format.backgroundColorStyle = { rgbColor: PARENT_ROW_BG_RGB }
  }
  return format
}

function buildKindLabel(kind: SheetRowEntry['kind']): string {
  switch (kind) {
    case 'milestone':
      return 'マイルストーン'
    case 'summary':
      return 'サマリー'
    case 'normal':
      return '通常'
    default:
      return ''
  }
}

function buildTableRowData(
  entry: SheetRowEntry,
  columns: TableColumnSpec[],
  scale: SheetsTimelineScale,
  taskIdToNoMap: Map<string, number>,
  resolveUserDisplayName: (id: string) => string,
): SheetsRowData {
  const sf = getScaleHeadersAndFormats(scale)
  const task = entry.task
  const isParent = entry.isParent || entry.kind === 'summary'
  const indent = '　'.repeat(entry.depth)

  const values: SheetsCellData[] = columns.map((col) => {
    switch (col.key) {
      case 'taskNo':
        return {
          userEnteredValue: entry.taskNo != null ? { numberValue: entry.taskNo } : { stringValue: '' },
          userEnteredFormat: buildBodyCellFormat(col.align, isParent),
        }
      case 'wbs':
        return {
          userEnteredValue: { stringValue: entry.wbsNumber },
          userEnteredFormat: buildBodyCellFormat(col.align, isParent),
        }
      case 'rowName':
        return {
          userEnteredValue: { stringValue: String(entry.row?.name || '') },
          userEnteredFormat: buildBodyCellFormat(col.align, isParent),
        }
      case 'taskName':
        return {
          userEnteredValue: { stringValue: task ? `${indent}${String(task.name || '')}` : '' },
          userEnteredFormat: buildBodyCellFormat(col.align, isParent),
        }
      case 'kind':
        return {
          userEnteredValue: { stringValue: buildKindLabel(entry.kind) },
          userEnteredFormat: buildBodyCellFormat(col.align, isParent),
        }
      case 'assignees':
        return {
          userEnteredValue: { stringValue: task ? formatTaskAssignees(task, resolveUserDisplayName) : '' },
          userEnteredFormat: buildBodyCellFormat(col.align, isParent),
        }
      case 'start': {
        const startDate = task ? getTaskDisplayStartDate(task, scale) : null
        return {
          userEnteredValue: startDate
            ? { numberValue: toSheetsSerialDate(startDate, sf.includeTime) }
            : { stringValue: '' },
          userEnteredFormat: buildBodyCellFormat(
            col.align,
            isParent,
            startDate ? { numberFormat: sf.dateNumberFormat } : undefined,
          ),
        }
      }
      case 'end': {
        const endDate = task ? getTaskDisplayEndDate(task, scale) : null
        return {
          userEnteredValue: endDate
            ? { numberValue: toSheetsSerialDate(endDate, sf.includeTime) }
            : { stringValue: '' },
          userEnteredFormat: buildBodyCellFormat(
            col.align,
            isParent,
            endDate ? { numberFormat: sf.dateNumberFormat } : undefined,
          ),
        }
      }
      case 'deadline': {
        const rawDeadline = task?.deadline ?? task?.attribute?.deadline
        const deadlineDate = parseDateSafe(rawDeadline)
        return {
          userEnteredValue: deadlineDate ? { numberValue: toSheetsSerialDate(deadlineDate, false) } : { stringValue: '' },
          userEnteredFormat: buildBodyCellFormat(
            col.align,
            isParent,
            deadlineDate ? { numberFormat: { type: 'DATE', pattern: 'yyyy/mm/dd' } } : undefined,
          ),
        }
      }
      case 'duration': {
        const duration = task ? calculateTaskDuration(task, scale) : null
        return {
          userEnteredValue: duration !== null ? { numberValue: duration } : { stringValue: '' },
          userEnteredFormat: buildBodyCellFormat(
            col.align,
            isParent,
            duration !== null ? { numberFormat: sf.durationNumberFormat } : undefined,
          ),
        }
      }
      case 'progress': {
        const hasProgress = task && typeof task.progress === 'number' && Number.isFinite(task.progress)
        return {
          userEnteredValue: hasProgress ? { numberValue: task.progress / 100 } : { stringValue: '' },
          userEnteredFormat: buildBodyCellFormat(
            col.align,
            isParent,
            hasProgress ? { numberFormat: { type: 'PERCENT', pattern: '0%' } } : undefined,
          ),
        }
      }
      case 'labels':
        return {
          userEnteredValue: { stringValue: task ? formatTaskLabels(task) : '' },
          userEnteredFormat: buildBodyCellFormat(col.align, isParent),
        }
      case 'dependencies':
        return {
          userEnteredValue: { stringValue: task ? formatTaskDependencies(task, taskIdToNoMap) : '' },
          userEnteredFormat: buildBodyCellFormat(col.align, isParent),
        }
      case 'description': {
        const desc = task?.attribute?.description ?? task?.description ?? ''
        return {
          userEnteredValue: { stringValue: String(desc) },
          userEnteredFormat: buildBodyCellFormat(col.align, isParent, { wrapStrategy: 'WRAP' }),
        }
      }
      default:
        return {
          userEnteredValue: { stringValue: '' },
          userEnteredFormat: buildBodyCellFormat(col.align, isParent),
        }
    }
  })

  return { values }
}

/**
 * Google Sheets API v4 の create リクエスト + 最適化済み batchUpdate リクエスト配列を構築する
 */
export function buildGoogleSpreadsheetPlan(options: GoogleSheetsExportOptions): BuiltSpreadsheetPlan {
  const now = options.now ?? new Date()
  const scale = options.timelineScale
  const themeRgb = cssColorToRgb(options.themeColor, DEFAULT_THEME_RGB)
  const holidayRgb = cssColorToRgb(options.holidayColor, DEFAULT_HOLIDAY_RGB)
  const includeWeekends = options.includeWeekends ?? true
  const highlightToday = options.highlightToday ?? true
  const resolveUserDisplayName = options.resolveUserDisplayName ?? ((id: string) => id)

  const sanitizedBaseName = sanitizeSheetsTitle(options.projectName, '工程表', 80)
  const title = `${sanitizedBaseName}_${formatTimestampForTitle(now)}`
  const ganttSheetTitle = sanitizeSheetsTitle(options.projectName, '工程表', 85)
  const dataSheetCandidate = `${ganttSheetTitle}_データ一覧`
  const dataSheetTitle = dataSheetCandidate === ganttSheetTitle ? 'データ一覧' : dataSheetCandidate

  const flatWbsRows = buildFlatWbsRows(options.rows || [])
  const { entries, taskIdToNoMap } = buildSheetTaskEntries(flatWbsRows)

  const columnsPerUnit = calculateColumnsPerUnit(scale, options.snapDurationMinutes)
  const { startDate, endDate } = resolveTimelineRange(entries, scale, options.startDate, options.endDate, now)

  let timelineList: SheetsTimelineItem[]
  try {
    timelineList = generateSheetsTimelineList({
      startDate,
      endDate,
      scale,
      includeWeekends,
      columnsPerUnit,
      isHoliday: options.isHoliday,
      now,
    })
  } catch (error) {
    if (error instanceof RangeError) {
      throw new GoogleSheetsLimitError(
        'タイムラインの列数が Google スプレッドシートの上限（18,278 列）を超えています。プロジェクト期間または表示粒度を調整してください。',
        0,
        MAX_GOOGLE_SHEETS_COLUMNS + 1,
      )
    }
    throw error
  }

  const ganttTableCols = buildGanttTableColumns(scale)
  const dataCols = buildDataSheetColumns(scale)

  const tableColCount = ganttTableCols.length
  const ganttColCount = tableColCount + timelineList.length
  const ganttRowCount = 2 + Math.max(1, entries.length)
  const dataColCount = dataCols.length
  const dataRowCount = 1 + Math.max(1, entries.length)

  const totalCells = ganttRowCount * ganttColCount + dataRowCount * dataColCount

  if (ganttColCount > MAX_GOOGLE_SHEETS_COLUMNS) {
    throw new GoogleSheetsLimitError(
      `列数（${ganttColCount.toLocaleString()} 列）が Google スプレッドシートの上限（${MAX_GOOGLE_SHEETS_COLUMNS.toLocaleString()} 列）を超えています。プロジェクト期間または表示粒度を調整してください。`,
      totalCells,
      ganttColCount,
    )
  }

  if (totalCells > MAX_GOOGLE_SHEETS_CELLS) {
    throw new GoogleSheetsLimitError(
      `総セル数（${totalCells.toLocaleString()} セル）が Google スプレッドシートの上限（${MAX_GOOGLE_SHEETS_CELLS.toLocaleString()} セル）を超えています。プロジェクト期間または表示粒度を調整してください。`,
      totalCells,
      ganttColCount,
    )
  }

  const resolvedFrozenColumns =
    typeof options.frozenColumns === 'number'
      ? Math.max(0, Math.min(tableColCount, Math.floor(options.frozenColumns)))
      : tableColCount

  const timeZone = (() => {
    try {
      return Intl.DateTimeFormat().resolvedOptions().timeZone || 'Asia/Tokyo'
    } catch {
      return 'Asia/Tokyo'
    }
  })()

  const createRequest: CreateSpreadsheetRequest = {
    properties: {
      title,
      locale: 'ja_JP',
      timeZone,
    },
    sheets: [
      {
        properties: {
          sheetId: GANTT_SHEET_ID,
          title: ganttSheetTitle,
          index: 0,
          gridProperties: {
            rowCount: ganttRowCount,
            columnCount: ganttColCount,
            frozenRowCount: 2,
            frozenColumnCount: resolvedFrozenColumns,
            hideGridlines: false,
          },
        },
      },
      {
        properties: {
          sheetId: DATA_SHEET_ID,
          title: dataSheetTitle,
          index: 1,
          gridProperties: {
            rowCount: dataRowCount,
            columnCount: dataColCount,
            frozenRowCount: 1,
            frozenColumnCount: 4,
            hideGridlines: false,
          },
        },
      },
    ],
  }

  const requests: SheetsRequest[] = []
  const timelineColPx = calculateTimelinePixelWidth(scale, options.baseCalendarPx, columnsPerUnit)

  // =========================================================================
  // 1. シート 1（工程表）: 列幅・行高・全体罫線
  // =========================================================================
  ganttTableCols.forEach((col, colIdx) => {
    requests.push({
      updateDimensionProperties: {
        range: {
          sheetId: GANTT_SHEET_ID,
          dimension: 'COLUMNS',
          startIndex: colIdx,
          endIndex: colIdx + 1,
        },
        properties: { pixelSize: col.widthPx },
        fields: 'pixelSize',
      },
    })
  })

  if (timelineList.length > 0) {
    requests.push({
      updateDimensionProperties: {
        range: {
          sheetId: GANTT_SHEET_ID,
          dimension: 'COLUMNS',
          startIndex: tableColCount,
          endIndex: ganttColCount,
        },
        properties: { pixelSize: timelineColPx },
        fields: 'pixelSize',
      },
    })
  }

  requests.push(
    {
      updateDimensionProperties: {
        range: { sheetId: GANTT_SHEET_ID, dimension: 'ROWS', startIndex: 0, endIndex: 1 },
        properties: { pixelSize: 28 },
        fields: 'pixelSize',
      },
    },
    {
      updateDimensionProperties: {
        range: { sheetId: GANTT_SHEET_ID, dimension: 'ROWS', startIndex: 1, endIndex: 2 },
        properties: { pixelSize: 32 },
        fields: 'pixelSize',
      },
    },
    {
      updateDimensionProperties: {
        range: { sheetId: GANTT_SHEET_ID, dimension: 'ROWS', startIndex: 2, endIndex: ganttRowCount },
        properties: { pixelSize: 26 },
        fields: 'pixelSize',
      },
    },
  )

  requests.push({
    updateBorders: {
      range: {
        sheetId: GANTT_SHEET_ID,
        startRowIndex: 0,
        endRowIndex: ganttRowCount,
        startColumnIndex: 0,
        endColumnIndex: ganttColCount,
      },
      top: THIN_BORDER,
      bottom: THIN_BORDER,
      left: THIN_BORDER,
      right: THIN_BORDER,
      innerHorizontal: THIN_BORDER,
      innerVertical: THIN_BORDER,
    },
  })

  // =========================================================================
  // 2. シート 1: 土日・祝日・カスタム定休日列の背景色（RLE 圧縮して repeatCell）
  // =========================================================================
  if (scale === 'day' && timelineList.length > 0 && entries.length > 0) {
    let runStart = -1
    let runColor: SheetsRgbColor | null = null
    let runKey = ''

    const flushBgRun = (endIdx: number) => {
      if (runStart !== -1 && runColor) {
        requests.push({
          repeatCell: {
            range: {
              sheetId: GANTT_SHEET_ID,
              startRowIndex: 2,
              endRowIndex: 2 + entries.length,
              startColumnIndex: tableColCount + runStart,
              endColumnIndex: tableColCount + endIdx,
            },
            cell: {
              userEnteredFormat: {
                backgroundColorStyle: { rgbColor: runColor },
              },
            },
            fields: 'userEnteredFormat.backgroundColorStyle',
          },
        })
      }
      runStart = -1
      runColor = null
      runKey = ''
    }

    timelineList.forEach((item, idx) => {
      const bg = getTimelineColumnBgRgb(item, holidayRgb)
      const key = bg ? rgbColorKey(bg) : ''
      if (!bg) {
        flushBgRun(idx)
        return
      }
      if (runStart === -1) {
        runStart = idx
        runColor = bg
        runKey = key
      } else if (key !== runKey) {
        flushBgRun(idx)
        runStart = idx
        runColor = bg
        runKey = key
      }
    })
    flushBgRun(timelineList.length)
  }

  // =========================================================================
  // 3. シート 1: ヘッダー行（テーブル列 + タイムライン列）
  // =========================================================================
  const tableHeaderRow1: SheetsCellData[] = ganttTableCols.map((col) => headerCell(col.header, themeRgb, 'CENTER'))
  const tableHeaderRow2: SheetsCellData[] = ganttTableCols.map(() => headerCell('', themeRgb, 'CENTER'))

  requests.push({
    updateCells: {
      start: { sheetId: GANTT_SHEET_ID, rowIndex: 0, columnIndex: 0 },
      rows: [{ values: tableHeaderRow1 }, { values: tableHeaderRow2 }],
      fields: 'userEnteredValue,userEnteredFormat',
    },
  })

  // タイムラインヘッダー 2 行を列チャンク単位で生成
  if (timelineList.length > 0) {
    let prevGroup = ''
    const groupRowCells: SheetsCellData[] = timelineList.map((item) => {
      const isNewGroup = item.groupLabel !== prevGroup
      prevGroup = item.groupLabel
      return headerCell(isNewGroup ? item.groupLabel : '', themeRgb, 'LEFT')
    })
    const subRowCells: SheetsCellData[] = timelineList.map((item) =>
      subHeaderCell(item, highlightToday, holidayRgb),
    )

    for (let offset = 0; offset < timelineList.length; offset += TIMELINE_HEADER_COL_CHUNK_SIZE) {
      const end = Math.min(timelineList.length, offset + TIMELINE_HEADER_COL_CHUNK_SIZE)
      requests.push({
        updateCells: {
          start: { sheetId: GANTT_SHEET_ID, rowIndex: 0, columnIndex: tableColCount + offset },
          rows: [
            { values: groupRowCells.slice(offset, end) },
            { values: subRowCells.slice(offset, end) },
          ],
          fields: 'userEnteredValue,userEnteredFormat',
        },
      })
    }
  }

  // =========================================================================
  // 4. シート 1: テーブルデータ部（行チャンク単位で updateCells）
  // =========================================================================
  for (let offset = 0; offset < entries.length; offset += TABLE_ROW_CHUNK_SIZE) {
    const slice = entries.slice(offset, offset + TABLE_ROW_CHUNK_SIZE)
    const rowDataList = slice.map((entry) =>
      buildTableRowData(entry, ganttTableCols, scale, taskIdToNoMap, resolveUserDisplayName),
    )
    requests.push({
      updateCells: {
        start: { sheetId: GANTT_SHEET_ID, rowIndex: 2 + offset, columnIndex: 0 },
        rows: rowDataList,
        fields: 'userEnteredValue,userEnteredFormat',
      },
    })
  }

  // =========================================================================
  // 5. シート 1: タイムライン上のタスクバー塗りつぶし + 進捗 / マイルストーン描画
  // =========================================================================
  if (timelineList.length > 0) {
    entries.forEach((entry, idx) => {
      const task = entry.task
      if (!task) return

      const spans = findTaskTimelineSpans(task, timelineList)
      if (spans.length === 0) return

      const rowIndex = 2 + idx
      const barRgb = extractTaskBarRgb(task, entry.isParent || entry.kind === 'summary', themeRgb)
      const textRgb = getContrastRgb(barRgb)

      for (const span of spans) {
        requests.push({
          repeatCell: {
            range: {
              sheetId: GANTT_SHEET_ID,
              startRowIndex: rowIndex,
              endRowIndex: rowIndex + 1,
              startColumnIndex: tableColCount + span.startIdx,
              endColumnIndex: tableColCount + span.endIdx,
            },
            cell: {
              userEnteredFormat: {
                backgroundColorStyle: { rgbColor: barRgb },
                horizontalAlignment: 'CENTER',
                verticalAlignment: 'MIDDLE',
              },
            },
            fields: 'userEnteredFormat(backgroundColorStyle,horizontalAlignment,verticalAlignment)',
          },
        })
      }

      // 先頭セルにマイルストーン記号または進捗率を表示
      const firstColIndex = tableColCount + spans[0].startIdx
      if (entry.kind === 'milestone') {
        requests.push({
          updateCells: {
            start: { sheetId: GANTT_SHEET_ID, rowIndex, columnIndex: firstColIndex },
            rows: [
              {
                values: [
                  {
                    userEnteredValue: { stringValue: '◆' },
                    userEnteredFormat: {
                      backgroundColorStyle: { rgbColor: barRgb },
                      horizontalAlignment: 'CENTER',
                      verticalAlignment: 'MIDDLE',
                      textFormat: {
                        bold: true,
                        fontSize: 9,
                        foregroundColorStyle: { rgbColor: textRgb },
                      },
                    },
                  },
                ],
              },
            ],
            fields: 'userEnteredValue,userEnteredFormat',
          },
        })
      } else if (typeof task.progress === 'number' && Number.isFinite(task.progress) && task.progress > 0) {
        requests.push({
          updateCells: {
            start: { sheetId: GANTT_SHEET_ID, rowIndex, columnIndex: firstColIndex },
            rows: [
              {
                values: [
                  {
                    userEnteredValue: { stringValue: `${Math.round(task.progress)}%` },
                    userEnteredFormat: {
                      backgroundColorStyle: { rgbColor: barRgb },
                      horizontalAlignment: 'CENTER',
                      verticalAlignment: 'MIDDLE',
                      wrapStrategy: 'OVERFLOW_CELL',
                      textFormat: {
                        bold: true,
                        fontSize: 8,
                        foregroundColorStyle: { rgbColor: textRgb },
                      },
                    },
                  },
                ],
              },
            ],
            fields: 'userEnteredValue,userEnteredFormat',
          },
        })
      }
    })
  }

  // =========================================================================
  // 6. シート 1: ヘッダーのセル結合
  // =========================================================================
  for (let colIdx = 0; colIdx < tableColCount; colIdx++) {
    requests.push({
      mergeCells: {
        range: {
          sheetId: GANTT_SHEET_ID,
          startRowIndex: 0,
          endRowIndex: 2,
          startColumnIndex: colIdx,
          endColumnIndex: colIdx + 1,
        },
        mergeType: 'MERGE_ALL',
      },
    })
  }

  if (timelineList.length > 0) {
    // 1 行目グループヘッダーの横結合
    let currentGroup = timelineList[0].groupLabel
    let groupStart = 0
    for (let i = 1; i <= timelineList.length; i++) {
      const nextGroup = i < timelineList.length ? timelineList[i].groupLabel : null
      if (nextGroup !== currentGroup) {
        if (i - groupStart > 1) {
          requests.push({
            mergeCells: {
              range: {
                sheetId: GANTT_SHEET_ID,
                startRowIndex: 0,
                endRowIndex: 1,
                startColumnIndex: tableColCount + groupStart,
                endColumnIndex: tableColCount + i,
              },
              mergeType: 'MERGE_ALL',
            },
          })
        }
        if (nextGroup !== null) {
          currentGroup = nextGroup
          groupStart = i
        }
      }
    }

    // 時間単位かつ 1 時間複数スロット時の 2 行目横結合
    if (scale === 'hour' && columnsPerUnit > 1) {
      const getHourKey = (d: Date) =>
        `${d.getFullYear()}-${d.getMonth()}-${d.getDate()}-${d.getHours()}`
      let currentHourKey = getHourKey(timelineList[0].startDate)
      let hourStart = 0
      for (let i = 1; i <= timelineList.length; i++) {
        const nextHourKey = i < timelineList.length ? getHourKey(timelineList[i].startDate) : null
        if (nextHourKey !== currentHourKey) {
          if (i - hourStart > 1) {
            requests.push({
              mergeCells: {
                range: {
                  sheetId: GANTT_SHEET_ID,
                  startRowIndex: 1,
                  endRowIndex: 2,
                  startColumnIndex: tableColCount + hourStart,
                  endColumnIndex: tableColCount + i,
                },
                mergeType: 'MERGE_ALL',
              },
            })
          }
          if (nextHourKey !== null) {
            currentHourKey = nextHourKey
            hourStart = i
          }
        }
      }
    }
  }

  // =========================================================================
  // 7. シート 2（データ一覧）: 列幅・行高・罫線・値・オートフィルター・条件付き書式
  // =========================================================================
  dataCols.forEach((col, colIdx) => {
    requests.push({
      updateDimensionProperties: {
        range: {
          sheetId: DATA_SHEET_ID,
          dimension: 'COLUMNS',
          startIndex: colIdx,
          endIndex: colIdx + 1,
        },
        properties: { pixelSize: col.widthPx },
        fields: 'pixelSize',
      },
    })
  })

  requests.push(
    {
      updateDimensionProperties: {
        range: { sheetId: DATA_SHEET_ID, dimension: 'ROWS', startIndex: 0, endIndex: 1 },
        properties: { pixelSize: 30 },
        fields: 'pixelSize',
      },
    },
    {
      updateBorders: {
        range: {
          sheetId: DATA_SHEET_ID,
          startRowIndex: 0,
          endRowIndex: dataRowCount,
          startColumnIndex: 0,
          endColumnIndex: dataColCount,
        },
        top: THIN_BORDER,
        bottom: THIN_BORDER,
        left: THIN_BORDER,
        right: THIN_BORDER,
        innerHorizontal: THIN_BORDER,
        innerVertical: THIN_BORDER,
      },
    },
    {
      updateCells: {
        start: { sheetId: DATA_SHEET_ID, rowIndex: 0, columnIndex: 0 },
        rows: [{ values: dataCols.map((col) => headerCell(col.header, themeRgb, 'CENTER')) }],
        fields: 'userEnteredValue,userEnteredFormat',
      },
    },
  )

  for (let offset = 0; offset < entries.length; offset += TABLE_ROW_CHUNK_SIZE) {
    const slice = entries.slice(offset, offset + TABLE_ROW_CHUNK_SIZE)
    const rowDataList = slice.map((entry) =>
      buildTableRowData(entry, dataCols, scale, taskIdToNoMap, resolveUserDisplayName),
    )
    requests.push({
      updateCells: {
        start: { sheetId: DATA_SHEET_ID, rowIndex: 1 + offset, columnIndex: 0 },
        rows: rowDataList,
        fields: 'userEnteredValue,userEnteredFormat',
      },
    })
  }

  requests.push({
    setBasicFilter: {
      filter: {
        range: {
          sheetId: DATA_SHEET_ID,
          startRowIndex: 0,
          endRowIndex: dataRowCount,
          startColumnIndex: 0,
          endColumnIndex: dataColCount,
        },
      },
    },
  })

  // 進捗率列（dataCols 内の key === 'progress'）へ条件付き書式を設定
  const progressColIndex = dataCols.findIndex((c) => c.key === 'progress')
  if (progressColIndex !== -1 && entries.length > 0) {
    const progressRange = {
      sheetId: DATA_SHEET_ID,
      startRowIndex: 1,
      endRowIndex: dataRowCount,
      startColumnIndex: progressColIndex,
      endColumnIndex: progressColIndex + 1,
    }
    requests.push(
      {
        addConditionalFormatRule: {
          index: 0,
          rule: {
            ranges: [progressRange],
            booleanRule: {
              condition: {
                type: 'NUMBER_GREATER_THAN_EQ',
                values: [{ userEnteredValue: '1' }],
              },
              format: {
                backgroundColorStyle: { rgbColor: { red: 0.8627, green: 0.9882, blue: 0.9059 } }, // #DCFCE7
                textFormat: {
                  bold: true,
                  foregroundColorStyle: { rgbColor: { red: 0.0863, green: 0.3961, blue: 0.2039 } }, // #166534
                },
              },
            },
          },
        },
      },
      {
        addConditionalFormatRule: {
          index: 1,
          rule: {
            ranges: [progressRange],
            booleanRule: {
              condition: {
                type: 'NUMBER_GREATER_THAN_EQ',
                values: [{ userEnteredValue: '0.5' }],
              },
              format: {
                backgroundColorStyle: { rgbColor: { red: 0.9961, green: 0.9765, blue: 0.7647 } }, // #FEF9C3
                textFormat: {
                  foregroundColorStyle: { rgbColor: { red: 0.5216, green: 0.302, blue: 0.0549 } }, // #854D0E
                },
              },
            },
          },
        },
      },
      {
        addConditionalFormatRule: {
          index: 2,
          rule: {
            ranges: [progressRange],
            booleanRule: {
              condition: {
                type: 'NUMBER_GREATER',
                values: [{ userEnteredValue: '0' }],
              },
              format: {
                backgroundColorStyle: { rgbColor: { red: 0.8784, green: 0.949, blue: 0.9961 } }, // #E0F2FE
                textFormat: {
                  foregroundColorStyle: { rgbColor: { red: 0.0275, green: 0.349, blue: 0.5216 } }, // #075985
                },
              },
            },
          },
        },
      },
    )
  }

  return {
    title,
    ganttSheetTitle,
    dataSheetTitle,
    createRequest,
    updateRequests: requests,
    stats: {
      ganttRows: ganttRowCount,
      ganttCols: ganttColCount,
      dataRows: dataRowCount,
      dataCols: dataColCount,
      totalCells,
      entryCount: entries.length,
      timelineCount: timelineList.length,
    },
  }
}

/**
 * batchUpdate リクエスト配列を UTF-8 バイトサイズ上限に基づいて安全にチャンク分割する
 */
export function chunkSpreadsheetRequests(
  requests: SheetsRequest[],
  maxBytes: number = DEFAULT_MAX_BATCH_BYTES,
): SheetsRequest[][] {
  if (requests.length === 0) return []

  const encoder = new TextEncoder()
  const overheadBytes = 64 // {"requests":[...],"includeSpreadsheetInResponse":false}
  const chunks: SheetsRequest[][] = []
  let currentChunk: SheetsRequest[] = []
  let currentBytes = overheadBytes

  for (const req of requests) {
    const reqBytes = encoder.encode(JSON.stringify(req)).length + 1 // カンマ分 +1
    if (currentChunk.length > 0 && currentBytes + reqBytes > maxBytes) {
      chunks.push(currentChunk)
      currentChunk = [req]
      currentBytes = overheadBytes + reqBytes
    } else {
      currentChunk.push(req)
      currentBytes += reqBytes
    }
  }

  if (currentChunk.length > 0) {
    chunks.push(currentChunk)
  }

  return chunks
}
