import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import {
  buildFlatWbsRows,
  buildSheetTaskEntries,
  calculateTaskDuration,
  cssColorToRgb,
  extractTaskBarRgb,
  formatTaskDependencies,
  generateSheetsTimelineList,
  getContrastRgb,
  getTaskDisplayEndDate,
  toSheetsSerialDate,
  BLACK_RGB,
  WHITE_RGB,
} from '../timelineBuilder'
import {
  buildGoogleSpreadsheetPlan,
  chunkSpreadsheetRequests,
  DATA_SHEET_ID,
  GANTT_SHEET_ID,
  sanitizeSheetsTitle,
} from '../requestBuilder'
import { batchUpdateSpreadsheet, createSpreadsheet } from '../client'
import { GoogleSheetsApiError, GoogleSheetsLimitError } from '../types'

describe('timelineBuilder', () => {
  it('converts local dates to exact Google Sheets serial numbers', () => {
    assert.equal(toSheetsSerialDate(new Date(1900, 0, 1)), 2)
    assert.equal(toSheetsSerialDate(new Date(2024, 1, 29)), 45351)
    assert.equal(toSheetsSerialDate(new Date(2026, 0, 1)), 46023)
    assert.equal(toSheetsSerialDate(new Date(2026, 0, 1, 12, 0, 0), true), 46023.5)
  })

  it('normalizes exclusive end dates and calculates durations across scales', () => {
    const dailyTask = {
      start: new Date(2026, 0, 1, 0, 0, 0),
      end: new Date(2026, 0, 4, 0, 0, 0),
    }
    const displayEndDaily = getTaskDisplayEndDate(dailyTask, 'day')
    assert.ok(displayEndDaily)
    assert.equal(displayEndDaily.getFullYear(), 2026)
    assert.equal(displayEndDaily.getMonth(), 0)
    assert.equal(displayEndDaily.getDate(), 3)
    assert.equal(calculateTaskDuration(dailyTask, 'day'), 3)

    const monthlyTask = {
      start: new Date(2026, 0, 1, 0, 0, 0),
      end: new Date(2026, 3, 1, 0, 0, 0),
    }
    const displayEndMonthly = getTaskDisplayEndDate(monthlyTask, 'month')
    assert.ok(displayEndMonthly)
    assert.equal(displayEndMonthly.getFullYear(), 2026)
    assert.equal(displayEndMonthly.getMonth(), 2)
    assert.equal(displayEndMonthly.getDate(), 1)

    const hourlyTask = {
      start: new Date(2026, 0, 1, 9, 0, 0),
      end: new Date(2026, 0, 1, 12, 30, 0),
    }
    assert.equal(calculateTaskDuration(hourlyTask, 'hour'), 3.5)

    const milestoneTask = {
      type: 'milestone',
      start: new Date(2026, 0, 10, 0, 0, 0),
      end: new Date(2026, 0, 10, 0, 0, 0),
    }
    assert.equal(calculateTaskDuration(milestoneTask, 'day'), 0)
    assert.equal(getTaskDisplayEndDate(milestoneTask, 'day')?.getDate(), 10)
  })

  it('parses CSS colors, computes contrast, and extracts task bar colors', () => {
    assert.deepEqual(cssColorToRgb('#fff'), WHITE_RGB)
    assert.deepEqual(cssColorToRgb('rgb(0, 0, 0)'), BLACK_RGB)
    assert.deepEqual(getContrastRgb(WHITE_RGB), BLACK_RGB)
    assert.deepEqual(getContrastRgb(BLACK_RGB), WHITE_RGB)

    const styledTask = {
      style: 'background-color: #ef5350; color: #fff;',
      attribute: { colorPalette: { backgroundColor: '#42a5f5' } },
    }
    assert.deepEqual(extractTaskBarRgb(styledTask), cssColorToRgb('#ef5350'))

    const paletteTask = {
      attribute: { colorPalette: { backgroundColor: '#66bb6a' } },
    }
    assert.deepEqual(extractTaskBarRgb(paletteTask), cssColorToRgb('#66bb6a'))
  })

  it('builds WBS hierarchy, auto-summaries, filters, cycle guards, and dependencies', () => {
    const rows = [
      { id: 'r1', name: '要件定義', tasks: [] },
      {
        id: 'r1-1',
        parentId: 'r1',
        name: 'ヒアリング',
        tasks: [
          {
            id: 't1',
            name: '顧客ヒアリング',
            start: new Date(2026, 3, 1),
            end: new Date(2026, 3, 5),
            progress: 100,
          },
        ],
      },
      {
        id: 'r1-2',
        parentId: 'r1',
        name: '仕様書',
        tasks: [
          {
            id: 't2',
            name: '仕様書作成',
            start: new Date(2026, 3, 5),
            end: new Date(2026, 3, 9),
            progress: 50,
            dependencies: [{ taskId: 't1', type: 'SS' }],
          },
          {
            id: 't3',
            name: '除外タスク',
            start: new Date(2026, 3, 10),
            end: new Date(2026, 3, 12),
            _isFilteredOut: true,
          },
        ],
      },
      {
        id: 'r2',
        name: '完全除外行',
        tasks: [
          {
            id: 't4',
            name: '除外',
            start: new Date(2026, 3, 1),
            end: new Date(2026, 3, 2),
            _isFilteredOut: true,
          },
        ],
      },
      // 循環参照ガード検証
      { id: 'c1', parentId: 'c2', name: '循環1', tasks: [{ id: 'tc1', name: 'C1', start: new Date(2026, 3, 1), end: new Date(2026, 3, 2) }] },
      { id: 'c2', parentId: 'c1', name: '循環2', tasks: [{ id: 'tc2', name: 'C2', start: new Date(2026, 3, 2), end: new Date(2026, 3, 3) }] },
    ]

    const flat = buildFlatWbsRows(rows)
    assert.ok(!flat.some((r) => r.row.id === 'r2'), 'fully filtered out row should be excluded')
    const parentRow = flat.find((r) => r.row.id === 'r1')
    assert.ok(parentRow)
    assert.equal(parentRow.wbsNumber, '1')
    assert.equal(parentRow.isParent, true)
    assert.equal(parentRow.tasks.length, 1)
    assert.equal(parentRow.tasks[0].type, 'summary')
    assert.equal(parentRow.tasks[0].progress, 75) // 均等期間(4日+4日)で100%と50%の加重平均 = 75%

    const { entries, taskIdToNoMap } = buildSheetTaskEntries(flat)
    const t2Entry = entries.find((e) => e.task?.id === 't2')
    assert.ok(t2Entry)
    assert.equal(formatTaskDependencies(t2Entry.task, taskIdToNoMap), `${taskIdToNoMap.get('t1')} (SS)`)
    assert.ok(entries.some((e) => e.row.id === 'c1') && entries.some((e) => e.row.id === 'c2'))
  })

  it('generates timeline items for day, month, and split-hour scales', () => {
    const dayItems = generateSheetsTimelineList({
      startDate: new Date(2026, 3, 1),
      endDate: new Date(2026, 3, 5),
      scale: 'day',
      isHoliday: (d) => (d.getDate() === 3 ? { name: '特別休日', color: '#FFEDD5' } : false),
      now: new Date(2026, 3, 2),
    })
    assert.equal(dayItems.length, 5)
    assert.equal(dayItems[1].isToday, true)
    assert.equal(dayItems[2].isHoliday, true)
    assert.deepEqual(dayItems[2].customHolidayBgRgb, cssColorToRgb('#FFEDD5'))

    const monthItems = generateSheetsTimelineList({
      startDate: new Date(2026, 0, 1),
      endDate: new Date(2026, 2, 31),
      scale: 'month',
    })
    assert.equal(monthItems.length, 3)
    assert.equal(monthItems[0].groupLabel, '2026年')
    assert.equal(monthItems[0].subLabel, '1月')

    const splitHourItems = generateSheetsTimelineList({
      startDate: new Date(2026, 3, 1, 9, 0, 0),
      endDate: new Date(2026, 3, 1, 10, 59, 59),
      scale: 'hour',
      columnsPerUnit: 2,
    })
    assert.equal(splitHourItems.length, 4)
    assert.equal(splitHourItems[0].subLabel, '9')
    assert.equal(splitHourItems[1].subLabel, '')
  })
})

