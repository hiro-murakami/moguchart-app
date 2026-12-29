<script setup lang="ts">
import { ref, watch, computed, nextTick } from 'vue'
import type {
  Project,
  ColorPalette,
  CustomNonWorkingDate,
  Label,
  Milestone,
  TimeRange,
  ProjectGranularity,
} from '@functions/types/shared'
import inputRules from '@/modules/inputRules'
import { granularityToInputType } from '@/modules/utils'
import { useProjectDetailDialog } from './composables/useProjectDetailDialog'
import ProjectMembersTable from './ProjectMembersTable.vue'
import NonWorkingDateInput from './common/NonWorkingDateInput.vue'
import TimeRangeInput from './common/TimeRangeInput.vue'
import ProjectTagInput from './common/ProjectTagInput.vue'
import dayjs from 'dayjs'

const props = defineProps<{
  modelValue: boolean
  project?: Project | null
  saving?: boolean
  initialGranularity?: ProjectGranularity
  isDuplicate?: boolean
}>()

const emit = defineEmits<{
  (e: 'update:modelValue', value: boolean): void
  (e: 'save', project: Partial<Project>, options?: { clearProgress?: boolean }): void
  (e: 'open-slide-schedule'): void
}>()

const {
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
  localMilestones,
  localTimeRanges,
  localHistoryIntervalMinutes,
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
} = useProjectDetailDialog(props, emit)

const openSlideSchedule = () => {
  emit('open-slide-schedule')
}

const projectTagInputRef = ref<InstanceType<typeof ProjectTagInput> | null>(null)

const handleSave = () => {
  const committed = projectTagInputRef.value?.commitPendingInput() ?? true
  if (!committed) return
  save()
}

const autoScheduleModeOptions = [
  { title: '押し出しのみ（逆転時のみ後ろへ移動）', value: 'push-only' as const },
  { title: '厳密追従（前後の移動に常に追従）', value: 'strict' as const },
]

const autoScheduleCalendarModeOptions = [
  { title: 'カレンダー通り（定休日・祝日を含める）', value: 'calendar' as const },
  { title: '営業日ベース（定休日を除外）', value: 'weekends' as const },
  { title: '営業日ベース（定休日・祝日を除外）', value: 'weekends-holidays' as const },
]

const weekdayOptions = [
  { label: '日', value: 0 },
  { label: '月', value: 1 },
  { label: '火', value: 2 },
  { label: '水', value: 3 },
  { label: '木', value: 4 },
  { label: '金', value: 5 },
  { label: '土', value: 6 },
]

const historyIntervalOptions = [
  { title: 'なし', value: 0 },
  { title: '5分', value: 5 },
  { title: '15分', value: 15 },
  { title: '30分', value: 30 },
  { title: '1時間', value: 60 },
  { title: '3時間', value: 180 },
  { title: '6時間', value: 360 },
  { title: '12時間', value: 720 },
  { title: '24時間', value: 1440 },
]

const historyRetentionOptions = [
  { title: 'なし（無期限）', value: 0 },
  { title: '7日', value: 7 },
  { title: '14日', value: 14 },
  { title: '30日', value: 30 },
  { title: '60日', value: 60 },
  { title: '90日', value: 90 },
]

const quarterStartMonthOptions = [
  { title: '1月（暦年：1〜3月がQ1）', value: 1 },
  { title: '2月', value: 2 },
  { title: '3月', value: 3 },
  { title: '4月（日本会計年度：4〜6月がQ1）', value: 4 },
  { title: '5月', value: 5 },
  { title: '6月', value: 6 },
  { title: '7月', value: 7 },
  { title: '8月', value: 8 },
  { title: '9月', value: 9 },
  { title: '10月（米国会計年度：10〜12月がQ1）', value: 10 },
  { title: '11月', value: 11 },
  { title: '12月', value: 12 },
]

const tab = ref<
  'general' | 'permissions' | 'editOptions' | 'scheduling' | 'colorPalettes' | 'labels' | 'milestones' | 'timeRanges'
