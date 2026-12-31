import dayjs from 'dayjs'
import {
  DEFAULT_TASK_COLOR,
  UNLABELED_VALUE,
  ZOOM_DAILY,
  ZOOM_MONTHLY,
  ZOOM_HOURLY,
  ZOOM_PERCENT,
  DEFAULT_PX_PER_DAY,
  DEFAULT_PX_PER_MONTH,
  DEFAULT_PX_PER_HOUR,
  DEFAULT_ROW_HEADER_WIDTH,
  DEFAULT_BAR_HEIGHT,
} from '@/modules/constants'
import {
  deleteGanttRow,
  deleteGanttTask,
  selectGanttChart,
  selectGanttRows,
  updateGanttRowOrder,
  upsertGanttRow,
  upsertGanttTasks,
  createSnapshot,
  loadSnapshot,
  listSnapshots,
  selectComments,
  exportProjectZip,
  upsertUser,
  selectProjectUsers,
} from '@/modules/scripts'
import { db } from '@/firebase'
import { doc, getDoc, setDoc } from 'firebase/firestore'
import { useAlert } from '@/composables/useAlert'
import { downloadBlobFromStorage } from '@/modules/zipTransfer'
import { useUndoRedo } from '@/composables/useUndoRedo'
import { useCollaboration } from '@/composables/useCollaboration'
import type { ActivityLogEntry } from '@/composables/useCollaboration'
import { useConfirm } from '@/composables/useConfirm'
import { usePrompt } from '@/composables/usePrompt'
import { useLoading } from '@/composables/useLoading'
import { useSnackbar } from '@/composables/useSnackbar'
import { useExportData } from '@/composables/useExportData'
import { getGoogleSheetsAccessToken } from '@/modules/googleSheets/auth'
import {
  GoogleSheetsApiError,
  GoogleSheetsAuthError,
  GoogleSheetsLimitError,
} from '@/modules/googleSheets/types'
import { escapeHtml, toDateString, toDateTimeString, toLocalDate, getContrastColor } from '@/modules/utils'
import { convertProjectTimeRangesToGantt, slideProjectTimeRanges } from '@/modules/timeRanges'
import {
  barContent,
  tooltip,
  countWorkingDays,
  rowHeaderContent,
  rowHeaderTooltip,
  preloadCommentsCache,
  preloadRowCommentsCache,
  createCornerContent,
  createCalendarDayContent,
  setUserDisplayNameResolver,
  renderAssigneesGridCell,
  createAssigneesCellEditor,
  createNameCellEditor,
} from '@/modules/ganttChartCustomRendering'
import { useProjectStore } from '@/stores/useProjectStore'
import { useUserStore } from '@/stores/useUserStore'
import {
  ALL_GRID_COLUMN_IDS,
  DEFAULT_GRID_COLUMNS,
  extractProjectDefaultDisplaySettings,
  hasDisplaySettingsDifference,
  hasProjectDefaultDisplaySettings as checkHasProjectDefaultDisplaySettings,
  hasSavedUserDisplayOverrides,
  normalizeGridColumnOrder,
  resolveDisplaySettings,
  resolveEffectiveDisplayDefaults,
  stripUserDisplaySettings,
  type ResolvedDisplaySettings,
} from '@/modules/displaySettings'
import type {
  BarLabelPosition,
  ColorPalette,
  CustomNonWorkingDate,
  GanttRow,
  GanttTask,
  TaskAttribute,
  TaskDependency,
  DependencyType,
  RowAttribute,
  MarkerAttribute,
  Project,
  ProjectDefaultDisplaySettings,
  ProjectSettings,
  EditingRowData,
  EditingTaskData,
  GanttDataJson,
  Label,
  Comment,
  User,
  SnapshotInfo,
} from '@functions/types/shared'
import * as holiday_jp from '@holiday-jp/holiday_jp'
import * as moguchart from '@mogura/moguchart-core'
import type { GanttChartInstance } from '@mogura/moguchart-vue'
import type { ExcelExportColumn, ExportExcelOptions } from '@mogura/moguchart-plugin-excel'
import { cloneDeep, debounce, isEqual } from 'lodash'
import { storeToRefs } from 'pinia'
import { computed, inject, nextTick, ref, watch, watchEffect, type Ref } from 'vue'

/**
 * 日本の祝日判定および祝日名を含むメタ情報を返す GanttHolidayChecker
 */
const japaneseHolidayChecker: moguchart.GanttHolidayChecker = (date: Date): moguchart.GanttHolidayResult => {
  const y = date.getFullYear()
  const m = String(date.getMonth() + 1).padStart(2, '0')
  const d = String(date.getDate()).padStart(2, '0')
  const key = `${y}-${m}-${d}`
  const holiday = (holiday_jp.holidays as Record<string, { name: string } | undefined>)[key]
  return holiday ? { name: holiday.name } : false
}

/**
 * プロジェクトのカスタム定休日と祝日判定関数を合成した GanttHolidayChecker を生成する
 */
const createProjectHolidayChecker = (
  customDates?: CustomNonWorkingDate[],
  baseIsHoliday?: moguchart.GanttHolidayChecker,
): moguchart.GanttHolidayChecker => {
  if (!customDates || customDates.length === 0) {
    return baseIsHoliday ?? (() => false)
  }

  const parsedRanges: Array<{
    startMs: number
    endMs: number
    name?: string
    color?: string
  }> = []

  for (const item of customDates) {
    if (!item || !item.start) continue
    const sMs = moguchart.parseLocalDateToStartOfDayMs(item.start)
    const eMs = moguchart.parseLocalDateToStartOfDayMs(item.end || item.start)
    if (sMs !== null && eMs !== null) {
      parsedRanges.push({
        startMs: Math.min(sMs, eMs),
        endMs: Math.max(sMs, eMs),
        name: item.name,
        color: item.color,
      })
    }
  }

  if (parsedRanges.length === 0) {
    return baseIsHoliday ?? (() => false)
  }

  return (date: Date): moguchart.GanttHolidayResult => {
    const dayStartMs = new Date(date.getFullYear(), date.getMonth(), date.getDate()).getTime()
    const matchedRanges = parsedRanges.filter((r) => dayStartMs >= r.startMs && dayStartMs <= r.endMs)
    if (matchedRanges.length === 0) {
      return baseIsHoliday ? baseIsHoliday(date) : false
    }

    let color: string | undefined
    const names: string[] = []
    const seenNames = new Set<string>()

    for (const range of matchedRanges) {
      if (!color && range.color) {
        color = range.color
      }
      const trimmed = range.name?.trim()
      if (trimmed && !seenNames.has(trimmed)) {
        seenNames.add(trimmed)
        names.push(trimmed)
      }
    }

    if (baseIsHoliday) {
      const baseMeta = moguchart.resolveHolidayMeta(baseIsHoliday(date))
      const baseName = baseMeta?.name?.trim()
      if (baseName && !seenNames.has(baseName)) {
        seenNames.add(baseName)
        names.push(baseName)
      }
    }

    return {
      name: names.length > 0 ? names.join('\n') : undefined,
      color,
    }
  }
}

const getDetail = <T>(e: T | { detail: T }): T => {
  return e && typeof e === 'object' && 'detail' in e ? (e as any).detail : e
}

import { useRoute, useRouter } from 'vue-router'
import { fetchPublicGanttChart } from '@/modules/publicApi'
import { ensureImagesCached, preloadImages } from '@/modules/imageCache'
import { deleteImagesFromStorage } from '@/modules/storageUtils'
import { useSnapshotDiff } from './useSnapshotDiff'

const getBorderStyle = (type?: string, color?: string) => {
  if (!type || type === 'none') return ''
  const isThick = type.endsWith('_thick')
  const width = isThick ? '2px' : '1px'
  const style = type.startsWith('dashed') ? 'dashed' : type.startsWith('dotted') ? 'dotted' : 'solid'
  return `border: ${width} ${style} ${color || '#000000'} !important; box-sizing: border-box; `
}

