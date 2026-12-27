import type { AutoScheduleCalendarMode, AutoScheduleMode, ColorPalette, CustomNonWorkingDate, Label, Milestone, Project, ProjectTag, TimeRange, User, ProjectGranularity, QuarterStartMonth } from '@functions/types/shared'
import { upsertUser, selectProjectUsers } from '@/modules/scripts'
import { useUserStore } from '@/stores/useUserStore'
import { useProjectStore } from '@/stores/useProjectStore'
import { collectAvailableTags, normalizeProjectTags } from '@/modules/projectTags'
import { DEFAULT_COLOR_PALETTES } from '@functions/types/shared'
import { isEqual, debounce } from 'lodash'
import { computed, ref, watch, nextTick } from 'vue'
import type { VForm } from 'vuetify/components'
import { useDiscardConfirm } from '../../composables/useConfirm'
import dayjs from 'dayjs'


export interface ProjectDetailDialogProps {
  modelValue: boolean
  project?: Project | null
  initialGranularity?: ProjectGranularity
  isDuplicate?: boolean
}

export type ProjectDetailDialogEmits = {
  (e: 'update:modelValue', value: boolean): void
  (e: 'save', project: Partial<Project>, options?: { clearProgress?: boolean }): void
}

export function useProjectDetailDialog(props: ProjectDetailDialogProps, emit: ProjectDetailDialogEmits) {
  const { confirmAndClose } = useDiscardConfirm()
  const userStore = useUserStore()
  const projectStore = useProjectStore()
  const form = ref<VForm | null>(null)
  const formValid = ref(false)
  const localName = ref('')
  const localDescription = ref('')
  const localTags = ref<ProjectTag[]>([])
  const localStart = ref('')
  const localEnd = ref('')
  const localPublic = ref(false)
  const localOwners = ref<string[]>([])
  const localEditors = ref<string[]>([])
  const localViewers = ref<string[]>([])
  const localColorPalettes = ref<ColorPalette[]>([])
  const localLabels = ref<Label[]>([])
  const localMilestones = ref<Milestone[]>([])
  const localTimeRanges = ref<TimeRange[]>([])
  const localHistoryIntervalMinutes = ref<number>(0)
  const localHistoryRetentionDays = ref<number>(0)
  const localGranularity = ref<ProjectGranularity>('daily')
  const localSnapDurationMinutes = ref<number>(60)
  const localDisableRowReorder = ref(false)
  const localDisableCrossRowMove = ref(false)
  const localEnableProgress = ref(true)
  const localShowTaskTemplates = ref(false)
  const localAutoSchedule = ref(false)
  const localAutoScheduleMode = ref<AutoScheduleMode>('push-only')
  const localAutoScheduleCalendarMode = ref<AutoScheduleCalendarMode>('calendar')
  const DEFAULT_NON_WORKING_DAYS = [0, 6]
  const localNonWorkingDays = ref<number[]>([...DEFAULT_NON_WORKING_DAYS])
  const localNonWorkingDates = ref<CustomNonWorkingDate[]>([])
  const localPreserveWorkingDaysOnDrag = ref(false)
  const localQuarterStartMonth = ref<QuarterStartMonth>(1)
  const localAutoExtendCalendar = ref(false)
  const DEFAULT_SUMMARY_TASK_COLOR = '#334155'
  const localSummaryTaskColor = ref<string>(DEFAULT_SUMMARY_TASK_COLOR)

  /** 複製モード時の元プロジェクト期間と単位 */
  const originalDuration = ref(0)
  const durationUnit = ref<'month' | 'day' | 'millisecond'>('day')

  /** 複製モード時: 進捗率をクリアするかどうか */
  const localClearProgress = ref(true)

  /** プロジェクト関係者のユーザー一覧 */
  const projectUsers = ref<User[]>([])

  const loadProjectUsers = async (pId: string) => {
    if (!pId) return
    try {
      const users = await selectProjectUsers(pId)
      projectUsers.value = users || []
    } catch (e) {
      console.warn('[useProjectDetailDialog] Failed to load project users:', e)
    }
  }

  /** プロジェクトメンバー + コラボレーターを User[] 形式で返す（補完候補用） */
  const authorityHistoryUsers = computed<User[]>(() => {
    const userMap = new Map<string, User>()
    // 1. プロジェクトメンバー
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
    const history = userStore.currentUser?.attribute?.authorityInputHistory ?? []
    for (const entry of history) {
      if (typeof entry === 'string' && entry.includes('@') && !userMap.has(entry)) {
        userMap.set(entry, {
          id: entry,
          email: entry,
          attribute: {},
        })
      }
    }
    return Array.from(new Set(userMap.values()))
  })


  /** 全プロジェクトから収集した既存タグ候補（色付き） */
  const availableProjectTags = computed<ProjectTag[]>(() => collectAvailableTags(projectStore.projects))

  const isEdit = computed(() => !!props.project)
  const title = computed(() => {
    if (props.isDuplicate) return 'プロジェクト複製'
    return isEdit.value ? 'プロジェクト詳細' : 'プロジェクト追加'
  })

  watch(
    () => props.modelValue,
    async (isVisible) => {
      if (isVisible) {
        if (props.project) {
          if (props.project.id) {
            loadProjectUsers(props.project.id)
          }
          if (props.isDuplicate) {
            // 複製モード（タグは公開サンプル等からの引き継ぎを避けるため空で初期化）
            localName.value = `${props.project.name}のコピー`
            localDescription.value = props.project.attribute.description || ''
            localTags.value = []
            localStart.value = props.project.start
            localEnd.value = props.project.end
            localPublic.value = false
            if (props.project.authority) {
              const { owners, editors, viewers } = props.project.authority
              localOwners.value = owners || []
              localEditors.value = editors || []
              localViewers.value = viewers || []
            } else {
              localOwners.value = []
              localEditors.value = []
              localViewers.value = []
            }
            localColorPalettes.value = props.project.attribute.colorPalettes
              ? props.project.attribute.colorPalettes.map((p) => ({ ...p }))
              : []
            localLabels.value = props.project.attribute.labels
              ? props.project.attribute.labels.map((l) => ({ ...l }))
              : []
            localMilestones.value = props.project.attribute.milestones
              ? props.project.attribute.milestones.map((m) => ({ ...m }))
              : []
            localTimeRanges.value = props.project.attribute.timeRanges
              ? props.project.attribute.timeRanges.map((tr) => ({ ...tr }))
              : []
            localHistoryIntervalMinutes.value = props.project.attribute.historyIntervalMinutes || 0
            localHistoryRetentionDays.value = props.project.attribute.historyRetentionDays || 7
            localGranularity.value = props.project.attribute.granularity || 'daily'
            localSnapDurationMinutes.value =
              props.project.attribute.snapDurationMinutes || (localGranularity.value === 'hourly' ? 60 : 1440)
            localDisableRowReorder.value = !!props.project.attribute.disableRowReorder
            localDisableCrossRowMove.value = !!props.project.attribute.disableCrossRowMove
            localEnableProgress.value = props.project.attribute.enableProgress !== false
            localShowTaskTemplates.value = !!props.project.attribute.showTaskTemplates
            localAutoSchedule.value = !!props.project.attribute.autoSchedule
            localAutoScheduleMode.value = props.project.attribute.autoScheduleMode || 'push-only'
            localAutoScheduleCalendarMode.value = props.project.attribute.autoScheduleCalendarMode || 'calendar'
            localNonWorkingDays.value = Array.isArray(props.project.attribute.nonWorkingDays)
              ? [...props.project.attribute.nonWorkingDays].sort((a, b) => a - b)
              : [...DEFAULT_NON_WORKING_DAYS]
            localNonWorkingDates.value = props.project.attribute.nonWorkingDates
              ? props.project.attribute.nonWorkingDates.map((d) => ({ ...d }))
              : []
            localPreserveWorkingDaysOnDrag.value = !!props.project.attribute.preserveWorkingDaysOnDrag
            localQuarterStartMonth.value = (props.project.attribute.quarterStartMonth as QuarterStartMonth) || 1
            localAutoExtendCalendar.value = !!props.project.attribute.autoExtendCalendar
            localSummaryTaskColor.value = props.project.attribute.summaryTaskColor || DEFAULT_SUMMARY_TASK_COLOR
            localClearProgress.value = true

            // 元のプロジェクト期間を記憶
            const granularity = props.project.attribute.granularity || 'daily'
            const s = dayjs(props.project.start)
            const e = dayjs(props.project.end)
            if (granularity === 'monthly') {
              durationUnit.value = 'month'
              originalDuration.value = e.diff(s, 'month')
            } else if (granularity === 'hourly') {
              durationUnit.value = 'millisecond'
              originalDuration.value = e.diff(s, 'millisecond')
            } else {
              durationUnit.value = 'day'
              originalDuration.value = e.diff(s, 'day')
            }
          } else {
            // 編集モード
            localName.value = props.project.name
            localDescription.value = props.project.attribute.description || ''
            localTags.value = props.project.attribute.tags
              ? props.project.attribute.tags.map((t) => ({ ...t }))
              : []
            localStart.value = props.project.start
            localEnd.value = props.project.end
            localPublic.value = props.project.public
            if (props.project.authority) {
              const { owners, editors, viewers } = props.project.authority
              localOwners.value = owners || []
              localEditors.value = editors || []
              localViewers.value = viewers || []
            } else {
              localOwners.value = []
              localEditors.value = []
              localViewers.value = []
            }
            localColorPalettes.value = props.project.attribute.colorPalettes
              ? props.project.attribute.colorPalettes.map((p) => ({ ...p }))
              : []
            localLabels.value = props.project.attribute.labels
              ? props.project.attribute.labels.map((l) => ({ ...l }))
              : []
            localMilestones.value = props.project.attribute.milestones
              ? props.project.attribute.milestones.map((m) => ({ ...m }))
              : []
            localTimeRanges.value = props.project.attribute.timeRanges
              ? props.project.attribute.timeRanges.map((tr) => ({ ...tr }))
              : []
            localHistoryIntervalMinutes.value = props.project.attribute.historyIntervalMinutes || 0
            localHistoryRetentionDays.value = props.project.attribute.historyRetentionDays || 7
            localGranularity.value = props.project.attribute.granularity || 'daily'
            localSnapDurationMinutes.value =
              props.project.attribute.snapDurationMinutes || (localGranularity.value === 'hourly' ? 60 : 1440)
            localDisableRowReorder.value = !!props.project.attribute.disableRowReorder
            localDisableCrossRowMove.value = !!props.project.attribute.disableCrossRowMove
            localEnableProgress.value = props.project.attribute.enableProgress !== false
            localShowTaskTemplates.value = !!props.project.attribute.showTaskTemplates
            localAutoSchedule.value = !!props.project.attribute.autoSchedule
            localAutoScheduleMode.value = props.project.attribute.autoScheduleMode || 'push-only'
            localAutoScheduleCalendarMode.value = props.project.attribute.autoScheduleCalendarMode || 'calendar'
            localNonWorkingDays.value = Array.isArray(props.project.attribute.nonWorkingDays)
              ? [...props.project.attribute.nonWorkingDays].sort((a, b) => a - b)
              : [...DEFAULT_NON_WORKING_DAYS]
            localNonWorkingDates.value = props.project.attribute.nonWorkingDates
              ? props.project.attribute.nonWorkingDates.map((d) => ({ ...d }))
              : []
            localPreserveWorkingDaysOnDrag.value = !!props.project.attribute.preserveWorkingDaysOnDrag
            localQuarterStartMonth.value = (props.project.attribute.quarterStartMonth as QuarterStartMonth) || 1
            localAutoExtendCalendar.value = !!props.project.attribute.autoExtendCalendar
            localSummaryTaskColor.value = props.project.attribute.summaryTaskColor || DEFAULT_SUMMARY_TASK_COLOR
          }
        } else {
          // 新規追加モード
          localName.value = ''
          localDescription.value = ''
          localTags.value = []
          localStart.value = ''
          localEnd.value = ''
          localPublic.value = false
          localOwners.value = userStore.currentUser?.email ? [userStore.currentUser.email] : []
          localEditors.value = []
          localViewers.value = []
          localColorPalettes.value = DEFAULT_COLOR_PALETTES.map((p) => ({ ...p }))
          localLabels.value = []
          localMilestones.value = []
          localTimeRanges.value = []
          localHistoryIntervalMinutes.value = 0
          localHistoryRetentionDays.value = 7
          localGranularity.value = props.initialGranularity || 'daily'
          localSnapDurationMinutes.value = localGranularity.value === 'hourly' ? 60 : 1440
          localDisableRowReorder.value = false
          localDisableCrossRowMove.value = false
          localEnableProgress.value = true
          localShowTaskTemplates.value = false
          localAutoSchedule.value = false
          localAutoScheduleMode.value = 'push-only'
          localAutoScheduleCalendarMode.value = 'calendar'
          localNonWorkingDays.value = [...DEFAULT_NON_WORKING_DAYS]
          localNonWorkingDates.value = []
          localPreserveWorkingDaysOnDrag.value = false
          localQuarterStartMonth.value = 1
          localAutoExtendCalendar.value = false
          localSummaryTaskColor.value = DEFAULT_SUMMARY_TASK_COLOR
        }
      }
    },
  )

  /** 複製モード: 開始日の変更に応じて終了日を自動スライド */
  watch(localStart, (newStart) => {
    if (!props.isDuplicate || !newStart) return
    const s = dayjs(newStart)
    const newEnd = s.add(originalDuration.value, durationUnit.value)

    const granularity = localGranularity.value || props.project?.attribute?.granularity || 'daily'
    if (granularity === 'monthly') {
      localEnd.value = newEnd.format('YYYY-MM')
    } else if (granularity === 'hourly') {
      localEnd.value = newEnd.format('YYYY-MM-DDTHH:mm')
    } else {
      localEnd.value = newEnd.format('YYYY-MM-DD')
    }
    // 終了日更新後にフォームを再バリデーション（dateBefore/dateAfterルールの不整合を解消）
    nextTick(() => form.value?.validate())
  })

  const hasChanges = computed(() => {
    const sortedLocalNonWorkingDays = [...localNonWorkingDays.value].sort((a, b) => a - b)
    if (!props.project) {
      // 新規追加モード: 何か入力されていれば変更とみなす
      return (
        localName.value !== '' ||
        localDescription.value !== '' ||
        localTags.value.length > 0 ||
        localStart.value !== '' ||
        localEnd.value !== '' ||
        localPublic.value !== false ||
        localDisableRowReorder.value !== false ||
        localDisableCrossRowMove.value !== false ||
        localShowTaskTemplates.value !== false ||
        localAutoSchedule.value !== false ||
        localAutoScheduleMode.value !== 'push-only' ||
        localAutoScheduleCalendarMode.value !== 'calendar' ||
        !isEqual(sortedLocalNonWorkingDays, DEFAULT_NON_WORKING_DAYS) ||
        localNonWorkingDates.value.length > 0 ||
        localPreserveWorkingDaysOnDrag.value !== false ||
        localQuarterStartMonth.value !== 1 ||
        localAutoExtendCalendar.value !== false ||
        localSummaryTaskColor.value !== DEFAULT_SUMMARY_TASK_COLOR ||
        localOwners.value.length > 0 ||
        localEditors.value.length > 0 ||
        localViewers.value.length > 0 ||
        localColorPalettes.value.length > 0 ||
        localLabels.value.length > 0 ||
        localMilestones.value.length > 0 ||
        localTimeRanges.value.length > 0
      )
    }
    // 編集モード: 元の値と比較
    const originalTags = props.project.attribute.tags || []
    const originalColorPalettes = props.project.attribute.colorPalettes || []
    const originalLabels = props.project.attribute.labels || []
    const originalMilestones = props.project.attribute.milestones || []
    const originalTimeRanges = props.project.attribute.timeRanges || []
    const originalNonWorkingDays = Array.isArray(props.project.attribute.nonWorkingDays)
      ? [...props.project.attribute.nonWorkingDays].sort((a, b) => a - b)
      : DEFAULT_NON_WORKING_DAYS
    const originalNonWorkingDates = props.project.attribute.nonWorkingDates || []
    return (
      localName.value !== props.project.name ||
      localDescription.value !== (props.project.attribute.description || '') ||
      !isEqual(localTags.value, originalTags) ||
      localStart.value !== props.project.start ||
      localEnd.value !== props.project.end ||
      localPublic.value !== props.project.public ||
      !isEqual(localOwners.value, props.project.authority?.owners || []) ||
      !isEqual(localEditors.value, props.project.authority?.editors || []) ||
      !isEqual(localViewers.value, props.project.authority?.viewers || []) ||
      !isEqual(localColorPalettes.value, originalColorPalettes) ||
      !isEqual(localLabels.value, originalLabels) ||
      !isEqual(localMilestones.value, originalMilestones) ||
      !isEqual(localTimeRanges.value, originalTimeRanges) ||
      localHistoryIntervalMinutes.value !== (props.project.attribute.historyIntervalMinutes || 0) ||
      localHistoryRetentionDays.value !== (props.project.attribute.historyRetentionDays || 7) ||
      localDisableRowReorder.value !== !!props.project.attribute.disableRowReorder ||
      localDisableCrossRowMove.value !== !!props.project.attribute.disableCrossRowMove ||
      localEnableProgress.value !== (props.project.attribute.enableProgress !== false) ||
      localShowTaskTemplates.value !== !!props.project.attribute.showTaskTemplates ||
      localAutoSchedule.value !== !!props.project.attribute.autoSchedule ||
      localAutoScheduleMode.value !== (props.project.attribute.autoScheduleMode || 'push-only') ||
      localAutoScheduleCalendarMode.value !== (props.project.attribute.autoScheduleCalendarMode || 'calendar') ||
      !isEqual(sortedLocalNonWorkingDays, originalNonWorkingDays) ||
      !isEqual(localNonWorkingDates.value, originalNonWorkingDates) ||
      localPreserveWorkingDaysOnDrag.value !== !!props.project.attribute.preserveWorkingDaysOnDrag ||
      localQuarterStartMonth.value !== ((props.project.attribute.quarterStartMonth as QuarterStartMonth) || 1) ||
      localAutoExtendCalendar.value !== !!props.project.attribute.autoExtendCalendar ||
      localSummaryTaskColor.value !== (props.project.attribute.summaryTaskColor || DEFAULT_SUMMARY_TASK_COLOR) ||
      (localGranularity.value === 'hourly' || localGranularity.value === 'daily'
        ? localSnapDurationMinutes.value !==
          (props.project.attribute.snapDurationMinutes ||
            (props.project.attribute.granularity === 'hourly' ? 60 : 1440))
        : false)
    )
  })

  const closeDialog = () => emit('update:modelValue', false)

  const close = () => confirmAndClose(hasChanges, closeDialog)

  const handleBeforeClose = (value: boolean) => {
    if (!value) {
      close()
    }
  }

  const _save = async () => {
    const { valid } = (await form.value?.validate()) ?? { valid: false }
    if (!valid) return

    // 月単位の場合、終了日をその月の末日に変換する
    const granularity = localGranularity.value || props.project?.attribute?.granularity || 'daily'
    const endValue =
      granularity === 'monthly' && localEnd.value
        ? (() => {
            const [year = 0, month = 1] = localEnd.value.split('-').map(Number)
            const lastDay = new Date(year, month, 0).getDate()
            return `${year}-${String(month).padStart(2, '0')}-${String(lastDay).padStart(2, '0')}`
          })()
        : localEnd.value

    const sortedNonWorkingDays = [...localNonWorkingDays.value].sort((a, b) => a - b)
    const normalizedNonWorkingDates: CustomNonWorkingDate[] = localNonWorkingDates.value
      .filter((d) => !!d.start)
      .map((d) => ({
        start: d.start,
        end: d.end || d.start,
        ...(d.name ? { name: d.name } : {}),
        ...(d.color ? { color: d.color } : {}),
      }))

    const normalizedTags = normalizeProjectTags(localTags.value)
    const normalizedTimeRanges: TimeRange[] = localTimeRanges.value
      .filter((tr) => !!tr.start && !!tr.end)
      .map((tr) => ({
        ...(tr.id ? { id: tr.id } : {}),
        name: tr.name,
        start: tr.start,
        end: tr.end,
        color: tr.color || '#3B82F6',
        ...(tr.borderStyle && tr.borderStyle !== 'dashed' ? { borderStyle: tr.borderStyle } : {}),
        ...(tr.pattern && tr.pattern !== 'none' ? { pattern: tr.pattern } : {}),
        ...(tr.labelPosition && tr.labelPosition !== 'header' ? { labelPosition: tr.labelPosition } : {}),
      }))

    const projectData: Partial<Project> = {
      name: localName.value,
      start: localStart.value,
      end: endValue,
      public: localPublic.value,
      attribute: {
        ...props.project?.attribute,
        description: localDescription.value,
        tags: normalizedTags.length > 0 ? normalizedTags : undefined,
        colorPalettes: localColorPalettes.value,
        labels: localLabels.value,
        milestones: localMilestones.value.length > 0 ? localMilestones.value : undefined,
        timeRanges: normalizedTimeRanges.length > 0 ? normalizedTimeRanges : undefined,
        historyIntervalMinutes: localHistoryIntervalMinutes.value || undefined,
        historyRetentionDays: localHistoryRetentionDays.value || undefined,
        disableRowReorder: localDisableRowReorder.value ? true : undefined,
        disableCrossRowMove: localDisableCrossRowMove.value ? true : undefined,
        enableProgress: localEnableProgress.value ? undefined : false,
        showTaskTemplates: localShowTaskTemplates.value ? true : undefined,
        autoSchedule: localAutoSchedule.value ? true : undefined,
        autoScheduleMode: localAutoScheduleMode.value !== 'push-only' ? localAutoScheduleMode.value : undefined,
        autoScheduleCalendarMode:
          localAutoScheduleCalendarMode.value !== 'calendar' ? localAutoScheduleCalendarMode.value : undefined,
        nonWorkingDays: !isEqual(sortedNonWorkingDays, DEFAULT_NON_WORKING_DAYS) ? sortedNonWorkingDays : undefined,
        nonWorkingDates: normalizedNonWorkingDates.length > 0 ? normalizedNonWorkingDates : undefined,
        preserveWorkingDaysOnDrag: localPreserveWorkingDaysOnDrag.value ? true : undefined,
        quarterStartMonth: localQuarterStartMonth.value !== 1 ? localQuarterStartMonth.value : undefined,
        autoExtendCalendar: localAutoExtendCalendar.value ? true : undefined,
        summaryTaskColor: localSummaryTaskColor.value || undefined,
        // granularity は新規作成時のみ設定（編集時は既存値を保持）
        ...(!isEdit.value ? { granularity: localGranularity.value } : {}),
        // snapDurationMinutes は hourly および daily モード時のみ保存
        ...(granularity === 'hourly' || granularity === 'daily'
          ? { snapDurationMinutes: localSnapDurationMinutes.value }
          : {}),
      },
      authority: {
        owners: localOwners.value,
        editors: localEditors.value,
        viewers: localViewers.value,
      },
    }
    if (isEdit.value && props.project && !props.isDuplicate) {
      projectData.id = props.project.id
    }

    // コラボレーター一覧をバックグラウンドで最新化
    userStore.fetchCollaborators().catch(() => {})

    emit('save', projectData, props.isDuplicate ? { clearProgress: localClearProgress.value } : undefined)

  }

  /** 連打防止: 最初のクリックのみ即実行、300ms以内の再クリックは無視 */
  const save = debounce(_save, 300, { leading: true, trailing: false })

  return {
    form,
    formValid,
    localName,
    localDescription,
    localTags,
    availableProjectTags,
    localStart,
    localEnd,
    localPublic,
    localOwners,
    localEditors,
    localViewers,
    localColorPalettes,
    localLabels,
    localHistoryIntervalMinutes,
    localMilestones,
    localTimeRanges,
    localHistoryRetentionDays,
    localGranularity,
    localSnapDurationMinutes,
    localDisableRowReorder,
    localDisableCrossRowMove,
    localEnableProgress,
    localShowTaskTemplates,
    localAutoSchedule,
    localAutoScheduleMode,
    localAutoScheduleCalendarMode,
    localNonWorkingDays,
    localNonWorkingDates,
    localPreserveWorkingDaysOnDrag,
    localQuarterStartMonth,
    localAutoExtendCalendar,
    localSummaryTaskColor,
    authorityHistoryUsers,
    projectUsers,
    title,
    localClearProgress,
    close,
    handleBeforeClose,
    save,
  }
}