>('general')
const expandedPaletteIndex = ref<number | null>(null)
const expandedLabelIndex = ref<number | null>(null)
const expandedMilestoneIndex = ref<number | null>(null)
const expandedTimeRangeIndex = ref<number | null>(null)
const expandedNonWorkingDateIndex = ref<number | null>(null)
const palettesContainer = ref<HTMLElement | null>(null)
const labelsContainer = ref<HTMLElement | null>(null)
const milestonesContainer = ref<HTMLElement | null>(null)
const timeRangesContainer = ref<HTMLElement | null>(null)
const nonWorkingDatesContainer = ref<HTMLElement | null>(null)

const scrollToBottom = async (container: HTMLElement | null) => {
  await nextTick()
  setTimeout(() => {
    if (container) {
      container.scrollTo({ top: container.scrollHeight, behavior: 'smooth' })
    }
  }, 50)
}

const addPalette = () => {
  localColorPalettes.value.push({ color: '#000000', backgroundColor: '#ffffff' })
  expandedPaletteIndex.value = localColorPalettes.value.length - 1
  scrollToBottom(palettesContainer.value)
}

const addLabel = () => {
  localLabels.value.push({ name: 'New Label', color: '#cccccc' })
  expandedLabelIndex.value = localLabels.value.length - 1
  scrollToBottom(labelsContainer.value)
}

const addMilestone = () => {
  localMilestones.value.push({ name: '', datetime: '', color: '#FF0000' })
  expandedMilestoneIndex.value = localMilestones.value.length - 1
  scrollToBottom(milestonesContainer.value)
}

const addTimeRange = () => {
  localTimeRanges.value.push({
    id: typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function' ? crypto.randomUUID() : `tr-${Date.now()}`,
    name: '',
    start: '',
    end: '',
    color: '#3B82F6',
    borderStyle: 'dashed',
    pattern: 'none',
    labelPosition: 'header',
  })
  expandedTimeRangeIndex.value = localTimeRanges.value.length - 1
  scrollToBottom(timeRangesContainer.value)
}

const addNonWorkingDate = () => {
  localNonWorkingDates.value.push({ start: '', end: '' })
  expandedNonWorkingDateIndex.value = localNonWorkingDates.value.length - 1
  scrollToBottom(nonWorkingDatesContainer.value)
}

const dateInputType = computed(() => granularityToInputType(localGranularity.value))

const dateDurationRules = computed(() => {
  return [
    (val: string) => {
      if (!localStart.value || !localEnd.value) return true
      const start = dayjs(localStart.value)
      const end = dayjs(localEnd.value)

      if (localGranularity.value === 'hourly') {
        if (end.isAfter(start.add(10, 'day'))) {
          return '期間は10日以内に設定してください'
        }
      } else if (localGranularity.value === 'daily') {
        if (end.isAfter(start.add(24, 'month'))) {
          return '期間は24ヶ月以内に設定してください'
        }
      } else if (localGranularity.value === 'monthly') {
        if (end.isAfter(start.add(100, 'year'))) {
          return '期間は100年以内に設定してください'
        }
      }
      return true
    },
  ]
})

watch(
  () => props.modelValue,
  (newValue) => {
    if (newValue) {
      tab.value = 'general'
      expandedPaletteIndex.value = null
      expandedLabelIndex.value = null
      expandedMilestoneIndex.value = null
      expandedTimeRangeIndex.value = null
      expandedNonWorkingDateIndex.value = null
    }
  },
)
</script>