describe('requestBuilder', () => {
  it('sanitizes sheet titles and avoids dangerous characters', () => {
    assert.equal(sanitizeSheetsTitle("  'テスト:計画[v1]/2026?'  ", '工程表', 31), 'テスト計画v12026')
    assert.equal(sanitizeSheetsTitle('***', '工程表', 31), '工程表')
  })

  it('builds 2-sheet plan with formula-injection protection, filters, and conditional formatting', () => {
    const plan = buildGoogleSpreadsheetPlan({
      projectName: '新機能開発:フェーズ1',
      timelineScale: 'day',
      startDate: new Date(2026, 3, 1),
      endDate: new Date(2026, 3, 10),
      now: new Date(2026, 3, 2, 14, 30, 5),
      frozenColumns: 4,
      resolveUserDisplayName: (id) => (id === 'u1' ? '山田太郎' : id),
      rows: [
        {
          id: 'row-1',
          name: '=IMPORTXML("https://evil.example","//a")',
          tasks: [
            {
              id: 'task-1',
              name: '+CMD|\' /C calc\'!A0',
              start: new Date(2026, 3, 1),
              end: new Date(2026, 3, 4),
              progress: 60,
              attribute: {
                assignees: ['u1'],
                labels: [{ name: '重要', color: '#f00' }],
                deadline: '2026-04-05',
                description: '@SUM(1,2)',
              },
            },
            {
              id: 'task-2',
              name: 'リリース判定',
              type: 'milestone',
              start: new Date(2026, 3, 6),
              end: new Date(2026, 3, 6),
              dependencies: ['task-1'],
            },
          ],
        },
      ],
    })

    assert.equal(plan.title, '新機能開発フェーズ1_20260402_143005')
    assert.equal(plan.createRequest.sheets.length, 2)
    assert.equal(plan.createRequest.sheets[0].properties.sheetId, GANTT_SHEET_ID)
    assert.equal(plan.createRequest.sheets[0].properties.gridProperties.frozenRowCount, 2)
    assert.equal(plan.createRequest.sheets[0].properties.gridProperties.frozenColumnCount, 4)
    assert.equal(plan.createRequest.sheets[1].properties.sheetId, DATA_SHEET_ID)
    assert.equal(plan.createRequest.sheets[1].properties.title, '新機能開発フェーズ1_データ一覧')

    const serialized = JSON.stringify(plan)
    assert.ok(!serialized.includes('formulaValue'), 'must never emit formulaValue')
    assert.ok(serialized.includes('山田太郎'), 'should resolve assignee display name')
    assert.ok(serialized.includes('◆'), 'should render milestone symbol')
    assert.ok(serialized.includes('60%'), 'should render progress text on timeline bar')

    const hasBasicFilter = plan.updateRequests.some((r) => r.setBasicFilter?.filter.range.sheetId === DATA_SHEET_ID)
    assert.equal(hasBasicFilter, true)

    const conditionalRules = plan.updateRequests.filter((r) => r.addConditionalFormatRule)
    assert.equal(conditionalRules.length, 3)

    // 結合セル検証（テーブルヘッダー10列 + タイムライン月グループ1件）
    const merges = plan.updateRequests.filter((r) => r.mergeCells)
    assert.equal(merges.length, 11)
  })

  it('throws GoogleSheetsLimitError when cell or column limits are exceeded', () => {
    // 1時間単位で3年分 (> 18,278列)
    assert.throws(
      () =>
        buildGoogleSpreadsheetPlan({
          projectName: '超巨大プロジェクト',
          timelineScale: 'hour',
          startDate: new Date(2026, 0, 1, 0, 0),
          endDate: new Date(2028, 11, 31, 23, 0),
          rows: [{ id: '1', name: '行1', tasks: [] }],
        }),
      (err: unknown) => err instanceof GoogleSheetsLimitError,
    )
  })

  it('chunks batchUpdate requests under byte limit without losing order or items', () => {
    const plan = buildGoogleSpreadsheetPlan({
      projectName: 'チャンク検証',
      timelineScale: 'day',
      startDate: new Date(2026, 3, 1),
      endDate: new Date(2026, 3, 30),
      rows: Array.from({ length: 10 }, (_, idx) => ({
        id: `r-${idx}`,
        name: `行 ${idx}`,
        tasks: [
          {
            id: `t-${idx}`,
            name: `タスク ${idx}`,
            start: new Date(2026, 3, 1 + idx),
            end: new Date(2026, 3, 5 + idx),
            progress: 50,
          },
        ],
      })),
    })

    const singleChunk = chunkSpreadsheetRequests(plan.updateRequests, 1_500_000)
    assert.equal(singleChunk.length, 1)
    assert.equal(singleChunk[0].length, plan.updateRequests.length)

    // 意図的に小さい上限(2KB)で複数チャンク分割を確認
    const multiChunks = chunkSpreadsheetRequests(plan.updateRequests, 2000)
    assert.ok(multiChunks.length > 1)
    const flattened = multiChunks.flat()
    assert.equal(flattened.length, plan.updateRequests.length)
    assert.deepEqual(flattened, plan.updateRequests)
  })
})