export const useGanttChartView = () => {
  const route = useRoute()
  const router = useRouter()
  const userStore = useUserStore()
  const { isLoading, setIsLoading } = useLoading()
  /** App.vue から inject: 未ログインで公開プロジェクトを閲覧中かどうか */
  const isPublicViewMode = inject<Ref<boolean>>('isPublicViewMode', ref(false))
  /** App.vue から inject: 公開閲覧モード用テーマオーバーライド */
  const publicThemeOverride = inject<Ref<'light' | 'dark' | 'system' | null>>('publicThemeOverride', ref(null))

  /** プロジェクト関係者（権限者およびタスク担当者）のユーザー一覧 */
  const projectUsers = ref<User[]>([])

  const loadProjectUsers = async (pId: string) => {
    if (!pId || isPublicViewMode.value) return
    try {
      const users = await selectProjectUsers(pId)
      projectUsers.value = users || []
    } catch (e) {
      console.warn('[useGanttChartView] Failed to load project users:', e)
    }
  }

  /** 過去に入力したことのあるメールアドレスを User[] 形式で返す（補完候補用） */
  const authorityHistoryUsers = computed<User[]>(() => {
    const history = userStore.currentUser?.attribute?.authorityInputHistory ?? []
    return history
      .filter((entry) => typeof entry === 'string' && entry.includes('@'))
      .map((entry) => ({
        id: entry,
        email: entry,
        attribute: {},
      }))
  })

  /** タスク編集ダイアログや担当者補完で使用するユーザー一覧（プロジェクトメンバー＋過去のコラボレーター） */
  const taskUsers = computed<User[]>(() => {
    const userMap = new Map<string, User>()
    // 1. 現在のプロジェクトメンバー
    for (const u of projectUsers.value) {
      if (u.email) userMap.set(u.email, u)
      if (u.id) userMap.set(u.id, u)
    }
    // 2. 過去に関わったコラボレーター
    for (const u of userStore.collaborators) {
      const key = u.email || u.id
      if (key && !userMap.has(key)) {
        userMap.set(key, u)
      }
    }
    // 3. 過去の履歴フォールバック
    for (const u of authorityHistoryUsers.value) {
      const key = u.email || u.id
      if (key && !userMap.has(key)) {
        userMap.set(key, u)
      }
    }
    return Array.from(new Set(userMap.values()))
  })


  /** UID や Email から表示名（displayName）を解決する関数 */
  const resolveUserDisplayName = (identifier: string): string => {
    if (!identifier) return ''
    if (
      userStore.currentUser &&
      (userStore.currentUser.id === identifier || userStore.currentUser.email === identifier)
    ) {
      return userStore.currentUser.displayName || userStore.currentUser.email || identifier
    }
    const member = projectUsers.value.find((u) => u.id === identifier || u.email === identifier)
    if (member?.displayName) return member.displayName
    if (member?.email) return member.email

    const collaborator = userStore.collaborators.find((u) => u.id === identifier || u.email === identifier)
    if (collaborator?.displayName) return collaborator.displayName
    if (collaborator?.email) return collaborator.email

    const matched = authorityHistoryUsers.value.find((u) => u.id === identifier || u.email === identifier)
    if (matched?.displayName && matched.displayName !== matched.email) return matched.displayName

    return identifier
  }

  watchEffect(() => {
    setUserDisplayNameResolver(resolveUserDisplayName)
  })

  // --- 設定値 ---
  const selectedFilterLabelNames = ref<string[]>([])
  const selectedRowFilterLabelNames = ref<string[]>([]) // 行フィルター（コーナーセル用）
  const searchText = ref('')
  const searchIncludeRows = ref(false)
  const chartStartStr = ref('2025-12-15')
  const chartEndStr = ref('2026-03-31')
  // --- 表示倍率（ズーム倍率）と連動値 ---
  const zoomPercent = ref<number>(ZOOM_PERCENT.default)
  /**
   * GanttChart の option.zoom.initialPercent に渡す初期倍率。
   * ピンチズームやホイールズーム中に毎フレーム chartOption が再生成されるのを防ぐため、
   * チャート側からの zoom-change 同期では更新せず、設定復元時や未マウント時の外部変更でのみ更新する。
   */
  const initialZoomPercent = ref<number>(ZOOM_PERCENT.default)
  let lastChartReportedZoomPercent: number | null = null
  const zoomScale = computed(() => zoomPercent.value / 100)
  const fontScale = computed(() => zoomScale.value)
  const isExporting = ref(false)

  // 基準値（等倍・100%時の値）
  const basePxPerDay = ref(DEFAULT_PX_PER_DAY)
  const basePxPerMonth = ref(DEFAULT_PX_PER_MONTH)
  const basePxPerHour = ref(DEFAULT_PX_PER_HOUR)
  const baseRowHeaderWidth = ref(DEFAULT_ROW_HEADER_WIDTH)
  const baseBarHeight = ref(DEFAULT_BAR_HEIGHT)

  // マルチカラムグリッド設定
  const gridEnabled = ref(false)
  const gridEditable = ref(true)
  const gridShowFooter = ref(false)
  const gridColumns = ref<string[]>([...DEFAULT_GRID_COLUMNS])
  const gridColumnOrder = ref<string[]>([...ALL_GRID_COLUMN_IDS])
  const gridColumnWidths = ref<Record<string, number>>({})

  // 実効値（ズーム連動）
  const pxPerDay = computed(() => Math.max(8, Math.round(basePxPerDay.value * zoomScale.value)))
  /** 日単位モードで縮小時に週表示へ切り替える閾値判定（boolean化により閾値跨ぎ時のみ chartOption を更新） */
  const isCompactDailyCalendar = computed(() => pxPerDay.value < 20)
  const pxPerMonth = computed(() => Math.max(10, Math.round(basePxPerMonth.value * zoomScale.value)))
  const pxPerHour = computed(() => Math.max(20, Math.round(basePxPerHour.value * zoomScale.value)))
  const effectiveRowHeaderWidth = computed(() =>
    Math.max(60, Math.min(600, Math.round(baseRowHeaderWidth.value * zoomScale.value))),
  )
  const effectiveBarHeight = computed(() =>
    Math.max(16, Math.round(baseBarHeight.value * Math.max(0.7, Math.min(1.5, 1 + (zoomScale.value - 1) * 0.7)))),
  )

  // 互換性のためのエイリアス
  const rowHeaderWidth = effectiveRowHeaderWidth
  const barHeight = effectiveBarHeight
  const barMargin = ref(4)
  const barCornerRadius = ref(4)
  const labelWidth = ref(150)
  const showHiddenRows = ref(false)
  const showCurrentTimeLine = ref(true)
  const showQuarters = ref(false)
  const barShadowLevel = ref<'none' | 'small' | 'medium' | 'large'>('medium')
  const barLabelPosition = ref<BarLabelPosition>('inside')
  const readonlyMode = ref(false)
  const showCriticalPath = ref(false)
  const showSummaryTasks = ref(true)
  const showDeadlines = ref(true)
  const showTimeRanges = ref(true)
  const showProgressLine = ref(false)
  const progressLineBaseDate = ref('')
  const showFloat = ref(false)
  const floatMode = ref<'total' | 'free' | 'both'>('both')
  const showFloatLabel = ref(true)
  const showMinimap = ref(true)
  const minimapWidth = ref(200)
  const minimapOpacity = ref(1)
  const minimapCollapsed = ref(false)
  const isMinimapReady = ref(false)
  const manualAddRowCount = ref(1)

  const isUnassignedTasksOpen = ref(false)
  const isSnapshotListDialogVisible = ref(false)

  // --- 自動スナップショット（変更履歴）---
  /** 最後に自動スナップショットを保存した時刻のメモリキャッシュ */
  let autoSnapshotLastAtCache: string | null = null
  /** キャッシュが初期化済みかどうか */
  let autoSnapshotCacheInitialized = false

  /**
   * インターバル経過後の変更であれば、変更前のスナップショットを自動保存する。
   * fire-and-forget で呼び出し、UIをブロックしない。
   */
  const maybeAutoSnapshot = async () => {
    try {
      const intervalMinutes = currentProject.value?.attribute?.historyIntervalMinutes
      if (!intervalMinutes || intervalMinutes <= 0) return
      if (!projectId.value || isSnapshotMode.value) return

      const projectDocRef = doc(db, 'projects', projectId.value)

      // 初回のみ Firestore からキャッシュを読み込む
      if (!autoSnapshotCacheInitialized) {
        try {
          const snap = await getDoc(projectDocRef)
          autoSnapshotLastAtCache = snap.data()?.autoSnapshotLastAt || null
        } catch {
          // Firestore 読み込み失敗時はキャッシュなしで続行
        }
        autoSnapshotCacheInitialized = true
      }

      const now = Date.now()
      const intervalMs = intervalMinutes * 60 * 1000

      if (autoSnapshotLastAtCache) {
        const lastAt = new Date(autoSnapshotLastAtCache).getTime()
        if (now - lastAt < intervalMs) return
      }

      // 先に Firestore のタイムスタンプを更新（他ユーザーとの重複防止）
      const nowIso = new Date().toISOString()
      autoSnapshotLastAtCache = nowIso
      try {
        await setDoc(projectDocRef, { autoSnapshotLastAt: nowIso }, { merge: true })
      } catch {
        // Firestore 書き込み失敗でもスナップショット作成は試みる
      }

      // スナップショットを作成（変更前のDB状態を確保するためawaitする）
      try {
        await createSnapshot({ projectId: projectId.value, displayName: '自動履歴' })
      } catch (err) {
        console.warn('[AutoSnapshot] Failed to create auto snapshot:', err)
      }
    } catch (err) {
      console.warn('[AutoSnapshot] Error in maybeAutoSnapshot:', err)
    }
  }

  // --- 状態 ---
  const projectStore = useProjectStore()
  const {
    projects,
    currentProjectId: storeProjectId,
    currentRole: storeRole,
    currentProject: storeProject,
  } = storeToRefs(projectStore)
  const { fetchProjects, setProjectId, clear: clearProjectStore } = projectStore

  const isSnapshotMode = computed(() => !!route.params.snapshotName)
  const snapshotProject = ref<Project | null>(null)

  const projectId = computed(() =>
    isSnapshotMode.value
      ? ((Array.isArray(route.params.projectId) ? route.params.projectId[0] : route.params.projectId) as string)
      : storeProjectId.value,
  )
  const currentProject = computed(() => (isSnapshotMode.value ? snapshotProject.value : storeProject.value))
  const currentRole = computed(() => (isSnapshotMode.value ? 'viewer' : storeRole.value))

  /**
   * マルチカラムグリッド表示時の列ヘッダ表示幅（表示対象カラムの合計幅）
   */
  const baseGridRowHeaderWidth = computed(() => {
    const granularity = currentProject.value?.attribute?.granularity
    const isMonthly = granularity === 'monthly'
    const isHourly = granularity === 'hourly'
    const calendarMode: moguchart.AutoScheduleCalendarMode =
      isMonthly || isHourly
        ? 'calendar'
        : currentProject.value?.attribute?.autoScheduleCalendarMode || 'calendar'
    const hasWorkingDays = !isMonthly && !isHourly && calendarMode !== 'calendar'
    const enableProgress = currentProject.value?.attribute?.enableProgress !== false

    const orderedColumnIds = normalizeGridColumnOrder(gridColumnOrder.value)
    const rawColumns: moguchart.GanttColumn[] = orderedColumnIds
      .filter((id) => {
        if (id === 'progress') return enableProgress
        if (id === 'workingDays') return hasWorkingDays
        return true
      })
      .map((id) => ({
        id,
        visible: id === 'name' ? true : gridColumns.value.includes(id),
        ...(gridColumnWidths.value[id] ? { width: gridColumnWidths.value[id] } : {}),
        ...(id === 'assignees' ? { width: gridColumnWidths.value[id] ?? 100 } : {}),
        ...(id === 'workingDays' ? { width: gridColumnWidths.value[id] ?? 80 } : {}),
      }))

    const normalized = moguchart.normalizeGridColumns(rawColumns, undefined, isMonthly, isHourly)
    return normalized
      .filter((col) => col.visible !== false)
      .reduce((sum, col) => sum + (col.width ?? 100), 0)
  })
  const effectiveGridRowHeaderWidth = baseGridRowHeaderWidth

  const ganttChartRef = ref<GanttChartInstance | null>(null)

  /**
   * ガントチャートのスクロール位置を左上（0, 0）にリセットする
   */
  const resetScroll = async () => {
    await nextTick()
    const chart = ganttChartRef.value
    if (chart) {
      if (chart.updateComplete) {
        await chart.updateComplete
      }
      chart.resetScroll()
      requestAnimationFrame(() => {
        chart.resetScroll()
      })
    }
  }

  /**
   * カレンダーを今日の日付へスムーズスクロールする
   */
  const scrollToToday = () => {
    const chart = ganttChartRef.value
    if (!chart) return
    const today = new Date()
    const start = chartStartStr.value ? toLocalDate(chartStartStr.value) : null
    const end = chartEndStr.value ? toLocalDate(chartEndStr.value) : null
    if (start && end) {
      const startMs = new Date(start.getFullYear(), start.getMonth(), start.getDate()).getTime()
      const endMs = new Date(end.getFullYear(), end.getMonth(), end.getDate(), 23, 59, 59, 999).getTime()
      const todayMs = today.getTime()
      if (todayMs < startMs || todayMs > endMs) {
        snackbar({ message: '今日の日付は現在のカレンダー表示期間外です。', color: 'info' })
      }
    }
    chart.scrollToToday({ align: 'center', behavior: 'smooth' })
  }

  const handleSelectProject = (id: string) => {
    if (storeProjectId.value === id) {
      loadData(id, { resetScroll: true })
    } else {
      setProjectId(id)
    }
  }

  // プロジェクトの変更に応じてブラウザのタブタイトルと期間を更新
  const DEFAULT_DOCUMENT_TITLE = 'MoguChart｜エンジニア・PMのための爆速Webガントチャート・WBS工程表'
  watch(
    currentProject,
    (project) => {
      document.title = project?.name ? `${project.name} - MoguChart` : DEFAULT_DOCUMENT_TITLE
      if (project && !isSnapshotMode.value) {
        chartStartStr.value = project.start
        chartEndStr.value = project.end
      }
    },
    { immediate: true },
  )

  // プロジェクト設定を保存する共通関数（debounce付き）
  // --- コメントサイドバー設定 ---
  const commentSidebarOpen = ref(false)
  // commentSidebarWidth は「開いたときの幅」を保持する（閉じても50に上書きしない）
  const commentSidebarWidth = ref(320)
  const CLOSED_SIDEBAR_WIDTH = 50
  const effectiveCommentSidebarWidth = computed(() =>
    commentSidebarOpen.value ? commentSidebarWidth.value : CLOSED_SIDEBAR_WIDTH,
  )

  /** 設定復元中ガード（復元によるリアクティブ更新がユーザー個別設定として誤保存されるのを防ぐ） */
  let restoringSettingsDepth = 0
  let pendingProjectSettings: Partial<ProjectSettings> = {}
  let pendingProjectSettingsProjectId: string | null = null

  const flushSaveProjectSettings = debounce(async () => {
    const targetProjectId = pendingProjectSettingsProjectId
    const settingsToSave = pendingProjectSettings
    pendingProjectSettings = {}
    pendingProjectSettingsProjectId = null

    if (isPublicViewMode.value || !targetProjectId || Object.keys(settingsToSave).length === 0) return
    if (userStore.user) {
      const currentSettings = userStore.user.attribute.projectSettings?.[targetProjectId] || {}
      const newSettings = { ...currentSettings, ...settingsToSave }

      const projectSettings = { ...userStore.user.attribute.projectSettings }
      projectSettings[targetProjectId] = newSettings

      userStore.user.attribute = {
        ...userStore.user.attribute,
        projectSettings,
      }
      await userStore.saveUser(userStore.user)
    }
  }, 500)

  const saveProjectSettings = (settings: Partial<ProjectSettings>) => {
    // 設定復元中・公開閲覧モードではユーザー設定を保存しない
    if (restoringSettingsDepth > 0 || isPublicViewMode.value) return
    if (!userStore.user || !projectId.value) return

    if (pendingProjectSettingsProjectId && pendingProjectSettingsProjectId !== projectId.value) {
      // プロジェクト切替直後の混在を防ぐため別プロジェクト宛てバッファは破棄
      flushSaveProjectSettings.cancel()
      pendingProjectSettings = {}
    }

    pendingProjectSettingsProjectId = projectId.value
    pendingProjectSettings = { ...pendingProjectSettings, ...settings }
    flushSaveProjectSettings()
  }

  // zoomPercent変更時に保存 & coreチャートに反映
  watch(zoomPercent, (newValue) => {
    if (isExporting.value) return
    const isFromChart = lastChartReportedZoomPercent === newValue
    lastChartReportedZoomPercent = null

    if (!isFromChart) {
      const chart = ganttChartRef.value
      if (chart && typeof chart.getZoomPercent === 'function') {
        if (chart.getZoomPercent() !== newValue) {
          chart.zoomToPercent(newValue)
        }
      } else {
        initialZoomPercent.value = newValue
      }
    }

    saveProjectSettings({
      zoomPercent: newValue,
    })
  })

  // チャートインスタンスの再マウント時に現在の zoomPercent と initialZoomPercent を同期
  watch(ganttChartRef, (chart) => {
    if (!chart) {
      initialZoomPercent.value = zoomPercent.value
      return
    }
    if (typeof chart.getZoomPercent === 'function' && chart.getZoomPercent() !== zoomPercent.value) {
      chart.zoomToPercent(zoomPercent.value)
    }
  })

  // カレンダー基準幅変更時に保存
  watch(basePxPerDay, (newValue) => {
    saveProjectSettings({ basePxPerDay: newValue })
  })

  watch(basePxPerMonth, (newValue) => {
    saveProjectSettings({ basePxPerMonth: newValue })
  })

  watch(basePxPerHour, (newValue) => {
    saveProjectSettings({ basePxPerHour: newValue })
  })

  // 行ヘッダー基準幅変更時に保存
  watch(baseRowHeaderWidth, (newValue) => {
    saveProjectSettings({
      baseRowHeaderWidth: newValue,
    })
  })

  // マルチカラムグリッドの表示切替やカラム幅変更時にチャートの行ヘッダー幅を同期
  watch([gridEnabled, baseGridRowHeaderWidth, baseRowHeaderWidth], ([enabled, gridWidth, rowWidth]) => {
    const el = ganttChartRef.value?.element
    if (!el) return
    if (enabled) {
      el.baseRowHeaderWidth = gridWidth
      el.currentRowHeaderWidth = gridWidth
      ;(el as any)._userResizedHeaderWidth = gridWidth
      ;(el as any).currentGridScrollLeft = 0
    } else {
      el.baseRowHeaderWidth = rowWidth
      el.currentRowHeaderWidth = el.effectiveRowHeaderWidth
      ;(el as any)._userResizedHeaderWidth = el.currentRowHeaderWidth
      ;(el as any).currentGridScrollLeft = 0
    }
  })

  // マルチカラムグリッド設定変更時に個別保存（未変更項目を巻き込んで個人上書きにしない）
  watch(gridEnabled, (enabled) => {
    saveProjectSettings({ gridEnabled: enabled })
  })

  watch(gridEditable, (editable) => {
    saveProjectSettings({ gridEditable: editable })
  })

  watch(gridShowFooter, (showFooter) => {
    saveProjectSettings({ gridShowFooter: showFooter })
  })

  watch(
    gridColumns,
    (cols) => {
      saveProjectSettings({
        gridColumns: [...cols],
        gridWorkingDaysInitialized: true,
      })
    },
    { deep: true },
  )

  watch(
    gridColumnOrder,
    (newOrder) => {
      saveProjectSettings({ gridColumnOrder: [...newOrder] })
    },
    { deep: true },
  )

  watch(
    gridColumnWidths,
    (newWidths) => {
      saveProjectSettings({ gridColumnWidths: { ...newWidths } })
    },
    { deep: true },
  )

  // 選択ラベル変更時に保存
  watch(
    selectedFilterLabelNames,
    (newLabels) => {
      saveProjectSettings({ selectedLabels: newLabels })
    },
    { deep: true },
  )

  // 非表示行の表示設定変更時に保存
  watch(showHiddenRows, (newValue) => {
    saveProjectSettings({ showHiddenRows: newValue })
  })

  // 現在時刻線の表示設定変更時に保存
  watch(showCurrentTimeLine, (newValue) => {
    saveProjectSettings({ showCurrentTimeLine: newValue })
  })

  // バーの影段階設定変更時に保存
  watch(barShadowLevel, (newValue) => {
    saveProjectSettings({ barShadowLevel: newValue })
  })

  // 四半期表示設定変更時に保存
  watch(showQuarters, (newValue) => {
    saveProjectSettings({ showQuarters: newValue })
  })

  // タスク名の表示位置設定変更時に保存
  watch(barLabelPosition, (newValue) => {
    saveProjectSettings({ barLabelPosition: newValue })
  })

  // 読み取り専用モード変更時に保存
  watch(readonlyMode, (newValue) => {
    saveProjectSettings({ readonlyMode: newValue })
  })

  // クリティカルパス表示設定変更時に保存
  watch(showCriticalPath, (newValue) => {
    saveProjectSettings({ showCriticalPath: newValue })
  })

  // サマリータスク表示設定変更時に保存
  watch(showSummaryTasks, (newValue) => {
    saveProjectSettings({ showSummaryTasks: newValue })
  })

  // デッドライン表示設定変更時に保存
  watch(showDeadlines, (newValue) => {
    saveProjectSettings({ showDeadlines: newValue })
  })

  // 期間ハイライト表示設定変更時に保存
  watch(showTimeRanges, (newValue) => {
    saveProjectSettings({ showTimeRanges: newValue })
  })

  // イナズマ線表示設定変更時に保存
  watch(showProgressLine, (newValue) => {
    saveProjectSettings({ showProgressLine: newValue })
  })

  // イナズマ線基準日変更時に保存
  watch(progressLineBaseDate, (newValue) => {
    saveProjectSettings({ progressLineBaseDate: newValue || undefined })
  })

  // フロート表示設定変更時に保存
  watch(showFloat, (newValue) => {
    saveProjectSettings({ showFloat: newValue })
  })

  // フロート表示種別変更時に保存
  watch(floatMode, (newValue) => {
    saveProjectSettings({ floatMode: newValue })
  })

  // フロートラベル表示設定変更時に保存
  watch(showFloatLabel, (newValue) => {
    saveProjectSettings({ showFloatLabel: newValue })
  })

  // ミニマップ表示設定変更時に保存
  watch(showMinimap, (newValue) => {
    saveProjectSettings({ showMinimap: newValue })
  })

  // ミニマップ幅変更時に保存
  watch(minimapWidth, (newValue) => {
    saveProjectSettings({ minimapWidth: newValue })
  })

  // ミニマップ不透明度変更時に保存
  watch(minimapOpacity, (newValue) => {
    saveProjectSettings({ minimapOpacity: newValue })
  })

  // ミニマップ折りたたみ（最小化）設定変更時に保存
  watch(minimapCollapsed, (newValue) => {
    saveProjectSettings({ minimapCollapsed: newValue })
  })

  // バー基準高さ変更時に保存
  watch(baseBarHeight, (newValue) => {
    saveProjectSettings({ baseBarHeight: newValue })
  })

  // コメントサイドバー開閉状態・幅変更時に保存
  watch([commentSidebarOpen, commentSidebarWidth], ([newOpen, newWidth]) => {
    saveProjectSettings({ commentSidebarOpen: newOpen, commentSidebarWidth: newWidth })
  })

  /**
   * 解決済みの表示設定を各 ref に反映する（復元ガード付きで誤保存を防止）
   */
  const applyResolvedDisplaySettings = (resolved: ResolvedDisplaySettings) => {
    restoringSettingsDepth++
    basePxPerDay.value = resolved.basePxPerDay
    basePxPerMonth.value = resolved.basePxPerMonth
    basePxPerHour.value = resolved.basePxPerHour
    baseRowHeaderWidth.value = resolved.baseRowHeaderWidth
    initialZoomPercent.value = resolved.zoomPercent
    zoomPercent.value = resolved.zoomPercent
    gridEnabled.value = resolved.gridEnabled
    gridEditable.value = resolved.gridEditable
    gridShowFooter.value = resolved.gridShowFooter
    gridColumns.value = [...resolved.gridColumns]
    gridColumnWidths.value = { ...resolved.gridColumnWidths }
    showHiddenRows.value = resolved.showHiddenRows
    showCurrentTimeLine.value = resolved.showCurrentTimeLine
    showQuarters.value = resolved.showQuarters
    barShadowLevel.value = resolved.barShadowLevel
    barLabelPosition.value = resolved.barLabelPosition
    baseBarHeight.value = resolved.baseBarHeight
    showCriticalPath.value = resolved.showCriticalPath
    showSummaryTasks.value = resolved.showSummaryTasks
    showDeadlines.value = resolved.showDeadlines
    showTimeRanges.value = resolved.showTimeRanges
    showProgressLine.value = resolved.showProgressLine
    progressLineBaseDate.value = resolved.progressLineBaseDate
    showFloat.value = resolved.showFloat
    floatMode.value = resolved.floatMode
    showFloatLabel.value = resolved.showFloatLabel
    showMinimap.value = resolved.showMinimap
    minimapOpacity.value = resolved.minimapOpacity

    // zoomPercent / baseRowHeaderWidth の値が同じで watch が発火しない場合でもチャート側と同期を保つ
    const chart = ganttChartRef.value
    const el = chart?.element
    if (el && !resolved.gridEnabled) {
      el.baseRowHeaderWidth = resolved.baseRowHeaderWidth
    }
    if (chart && typeof chart.getZoomPercent === 'function' && chart.getZoomPercent() !== resolved.zoomPercent) {
      chart.zoomToPercent(resolved.zoomPercent)
    }
    if (el && !resolved.gridEnabled) {
      el.baseRowHeaderWidth = resolved.baseRowHeaderWidth
      el.currentRowHeaderWidth = el.effectiveRowHeaderWidth
      ;(el as any)._userResizedHeaderWidth = el.currentRowHeaderWidth
      ;(el as any).currentGridScrollLeft = 0
    }

    nextTick(() => {
      restoringSettingsDepth = Math.max(0, restoringSettingsDepth - 1)
    })
  }

  /**
   * 表示設定以外の個人固有プロジェクト設定（サイドバー・フィルター・読み取り専用等）を復元する
   */
  const applyPersonalNonDisplaySettings = (settings?: ProjectSettings) => {
    restoringSettingsDepth++
    gridColumnOrder.value = normalizeGridColumnOrder(settings?.gridColumnOrder)
    selectedFilterLabelNames.value = settings?.selectedLabels ? [...settings.selectedLabels] : []
    readonlyMode.value = settings?.readonlyMode ?? false
    minimapWidth.value =
      typeof settings?.minimapWidth === 'number' && settings.minimapWidth >= 40 ? settings.minimapWidth : 200
    minimapCollapsed.value = settings?.minimapCollapsed ?? false
    commentSidebarOpen.value = settings?.commentSidebarOpen ?? false
    commentSidebarWidth.value =
      settings?.commentSidebarWidth && settings.commentSidebarWidth >= 220 ? settings.commentSidebarWidth : 320

    nextTick(() => {
      restoringSettingsDepth = Math.max(0, restoringSettingsDepth - 1)
    })
  }

  let lastRestoredContextKey = ''
  let lastAppliedProjectDefaults: ProjectDefaultDisplaySettings | undefined = undefined
  let lastAppliedDefaultsProjectId = ''

  // プロジェクト・ユーザー・プロジェクトデフォルト設定が変わったら設定を復元
  // 公開閲覧モード（userStore.user === null）およびスナップショット閲覧モードにも対応
  watch(
    [
      () => userStore.user?.id ?? null,
      projectId,
      () => currentProject.value?.id ?? null,
      () => currentProject.value?.attribute?.defaultDisplaySettings,
    ],
    ([newUserId, newProjectId, loadedProjectId, projectDefaults]) => {
      if (!newProjectId) return

      const contextKey = `${newUserId ?? 'guest'}:${newProjectId}`
      const matchedProjectDefaults = loadedProjectId === newProjectId ? projectDefaults : undefined
      const userSettings = newUserId ? userStore.user?.attribute?.projectSettings?.[newProjectId] : undefined

      if (contextKey !== lastRestoredContextKey) {
        // 別プロジェクトまたは別ユーザーへ切り替わった場合は未保存バッファをクリアして全設定を復元
        flushSaveProjectSettings.cancel()
        pendingProjectSettings = {}
        pendingProjectSettingsProjectId = null

        lastRestoredContextKey = contextKey
        lastAppliedDefaultsProjectId = loadedProjectId === newProjectId ? newProjectId : ''
        lastAppliedProjectDefaults = matchedProjectDefaults ? cloneDeep(matchedProjectDefaults) : undefined

        applyResolvedDisplaySettings(resolveDisplaySettings(userSettings, matchedProjectDefaults))
        applyPersonalNonDisplaySettings(userSettings)
        return
      }

      // 同一プロジェクトで currentProject が非同期ロードされた、または defaultDisplaySettings が更新された場合
      if (
        loadedProjectId === newProjectId &&
        (lastAppliedDefaultsProjectId !== newProjectId || !isEqual(lastAppliedProjectDefaults, matchedProjectDefaults))
      ) {
        lastAppliedDefaultsProjectId = newProjectId
        lastAppliedProjectDefaults = matchedProjectDefaults ? cloneDeep(matchedProjectDefaults) : undefined
        applyResolvedDisplaySettings(resolveDisplaySettings(userSettings, matchedProjectDefaults))
      }
    },
    { immediate: true, deep: true },
  )

  const rows = ref<moguchart.GanttRow[]>([])
  const {
    comparingSnapshotData,
    comparingSnapshotInfo,
    isSnapshotDiffLoading,
    isDiffSummaryDialogVisible,
    baselinePosition,
    diffHighlightOnly,
    isDiffActive,
    diffSummary,
    diffTaskIds,
    applyBaselineToRows,
    startSnapshotDiff,
    stopSnapshotDiff,
    updateSnapshotDisplayName,
  } = useSnapshotDiff(rows)

  const handleCompareSnapshot = async (item: any) => {
    if (!projectId.value) return
    isSnapshotListDialogVisible.value = false
    const success = await startSnapshotDiff(projectId.value, item)
    if (success && item.name) {
      router.replace({
        query: {
          ...route.query,
          compare: item.name,
        },
      })
    }
  }

  const handleClearCompareSnapshot = () => {
    stopSnapshotDiff()
    const query = { ...route.query }
    delete query.compare
    delete query.diff
    router.replace({ query })
  }

  const handleSnapshotRenamed = ({ name, displayName }: { name: string; displayName: string }) => {
    updateSnapshotDisplayName(name, displayName)
  }

  // URLクエリ (?compare=xxx または ?diff=xxx) で指定された差分比較スナップショットID
  const compareQueryId = computed(() => {
    const q = route.query.compare || route.query.diff
    return (Array.isArray(q) ? q[0] : q) as string | undefined
  })

  // URLから差分比較対象のプロジェクトIDを即座に特定
  const targetCompareProjectId = computed(() => {
    const id = route.params.id || route.params.projectId
    const routeId = (Array.isArray(id) ? id[0] : id) as string | undefined
    return routeId || projectId.value
  })

  // URLクエリに差分比較パラメータがある場合、認証完了後に即時フェッチ開始（プロジェクトデータ読み込みと並列で実行）
  let isInitiatingCompareFromQuery = false
  watch(
    [() => targetCompareProjectId.value, () => compareQueryId.value, () => userStore.user],
    async ([pId, compareId, user]) => {
      if (!pId || !compareId || isSnapshotMode.value) return
      // ユーザー認証が完了するまで Callable Functions を実行できないため待機
      if (!user && !isPublicViewMode.value) return
      // 既に同じスナップショットを差分比較中、または現在開始処理中であればスキップ
      if (comparingSnapshotInfo.value?.name === compareId || isInitiatingCompareFromQuery) return

      isInitiatingCompareFromQuery = true
      try {
        // 1. スナップショット一覧取得（表示名・日時の特定用）を並行開始
        const listPromise = listSnapshots(pId).catch((err) => {
          console.warn('[useGanttChartView] Failed to fetch snapshot list for displayName:', err)
          return [] as SnapshotInfo[]
        })

        // 2. スナップショットデータ（ZIP）の取得を並行で即時開始
        const diffPromise = startSnapshotDiff(pId, { name: compareId, createdAt: '' }, { silent: true })

        // 3. 一覧が先に取得でき次第、即時表示名・作成日時を反映
        listPromise.then((snapshots) => {
          const found = snapshots.find((s) => s.name === compareId)
          if (found) {
            updateSnapshotDisplayName(compareId, found.displayName || found.name, found.createdAt)
          }
        })

        const success = await diffPromise

        // 4. データ取得完了時にも念のため最新の一覧データから表示名を確実に反映
        const snapshots = await listPromise
        const found = snapshots.find((s) => s.name === compareId)
        if (found) {
          updateSnapshotDisplayName(compareId, found.displayName || found.name, found.createdAt)
        }

        if (!success) {
          // 該当スナップショットが存在しない等で失敗した場合はクエリを解除
          const query = { ...route.query }
          delete query.compare
          delete query.diff
          router.replace({ query })
        }
      } finally {
        isInitiatingCompareFromQuery = false
      }
    },
    { immediate: true },
  )

  // ブラウザの戻る・進む操作で URL から compare クエリが消えたら差分比較を解除
  watch(compareQueryId, (newCompareId) => {
    if (!newCompareId && isDiffActive.value) {
      stopSnapshotDiff()
    }
  })

  const handleJumpToTask = async (taskId: string) => {
    if (!taskId) return
    const targetTaskId = String(taskId)

    // 1. 対象タスクが存在する行を探し、親行が折りたたまれていれば展開する
    let targetRow: moguchart.GanttRow | undefined
    for (const row of rows.value) {
      const foundTask = row.tasks?.find((t) => String(t.id) === targetTaskId)
      if (foundTask) {
        targetRow = row
        break
      }
    }

    if (targetRow) {
      let currentParentId = (targetRow as any).parentId
      let needUpdate = false
      while (currentParentId != null) {
        const parentRow = rows.value.find((r) => String(r.id) === String(currentParentId))
        if (parentRow) {
          if ((parentRow as any).collapsed) {
            ;(parentRow as any).collapsed = false
            needUpdate = true
          }
          currentParentId = (parentRow as any).parentId
        } else {
          break
        }
      }
      if (needUpdate) {
        rows.value = [...rows.value]
      }
    }

    // 2. ダイアログのクローズとDOM更新を待機
    await nextTick()
    setTimeout(async () => {
      const chartInstance = ganttChartRef.value
      const chartEl =
        (chartInstance?.element as any) ||
        (chartInstance as any)?.$el ||
        (document.querySelector('gantt-chart') as any)

      if (!chartEl) return

      // レンダリング更新完了を待機
      if (chartEl.updateComplete) {
        await chartEl.updateComplete
      }

      // タスクを選択状態にしてハイライト
      if (typeof chartEl.selectTask === 'function') {
        chartEl.selectTask(targetTaskId)
      } else if (typeof (chartInstance as any)?.selectTask === 'function') {
        ;(chartInstance as any).selectTask(targetTaskId)
      }

      // スクロール実行
      if (typeof chartEl.scrollToTask === 'function') {
        chartEl.scrollToTask(targetTaskId)
      } else if (typeof (chartInstance as any)?.scrollToTask === 'function') {
        ;(chartInstance as any).scrollToTask(targetTaskId)
      }
    }, 120)
  }

  const selectedRowIds = ref<string[]>([])
  const selectedTaskIds = ref<string[]>([])

  const availableLabels = computed(() => {
    const labelMap = new Map<string, string>() // name -> color
    rows.value.forEach((row) => {
      if (row.tasks) {
        row.tasks.forEach((task) => {
          const attribute = (task as any).attribute as TaskAttribute | undefined
          const labels = attribute?.labels
          if (labels && Array.isArray(labels)) {
            labels.forEach((l: any) => {
              if (l && l.name) {
                labelMap.set(l.name, l.color || '#9e9e9e')
              }
            })
          }
        })
      }
    })
    return Array.from(labelMap.entries()).map(([name, color]) => ({ name, color }))
  })


  const availableRowLabels = computed(() => {
    const labelMap = new Map<string, string>() // name -> color
    rows.value.forEach((row) => {
      const rowAttr = (row as any).attribute as RowAttribute | undefined
      const labels = rowAttr?.labels
      if (labels && Array.isArray(labels)) {
        labels.forEach((l: any) => {
          if (l && l.name) {
            labelMap.set(l.name, l.color || '#9e9e9e')
          }
        })
      }
    })
    return Array.from(labelMap.entries()).map(([name, color]) => ({ name, color }))
  })


  /**
   * 他ユーザー編集中のタスクにハイライトスタイルを付与するヘルパー
   */
  const applyRemoteEditingHighlight = (
    task: moguchart.GanttTask,
    editingMap: Map<string, { color: string; displayName: string }>,
  ): moguchart.GanttTask => {
    const editing = editingMap.get(String(task.id))
    if (!editing) return task

    const newTask = { ...task }
    const styleStr = (newTask as any).style || ''
    const separator = styleStr && !styleStr.trim().endsWith(';') ? ';' : ''
    const highlightStyle = `${styleStr}${separator} outline: 2.5px solid ${editing.color}; outline-offset: 2px; box-shadow: 0 0 8px 2px ${editing.color}66; animation: collab-pulse 2s ease-in-out infinite;`
    Object.assign(newTask, { style: highlightStyle })
    return newTask
  }

  const filteredRows = computed(() => {
    const hasLabelFilter = selectedFilterLabelNames.value.length > 0
    const hasRowLabelFilter = selectedRowFilterLabelNames.value.length > 0
    const trimmed = (searchText.value || '').trim()
    const hasKeywordFilter = trimmed !== ''
    const editingMap = remoteEditingTaskMap.value
    const hasRemoteEditing = editingMap.size > 0
    const hasDiffFilter = isDiffActive.value && diffHighlightOnly.value

    if (!hasLabelFilter && !hasRowLabelFilter && !hasKeywordFilter && !hasRemoteEditing && !hasDiffFilter) {
      return rows.value
    }

    // フィルタ不要だが他ユーザー編集中のタスクだけハイライトする場合
    if (!hasLabelFilter && !hasRowLabelFilter && !hasKeywordFilter && !hasDiffFilter && hasRemoteEditing) {
      return rows.value.map((row) => ({
        ...row,
        tasks: row.tasks.map((task) => applyRemoteEditingHighlight(task, editingMap)),
      }))
    }

    const keywords = hasKeywordFilter ? trimmed.split(/\s+/).filter(Boolean) : []
    const lowerKeywords = keywords.map((k) => k.toLowerCase())

    const matchesAnyKw = (text: string | undefined) => {
      if (!text || !hasKeywordFilter) return false
      const lower = text.toLowerCase()
      return lowerKeywords.some((kw) => lower.includes(kw))
    }

    return rows.value
      .map((row) => {
        // --- 行ラベルフィルター（コーナーセル）: マッチしない行は除外 ---
        if (hasRowLabelFilter) {
          const rowAttr = (row as any).attribute as RowAttribute | undefined
          const rowLabels: string[] = rowAttr?.labels?.map((l: any) => l.name) ?? []
          let rowLabelMatch = false
          if (selectedRowFilterLabelNames.value.includes(UNLABELED_VALUE) && rowLabels.length === 0) {
            rowLabelMatch = true
          } else {
            rowLabelMatch = rowLabels.some((l) => selectedRowFilterLabelNames.value.includes(l))
          }
          if (!rowLabelMatch) return null
        }

        const rowAttr = (row as any).attribute as RowAttribute | undefined
        const rowNameMatch = matchesAnyKw(row.name)
        const rowDescMatch = matchesAnyKw(rowAttr?.description)
        const rowLevelMatch = rowNameMatch || rowDescMatch

        let hasAnyMatchedTask = false

        const newTasks = row.tasks.map((task) => {
          let isLabelMatch = true
          if (hasLabelFilter) {
            const attribute = (task as any).attribute as TaskAttribute | undefined
            const taskLabels = attribute?.labels || []

            if (selectedFilterLabelNames.value.includes(UNLABELED_VALUE) && taskLabels.length === 0) {
              isLabelMatch = true
            } else {
              isLabelMatch = taskLabels.some((l) => selectedFilterLabelNames.value.includes(l.name))
            }
          }

          let isDiffMatch = true
          if (hasDiffFilter) {
            isDiffMatch = diffTaskIds.value.has(String(task.id))
          }

          let isSearchMatch = true
          if (hasKeywordFilter) {
            const attr = (task as any).attribute as TaskAttribute | undefined
            isSearchMatch = matchesAnyKw(task.name) || matchesAnyKw(attr?.description)
          }

          let isTaskMatch = isLabelMatch && isDiffMatch
          if (hasKeywordFilter) {
            if (searchIncludeRows.value && rowLevelMatch) {
              // 行レベルでマッチしている場合、その行のタスクは（ラベル条件・差分条件を満たしていれば）マッチとみなす
            } else {
              isTaskMatch = isTaskMatch && isSearchMatch
            }
          }

          if (isTaskMatch) {
            hasAnyMatchedTask = true
          }

          let newTask = { ...task }
          if (hasKeywordFilter && isTaskMatch) {
            Object.assign(newTask, { _searchKeywords: keywords })
          }

          if (!isTaskMatch) {
            // 対象外のタスクは非表示にするのではなく透過率を上げて区別する
            const styleStr = (newTask as any).style || ''
            const separator = styleStr && !styleStr.trim().endsWith(';') ? ';' : ''
            Object.assign(newTask, {
              style: `${styleStr}${separator} opacity: 0.2;`,
              _isFilteredOut: true,
            })
          }

          // 他ユーザーが編集中のタスクにハイライトスタイルを適用
          if (hasRemoteEditing) {
            newTask = applyRemoteEditingHighlight(newTask, editingMap)
          }

          return newTask
        })

        // 行検索ONの場合で、行レベルがマッチせず、かつマッチするタスクが一つもない場合は、その行ごと非表示にする
        if (hasKeywordFilter && searchIncludeRows.value) {
          if (!rowLevelMatch && !hasAnyMatchedTask) {
            return null
          }
        }

        return {
          ...row,
          _searchKeywords: hasKeywordFilter ? keywords : undefined,
          tasks: newTasks,
        }
      })
      .filter(Boolean) as typeof rows.value
  })

  /** filteredRows に選択中マーカーの情報を付与した表示用行データ（差分比較時はベースラインを付加） */
  const displayRows = computed(() => {
    let resultRows = filteredRows.value

    if (isDiffActive.value) {
      resultRows = applyBaselineToRows(resultRows)
    }

    const selRowId = isMarkerDialogVisible.value ? editingMarkerRowId.value : null
    const selMarkerId = isMarkerDialogVisible.value ? editingMarker.value?.id : null
    if (!selRowId || !selMarkerId) return resultRows

    return resultRows.map((row) => {
      if (String(row.id) === selRowId) {
        return { ...row, selectedMarkerId: selMarkerId }
      }
      return row
    })
  })

  const isReadOnly = computed(() => readonlyMode.value || currentRole.value === 'viewer' || isPublicViewMode.value)
  const isOwner = computed(() => currentRole.value === 'owner' && !isPublicViewMode.value)

  const chartOption = computed<moguchart.GanttChartOption>(() => {
    // プロジェクトのマイルストーンを GanttChartMilestone に変換
    const projectMilestones = currentProject.value?.attribute?.milestones ?? []
    const milestones: moguchart.GanttChartMilestone[] = projectMilestones.map((ms, i) => ({
      id: `milestone-${i}`,
      name: ms.name,
      start: toLocalDate(ms.datetime),
      color: ms.color,
    }))

    // プロジェクトのタイムライン期間ハイライトを GanttChartTimeRange に変換
    const rawThemeForChart = isPublicViewMode.value
      ? ((publicThemeOverride.value || 'system') as 'light' | 'dark' | 'system')
      : userStore.currentTheme
    const isDarkThemeForChart =
      rawThemeForChart === 'dark'
        ? true
        : rawThemeForChart === 'light'
          ? false
          : typeof window !== 'undefined' && typeof window.matchMedia === 'function'
            ? window.matchMedia('(prefers-color-scheme: dark)').matches
            : false
    const timeRanges = showTimeRanges.value
      ? convertProjectTimeRangesToGantt(
          currentProject.value?.attribute?.timeRanges,
          currentProject.value?.attribute?.granularity || 'daily',
          isDarkThemeForChart,
        )
      : []

    // 月単位表示かどうか
    const isMonthly = currentProject.value?.attribute?.granularity === 'monthly'
    // 時間単位表示かどうか
    const isHourly = currentProject.value?.attribute?.granularity === 'hourly'
    // 1時間あたりのpx数をpxPerDayに換算（基準値）
    const pxPerDayFromHour = basePxPerHour.value * 24

    const calendarMode: moguchart.AutoScheduleCalendarMode =
      isMonthly || isHourly
        ? 'calendar'
        : currentProject.value?.attribute?.autoScheduleCalendarMode || 'calendar'
    const nonWorkingDays =
      calendarMode !== 'calendar' ? currentProject.value?.attribute?.nonWorkingDays : undefined
    const nonWorkingDates =
      calendarMode !== 'calendar' ? currentProject.value?.attribute?.nonWorkingDates : undefined
    const isHoliday = createProjectHolidayChecker(nonWorkingDates, japaneseHolidayChecker)
    const preserveWorkingDaysOnDrag =
      !isMonthly &&
      !isHourly &&
      calendarMode !== 'calendar' &&
      !!currentProject.value?.attribute?.preserveWorkingDaysOnDrag
    const isNonWorkingDay = moguchart.createNonWorkingDayChecker(
      calendarMode,
      isHoliday,
      nonWorkingDays,
    )

    return {
      bar: {
        height: baseBarHeight.value,
        margin: barMargin.value,
        cornerRadius: barCornerRadius.value,
        labelPosition: barLabelPosition.value,
        stickyLabel: true,
      },
      label: {
        width: labelWidth.value,
      },
      calendar: {
        start: toLocalDate(chartStartStr.value),
        end: toLocalDate(chartEndStr.value),
        pxPerDay: isHourly ? pxPerDayFromHour : basePxPerDay.value,
        showQuarters: !isHourly && showQuarters.value,
        quarterStartMonth: (currentProject.value?.attribute?.quarterStartMonth ?? 1) as moguchart.GanttChartOptionCalendar['quarterStartMonth'],
        autoExtend:
          !isReadOnly.value && !isSnapshotMode.value && !!currentProject.value?.attribute?.autoExtendCalendar
            ? {
                enabled: true,
                extendDays: isHourly ? 1 : 7,
                extendMonths: 1,
              }
            : false,
        ...(isMonthly
          ? {
              // 月単位表示: basePxPerMonth を直接使用
              pxPerMonth: basePxPerMonth.value,
              showDays: false,
              showWeeks: false,
              showMonthsRow: true,
              monthTextAlign: 'center' as const,
            }
          : isHourly
            ? {
                // 時間単位表示: 時刻グリッドを表示、年月ヘッダーは非表示
                showTime: true,
                showMonths: false,
                showWeeks: false,
                weekTextAlign: 'left' as const,
              }
            : {
                // 日単位表示: pxPerDay が 20 未満の場合は週番号表示に切り替え
                ...(isCompactDailyCalendar.value
                  ? { showWeeks: true, showDays: false, weekStartDay: 1 as const }
                  : {}),
                weekTextAlign: 'left' as const,
                weekFormat: (_: number, startDate: Date) => startDate.getDate().toString(),
              }),
        ...(isHourly
          ? {}
          : {
              isHoliday,
              calendarMode,
              nonWorkingDays,
              preserveWorkingDaysOnDrag,
            }),
        showCurrentTime: showCurrentTimeLine.value,
        currentTimeUpdateInterval: 1000 * 60,
        milestones: milestones.length > 0 ? milestones : undefined,
        timeRanges: timeRanges.length > 0 ? timeRanges : undefined,
      },
      rowHeader: {
        maxWidth: gridEnabled.value ? Math.max(1600, baseGridRowHeaderWidth.value) : 400,
        width: gridEnabled.value ? baseGridRowHeaderWidth.value : baseRowHeaderWidth.value,
        resizable: !gridEnabled.value,
      },
      grid: {
        enabled: gridEnabled.value,
        editable: !isReadOnly.value && gridEditable.value,
        editTrigger: 'dblclick',
        sortable: true,
        showFooter: gridShowFooter.value,
        cellSelection: true,
        width: gridEnabled.value ? baseGridRowHeaderWidth.value : undefined,
        columns: normalizeGridColumnOrder(gridColumnOrder.value)
          .filter((id) => {
            if (id === 'progress') return currentProject.value?.attribute?.enableProgress !== false
            if (id === 'workingDays') return !!isNonWorkingDay
            return true
          })
          .map((id) => ({
            id,
            visible: id === 'name' ? true : gridColumns.value.includes(id),
            ...(gridColumnWidths.value[id] ? { width: gridColumnWidths.value[id] } : {}),
            ...(id === 'name'
              ? {
                  renderCell: (_val: unknown, row: moguchart.GanttRow) =>
                    rowHeaderContent(row, barHeight.value),
                  editor: createNameCellEditor(),
                }
              : {}),
            ...(id === 'assignees'
              ? {
                  title: '担当者',
                  width: gridColumnWidths.value[id] ?? 100,
                  minWidth: 60,
                  align: 'left' as const,
                  editable: (row: moguchart.GanttRow, tasks: moguchart.GanttTask[]) => {
                    if (isReadOnly.value || !gridEditable.value) return false
                    const hasChildren = rows.value.some((r) => String(r.parentId) === String(row.id))
                    if ((row as any).isSummary || hasChildren || (tasks ?? []).some((t) => t.type === 'summary')) {
                      return false
                    }
                    const normalTasks = (tasks ?? []).filter(
                      (t) => t.type !== 'summary' && !(t as any).isSummary,
                    )
                    if (normalTasks.length !== 1) return false
                    const singleTask = normalTasks[0]!
                    if (singleTask.movable === 'none' || (singleTask as any).attribute?.lock === true) {
                      return false
                    }
                    return true
                  },
                  editor: createAssigneesCellEditor(() => ({
                    getUsers: () => taskUsers.value,
                    getCurrentUser: () => userStore.currentUser,
                    resolveDisplayName: resolveUserDisplayName,
                  })),
                  valueGetter: (_row: moguchart.GanttRow, tasks: moguchart.GanttTask[]) => {
                    const names: string[] = []
                    const seen = new Set<string>()
                    for (const t of tasks ?? []) {
                      if (t.type === 'summary') continue
                      const raw = (t as any).attribute?.assignees
                      const list = Array.isArray(raw) ? raw : typeof raw === 'string' && raw ? [raw] : []
                      for (const identifier of list) {
                        if (!identifier || seen.has(identifier)) continue
                        seen.add(identifier)
                        const displayName = resolveUserDisplayName(identifier)
                        if (displayName) {
                          names.push(displayName)
                        }
                      }
                    }
                    return names.join(', ')
                  },
                  valueSetter: (_row: moguchart.GanttRow, newValue: unknown, tasks: moguchart.GanttTask[]) => {
                    const normalTasks = (tasks ?? []).filter(
                      (t) => t.type !== 'summary' && !(t as any).isSummary,
                    )
                    if (normalTasks.length !== 1) return false
                    const targetTask = normalTasks[0] as any
                    const prevAttr = (targetTask.attribute as TaskAttribute | undefined) ?? {}
                    const prevAssignees = Array.isArray(prevAttr.assignees)
                      ? prevAttr.assignees.filter(Boolean)
                      : typeof prevAttr.assignees === 'string' && prevAttr.assignees
                        ? [prevAttr.assignees]
                        : []

                    const resolveAssigneeToken = (token: string): string => {
                      const trimmed = token.trim()
                      if (!trimmed) return ''
                      const lower = trimmed.toLowerCase()
                      const current = userStore.currentUser
                      if (
                        current &&
                        (current.displayName?.toLowerCase() === lower ||
                          current.email?.toLowerCase() === lower ||
                          current.id.toLowerCase() === lower)
                      ) {
                        return current.email || current.id
                      }
                      const matched = taskUsers.value.find(
                        (u) =>
                          u.displayName?.toLowerCase() === lower ||
                          u.email?.toLowerCase() === lower ||
                          u.id.toLowerCase() === lower,
                      )
                      if (matched) {
                        return matched.email || matched.id
                      }
                      return trimmed
                    }

                    const nextAssignees = Array.isArray(newValue)
                      ? newValue.map((v) => String(v ?? '').trim()).filter(Boolean)
                      : typeof newValue === 'string' && newValue.trim()
                        ? Array.from(
                            new Set(
                              newValue
                                .split(/[,、]+/)
                                .map(resolveAssigneeToken)
                                .filter(Boolean),
                            ),
                          )
                        : []

                    if (isEqual(prevAssignees, nextAssignees)) {
                      return false
                    }

                    const isLocked = prevAttr.lock === true
                    const isMilestone = prevAttr.type === 'milestone' || targetTask.type === 'milestone'
                    const userId = userStore.currentUser?.id
                    const userEmail = userStore.currentUser?.email
                    const isAssignee =
                      (!!userId && nextAssignees.includes(userId)) ||
                      (!!userEmail && nextAssignees.includes(userEmail))
                    const canEditProgress =
                      (!isReadOnly.value || isAssignee) &&
                      !isLocked &&
                      !isMilestone &&
                      currentProject.value?.attribute?.enableProgress !== false

                    targetTask.attribute = {
                      ...prevAttr,
                      assignees: nextAssignees.length > 0 ? nextAssignees : undefined,
                    }
                    targetTask.progressResizable = canEditProgress
                  },
                  footerValueGetter: (allRows: moguchart.GanttRow[]) => {
                    const seen = new Set<string>()
                    for (const r of allRows) {
                      for (const t of r.tasks ?? []) {
                        if (t.type === 'summary' || (t as any).isSummary) continue
                        const raw = (t as any).attribute?.assignees
                        const list = Array.isArray(raw) ? raw : typeof raw === 'string' && raw ? [raw] : []
                        for (const id of list) {
                          if (id) seen.add(resolveUserDisplayName(id) || id)
                        }
                      }
                    }
                    return seen.size > 0 ? `${seen.size}名` : ''
                  },
                  renderCell: (val: unknown) => renderAssigneesGridCell(String(val ?? '')),
                }
              : {}),
            ...(id === 'workingDays'
              ? {
                  width: gridColumnWidths.value[id] ?? 80,
                }
              : {}),
          })),
      },
      tree: {
        enabled: true,
        indentWidth: 16,
        showToggleIcon: true,
        showWbsCode: false,
        autoSummary: showSummaryTasks.value,
        summaryColor: currentProject.value?.attribute?.summaryTaskColor,
      },
      enableRowReordering: !currentProject.value?.attribute?.disableRowReorder,
      enableCrossRowMove: !currentProject.value?.attribute?.disableCrossRowMove,
      snapDuration: currentProject.value?.attribute?.snapDurationMinutes ?? (isHourly ? 60 : 1440),
      readOnly: isReadOnly.value,
      showHiddenRows: showHiddenRows.value,
      theme: isPublicViewMode.value
        ? (publicThemeOverride.value || 'system') as 'light' | 'dark' | 'system'
        : userStore.currentTheme,
      // 時間単位表示では曜日・祝日の背景色を無効化する
      ...(isHourly
        ? {
            customTheme: {
              saturday: '',
              sunday: '',
              holiday: '',
              monday: '',
              tuesday: '',
              wednesday: '',
              thursday: '',
              friday: '',
            },
          }
        : {}),
      tooltip: {
        enabled: true,
        delay: 500,
        position: 'cursor',
        interactive: (task: moguchart.GanttTask) => {
          const latestTask =
            displayRows.value.flatMap((r) => r.tasks).find((t) => String(t.id) === String(task.id)) ??
            rows.value.flatMap((r) => r.tasks).find((t) => String(t.id) === String(task.id)) ??
            task
          const imageUrls = (latestTask as any)?.attribute?.imageUrls
          return Array.isArray(imageUrls) && imageUrls.some(Boolean)
        },
        hideDelay: 200,
        viewportMargin: 6,
      },
      customRendering: {
        barContent: (task: moguchart.GanttTask, context?: moguchart.BarContentRenderContext) => {
          let barWidthPx: number | undefined =
            typeof context?.width === 'number' && Number.isFinite(context.width) && context.width > 0
              ? context.width
              : undefined
          if (barWidthPx === undefined && task.start && task.end) {
            const startMs = new Date(task.start).getTime()
            const endMs = new Date(task.end).getTime()
            if (endMs > startMs) {
              if (isMonthly) {
                const monthsDiff = dayjs(task.end).diff(dayjs(task.start), 'month', true)
                barWidthPx = Math.max(1, monthsDiff * pxPerMonth.value)
              } else if (isHourly) {
                const daysDiff = (endMs - startMs) / 86400000
                barWidthPx = Math.max(1, daysDiff * pxPerHour.value * 24)
              } else {
                const daysDiff = (endMs - startMs) / 86400000
                barWidthPx = Math.max(1, daysDiff * pxPerDay.value)
              }
            }
          }
          const isDark = context
            ? context.theme === 'dark'
            : isDarkThemeForChart
          const progressOpt = context?.option?.progress
          const showInsideProgressLabel =
            (progressOpt
              ? progressOpt.enabled !== false && progressOpt.showLabel !== false
              : currentProject.value?.attribute?.enableProgress !== false) &&
            (progressOpt?.labelPosition ?? 'inside') === 'inside' &&
            typeof task.progress === 'number' &&
            !Number.isNaN(task.progress)
          return barContent(task, {
            labelPosition: barLabelPosition.value,
            barWidthPx,
            fontScale: fontScale.value,
            barHeightPx: barHeight.value,
            isDark,
            isExporting: isExporting.value || Boolean(context?.isExporting),
            showInsideProgressLabel,
          })
        },
        tooltip: (task: moguchart.GanttTask, context?: moguchart.TooltipRenderContext) => {
          const latestTask =
            displayRows.value.flatMap((r) => r.tasks).find((t) => String(t.id) === String(task.id)) ??
            rows.value.flatMap((r) => r.tasks).find((t) => String(t.id) === String(task.id)) ??
            task
          const floatInfo = showFloat.value
            ? (ganttChartRef.value?.getTaskFloat?.(String(latestTask.id)) ?? null)
            : null
          return tooltip(latestTask as moguchart.GanttTask, isHourly, {
            calendarMode,
            isHoliday,
            nonWorkingDays,
            floatInfo,
            isDark: context ? context.theme === 'dark' : undefined,
          })
        },
        rowHeaderContent: (row: moguchart.GanttRow) => rowHeaderContent(row, barHeight.value),
        rowHeaderTooltip,
        ...(!isMonthly && !isHourly ? { calendarDayContent: createCalendarDayContent(isHoliday) } : {}),
        cornerContent: createCornerContent(() => ({
          availableLabels: availableRowLabels.value,
          selectedLabels: selectedRowFilterLabelNames.value,
          gridEnabled: gridEnabled.value,
          gridEditable: gridEditable.value,
          canEditGrid: !isReadOnly.value,
          onSelectionChange: (labels: string[]) => {
            selectedRowFilterLabelNames.value = labels
          },
          onToggleGrid: (enabled: boolean) => {
            gridEnabled.value = enabled
          },
          onToggleGridEditable: (editable: boolean) => {
            gridEditable.value = editable
          },
        })),
      },
      zoom: {
        enabled: true,
        initialPercent: initialZoomPercent.value,
        minPercent: ZOOM_PERCENT.min,
        maxPercent: ZOOM_PERCENT.max,
        levels: moguchart.CHROME_ZOOM_LEVELS,
        scaleElements: {
          rowHeader: !gridEnabled.value,
        },
      },
      dependency: {
        showCriticalPath: showCriticalPath.value,
        autoSchedule: !!currentProject.value?.attribute?.autoSchedule,
        scheduleMode: currentProject.value?.attribute?.autoScheduleMode || 'push-only',
        respectMovable: true,
        enableEditPopover: false,
        showEditButton: true,
      },
      minimap: {
        enabled: isMinimapReady.value && showMinimap.value,
        width: minimapWidth.value,
        opacity: minimapOpacity.value,
        collapsed: minimapCollapsed.value,
        resizable: true,
        showTimeRanges: showTimeRanges.value,
        showProgressLine:
          showProgressLine.value && currentProject.value?.attribute?.enableProgress !== false,
      },
      progress: {
        enabled: currentProject.value?.attribute?.enableProgress !== false,
        editable: !isReadOnly.value && currentProject.value?.attribute?.enableProgress !== false,
        showLabel: true,
        labelPosition: 'inside',
        snapStep: 5,
        indicatorPosition: 'full',
      },
      history: {
        enabled: true,
        keyboard: false,
        maxDepth: 50,
      },
      baseline: {
        enabled: isDiffActive.value,
        position: baselinePosition.value,
        highlightDelay: true,
        delayColor: '#ef4444',
        showTooltip: true,
        autoSummary: true,
      },
      deadline: {
        enabled: showDeadlines.value,
        highlightOverdue: true,
        showConnector: true,
        showOverdueBadge: true,
        showTooltip: true,
      },
      constraint: {
        enabled: true,
        showDragGuide: true,
        clampOnDrop: true,
        showTooltip: true,
      },
      progressLine: {
        enabled:
          showProgressLine.value && currentProject.value?.attribute?.enableProgress !== false,
        baseDate: progressLineBaseDate.value ? toLocalDate(progressLineBaseDate.value) : undefined,
        alignToDayStart: !isHourly,
        showBaseLine: true,
        colorByStatus: true,
        useWorkingDays: !isMonthly && !isHourly && calendarMode !== 'calendar',
        bendFutureCompleted: true,
        aggregateCollapsedParents: true,
        skipFilteredOut: true,
        showTooltip: true,
      },
      float: {
        enabled: showFloat.value,
        mode: floatMode.value,
        showLabel: showFloatLabel.value,
        showTooltip: true,
        respectConstraints: true,
        respectDeadlines: false,
      },
    }
  })

  /**
   * イナズマ線の屈曲頂点クリック時に対象タスクを選択＆スクロール表示する
   */
  const handleProgressLinePointClick = (e: any) => {
    const detail = getDetail(e) as moguchart.ProgressLinePointClickEventDetail | undefined
    const taskId = detail?.point?.taskId
    if (taskId) {
      ganttChartRef.value?.selectTask?.(taskId)
    }
  }

  /**
   * zoom-change イベントハンドラ
   * core側でホイールズーム・ピンチズーム・APIにより変更された値を zoomPercent に反映する。
   */
  const handleZoomChange = (e: any) => {
    const detail = getDetail(e) as { pxPerDay: number; pxPerMonth?: number; zoomPercent?: number }
    let nextPercent: number
    if (typeof detail?.zoomPercent === 'number') {
      nextPercent = detail.zoomPercent
    } else {
      // フォールバック（万が一 zoomPercent がない場合）
      const granularity = currentProject.value?.attribute?.granularity
      let newScale = 1.0

      if (granularity === 'monthly' && detail.pxPerMonth !== undefined) {
        newScale = detail.pxPerMonth / basePxPerMonth.value
      } else if (granularity === 'hourly') {
        newScale = detail.pxPerDay / 24 / basePxPerHour.value
      } else {
        newScale = detail.pxPerDay / basePxPerDay.value
      }

      nextPercent = Math.max(
        ZOOM_PERCENT.min,
        Math.min(ZOOM_PERCENT.max, Math.round(newScale * 100)),
      )
    }

    if (zoomPercent.value === nextPercent) return
    lastChartReportedZoomPercent = nextPercent
    zoomPercent.value = nextPercent
  }

  /**
   * minimap-resize イベントハンドラ
   * ユーザーがミニマップをドラッグリサイズした際に幅を同期
   */
  const handleMinimapResize = (e: any) => {
    if (!isMinimapReady.value) return
    const detail = getDetail(e) as {
      width: number
      height: number
    }
    if (detail?.width) {
      minimapWidth.value = Math.round(detail.width)
    }
  }

  /**
   * minimap-collapse イベントハンドラ
   * ユーザーがミニマップを最小化・展開した際に状態を同期
   */
  const handleMinimapCollapse = (e: any) => {
    if (!isMinimapReady.value) return
    const detail = getDetail(e) as {
      collapsed: boolean
    }
    if (typeof detail?.collapsed === 'boolean') {
      minimapCollapsed.value = detail.collapsed
    }
  }

  const persistAutoExtendedRange = debounce(async (newStartStr: string, newEndStr: string) => {
    if (!currentProject.value || isReadOnly.value || isSnapshotMode.value) return
    try {
      await maybeAutoSnapshot()
      const updatedProject: Project = {
        ...currentProject.value,
        start: newStartStr,
        end: newEndStr,
      }
      await projectStore.updateProject(updatedProject)
      publishEditEvent('full_reload')
      snackbar({
        message: `プロジェクト期間を自動拡張しました（${newStartStr} 〜 ${newEndStr}）`,
        color: 'info',
      })
    } catch (err) {
      console.error('Failed to auto-extend project calendar range:', err)
    }
  }, 600)

  /**
   * calendar-range-change イベントハンドラ
   * タスク移動や日付編集によってカレンダー表示期間が自動拡張された際にプロジェクト期間を更新・永続化する
   */
  const handleCalendarRangeChange = (e: any) => {
    if (!currentProject.value || isReadOnly.value || isSnapshotMode.value) return
    if (!currentProject.value.attribute?.autoExtendCalendar) return
    const detail = getDetail(e) as moguchart.CalendarRangeChangeEventDetail | undefined
    if (!detail?.start || !detail?.end) return

    const granularity = currentProject.value.attribute?.granularity || 'daily'
    const isHourly = granularity === 'hourly'
    const isMonthly = granularity === 'monthly'

    let nextStart = dayjs(detail.start)
    let nextEnd = dayjs(detail.end)
    if (isMonthly) {
      nextStart = nextStart.startOf('month')
      nextEnd = nextEnd.endOf('month')
    }

    // プロジェクト粒度ごとの最大期間制限を超えないようクランプ
    if (isHourly) {
      const maxEnd = nextStart.add(10, 'day')
      if (nextEnd.isAfter(maxEnd)) {
        if (detail.direction === 'start') {
          nextStart = nextEnd.subtract(10, 'day')
        } else {
          nextEnd = maxEnd
        }
      }
    } else if (isMonthly) {
      const maxEnd = nextStart.add(100, 'year')
      if (nextEnd.isAfter(maxEnd)) {
        if (detail.direction === 'start') {
          nextStart = nextEnd.subtract(100, 'year').startOf('month')
        } else {
          nextEnd = maxEnd.endOf('month')
        }
      }
    } else {
      const maxEnd = nextStart.add(24, 'month')
      if (nextEnd.isAfter(maxEnd)) {
        if (detail.direction === 'start') {
          nextStart = nextEnd.subtract(24, 'month')
        } else {
          nextEnd = maxEnd
        }
      }
    }

    const fmt = isHourly ? 'YYYY-MM-DD HH:mm:ss' : 'YYYY-MM-DD'
    const newStartStr = nextStart.format(fmt)
    const newEndStr = nextEnd.format(fmt)

    if (newStartStr === chartStartStr.value && newEndStr === chartEndStr.value) return

    chartStartStr.value = newStartStr
    chartEndStr.value = newEndStr
    currentProject.value.start = newStartStr
    currentProject.value.end = newEndStr

    persistAutoExtendedRange(newStartStr, newEndStr)
  }

  const alert = useAlert()
  const confirm = useConfirm()
  const snackbar = useSnackbar()
  const { exportAsCsv } = useExportData()

  /**
   * 表示中の全行・全タスクに添付された画像 URL を収集する
   */
  const collectDisplayImageUrls = (): string[] => {
    const urls: string[] = []
    for (const row of displayRows.value) {
      const rowUrls = (row as any).attribute?.imageUrls as string[] | undefined
      if (Array.isArray(rowUrls)) {
        for (const u of rowUrls) {
          if (u) urls.push(u)
        }
      }
      for (const task of row.tasks ?? []) {
        const taskUrls = (task as any).attribute?.imageUrls as string[] | undefined
        if (Array.isArray(taskUrls)) {
          for (const u of taskUrls) {
            if (u) urls.push(u)
          }
        }
      }
    }
    return urls
  }

  /**
   * エクスポート処理用ラッパー関数
   * ズームの100%正規化・復元は @mogura/moguchart-plugin-export が自動で行うため、
   * ここではローディング状態の管理およびエクスポート前の画像キャッシュ完了待機を行う。
   */
  const withNormalizedZoomForExport = async (exportFn: () => Promise<void>) => {
    setIsLoading(true)
    try {
      // 全タスク・全行の画像を同一オリジンの Blob URL としてキャッシュしてからエクスポート状態へ切り替える
      await ensureImagesCached(collectDisplayImageUrls())
      isExporting.value = true
      await nextTick()
      await exportFn()
    } finally {
      isExporting.value = false
      setIsLoading(false)
    }
  }

  /**
   * エクスポートプラグインを遅延読み込みしてチャートインスタンスに登録する
   */
  const ensureExportPlugin = async (chart: GanttChartInstance) => {
    const isAlreadyInstalled = chart.element?.pluginManager?.hasPlugin('export') ?? false
    if (!isAlreadyInstalled) {
      const { exportPlugin } = await import('@mogura/moguchart-plugin-export')
      chart.use(exportPlugin())
    }
  }

  const exportAsPng = async (projectName: string) => {
    const chart = ganttChartRef.value
    if (!chart) return
    await withNormalizedZoomForExport(async () => {
      try {
        await ensureExportPlugin(chart)
        await chart.exportImage('png', { filename: projectName, download: true })
      } catch (e) {
        console.error('PNG export failed:', e)
        alert({
          title: 'エラー',
          message: 'PNGのエクスポートに失敗しました。',
        })
      }
    })
  }

  const exportAsPdf = async (projectName: string, options?: { multiPage?: boolean }) => {
    const chart = ganttChartRef.value
    if (!chart) return
    await withNormalizedZoomForExport(async () => {
      try {
        await ensureExportPlugin(chart)
        if (options?.multiPage) {
          await chart.exportImage('pdf', {
            filename: `${projectName}_A4`,
            download: true,
            pageSize: 'a4',
            orientation: 'landscape',
            repeatCalendarHeader: true,
            repeatRowHeader: true,
            margin: 10,
          })
        } else {
          await chart.exportImage('pdf', { filename: projectName, download: true })
        }
      } catch (e) {
        console.error('PDF export failed:', e)
        alert({
          title: 'エラー',
          message: 'PDFのエクスポートに失敗しました。',
        })
      }
    })
  }

  /**
   * Excelプラグインを遅延読み込みしてチャートインスタンスに登録する
   */
  const ensureExcelPlugin = async (chart: GanttChartInstance) => {
    const isAlreadyInstalled = chart.element?.pluginManager?.hasPlugin('excel') ?? false
    if (!isAlreadyInstalled) {
      const { excelPlugin } = await import('@mogura/moguchart-plugin-excel')
      chart.use(excelPlugin())
    }
  }

  const exportAsExcel = async (projectName: string) => {
    const chart = ganttChartRef.value
    if (!chart) return
    setIsLoading(true)
    isExporting.value = true
    try {
      await ensureExcelPlugin(chart)
      const sanitizedProjectName = projectName.replace(/[*?:\\/\[\]]/g, '').trim() || '工程表'
      const filename = `${sanitizedProjectName}_${dayjs().format('YYYYMMDD_HHmmss')}.xlsx`
      const granularity = currentProject.value?.attribute?.granularity
      let timelineScale: 'day' | 'month' | 'hour' | 'week' = 'day'
      if (granularity === 'monthly') {
        timelineScale = 'month'
      } else if (granularity === 'hourly') {
        timelineScale = 'hour'
      }

      const startDate = chartStartStr.value ? toLocalDate(chartStartStr.value) : undefined
      const endDate = chartEndStr.value ? toLocalDate(chartEndStr.value) : undefined

      // プロジェクト設定のスナップ単位（分）
      const snapDurationMinutes =
        currentProject.value?.attribute?.snapDurationMinutes ?? (granularity === 'hourly' ? 60 : 1440)

      let columnsPerUnit = 1
      if (timelineScale === 'day' && snapDurationMinutes > 0) {
        columnsPerUnit = Math.max(1, Math.round(1440 / snapDurationMinutes))
      } else if (timelineScale === 'hour' && snapDurationMinutes > 0) {
        columnsPerUnit = Math.max(1, Math.round(60 / snapDurationMinutes))
      }

      // カレンダー幅（基準ピクセル幅）を取得して Excel の列幅に換算
      // 表示倍率には依存せず「カレンダー幅」の設定値のみを基準とし、「中」の幅を維持しつつ、小さくする方はより狭く、大きくする方はより広くメリハリをつける
      let timelineColumnWidth: number | undefined
      const EXPONENT = 1.3 // メリハリをつける指数（ratio > 1 でより広く、ratio < 1 でより狭く）

      if (granularity === 'monthly') {
        const midBase = DEFAULT_PX_PER_MONTH // 40
        const currentBase = basePxPerMonth.value || midBase
        const ratio = currentBase / midBase
        const midExcelWidth = 6.0
        const calculatedWidth = midExcelWidth * Math.pow(ratio, EXPONENT)
        const minColWidth = 2.0
        timelineColumnWidth = Math.max(minColWidth, Math.round(calculatedWidth * 10) / 10)
      } else if (granularity === 'hourly') {
        const midBase = DEFAULT_PX_PER_HOUR // 140
        const currentBase = basePxPerHour.value || midBase
        const ratio = currentBase / midBase
        const midHourlyExcelWidth = 140 / 7.5 // 約18.7
        const calculatedUnitWidth = (midHourlyExcelWidth / columnsPerUnit) * Math.pow(ratio, EXPONENT)
        const minColWidth = columnsPerUnit > 1 ? 1.0 : 3.0
        timelineColumnWidth = Math.max(minColWidth, Math.round(calculatedUnitWidth * 10) / 10)
      } else {
        const midBase = DEFAULT_PX_PER_DAY // 28
        const currentBase = basePxPerDay.value || midBase
        const ratio = currentBase / midBase
        const midDailyExcelWidth = 28 / 7.5 // 約3.73
        const calculatedUnitWidth = (midDailyExcelWidth / columnsPerUnit) * Math.pow(ratio, EXPONENT)
        const minColWidth = columnsPerUnit > 1 ? 1.0 : 1.5
        timelineColumnWidth = Math.max(minColWidth, Math.round(calculatedUnitWidth * 10) / 10)
      }

      const isWorkingDaysCalendar =
        granularity !== 'monthly' &&
        granularity !== 'hourly' &&
        (currentProject.value?.attribute?.autoScheduleCalendarMode === 'weekends' ||
          currentProject.value?.attribute?.autoScheduleCalendarMode === 'weekends-holidays')
      const hasAnyDeadline = displayRows.value.some((r) =>
        r.tasks?.some((t) => t.type !== 'summary' && Boolean(t.deadline)),
      )
      const includeDeadlineCol =
        showDeadlines.value && (hasAnyDeadline || (gridEnabled.value && gridColumns.value.includes('deadline')))
      const excelDateNumFmt =
        granularity === 'monthly'
          ? 'yyyy/mm'
          : granularity === 'hourly'
            ? 'yyyy/mm/dd hh:mm'
            : 'yyyy/mm/dd'
      const excelDateColWidth = granularity === 'monthly' ? 11 : granularity === 'hourly' ? 18 : 13

      const excelOptions: ExportExcelOptions = {
        filename,
        sheetName: sanitizedProjectName,
        timelineScale,
        snapDurationMinutes,
        timelineColumnWidth,
        startDate,
        endDate,
        isHoliday: (chartOption.value.calendar as any)?.isHoliday,
        nonWorkingDays: (chartOption.value.calendar as any)?.nonWorkingDays,
        showTimeRanges: showTimeRanges.value,
        download: true,
        columns: (defaultColumns: ExcelExportColumn[]) => {
          const nextCols = [...defaultColumns]
          const insertAfter = (targetKey: string, colsToInsert: ExcelExportColumn[]) => {
            if (colsToInsert.length === 0) return
            const idx = nextCols.findIndex((col) => col.key === targetKey)
            if (idx !== -1) {
              nextCols.splice(idx + 1, 0, ...colsToInsert)
            } else {
              nextCols.push(...colsToInsert)
            }
          }

          // タスク名(taskName)の直後に担当者カラムを挿入
          const assigneeCol: ExcelExportColumn = {
            key: 'assignees',
            header: '担当者',
            width: 20,
            align: 'left',
            getValue: (task: any) => {
              const assignees = task?.attribute?.assignees
              if (Array.isArray(assignees)) {
                return assignees.filter(Boolean).map(resolveUserDisplayName).join(', ')
              }
              if (typeof assignees === 'string') {
                return resolveUserDisplayName(assignees)
              }
              return ''
            },
          }
          insertAfter('taskName', [assigneeCol])

          // 期限表示ON（期限設定タスクあり または グリッドで期限列表示中）の場合は期限カラムを追加
          if (includeDeadlineCol) {
            insertAfter('end', [
              {
                key: 'deadline',
                header: '期限',
                width: excelDateColWidth,
                align: 'center',
                numFmt: excelDateNumFmt,
              },
            ])
          }

          // スナップショット差分比較中は計画開始・計画終了カラムを追加
          if (isDiffActive.value) {
            insertAfter(includeDeadlineCol ? 'deadline' : 'end', [
              {
                key: 'baselineStart',
                header: '計画開始',
                width: excelDateColWidth,
                align: 'center',
                numFmt: excelDateNumFmt,
              },
              {
                key: 'baselineEnd',
                header: '計画終了',
                width: excelDateColWidth,
                align: 'center',
                numFmt: excelDateNumFmt,
              },
            ])
          }

          // 稼働日カレンダーが有効な場合は稼働日数カラムを期間の直後に追加
          if (isWorkingDaysCalendar) {
            insertAfter('duration', [
              {
                key: 'workingDays',
                header: '稼働日',
                width: 10,
                align: 'right',
                numFmt: '0"日"',
              },
            ])
          }

          // フロート表示ONの場合は表示種別に応じて全余裕・自由余裕カラムを追加
          if (showFloat.value) {
            const floatCols: ExcelExportColumn[] = []
            if (floatMode.value === 'total' || floatMode.value === 'both') {
              floatCols.push({
                key: 'totalFloat',
                header: '全余裕',
                width: 10,
                align: 'right',
                numFmt: '0"日"',
              })
            }
            if (floatMode.value === 'free' || floatMode.value === 'both') {
              floatCols.push({
                key: 'freeFloat',
                header: '自由余裕',
                width: 10,
                align: 'right',
                numFmt: '0"日"',
              })
            }
            insertAfter('progress', floatCols)
          }

          return nextCols
        },
      }

      await chart.exportExcel?.(excelOptions)
      snackbar({ message: 'Excelファイルをエクスポートしました。', color: 'success' })
    } catch (e) {
      console.error('Excel export failed:', e)
      alert({
        title: 'エラー',
        message: 'Excelのエクスポートに失敗しました。',
      })
    } finally {
      isExporting.value = false
      setIsLoading(false)
    }
  }

  const exportAsGoogleSheets = async (projectName: string, forceConsent: boolean = false): Promise<void> => {
    if (isExporting.value) return

    // 未ログイン（公開閲覧）または匿名（ゲスト）ユーザーは Google ログインを案内
    if (!userStore.firebaseUser || userStore.isAnonymous) {
      const shouldSignIn = await confirm({
        title: 'Google ログインが必要です',
        message:
          'Google スプレッドシートへエクスポートするには、Google アカウントでのログインが必要です。<br>Google でログインしますか？',
        confirmText: 'Google でログイン',
        cancelText: 'キャンセル',
      })
      if (shouldSignIn) {
        await userStore.signIn()
      }
      return
    }

    const targetRows = displayRows.value
    if (!Array.isArray(targetRows) || targetRows.length === 0) {
      snackbar({ message: 'エクスポートするデータがありません。', color: 'warning' })
      return
    }

    let openedPopupBlockedUrl: string | null = null
    let shouldRetryWithConsent = false

    isExporting.value = true
    try {
      // Safari 等のポップアップブロックを防ぐため、クリック直後のコンテキストでトークン取得を最初に実行
      const accessToken = await getGoogleSheetsAccessToken({ forceConsent })

      setIsLoading(true)

      const { exportToGoogleSheets } = await import('@/modules/googleSheets')

      const granularity = currentProject.value?.attribute?.granularity
      let timelineScale: 'day' | 'month' | 'hour' | 'week' = 'day'
      let baseCalendarPx = basePxPerDay.value || DEFAULT_PX_PER_DAY
      if (granularity === 'monthly') {
        timelineScale = 'month'
        baseCalendarPx = basePxPerMonth.value || DEFAULT_PX_PER_MONTH
      } else if (granularity === 'hourly') {
        timelineScale = 'hour'
        baseCalendarPx = basePxPerHour.value || DEFAULT_PX_PER_HOUR
      }

      const startDate = chartStartStr.value ? toLocalDate(chartStartStr.value) : undefined
      const endDate = chartEndStr.value ? toLocalDate(chartEndStr.value) : undefined
      const snapDurationMinutes =
        currentProject.value?.attribute?.snapDurationMinutes ?? (granularity === 'hourly' ? 60 : 1440)

      // 画面上のマルチカラムグリッドで左固定（pinned）が一部列に指定されている場合は連動させる
      let frozenColumns: number | undefined
      const gridCols = (chartOption.value.grid as any)?.columns
      if (Array.isArray(gridCols)) {
        const visibleGridCols = gridCols.filter((c: any) => c && c.visible !== false)
        const pinnedGridCols = visibleGridCols.filter((c: any) => c.pinned === true || c.pinned === 'left')
        if (pinnedGridCols.length > 0 && pinnedGridCols.length < visibleGridCols.length) {
          const pinnedKeys = new Set<string>()
          for (const gc of pinnedGridCols) {
            if (gc.id === 'wbs') {
              pinnedKeys.add('taskNo')
              pinnedKeys.add('wbs')
            } else if (gc.id === 'name') {
              pinnedKeys.add('rowName')
              pinnedKeys.add('taskName')
            } else if (gc.id === 'assignees') {
              pinnedKeys.add('assignees')
            } else if (gc.id === 'startDate' || gc.id === 'startMonth' || gc.id === 'startDateTime') {
              pinnedKeys.add('start')
            } else if (gc.id === 'endDate' || gc.id === 'endMonth' || gc.id === 'endDateTime') {
              pinnedKeys.add('end')
            } else if (gc.id === 'duration' || gc.id === 'workingDays') {
              pinnedKeys.add('duration')
            } else if (gc.id === 'progress') {
              pinnedKeys.add('progress')
            }
          }
          const tableKeys = [
            'taskNo',
            'wbs',
            'rowName',
            'taskName',
            'assignees',
            'start',
            'end',
            'duration',
            'progress',
            'dependencies',
          ]
          // 左端から連続してピン固定された列数を算出（途切れがあれば全固定へフォールバック）
          let contiguousPinned = 0
          for (const key of tableKeys) {
            if (pinnedKeys.has(key)) {
              contiguousPinned++
            } else {
              break
            }
          }
          if (contiguousPinned > 0) {
            frozenColumns = contiguousPinned
          }
        }
      }

      const result = await exportToGoogleSheets(
        {
          projectName,
          rows: targetRows,
          timelineScale,
          snapDurationMinutes,
          baseCalendarPx,
          startDate,
          endDate,
          isHoliday: (chartOption.value.calendar as any)?.isHoliday,
          frozenColumns,
          resolveUserDisplayName,
          forceConsent,
        },
        {
          getAccessToken: async () => accessToken,
        },
      )

      const opened = window.open(result.spreadsheetUrl, '_blank', 'noopener,noreferrer')
      snackbar({
        message: 'Google スプレッドシートを作成しました。',
        color: 'success',
        timeout: 8000,
        actionText: '開く',
        onAction: () => {
          window.open(result.spreadsheetUrl, '_blank', 'noopener,noreferrer')
        },
      })
      if (!opened) {
        openedPopupBlockedUrl = result.spreadsheetUrl
      }
    } catch (e: any) {
      if (e instanceof GoogleSheetsAuthError) {
        if (e.code === 'cancelled') {
          return
        }
        await alert({
          title: 'Google 認証エラー',
          message: e.message,
        })
      } else if (e instanceof GoogleSheetsLimitError) {
        await alert({
          title: 'エクスポート上限エラー',
          message: e.message,
        })
      } else if (e instanceof GoogleSheetsApiError) {
        if ((e.isAuthError || e.isScopeError) && !forceConsent) {
          shouldRetryWithConsent = true
        } else {
          await alert({
            title: 'エラー',
            message: e.message,
          })
        }
      } else {
        console.error('Google Sheets export failed:', e)
        await alert({
          title: 'エラー',
          message: 'Google スプレッドシートのエクスポートに失敗しました。',
        })
      }
    } finally {
      isExporting.value = false
      setIsLoading(false)
    }

    if (openedPopupBlockedUrl) {
      const urlToOpen = openedPopupBlockedUrl
      const shouldOpen = await confirm({
        title: 'Google スプレッドシートを作成しました',
        message:
          'ブラウザのポップアップブロックにより自動で開けませんでした。<br>下のボタンから作成したスプレッドシートを開いてください。',
        confirmText: 'スプレッドシートを開く',
        cancelText: '閉じる',
      })
      if (shouldOpen) {
        window.open(urlToOpen, '_blank', 'noopener,noreferrer')
      }
    } else if (shouldRetryWithConsent) {
      const shouldRetry = await confirm({
        title: 'アクセス権限の確認が必要です',
        message:
          'Google スプレッドシートの作成権限が確認できませんでした。<br>Google アカウントのアクセス許可画面を再度開いてやり直しますか？',
        confirmText: '再認可してエクスポート',
        cancelText: 'キャンセル',
      })
      if (shouldRetry) {
        await exportAsGoogleSheets(projectName, true)
      }
    }
  }

  const exportAsZip = async (projectId: string, projectName: string) => {
    setIsLoading(true)
    try {
      const result = await exportProjectZip(projectId)
      await downloadBlobFromStorage(result.storagePath, result.fileName || `${projectName}.json.zip`)
    } catch (e: any) {
      console.error(e)
      alert({
        title: 'エラー',
        message: 'ZIPのダウンロードに失敗しました。',
      })
    } finally {
      setIsLoading(false)
    }
  }
  const prompt = usePrompt()
  const { canUndo, canRedo, isUndoRedoing, pushAction, undo: _undo, redo: _redo, clearHistory: _clearHistory } = useUndoRedo()

  const clearHistory = () => {
    _clearHistory()
    ganttChartRef.value?.clearHistory()
  }

  // --- リアルタイムコラボレーション ---
  const { activeUsers, editLogs, joinProject, leaveProject, publishEditEvent, onEditEvent, updateEditingTasks } =
    useCollaboration()

  /**
   * 他ユーザーが編集中のタスクIDとユーザー色のマップ
   * Map<taskId, { color, displayName }>
   */
  const remoteEditingTaskMap = computed(() => {
    const map = new Map<string, { color: string; displayName: string }>()
    for (const user of activeUsers.value) {
      if (!user.editingTaskIds) continue
      for (const taskId of user.editingTaskIds) {
        map.set(String(taskId), { color: user.color, displayName: user.displayName })
      }
    }
    return map
  })

  // undo/redo 実行後に他ユーザーへ通知するラッパー
  const undo = async () => {
    if (!canUndo.value || isUndoRedoing.value) return
    setIsLoading(true)
    try {
      await nextTick()
      await _undo()
      ganttChartRef.value?.clearHistory()
      publishEditEvent('full_reload')
    } finally {
      setIsLoading(false)
    }
  }
  const redo = async () => {
    if (!canRedo.value || isUndoRedoing.value) return
    setIsLoading(true)
    try {
      await nextTick()
      await _redo()
      ganttChartRef.value?.clearHistory()
      publishEditEvent('full_reload')
    } finally {
      setIsLoading(false)
    }
  }

  /** 指定されたタスクIDがサマリータスク（仮想タスク）かどうかを判定 */
  const isSummaryTaskId = (taskId: string | number | null | undefined): boolean => {
    if (taskId == null) return false
    return String(taskId).endsWith('-summary')
  }

  /**
   * 依存関係配列を正規化する（FS + lag=0 は文字列、SS/FF/SF または lag!=0 は TaskDependencyLink オブジェクト）
   */
  const normalizeTaskDependencies = (deps: unknown): TaskDependency[] => {
    if (!Array.isArray(deps)) return []
    return deps
      .map((d): TaskDependency | null => {
        if (typeof d === 'string' || typeof d === 'number') {
          return String(d)
        }
        if (d && typeof d === 'object' && 'taskId' in d && (d as any).taskId != null) {
          const taskId = String((d as any).taskId)
          const type = (d as any).type as DependencyType | undefined
          const lag =
            typeof (d as any).lag === 'number' && !Number.isNaN((d as any).lag)
              ? (d as any).lag
              : 0
          return moguchart.createDependencyEntry(taskId, type ?? 'FS', lag) as TaskDependency
        }
        return null
      })
      .filter((d): d is TaskDependency => d !== null)
  }

  /**
   * moguchart-core の GanttRow[] 差分から変更のあったタスクデータを抽出する
   */
  const extractTaskChanges = (beforeRows: moguchart.GanttRow[], afterRows: moguchart.GanttRow[]) => {
    const beforeMap = new Map<string, { rowId: number; task: moguchart.GanttTask }>()
    for (const row of beforeRows) {
      for (const task of row.tasks || []) {
        if (task.type === 'summary' || isSummaryTaskId(task.id)) continue
        beforeMap.set(String(task.id), { rowId: Number(row.id), task })
      }
    }

    const afterMap = new Map<string, { rowId: number; task: moguchart.GanttTask }>()
    for (const row of afterRows) {
      for (const task of row.tasks || []) {
        if (task.type === 'summary' || isSummaryTaskId(task.id)) continue
        afterMap.set(String(task.id), { rowId: Number(row.id), task })
      }
    }

    interface UpsertTaskItem {
      id: number
      rowId: number
      name: string
      start: string
      end: string
      attribute: TaskAttribute
    }

    const beforeTasks: UpsertTaskItem[] = []
    const afterTasks: UpsertTaskItem[] = []
    const affectedRowIdSet = new Set<number>()

    for (const [taskIdStr, afterInfo] of afterMap) {
      const beforeInfo = beforeMap.get(taskIdStr)
      if (!beforeInfo) continue

      const bTask = beforeInfo.task
      const aTask = afterInfo.task

      const bStart = toDateTimeString(bTask.start)
      const bEnd = toDateTimeString(bTask.end)
      const aStart = toDateTimeString(aTask.start)
      const aEnd = toDateTimeString(aTask.end)

      const bRowId = beforeInfo.rowId
      const aRowId = afterInfo.rowId

      const bProgress = bTask.progress ?? 0
      const aProgress = aTask.progress ?? 0

      const bDeps = normalizeTaskDependencies((bTask as any).dependencies ?? (bTask as any).attribute?.dependencies)
      const aDeps = normalizeTaskDependencies((aTask as any).dependencies ?? (aTask as any).attribute?.dependencies)
      const depsChanged = !isEqual(bDeps, aDeps)

      const bAssigneesRaw = (bTask as any).attribute?.assignees
      const aAssigneesRaw = (aTask as any).attribute?.assignees
      const bAssignees = Array.isArray(bAssigneesRaw) ? bAssigneesRaw.filter(Boolean) : []
      const aAssignees = Array.isArray(aAssigneesRaw) ? aAssigneesRaw.filter(Boolean) : []
      const assigneesChanged = !isEqual(bAssignees, aAssignees)

      const bDeadline = bTask.deadline ? toDateTimeString(bTask.deadline) : undefined
      const aDeadline = aTask.deadline ? toDateTimeString(aTask.deadline) : undefined
      const deadlineChanged = bDeadline !== aDeadline

      const hasChange =
        bRowId !== aRowId ||
        bStart !== aStart ||
        bEnd !== aEnd ||
        bProgress !== aProgress ||
        depsChanged ||
        assigneesChanged ||
        deadlineChanged

      if (hasChange) {
        affectedRowIdSet.add(bRowId)
        affectedRowIdSet.add(aRowId)

        const bRawAttr = ((bTask as any).attribute as TaskAttribute) || {}
        const aRawAttr = ((aTask as any).attribute as TaskAttribute) || {}
        const bIsMilestone = bTask.type === 'milestone' || bRawAttr.type === 'milestone'
        const aIsMilestone = aTask.type === 'milestone' || aRawAttr.type === 'milestone'

        const bAttr: TaskAttribute = {
          ...bRawAttr,
          ...(bIsMilestone ? { type: 'milestone' as const } : {}),
          ...(bTask.progress !== undefined && !bIsMilestone ? { progress: bTask.progress } : {}),
          assignees: bAssignees.length > 0 ? bAssignees : undefined,
          dependencies: bDeps.length > 0 ? bDeps : undefined,
          deadline: bDeadline,
        }
        const aAttr: TaskAttribute = {
          ...aRawAttr,
          ...(aIsMilestone ? { type: 'milestone' as const } : {}),
          ...(aTask.progress !== undefined && !aIsMilestone ? { progress: aTask.progress } : {}),
          assignees: aAssignees.length > 0 ? aAssignees : undefined,
          dependencies: aDeps.length > 0 ? aDeps : undefined,
          deadline: aDeadline,
        }

        beforeTasks.push({
          id: Number(taskIdStr),
          rowId: bRowId,
          name: bTask.name || '',
          start: bStart,
          end: bEnd,
          attribute: bAttr,
        })

        afterTasks.push({
          id: Number(taskIdStr),
          rowId: aRowId,
          name: aTask.name || '',
          start: aStart,
          end: aEnd,
          attribute: aAttr,
        })
      }
    }

    return {
      beforeTasks,
      afterTasks,
      affectedRowIds: Array.from(affectedRowIdSet),
    }
  }

  /**
   * 変更タスクリストを Undo/Redo スタックへ登録し、バックエンドへ保存・ブロードキャストする
   */
  const syncTasksWithUndo = async (
    description: string,
    beforeTasks: any[],
    afterTasks: any[],
    affectedRowIds: number[],
    options?: { skipReload?: boolean },
  ) => {
    pushAction({
      description,
      undo: async () => {
        await upsertGanttTasks(beforeTasks)
        await loadData(projectId.value, { silent: true })
      },
      redo: async () => {
        await upsertGanttTasks(afterTasks)
        await loadData(projectId.value, { silent: true })
      },
    })

    try {
      await upsertGanttTasks(afterTasks)
      if (!options?.skipReload) {
        await loadData(projectId.value, { silent: true })
      }
      publishEditEvent('task_upsert', {
        rowIds: affectedRowIds,
        targetName: afterTasks.length === 1 ? afterTasks[0]!.name : `${afterTasks.length}件のタスク`,
        isNew: false,
        taskId: String(afterTasks[0]!.id),
      })
    } catch (err) {
      console.error('[GanttChart] Failed to sync tasks with undo:', err)
      await loadData(projectId.value, { silent: true })
    }
  }

  /** 直近の cell-edit コマンドの前後全行データ（自動スケジューリングによる他行への波及を抽出するため保持） */
  let lastCellEditCommandRows: {
    before: moguchart.GanttRow[]
    after: moguchart.GanttRow[]
  } | null = null

  /**
   * moguchart-core からのコマンド発行イベントハンドラ
   */
  const handleCommand = async (e: any) => {
    const detail = getDetail<moguchart.CommandEventDetail>(e)
    if (!detail?.command) return

    const cmd = detail.command
    if (cmd.type === 'cell-edit' && cmd.before && cmd.after) {
      lastCellEditCommandRows = {
        before: cmd.before as moguchart.GanttRow[],
        after: cmd.after as moguchart.GanttRow[],
      }
      return
    }

    const supportedTypes: string[] = [
      'task-move',
      'task-resize',
      'task-progress',
      'task-deadline',
      'dependency-create',
      'dependency-delete',
    ]
    const isAutoScheduleCustom = cmd.type === 'custom' && cmd.description === '自動スケジューリング'

    if (!supportedTypes.includes(cmd.type) && !isAutoScheduleCustom) {
      return
    }

    if (isReadOnly.value && cmd.type !== 'task-progress') {
      return
    }

    if (!cmd.before || !cmd.after) {
      return
    }

    const { beforeTasks, afterTasks, affectedRowIds } = extractTaskChanges(
      cmd.before as moguchart.GanttRow[],
      cmd.after as moguchart.GanttRow[],
    )
    if (afterTasks.length === 0) {
      return
    }

    // 進捗率変更時の権限チェック
    if (cmd.type === 'task-progress') {
      const userId = userStore.currentUser?.id
      const userEmail = userStore.currentUser?.email
      const canEdit = afterTasks.every((t) => {
        const assignees = t.attribute?.assignees || []
        const isAssignee = (!!userId && assignees.includes(userId)) || (!!userEmail && assignees.includes(userEmail))
        return !isReadOnly.value || isAssignee
      })
      if (!canEdit) {
        await loadData(projectId.value, { silent: true })
        return
      }
    }

    await maybeAutoSnapshot()

    let description = 'タスクの変更'
    if (isAutoScheduleCustom) {
      description = '自動スケジューリング'
    } else if (cmd.type === 'task-move') {
      description = afterTasks.length > 1 ? `タスク一括移動 (${afterTasks.length}件)` : 'タスク移動'
    } else if (cmd.type === 'task-resize') {
      description = 'タスクリサイズ'
    } else if (cmd.type === 'task-progress') {
      description = 'タスク進捗率の変更'
    } else if (cmd.type === 'task-deadline') {
      description = 'タスク期限の変更'
    } else if (cmd.type === 'dependency-create') {
      description = 'タスクの依存関係を追加'
    } else if (cmd.type === 'dependency-delete') {
      description = 'タスクの依存関係を削除'
    }

    await syncTasksWithUndo(description, beforeTasks, afterTasks, affectedRowIds)
  }

  /**
   * moguchart-core からの履歴変更イベントハンドラ
   */
  const handleHistoryChange = (e: any) => {
    const detail = getDetail<moguchart.HistoryChangeEventDetail>(e)
    if (!detail) return
  }

  // タスクの表示用フォーマット関数
  const formatGanttTask = (task: any) => {
    const attribute = task.attribute as TaskAttribute | undefined
    const isMilestone = attribute?.type === 'milestone' || task.type === 'milestone'
    const colorPalette = attribute?.colorPalette

    let style: string | undefined = 'box-shadow: var(--task-box-shadow, 0 2px 4px rgba(0, 0, 0, 0.3)); '
    let labelStyle: string | undefined
    let pattern: moguchart.GanttTaskPattern | undefined

    if (colorPalette) {
      if (colorPalette.backgroundColor) {
        style = `background-color: ${colorPalette.backgroundColor}; ${style || ''}`
        if (!colorPalette.borderType || (colorPalette.borderType as string) === 'none') {
          style += `border-color: ${colorPalette.backgroundColor}; `
        }
      }
      if (colorPalette.color) {
        labelStyle = `color: ${colorPalette.color}; ${labelStyle || ''}`
      }
      if (colorPalette.pattern) {
        pattern = {
          type: colorPalette.pattern.type as moguchart.BarPattern,
          color: colorPalette.pattern.color,
        }
      }
      if (colorPalette.borderType && (colorPalette.borderType as string) !== 'none') {
        const borderStr = getBorderStyle(colorPalette.borderType, colorPalette.borderColor)
        if (borderStr) {
          style += borderStr
        }
      }
    }

    // lock / milestone → moguchart の resizable / movable に変換
    const isLocked = attribute?.lock === true
    const resizable = isLocked || isMilestone ? false : undefined
    const movable = isLocked ? ('none' as const) : undefined

    // 進捗編集可否:
    // プロジェクトが進捗管理有効 かつ (編集権限あり または 担当者) かつ ロックされていない かつ マイルストーンでない
    const userId = userStore.currentUser?.id
    const userEmail = userStore.currentUser?.email
    const assignees = attribute?.assignees || []
    const isAssignee = (!!userId && assignees.includes(userId)) || (!!userEmail && assignees.includes(userEmail))
    const canEditProgress =
      (!isReadOnly.value || isAssignee) &&
      !isLocked &&
      !isMilestone &&
      currentProject.value?.attribute?.enableProgress !== false

    const startDate = toLocalDate(task.start)
    const endDate = isMilestone ? new Date(startDate.getTime()) : toLocalDate(task.end)

    return {
      ...task,
      id: task.id.toString(),
      type: isMilestone ? ('milestone' as const) : undefined,
      start: startDate,
      end: endDate,
      style,
      labelStyle,
      pattern,
      resizable,
      movable,
      progress: isMilestone ? undefined : attribute?.progress,
      progressResizable: canEditProgress,
      dependencies: attribute?.dependencies,
      deadline: attribute?.deadline ? toLocalDate(attribute.deadline) : undefined,
      constraintType: attribute?.constraintType,
      constraintDate: attribute?.constraintDate ? toLocalDate(attribute.constraintDate) : undefined,
      html:
        attribute?.labels && attribute.labels.length > 0
          ? `<div style="display: flex; gap: 4px; padding: 2px 4px; overflow: hidden;">${attribute?.labels
              .map(
                (l) =>
                  `<span style="background-color: ${l.color}; color: ${getContrastColor(l.color)}; padding: 1px 6px; border-radius: 4px; font-size: 10px; font-weight: bold; white-space: nowrap;">${l.name}</span>`,
              )
              .join('')}</div>`
          : undefined,
    }
  }

  // ユーザー認証状態や権限状態の確定時にタスクの進捗編集可否（progressResizable）を再評価
  watch([() => userStore.currentUser, isReadOnly], () => {
    if (rows.value.length > 0) {
      rows.value = rows.value.map((r) => ({
        ...r,
        tasks: r.tasks.map((t: any) => {
          const attribute = t.attribute as TaskAttribute | undefined
          const isLocked = attribute?.lock === true
          const isMilestone = attribute?.type === 'milestone' || t.type === 'milestone'
          const userId = userStore.currentUser?.id
          const userEmail = userStore.currentUser?.email
          const assignees = attribute?.assignees || []
          const isAssignee = (!!userId && assignees.includes(userId)) || (!!userEmail && assignees.includes(userEmail))
          const canEditProgress =
            (!isReadOnly.value || isAssignee) &&
            !isLocked &&
            !isMilestone &&
            currentProject.value?.attribute?.enableProgress !== false
          return {
            ...t,
            progressResizable: canEditProgress,
          }
        }),
      }))
    }
  })

  /**
   * 編集イベント受信時の差分データ反映。
   * affectedRowIds が指定されていれば、その行のみ API で再取得して rows.value を更新する。
   * 指定がなければ全行を再取得して全置換する。
   */
  const applyDelta = async (affectedRowIds?: string[]) => {
    if (!projectId.value) return
    try {
      // 影響行が指定されている場合は行単位の取得APIを使用し、それ以外は全行取得
      const data =
        affectedRowIds && affectedRowIds.length > 0
          ? await selectGanttRows({ projectId: projectId.value, rowIds: affectedRowIds.map(Number) })
          : await selectGanttChart(projectId.value)

      const convertRow = (row: GanttRow) => ({
        ...row,
        id: row.id.toString(),
        parentId:
          (row.attribute as RowAttribute | undefined)?.parentId != null
            ? String((row.attribute as RowAttribute).parentId)
            : null,
        collapsed: (row.attribute as RowAttribute | undefined)?.collapsed ?? false,
        isSummary: (row.attribute as RowAttribute | undefined)?.isSummary,
        summaryColor: (row.attribute as RowAttribute | undefined)?.summaryColor,
        tasks: row.tasks.map(formatGanttTask),
        // RowAttribute のマーカーを moguchart.GanttMarker[] に変換
        markers: ((row as any).attribute as RowAttribute | undefined)?.markers?.map(
          (m: MarkerAttribute): moguchart.GanttMarker => ({
            id: m.id,
            name: m.name,
            date: toLocalDate(m.date),
            anchor: m.anchor,
            type: m.type,
            color: m.color,
            fontSize: m.fontSize,
          }),
        ),
      })

      const freshRows = data.map(convertRow)

      if (affectedRowIds && affectedRowIds.length > 0) {
        // 影響を受ける行だけ差し替え（他の行はそのまま保持）
        const freshMap = new Map(freshRows.map((r: any) => [String(r.id), r]))
        rows.value = rows.value.map((row) => {
          if (affectedRowIds.includes(String(row.id))) {
            const fresh = freshMap.get(String(row.id))
            return fresh || row
          }
          return row
        })
      } else {
        // 行の追加・削除・並べ替えなど構造的な変更 → 全行差し替え
        rows.value = freshRows
      }
    } catch (err) {
      console.error('[Collaboration] Failed to apply delta:', err)
    }
  }

  // 他ユーザーの編集イベントを受信して差分のみ反映（debounce付き）
  // イベント蓄積用バッファ
  let pendingEditEvents: { type: string; payload?: Record<string, any> }[] = []

  const flushRemoteEdits = debounce(async () => {
    const events = pendingEditEvents
    pendingEditEvents = []

    if (!projectId.value || events.length === 0) return

    // プロジェクトコメント更新がある場合、ストアのcommentCountを更新
    const hasProjectCommentUpdate = events.some(
      (e) => e.type === 'comment_update' && e.payload?.commentTarget === 'project',
    )
    if (hasProjectCommentUpdate) {
      invalidateProjectCommentsCache()
      await fetchProjectComments()
      await fetchProjects()
    }

    // full_reload / row_delete / row_upsert / row_reorder が含まれる場合は全行差し替え
    const needsFullReload = events.some((e) =>
      ['full_reload', 'row_delete', 'row_upsert', 'row_reorder'].includes(e.type),
    )

    if (needsFullReload) {
      await applyDelta()
      return
    }

    // task_upsert / task_delete / comment_update → 影響行だけ差分更新
    const affectedRowIds = new Set<string>()
    for (const e of events) {
      if (e.payload?.rowIds) {
        for (const id of e.payload.rowIds) {
          affectedRowIds.add(String(id))
        }
      }
    }

    if (affectedRowIds.size > 0) {
      await applyDelta([...affectedRowIds])
    } else {
      // rowId 情報がない場合はフォールバックで全行差し替え
      await applyDelta()
    }
  }, 1000)

  onEditEvent((event) => {
    pendingEditEvents.push({ type: event.type, payload: event.payload })
    flushRemoteEdits()
  })

  // --- データ永続化ロジック ---

  async function loadData(pId: string, options?: { silent?: boolean; resetScroll?: boolean }) {
    if (!pId) return
    const silent = options?.silent ?? false
    if (!silent) setIsLoading(true)
    try {
      // 公開閲覧モードでは REST API 経由でデータを取得（認証不要）
      let data: GanttRow[]
      if (isPublicViewMode.value) {
        const publicData = await fetchPublicGanttChart(pId)
        if (!publicData) {
          throw new Error('Public project data not available')
        }
        data = publicData
      } else {
        data = await selectGanttChart(pId)
        // プロジェクト関係者のユーザー情報を取得（名前解決用）
        loadProjectUsers(pId)
      }
      rows.value = data.map((row: GanttRow) => ({
        ...row,
        id: row.id.toString(),
        parentId:
          (row.attribute as RowAttribute | undefined)?.parentId != null
            ? String((row.attribute as RowAttribute).parentId)
            : null,
        collapsed: (row.attribute as RowAttribute | undefined)?.collapsed ?? false,
        isSummary: (row.attribute as RowAttribute | undefined)?.isSummary,
        summaryColor: (row.attribute as RowAttribute | undefined)?.summaryColor,
        tasks: row.tasks.map(formatGanttTask),
        // RowAttribute のマーカーを moguchart.GanttMarker[] に変換
        markers: (row.attribute as RowAttribute | undefined)?.markers?.map(
          (m: MarkerAttribute): moguchart.GanttMarker => ({
            id: m.id,
            name: m.name,
            date: toLocalDate(m.date),
            anchor: m.anchor,
            type: m.type,
            color: m.color,
            fontSize: m.fontSize,
          }),
        ),
      }))

      // 全タスクおよび行の画像URLをプリロードしてキャッシュを温める
      const allImageUrls: string[] = []
      for (const row of rows.value) {
        const rowUrls = (row as any).attribute?.imageUrls as string[] | undefined
        if (rowUrls) allImageUrls.push(...rowUrls.filter(Boolean))
        for (const task of row.tasks) {
          const urls = (task as any).attribute?.imageUrls as string[] | undefined
          if (urls) allImageUrls.push(...urls.filter(Boolean))
        }
      }
      if (allImageUrls.length > 0) preloadImages(allImageUrls)
    } catch (err) {
      console.error('Failed to load data:', err)
      alert({
        title: 'エラー',
        message: 'データの読み込みに失敗しました。',
      })
    } finally {
      if (!silent) setIsLoading(false)
      if (!isMinimapReady.value) {
        nextTick(() => {
          isMinimapReady.value = true
        })
      }
      if (options?.resetScroll) {
        await resetScroll()
      }
    }
  }

  const loadSnapshotData = async (pId: string, sName: string) => {
    setIsLoading(true)
    try {
      const data = await loadSnapshot({ projectId: pId, snapshotName: sName })
      snapshotProject.value = { ...data.project, role: 'viewer' }

      // スナップショットのコメントデータをキャッシュにプリロード
      const taskCommentEntries: { taskId: number; comments: any[] }[] = []
      const rowCommentEntries: { rowId: number; comments: any[] }[] = []

      rows.value = data.rows.map((row: any) => {
        // 行コメントの処理
        const rowComments = row.comments as any[] | undefined
        if (rowComments && rowComments.length > 0) {
          row.commentCount = rowComments.length
          rowCommentEntries.push({ rowId: Number(row.id), comments: rowComments })
        }

        return {
          ...row,
          id: row.id.toString(),
          parentId:
            (row.attribute as RowAttribute | undefined)?.parentId != null
              ? String((row.attribute as RowAttribute).parentId)
              : null,
          collapsed: (row.attribute as RowAttribute | undefined)?.collapsed ?? false,
          isSummary: (row.attribute as RowAttribute | undefined)?.isSummary,
          summaryColor: (row.attribute as RowAttribute | undefined)?.summaryColor,
          tasks: row.tasks.map((task: any) => {
            // タスクコメントの処理
            const taskComments = task.comments as any[] | undefined
            if (taskComments && taskComments.length > 0) {
              task.commentCount = taskComments.length
              taskCommentEntries.push({ taskId: Number(task.id), comments: taskComments })
            }
            return formatGanttTask(task)
          }),
          // RowAttribute のマーカーを moguchart.GanttMarker[] に変換
          markers: (row.attribute as RowAttribute | undefined)?.markers?.map(
            (m: MarkerAttribute): moguchart.GanttMarker => ({
              id: m.id,
              name: m.name,
              date: toLocalDate(m.date),
              anchor: m.anchor,
              type: m.type,
              color: m.color,
              fontSize: m.fontSize,
            }),
          ),
        }
      }) as any

      if (taskCommentEntries.length > 0) {
        preloadCommentsCache(taskCommentEntries)
      }
      if (rowCommentEntries.length > 0) {
        preloadRowCommentsCache(rowCommentEntries)
      }

      // 全タスクおよび行の画像URLをプリロードしてキャッシュを温める
      const allImageUrls: string[] = []
      for (const row of rows.value) {
        const rowUrls = (row as any).attribute?.imageUrls as string[] | undefined
        if (rowUrls) allImageUrls.push(...rowUrls.filter(Boolean))
        for (const task of row.tasks) {
          const urls = (task as any).attribute?.imageUrls as string[] | undefined
          if (urls) allImageUrls.push(...urls.filter(Boolean))
        }
      }
      if (allImageUrls.length > 0) preloadImages(allImageUrls)

      // プロジェクトコメントの処理
      const snapshotProjectComments = data.project.comments as any[] | undefined
      if (snapshotProjectComments && snapshotProjectComments.length > 0) {
        snapshotProject.value = { ...snapshotProject.value!, commentCount: snapshotProjectComments.length }
        projectComments.value = snapshotProjectComments as Comment[]
        projectCommentsFetchedAt = Infinity
      }

      chartStartStr.value = data.project.start || chartStartStr.value
      chartEndStr.value = data.project.end || chartEndStr.value
    } catch (err) {
      console.error('Failed to load snapshot data:', err)
      alert({
        title: 'エラー',
        message: 'スナップショットの読み取りに失敗しました。',
      })
    } finally {
      setIsLoading(false)
      if (!isMinimapReady.value) {
        nextTick(() => {
          isMinimapReady.value = true
        })
      }
      await resetScroll()
    }
  }

  /** コラボレーションセッションの同期（参加・離脱） */
  const syncCollaborationSession = async (pId: string | null, oldPId?: string | null) => {
    if (isSnapshotMode.value || isPublicViewMode.value) {
      await leaveProject()
      return
    }

    if (oldPId && oldPId !== pId) {
      await leaveProject()
    }

    if (pId && userStore.user) {
      await joinProject(
        pId,
        userStore.user.email || userStore.user.id,
        userStore.user.displayName,
        userStore.firebaseUser?.photoURL || undefined,
      )
    } else {
      await leaveProject()
    }
  }

  watch(storeProjectId, async (newProjectId, oldProjectId) => {
    // 別のプロジェクトに切り替わった場合のみ差分比較を解除（初回ロード時は解除しない）
    if (oldProjectId && oldProjectId !== newProjectId) {
      stopSnapshotDiff()
    }
    if (isSnapshotMode.value) return // スナップショットモード時はストアの監視を無視
    isMinimapReady.value = false

    if (!newProjectId) {
      stopSnapshotDiff()
      clearHistory()
      rows.value = []
      const currentRouteId = Array.isArray(route.params.id) ? route.params.id[0] : route.params.id
      if (currentRouteId) {
        router.push('/')
      }
      await syncCollaborationSession(null, oldProjectId)
      await resetScroll()
      return
    }

    const project = projects.value.find((p) => p.id === newProjectId)
    if (project) {
      chartStartStr.value = project.start
      chartEndStr.value = project.end
    }
    clearHistory()
    loadData(newProjectId, { resetScroll: true })

    const currentRouteId = Array.isArray(route.params.id) ? route.params.id[0] : route.params.id
    if (newProjectId && currentRouteId !== newProjectId) {
      router.push({ path: `/${newProjectId}`, query: route.query })
    }

    // コラボレーション: プロジェクト切替時にプレゼンスを更新（公開閲覧モードでは不要）
    await syncCollaborationSession(newProjectId, oldProjectId)
  })

  watch(
    () => route.params.snapshotName,
    async (newSnapshotName) => {
      if (newSnapshotName && projectId.value) {
        clearHistory()
        loadSnapshotData(projectId.value, newSnapshotName as string)
      }
    },
    { immediate: true },
  )

  watch(
    () => userStore.user,
    async (newUser) => {
      if (isSnapshotMode.value) return // スナップショットモードではプロジェクト読み込みや未ログイン解除を無視

      if (newUser) {
        // ユーザーがログインした場合、プロジェクトリストを読み込む
        await fetchProjects()

        const routeId = Array.isArray(route.params.id) ? route.params.id[0] : route.params.id
        const targetProject = routeId ? projects.value.find((p) => p.id === routeId) : undefined

        if (targetProject) {
          if (storeProjectId.value === targetProject.id) {
            // すでに同一IDがセットされている場合（公開閲覧からの切り替えなど）は watch(storeProjectId) が発火しないため明示的にリロード
            loadData(targetProject.id, { resetScroll: true })
            await syncCollaborationSession(targetProject.id)
          } else {
            setProjectId(targetProject.id)
          }
        } else if (!userStore.suppressProjectList) {
          // 匿名ログイン後の案内ダイアログ表示中は抑制する
          isProjectListDialogVisible.value = true
        }
      } else if (!isPublicViewMode.value) {
        // ユーザーがログアウトした場合、データをクリアする
        // ただし公開閲覧モードではクリアしない
        await syncCollaborationSession(null)
        rows.value = []
        clearProjectStore()
      }
    },
    { immediate: true }, // コンポーネントのマウント時に即時実行する
  )

  // 公開閲覧モードに切り替わったらガントデータを読み込む
  watch(isPublicViewMode, async (isPublic) => {
    if (isPublic) {
      await syncCollaborationSession(null)
    } else if (projectId.value && userStore.user) {
      await syncCollaborationSession(projectId.value)
    }

    if (isPublic && projectId.value) {
      // すでに App.vue でプロジェクト情報はストアに設定済み
      // ここではガントチャートデータを読み込む
      const project = storeProject.value
      if (project) {
        chartStartStr.value = project.start
        chartEndStr.value = project.end
      }
      clearHistory()
      await loadData(projectId.value, { resetScroll: true })
    }
  }, { immediate: true })

  // 匿名ログイン後の案内ダイアログが閉じられたらプロジェクト一覧を表示する
  watch(
    () => userStore.suppressProjectList,
    (suppressed) => {
      if (!suppressed && userStore.user && !isSnapshotMode.value) {
        const routeId = Array.isArray(route.params.id) ? route.params.id[0] : route.params.id
        const targetProject = routeId ? projects.value.find((p) => p.id === routeId) : undefined
        if (!targetProject) {
          isProjectListDialogVisible.value = true
        }
      }
    },
  )

  /** 指定された行IDが配下に子を持つ親行（サマリー行）かどうかを判定 */
  const isParentRow = (rowId: string | number | null | undefined): boolean => {
    if (rowId == null) return false
    const targetIdNum = Number(rowId)
    return rows.value.some((r) => {
      const pid =
        ((r as any).attribute as RowAttribute | undefined)?.parentId ??
        (r.parentId != null ? Number(r.parentId) : null)
      return pid === targetIdNum
    })
  }

  const handleTaskUpdate = async (e: any) => {
    const detail = getDetail<moguchart.TaskUpdateEventDetail>(e)
    if (detail.isDragging || detail.isCancel || detail.isOutside) {
      return
    }

    // コピー以外（通常の移動・リサイズ・一括移動）は moguchart-core の GanttCommand 経由で同期するためスキップ
    if (detail.mode !== 'copy') {
      return
    }

    // サマリータスク自体の更新はスキップ
    if (isSummaryTaskId(detail.id)) {
      return
    }

    await maybeAutoSnapshot()

    const isDisableCrossRowMove = !!currentProject.value?.attribute?.disableCrossRowMove
    const data = {
      id: 0,
      rowId: Number(detail.targetRowId),
      name: detail.name || '',
      start: toDateTimeString(detail.start),
      end: toDateTimeString(detail.end),
      attribute: {},
    }

    // コピー時は元タスクのIDで検索する
    const sourceTaskIdStr = String(detail.id)
    const row = rows.value.find((r) => r.tasks.some((t) => t.id === sourceTaskIdStr))
    if (isDisableCrossRowMove && row) {
      data.rowId = Number(row.id)
    }
    const task = row?.tasks.find((t) => t.id === sourceTaskIdStr)
    if (task) {
      const attribute = (task as any).attribute as TaskAttribute | undefined
      if (attribute) {
        // コピー時は接続線情報（dependencies）を引き継がない
        const { dependencies: _deps, ...attributeWithoutDeps } = attribute
        data.attribute = attributeWithoutDeps
      }
    }

    const result = await upsertGanttTasks([data])
    const newTaskId = result[0]!
    const affectedTaskId = String(newTaskId)
    pushAction({
      description: 'タスクコピー',
      undo: async () => {
        await deleteGanttTask([newTaskId])
        await loadData(projectId.value, { silent: true })
      },
      redo: async () => {
        await upsertGanttTasks([{ ...data, id: 0 }])
        await loadData(projectId.value, { silent: true })
      },
    })
    await loadData(projectId.value, { silent: true })
    const affectedRowIds = [...new Set([Number(detail.targetRowId), ...(row ? [Number(row.id)] : [])])]
    publishEditEvent('task_upsert', {
      rowIds: affectedRowIds,
      targetName: data.name,
      isNew: true,
      taskId: affectedTaskId,
    })
  }

  const handleTaskProgressChange = async (_e: any) => {
    // moguchart-core の GanttCommand ('task-progress') 経由で一括同期されるためここでは何もしない
  }

  const handleDependencyCreate = async (_e: any) => {
    // moguchart-core の GanttCommand ('dependency-create') 経由で一括同期されるためここでは何もしない
  }

  const dependencyContextMenu = ref({
    visible: false,
    x: 0,
    y: 0,
    sourceTaskId: null as string | null,
    targetTaskId: null as string | null,
  })

  const isDependencyEditDialogVisible = ref(false)
  const editingDependency = ref<{
    sourceTaskId: string
    targetTaskId: string
    sourceTaskName: string
    targetTaskName: string
    type: DependencyType
    lag: number
  } | null>(null)

  watch(isDependencyEditDialogVisible, (visible) => {
    if (!visible) {
      ganttChartRef.value?.clearDependencySelection?.()
    }
  })

  const openDependencyEditDialog = (sourceTaskId: string, targetTaskId: string) => {
    if (!sourceTaskId || !targetTaskId || isReadOnly.value) return

    const sourceRow = rows.value.find((r) => r.tasks.some((t) => String(t.id) === String(sourceTaskId)))
    const sourceTask = sourceRow?.tasks.find((t) => String(t.id) === String(sourceTaskId))
    const targetRow = rows.value.find((r) => r.tasks.some((t) => String(t.id) === String(targetTaskId)))
    const targetTask = targetRow?.tasks.find((t) => String(t.id) === String(targetTaskId))
    if (!sourceTask || !targetTask) return

    const rawDeps =
      targetTask.dependencies ??
      ((targetTask as any).attribute as TaskAttribute | undefined)?.dependencies ??
      []
    const matchedDep = rawDeps.find(
      (d) => moguchart.getDependencyTaskId(d as moguchart.GanttDependency) === String(sourceTaskId),
    )
    const normalized = matchedDep
      ? moguchart.normalizeDependencyLink(matchedDep as moguchart.GanttDependency)
      : { taskId: String(sourceTaskId), type: 'FS' as DependencyType, lag: 0 }

    editingDependency.value = {
      sourceTaskId: String(sourceTaskId),
      targetTaskId: String(targetTaskId),
      sourceTaskName: sourceTask.name || '',
      targetTaskName: targetTask.name || '',
      type: normalized.type as DependencyType,
      lag: normalized.lag,
    }
    isDependencyEditDialogVisible.value = true
  }

  const handleDependencyEdit = (e: any) => {
    if (isReadOnly.value) return
    const detail = getDetail<moguchart.DependencyEditEventDetail>(e)
    if (!detail?.sourceTaskId || !detail?.targetTaskId) return
    dependencyContextMenu.value.visible = false
    openDependencyEditDialog(detail.sourceTaskId, detail.targetTaskId)
  }

  const handleDependencyClick = (e: any) => {
    if (isReadOnly.value) return
    const detail = getDetail<moguchart.DependencyClickEventDetail>(e)
    const event = detail.event
    if (!event) return

    // ダブルクリック時は接続線編集ダイアログを表示
    if (event.type === 'dblclick' || (event.type === 'click' && event.detail >= 2 && event.button === 0)) {
      event.preventDefault()
      dependencyContextMenu.value.visible = false
      openDependencyEditDialog(detail.sourceTaskId, detail.targetTaskId)
      return
    }

    // 右クリック（またはcontextmenuイベント）時のみコンテキストメニューを表示（左クリック時はコアの選択/削除UIを使用）
    if (event.type === 'contextmenu' || event.button === 2) {
      event.preventDefault()
      chartContextMenu.value.visible = false
      taskContextMenu.value.visible = false
      contextMenu.value.visible = false
      markerContextMenu.value.visible = false
      dependencyContextMenu.value = {
        visible: true,
        x: event.clientX,
        y: event.clientY,
        sourceTaskId: detail.sourceTaskId,
        targetTaskId: detail.targetTaskId,
      }
    }
  }

  const handleEditDependencyFromContextMenu = async () => {
    const { sourceTaskId, targetTaskId } = dependencyContextMenu.value
    dependencyContextMenu.value.visible = false
    if (!sourceTaskId || !targetTaskId || isReadOnly.value) return

    await new Promise((resolve) => setTimeout(resolve, 150))
    openDependencyEditDialog(sourceTaskId, targetTaskId)
  }

  /** 現在のプロジェクト設定に応じた自動・手動スケジューリングオプションを取得する */
  const getAutoScheduleOptions = (): moguchart.AutoScheduleOptions => {
    const isMonthly = currentProject.value?.attribute?.granularity === 'monthly'
    const mode = currentProject.value?.attribute?.autoScheduleMode || 'push-only'
    const calendarMode = isMonthly
      ? 'calendar'
      : currentProject.value?.attribute?.autoScheduleCalendarMode || 'calendar'
    const nonWorkingDates =
      calendarMode !== 'calendar' ? currentProject.value?.attribute?.nonWorkingDates : undefined
    return {
      mode,
      respectMovable: true,
      calendarMode,
      isHoliday: createProjectHolidayChecker(nonWorkingDates, japaneseHolidayChecker),
      nonWorkingDays: calendarMode !== 'calendar' ? currentProject.value?.attribute?.nonWorkingDays : undefined,
    }
  }

  const saveDependencyEdit = async (payload: { type: DependencyType; lag: number }) => {
    const current = editingDependency.value
    isDependencyEditDialogVisible.value = false
    if (!current || isReadOnly.value) return

    const { sourceTaskId, targetTaskId } = current
    const hasValueChanged = current.type !== payload.type || current.lag !== payload.lag
    if (!hasValueChanged) return

    const newEntry = moguchart.createDependencyEntry(sourceTaskId, payload.type, payload.lag) as TaskDependency

    let nextRows = rows.value.map((r) => {
      if (!r.tasks.some((t) => String(t.id) === targetTaskId)) return r
      return {
        ...r,
        tasks: r.tasks.map((t) => {
          if (String(t.id) !== targetTaskId) return t
          const attr = ((t as any).attribute as TaskAttribute | undefined) || {}
          const rawDeps = t.dependencies ?? attr.dependencies ?? []
          const nextDeps = rawDeps.map((d) =>
            moguchart.getDependencyTaskId(d as moguchart.GanttDependency) === sourceTaskId
              ? (newEntry as any)
              : d,
          )
          return {
            ...t,
            dependencies: nextDeps,
            attribute: {
              ...attr,
              dependencies: nextDeps as TaskDependency[],
            },
          }
        }),
      }
    })

    const shouldSchedule = await confirm({
      title: '自動スケジューリングの確認',
      message: '自動スケジューリングしますか？',
      confirmText: 'はい',
      cancelText: 'いいえ',
    })

    if (shouldSchedule) {
      const scheduleResult = moguchart.propagateAutoSchedule(
        nextRows as any,
        [sourceTaskId],
        getAutoScheduleOptions(),
      )
      if (scheduleResult.hasChanges) {
        nextRows = scheduleResult.rows as any
      }
    }

    const { beforeTasks, afterTasks, affectedRowIds } = extractTaskChanges(
      rows.value as any,
      nextRows as any,
    )
    if (afterTasks.length === 0) return

    rows.value = nextRows
    await maybeAutoSnapshot()
    await syncTasksWithUndo('接続線の編集', beforeTasks, afterTasks, affectedRowIds)
  }

  const handleDeleteDependencyFromEditDialog = async () => {
    const current = editingDependency.value
    isDependencyEditDialogVisible.value = false
    if (!current) return
    await removeDependency(current.sourceTaskId, current.targetTaskId)
  }

  const removeDependency = async (sourceTaskId: string, targetTaskId: string) => {
    if (isReadOnly.value) return

    const targetRow = rows.value.find((r) => r.tasks.some((t) => t.id === targetTaskId))
    const targetTask = targetRow?.tasks.find((t) => t.id === targetTaskId)

    if (!targetRow || !targetTask) return

    const sourceRow = rows.value.find((r) => r.tasks.some((t) => t.id === sourceTaskId))
    const sourceTask = sourceRow?.tasks.find((t) => t.id === sourceTaskId)

    const sourceName = sourceTask?.name || '先行タスク'
    const targetName = targetTask?.name || '後続タスク'

    const result = await confirm({
      title: '接続線削除の確認',
      message: `「<b>${escapeHtml(sourceName)}</b>」から「<b>${escapeHtml(targetName)}</b>」への接続線を削除してもよろしいですか？`,
      confirmText: '削除',
      confirmColor: 'error',
    })

    if (!result) return

    ganttChartRef.value?.triggerDependencyDelete(sourceTaskId, targetTaskId)
  }

  const handleDependencyDelete = async (_e: any) => {
    // moguchart-core の GanttCommand ('dependency-delete') 経由で一括同期されるためここでは何もしない
  }

  const handleDeleteDependencyFromContextMenu = async () => {
    dependencyContextMenu.value.visible = false
    const { sourceTaskId, targetTaskId } = dependencyContextMenu.value
    if (!sourceTaskId || !targetTaskId) return
    await removeDependency(sourceTaskId, targetTaskId)
  }

  // --- ドラッグ＆ドロップ関連 ---
  const handleTaskDragStart = (e: DragEvent, task: moguchart.GanttTask) => {
    const isMilestone = moguchart.isMilestoneTask(task) || (task as any).attribute?.type === 'milestone'
    if (e.dataTransfer) {
      e.dataTransfer.setData('application/json', JSON.stringify(task))
      e.dataTransfer.effectAllowed = 'copy'

      // ドラッグイメージをカスタマイズ
      const dragImage = document.createElement('div')
      dragImage.id = 'custom-drag-image'
      dragImage.style.cssText = `
        position: absolute;
        top: -9999px;
        left: -9999px;
        width: 180px;
        height: ${barHeight.value}px;
        border-radius: 4px;
        padding: 0 8px;
        display: flex;
        align-items: center;
        font-size: 12px;
        ${task.labelStyle || 'color: #ffffff'};
        font-weight: bold;
        box-shadow: 0 4px 6px rgba(0,0,0,0.1);
        background-color: ${isMilestone ? '#8b5cf6' : '#3b82f6'};
        ${task.style || ''};
        ${moguchart.getPatternStyle(task.pattern)};
      `
      dragImage.textContent = isMilestone ? `◆ ${task.name || ''}` : task.name || ''
      document.body.appendChild(dragImage)

      e.dataTransfer.setDragImage(dragImage, 0, 0)
    }

    if (ganttChartRef.value) {
      ganttChartRef.value.externalDraggingTask = {
        ...task,
        type: isMilestone ? 'milestone' : 'task',
        attribute: (task as any).attribute,
      } as any
    }
  }

  const handleTaskDragEnd = () => {
    if (ganttChartRef.value) {
      ganttChartRef.value.externalDraggingTask = null
    }

    // カスタムドラッグイメージのクリーンアップ
    const dragImage = document.getElementById('custom-drag-image')
    if (dragImage) {
      dragImage.remove()
    }
  }

  const handleTaskDrop = async (e: any) => {
    const detail = getDetail<moguchart.TaskDropEventDetail>(e)
    const { task, dropDate, targetRowId } = detail

    try {
      const isMilestone = moguchart.isMilestoneTask(task) || (task as any).attribute?.type === 'milestone'
      const newStart = new Date(dropDate)
      const duration = isMilestone ? 0 : new Date(task.end).getTime() - new Date(task.start).getTime()
      const newEnd = new Date(newStart.getTime() + duration)

      // 楽観的UI更新: アニメーション用の仮タスクを表示
      const tempId = -Date.now()
      const optimisticTask = {
        ...task,
        id: tempId,
        type: isMilestone ? ('milestone' as const) : undefined,
        rowId: Number(targetRowId),
        name: task.name || '',
        start: newStart,
        end: newEnd,
        style: `box-shadow: var(--task-box-shadow, 0 2px 4px rgba(0, 0, 0, 0.3)); ${(task as any).style || ''}; transform-origin: center; animation: pop-in 0.5s cubic-bezier(0.34, 1.56, 0.64, 1) forwards;`,
      }

      rows.value = rows.value.map((r) => {
        if (String(r.id) === String(targetRowId)) {
          return { ...r, tasks: [...r.tasks, optimisticTask as any] }
        }
        return r
      })

      // 新規タスク作成
      const taskAny = task as any
      let colorPalette = taskAny.attribute?.colorPalette

      if (!colorPalette && taskAny.style) {
        const bgMatch = taskAny.style.match(/background-color:\s*([^;]+)/)
        if (bgMatch) {
          colorPalette = {
            backgroundColor: bgMatch[1].trim(),
            color: taskAny.labelStyle?.match(/color:\s*([^;]+)/)?.[1].trim() || '#ffffff',
            pattern: taskAny.pattern,
          }
        }
      }

      const taskData = {
        id: 0, // 新規作成
        rowId: Number(targetRowId),
        name: task.name,
        start: toDateTimeString(newStart),
        end: toDateTimeString(newEnd),
        attribute: {
          ...(taskAny.attribute || {}),
          ...(isMilestone ? { type: 'milestone' as const } : {}),
          description: taskAny.attribute?.description || '',
          colorPalette,
        },
      } as any

      const result = await upsertGanttTasks([taskData])
      const newTaskId = result[0]!
      pushAction({
        description: 'タスクドロップ',
        undo: async () => {
          await deleteGanttTask([newTaskId])
          await loadData(projectId.value, { silent: true })
        },
        redo: async () => {
          await upsertGanttTasks([{ ...taskData, id: 0 }])
          await loadData(projectId.value, { silent: true })
        },
      })
      await loadData(projectId.value, { silent: true })
      publishEditEvent('task_upsert', {
        rowIds: [Number(targetRowId)],
        targetName: task.name,
        isNew: true,
        taskId: String(newTaskId),
      })
    } catch (err) {
      console.error('Failed to drop task:', err)
      await alert({
        title: 'エラー',
        message: 'タスクの作成に失敗しました。',
      })
    }
  }

  const handleSelectTaskFromLog = (taskId: string) => {
    if (ganttChartRef.value && typeof ganttChartRef.value.selectTask === 'function') {
      ganttChartRef.value.selectTask(taskId)
    } else {
      // Fallback in case selectTask is not directly available, though the user requested to call it.
      selectedTaskIds.value = [taskId]
    }
  }

  const handleClickLogFromActivity = (log: ActivityLogEntry) => {
    // プロジェクトコメント更新ログのクリック → サイドバーを開く（既に開いていたら何もしない）
    if (log.type === 'comment_update' && log.commentTarget === 'project') {
      if (!commentSidebarOpen.value) {
        commentSidebarOpen.value = true
      }
    }
  }

  const handleDblClickTaskFromLog = (log: ActivityLogEntry) => {
    if (log.type === 'comment_update') {
      // コメント更新ログ: commentTarget に応じて適切なダイアログを開く
      const commentTarget = log.commentTarget || (log.taskId ? 'task' : log.rowId ? 'row' : 'project')

      if (commentTarget === 'task' && log.taskId) {
        handleSelectTaskFromLog(log.taskId)
        const taskIdNum = Number(log.taskId)
        const row = rows.value.find((r) => r.tasks.some((t) => Number(t.id) === taskIdNum))
        const task = row?.tasks.find((t) => Number(t.id) === taskIdNum)

        commentDialogTaskId.value = taskIdNum
        commentDialogRowId.value = null
        commentDialogProjectId.value = null
        commentDialogTargetName.value = task?.name || ''
        isCommentDialogVisible.value = true
      } else if (commentTarget === 'row' && log.rowId) {
        const rowIdNum = Number(log.rowId)
        const row = rows.value.find((r) => Number(r.id) === rowIdNum)

        commentDialogTaskId.value = null
        commentDialogRowId.value = rowIdNum
        commentDialogProjectId.value = null
        commentDialogTargetName.value = row?.name || log.targetName || ''
        isCommentDialogVisible.value = true
      } else if (commentTarget === 'project') {
        handleAddCommentToProject()
      }
      return
    }

    if (!log.taskId) return

    // タスクを選択状態にする
    handleSelectTaskFromLog(log.taskId)
    startEditingTask(log.taskId)
  }

  // --- ダイアログ関連 ---
  const isDialogVisible = ref(false)

  // ダイアログが閉じられた場合（バツボタン・ESC・背景クリック等）に編集中タスク通知を解除
  watch(isDialogVisible, (visible) => {
    if (!visible) {
      updateEditingTasks([])
    }
  })

  // --- マーカーダイアログ関連 ---
  const isMarkerDialogVisible = ref(false)
  const editingMarker = ref<MarkerAttribute | null>(null)
  const editingMarkerRowId = ref<string | undefined>()
  const editingMarkerDefaultDate = ref<string | undefined>()

  const editingTask = ref<EditingTaskData>({
    id: '',
    rowId: '',
    name: '',
    start: '',
    end: '',
    description: '',
    labels: [],
    progress: undefined,
  })

  // --- 進捗率変更ダイアログ（閲覧権限用） ---
  const isProgressDialogVisible = ref(false)
  const editingProgressTask = ref<{ id: string; name: string; progress: number } | null>(null)

  const openProgressDialog = (taskId: string) => {
    const row = rows.value.find((r) => r.tasks.some((t) => t.id === taskId))
    const task = row?.tasks.find((t) => t.id === taskId)
    if (!row || !task) return

    const attr = (task as any)?.attribute as TaskAttribute | undefined
    editingProgressTask.value = {
      id: task.id,
      name: task.name || '',
      progress: attr?.progress ?? 0,
    }
    isProgressDialogVisible.value = true
    // 他ユーザーにこのタスクを編集中であることを通知
    updateEditingTasks([task.id])
  }

  const closeProgressDialog = () => {
    isProgressDialogVisible.value = false
    editingProgressTask.value = null
    updateEditingTasks([])
  }

  const saveTaskProgress = async (newProgress: number) => {
    if (!editingProgressTask.value) return
    const taskIdStr = editingProgressTask.value.id
    const row = rows.value.find((r) => r.tasks.some((t) => t.id === taskIdStr))
    const task = row?.tasks.find((t) => t.id === taskIdStr)
    if (!row || !task) {
      closeProgressDialog()
      return
    }

    const attr = ((task as any).attribute as TaskAttribute) || {}
    const oldProgress = attr.progress ?? 0

    // ダイアログを閉じる & 編集中通知解除
    isProgressDialogVisible.value = false
    editingProgressTask.value = null
    updateEditingTasks([])

    // 値に変更がなければ終了
    if (oldProgress === newProgress) return

    await maybeAutoSnapshot()

    const beforeData = {
      id: Number(task.id),
      rowId: Number(row.id),
      name: task.name || '',
      start: toDateTimeString(task.start),
      end: toDateTimeString(task.end),
      attribute: {
        ...attr,
        description: attr.description || undefined,
        colorPalette: attr.colorPalette ? { ...attr.colorPalette } : undefined,
        labels: attr.labels ? [...attr.labels] : undefined,
        lock: attr.lock,
        progress: attr.progress,
        assignees: attr.assignees ? [...attr.assignees] : undefined,
        dependencies: attr.dependencies ? [...attr.dependencies] : undefined,
        imageUrls: attr.imageUrls ? [...attr.imageUrls] : undefined,
      },
    }

    const afterData = {
      ...beforeData,
      attribute: {
        ...beforeData.attribute,
        progress: newProgress,
      },
    }

    pushAction({
      description: '進捗率変更',
      undo: async () => {
        await upsertGanttTasks([beforeData])
        await loadData(projectId.value, { silent: true })
      },
      redo: async () => {
        await upsertGanttTasks([afterData])
        await loadData(projectId.value, { silent: true })
      },
    })

    // 楽観的UI更新：API完了前にローカルのrowsを即時反映
    const updatedProgressTask = formatGanttTask({
      ...afterData,
      commentCount: (task as any)?.commentCount ?? 0,
    })
    rows.value = rows.value.map((r) => {
      if (String(r.id) === String(row.id)) {
        return {
          ...r,
          tasks: r.tasks.map((t) => (String(t.id) === String(task.id) ? (updatedProgressTask as any) : t)),
        }
      }
      return r
    })

    await upsertGanttTasks([afterData])
    await loadData(projectId.value, { silent: true })
    publishEditEvent('task_upsert', {
      rowIds: [Number(row.id)],
      targetName: task.name || '',
      isNew: false,
      taskId: String(task.id),
    })
  }

  const startEditingTask = (taskId: string) => {
    const row = rows.value.find((r) => r.tasks.some((t) => t.id === taskId))
    const task = row?.tasks.find((t) => t.id === taskId)

    if (row && task) {
      const taskWithAttr = task as unknown as { attribute?: TaskAttribute }
      const attr = taskWithAttr.attribute
      const isMilestone = moguchart.isMilestoneTask(task as any) || attr?.type === 'milestone'

      editingTask.value = {
        id: task.id,
        rowId: row.id,
        name: task.name || '',
        start: toDateTimeString(task.start),
        end: isMilestone ? toDateTimeString(task.start) : toDateTimeString(task.end),
        type: isMilestone ? 'milestone' : 'task',
        description: attr?.description || '',
        colorPalette: attr?.colorPalette ? { ...attr.colorPalette } : undefined,
        labels: attr?.labels ? [...attr.labels] : [],
        lock: attr?.lock,
        progress: isMilestone ? undefined : attr?.progress,
        assignees: attr?.assignees ? [...attr.assignees] : undefined,
        dependencies: attr?.dependencies ? [...attr.dependencies] : undefined,
        imageUrls: attr?.imageUrls ? [...attr.imageUrls] : undefined,
        deadline: attr?.deadline,
        constraintType: attr?.constraintType,
        constraintDate: attr?.constraintDate,
      }
      isDialogVisible.value = true
      // 他ユーザーにこのタスクを編集中であることを通知
      updateEditingTasks([task.id])
    }
  }

  const handleTaskDblClick = (e: any) => {
    const detail = getDetail<moguchart.TaskClickEventDetail>(e)
    const task = detail.task
    const taskId = String(task.id)

    // サマリータスクの場合は対応する親行の編集ダイアログを開く
    if (task.type === 'summary' || isSummaryTaskId(taskId)) {
      if (isReadOnly.value) return
      const rowId = Number(taskId.replace('-summary', ''))
      const row = rows.value.find((r) => Number(r.id) === rowId)
      if (row) {
        const attribute = (row as any).attribute as RowAttribute | undefined
        editingRowData.value = {
          id: rowId,
          name: row.name,
          description: attribute?.description || '',
          labels: attribute?.labels ? attribute.labels.map((l) => ({ ...l })) : [],
          summaryColor: attribute?.summaryColor || '',
        }
        isRowEditDialogVisible.value = true
      }
      return
    }

    // 担当者判定
    const row = rows.value.find((r) => r.tasks.some((t) => t.id === taskId))
    const targetTask = row?.tasks.find((t) => t.id === taskId)
    const attr = (targetTask as any)?.attribute as TaskAttribute | undefined
    const userId = userStore.currentUser?.id
    const userEmail = userStore.currentUser?.email
    const assignees = attr?.assignees || []
    const isAssignee = (!!userId && assignees.includes(userId)) || (!!userEmail && assignees.includes(userEmail))

    const isMilestone = moguchart.isMilestoneTask(targetTask as any) || attr?.type === 'milestone'

    // 閲覧権限モードの場合、自分が担当者 かつ プロジェクトで進捗管理が有効（かつマイルストーンでない）場合に進捗率ダイアログを開く
    if (isReadOnly.value) {
      if (!isMilestone && isAssignee && currentProject.value?.attribute?.enableProgress !== false) {
        openProgressDialog(taskId)
      }
      return
    }

    startEditingTask(taskId)
  }

  const saveTask = async (taskData: typeof editingTask.value) => {
    await maybeAutoSnapshot()

    const isMilestone = taskData.type === 'milestone'
    let resolvedStartStr = taskData.start
    let resolvedEndStr = isMilestone ? taskData.start : taskData.end

    // 新規作成時に自動スケジューリングが有効かつ先行タスクが設定されている場合、初期日程を先行タスク制約に合わせる
    if (
      !taskData.id &&
      currentProject.value?.attribute?.autoSchedule &&
      taskData.dependencies &&
      taskData.dependencies.length > 0 &&
      !taskData.lock
    ) {
      const startMs = toLocalDate(resolvedStartStr).getTime()
      const endMs = toLocalDate(resolvedEndStr).getTime()
      const durationMs = isMilestone ? 0 : Math.max(0, endMs - startMs)
      if (!Number.isNaN(startMs) && !Number.isNaN(endMs)) {
        const taskMap = new Map<string, { startMs: number; endMs: number }>()
        for (const r of rows.value) {
          for (const t of r.tasks) {
            const s = t.start instanceof Date ? t.start.getTime() : new Date(t.start).getTime()
            const e = t.end instanceof Date ? t.end.getTime() : new Date(t.end).getTime()
            if (!Number.isNaN(s) && !Number.isNaN(e)) {
              taskMap.set(String(t.id), { startMs: s, endMs: e })
            }
          }
        }
        let maxRequiredStartMs = -Infinity
        for (const dep of taskData.dependencies) {
          const link = moguchart.normalizeDependencyLink(dep as moguchart.GanttDependency)
          const pred = taskMap.get(String(link.taskId))
          if (!pred) continue
          const reqMs = moguchart.computeRequiredStartMs(
            pred.startMs,
            pred.endMs,
            durationMs,
            link.type,
            link.lag,
          )
          if (reqMs > maxRequiredStartMs) {
            maxRequiredStartMs = reqMs
          }
        }
        if (maxRequiredStartMs !== -Infinity) {
          const mode = currentProject.value?.attribute?.autoScheduleMode || 'push-only'
          const nextStartMs = mode === 'strict' ? maxRequiredStartMs : Math.max(startMs, maxRequiredStartMs)
          if (nextStartMs !== startMs) {
            resolvedStartStr = toDateTimeString(new Date(nextStartMs))
            resolvedEndStr = toDateTimeString(new Date(nextStartMs + durationMs))
          }
        }
      }
    }

    // 新規作成の場合、アニメーション用の楽観的UI更新を行う
    if (!taskData.id) {
      const tempId = -Date.now()
      const start = toLocalDate(resolvedStartStr)
      const end = isMilestone ? new Date(start.getTime()) : toLocalDate(resolvedEndStr)

      // スタイルの構築
      let style = 'box-shadow: var(--task-box-shadow, 0 2px 4px rgba(0, 0, 0, 0.3)); '
      if (taskData.colorPalette?.backgroundColor) {
        style += `background-color: ${taskData.colorPalette.backgroundColor}; `
      } else if (!isMilestone) {
        style += `background-color: ${DEFAULT_TASK_COLOR}; `
      }

      const borderStr = getBorderStyle(taskData.colorPalette?.borderType, taskData.colorPalette?.borderColor)
      if (borderStr) {
        style += borderStr
      } else if (taskData.colorPalette?.backgroundColor) {
        // デフォルトでは背景色と同じ色を枠線にする（既存の挙動）
        style += `border-color: ${taskData.colorPalette.backgroundColor}; `
      }

      // アニメーションの追加
      style += `transform-origin: center; animation: pop-in 0.5s cubic-bezier(0.34, 1.56, 0.64, 1) forwards;`

      const optimisticTask = {
        id: tempId,
        type: isMilestone ? ('milestone' as const) : undefined,
        name: taskData.name,
        start,
        end,
        style,
      }

      rows.value = rows.value.map((r) => {
        if (Number(r.id) === Number(taskData.rowId)) {
          return { ...r, tasks: [...r.tasks, optimisticTask as any] }
        }
        return r
      })
    }

    const data: GanttTask = {
      id: Number(taskData.id),
      rowId: Number(taskData.rowId),
      name: taskData.name,
      start: resolvedStartStr,
      end: resolvedEndStr,
      attribute: {
        type: isMilestone ? 'milestone' : undefined,
        description: taskData.description || undefined,
        colorPalette: taskData.colorPalette,
        labels: taskData.labels,
        lock: taskData.lock || undefined,
        progress: !isMilestone && taskData.progress != null ? taskData.progress : undefined,
        assignees: taskData.assignees && taskData.assignees.length > 0 ? taskData.assignees : undefined,
        dependencies: taskData.dependencies && taskData.dependencies.length > 0 ? taskData.dependencies : undefined,
        imageUrls: taskData.imageUrls && taskData.imageUrls.length > 0 ? taskData.imageUrls : undefined,
        deadline: taskData.deadline || undefined,
        constraintType: taskData.constraintType || undefined,
        constraintDate:
          taskData.constraintType && taskData.constraintDate ? taskData.constraintDate : undefined,
      },
    }

    const dataToSave: GanttTask = data

    // コラボレーター一覧をバックグラウンドで最新化
    userStore.fetchCollaborators().catch(() => {})

    // ダイアログを閉じる
    isDialogVisible.value = false

    // 編集中タスクの通知を解除
    updateEditingTasks([])

    let affectedTaskId = String(taskData.id)
    const affectedRowIdSet = new Set<number>([Number(taskData.rowId)])
    if (!taskData.id) {
      // 新規作成
      const result = await upsertGanttTasks([dataToSave])
      const newTaskId = result[0]!
      affectedTaskId = String(newTaskId)
      pushAction({
        description: 'タスク作成',
        undo: async () => {
          await deleteGanttTask([newTaskId])
          await loadData(projectId.value, { silent: true })
        },
        redo: async () => {
          await upsertGanttTasks([{ ...dataToSave, id: 0 }])
          await loadData(projectId.value, { silent: true })
        },
      })
    } else {
      // 編集：変更前のデータを保持
      const taskIdStr = String(taskData.id)
      const beforeRow = rows.value.find((r) => r.tasks.some((t) => t.id === taskIdStr))
      const beforeTask = beforeRow?.tasks.find((t) => t.id === taskIdStr)
      if (beforeRow) {
        affectedRowIdSet.add(Number(beforeRow.id))
      }

      // 楽観的UI更新用の行配列を構築
      const updatedFormattedTask = formatGanttTask({
        ...dataToSave,
        commentCount: (beforeTask as any)?.commentCount ?? 0,
      })
      const targetRowIdStr = String(taskData.rowId)
      let nextRows = rows.value.map((r) => {
        const hasTask = r.tasks.some((t) => String(t.id) === taskIdStr)
        const isTargetRow = String(r.id) === targetRowIdStr
        if (hasTask && isTargetRow) {
          return {
            ...r,
            tasks: r.tasks.map((t) => (String(t.id) === taskIdStr ? (updatedFormattedTask as any) : t)),
          }
        }
        if (hasTask && !isTargetRow) {
          return {
            ...r,
            tasks: r.tasks.filter((t) => String(t.id) !== taskIdStr),
          }
        }
        if (!hasTask && isTargetRow) {
          return {
            ...r,
            tasks: [...r.tasks, updatedFormattedTask as any],
          }
        }
        return r
      })

      const beforeTasksToSave: GanttTask[] = []
      const afterTasksToSave: GanttTask[] = [dataToSave]
      const beforeAttr = (beforeTask as any)?.attribute as TaskAttribute | undefined

      if (beforeTask && beforeRow) {
        beforeTasksToSave.push({
          id: Number(beforeTask.id),
          rowId: Number(beforeRow.id),
          name: beforeTask.name || '',
          start: toDateTimeString(beforeTask.start),
          end: toDateTimeString(beforeTask.end),
          attribute: {
            type: beforeAttr?.type,
            description: beforeAttr?.description || undefined,
            colorPalette: beforeAttr?.colorPalette ? { ...beforeAttr.colorPalette } : undefined,
            labels: beforeAttr?.labels ? [...beforeAttr.labels] : undefined,
            lock: beforeAttr?.lock,
            progress: beforeAttr?.progress,
            assignees: beforeAttr?.assignees ? [...beforeAttr.assignees] : undefined,
            dependencies: beforeAttr?.dependencies ? [...beforeAttr.dependencies] : undefined,
            imageUrls: beforeAttr?.imageUrls ? [...beforeAttr.imageUrls] : undefined,
            deadline: beforeAttr?.deadline,
            constraintType: beforeAttr?.constraintType,
            constraintDate: beforeAttr?.constraintDate,
          },
        })
      }

      // プロジェクトの自動スケジューリングが有効な場合、後続タスクへのカスケード移動を計算
      if (currentProject.value?.attribute?.autoSchedule) {
        const scheduleResult = moguchart.propagateAutoSchedule(
          nextRows as any,
          [taskIdStr],
          getAutoScheduleOptions(),
        )
        if (scheduleResult.hasChanges) {
          nextRows = scheduleResult.rows as any
          const {
            beforeTasks: cascadedBefore,
            afterTasks: cascadedAfter,
            affectedRowIds: cascadedRowIds,
          } = extractTaskChanges(rows.value as any, nextRows as any)

          for (const rowId of cascadedRowIds) {
            affectedRowIdSet.add(rowId)
          }
          for (const bTask of cascadedBefore) {
            if (String(bTask.id) !== taskIdStr) {
              beforeTasksToSave.push(bTask)
            }
          }
          for (const aTask of cascadedAfter) {
            if (String(aTask.id) !== taskIdStr) {
              afterTasksToSave.push(aTask)
            } else {
              afterTasksToSave[0] = aTask
            }
          }
        }
      }

      if (beforeTasksToSave.length > 0) {
        pushAction({
          description: 'タスク編集',
          undo: async () => {
            await upsertGanttTasks(beforeTasksToSave)
            await loadData(projectId.value, { silent: true })
          },
          redo: async () => {
            await upsertGanttTasks(afterTasksToSave)
            await loadData(projectId.value, { silent: true })
          },
        })
      }

      // 楽観的UI更新：API完了前にローカルのrowsを即時反映
      rows.value = nextRows

      await upsertGanttTasks(afterTasksToSave)
    }
    await loadData(projectId.value, { silent: true })
    publishEditEvent('task_upsert', {
      rowIds: Array.from(affectedRowIdSet),
      targetName: taskData.name,
      isNew: !taskData.id,
      taskId: affectedTaskId,
    })
  }

  const execDeleteTasksWithAnimation = async (taskIds: string[]) => {
    // ロックされたタスクを除外
    const unlocked = taskIds.filter((taskId) => {
      const row = rows.value.find((r) => r.tasks.some((t) => t.id === taskId))
      const task = row?.tasks.find((t) => t.id === taskId)
      const attr = (task as any)?.attribute as TaskAttribute | undefined
      return !attr?.lock
    })
    if (unlocked.length === 0) {
      alert({ title: '削除不可', message: 'ロックされたタスクは削除できません。' })
      return
    }
    if (unlocked.length < taskIds.length) {
      alert({ title: '注意', message: 'ロックされたタスクはスキップされました。' })
    }

    await maybeAutoSnapshot()

    // Undo用に削除前のタスクデータを保持
    const deletedTasks: { taskData: any; rowId: string }[] = []
    for (const taskId of unlocked) {
      const row = rows.value.find((r) => r.tasks.some((t) => t.id === taskId))
      const task = row?.tasks.find((t) => t.id === taskId)
      if (row && task) {
        const attr = (task as any).attribute as TaskAttribute | undefined
        deletedTasks.push({
          rowId: row.id,
          taskData: {
            id: Number(task.id), // Undo時は元のIDで復元
            rowId: Number(row.id),
            name: task.name || '',
            start: toDateTimeString(task.start),
            end: toDateTimeString(task.end),
            attribute: attr ? { ...attr } : {},
          },
        })
      }
    }

    // 1. アニメーション適用
    rows.value = rows.value.map((row) => ({
      ...row,
      tasks: row.tasks.map((t) => {
        if (unlocked.includes(String(t.id))) {
          return {
            ...t,
            style: `${(t as any).style || ''}; animation: fade-out 0.3s ease-out forwards; pointer-events: none;`,
          }
        }
        return t
      }),
    }))

    // 2. 待機
    await new Promise((resolve) => setTimeout(resolve, 300))

    // 3. API削除
    await deleteGanttTask(unlocked.map(Number))

    // 3.5. 削除されたタスクに紐付く画像を Storage から削除
    const imageUrlsToDelete = deletedTasks
      .flatMap((d) => (d.taskData.attribute?.imageUrls as string[] | undefined) ?? [])
      .filter(Boolean)
    if (imageUrlsToDelete.length > 0) {
      deleteImagesFromStorage(imageUrlsToDelete) // 非同期で実行（メイン処理をブロックしない）
    }

    // 4. Undo/Redo記録
    if (deletedTasks.length > 0) {
      pushAction({
        description: `タスク削除 (${deletedTasks.length}件)`,
        undo: async () => {
          await upsertGanttTasks(deletedTasks.map((d) => d.taskData))
          await loadData(projectId.value, { silent: true })
        },
        redo: async () => {
          // NOTE: Undo復元後のIDは変わるので、最新のrowsから名前で再検索
          // ただし完全一致は保証できないため、loadData後に再取得して削除
          // ここではシンプルにredo用のタスクデータを再作成して削除
          const currentTaskIds: number[] = []
          for (const dt of deletedTasks) {
            const row = rows.value.find((r) => String(r.id) === String(dt.rowId))
            if (row) {
              const matchingTask = row.tasks.find(
                (t) =>
                  t.name === dt.taskData.name &&
                  toDateTimeString(t.start) === dt.taskData.start &&
                  toDateTimeString(t.end) === dt.taskData.end,
              )
              if (matchingTask) {
                currentTaskIds.push(Number(matchingTask.id))
              }
            }
          }
          if (currentTaskIds.length > 0) {
            await deleteGanttTask(currentTaskIds)
          }
          await loadData(projectId.value, { silent: true })
        },
      })
    }

    // 5. データリロード
    selectedTaskIds.value = []
    // 削除前に収集したrowId情報を使って通知（loadData後はタスクが消えているため）
    const affectedRowIds = [...new Set(deletedTasks.map((d) => Number(d.rowId)))]
    await loadData(projectId.value, { silent: true })
    const deletedNames = deletedTasks.map((d) => d.taskData.name).filter(Boolean)
    publishEditEvent('task_delete', {
      rowIds: affectedRowIds,
      targetName: deletedNames.length === 1 ? deletedNames[0] : `${deletedNames.length}件`,
    })
  }

  const deleteTask = async (taskId: string) => {
    isDialogVisible.value = false
    await execDeleteTasksWithAnimation([taskId])
  }

  /** 行の現在の並び順を取得する（orderが未設定または0の場合はrows.value内のインデックスに基づく） */
  const getRowOrder = (row: moguchart.GanttRow | { id: string | number; [key: string]: any }): number => {
    if (typeof (row as any).order === 'number' && !isNaN((row as any).order) && (row as any).order > 0) {
      return (row as any).order
    }
    const idx = rows.value.findIndex((r) => String(r.id) === String(row.id))
    return idx !== -1 ? idx + 1 : 1
  }

  const handleRowReordered = async (e: any) => {
    if (currentProject.value?.attribute?.disableRowReorder) return
    const detail = getDetail<moguchart.RowReorderEventDetail>(e)
    await maybeAutoSnapshot()

    let isSuccess = false

    setIsLoading(true)
    try {
      // Undo用に並び替え前の順序を保持
      const beforeOrder = rows.value.map((row, index) => ({
        id: Number(row.id),
        order: index + 1,
      }))
      const beforeOrderMap = new Map<string, number>()
      rows.value.forEach((row, index) => {
        beforeOrderMap.set(String(row.id), index + 1)
      })

      // 並び替え後の順序マップを作成
      const orderedRows = detail.rows.map((row, index) => ({
        id: Number(row.id),
        order: index + 1,
      }))
      const newOrderMap = new Map<string, number>()
      detail.rows.forEach((row, index) => {
        newOrderMap.set(String(row.id), index + 1)
      })

      // parentId が変化した行（子行の間にドロップして兄弟化された行）を検出
      const oldParentMap = new Map<string, number | null>()
      const oldAttrMap = new Map<string, RowAttribute | undefined>()
      for (const r of rows.value) {
        oldParentMap.set(r.id, r.parentId != null ? Number(r.parentId) : null)
        oldAttrMap.set(r.id, (r as any).attribute as RowAttribute | undefined)
      }

      const rowsToUpdate: GanttRow[] = []
      const undoUpdates: GanttRow[] = []

      for (const r of detail.rows) {
        const oldParentId = oldParentMap.get(r.id) ?? null
        const newParentId = r.parentId != null ? Number(r.parentId) : null
        if (oldParentId !== newParentId) {
          const origAttr = oldAttrMap.get(r.id) || {}
          const newAttr: RowAttribute = {
            ...origAttr,
            parentId: newParentId,
          }
          const restoredAttr: RowAttribute = {
            ...origAttr,
            parentId: oldParentId,
          }
          rowsToUpdate.push({
            id: Number(r.id),
            name: r.name,
            order: newOrderMap.get(String(r.id)) ?? 1,
            projectId: projectId.value,
            visible: r.visible ?? true,
            attribute: newAttr,
            tasks: [],
          })
          undoUpdates.push({
            id: Number(r.id),
            name: r.name,
            order: beforeOrderMap.get(String(r.id)) ?? 1,
            projectId: projectId.value,
            visible: r.visible ?? true,
            attribute: restoredAttr,
            tasks: [],
          })
        }
      }

      await updateGanttRowOrder(orderedRows)
      if (rowsToUpdate.length > 0) {
        await upsertGanttRow(rowsToUpdate)
      }

      // loadData() を呼ぶとローカルでの並べ替えと前後してちらつくため、ローカルデータを直接更新する
      rows.value = detail.rows.map((row, index) => {
        const updated = rowsToUpdate.find((u) => String(u.id) === row.id)
        return {
          ...row,
          order: index + 1,
          attribute: updated ? updated.attribute : (row as any).attribute,
        }
      })
      publishEditEvent('row_reorder')

      pushAction({
        description: '行並び替え',
        undo: async () => {
          await updateGanttRowOrder(beforeOrder)
          if (undoUpdates.length > 0) {
            await upsertGanttRow(undoUpdates)
          }
          await loadData(projectId.value, { silent: true })
        },
        redo: async () => {
          await updateGanttRowOrder(orderedRows)
          if (rowsToUpdate.length > 0) {
            await upsertGanttRow(rowsToUpdate)
          }
          await loadData(projectId.value, { silent: true })
        },
      })
      isSuccess = true
    } catch (err) {
      console.error('Failed to reorder rows:', err)
      alert({
        title: 'エラー',
        message: '行の並び順の更新に失敗しました。',
      })
      // エラーが発生した場合はサーバーの状態に戻す
      await loadData(projectId.value, { silent: true })
    } finally {
      setIsLoading(false)
    }
  }

  const handleRowHeaderResize = (e: any) => {
    if (gridEnabled.value) return
    const detail = getDetail<moguchart.RowHeaderResizeEventDetail>(e)
    baseRowHeaderWidth.value = Math.max(60, Math.round(detail.width / zoomScale.value))
  }

  const handleColumnResize = (e: any) => {
    const detail = getDetail<moguchart.ColumnResizeEventDetail>(e)
    if (!detail?.columnId || typeof detail.width !== 'number') return
    const canonicalId =
      detail.columnId === 'startMonth' || detail.columnId === 'startDateTime'
        ? 'startDate'
        : detail.columnId === 'endMonth' || detail.columnId === 'endDateTime'
          ? 'endDate'
          : detail.columnId
    gridColumnWidths.value = {
      ...gridColumnWidths.value,
      [canonicalId]: Math.round(detail.width),
      [detail.columnId]: Math.round(detail.width),
    }
  }

  const handleColumnReorder = (e: any) => {
    const detail = getDetail<moguchart.ColumnReorderEventDetail>(e)
    if (!detail?.columnId || !detail?.targetColumnId) return
    const toCanonical = (id: string) =>
      id === 'startMonth' || id === 'startDateTime'
        ? 'startDate'
        : id === 'endMonth' || id === 'endDateTime'
          ? 'endDate'
          : id
    const sourceId = toCanonical(detail.columnId)
    const targetId = toCanonical(detail.targetColumnId)
    if (sourceId === targetId) return

    const currentOrder = normalizeGridColumnOrder(gridColumnOrder.value)
    const filtered = currentOrder.filter((id) => id !== sourceId)
    const targetIdx = filtered.indexOf(targetId)
    if (targetIdx === -1) return

    const insertIdx = detail.position === 'left' ? targetIdx : targetIdx + 1
    filtered.splice(insertIdx, 0, sourceId)
    gridColumnOrder.value = filtered
  }

  let cellEditSaveQueue: Promise<void> = Promise.resolve()
  let pendingCellEditSaves = 0

  const handleCellEdit = async (e: any) => {
    const commandRows = lastCellEditCommandRows
    lastCellEditCommandRows = null

    const detail = getDetail<moguchart.CellEditEventDetail>(e)
    if (!detail) return

    // Tab / Enter で連続してセルを移動・編集した際に非同期の loadData が後続の編集結果を上書きしないよう直列化し、
    // ローカルの rows.value も即時更新しておく
    if (detail.rows && Array.isArray(detail.rows)) {
      rows.value = detail.rows as any
    }

    pendingCellEditSaves += 1
    const runSave = async () => {
      try {
        if (detail.columnId === 'name') {
          if (isReadOnly.value) {
            await loadData(projectId.value, { silent: true })
            return
          }
          const nextName = String(detail.newValue ?? '').trim()
          if (!nextName) {
            await loadData(projectId.value, { silent: true })
            return
          }
          await maybeAutoSnapshot()
          await updateRowName(Number(detail.rowId), nextName, { skipReload: true })
          if (pendingCellEditSaves === 1 && projectId.value) {
            await loadData(projectId.value, { silent: true })
          }
          return
        }

        if (!detail.previousRow || !detail.row) return

        const beforeRowsForExtract = commandRows?.before ?? [detail.previousRow]
        const afterRowsForExtract = commandRows?.after ?? (detail.rows ?? [detail.row])

        const { beforeTasks, afterTasks, affectedRowIds } = extractTaskChanges(
          beforeRowsForExtract,
          afterRowsForExtract,
        )
        if (afterTasks.length === 0) return

        if (detail.columnId === 'progress') {
          const userId = userStore.currentUser?.id
          const userEmail = userStore.currentUser?.email
          const canEdit = afterTasks.every((t) => {
            const assignees = t.attribute?.assignees || []
            const isAssignee =
              (!!userId && assignees.includes(userId)) ||
              (!!userEmail && assignees.includes(userEmail))
            return !isReadOnly.value || isAssignee
          })
          if (!canEdit) {
            await loadData(projectId.value, { silent: true })
            return
          }
        } else if (isReadOnly.value) {
          await loadData(projectId.value, { silent: true })
          return
        }

        if (detail.columnId === 'assignees') {
          userStore.fetchCollaborators().catch(() => {})
        }

        await maybeAutoSnapshot()
        const colTitle = detail.column?.title ?? detail.columnId
        await syncTasksWithUndo(`${colTitle} の編集`, beforeTasks, afterTasks, affectedRowIds, {
          skipReload: true,
        })

        if (pendingCellEditSaves === 1 && projectId.value) {
          await loadData(projectId.value, { silent: true })
        }

        if (detail.columnId === 'assignees' && projectId.value) {
          loadProjectUsers(projectId.value).catch(() => {})
        }
      } finally {
        pendingCellEditSaves = Math.max(0, pendingCellEditSaves - 1)
      }
    }

    cellEditSaveQueue = cellEditSaveQueue.then(runSave, runSave)
    await cellEditSaveQueue
  }

  const handleCellPaste = async (e: any) => {
    const commandRows = lastCellEditCommandRows
    lastCellEditCommandRows = null

    const detail = getDetail<moguchart.CellPasteEventDetail>(e)
    if (!detail || !Array.isArray(detail.changes) || detail.changes.length === 0) return

    const beforeRows = commandRows?.before ?? (rows.value as any as moguchart.GanttRow[])
    const afterRows = commandRows?.after ?? detail.rows

    if (detail.rows && Array.isArray(detail.rows)) {
      rows.value = detail.rows as any
    }

    pendingCellEditSaves += 1
    const runSave = async () => {
      try {
        if (isReadOnly.value) {
          await loadData(projectId.value, { silent: true })
          return
        }

        const beforeRowMap = new Map<string, moguchart.GanttRow>()
        for (const r of beforeRows) {
          beforeRowMap.set(String(r.id), r)
        }

        const beforeRowUpdates: GanttRow[] = []
        const afterRowUpdates: GanttRow[] = []

        for (const aRow of afterRows) {
          const bRow = beforeRowMap.get(String(aRow.id))
          if (!bRow) continue
          const nextName = String(aRow.name ?? '').trim()
          const prevName = String(bRow.name ?? '').trim()
          if (nextName && nextName !== prevName) {
            const attr = ((aRow as any).attribute as RowAttribute | undefined) ?? {}
            beforeRowUpdates.push({
              id: Number(aRow.id),
              name: prevName,
              order: getRowOrder(bRow),
              projectId: projectId.value,
              visible: bRow.visible ?? true,
              attribute: attr,
              tasks: [],
            })
            afterRowUpdates.push({
              id: Number(aRow.id),
              name: nextName,
              order: getRowOrder(aRow),
              projectId: projectId.value,
              visible: aRow.visible ?? true,
              attribute: attr,
              tasks: [],
            })
          }
        }

        const { beforeTasks, afterTasks, affectedRowIds } = extractTaskChanges(beforeRows, afterRows)
        if (afterRowUpdates.length === 0 && afterTasks.length === 0) return

        const hasAssigneeChange = detail.changes.some((c) => c.columnId === 'assignees')
        if (hasAssigneeChange) {
          userStore.fetchCollaborators().catch(() => {})
        }

        await maybeAutoSnapshot()

        const description = `セルの一括貼り付け (${detail.changes.length}件)`
        pushAction({
          description,
          undo: async () => {
            if (beforeRowUpdates.length > 0) {
              await upsertGanttRow(beforeRowUpdates)
            }
            if (beforeTasks.length > 0) {
              await upsertGanttTasks(beforeTasks)
            }
            await loadData(projectId.value, { silent: true })
          },
          redo: async () => {
            if (afterRowUpdates.length > 0) {
              await upsertGanttRow(afterRowUpdates)
            }
            if (afterTasks.length > 0) {
              await upsertGanttTasks(afterTasks)
            }
            await loadData(projectId.value, { silent: true })
          },
        })

        if (afterRowUpdates.length > 0) {
          await upsertGanttRow(afterRowUpdates)
        }
        if (afterTasks.length > 0) {
          await upsertGanttTasks(afterTasks)
        }

        if (pendingCellEditSaves === 1 && projectId.value) {
          await loadData(projectId.value, { silent: true })
        }

        if (afterTasks.length > 0) {
          publishEditEvent('task_upsert', {
            rowIds: affectedRowIds,
            targetName: `${afterTasks.length}件のタスク`,
            isNew: false,
            taskId: String(afterTasks[0]!.id),
          })
        } else if (afterRowUpdates.length > 0) {
          publishEditEvent('row_upsert', {
            targetName:
              afterRowUpdates.length === 1
                ? afterRowUpdates[0]!.name
                : `${afterRowUpdates.length}件の行`,
          })
        }

        if (hasAssigneeChange && projectId.value) {
          loadProjectUsers(projectId.value).catch(() => {})
        }

        snackbar({
          message: `${detail.changes.length}件のセルを貼り付けました`,
          color: 'success',
        })
      } catch (err) {
        console.error('[GanttChart] Failed to save pasted cells:', err)
        await loadData(projectId.value, { silent: true })
      } finally {
        pendingCellEditSaves = Math.max(0, pendingCellEditSaves - 1)
      }
    }

    cellEditSaveQueue = cellEditSaveQueue.then(runSave, runSave)
    await cellEditSaveQueue
  }

  // --- 行追加関連 ---
  /** 行から親行ID（数値またはnull）を取得する */
  const getRowParentId = (row: moguchart.GanttRow | undefined): number | null => {
    if (!row) return null
    const attrParentId = ((row as any).attribute as RowAttribute | undefined)?.parentId
    if (attrParentId != null) {
      return Number(attrParentId)
    }
    if (row.parentId != null && row.parentId !== '') {
      return Number(row.parentId)
    }
    return null
  }

  /** 親行IDが現在の行リスト内に実在する場合のみ有効な親行IDとして返す */
  const resolveValidParentId = (parentId: number | null): number | null => {
    if (parentId == null || Number.isNaN(parentId)) return null
    return rows.value.some((r) => Number(r.id) === parentId) ? parentId : null
  }

  const handleAddRow = async (index?: number, count: number = 1, parentId: number | null = null) => {
    await maybeAutoSnapshot()

    setIsLoading(true)
    try {
      const targetIndex = index ?? rows.value.length
      const newName = '新規行'
      const newAttribute: RowAttribute = parentId != null ? { parentId } : {}
      const newRowIds: number[] = []

      // 指定された数だけ新規行を追加
      for (let i = 0; i < count; i++) {
        const newRowId = (await upsertGanttRow({
          id: 0,
          name: newName,
          order: targetIndex + 1 + i,
          projectId: projectId.value,
          visible: true,
          attribute: { ...newAttribute },
          tasks: [],
        })) as number
        newRowIds.push(newRowId)
      }

      // 挿入位置に関わらず順序を更新して正規化する
      // (既存のorderが連番でない場合に意図しない位置に入るのを防ぐため)
      const currentRows = [...rows.value]
      const newRowStubs = newRowIds.map((id) => ({ id: String(id) }) as any)
      currentRows.splice(targetIndex, 0, ...newRowStubs)

      const orderedRows = currentRows.map((row, idx) => ({
        id: Number(row.id),
        order: idx + 1,
      }))

      await updateGanttRowOrder(orderedRows)

      // Undo/Redo記録
      let createdRowIds = [...newRowIds]
      pushAction({
        description: `行追加 (${count}件)`,
        undo: async () => {
          await deleteGanttRow(createdRowIds)
          await loadData(projectId.value, { silent: true })
        },
        redo: async () => {
          // 再作成
          const reNewRowIds: number[] = []
          for (let i = 0; i < count; i++) {
            const id = (await upsertGanttRow({
              id: 0,
              name: newName,
              order: targetIndex + 1 + i,
              projectId: projectId.value,
              visible: true,
              attribute: { ...newAttribute },
              tasks: [],
            })) as number
            reNewRowIds.push(id)
          }
          const rowsBeforeInsert = [...rows.value]
          const reNewRowStubs = reNewRowIds.map((id) => ({ id: String(id) }) as any)
          rowsBeforeInsert.splice(targetIndex, 0, ...reNewRowStubs)
          const reOrderedRows = rowsBeforeInsert.map((row, idx) => ({
            id: Number(row.id),
            order: idx + 1,
          }))
          await updateGanttRowOrder(reOrderedRows)
          createdRowIds = reNewRowIds
          await loadData(projectId.value, { silent: true })
        },
      })

      await loadData(projectId.value, { silent: true })
      publishEditEvent('row_upsert', { targetName: newName, isNew: true })
      // 最後に追加した行の名前を編集状態にする
      const lastRowId = newRowIds[newRowIds.length - 1]
      if (lastRowId !== undefined) {
        startEditingRowByName(lastRowId, newName)
      }
    } catch (err) {
      console.error('Failed to add row:', err)
      alert({
        title: 'エラー',
        message: '行の追加に失敗しました。',
      })
    } finally {
      setIsLoading(false)
      closeContextMenu()
    }
  }

  const startEditingRowByName = async (rowId: number, name: string) => {
    await nextTick()
    if (gridEnabled.value && gridEditable.value && !isReadOnly.value) {
      setTimeout(() => {
        ganttChartRef.value?.startCellEdit?.(String(rowId), 'name')
      }, 100)
      return
    }
    // DOM描画完了を待つために少し遅延させる
    setTimeout(() => {
      // 名前を含む要素を探す (XPath)
      const xpath = `//div[text()="${name}"] | //span[text()="${name}"]`
      const result = document.evaluate(xpath, document, null, XPathResult.ORDERED_NODE_SNAPSHOT_TYPE, null)

      let target: HTMLElement | null = null
      if (result.snapshotLength > 0) {
        // 複数ヒットする場合は最後の要素を採用する（新規追加行はDOMの後方にある可能性が高いため）
        target = result.snapshotItem(result.snapshotLength - 1) as HTMLElement
      }

      if (target) {
        const targetRect = target.getBoundingClientRect()
        editingInputStyle.value = {
          top: `${targetRect.top}px`,
          left: `${targetRect.left}px`,
          width: `${Math.max(targetRect.width, 140)}px`,
          height: `${barHeight.value + barMargin.value * 2}px`,
        }
        editingRowId.value = rowId
        editingRowName.value = name

        setTimeout(() => {
          const input = document.getElementById('row-edit-input')
          if (input) {
            ;(input as HTMLInputElement).focus()
            ;(input as HTMLInputElement).select()
          }
        }, 0)
      }
    }, 100)
  }

  const updateRowName = async (
    rowId: number,
    name: string,
    options?: { skipReload?: boolean },
  ) => {
    const row = rows.value.find((r) => Number(r.id) === rowId)
    if (!row) return

    const attribute = (row as any).attribute as RowAttribute | undefined
    const beforeName = row.name

    await upsertGanttRow({
      id: rowId,
      name,
      order: getRowOrder(row),
      projectId: projectId.value,
      visible: row.visible || true,
      attribute: attribute || {},
      tasks: [],
    })

    if (beforeName !== name) {
      pushAction({
        description: '行名変更',
        undo: async () => {
          await upsertGanttRow({
            id: rowId,
            name: beforeName,
            order: getRowOrder(row),
            projectId: projectId.value,
            visible: row.visible || true,
            attribute: attribute || {},
            tasks: [],
          })
          await loadData(projectId.value, { silent: true })
        },
        redo: async () => {
          await upsertGanttRow({
            id: rowId,
            name,
            order: getRowOrder(row),
            projectId: projectId.value,
            visible: row.visible || true,
            attribute: attribute || {},
            tasks: [],
          })
          await loadData(projectId.value, { silent: true })
        },
      })
    }

    if (!options?.skipReload) {
      await loadData(projectId.value, { silent: true })
    }
    publishEditEvent('row_upsert', { targetName: name })
  }

  // --- Inline Row Editing ---
  const editingRowId = ref<number | null>(null)
  const editingRowName = ref('')
  const editingInputStyle = ref({
    top: '0px',
    left: '0px',
    width: '0px',
    height: '0px',
  })

  // --- Row Edit Dialog ---
  const isRowEditDialogVisible = ref(false)
  const editingRowData = ref<EditingRowData>({
    id: 0,
    name: '',
    description: '',
  })

  const handleEditRowFromContextMenu = async () => {
    const rowId = contextMenu.value.rowId
    if (rowId === null) return

    const row = rows.value.find((r) => Number(r.id) === rowId)
    if (!row) return

    const attribute = (row as any).attribute as RowAttribute | undefined

    closeContextMenu()
    await new Promise((resolve) => setTimeout(resolve, 200))

    editingRowData.value = {
      id: rowId,
      name: row.name,
      description: attribute?.description || '',
      labels: attribute?.labels ? attribute.labels.map((l) => ({ ...l })) : [],
      summaryColor: attribute?.summaryColor || '',
    }
    isRowEditDialogVisible.value = true
  }

  const saveRow = async (data: EditingRowData) => {
    await maybeAutoSnapshot()

    const row = rows.value.find((r) => Number(r.id) === data.id)
    if (!row) return

    const beforeName = row.name
    const beforeAttr = (row as any).attribute as RowAttribute | undefined
    const beforeDescription = beforeAttr?.description || ''
    const beforeLabels = JSON.stringify(beforeAttr?.labels || [])
    const beforeSummaryColor = beforeAttr?.summaryColor || ''

    const newAttr: RowAttribute = {
      ...((row as any).attribute || {}),
      description: data.description || undefined,
      labels: data.labels && data.labels.length > 0 ? data.labels : undefined,
      summaryColor: data.summaryColor || undefined,
    }

    await upsertGanttRow({
      id: data.id,
      name: data.name,
      order: getRowOrder(row),
      projectId: projectId.value,
      visible: row.visible || true,
      attribute: newAttr,
      tasks: [],
    })

    if (
      beforeName !== data.name ||
      beforeDescription !== (data.description || '') ||
      beforeLabels !== JSON.stringify(data.labels || []) ||
      beforeSummaryColor !== (data.summaryColor || '')
    ) {
      pushAction({
        description: '行編集',
        undo: async () => {
          await upsertGanttRow({
            id: data.id,
            name: beforeName,
            order: getRowOrder(row),
            projectId: projectId.value,
            visible: row.visible || true,
            attribute: {
              ...((row as any).attribute || {}),
              description: beforeDescription || undefined,
              labels: beforeAttr?.labels && beforeAttr.labels.length > 0 ? beforeAttr.labels : undefined,
              summaryColor: beforeSummaryColor || undefined,
            },
            tasks: [],
          })
          await loadData(projectId.value, { silent: true })
        },
        redo: async () => {
          await upsertGanttRow({
            id: data.id,
            name: data.name,
            order: getRowOrder(row),
            projectId: projectId.value,
            visible: row.visible || true,
            attribute: newAttr,
            tasks: [],
          })
          await loadData(projectId.value, { silent: true })
        },
      })
    }

    isRowEditDialogVisible.value = false
    await loadData(projectId.value, { silent: true })
    publishEditEvent('row_upsert', { targetName: data.name })
  }

  const handleRowHeaderDblClick = (e: any) => {
    if (isReadOnly.value) return
    if (editingRowId.value !== null) return // Already editing

    const detail = getDetail<moguchart.RowHeaderDblClickEventDetail>(e)
    const { row, target, event } = detail
    if (!row) return

    if (event.shiftKey) {
      if (gridEnabled.value && gridEditable.value) {
        const started = ganttChartRef.value?.startCellEdit?.(String(row.id), 'name')
        if (started) return
      }

      editingRowId.value = Number(row.id)
      editingRowName.value = row.name

      if (target) {
        const targetEl = target as HTMLElement
        const targetRect = targetEl.getBoundingClientRect()
        const contentEl =
          (detail as any).contentTarget ||
          targetEl.querySelector?.('.row-header-content') ||
          targetEl
        const contentRect = (contentEl as HTMLElement).getBoundingClientRect()

        // 行名コンテンツ（インデント後）の領域にテキストボックスを上寄せで配置
        const left = contentRect.left
        const width = Math.max(targetRect.right - left - 4, 100)
        const top = targetRect.top + 2
        const inputHeight = Math.min(barHeight.value, 30)

        // Use fixed positioning relative to the viewport
        editingInputStyle.value = {
          top: `${top}px`,
          left: `${left}px`,
          width: `${width}px`,
          height: `${inputHeight}px`,
        }

        // Focus the input next tick
        setTimeout(() => {
          const input = document.getElementById('row-edit-input')
          if (input) (input as HTMLInputElement).focus()
        }, 0)
      }
    } else {
      const r = rows.value.find((r) => Number(r.id) === Number(row.id))
      if (!r) return
      const attribute = (r as any).attribute as RowAttribute | undefined

      editingRowData.value = {
        id: Number(row.id),
        name: r.name,
        description: attribute?.description || '',
        labels: attribute?.labels ? attribute.labels.map((l) => ({ ...l })) : [],
        summaryColor: attribute?.summaryColor || '',
      }
      isRowEditDialogVisible.value = true
    }
  }

  const handleRowNameUpdate = async (e?: KeyboardEvent) => {
    if (e?.isComposing) return

    if (editingRowId.value !== null && editingRowName.value.trim() !== '') {
      await updateRowName(editingRowId.value, editingRowName.value)
    }
    editingRowId.value = null
  }

  const cancelRowNameUpdate = (e?: KeyboardEvent) => {
    if (e?.isComposing) return
    editingRowId.value = null
  }

  // --- コンテキストメニュー関連 ---
  const contextMenu = ref({
    visible: false,
    x: 0,
    y: 0,
    rowId: null as number | null,
    isHidden: false,
    isParent: false,
    collapsed: false,
  })

  // --- タスクコンテキストメニュー関連 ---
  const taskContextMenu = ref({
    visible: false,
    x: 0,
    y: 0,
    taskId: null as string | null,
  })

  const handleTaskContextMenu = (e: any) => {
    ganttChartRef.value?.hideTooltip?.()
    const detail = getDetail<moguchart.TaskContextMenuEventDetail>(e)
    const { task, event } = detail
    event.preventDefault()

    const taskId = String(task.id)

    // サマリータスクの場合は親行のコンテキストメニューを開く
    if (task.type === 'summary' || isSummaryTaskId(taskId)) {
      if (isReadOnly.value) return
      const rowId = Number(taskId.replace('-summary', ''))
      const row = rows.value.find((r) => Number(r.id) === rowId)
      if (row) {
        contextMenu.value = {
          visible: true,
          x: event.clientX,
          y: event.clientY,
          rowId,
          isHidden: row.visible === false,
          isParent: true,
          collapsed: row.collapsed ?? false,
        }
      }
      return
    }

    // 担当者判定
    const row = rows.value.find((r) => r.tasks.some((t) => t.id === taskId))
    const targetTask = row?.tasks.find((t) => t.id === taskId)
    const attr = (targetTask as any)?.attribute as TaskAttribute | undefined
    const userId = userStore.currentUser?.id
    const userEmail = userStore.currentUser?.email
    const assignees = attr?.assignees || []
    const isAssignee = (!!userId && assignees.includes(userId)) || (!!userEmail && assignees.includes(userEmail))

    const isMilestone = moguchart.isMilestoneTask(targetTask as any) || attr?.type === 'milestone'

    // 閲覧権限モードの場合、自分が担当者 かつ プロジェクトで進捗管理が有効（かつマイルストーンでない）場合のみコンテキストメニューを開く
    if (
      isReadOnly.value &&
      (isMilestone || !isAssignee || currentProject.value?.attribute?.enableProgress === false)
    ) {
      return
    }

    taskContextMenu.value = {
      visible: true,
      x: event.clientX,
      y: event.clientY,
      taskId,
    }
  }

  /** コンテキストメニュー対象のタスクが編集可能（進捗率のみ含む）かどうか */
  const isTaskContextMenuEditable = computed(() => {
    if (!isReadOnly.value) return true
    const menuTaskId = taskContextMenu.value.taskId
    if (!menuTaskId) return false
    const row = rows.value.find((r) => r.tasks.some((t) => t.id === menuTaskId))
    const targetTask = row?.tasks.find((t) => t.id === menuTaskId)
    const attr = (targetTask as any)?.attribute as TaskAttribute | undefined
    const isMilestone = moguchart.isMilestoneTask(targetTask as any) || attr?.type === 'milestone'
    if (isMilestone) return false
    const userId = userStore.currentUser?.id
    const userEmail = userStore.currentUser?.email
    const assignees = attr?.assignees || []
    const isAssignee = (!!userId && assignees.includes(userId)) || (!!userEmail && assignees.includes(userEmail))
    return isAssignee && currentProject.value?.attribute?.enableProgress !== false
  })

  /** コンテキストメニュー対象のタスク群にロック済みのものが含まれているか */
  const hasLockedTaskInContextMenu = computed(() => {
    const menuTaskId = taskContextMenu.value.taskId
    if (!menuTaskId) return false

    // 複数選択中の場合は選択中のタスクをすべてチェック
    const targetIds =
      selectedTaskIds.value.includes(menuTaskId) && selectedTaskIds.value.length > 1
        ? selectedTaskIds.value
        : [menuTaskId]

    return targetIds.some((taskId) => {
      const row = rows.value.find((r) => r.tasks.some((t) => t.id === taskId))
      const task = row?.tasks.find((t) => t.id === taskId)
      const attr = (task as any)?.attribute as TaskAttribute | undefined
      return attr?.lock === true
    })
  })

  /** コンテキストメニュー対象のタスク群に後続タスク（依存元として参照しているタスク）が存在するか */
  const hasSuccessorsInContextMenu = computed(() => {
    const menuTaskId = taskContextMenu.value.taskId
    if (!menuTaskId) return false

    const targetIds =
      selectedTaskIds.value.includes(menuTaskId) && selectedTaskIds.value.length > 1
        ? selectedTaskIds.value
        : [menuTaskId]
    const targetSet = new Set(targetIds.map(String))

    return rows.value.some((r) =>
      r.tasks.some((t) => {
        if (t.type === 'summary' || isSummaryTaskId(t.id)) return false
        const rawDeps = t.dependencies ?? ((t as any).attribute as TaskAttribute | undefined)?.dependencies ?? []
        return rawDeps.some((dep) => {
          const predId = String(moguchart.getDependencyTaskId(dep as moguchart.GanttDependency))
          return predId !== String(t.id) && targetSet.has(predId)
        })
      }),
    )
  })

  /** コンテキストメニューから指定タスク（または選択中の複数タスク）を起点に後続タスクをスケジューリング */
  const handleAutoScheduleFromContextMenu = async () => {
    const taskId = taskContextMenu.value.taskId
    if (!taskId || isReadOnly.value) return

    taskContextMenu.value.visible = false

    const isMultiSelect = selectedTaskIds.value.includes(taskId) && selectedTaskIds.value.length > 1
    const targetTaskIds = (isMultiSelect ? selectedTaskIds.value : [taskId]).map(String)

    const scheduleResult = moguchart.propagateAutoSchedule(
      rows.value as any,
      targetTaskIds,
      getAutoScheduleOptions(),
    )

    if (!scheduleResult.hasChanges) {
      snackbar({ message: '日程の調整が必要な後続タスクはありませんでした。', color: 'info' })
      return
    }

    const { beforeTasks, afterTasks, affectedRowIds } = extractTaskChanges(
      rows.value as any,
      scheduleResult.rows as any,
    )
    if (afterTasks.length === 0) {
      snackbar({ message: '日程の調整が必要な後続タスクはありませんでした。', color: 'info' })
      return
    }

    // UIとスナックバーを即時反映し、バックエンド同期を非同期で実行
    rows.value = scheduleResult.rows as any
    snackbar({
      message: `後続タスク（${afterTasks.length}件）をスケジューリングしました。`,
      color: 'success',
    })

    await maybeAutoSnapshot()
    await syncTasksWithUndo('後続タスクの自動スケジューリング', beforeTasks, afterTasks, affectedRowIds)
  }

  const handleEditTaskFromContextMenu = async () => {
    const taskId = taskContextMenu.value.taskId
    if (!taskId) return

    taskContextMenu.value.visible = false
    await new Promise((resolve) => setTimeout(resolve, 200))

    if (isReadOnly.value) {
      openProgressDialog(taskId)
      return
    }

    startEditingTask(taskId)
  }

  // --- 画像ダイアログ関連 ---
  const isImageDialogVisible = ref(false)
  const imageDialogTaskId = ref<string | null>(null)
  const imageDialogTargetType = ref<'task' | 'row'>('task')
  const imageDialogImageUrls = ref<string[]>([])

  const handleImageFromContextMenu = async () => {
    const taskId = taskContextMenu.value.taskId
    if (!taskId) return

    const row = rows.value.find((r) => r.tasks.some((t) => t.id === taskId))
    const task = row?.tasks.find((t) => t.id === taskId)
    const taskAttr = (task as any)?.attribute as TaskAttribute | undefined

    taskContextMenu.value.visible = false
    await new Promise((resolve) => setTimeout(resolve, 200))

    imageDialogTaskId.value = taskId
    imageDialogTargetType.value = 'task'
    imageDialogImageUrls.value = taskAttr?.imageUrls ? [...taskAttr.imageUrls] : []
    isImageDialogVisible.value = true
  }

  const handleImageFromRowContextMenu = async () => {
    const rowId = contextMenu.value.rowId
    if (rowId === null) return

    const row = rows.value.find((r) => Number(r.id) === rowId)
    if (!row) return

    const rowAttr = (row as any).attribute as RowAttribute | undefined

    contextMenu.value.visible = false
    await new Promise((resolve) => setTimeout(resolve, 200))

    imageDialogTaskId.value = String(rowId)
    imageDialogTargetType.value = 'row'
    imageDialogImageUrls.value = rowAttr?.imageUrls ? [...rowAttr.imageUrls] : []
    isImageDialogVisible.value = true
  }

  const handleSaveTaskImages = async (imageUrls: string[], removedImageUrls: string[] = []) => {
    const taskId = imageDialogTaskId.value
    if (!taskId) return

    const row = rows.value.find((r) => r.tasks.some((t) => t.id === taskId))
    const task = row?.tasks.find((t) => t.id === taskId)
    if (!row || !task) return

    const taskWithAttr = task as unknown as { attribute?: TaskAttribute }
    const existingAttr = taskWithAttr.attribute || ({} as TaskAttribute)

    const data = {
      id: Number(taskId),
      rowId: Number(row.id),
      name: task.name || '',
      start: toDateTimeString(task.start),
      end: toDateTimeString(task.end),
      attribute: {
        ...existingAttr,
        imageUrls: imageUrls.length > 0 ? imageUrls : undefined,
      },
    }

    await upsertGanttTasks([data])
    if (removedImageUrls.length > 0) {
      deleteImagesFromStorage(removedImageUrls) // DB更新後に参照チェック付きで非同期削除
    }
    await loadData(projectId.value, { silent: true })
  }

  const handleSaveRowImages = async (imageUrls: string[], removedImageUrls: string[] = []) => {
    const rowId = imageDialogTaskId.value
    if (!rowId) return

    const row = rows.value.find((r) => String(r.id) === rowId)
    if (!row) return

    await upsertGanttRow({
      id: Number(rowId),
      name: row.name,
      order: getRowOrder(row),
      projectId: projectId.value,
      visible: row.visible || true,
      attribute: {
        ...((row as any).attribute || {}),
        imageUrls: imageUrls.length > 0 ? imageUrls : undefined,
      },
      tasks: [],
    })

    if (removedImageUrls.length > 0) {
      deleteImagesFromStorage(removedImageUrls) // DB更新後に参照チェック付きで非同期削除
    }
    await loadData(projectId.value, { silent: true })
    publishEditEvent('row_upsert', { targetName: row.name })
  }

  const handleSaveImages = async (imageUrls: string[], removedImageUrls: string[] = []) => {
    if (imageDialogTargetType.value === 'row') {
      await handleSaveRowImages(imageUrls, removedImageUrls)
    } else {
      await handleSaveTaskImages(imageUrls, removedImageUrls)
    }
  }

  const confirmAndDeleteTasks = async (taskIds: string[]) => {
    if (taskIds.length === 0) return

    if (taskIds.length > 1) {
      const result = await confirm({
        title: 'タスク削除の確認',
        message: `選択された<b>${taskIds.length}件</b>のタスクを削除してもよろしいですか？`,
        confirmText: '削除',
        confirmColor: 'error',
      })

      if (result) {
        setIsLoading(true)
        try {
          await execDeleteTasksWithAnimation(taskIds)
        } catch (err) {
          console.error('Failed to delete tasks:', err)
          alert({
            title: 'エラー',
            message: 'タスクの削除に失敗しました。',
          })
        } finally {
          setIsLoading(false)
        }
      }
    } else {
      const taskId = taskIds[0]
      if (!taskId) return
      const row = rows.value.find((r) => r.tasks.some((t) => t.id === taskId))
      const task = row?.tasks.find((t) => t.id === taskId)
      const taskName = task?.name || '選択したタスク'

      const result = await confirm({
        title: 'タスク削除の確認',
        message: `「<b>${escapeHtml(taskName)}</b>」を削除してもよろしいですか？`,
        confirmText: '削除',
        confirmColor: 'error',
      })

      if (result) {
        await deleteTask(taskId)
      }
    }
  }

  const handleDeleteTaskFromContextMenu = async () => {
    const taskId = taskContextMenu.value.taskId
    if (!taskId) return

    taskContextMenu.value.visible = false

    const isMultiSelect = selectedTaskIds.value.includes(taskId) && selectedTaskIds.value.length > 1
    const taskIdsToDelete = isMultiSelect ? selectedTaskIds.value : [taskId]

    await confirmAndDeleteTasks(taskIdsToDelete)
  }

  /**
   * moguchart-core の task-delete イベントハンドラー。
   * Delete / Backspace キー押下時に発火される。
   */
  const handleTaskDelete = async (e: any) => {
    if (isReadOnly.value) return
    const detail = getDetail<moguchart.TaskDeleteEventDetail>(e)
    // サマリータスク（仮想タスク）は削除対象から除外
    const validIds = detail.taskIds.filter((id) => !isSummaryTaskId(id))
    if (validIds.length === 0) return
    await confirmAndDeleteTasks(validIds)
  }

  // --- コメントダイアログ関連 ---
  const isCommentDialogVisible = ref(false)
  const commentDialogTaskId = ref<number | null>(null)
  const commentDialogRowId = ref<number | null>(null)
  const commentDialogProjectId = ref<string | null>(null)
  const commentDialogTargetName = ref('')

  const handleAddCommentFromContextMenu = async () => {
    const taskId = taskContextMenu.value.taskId
    if (!taskId) return

    const row = rows.value.find((r) => r.tasks.some((t) => t.id === taskId))
    const task = row?.tasks.find((t) => t.id === taskId)

    taskContextMenu.value.visible = false
    await new Promise((resolve) => setTimeout(resolve, 200))

    commentDialogTaskId.value = Number(taskId)
    commentDialogRowId.value = null
    commentDialogProjectId.value = null
    commentDialogTargetName.value = task?.name || ''
    isCommentDialogVisible.value = true
  }

  const handleAddCommentToRow = async () => {
    const rowId = contextMenu.value.rowId
    if (rowId === null) return

    const row = rows.value.find((r) => Number(r.id) === rowId)

    contextMenu.value.visible = false
    await new Promise((resolve) => setTimeout(resolve, 200))

    commentDialogTaskId.value = null
    commentDialogRowId.value = rowId
    commentDialogProjectId.value = null
    commentDialogTargetName.value = row?.name || `行 #${rowId}`
    isCommentDialogVisible.value = true
  }

  const handleAddCommentToProject = () => {
    if (!projectId.value || !currentProject.value) return

    commentDialogTaskId.value = null
    commentDialogRowId.value = null
    commentDialogProjectId.value = projectId.value
    commentDialogTargetName.value = currentProject.value.name
    isCommentDialogVisible.value = true
  }

  // プロジェクトコメントツールチップ用
  const projectComments = ref<Comment[]>([])
  const isProjectCommentsLoading = ref(false)
  let projectCommentsFetchedAt = 0

  const fetchProjectComments = async () => {
    if (!projectId.value) return
    // 1分以内の再取得を防止
    if (Date.now() - projectCommentsFetchedAt < 60000 && projectComments.value.length > 0) return
    isProjectCommentsLoading.value = true
    try {
      const comments = await selectComments({ projectId: projectId.value })
      projectComments.value = comments
      projectCommentsFetchedAt = Date.now()
    } catch (e) {
      console.error('Failed to load project comments', e)
    } finally {
      isProjectCommentsLoading.value = false
    }
  }

  const invalidateProjectCommentsCache = () => {
    projectCommentsFetchedAt = 0
    projectComments.value = []
  }

  const handleCommentUpdated = async () => {
    // コメント件数を反映するためにデータをリロード
    invalidateProjectCommentsCache()
    if (projectId.value) {
      const rowIds: number[] = []
      if (commentDialogTaskId.value) {
        const row = rows.value.find((r) => r.tasks.some((t) => Number(t.id) === commentDialogTaskId.value))
        if (row) rowIds.push(Number(row.id))
      } else if (commentDialogRowId.value) {
        rowIds.push(commentDialogRowId.value)
      }
      await loadData(projectId.value, { silent: true })

      // プロジェクトのcommentCountを最新に更新
      if (commentDialogProjectId.value) {
        try {
          const comments = await selectComments({ projectId: projectId.value })
          const project = projects.value.find((p) => p.id === projectId.value)
          if (project) {
            project.commentCount = comments.length
          }
          projectComments.value = comments
          projectCommentsFetchedAt = Date.now()
        } catch (e) {
          console.error('Failed to update project comment count', e)
        }
      }

      // Firestoreはundefined値を受け付けないため、値がある場合のみpayloadに含める
      const payload: Record<string, any> = {
        targetName: commentDialogTargetName.value,
        commentTarget: commentDialogTaskId.value ? 'task' : commentDialogRowId.value ? 'row' : 'project',
      }
      if (rowIds.length > 0) payload.rowIds = rowIds
      if (commentDialogTaskId.value) payload.taskId = String(commentDialogTaskId.value)
      if (commentDialogRowId.value) payload.rowId = String(commentDialogRowId.value)

      publishEditEvent('comment_update', payload)
    }
  }

  /** プロジェクトコメントサイドバーからの更新ハンドラ（ダイアログ状態に依存しない） */
  const handleProjectCommentPanelUpdated = async () => {
    invalidateProjectCommentsCache()
    if (!projectId.value) return

    try {
      const comments = await selectComments({ projectId: projectId.value })
      const project = projects.value.find((p) => p.id === projectId.value)
      if (project) {
        project.commentCount = comments.length
      }
      projectComments.value = comments
      projectCommentsFetchedAt = Date.now()
    } catch (e) {
      console.error('Failed to update project comment count', e)
    }

    publishEditEvent('comment_update', {
      targetName: currentProject.value?.name || '',
      commentTarget: 'project',
    })
  }

  const handleRowHeaderContextMenu = (e: any) => {
    ganttChartRef.value?.hideTooltip?.()
    if (typeof e?.preventDefault === 'function') {
      e.preventDefault()
    }
    if (isReadOnly.value) return
    const detail = getDetail<moguchart.RowHeaderContextMenuEventDetail>(e)
    const { row, event } = detail
    if (event && typeof event.preventDefault === 'function') {
      event.preventDefault()
    }
    if (!row) return

    const rowIdNum = Number(row.id)
    const isParent = isParentRow(rowIdNum)
    const targetRow = rows.value.find((r) => Number(r.id) === rowIdNum)

    contextMenu.value = {
      visible: true,
      x: event.clientX,
      y: event.clientY,
      rowId: rowIdNum,
      isHidden: !(row.visible ?? true),
      isParent,
      collapsed: targetRow?.collapsed ?? false,
    }
  }

  const closeContextMenu = () => {
    contextMenu.value.visible = false
    contextMenu.value.rowId = null
  }

  const getSelectedRowCount = (): number => {
    if (contextMenu.value.rowId === null) return 1
    const targetRowIdStr = String(contextMenu.value.rowId)
    if (selectedRowIds.value.includes(targetRowIdStr) && selectedRowIds.value.length > 1) {
      // 選択行が連続しているかチェック
      const selectedIndices = selectedRowIds.value
        .map((id) => rows.value.findIndex((r) => r.id === id))
        .filter((i) => i !== -1)
        .sort((a, b) => a - b)

      const isContiguous = selectedIndices.every((val, i) => i === 0 || val === selectedIndices[i - 1]! + 1)
      if (isContiguous) {
        return selectedRowIds.value.length
      }
    }
    return 1
  }

  const addRowCount = computed(() => {
    if (contextMenu.value.rowId === null) return 1
    const targetRowIdStr = String(contextMenu.value.rowId)
    if (selectedRowIds.value.includes(targetRowIdStr) && selectedRowIds.value.length > 1) {
      const selectedIndices = selectedRowIds.value
        .map((id) => rows.value.findIndex((r) => r.id === id))
        .filter((i) => i !== -1)
        .sort((a, b) => a - b)

      const isContiguous = selectedIndices.every((val, i) => i === 0 || val === selectedIndices[i - 1]! + 1)
      if (isContiguous) {
        return selectedRowIds.value.length
      }
    }
    return 1
  })

  const handleAddRowAbove = async () => {
    if (contextMenu.value.rowId === null) return
    const count = getSelectedRowCount()

    let refIndex = -1
    if (count > 1) {
      // 複数選択時は選択行ブロックの最上部に挿入
      const selectedIndices = selectedRowIds.value
        .map((id) => rows.value.findIndex((r) => r.id === id))
        .filter((i) => i !== -1)
      if (selectedIndices.length > 0) {
        refIndex = Math.min(...selectedIndices)
      }
    } else {
      refIndex = rows.value.findIndex((r) => Number(r.id) === contextMenu.value.rowId)
    }

    if (refIndex === -1) return
    const refRow = rows.value[refIndex]
    // 基準行（先頭行）と同じ親（同じインデント階層）を設定する
    const parentId = resolveValidParentId(getRowParentId(refRow))
    await handleAddRow(refIndex, count, parentId)
  }

  const handleAddRowBelow = async () => {
    if (contextMenu.value.rowId === null) return
    const count = getSelectedRowCount()

    let refIndex = -1
    if (count > 1) {
      // 複数選択時は選択行ブロックの最下部の下に挿入
      const selectedIndices = selectedRowIds.value
        .map((id) => rows.value.findIndex((r) => r.id === id))
        .filter((i) => i !== -1)
      if (selectedIndices.length > 0) {
        refIndex = Math.max(...selectedIndices)
      }
    } else {
      refIndex = rows.value.findIndex((r) => Number(r.id) === contextMenu.value.rowId)
    }

    if (refIndex === -1) return
    const refRow = rows.value[refIndex]
    if (!refRow) return

    const hasChildren = isParentRow(refRow.id)
    const isCollapsed = Boolean(
      refRow.collapsed ?? ((refRow as any).attribute as RowAttribute | undefined)?.collapsed,
    )

    if (hasChildren && !isCollapsed) {
      // 展開中の親行の下に追加する場合：親行の直下（先頭の子行の上）に、その親行の子行（1段深いインデント）として追加
      await handleAddRow(refIndex + 1, count, Number(refRow.id))
    } else if (hasChildren && isCollapsed) {
      // 折りたたみ中の親行の下に追加する場合：非表示の子孫行ブロックの末尾の後ろに、親行と同じインデントで追加
      const descendantIds = new Set(moguchart.computeChildRowIds(rows.value as any, String(refRow.id), true))
      let lastBlockIndex = refIndex
      if (descendantIds.size > 0) {
        for (let i = refIndex + 1; i < rows.value.length; i++) {
          if (descendantIds.has(String(rows.value[i]!.id))) {
            lastBlockIndex = i
          }
        }
      }
      const parentId = resolveValidParentId(getRowParentId(refRow))
      await handleAddRow(lastBlockIndex + 1, count, parentId)
    } else {
      // 子を持たない行の下に追加する場合：直下に同じインデントで追加
      const parentId = resolveValidParentId(getRowParentId(refRow))
      await handleAddRow(refIndex + 1, count, parentId)
    }
  }

  const toggleRowVisibility = async () => {
    const rowId = contextMenu.value.rowId
    if (rowId === null) return

    const targetRowIdStr = String(rowId)
    const isMultiSelect = selectedRowIds.value.includes(targetRowIdStr) && selectedRowIds.value.length > 1

    const targetRows = isMultiSelect
      ? rows.value.filter((r) => selectedRowIds.value.includes(String(r.id)))
      : rows.value.filter((r) => Number(r.id) === rowId)

    if (targetRows.length === 0) return

    // 右クリックされた行の状態を基準にする（反転させる）
    const baseRow = rows.value.find((r) => Number(r.id) === rowId) ?? targetRows[0]

    if (!baseRow) return
    const newVisible = !(baseRow.visible ?? true)
    const oldVisible = baseRow.visible ?? true

    try {
      const rowUpdateData = targetRows.map((row) => ({
        id: Number(row.id),
        name: row.name,
        order: getRowOrder(row),
        projectId: projectId.value,
        visible: newVisible,
        attribute: (row as any).attribute || {},
        tasks: [],
      }))

      // 一括更新
      await upsertGanttRow(rowUpdateData)

      pushAction({
        description: '行表示切り替え',
        undo: async () => {
          await upsertGanttRow(
            targetRows.map((row) => ({
              id: Number(row.id),
              name: row.name,
              order: getRowOrder(row),
              projectId: projectId.value,
              visible: oldVisible,
              attribute: (row as any).attribute || {},
              tasks: [],
            })),
          )
          await loadData(projectId.value, { silent: true })
        },
        redo: async () => {
          await upsertGanttRow(rowUpdateData)
          await loadData(projectId.value, { silent: true })
        },
      })

      await loadData(projectId.value, { silent: true })
      closeContextMenu()
      publishEditEvent('row_upsert', { targetName: baseRow.name })
    } catch (err) {
      console.error('Failed to toggle row visibility:', err)
      alert({
        title: 'エラー',
        message: '行の表示切り替えに失敗しました。',
      })
    }
  }

  // --- WBS / 階層ツリー関連 ---

  /** 操作対象の行IDリストを取得する（コンテキストメニュー表示中はその対象行、それ以外は選択行） */
  const getWbsTargetRowIds = (): string[] => {
    // コンテキストメニューが表示中の場合のみ、コンテキストメニューの対象行を優先
    if (contextMenu.value.visible && contextMenu.value.rowId !== null) {
      const targetRowIdStr = String(contextMenu.value.rowId)
      if (selectedRowIds.value.includes(targetRowIdStr) && selectedRowIds.value.length > 1) {
        // 連続しているかチェック
        const selectedIndices = selectedRowIds.value
          .map((id) => rows.value.findIndex((r) => String(r.id) === String(id)))
          .filter((i) => i !== -1)
          .sort((a, b) => a - b)
        const isContiguous = selectedIndices.every((val, i) => i === 0 || val === selectedIndices[i - 1]! + 1)
        if (isContiguous) {
          return selectedIndices.map((i) => String(rows.value[i]!.id))
        }
      }
      return [targetRowIdStr]
    }

    // コンテキストメニューが開いていない場合（ツールバーやショートカットから）
    if (selectedRowIds.value.length > 0) {
      const selectedIndices = selectedRowIds.value
        .map((id) => rows.value.findIndex((r) => String(r.id) === String(id)))
        .filter((i) => i !== -1)
        .sort((a, b) => a - b)
      const isContiguous = selectedIndices.every((val, i) => i === 0 || val === selectedIndices[i - 1]! + 1)
      if (isContiguous) {
        return selectedIndices.map((i) => String(rows.value[i]!.id))
      }
    }
    return []
  }

  /** インデント可能かどうか */
  const canIndent = computed<boolean>(() => {
    if (isReadOnly.value) return false
    const targetIds = getWbsTargetRowIds()
    if (targetIds.length === 0) return false

    const firstIndex = rows.value.findIndex((r) => String(r.id) === targetIds[0])
    // 最上部の行（インデックス0）は親にできる行がないためインデント不可
    if (firstIndex <= 0) return false

    const prevRow = rows.value[firstIndex - 1]
    if (!prevRow) return false

    return true
  })

  /** インデント解除（アウトデント）可能かどうか */
  const canOutdent = computed<boolean>(() => {
    if (isReadOnly.value) return false
    const targetIds = getWbsTargetRowIds()
    if (targetIds.length === 0) return false

    // 選択された行のいずれかが親を持っている（parentId != null）なら解除可能
    return targetIds.some((id) => {
      const row = rows.value.find((r) => String(r.id) === id)
      const parentId =
        ((row as any)?.attribute as RowAttribute | undefined)?.parentId ??
        ((row as any)?.parentId ? Number((row as any).parentId) : null)
      return parentId != null
    })
  })

  /** 選択行をインデントする（直前の行の子にする） */
  const handleIndentRows = async () => {
    if (!canIndent.value || isReadOnly.value) return
    const targetIds = getWbsTargetRowIds()
    if (targetIds.length === 0) return

    const firstIndex = rows.value.findIndex((r) => String(r.id) === targetIds[0])
    if (firstIndex <= 0) return
    const prevRow = rows.value[firstIndex - 1]
    if (!prevRow) return
    const newParentId = Number(prevRow.id)

    await maybeAutoSnapshot()
    setIsLoading(true)

    let isSuccess = false
    try {
      const beforeState = rows.value.map((r) => ({
        id: Number(r.id),
        parentId:
          ((r as any).attribute as RowAttribute | undefined)?.parentId ??
          ((r as any).parentId ? Number((r as any).parentId) : null),
      }))

      const rowsToUpdate: GanttRow[] = []
      rows.value = rows.value.map((row) => {
        if (targetIds.includes(String(row.id))) {
          const currentAttr = ((row as any).attribute as RowAttribute | undefined) || {}
          const newAttr: RowAttribute = { ...currentAttr, parentId: newParentId }
          rowsToUpdate.push({
            id: Number(row.id),
            name: row.name,
            order: getRowOrder(row),
            projectId: projectId.value,
            visible: row.visible ?? true,
            attribute: newAttr,
            tasks: [],
          })
          return {
            ...row,
            parentId: String(newParentId),
            attribute: newAttr,
          }
        }
        return row
      })

      await upsertGanttRow(rowsToUpdate)
      closeContextMenu()
      publishEditEvent('row_upsert', { targetName: prevRow.name })

      pushAction({
        description: '行のインデント',
        undo: async () => {
          const undoUpdates: GanttRow[] = []
          for (const b of beforeState) {
            if (targetIds.includes(String(b.id))) {
              const r = rows.value.find((row) => Number(row.id) === b.id)
              if (r) {
                const currentAttr = ((r as any).attribute as RowAttribute | undefined) || {}
                const restoredAttr: RowAttribute = { ...currentAttr, parentId: b.parentId }
                undoUpdates.push({
                  id: b.id,
                  name: r.name,
                  order: getRowOrder(r),
                  projectId: projectId.value,
                  visible: r.visible ?? true,
                  attribute: restoredAttr,
                  tasks: [],
                })
              }
            }
          }
          await upsertGanttRow(undoUpdates)
          await loadData(projectId.value, { silent: true })
        },
        redo: async () => {
          await upsertGanttRow(rowsToUpdate)
          await loadData(projectId.value, { silent: true })
        },
      })
      isSuccess = true
    } catch (err) {
      console.error('Failed to indent rows:', err)
      alert({
        title: 'エラー',
        message: '行のインデントに失敗しました。',
      })
      await loadData(projectId.value, { silent: true })
    } finally {
      setIsLoading(false)
    }
  }

  /** 選択行のインデントを解除する（レベルを1段上げる） */
  const handleOutdentRows = async () => {
    if (!canOutdent.value || isReadOnly.value) return
    const targetIds = getWbsTargetRowIds()
    if (targetIds.length === 0) return

    await maybeAutoSnapshot()
    setIsLoading(true)

    try {
      const beforeState = rows.value.map((r) => ({
        id: Number(r.id),
        parentId:
          ((r as any).attribute as RowAttribute | undefined)?.parentId ??
          ((r as any).parentId ? Number((r as any).parentId) : null),
      }))

      const rowsToUpdate: GanttRow[] = []
      rows.value = rows.value.map((row) => {
        if (targetIds.includes(String(row.id))) {
          const currentParentId =
            ((row as any).attribute as RowAttribute | undefined)?.parentId ??
            ((row as any).parentId ? Number((row as any).parentId) : null)

          if (currentParentId != null) {
            // 親行を探す
            const parentRow = rows.value.find((r) => Number(r.id) === currentParentId)
            // 親の親IDを新しい親にする（親がルートなら null）
            const newParentId = parentRow
              ? (((parentRow as any).attribute as RowAttribute | undefined)?.parentId ??
                 ((parentRow as any).parentId ? Number((parentRow as any).parentId) : null))
              : null

            const currentAttr = ((row as any).attribute as RowAttribute | undefined) || {}
            const newAttr: RowAttribute = { ...currentAttr, parentId: newParentId }
            rowsToUpdate.push({
              id: Number(row.id),
              name: row.name,
              order: getRowOrder(row),
              projectId: projectId.value,
              visible: row.visible ?? true,
              attribute: newAttr,
              tasks: [],
            })
            return {
              ...row,
              parentId: newParentId != null ? String(newParentId) : null,
              attribute: newAttr,
            }
          }
        }
        return row
      })

      if (rowsToUpdate.length > 0) {
        await upsertGanttRow(rowsToUpdate)
        closeContextMenu()
        publishEditEvent('row_upsert')

        pushAction({
          description: '行のインデント解除',
          undo: async () => {
            const undoUpdates: GanttRow[] = []
            for (const b of beforeState) {
              if (targetIds.includes(String(b.id))) {
                const r = rows.value.find((row) => Number(row.id) === b.id)
                if (r) {
                  const currentAttr = ((r as any).attribute as RowAttribute | undefined) || {}
                  const restoredAttr: RowAttribute = { ...currentAttr, parentId: b.parentId }
                  undoUpdates.push({
                    id: b.id,
                    name: r.name,
                    order: getRowOrder(r),
                    projectId: projectId.value,
                    visible: r.visible ?? true,
                    attribute: restoredAttr,
                    tasks: [],
                  })
                }
              }
            }
            await upsertGanttRow(undoUpdates)
            await loadData(projectId.value, { silent: true })
          },
          redo: async () => {
            await upsertGanttRow(rowsToUpdate)
            await loadData(projectId.value, { silent: true })
          },
        })
      }
    } catch (err) {
      console.error('Failed to outdent rows:', err)
      alert({
        title: 'エラー',
        message: 'インデント解除に失敗しました。',
      })
      await loadData(projectId.value, { silent: true })
    } finally {
      setIsLoading(false)
    }
  }

  /** 行の折りたたみ/展開の切り替えハンドラ */
  const handleRowToggleCollapse = async (e: any) => {
    const detail = getDetail<moguchart.RowToggleCollapseEventDetail>(e)
    const { rowId, collapsed } = detail
    const targetRow = rows.value.find((r) => String(r.id) === String(rowId))
    if (!targetRow) return

    // ローカル状態を即座に更新
    const currentAttr = ((targetRow as any).attribute as RowAttribute | undefined) || {}
    const newAttr: RowAttribute = { ...currentAttr, collapsed }

    rows.value = rows.value.map((r) => {
      if (String(r.id) === String(rowId)) {
        return {
          ...r,
          collapsed,
          attribute: newAttr,
        }
      }
      return r
    })

    // 読み取り専用でなければ非同期でサーバーに保存
    if (!isReadOnly.value) {
      try {
        await upsertGanttRow({
          id: Number(targetRow.id),
          name: targetRow.name,
          order: getRowOrder(targetRow),
          projectId: projectId.value,
          visible: targetRow.visible ?? true,
          attribute: newAttr,
          tasks: [],
        })
      } catch (err) {
        console.error('Failed to save collapsed state:', err)
      }
    }
  }

  /** コンテキストメニューから配下行の折りたたみ/展開を切り替える */
  const handleToggleCollapseFromContextMenu = async () => {
    const rowId = contextMenu.value.rowId
    if (rowId === null) return
    const targetRow = rows.value.find((r) => Number(r.id) === rowId)
    if (!targetRow) return
    const newCollapsed = !(targetRow.collapsed ?? false)
    closeContextMenu()
    await handleRowToggleCollapse(
      new CustomEvent('row-toggle-collapse', {
        detail: { rowId: String(rowId), collapsed: newCollapsed, row: targetRow as any },
      }),
    )
  }

  /** 全親行を一括折りたたみ */
  const handleCollapseAll = async () => {
    const parentIds = new Set<string>()
    for (const r of rows.value) {
      const pid =
        ((r as any).attribute as RowAttribute | undefined)?.parentId ??
        ((r as any).parentId ? Number((r as any).parentId) : null)
      if (pid != null) {
        parentIds.add(String(pid))
      }
    }
    if (parentIds.size === 0) return

    rows.value = rows.value.map((r) => {
      if (parentIds.has(String(r.id))) {
        const currentAttr = ((r as any).attribute as RowAttribute | undefined) || {}
        return {
          ...r,
          collapsed: true,
          attribute: { ...currentAttr, collapsed: true },
        }
      }
      return r
    })
  }

  /** 全行を一括展開 */
  const handleExpandAll = async () => {
    rows.value = rows.value.map((r) => {
      if (r.collapsed) {
        const currentAttr = ((r as any).attribute as RowAttribute | undefined) || {}
        return {
          ...r,
          collapsed: false,
          attribute: { ...currentAttr, collapsed: false },
        }
      }
      return r
    })
  }

  // --- 行削除関連 ---

  const deleteRow = async (rowIds: string[]) => {
    await maybeAutoSnapshot()

    // Undo用に削除前の行データ（タスク含む）を保持
    const deletedRowsData = rowIds
      .map((rowId) => {
        const row = rows.value.find((r) => String(r.id) === rowId)
        if (!row) return null
        const attr = (row as any).attribute as RowAttribute | undefined
        return {
          id: Number(row.id),
          name: row.name,
          order: getRowOrder(row),
          projectId: projectId.value,
          visible: row.visible ?? true,
          attribute: attr ? { ...attr } : {},
          tasks: row.tasks.map((t) => {
            const tAttr = (t as any).attribute as TaskAttribute | undefined
            return {
              id: Number(t.id), // Undo時は元のIDで復元
              rowId: Number(row.id), // 復元後に設定
              name: t.name || '',
              start: toDateTimeString(t.start),
              end: toDateTimeString(t.end),
              attribute: tAttr ? { ...tAttr } : {},
            }
          }),
        }
      })
      .filter(Boolean) as any[]

    await deleteGanttRow(rowIds.map(Number))

    // 行に含まれるタスクの画像と行自体の画像を Storage から削除
    const imageUrlsToDelete = deletedRowsData
      .flatMap((rd: any) => [
        ...((rd.attribute?.imageUrls as string[] | undefined) ?? []),
        ...(rd.tasks as any[]).flatMap(
          (t: any) => (t.attribute?.imageUrls as string[] | undefined) ?? [],
        ),
      ])
      .filter(Boolean)
    if (imageUrlsToDelete.length > 0) {
      deleteImagesFromStorage(imageUrlsToDelete) // 非同期で実行
    }

    if (deletedRowsData.length > 0) {
      pushAction({
        description: `行削除 (${deletedRowsData.length}件)`,
        undo: async () => {
          // 行を再作成
          for (const rowData of deletedRowsData) {
            const tasks = rowData.tasks
            const newRowId = (await upsertGanttRow({
              id: rowData.id, // 元のIDで復元
              name: rowData.name,
              order: rowData.order,
              projectId: rowData.projectId,
              visible: rowData.visible,
              attribute: rowData.attribute,
              tasks: [],
            })) as number
            // タスクも復元
            if (tasks.length > 0) {
              await upsertGanttTasks(tasks.map((t: any) => ({ ...t, rowId: newRowId })))
            }
          }
          await loadData(projectId.value, { silent: true })
        },
        redo: async () => {
          // 再度削除（現在のrowsから該当する行を検索して削除）
          const currentRowIds: number[] = []
          for (const rd of deletedRowsData) {
            const match = rows.value.find((r) => r.name === rd.name && (r as any).order === rd.order)
            if (match) currentRowIds.push(Number(match.id))
          }
          if (currentRowIds.length > 0) {
            await deleteGanttRow(currentRowIds)
          }
          await loadData(projectId.value, { silent: true })
        },
      })
    }

    await loadData(projectId.value, { silent: true })
    const deletedRowNames = deletedRowsData.map((d: any) => d.name).filter(Boolean)
    publishEditEvent('row_delete', {
      targetName: deletedRowNames.length === 1 ? deletedRowNames[0] : `${deletedRowNames.length}件`,
    })
  }

  const handleDeleteRowFromContextMenu = async () => {
    const rowId = contextMenu.value.rowId
    if (rowId === null) return

    closeContextMenu()

    const targetRowIdStr = String(rowId)
    const isMultiSelect = selectedRowIds.value.includes(targetRowIdStr) && selectedRowIds.value.length > 1

    if (isMultiSelect) {
      const count = selectedRowIds.value.length
      const result = await confirm({
        title: '行削除の確認',
        message: `選択された<b>${count}件</b>の行を削除してもよろしいですか？<br>含まれるタスクもすべて削除されます。`,
        confirmText: '削除',
        confirmColor: 'error',
      })

      if (result) {
        setIsLoading(true)
        try {
          await deleteRow(selectedRowIds.value) // 一括削除
          selectedRowIds.value = [] // 選択解除
        } catch (err) {
          console.error('Failed to delete rows:', err)
          alert({
            title: 'エラー',
            message: '行の削除に失敗しました。',
          })
        } finally {
          setIsLoading(false)
        }
      }
    } else {
      const targetRow = rows.value.find((r) => Number(r.id) === rowId)
      const rowName = targetRow ? targetRow.name : '選択した行'

      const result = await confirm({
        title: '行削除の確認',
        message: `「<b>${escapeHtml(rowName)}</b>」を削除してもよろしいですか？<br>含まれるタスクもすべて削除されます。`,
        confirmText: '削除',
        confirmColor: 'error',
      })

      if (result) {
        await deleteRow([String(rowId)])
      }
    }
  }

  // --- プロジェクト追加/編集関連 ---
  const isProjectListDialogVisible = ref(false)

  const handleRowSelectionChange = (e: any) => {
    const detail = getDetail<moguchart.RowSelectionChangeEventDetail>(e)
    selectedRowIds.value = detail.selectedIds
  }

  const handleBarSelectionChange = (e: any) => {
    const detail = getDetail<moguchart.BarSelectionChangeEventDetail>(e)
    selectedTaskIds.value = detail.selectedIds
  }

  // --- Chart Context Menu ---
  const chartContextMenu = ref({
    visible: false,
    x: 0,
    y: 0,
    date: undefined as Date | undefined,
    rowId: undefined as string | undefined,
  })

  const handleChartContextMenu = (e: any) => {
    ganttChartRef.value?.hideTooltip?.()
    if (isReadOnly.value) return
    const detail = getDetail<moguchart.ChartContextMenuEventDetail>(e)
    const { event, date, rowId } = detail
    // event.preventDefault() は gantt-chart 側で行われている

    chartContextMenu.value = {
      visible: true,
      x: event.clientX,
      y: event.clientY,
      date,
      rowId,
    }
  }

  // --- コピー＆ペースト ---
  const CLIPBOARD_PREFIX = 'moguchart:tasks:'

  interface ClipboardTaskData {
    name: string
    durationDays: number
    type?: 'task' | 'milestone'
    description?: string
    colorPalette?: ColorPalette
    labels?: Label[]
  }

  const copySelectedTasks = async () => {
    const targetTaskIds =
      selectedTaskIds.value.length > 0
        ? selectedTaskIds.value
        : taskContextMenu.value.taskId
          ? [taskContextMenu.value.taskId]
          : []
    if (targetTaskIds.length === 0) return

    const clipboardData: ClipboardTaskData[] = []

    for (const taskId of targetTaskIds) {
      const row = rows.value.find((r) => r.tasks.some((t) => t.id === taskId))
      const task = row?.tasks.find((t) => t.id === taskId)
      if (task) {
        const startDate = task.start instanceof Date ? task.start : new Date(task.start)
        const endDate = task.end instanceof Date ? task.end : new Date(task.end)
        const attr = (task as any).attribute as TaskAttribute | undefined
        const isMilestone = moguchart.isMilestoneTask(task as any) || attr?.type === 'milestone'
        const durationDays = isMilestone
          ? 0
          : Math.round((endDate.getTime() - startDate.getTime()) / (24 * 60 * 60 * 1000))
        clipboardData.push({
          name: task.name || '',
          durationDays,
          type: isMilestone ? 'milestone' : undefined,
          description: attr?.description,
          colorPalette: attr?.colorPalette ? { ...attr.colorPalette } : undefined,
          labels: attr?.labels ? [...attr.labels] : undefined,
        })
      }
    }

    if (clipboardData.length === 0) return

    try {
      await navigator.clipboard.writeText(CLIPBOARD_PREFIX + JSON.stringify(clipboardData))
      hasClipboardData.value = true
    } catch (err) {
      console.error('Failed to copy to clipboard:', err)
    }
  }

  const pasteTasks = async (date: Date, rowId: string) => {
    if (isReadOnly.value) return

    let clipboardText: string
    try {
      clipboardText = await navigator.clipboard.readText()
    } catch (err) {
      console.error('Failed to read clipboard:', err)
      return
    }

    if (!clipboardText.startsWith(CLIPBOARD_PREFIX)) return

    let tasksData: ClipboardTaskData[]
    try {
      tasksData = JSON.parse(clipboardText.slice(CLIPBOARD_PREFIX.length))
    } catch {
      return
    }

    if (!Array.isArray(tasksData) || tasksData.length === 0) return

    await maybeAutoSnapshot()

    const upsertDataList = tasksData.map((t) => {
      const isMilestone = t.type === 'milestone'
      const startDate = new Date(date)
      const endDate = isMilestone
        ? new Date(startDate.getTime())
        : new Date(startDate.getTime() + t.durationDays * 24 * 60 * 60 * 1000)
      return {
        id: 0,
        rowId: Number(rowId),
        name: t.name,
        start: toDateTimeString(startDate),
        end: toDateTimeString(endDate),
        attribute: {
          type: isMilestone ? ('milestone' as const) : undefined,
          description: t.description,
          colorPalette: t.colorPalette,
          labels: t.labels,
        },
      }
    })

    const result = await upsertGanttTasks(upsertDataList)
    const newTaskIds = result as number[]

    pushAction({
      description: 'タスク貼り付け',
      undo: async () => {
        await deleteGanttTask(newTaskIds)
        await loadData(projectId.value, { silent: true })
      },
      redo: async () => {
        await upsertGanttTasks(upsertDataList.map((d) => ({ ...d, id: 0 })))
        await loadData(projectId.value, { silent: true })
      },
    })

    await loadData(projectId.value, { silent: true })
    publishEditEvent('task_upsert', {
      rowIds: [Number(rowId)],
      targetName: tasksData.length === 1 ? (tasksData[0]?.name ?? 'タスク') : `${tasksData.length}件のタスク`,
      isNew: true,
      taskId: String(newTaskIds?.[0] ?? ''),
    })
  }

  const handleCopyTasksFromContextMenu = async () => {
    await copySelectedTasks()
    taskContextMenu.value.visible = false
  }

  const handlePasteTasksFromContextMenu = async () => {
    const { date, rowId } = chartContextMenu.value
    if (!date || !rowId) return
    chartContextMenu.value.visible = false
    await pasteTasks(date, rowId)
  }

  // クリップボードにデータがあるかどうかを追跡するフラグ
  const hasClipboardData = ref(false)

  // クリップボードの状態を確認
  const checkClipboardData = async () => {
    try {
      const text = await navigator.clipboard.readText()
      hasClipboardData.value = text.startsWith(CLIPBOARD_PREFIX)
    } catch {
      hasClipboardData.value = false
    }
  }

  // キーボードショートカット: コピー
  const handleCopyTasksShortcut = async () => {
    if (
      selectedTaskIds.value.length === 0 &&
      gridEnabled.value &&
      ganttChartRef.value?.getSelectedGridCells?.()
    ) {
      ganttChartRef.value.copySelectedCellsToTsv?.()
      return
    }
    await copySelectedTasks()
  }

  // キーボードショートカット: ペースト（マウス位置からhitTestで日時・行を取得）
  const handlePasteTasksShortcut = async (e: KeyboardEvent) => {
    if (isReadOnly.value) return

    // クリップボードを確認
    let text: string
    try {
      text = await navigator.clipboard.readText()
    } catch {
      return
    }

    if (!text.startsWith(CLIPBOARD_PREFIX)) {
      if (gridEnabled.value && ganttChartRef.value?.getSelectedGridCells?.() && text) {
        ganttChartRef.value.pasteTsvToCells?.(text)
      }
      return
    }

    // ganttChartRef が存在し hitTest が使える場合、最後のマウス位置で判定
    const chart = ganttChartRef.value
    if (!chart) return

    // hitTest を使ってマウスカーソル下の行と日付を取得
    const hitResult = chart.hitTest(lastMouseX.value, lastMouseY.value)
    if (!hitResult) return

    await pasteTasks(hitResult.date, hitResult.rowId)
  }

  // マウス位置の追跡
  const lastMouseX = ref(0)
  const lastMouseY = ref(0)
  const handleMouseMove = (e: MouseEvent) => {
    lastMouseX.value = e.clientX
    lastMouseY.value = e.clientY
  }

  // mousemoveとfocusのイベントリスナー
  if (typeof window !== 'undefined') {
    window.addEventListener('mousemove', handleMouseMove)
    window.addEventListener('focus', checkClipboardData)
  }

  const handleCreateNewTask = async (date: Date, rowId: string) => {
    chartContextMenu.value.visible = false
    await new Promise((resolve) => setTimeout(resolve, 200))

    const isMonthly = currentProject.value?.attribute?.granularity === 'monthly'
    const isHourly = currentProject.value?.attribute?.granularity === 'hourly'

    editingTask.value = {
      id: '', // 新規作成
      rowId: rowId,
      name: '新規タスク',
      type: 'task',
      start: isMonthly
        ? dayjs(date).startOf('month').format('YYYY-MM-DD')
        : isHourly
          ? dayjs(date).format('YYYY-MM-DD HH:00:00')
          : toDateString(date),
      end: isMonthly
        ? dayjs(date).startOf('month').add(3, 'month').format('YYYY-MM-DD') // デフォルト3ヶ月分
        : isHourly
          ? dayjs(date).add(2, 'hour').format('YYYY-MM-DD HH:00:00') // デフォルト2時間
          : toDateString(new Date(date.getTime() + 2 * 24 * 60 * 60 * 1000)), // デフォルト2日
      description: '',
      progress: undefined,
      labels: [],
    }
    isDialogVisible.value = true
  }

  const handleCreateNewMilestone = async (date: Date, rowId: string) => {
    chartContextMenu.value.visible = false
    await new Promise((resolve) => setTimeout(resolve, 200))

    const isMonthly = currentProject.value?.attribute?.granularity === 'monthly'
    const isHourly = currentProject.value?.attribute?.granularity === 'hourly'
    const dateStr = isMonthly
      ? dayjs(date).startOf('month').format('YYYY-MM-DD')
      : isHourly
        ? dayjs(date).format('YYYY-MM-DD HH:00:00')
        : toDateString(date)

    editingTask.value = {
      id: '', // 新規作成
      rowId: rowId,
      name: '新規マイルストーン',
      type: 'milestone',
      start: dateStr,
      end: dateStr,
      description: '',
      progress: undefined,
      labels: [],
    }
    isDialogVisible.value = true
  }

  // --- マーカー操作 ---

  /**
   * コンテキストメニューの「新規マーカー」からマーカーフォームダイアログを開く
   */
  const handleCreateNewMarker = async (date: Date, rowId: string) => {
    chartContextMenu.value.visible = false
    await new Promise((resolve) => setTimeout(resolve, 200))

    const isMonthly = currentProject.value?.attribute?.granularity === 'monthly'
    const isHourly = currentProject.value?.attribute?.granularity === 'hourly'

    editingMarker.value = null
    editingMarkerRowId.value = rowId
    editingMarkerDefaultDate.value = isMonthly
      ? dayjs(date).startOf('month').format('YYYY-MM-DD')
      : isHourly
        ? dayjs(date).format('YYYY-MM-DD')
        : toDateString(date)
    isMarkerDialogVisible.value = true
  }

  /**
   * マーカーダブルクリック時に既存マーカーの編集ダイアログを開く
   */
  const handleMarkerDblClick = (e: any) => {
    if (isReadOnly.value) return
    const detail = getDetail<moguchart.MarkerDblClickEventDetail>(e)
    const { marker, rowId } = detail

    // moguchart.GanttMarker → MarkerAttribute に変換
    const markerAttr: MarkerAttribute = {
      id: marker.id,
      name: marker.name,
      date: toDateTimeString(marker.date instanceof Date ? marker.date : new Date(marker.date)).slice(0, 16),
      anchor: marker.anchor as MarkerAttribute['anchor'],
      type: marker.type as MarkerAttribute['type'],
      color: marker.color,
      fontSize: marker.fontSize,
    }

    editingMarker.value = markerAttr
    editingMarkerRowId.value = String(rowId)
    editingMarkerDefaultDate.value = undefined
    isMarkerDialogVisible.value = true
  }

  // --- マーカーコンテキストメニュー関連 ---
  const markerContextMenu = ref({
    visible: false,
    x: 0,
    y: 0,
    markerId: null as string | null,
    rowId: null as string | null,
  })

  /**
   * マーカー右クリック時にコンテキストメニューを表示
   */
  const handleMarkerContextMenu = (e: any) => {
    ganttChartRef.value?.hideTooltip?.()
    const detail = getDetail<moguchart.MarkerContextMenuEventDetail>(e)
    const { marker, rowId, event } = detail
    if (event && typeof event.preventDefault === 'function') {
      event.preventDefault()
    }

    markerContextMenu.value = {
      visible: true,
      x: event.clientX,
      y: event.clientY,
      markerId: marker.id,
      rowId: String(rowId),
    }
  }

  /**
   * マーカーコンテキストメニューの「編集」
   */
  const handleEditMarkerFromContextMenu = () => {
    const { markerId, rowId } = markerContextMenu.value
    markerContextMenu.value.visible = false
    if (!markerId || !rowId) return

    const row = rows.value.find((r) => String(r.id) === rowId)
    if (!row) return

    const rowAttr = (row as any).attribute as RowAttribute | undefined
    const found = rowAttr?.markers?.find((m) => m.id === markerId)
    if (!found) return

    // moguchart.GanttMarker → MarkerAttribute に変換（dblclick と同ロジック）
    editingMarker.value = {
      ...found,
      date: found.date.length <= 10 ? found.date : found.date.replace(' ', 'T').slice(0, 16),
    }
    editingMarkerRowId.value = rowId
    editingMarkerDefaultDate.value = undefined
    isMarkerDialogVisible.value = true
  }

  /**
   * マーカーコンテキストメニューの「削除」
   */
  const handleDeleteMarkerFromContextMenu = async () => {
    const { markerId, rowId } = markerContextMenu.value
    markerContextMenu.value.visible = false
    if (!markerId || !rowId) return

    const result = await confirm({
      title: 'マーカーの削除',
      message: 'このマーカーを削除しますか？',
      confirmText: '削除',
      confirmColor: 'error',
    })
    if (!result) return

    // deleteMarker が editingMarkerRowId を使うため、事前にセット
    editingMarkerRowId.value = rowId
    deleteMarker(markerId)
  }

  /**
   * マーカーの保存（新規作成・更新共通）
   */
  const saveMarker = async (markerData: MarkerAttribute) => {
    // ダイアログを先に閉じてから非同期処理を行う（v-if競合防止）
    isMarkerDialogVisible.value = false

    if (!editingMarkerRowId.value || !projectId.value) return

    const rowIdNum = Number(editingMarkerRowId.value)
    const row = rows.value.find((r) => Number(r.id) === rowIdNum)
    if (!row) return

    const rowAttr = (row as any).attribute as RowAttribute | undefined
    const beforeMarkers = rowAttr?.markers ? [...rowAttr.markers] : []

    // 新規作成の場合はIDを生成
    const marker: MarkerAttribute = {
      ...markerData,
      id: markerData.id || `marker-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
    }

    let afterMarkers: MarkerAttribute[]
    const existingIndex = beforeMarkers.findIndex((m) => m.id === marker.id)
    if (existingIndex >= 0) {
      // 既存マーカーの更新
      afterMarkers = [...beforeMarkers]
      afterMarkers[existingIndex] = marker
    } else {
      // 新規追加
      afterMarkers = [...beforeMarkers, marker]
    }

    await maybeAutoSnapshot()

    await upsertGanttRow({
      id: rowIdNum,
      name: row.name,
      order: getRowOrder(row),
      projectId: projectId.value,
      visible: row.visible || true,
      attribute: {
        ...((row as any).attribute || {}),
        markers: afterMarkers,
      },
      tasks: [],
    })

    pushAction({
      description: existingIndex >= 0 ? 'マーカー編集' : 'マーカー作成',
      undo: async () => {
        await upsertGanttRow({
          id: rowIdNum,
          name: row.name,
          order: getRowOrder(row),
          projectId: projectId.value,
          visible: row.visible || true,
          attribute: {
            ...((row as any).attribute || {}),
            markers: beforeMarkers.length > 0 ? beforeMarkers : undefined,
          },
          tasks: [],
        })
        await loadData(projectId.value, { silent: true })
      },
      redo: async () => {
        await upsertGanttRow({
          id: rowIdNum,
          name: row.name,
          order: getRowOrder(row),
          projectId: projectId.value,
          visible: row.visible || true,
          attribute: {
            ...((row as any).attribute || {}),
            markers: afterMarkers,
          },
          tasks: [],
        })
        await loadData(projectId.value, { silent: true })
      },
    })

    await loadData(projectId.value, { silent: true })
    publishEditEvent('row_upsert', { targetName: row.name })
  }

  /**
   * マーカーの削除
   */
  const deleteMarker = async (markerId: string) => {
    // ダイアログを先に閉じてから非同期処理を行う（v-if競合防止）
    isMarkerDialogVisible.value = false

    if (!editingMarkerRowId.value || !projectId.value) return

    const rowIdNum = Number(editingMarkerRowId.value)
    const row = rows.value.find((r) => Number(r.id) === rowIdNum)
    if (!row) return

    const rowAttr = (row as any).attribute as RowAttribute | undefined
    const beforeMarkers = rowAttr?.markers ? [...rowAttr.markers] : []
    const afterMarkers = beforeMarkers.filter((m) => m.id !== markerId)

    await maybeAutoSnapshot()

    await upsertGanttRow({
      id: rowIdNum,
      name: row.name,
      order: getRowOrder(row),
      projectId: projectId.value,
      visible: row.visible || true,
      attribute: {
        ...((row as any).attribute || {}),
        markers: afterMarkers.length > 0 ? afterMarkers : undefined,
      },
      tasks: [],
    })

    pushAction({
      description: 'マーカー削除',
      undo: async () => {
        await upsertGanttRow({
          id: rowIdNum,
          name: row.name,
          order: getRowOrder(row),
          projectId: projectId.value,
          visible: row.visible || true,
          attribute: {
            ...((row as any).attribute || {}),
            markers: beforeMarkers.length > 0 ? beforeMarkers : undefined,
          },
          tasks: [],
        })
        await loadData(projectId.value, { silent: true })
      },
      redo: async () => {
        await upsertGanttRow({
          id: rowIdNum,
          name: row.name,
          order: getRowOrder(row),
          projectId: projectId.value,
          visible: row.visible || true,
          attribute: {
            ...((row as any).attribute || {}),
            markers: afterMarkers.length > 0 ? afterMarkers : undefined,
          },
          tasks: [],
        })
        await loadData(projectId.value, { silent: true })
      },
    })

    await loadData(projectId.value, { silent: true })
    publishEditEvent('row_upsert', { targetName: row.name })
  }

  const selectAllLabels = () => {
    selectedFilterLabelNames.value = [...availableLabels.value.map((l) => l.name), UNLABELED_VALUE]
  }

  const clearAllLabels = () => {
    selectedFilterLabelNames.value = []
  }

  // --- Project Edit Dialog ---
  const isProjectDetailDialogVisible = ref(false)

  const updateProject = async (project: Partial<Project>) => {
    if (!currentProject.value) return
    setIsLoading(true)
    try {
      await maybeAutoSnapshot()
      const updatedProject = { ...currentProject.value, ...project }
      // ストアのアクションを経由して更新する
      await projectStore.updateProject(updatedProject)
      isProjectDetailDialogVisible.value = false
      publishEditEvent('full_reload')
    } catch (err) {
      console.error('Failed to update project:', err)
      await alert({
        title: 'エラー',
        message: 'プロジェクトの更新に失敗しました。',
      })
    } finally {
      setIsLoading(false)
    }
  }

  // --- プロジェクトのデフォルト表示設定 ---
  const isSavingDefaultDisplaySettings = ref(false)

  const currentGranularity = computed(() => currentProject.value?.attribute?.granularity || 'daily')

  const currentDisplaySettings = computed<ResolvedDisplaySettings>(() => ({
    showHiddenRows: showHiddenRows.value,
    showCurrentTimeLine: showCurrentTimeLine.value,
    showQuarters: showQuarters.value,
    showSummaryTasks: showSummaryTasks.value,
    showDeadlines: showDeadlines.value,
    showTimeRanges: showTimeRanges.value,
    showProgressLine: showProgressLine.value,
    progressLineBaseDate: progressLineBaseDate.value,
    showFloat: showFloat.value,
    floatMode: floatMode.value,
    showFloatLabel: showFloatLabel.value,
    showCriticalPath: showCriticalPath.value,
    showMinimap: showMinimap.value,
    minimapOpacity: minimapOpacity.value,
    gridEnabled: gridEnabled.value,
    gridEditable: gridEditable.value,
    gridShowFooter: gridShowFooter.value,
    gridColumns: [...gridColumns.value],
    gridColumnWidths: { ...gridColumnWidths.value },
    zoomPercent: zoomPercent.value,
    basePxPerDay: basePxPerDay.value,
    basePxPerMonth: basePxPerMonth.value,
    basePxPerHour: basePxPerHour.value,
    baseRowHeaderWidth: baseRowHeaderWidth.value,
    baseBarHeight: baseBarHeight.value,
    barShadowLevel: barShadowLevel.value,
    barLabelPosition: barLabelPosition.value,
  }))

  const hasProjectDefaultDisplaySettings = computed(() =>
    checkHasProjectDefaultDisplaySettings(currentProject.value?.attribute?.defaultDisplaySettings),
  )

  const effectiveDisplayDefaults = computed(() =>
    resolveEffectiveDisplayDefaults(currentProject.value?.attribute?.defaultDisplaySettings),
  )

  const canResetDisplaySettings = computed(() => {
    if (
      hasDisplaySettingsDifference(
        currentDisplaySettings.value,
        effectiveDisplayDefaults.value,
        currentGranularity.value,
      )
    ) {
      return true
    }
    if (!isPublicViewMode.value && !isSnapshotMode.value && userStore.user && projectId.value) {
      const userSettings = userStore.user.attribute?.projectSettings?.[projectId.value]
      return hasSavedUserDisplayOverrides(userSettings)
    }
    return false
  })

  /**
   * 保留中の表示設定デバウンス保存から表示設定キーのみを除去する
   * （非表示系設定の保留分がある場合は失わないように維持する）
   */
  const clearPendingDisplaySettingSaves = () => {
    if (pendingProjectSettingsProjectId !== projectId.value) return
    const remaining = stripUserDisplaySettings(pendingProjectSettings)
    if (Object.keys(remaining).length === 0) {
      flushSaveProjectSettings.cancel()
      pendingProjectSettings = {}
      pendingProjectSettingsProjectId = null
    } else {
      pendingProjectSettings = remaining
    }
  }

  /**
   * ログイン中ユーザーの現在プロジェクトに対する表示設定オーバーライドを除去して保存する
   */
  const clearCurrentUserDisplayOverrides = async () => {
    if (isPublicViewMode.value || isSnapshotMode.value || !userStore.user || !projectId.value) return
    const currentUserSettings = userStore.user.attribute?.projectSettings?.[projectId.value]
    if (!currentUserSettings || !hasSavedUserDisplayOverrides(currentUserSettings)) return

    const stripped = stripUserDisplaySettings(currentUserSettings)
    const nextProjectSettings = { ...userStore.user.attribute?.projectSettings }
    if (Object.keys(stripped).length > 0) {
      nextProjectSettings[projectId.value] = stripped
    } else {
      delete nextProjectSettings[projectId.value]
    }

    userStore.user.attribute = {
      ...userStore.user.attribute,
      projectSettings: nextProjectSettings,
    }
    await userStore.saveUser(userStore.user)
  }

  /**
   * 現在の表示設定をプロジェクトのデフォルト表示設定として保存する（オーナー専用）
   */
  const saveCurrentAsProjectDefault = async () => {
    if (!isOwner.value || isSnapshotMode.value || !currentProject.value || !projectId.value) return
    if (isSavingDefaultDisplaySettings.value) return

    isSavingDefaultDisplaySettings.value = true
    const prevAppliedDefaults = lastAppliedProjectDefaults
    const prevAppliedProjectId = lastAppliedDefaultsProjectId
    try {
      clearPendingDisplaySettingSaves()
      const defaultDisplaySettings = extractProjectDefaultDisplaySettings(
        currentDisplaySettings.value,
        currentGranularity.value,
      )
      const updatedProject: Project = {
        ...currentProject.value,
        attribute: {
          ...currentProject.value.attribute,
          defaultDisplaySettings,
        },
      }
      // updateProject 直後の watch で旧ユーザー設定が一時的に復元されるのを防ぐため同期済みマークを先行更新
      lastAppliedDefaultsProjectId = projectId.value
      lastAppliedProjectDefaults = cloneDeep(defaultDisplaySettings)
      await projectStore.updateProject(updatedProject)
      await clearCurrentUserDisplayOverrides()
      snackbar({
        message: '現在の表示設定をプロジェクトのデフォルトとして保存しました。',
        color: 'success',
      })
    } catch (err) {
      lastAppliedProjectDefaults = prevAppliedDefaults
      lastAppliedDefaultsProjectId = prevAppliedProjectId
      console.error('Failed to save project default display settings:', err)
      await alert({
        title: 'エラー',
        message: 'プロジェクトのデフォルト表示設定の保存に失敗しました。',
      })
    } finally {
      isSavingDefaultDisplaySettings.value = false
    }
  }

  /**
   * プロジェクトのデフォルト表示設定を削除し標準設定に戻す（オーナー専用）
   */
  const clearProjectDefaultDisplaySettings = async () => {
    if (!isOwner.value || isSnapshotMode.value || !currentProject.value || !projectId.value) return
    if (!hasProjectDefaultDisplaySettings.value || isSavingDefaultDisplaySettings.value) return

    const ok = await confirm({
      title: 'デフォルト表示設定の解除',
      message: 'プロジェクトのデフォルト表示設定を削除し、標準の初期設定に戻しますか？',
      confirmText: '解除する',
      confirmColor: 'warning',
    })
    if (!ok) return

    isSavingDefaultDisplaySettings.value = true
    try {
      clearPendingDisplaySettingSaves()
      const nextAttribute = { ...currentProject.value.attribute }
      delete nextAttribute.defaultDisplaySettings
      const updatedProject: Project = {
        ...currentProject.value,
        attribute: nextAttribute,
      }
      await projectStore.updateProject(updatedProject)
      snackbar({
        message: 'プロジェクトのデフォルト表示設定を解除しました。',
        color: 'info',
      })
    } catch (err) {
      console.error('Failed to clear project default display settings:', err)
      await alert({
        title: 'エラー',
        message: 'プロジェクトのデフォルト表示設定の解除に失敗しました。',
      })
    } finally {
      isSavingDefaultDisplaySettings.value = false
    }
  }

  /**
   * ユーザーの個別表示設定をクリアしてプロジェクトのデフォルト（未設定時は標準初期値）に戻す
   */
  const resetDisplaySettingsToDefault = async () => {
    clearPendingDisplaySettingSaves()
    const hadProjectDefault = hasProjectDefaultDisplaySettings.value
    applyResolvedDisplaySettings(effectiveDisplayDefaults.value)
    try {
      await clearCurrentUserDisplayOverrides()
      snackbar({
        message: hadProjectDefault
          ? 'プロジェクトのデフォルト表示設定に戻しました。'
          : '標準の表示設定に戻しました。',
        color: 'info',
      })
    } catch (err) {
      console.error('Failed to reset user display settings:', err)
      await alert({
        title: 'エラー',
        message: '表示設定のリセット保存に失敗しました。',
      })
    }
  }

  // --- 期間スライド ---
  const isSlideScheduleDialogVisible = ref(false)
  const slideScheduleSaving = ref(false)

  const handleSlideSchedule = async (options: { newStart: string; clearProgress: boolean }) => {
    if (!currentProject.value || !projectId.value) return

    slideScheduleSaving.value = true
    setIsLoading(true)
    try {
      await maybeAutoSnapshot()

      const granularity = currentProject.value.attribute?.granularity || 'daily'
      const originalStart = dayjs(currentProject.value.start)
      const newStart = dayjs(options.newStart)
      const diffMs = newStart.diff(originalStart, 'millisecond')

      // 差分が0なら何もしない
      if (diffMs === 0) {
        isSlideScheduleDialogVisible.value = false
        return
      }

      // 1. 全タスクをスライド
      const allTasks: GanttTask[] = []
      for (const row of rows.value) {
        for (const task of row.tasks) {
          const taskStart = dayjs((task as any).start)
          const taskEnd = dayjs((task as any).end)
          const newTaskStart = taskStart.add(diffMs, 'millisecond')
          const newTaskEnd = taskEnd.add(diffMs, 'millisecond')

          const attr = { ...((task as any).attribute || {}) } as TaskAttribute
          if (options.clearProgress) {
            attr.progress = undefined
          }
          if (attr.deadline) {
            attr.deadline = toDateTimeString(dayjs(attr.deadline).add(diffMs, 'millisecond').toDate())
          }
          if (attr.constraintDate) {
            attr.constraintDate = toDateTimeString(dayjs(attr.constraintDate).add(diffMs, 'millisecond').toDate())
          }

          allTasks.push({
            id: Number(task.id),
            rowId: Number((task as any).rowId ?? row.id),
            name: task.name || '',
            start: toDateTimeString(newTaskStart.toDate()),
            end: toDateTimeString(newTaskEnd.toDate()),
            attribute: attr,
          })
        }
      }

      if (allTasks.length > 0) {
        await upsertGanttTasks(allTasks)
      }

      // 2. プロジェクトの期間を更新
      const originalEnd = dayjs(currentProject.value.end)
      const newEnd = originalEnd.add(diffMs, 'millisecond')

      const isHourly = granularity === 'hourly'
      const isMonthly = granularity === 'monthly'

      const newStartStr = isHourly
        ? newStart.format('YYYY-MM-DD HH:mm:ss')
        : isMonthly
          ? newStart.format('YYYY-MM-DD')
          : newStart.format('YYYY-MM-DD')
      const newEndStr = isHourly
        ? newEnd.format('YYYY-MM-DD HH:mm:ss')
        : isMonthly
          ? newEnd.format('YYYY-MM-DD')
          : newEnd.format('YYYY-MM-DD')

      // 3. マイルストーンおよびタイムライン期間ハイライトをスライド
      const originalMilestones = currentProject.value.attribute?.milestones || []
      const slidMilestones = originalMilestones.map((m) => {
        const mDate = dayjs(m.datetime)
        const newMDate = mDate.add(diffMs, 'millisecond')
        return {
          ...m,
          datetime: isHourly
            ? newMDate.format('YYYY-MM-DDTHH:mm')
            : newMDate.format('YYYY-MM-DD'),
        }
      })
      const slidTimeRanges = slideProjectTimeRanges(
        currentProject.value.attribute?.timeRanges,
        diffMs,
        currentProject.value.attribute?.granularity || 'daily',
      )

      const updatedProject = {
        ...currentProject.value,
        start: newStartStr,
        end: newEndStr,
        attribute: {
          ...currentProject.value.attribute,
          milestones: slidMilestones.length > 0 ? slidMilestones : undefined,
          timeRanges: slidTimeRanges.length > 0 ? slidTimeRanges : undefined,
        },
      }

      await projectStore.updateProject(updatedProject)
      await loadData(projectId.value, { silent: true })

      isSlideScheduleDialogVisible.value = false
      publishEditEvent('full_reload')
    } catch (err) {
      console.error('Failed to slide schedule:', err)
      await alert({
        title: 'エラー',
        message: '期間スライドに失敗しました。',
      })
    } finally {
      slideScheduleSaving.value = false
      setIsLoading(false)
    }
  }

  const refresh = async () => {
    if (projectId.value) {
      const exists = projects.value.some((p) => p.id === projectId.value)
      if (!exists && !isPublicViewMode.value && !isSnapshotMode.value) {
        setProjectId('')
        return
      }
      await loadData(projectId.value)
    }
  }

  const handleCreateSnapshot = async () => {
    if (!projectId.value) return

    const defaultName = dayjs().format('YYYYMMDD_HHmmss')

    const displayName = await prompt({
      title: 'スナップショットの作成',
      message: 'スナップショットに名前を付けることができます（省略可）',
      label: 'スナップショット名',
      defaultValue: defaultName,
      confirmText: '作成',
    })

    // キャンセルされた場合
    if (displayName === null) return

    setIsLoading(true)
    try {
      const snapshotName = await createSnapshot({
        projectId: projectId.value,
        displayName: displayName || undefined,
      })

      const routeUrl = router.resolve({
        path: `/${projectId.value}/snapshot/${snapshotName}`,
      })
      window.open(routeUrl.href, '_blank', 'noopener,noreferrer')
    } catch (err) {
      console.error('Failed to create snapshot:', err)
      await alert({
        title: 'エラー',
        message: 'スナップショットの作成に失敗しました。',
      })
    } finally {
      setIsLoading(false)
    }
  }

  return {
    // state
    isSnapshotMode,
    projects,
    projectId,
    rows,
    selectedRowIds,
    selectedTaskIds,
    chartOption,
    isDialogVisible,
    editingTask,
    isProjectListDialogVisible,
    currentRole,
    isReadOnly,
    isOwner,
    editingRowId,
    editingRowName,
    editingInputStyle,
    contextMenu,
    taskContextMenu,
    hasLockedTaskInContextMenu,
    hasSuccessorsInContextMenu,
    chartContextMenu,
    currentProject,
    showHiddenRows,
    showCurrentTimeLine,
    showQuarters,
    showCriticalPath,
    showSummaryTasks,
    showDeadlines,
    showTimeRanges,
    showProgressLine,
    progressLineBaseDate,
    showFloat,
    floatMode,
    showFloatLabel,
    showMinimap,
    minimapWidth,
    minimapOpacity,
    minimapCollapsed,
    barShadowLevel,
    barLabelPosition,
    readonlyMode,
    pxPerDay,
    basePxPerDay,
    pxPerMonth,
    basePxPerMonth,
    pxPerHour,
    basePxPerHour,
    barHeight,
    zoomPercent,
    zoomScale,
    fontScale,
    isExporting,
    baseBarHeight,
    baseRowHeaderWidth,
    baseGridRowHeaderWidth,
    gridEnabled,
    gridEditable,
    gridShowFooter,
    gridColumns,
    gridColumnOrder,
    gridColumnWidths,
    addRowCount,
    manualAddRowCount,
    isUnassignedTasksOpen,
    ganttChartRef,
    availableLabels,
    selectedFilterLabelNames,
    selectedRowFilterLabelNames,
    searchText,
    searchIncludeRows,
    filteredRows,
    displayRows,
    isRowEditDialogVisible,
    editingRowData,
    isProjectDetailDialogVisible,
    canUndo,
    canRedo,
    activeUsers,
    editLogs,
    dependencyContextMenu,
    isDependencyEditDialogVisible,
    editingDependency,
    handleDependencyEdit,
    handleDependencyClick,
    handleEditDependencyFromContextMenu,
    saveDependencyEdit,
    handleDeleteDependencyFromEditDialog,
    handleDeleteDependencyFromContextMenu,
    isCommentDialogVisible,
    commentDialogTaskId,
    commentDialogRowId,
    commentDialogProjectId,
    commentDialogTargetName,
    isSnapshotListDialogVisible,
    isSlideScheduleDialogVisible,
    slideScheduleSaving,
    isMarkerDialogVisible,
    editingMarker,
    editingMarkerRowId,
    editingMarkerDefaultDate,

    // スナップショット差分比較
    isDiffActive,
    comparingSnapshotInfo,
    diffSummary,
    isDiffSummaryDialogVisible,
    baselinePosition,
    diffHighlightOnly,
    handleCompareSnapshot,
    handleClearCompareSnapshot,
    handleSnapshotRenamed,
    handleJumpToTask,

    // methods
    handleCreateSnapshot,
    handleTaskUpdate,
    handleTaskDblClick,
    saveTask,
    deleteTask,
    handleRowReordered,
    handleAddRow,
    updateRowName,
    deleteRow,
    handleRowHeaderDblClick,
    handleRowNameUpdate,
    cancelRowNameUpdate,
    handleRowHeaderContextMenu,
    closeContextMenu,
    handleAddRowAbove,
    handleAddRowBelow,
    handleDeleteRowFromContextMenu,
    fetchProjects,
    handleRowSelectionChange,
    handleBarSelectionChange,
    toggleRowVisibility,
    setProjectId,
    handleSelectProject,
    resetScroll,
    handleTaskContextMenu,
    handleEditTaskFromContextMenu,
    handleAutoScheduleFromContextMenu,
    handleDeleteTaskFromContextMenu,
    handleTaskDelete,
    handleTaskDragStart,
    handleTaskDragEnd,
    handleTaskDrop,
    handleSelectTaskFromLog,
    handleClickLogFromActivity,
    handleDblClickTaskFromLog,
    handleChartContextMenu,
    handleCreateNewTask,
    handleCreateNewMilestone,
    handleCreateNewMarker,
    handleMarkerDblClick,
    handleMarkerContextMenu,
    handleEditMarkerFromContextMenu,
    handleDeleteMarkerFromContextMenu,
    markerContextMenu,
    saveMarker,
    deleteMarker,
    selectAllLabels,
    clearAllLabels,
    getContrastColor,
    handleEditRowFromContextMenu,
    saveRow,
    updateProject,
    hasProjectDefaultDisplaySettings,
    canResetDisplaySettings,
    isSavingDefaultDisplaySettings,
    saveCurrentAsProjectDefault,
    clearProjectDefaultDisplaySettings,
    resetDisplaySettingsToDefault,
    handleRowHeaderResize,
    handleColumnResize,
    handleColumnReorder,
    handleCellEdit,
    handleCellPaste,
    undo,
    redo,
    refresh,
    scrollToToday,
    handleAddCommentFromContextMenu,
    handleAddCommentToRow,
    handleAddCommentToProject,
    handleCommentUpdated,
    handleProjectCommentPanelUpdated,
    handleCopyTasksFromContextMenu,
    handlePasteTasksFromContextMenu,
    handleCopyTasksShortcut,
    handlePasteTasksShortcut,
    hasClipboardData,
    projectComments,
    isProjectCommentsLoading,
    fetchProjectComments,
    invalidateProjectCommentsCache,
    exportAsCsv,
    exportAsExcel,
    exportAsGoogleSheets,
    exportAsPng,
    exportAsPdf,
    exportAsZip,
    commentSidebarOpen,
    commentSidebarWidth,
    effectiveCommentSidebarWidth,
    handleDependencyCreate,
    handleDependencyDelete,
    handleTaskProgressChange,
    handleSlideSchedule,
    handleZoomChange,
    handleMinimapResize,
    handleMinimapCollapse,
    handleCalendarRangeChange,
    isImageDialogVisible,
    imageDialogTaskId,
    imageDialogImageUrls,
    handleImageFromContextMenu,
    handleSaveTaskImages,
    handleImageFromRowContextMenu,
    handleSaveImages,
    authorityHistoryUsers,
    taskUsers,
    projectUsers,
    isProgressDialogVisible,
    editingProgressTask,
    openProgressDialog,
    closeProgressDialog,
    saveTaskProgress,
    isTaskContextMenuEditable,

    // WBS / 階層ツリー関連
    canIndent,
    canOutdent,
    handleIndentRows,
    handleOutdentRows,
    handleRowToggleCollapse,
    handleToggleCollapseFromContextMenu,
    handleCollapseAll,
    handleExpandAll,

    // 操作履歴 / コマンドイベント
    clearHistory,
    handleCommand,
    handleHistoryChange,
    handleProgressLinePointClick,
  }
}