<template>
  <v-dialog :model-value="modelValue" @update:model-value="handleBeforeClose" max-width="950px" scrollable>
    <v-card v-draggable-dialog>
      <v-card-title class="pa-8 pb-0">{{ title }}</v-card-title>
      <v-card-text class="px-8 py-4">
        <v-form ref="form" v-model="formValid">
          <v-row>
            <v-col cols="3">
              <v-tabs v-model="tab" direction="vertical" color="primary">
                <v-tab value="general">
                  <v-icon start> mdi-account </v-icon>
                  一般
                </v-tab>
                <v-tab value="editOptions">
                  <v-icon start> mdi-cog </v-icon>
                  編集オプション
                </v-tab>
                <v-tab value="scheduling">
                  <v-icon start> mdi-calendar-clock </v-icon>
                  スケジューリング
                </v-tab>
                <v-tab value="permissions">
                  <v-icon start> mdi-lock </v-icon>
                  権限
                </v-tab>
                <v-tab value="colorPalettes">
                  <v-icon start> mdi-palette </v-icon>
                  カラーパレット
                </v-tab>
                <v-tab value="labels">
                  <v-icon start> mdi-label </v-icon>
                  ラベル
                </v-tab>
                <v-tab value="milestones">
                  <v-icon start> mdi-flag </v-icon>
                  マイルストーン
                </v-tab>
                <v-tab value="timeRanges">
                  <v-icon start> mdi-calendar-range </v-icon>
                  期間ハイライト
                </v-tab>
              </v-tabs>
            </v-col>
            <v-col cols="9">
              <v-window v-model="tab" style="min-height: 600px">
                <v-window-item value="general">
                  <v-row density="compact" class="pt-2">
                    <!-- モード（作成後変更不可） -->
                    <v-col cols="12" class="mb-4 d-flex">
                      <div class="text-caption text-medium-emphasis mr-4 d-flex align-center">
                        <span class="mr-2">モード</span>
                        <HelpText text="モードは作成後に変更できません" />
                      </div>
                      <v-chip
                        :prepend-icon="
                          localGranularity === 'monthly'
                            ? 'mdi-calendar-month'
                            : localGranularity === 'hourly'
                              ? 'mdi-clock-outline'
                              : 'mdi-calendar-today'
                        "
                        variant="tonal"
                      >
                        {{
                          localGranularity === 'monthly'
                            ? '月単位'
                            : localGranularity === 'hourly'
                              ? '時間単位'
                              : '日単位'
                        }}
                      </v-chip>
                    </v-col>
                    <v-col cols="12">
                      <v-text-field
                        v-model="localName"
                        label="プロジェクト名"
                        :rules="[inputRules.required, inputRules.within(191)]"
                        autofocus
                        density="compact"
                        variant="outlined"
                        hide-details="auto"
                        autocomplete="off"
                        class="mb-3"
                      />
                    </v-col>
                    <v-col cols="12">
                      <v-textarea
                        v-model="localDescription"
                        label="説明"
                        auto-grow
                        density="compact"
                        variant="outlined"
                        hide-details="auto"
                        :rules="[inputRules.within(1024)]"
                        class="mb-3"
                      />
                    </v-col>
                    <v-col cols="12" class="mb-3">
                      <div class="d-flex align-center mb-1">
                        <span class="text-caption text-medium-emphasis mr-2">タグ</span>
                        <HelpText
                          text="プロジェクト一覧での分類や絞り込みに使うタグを設定します。複数設定でき、閲覧者にも表示されます（付与したタグをクリックすると色を変更できます）"
                        />
                      </div>
                      <ProjectTagInput
                        ref="projectTagInputRef"
                        v-model="localTags"
                        :available-tags="availableProjectTags"
                      />
                    </v-col>
                    <v-col :cols="dateInputType === 'datetime-local' ? 12 : 6" sm="6">
                      <DateInput
                        v-model="localStart"
                        :type="dateInputType"
                        label-daily="開始日"
                        label-monthly="開始月"
                        label-datetime="開始日時"
                        :compare-target="localEnd"
                        compare-rule="before"
                        :custom-rules="dateDurationRules"
                        hide-details="auto"
                        class="mb-3"
                      />
                    </v-col>
                    <v-col :cols="dateInputType === 'datetime-local' ? 12 : 6" sm="6">
                      <DateInput
                        v-model="localEnd"
                        :type="dateInputType"
                        label-daily="終了日"
                        label-monthly="終了月"
                        label-datetime="終了日時"
                        :compare-target="localStart"
                        compare-rule="after"
                        :custom-rules="dateDurationRules"
                        :hide-details="isDuplicate ? false : 'auto'"
                        :hint="isDuplicate ? '開始日の変更に連動して自動調整されます' : undefined"
                        :persistent-hint="isDuplicate"
                        :disabled="isDuplicate"
                        class="mb-3"
                      />
                    </v-col>
                    <v-col v-if="isDuplicate" cols="12" class="py-0">
                      <v-checkbox
                        v-model="localClearProgress"
                        label="進捗率をクリアする"
                        density="compact"
                        hide-details
                        class="mb-3"
                      />
                    </v-col>
                    <v-col v-if="props.project && !isDuplicate" cols="12" class="py-0 mt-n2">
                      <v-btn
                        variant="text"
                        prepend-icon="mdi-calendar-arrow-right"
                        color="primary"
                        size="small"
                        @click="openSlideSchedule"
                      >
                        期間スライド
                      </v-btn>
                    </v-col>
                    <!-- hourly および daily モード時のスナップ単位設定 -->
                    <v-col v-if="localGranularity === 'hourly' || localGranularity === 'daily'" cols="12" class="mb-5">
                      <SnapDurationInput v-model="localSnapDurationMinutes" :granularity="localGranularity" />
                    </v-col>
                    <!-- daily および monthly モード時の会計年度開始月設定（四半期ヘッダー用） -->
                    <v-col v-if="localGranularity !== 'hourly'" cols="6" class="mb-2">
                      <v-select
                        v-model="localQuarterStartMonth"
                        :items="quarterStartMonthOptions"
                        label="会計年度の開始月（四半期表示用）"
                        density="compact"
                        variant="outlined"
                        hide-details="auto"
                        class="mb-2 mr-3"
                      >
                        <template v-slot:append>
                          <HelpText
                            text="表示設定で「四半期（Q1〜Q4）を表示」をONにした際、どの月から第1四半期（Q1）を開始するかを設定します"
                          />
                        </template>
                      </v-select>
                    </v-col>
                    <v-col cols="12" class="mb-4">
                      <v-checkbox v-model="localPublic" density="compact" hide-details>
                        <template v-slot:label>
                          <span class="mr-2">一般公開</span>
                          <HelpText text="ONにすると全てのユーザーが参照できるようになります" />
                        </template>
                      </v-checkbox>
                    </v-col>
                    <v-col cols="4">
                      <v-select
                        v-model="localHistoryIntervalMinutes"
                        :items="historyIntervalOptions"
                        label="変更履歴の自動保存"
                        density="compact"
                        variant="outlined"
                        hide-details="auto"
                        class="mb-3 mr-3"
                      >
                        <template v-slot:append>
                          <HelpText
                            text="設定した間隔が経過した後にガントチャートを変更すると、変更前の状態を自動的にスナップショットとして保存します"
                          />
                        </template>
                      </v-select>
                    </v-col>
                    <v-col cols="5">
                      <v-select
                        v-model="localHistoryRetentionDays"
                        :items="historyRetentionOptions"
                        label="自動履歴の保持期間"
                        density="compact"
                        variant="outlined"
                        hide-details="auto"
                        :disabled="!localHistoryIntervalMinutes"
                        class="mb-3 mr-3"
                      >
                        <template v-slot:append>
                          <HelpText
                            text="自動保存されたスナップショットを指定した日数後に自動削除します。なし（無期限）の場合は削除されません"
                          />
                        </template>
                      </v-select>
                    </v-col>
                  </v-row>
                </v-window-item>
                <v-window-item value="editOptions">
                  <v-row density="compact" class="pt-2">
                    <v-col cols="12" class="mb-2">
                      <v-checkbox v-model="localEnableProgress" density="compact" hide-details>
                        <template v-slot:label>
                          <span class="mr-2">進捗率管理を行う</span>
                          <HelpText
                            text="ONにするとタスクバーに進捗バーや進捗ラベルが表示され、進捗率のドラッグ編集が可能になります"
                          />
                        </template>
                      </v-checkbox>
                    </v-col>
                    <v-col cols="12" class="mb-2">
                      <v-checkbox v-model="localShowTaskTemplates" density="compact" hide-details>
                        <template v-slot:label>
                          <span class="mr-2">タスクテンプレートを表示する</span>
                          <HelpText
                            text="ONにすると画面右側にタスクテンプレートサイドバーが表示され、テンプレートからドラッグ＆ドロップでタスクを配置できます"
                          />
                        </template>
                      </v-checkbox>
                    </v-col>
                    <v-col cols="12" class="mb-2">
                      <v-checkbox v-model="localDisableRowReorder" density="compact" hide-details>
                        <template v-slot:label>
                          <span class="mr-2">行の入れ替えを禁止する</span>
                          <HelpText text="ONにするとドラッグ＆ドロップによる行の並び替えができなくなります" />
                        </template>
                      </v-checkbox>
                    </v-col>
                    <v-col cols="12" class="mb-2">
                      <v-checkbox v-model="localDisableCrossRowMove" density="compact" hide-details>
                        <template v-slot:label>
                          <span class="mr-2">タスクの移動を横方向に限定する</span>
                          <HelpText text="ONにするとタスクを別の行へドラッグ移動できなくなります" />
                        </template>
                      </v-checkbox>
                    </v-col>
                    <v-col cols="12" class="mb-2">
                      <v-checkbox v-model="localAutoExtendCalendar" density="compact" hide-details>
                        <template v-slot:label>
                          <span class="mr-2">カレンダー端へのタスク移動時にプロジェクト期間を自動拡張する</span>
                          <HelpText
                            text="ONにすると、タスクをカレンダーの左右端へドラッグ移動・リサイズまたは日付編集した際に、プロジェクトの開始日・終了日を自動的に拡張します"
                          />
                        </template>
                      </v-checkbox>
                    </v-col>
                    <v-col cols="5" class="mb-2">
                      <div class="d-flex align-center">
                        <v-color-input
                          class="mr-2"
                          v-model="localSummaryTaskColor"
                          color-pip
                          label="サマリータスクの既定色"
                          variant="outlined"
                          pip-variant="flat"
                          density="compact"
                          hide-details="auto"
                          pip-location="prepend-inner"
                          show-swatches
                          clearable
                        />
                        <HelpText
                          text="WBS親行に自動計算されるサマリータスク（集計バー）の既定色を設定します。行ごとに個別色を設定することも可能です"
                        />
                      </div>
                    </v-col>
                  </v-row>
                </v-window-item>
                <v-window-item value="scheduling">
                  <v-row density="compact" class="pt-2">
                    <v-col cols="12" class="mb-2">
                      <v-checkbox v-model="localAutoSchedule" density="compact" hide-details>
                        <template v-slot:label>
                          <span class="mr-2">自動スケジューリングを行う</span>
                          <HelpText
                            text="ONにすると、接続線で結ばれた先行タスクの日時変更や接続線追加時に、後続タスクの日程を自動的に連動して移動します"
                          />
                        </template>
                      </v-checkbox>
                    </v-col>
                    <v-col cols="8" class="mb-4 pl-8">
                      <v-select
                        v-model="localAutoScheduleMode"
                        :items="autoScheduleModeOptions"
                        label="自動スケジューリングの連動モード"
                        density="compact"
                        variant="outlined"
                        hide-details="auto"
                      >
                        <template v-slot:append>
                          <HelpText
                            text="「押し出しのみ」は先行タスクと日程が逆転する場合のみ後続タスクを後ろへ押し出します。「厳密追従」は先行タスクの移動に合わせて後続タスクを前倒しも含めて常に追従させます"
                          />
                        </template>
                      </v-select>
                    </v-col>
                    <v-col v-if="localGranularity !== 'monthly'" cols="8" class="mb-2">
                      <v-select
                        v-model="localAutoScheduleCalendarMode"
                        :items="autoScheduleCalendarModeOptions"
                        label="スケジューリングの稼働日設定"
                        density="compact"
                        variant="outlined"
                        hide-details="auto"
                      >
                        <template v-slot:append>
                          <HelpText
                            text="自動スケジューリング、手動スケジューリング、および稼働日数の算出時に、非営業日（定休日・祝日）を除外するかどうかを設定します"
                          />
                        </template>
                      </v-select>
                    </v-col>
                    <v-col
                      v-if="localGranularity !== 'monthly' && localAutoScheduleCalendarMode !== 'calendar'"
                      cols="12"
                      class="mb-2 pl-4"
                    >
                      <v-checkbox v-model="localPreserveWorkingDaysOnDrag" density="compact" hide-details>
                        <template v-slot:label>
                          <span class="mr-2">ドラッグ移動時に稼働日数を維持する</span>
                          <HelpText
                            text="ONにすると、タスクをドラッグ移動して非営業日（定休日・祝日）を跨いだ際に、稼働日数が変わらないよう終了日を自動調整します"
                          />
                        </template>
                      </v-checkbox>
                    </v-col>
                    <v-col
                      v-if="localGranularity !== 'monthly' && localAutoScheduleCalendarMode !== 'calendar'"
                      cols="12"
                      class="mb-2 pl-4"
                    >
                      <div class="d-flex align-center mb-1">
                        <span class="text-caption text-medium-emphasis mr-2">非営業日（定休日）とする曜日</span>
                        <HelpText text="稼働日計算やスケジューリング時に非営業日として除外する曜日を選択します" />
                      </div>
                      <v-chip-group v-model="localNonWorkingDays" multiple color="primary" column>
                        <v-chip
                          v-for="day in weekdayOptions"
                          :key="day.value"
                          :value="day.value"
                          filter
                          variant="outlined"
                          size="small"
                        >
                          {{ day.label }}
                        </v-chip>
                      </v-chip-group>
                    </v-col>
                    <v-col
                      v-if="localGranularity !== 'monthly' && localAutoScheduleCalendarMode !== 'calendar'"
                      cols="12"
                      class="mb-2 pl-4"
                    >
                      <div class="d-flex align-center mb-1">
                        <span class="text-caption text-medium-emphasis mr-2">カスタム定休日（特定日・期間）</span>
                        <HelpText
                          text="夏季休暇・年末年始・計画メンテナンス日など、特定の日付や期間を非営業日として登録します。カレンダー上の背景色にも反映されます"
                        />
                        <v-btn
                          variant="text"
                          prepend-icon="mdi-plus"
                          color="primary"
                          size="small"
                          class="ml-2"
                          @click="addNonWorkingDate"
                        >
                          カスタム定休日追加
                        </v-btn>
                      </div>
                      <div
                        v-if="localNonWorkingDates.length > 0"
                        ref="nonWorkingDatesContainer"
                        style="max-height: 280px; overflow-y: auto; overflow-x: hidden"
                        class="pr-2"
                      >
                        <v-row density="compact">
                          <v-col v-for="(item, i) in localNonWorkingDates" :key="i" cols="12">
                            <NonWorkingDateInput
                              :model-value="item"
                              :expanded="expandedNonWorkingDateIndex === i"
                              @update:expanded="(val: boolean) => (expandedNonWorkingDateIndex = val ? i : null)"
                              @update:model-value="(val: CustomNonWorkingDate) => (localNonWorkingDates[i] = val)"
                              @delete="
                                () => {
                                  localNonWorkingDates.splice(i, 1)
                                  if (expandedNonWorkingDateIndex === i) expandedNonWorkingDateIndex = null
                                }
                              "
                            />
                          </v-col>
                        </v-row>
                      </div>
                    </v-col>
                  </v-row>
                </v-window-item>
                <v-window-item value="permissions">
                  <v-row density="compact" class="pt-2">
                    <v-col cols="12">
                      <ProjectMembersTable
                        v-model:owners="localOwners"
                        v-model:editors="localEditors"
                        v-model:viewers="localViewers"
                        :users="projectUsers"
                      />
                    </v-col>
                  </v-row>
                </v-window-item>

                <v-window-item value="colorPalettes">
                  <v-row density="compact">
                    <v-col cols="12">
                      <v-btn variant="text" prepend-icon="mdi-plus" color="primary" @click="addPalette">
                        パレット追加
                      </v-btn>
                    </v-col>
                  </v-row>
                  <div
                    ref="palettesContainer"
                    style="max-height: 560px; overflow-y: auto; overflow-x: hidden"
                    class="pr-2"
                  >
                    <v-row density="compact">
                      <v-col v-for="(palette, i) in localColorPalettes" :key="i" cols="12">
                        <ColorPaletteInput
                          :model-value="palette"
                          :expanded="expandedPaletteIndex === i"
                          @update:expanded="(val: boolean) => (expandedPaletteIndex = val ? i : null)"
                          @update:model-value="(val: ColorPalette) => (localColorPalettes[i] = val)"
                          @delete="
                            () => {
                              localColorPalettes.splice(i, 1)
                              if (expandedPaletteIndex === i) expandedPaletteIndex = null
                            }
                          "
                        />
                      </v-col>
                    </v-row>
                  </div>
                </v-window-item>
                <v-window-item value="labels">
                  <v-row density="compact">
                    <v-col cols="12">
                      <v-btn variant="text" prepend-icon="mdi-plus" color="primary" @click="addLabel">
                        ラベル追加
                      </v-btn>
                    </v-col>
                  </v-row>
                  <div
                    ref="labelsContainer"
                    style="max-height: 560px; overflow-y: auto; overflow-x: hidden"
                    class="pr-2"
                  >
                    <v-row density="compact">
                      <v-col v-for="(label, i) in localLabels" :key="i" cols="12">
                        <LabelInput
                          :model-value="label"
                          :expanded="expandedLabelIndex === i"
                          @update:expanded="(val: boolean) => (expandedLabelIndex = val ? i : null)"
                          @update:model-value="(val: Label) => (localLabels[i] = val)"
                          @delete="
                            () => {
                              localLabels.splice(i, 1)
                              if (expandedLabelIndex === i) expandedLabelIndex = null
                            }
                          "
                        />
                      </v-col>
                    </v-row>
                  </div>
                </v-window-item>
                <v-window-item value="milestones">
                  <v-row density="compact">
                    <v-col cols="12">
                      <v-btn variant="text" prepend-icon="mdi-plus" color="primary" @click="addMilestone">
                        マイルストーン追加
                      </v-btn>
                    </v-col>
                  </v-row>
                  <div
                    ref="milestonesContainer"
                    style="max-height: 560px; overflow-y: auto; overflow-x: hidden"
                    class="pr-2"
                  >
                    <v-row density="compact">
                      <v-col v-for="(milestone, i) in localMilestones" :key="i" cols="12">
                        <MilestoneInput
                          :model-value="milestone"
                          :expanded="expandedMilestoneIndex === i"
                          @update:expanded="(val: boolean) => (expandedMilestoneIndex = val ? i : null)"
                          @update:model-value="(val: Milestone) => (localMilestones[i] = val)"
                          @delete="
                            () => {
                              localMilestones.splice(i, 1)
                              if (expandedMilestoneIndex === i) expandedMilestoneIndex = null
                            }
                          "
                        />
                      </v-col>
                    </v-row>
                  </div>
                </v-window-item>
                <v-window-item value="timeRanges">
                  <v-row density="compact">
                    <v-col cols="12" class="d-flex align-center justify-space-between">
                      <v-btn variant="text" prepend-icon="mdi-plus" color="primary" @click="addTimeRange">
                        期間ハイライト追加
                      </v-btn>
                      <span class="text-caption text-medium-emphasis">
                        スプリント・テスト期間・リリースフリーズ等を帯表示します
                      </span>
                    </v-col>
                  </v-row>
                  <div
                    ref="timeRangesContainer"
                    style="max-height: 560px; overflow-y: auto; overflow-x: hidden"
                    class="pr-2"
                  >
                    <v-row density="compact">
                      <v-col v-for="(timeRange, i) in localTimeRanges" :key="timeRange.id || i" cols="12">
                        <TimeRangeInput
                          :model-value="timeRange"
                          :granularity="localGranularity"
                          :expanded="expandedTimeRangeIndex === i"
                          @update:expanded="(val: boolean) => (expandedTimeRangeIndex = val ? i : null)"
                          @update:model-value="(val: TimeRange) => (localTimeRanges[i] = val)"
                          @delete="
                            () => {
                              localTimeRanges.splice(i, 1)
                              if (expandedTimeRangeIndex === i) expandedTimeRangeIndex = null
                            }
                          "
                        />
                      </v-col>
                    </v-row>
                  </div>
                </v-window-item>
              </v-window>
            </v-col>
          </v-row>
        </v-form>
      </v-card-text>
      <v-card-actions class="pa-8 pt-0">
        <v-spacer></v-spacer>
        <v-btn color="grey-darken-1" variant="text" :disabled="props.saving" @click="close"> キャンセル </v-btn>
        <v-btn
          color="primary"
          variant="flat"
          :loading="props.saving"
          :disabled="props.saving"
          @click="handleSave"
          class="ml-2"
        >
          OK
        </v-btn>
      </v-card-actions>
    </v-card>
  </v-dialog>
</template>