describe('client', () => {
  it('calls Google Sheets REST endpoints and handles errors without leaking accessToken', async () => {
    const secretToken = 'ya29.SUPER_SECRET_TEST_TOKEN_12345'
    const calls: Array<{ url: string; authHeader: string | null; body: any }> = []

    const okFetch = async (input: RequestInfo | URL, init?: RequestInit) => {
      const headers = new Headers(init?.headers)
      calls.push({
        url: String(input),
        authHeader: headers.get('Authorization'),
        body: init?.body ? JSON.parse(String(init.body)) : null,
      })
      if (String(input).includes(':batchUpdate')) {
        return new Response(JSON.stringify({ spreadsheetId: 'sheet-abc' }), { status: 200 })
      }
      return new Response(
        JSON.stringify({
          spreadsheetId: 'sheet-abc',
          spreadsheetUrl: 'https://docs.google.com/spreadsheets/d/sheet-abc/edit',
        }),
        { status: 200 },
      )
    }

    const plan = buildGoogleSpreadsheetPlan({
      projectName: 'API検証',
      timelineScale: 'day',
      startDate: new Date(2026, 3, 1),
      endDate: new Date(2026, 3, 3),
      rows: [{ id: '1', name: 'Row', tasks: [] }],
    })

    const created = await createSpreadsheet(secretToken, plan.createRequest, okFetch)
    assert.equal(created.spreadsheetId, 'sheet-abc')
    await batchUpdateSpreadsheet(secretToken, created.spreadsheetId, plan.updateRequests, okFetch)

    assert.equal(calls.length, 2)
    assert.equal(calls[0].authHeader, `Bearer ${secretToken}`)
    assert.equal(calls[1].body.includeSpreadsheetInResponse, false)

    // 403 スコープ不足エラー検証 + トークン非露出確認
    const scopeErrFetch = async () =>
      new Response(
        JSON.stringify({
          error: {
            code: 403,
            status: 'PERMISSION_DENIED',
            message: 'Request had insufficient authentication scopes.',
            details: [{ reason: 'ACCESS_TOKEN_SCOPE_INSUFFICIENT' }],
          },
        }),
        { status: 403 },
      )

    await assert.rejects(
      () => createSpreadsheet(secretToken, plan.createRequest, scopeErrFetch),
      (err: unknown) => {
        assert.ok(err instanceof GoogleSheetsApiError)
        assert.equal(err.isScopeError, true)
        assert.equal(err.status, 403)
        assert.ok(!err.message.includes(secretToken), 'error message must never contain accessToken')
        return true
      },
    )

    // 401 認証切れエラー検証
    const authErrFetch = async () =>
      new Response(JSON.stringify({ error: { code: 401, status: 'UNAUTHENTICATED', message: 'Invalid Credentials' } }), {
        status: 401,
      })

    await assert.rejects(
      () => batchUpdateSpreadsheet(secretToken, 'sheet-abc', plan.updateRequests, authErrFetch),
      (err: unknown) => err instanceof GoogleSheetsApiError && err.isAuthError && err.status === 401,
    )
  })
})
