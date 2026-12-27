<script setup lang="ts">
import { computed, inject, ref, type Ref } from 'vue'
import { useUserStore } from '@/stores/useUserStore'
import { CALENDAR_WIDTH_PRESETS, ZOOM_PERCENT, DEFAULT_BAR_HEIGHT } from '@/modules/constants'
import { DEFAULT_GRID_COLUMNS } from '@/modules/displaySettings'
import type { BarLabelPosition, FloatDisplayMode, User } from '@functions/types/shared'
import themeDarkImg from '@/assets/theme-dark.png'
import themeLightImg from '@/assets/theme-light.png'
import themeSystemImg from '@/assets/theme-system.png'

const props = defineProps<{
  showHiddenRows: boolean
  showCurrentTimeLine: boolean
  showQuarters?: boolean
  showCriticalPath: boolean
  showSummaryTasks: boolean
  showDeadlines?: boolean
  showTimeRanges?: boolean
  showProgressLine?: boolean
  progressLineBaseDate?: string
  showFloat?: boolean
  floatMode?: FloatDisplayMode
  showFloatLabel?: boolean
  showMinimap: boolean
  minimapOpacity?: number
  barShadowLevel: 'none' | 'small' | 'medium' | 'large'
  barLabelPosition?: BarLabelPosition
  readonlyMode?: boolean
  canEdit?: boolean
  zoomPercent?: number
  pxPerDay?: number
  basePxPerDay?: number
  pxPerMonth?: number
  basePxPerMonth?: number
  pxPerHour?: number
  basePxPerHour?: number
  barHeight: number
  baseBarHeight?: number
  granularity?: 'daily' | 'monthly' | 'hourly'
  gridEnabled?: boolean
  gridEditable?: boolean
  gridShowFooter?: boolean
  gridColumns?: string[]
  enableProgress?: boolean
  enableWorkingDays?: boolean
  isOwner?: boolean
  hasProjectDefault?: boolean
  canResetToDefault?: boolean
  savingDefault?: boolean
  buttonClass?: string
}>()

const emit = defineEmits<{
  'update:showHiddenRows': [value: boolean]
  'update:showCurrentTimeLine': [value: boolean]
  'update:showQuarters': [value: boolean]
  'update:showCriticalPath': [value: boolean]
  'update:showSummaryTasks': [value: boolean]
  'update:showDeadlines': [value: boolean]
  'update:showTimeRanges': [value: boolean]
  'update:showProgressLine': [value: boolean]
  'update:progressLineBaseDate': [value: string]
  'update:showFloat': [value: boolean]
  'update:floatMode': [value: FloatDisplayMode]
  'update:showFloatLabel': [value: boolean]
  'update:showMinimap': [value: boolean]
  'update:minimapOpacity': [value: number]
  'update:barShadowLevel': [value: 'none' | 'small' | 'medium' | 'large']
  'update:barLabelPosition': [value: BarLabelPosition]
  'update:readonlyMode': [value: boolean]
  'update:zoomPercent': [value: number]
  'update:pxPerDay': [value: number]
  'update:basePxPerDay': [value: number]
  'update:pxPerMonth': [value: number]
  'update:basePxPerMonth': [value: number]
  'update:pxPerHour': [value: number]
  'update:basePxPerHour': [value: number]
  'update:barHeight': [value: number]
  'update:baseBarHeight': [value: number]
  'update:gridEnabled': [value: boolean]
  'update:gridEditable': [value: boolean]
  'update:gridShowFooter': [value: boolean]
  'update:gridColumns': [value: string[]]
  'save-as-project-default': []
  'clear-project-default': []
  'reset-to-default': []
}>()

type SettingsTab = 'display' | 'panels' | 'appearance'
const activeTab = ref<SettingsTab>('display')

const activeAnalysisCount = computed(() => {
  let count = 0
  if (props.showCriticalPath) count++
  if (props.enableProgress !== false && props.showProgressLine) count++
  if (props.showFloat) count++
  return count
})

const activePanelCount = computed(() => {
  let count = 0
  if (props.gridEnabled) count++
  if (props.showMinimap) count++
  if (props.canEdit && props.readonlyMode) count++
  return count
})

const selectableGridColumns = computed(() => {
  const g = props.granularity || 'daily'
  const startLabel = g === 'monthly' ? '開始月' : g === 'hourly' ? '開始日時' : '開始日'
  const endLabel = g === 'monthly' ? '終了月' : g === 'hourly' ? '終了日時' : '終了日'
  const cols = [
    { id: 'wbs', label: 'WBS' },
    { id: 'assignees', label: '担当者' },
    { id: 'startDate', label: startLabel },
    { id: 'endDate', label: endLabel },
    { id: 'deadline', label: '期限' },
    { id: 'duration', label: '期間' },
  ]
  if (props.enableWorkingDays) {
    cols.push({ id: 'workingDays', label: '稼働日' })
  }
  if (props.enableProgress !== false) {
    cols.push({ id: 'progress', label: '進捗' })
  }
  cols.push({ id: 'totalFloat', label: '全余裕' })
  cols.push({ id: 'freeFloat', label: '自由余裕' })
  return cols
})

const isGridColumnSelected = (colId: string): boolean => {
  const current = props.gridColumns ?? DEFAULT_GRID_COLUMNS
  return current.includes(colId)
}

const toggleGridColumn = (colId: string) => {
  const current = props.gridColumns ? [...props.gridColumns] : [...DEFAULT_GRID_COLUMNS]
  const next = current.includes(colId)
    ? current.filter((id) => id !== colId)
    : [...current, colId]
  if (!next.includes('name')) {
    next.unshift('name')
  }
  emit('update:gridColumns', next)
}

// --- Chrome風 ズームステップ設定 ---
const CHROME_ZOOM_LEVELS = [50, 67, 75, 80, 90, 100, 110, 125, 150, 175, 200]

const handleZoomIn = () => {
  const current = props.zoomPercent ?? 100
  const next = CHROME_ZOOM_LEVELS.find((v) => v > current) ?? ZOOM_PERCENT.max
  emit('update:zoomPercent', Math.min(ZOOM_PERCENT.max, next))
}

const handleZoomOut = () => {
  const current = props.zoomPercent ?? 100
  const prev = [...CHROME_ZOOM_LEVELS].reverse().find((v) => v < current) ?? ZOOM_PERCENT.min
  emit('update:zoomPercent', Math.max(ZOOM_PERCENT.min, prev))
}

// --- ミニマップ不透明度設定 ---
const MINIMAP_OPACITY_LEVELS = [0.2, 0.3, 0.4, 0.5, 0.6, 0.7, 0.8, 0.9, 1]

const handleMinimapOpacityIncrease = () => {
  const current = props.minimapOpacity ?? 1
  const next = MINIMAP_OPACITY_LEVELS.find((v) => v > current + 0.001) ?? 1
  emit('update:minimapOpacity', next)
}

const handleMinimapOpacityDecrease = () => {
  const current = props.minimapOpacity ?? 1
  const prev = [...MINIMAP_OPACITY_LEVELS].reverse().find((v) => v < current - 0.001) ?? 0.2
  emit('update:minimapOpacity', prev)
}

const isMac = typeof navigator !== 'undefined' && /Mac|iPhone|iPod|iPad/i.test(navigator.platform || navigator.userAgent)
const resetShortcutText = isMac ? '⌘0' : 'Ctrl+0'

// --- カレンダーの横幅 ---
const currentGranularity = computed(() => props.granularity || 'daily')

const calendarPresets = computed(() => {
  if (currentGranularity.value === 'monthly') return CALENDAR_WIDTH_PRESETS.monthly
  if (currentGranularity.value === 'hourly') return CALENDAR_WIDTH_PRESETS.hourly
  return CALENDAR_WIDTH_PRESETS.daily
})

const currentBaseCalendarWidth = computed(() => {
  if (currentGranularity.value === 'monthly') {
    return props.basePxPerMonth ?? props.pxPerMonth ?? 40
  }
  if (currentGranularity.value === 'hourly') {
    return props.basePxPerHour ?? props.pxPerHour ?? 140
  }
  return props.basePxPerDay ?? props.pxPerDay ?? 28
})

const handleCalendarWidthChange = (val: number | null) => {
  if (val == null) return
  if (currentGranularity.value === 'monthly') {
    emit('update:basePxPerMonth', val)
  } else if (currentGranularity.value === 'hourly') {
    emit('update:basePxPerHour', val)
  } else {
    emit('update:basePxPerDay', val)
  }
}

const selectedCalendarWidth = computed<number>({
  get: () => {
    const current = currentBaseCalendarWidth.value
    const presets = calendarPresets.value
    const found = presets.find((p) => p.value === current)
    if (found) return current
    let closest: number = presets[2]?.value ?? 28
    let minDiff = Infinity
    presets.forEach((p) => {
      const diff = Math.abs(p.value - current)
      if (diff < minDiff) {
        minDiff = diff
        closest = p.value
      }
    })
    return closest
  },
  set: (val: number | null) => {
    if (val != null) handleCalendarWidthChange(val)
  },
})

// --- バーの高さ ---
const BAR_HEIGHT_PRESETS = [
  { label: '極小', value: 24 },
  { label: '小', value: 38 },
  { label: '中', value: 52 },
  { label: '大', value: 66 },
  { label: '特大', value: 80 },
] as const

const currentBaseBarHeight = computed(() => props.baseBarHeight ?? props.barHeight ?? DEFAULT_BAR_HEIGHT)

const selectedBarHeight = computed<number>({
  get: () => {
    const current = currentBaseBarHeight.value
    const found = BAR_HEIGHT_PRESETS.find((p) => p.value === current)
    if (found) return current
    return 38
  },
  set: (val: number | null) => {
    if (val != null) {
      emit('update:baseBarHeight', val)
      emit('update:barHeight', val)
    }
  },
})

// --- バーの影 ---
const BAR_SHADOW_PRESETS = [
  { label: 'なし', value: 'none' as const },
  { label: '小', value: 'small' as const },
  { label: '中', value: 'medium' as const },
  { label: '大', value: 'large' as const },
]

const selectedBarShadow = computed<'none' | 'small' | 'medium' | 'large'>({
  get: () => {
    const current = props.barShadowLevel
    const found = BAR_SHADOW_PRESETS.find((p) => p.value === current)
    return found ? current : 'medium'
  },
  set: (val: 'none' | 'small' | 'medium' | 'large' | null) => {
    if (val != null) emit('update:barShadowLevel', val)
  },
})

// --- タスク名の表示位置 ---
const BAR_LABEL_POSITION_PRESETS = [
  { label: 'バー内', value: 'inside' as const },
  { label: '自動', value: 'auto' as const },
  { label: '右外側', value: 'right' as const },
]

const selectedBarLabelPosition = computed<BarLabelPosition>({
  get: () => {
    const current = props.barLabelPosition ?? 'inside'
    const found = BAR_LABEL_POSITION_PRESETS.find((p) => p.value === current)
    return found ? current : 'inside'
  },
  set: (val: BarLabelPosition | null) => {
    if (val != null) emit('update:barLabelPosition', val)
  },
})

// --- フロート表示種別 ---
const FLOAT_MODE_PRESETS: Array<{ label: string; value: FloatDisplayMode }> = [
  { label: '全余裕', value: 'total' },
  { label: '自由', value: 'free' },
  { label: '両方', value: 'both' },
]

const selectedFloatMode = computed<FloatDisplayMode>({
  get: () => {
    const current = props.floatMode ?? 'both'
    const found = FLOAT_MODE_PRESETS.find((p) => p.value === current)
    return found ? current : 'both'
  },
  set: (val: FloatDisplayMode | null) => {
    if (val != null) emit('update:floatMode', val)
  },
})

const userStore = useUserStore()
const user = computed(() => userStore.user)
const isPublicViewMode = inject<Ref<boolean>>('isPublicViewMode', ref(false))
/** App.vue から provide された公開閲覧モード用テーマオーバーライド */
const publicThemeOverride = inject<Ref<'light' | 'dark' | 'system' | null>>('publicThemeOverride', ref(null))

const themeOptions = [
  { title: 'ライト', value: 'light' as const, image: themeLightImg },
  { title: 'ダーク', value: 'dark' as const, image: themeDarkImg },
  { title: 'システム', value: 'system' as const, image: themeSystemImg },
]

const currentTheme = computed({
  get: () => {
    if (isPublicViewMode.value) return publicThemeOverride.value || 'system'
    return user.value?.attribute?.theme || 'system'
  },
  set: async (val: 'light' | 'dark' | 'system') => {
    if (isPublicViewMode.value) {
      publicThemeOverride.value = val
      return
    }
    if (!user.value) return
    const updatedUser: User = {
      ...user.value,
      attribute: {
        ...user.value.attribute,
        theme: val,
      },
    }
    await userStore.saveUser(updatedUser)
  },
})
</script>

<template>
  <v-menu :close-on-content-click="false" location="bottom end">
    <template #activator="{ props: menuProps }">
      <TutorialOverlay
        :condition="true"
        tutorial-key="displaySetting"
        message="表示倍率・テーマなどを変更できます"
        placement="bottom"
      >
        <template #activator="{ props: overlayProps }">
          <TooltipBtn
            v-bind="{ ...menuProps, ...overlayProps }"
            icon="mdi-cog"
            variant="text"
            density="comfortable"
            :class="buttonClass"
            tooltip="表示設定"
          />
        </template>
      </TutorialOverlay>
    </template>

    <v-card class="display-settings-card">
      <!-- 固定ヘッダー -->
      <div class="settings-header d-flex align-center">
        <v-icon size="20" class="mr-2" color="primary">mdi-tune-variant</v-icon>
        <span class="text-subtitle-1 font-weight-bold">表示設定</span>
        <v-spacer />
        <v-chip
          v-if="hasProjectDefault"
          size="x-small"
          color="primary"
          variant="tonal"
          prepend-icon="mdi-pin-outline"
        >
          プロジェクト既定あり
        </v-chip>
      </div>

      <!-- 固定タブバー -->
      <div class="settings-tabs-bar">
        <v-tabs
          v-model="activeTab"
          grow
          density="compact"
          color="primary"
          height="38"
          class="settings-tabs"
        >
          <v-tab value="display" class="settings-tab text-none">
            <v-icon size="16" class="mr-1">mdi-eye-outline</v-icon>
            <span>表示</span>
            <span
              v-if="activeAnalysisCount > 0"
              class="tab-count-badge"
              :title="`スケジュール分析 ${activeAnalysisCount} 件が有効`"
            >
              {{ activeAnalysisCount }}
            </span>
          </v-tab>
          <v-tab value="panels" class="settings-tab text-none">
            <v-icon size="16" class="mr-1">mdi-table-column</v-icon>
            <span>表・マップ</span>
            <span
              v-if="activePanelCount > 0"
              class="tab-count-badge"
              :title="`補助パネル・編集ロック ${activePanelCount} 件が有効`"
            >
              {{ activePanelCount }}
            </span>
          </v-tab>
          <v-tab value="appearance" class="settings-tab text-none">
            <v-icon size="16" class="mr-1">mdi-palette-outline</v-icon>
            <span>外観・サイズ</span>
          </v-tab>
        </v-tabs>
      </div>

      <!-- タブコンテンツ領域 -->
      <div class="settings-body">
        <v-window v-model="activeTab" :touch="false" class="settings-window">
          <!-- タブ 1: 表示 -->
          <v-window-item value="display" :transition="false" :reverse-transition="false">
            <div class="tab-panel">
              <div class="section-label">基本要素</div>
              <div class="compact-toggle-grid mb-3">
                <!-- 非表示行 -->
                <button
                  type="button"
                  role="switch"
                  :aria-checked="showHiddenRows"
                  class="compact-toggle-card"
                  :class="{ active: showHiddenRows }"
                  title="非表示行を表示"
                  @click="emit('update:showHiddenRows', !showHiddenRows)"
                >
                  <v-icon size="16" class="compact-toggle-icon">mdi-eye-off-outline</v-icon>
                  <span class="compact-toggle-label">非表示行</span>
                  <span class="mini-switch" aria-hidden="true">
                    <span class="mini-switch-thumb" />
                  </span>
                </button>

                <!-- 現在時刻線 -->
                <button
                  type="button"
                  role="switch"
                  :aria-checked="showCurrentTimeLine"
                  class="compact-toggle-card"
                  :class="{ active: showCurrentTimeLine }"
                  title="現在時刻線を表示"
                  @click="emit('update:showCurrentTimeLine', !showCurrentTimeLine)"
                >
                  <v-icon size="16" class="compact-toggle-icon">mdi-clock-outline</v-icon>
                  <span class="compact-toggle-label">現在時刻線</span>
                  <span class="mini-switch" aria-hidden="true">
                    <span class="mini-switch-thumb" />
                  </span>
                </button>

                <!-- 四半期（Q1〜Q4）（日・月単位モード時のみ） -->
                <button
                  v-if="currentGranularity !== 'hourly'"
                  type="button"
                  role="switch"
                  :aria-checked="showQuarters ?? false"
                  class="compact-toggle-card"
                  :class="{ active: showQuarters ?? false }"
                  title="四半期（Q1〜Q4）を表示"
                  @click="emit('update:showQuarters', !(showQuarters ?? false))"
                >
                  <v-icon size="16" class="compact-toggle-icon">mdi-calendar-month-outline</v-icon>
                  <span class="compact-toggle-label">四半期 (Q1〜Q4)</span>
                  <span class="mini-switch" aria-hidden="true">
                    <span class="mini-switch-thumb" />
                  </span>
                </button>

                <!-- サマリータスク -->
                <button
                  type="button"
                  role="switch"
                  :aria-checked="showSummaryTasks"
                  class="compact-toggle-card"
                  :class="{ active: showSummaryTasks }"
                  title="サマリータスクを表示"
                  @click="emit('update:showSummaryTasks', !showSummaryTasks)"
                >
                  <v-icon size="16" class="compact-toggle-icon">mdi-format-list-group</v-icon>
                  <span class="compact-toggle-label">サマリータスク</span>
                  <span class="mini-switch" aria-hidden="true">
                    <span class="mini-switch-thumb" />
                  </span>
                </button>

                <!-- デッドライン -->
                <button
                  type="button"
                  role="switch"
                  :aria-checked="showDeadlines ?? true"
                  class="compact-toggle-card"
                  :class="{ active: showDeadlines ?? true }"
                  title="デッドライン（期限）を表示"
                  @click="emit('update:showDeadlines', !(showDeadlines ?? true))"
                >
                  <v-icon size="16" class="compact-toggle-icon">mdi-flag-checkered</v-icon>
                  <span class="compact-toggle-label">デッドライン</span>
                  <span class="mini-switch" aria-hidden="true">
                    <span class="mini-switch-thumb" />
                  </span>
                </button>

                <!-- 期間ハイライト -->
                <button
                  type="button"
                  role="switch"
                  :aria-checked="showTimeRanges ?? true"
                  class="compact-toggle-card"
                  :class="{ active: showTimeRanges ?? true }"
                  title="期間ハイライトを表示"
                  @click="emit('update:showTimeRanges', !(showTimeRanges ?? true))"
                >
                  <v-icon size="16" class="compact-toggle-icon">mdi-calendar-range</v-icon>
                  <span class="compact-toggle-label">期間ハイライト</span>
                  <span class="mini-switch" aria-hidden="true">
                    <span class="mini-switch-thumb" />
                  </span>
                </button>
              </div>

              <v-divider class="my-2.5" />

              <div class="section-label">スケジュール分析</div>
              <div class="settings-section">
                <!-- クリティカルパスを表示 -->
                <div class="setting-row">
                  <div class="setting-label-group">
                    <v-icon size="19" color="primary" class="setting-icon">mdi-chart-timeline-variant</v-icon>
                    <span class="setting-title">クリティカルパス</span>
                  </div>
                  <v-switch
                    :model-value="showCriticalPath"
                    color="primary"
                    hide-details
                    density="compact"
                    class="setting-switch"
                    @update:model-value="emit('update:showCriticalPath', $event as boolean)"
                  />
                </div>

                <!-- イナズマ線（進捗線）（進捗率管理が有効なプロジェクトのみ） -->
                <template v-if="enableProgress !== false">
                  <div class="setting-row">
                    <div class="setting-label-group">
                      <v-icon size="19" color="error" class="setting-icon">mdi-flash-outline</v-icon>
                      <span class="setting-title">イナズマ線（進捗線）</span>
                    </div>
                    <v-switch
                      :model-value="showProgressLine ?? false"
                      color="primary"
                      hide-details
                      density="compact"
                      class="setting-switch"
                      @update:model-value="emit('update:showProgressLine', $event as boolean)"
                    />
                  </div>

                  <transition name="expand">
                    <div v-if="showProgressLine" class="sub-panel">
                      <div class="sub-panel-row">
                        <div class="setting-label-group">
                          <v-icon size="16" color="medium-emphasis" class="setting-icon">mdi-calendar-today</v-icon>
                          <span class="setting-title sub-title text-medium-emphasis">基準日（空欄=今日）</span>
                        </div>
                        <div class="d-flex align-center" style="gap: 4px">
                          <input
                            type="date"
                            class="progress-line-date-input"
                            :value="progressLineBaseDate || ''"
                            aria-label="イナズマ線の基準日"
                            @change="emit('update:progressLineBaseDate', ($event.target as HTMLInputElement).value)"
                          />
                          <v-btn
                            v-if="progressLineBaseDate"
                            icon="mdi-close"
                            variant="text"
                            density="compact"
                            size="x-small"
                            title="今日に戻す"
                            @click="emit('update:progressLineBaseDate', '')"
                          />
                        </div>
                      </div>
                    </div>
                  </transition>
                </template>

                <!-- フロート（余裕日数） -->
                <div class="setting-row">
                  <div class="setting-label-group">
                    <v-icon size="19" color="info" class="setting-icon">mdi-arrow-expand-right</v-icon>
                    <span class="setting-title">フロート（余裕日数）</span>
                  </div>
                  <v-switch
                    :model-value="showFloat ?? false"
                    color="primary"
                    hide-details
                    density="compact"
                    class="setting-switch"
                    @update:model-value="emit('update:showFloat', $event as boolean)"
                  />
                </div>

                <transition name="expand">
                  <div v-if="showFloat" class="sub-panel">
                    <div class="sub-panel-row">
                      <div class="setting-label-group">
                        <v-icon size="16" color="medium-emphasis" class="setting-icon">mdi-tune-variant</v-icon>
                        <span class="setting-title sub-title text-medium-emphasis">表示種別</span>
                      </div>
                      <v-btn-toggle
                        v-model="selectedFloatMode"
                        mandatory
                        density="compact"
                        color="primary"
                        variant="outlined"
                        class="setting-toggle"
                      >
                        <v-btn
                          v-for="preset in FLOAT_MODE_PRESETS"
                          :key="preset.value"
                          :value="preset.value"
                          class="toggle-btn"
                        >
                          {{ preset.label }}
                        </v-btn>
                      </v-btn-toggle>
                    </div>
                    <div class="sub-panel-row">
                      <div class="setting-label-group">
                        <v-icon size="16" color="medium-emphasis" class="setting-icon">mdi-tag-outline</v-icon>
                        <span class="setting-title sub-title text-medium-emphasis">余裕日数ラベル</span>
                      </div>
                      <v-switch
                        :model-value="showFloatLabel ?? true"
                        color="primary"
                        hide-details
                        density="compact"
                        class="setting-switch"
                        @update:model-value="emit('update:showFloatLabel', $event as boolean)"
                      />
                    </div>
                  </div>
                </transition>
              </div>
            </div>
          </v-window-item>

          <!-- タブ 2: 表・マップ -->
          <v-window-item value="panels" :transition="false" :reverse-transition="false">
            <div class="tab-panel">
              <div class="section-label">マルチカラムグリッド</div>
              <div class="settings-section">
                <div class="setting-row">
                  <div class="setting-label-group">
                    <v-icon size="19" color="medium-emphasis" class="setting-icon">mdi-table-column</v-icon>
                    <span class="setting-title">マルチカラムグリッドを表示</span>
                  </div>
                  <v-switch
                    :model-value="gridEnabled ?? false"
                    color="primary"
                    hide-details
                    density="compact"
                    class="setting-switch"
                    @update:model-value="emit('update:gridEnabled', $event as boolean)"
                  />
                </div>

                <transition name="expand">
                  <div v-if="gridEnabled" class="sub-panel sub-panel-grid">
                    <div
                      class="compact-toggle-grid"
                      :class="{ 'single-col': !canEdit }"
                    >
                      <button
                        v-if="canEdit"
                        type="button"
                        role="switch"
                        :aria-checked="gridEditable ?? true"
                        class="compact-toggle-card sub-card"
                        :class="{ active: gridEditable ?? true }"
                        title="セルのインライン編集を有効にする"
                        @click="emit('update:gridEditable', !(gridEditable ?? true))"
                      >
                        <v-icon size="15" class="compact-toggle-icon">mdi-pencil-outline</v-icon>
                        <span class="compact-toggle-label">インライン編集</span>
                        <span class="mini-switch" aria-hidden="true">
                          <span class="mini-switch-thumb" />
                        </span>
                      </button>

                      <button
                        type="button"
                        role="switch"
                        :aria-checked="gridShowFooter ?? false"
                        class="compact-toggle-card sub-card"
                        :class="{ active: gridShowFooter ?? false }"
                        title="集計フッター行を表示"
                        @click="emit('update:gridShowFooter', !(gridShowFooter ?? false))"
                      >
                        <v-icon size="15" class="compact-toggle-icon">mdi-sigma</v-icon>
                        <span class="compact-toggle-label">集計フッター行</span>
                        <span class="mini-switch" aria-hidden="true">
                          <span class="mini-switch-thumb" />
                        </span>
                      </button>
                    </div>

                    <div class="sub-columns-block">
                      <div class="setting-label-group mb-1.5">
                        <v-icon size="15" color="medium-emphasis" class="setting-icon">mdi-view-column-outline</v-icon>
                        <span class="setting-title sub-title text-medium-emphasis">表示カラム（名前は常時表示）</span>
                      </div>
                      <div class="grid-column-chips">
                        <v-chip
                          v-for="col in selectableGridColumns"
                          :key="col.id"
                          size="x-small"
                          :color="isGridColumnSelected(col.id) ? 'primary' : undefined"
                          :variant="isGridColumnSelected(col.id) ? 'flat' : 'outlined'"
                          class="grid-col-chip cursor-pointer font-weight-medium"
                          @click="toggleGridColumn(col.id)"
                        >
                          <v-icon v-if="isGridColumnSelected(col.id)" start size="12">mdi-check</v-icon>
                          {{ col.label }}
                        </v-chip>
                      </div>
                    </div>
                  </div>
                </transition>
              </div>

              <v-divider class="my-2.5" />

              <div class="section-label">ミニマップ</div>
              <div class="settings-section">
                <div class="setting-row">
                  <div class="setting-label-group">
                    <v-icon size="19" color="medium-emphasis" class="setting-icon">mdi-map-outline</v-icon>
                    <span class="setting-title">ミニマップを表示</span>
                  </div>
                  <v-switch
                    :model-value="showMinimap"
                    color="primary"
                    hide-details
                    density="compact"
                    class="setting-switch"
                    @update:model-value="emit('update:showMinimap', $event as boolean)"
                  />
                </div>

                <transition name="expand">
                  <div v-if="showMinimap" class="sub-panel">
                    <div class="sub-panel-row">
                      <div class="setting-label-group">
                        <v-icon size="16" color="medium-emphasis" class="setting-icon">mdi-opacity</v-icon>
                        <span class="setting-title sub-title text-medium-emphasis">不透明度</span>
                      </div>
                      <div class="d-flex align-center">
                        <v-btn
                          icon="mdi-minus"
                          variant="flat"
                          density="compact"
                          size="small"
                          class="setting-round-btn"
                          :disabled="Math.round((minimapOpacity ?? 1) * 100) <= 20"
                          aria-label="不透明度を下げる"
                          @click="handleMinimapOpacityDecrease"
                        />
                        <span class="setting-value-text d-flex align-center justify-center px-1 cursor-default">
                          {{ Math.round((minimapOpacity ?? 1) * 100) }}%
                        </span>
                        <v-btn
                          icon="mdi-plus"
                          variant="flat"
                          density="compact"
                          size="small"
                          class="setting-round-btn"
                          :disabled="Math.round((minimapOpacity ?? 1) * 100) >= 100"
                          aria-label="不透明度を上げる"
                          @click="handleMinimapOpacityIncrease"
                        />
                      </div>
                    </div>
                  </div>
                </transition>
              </div>

              <template v-if="canEdit">
                <v-divider class="my-2.5" />

                <div class="section-label">編集モード</div>
                <div class="settings-section">
                  <div class="setting-row">
                    <div class="setting-label-group">
                      <v-icon size="19" color="medium-emphasis" class="setting-icon">mdi-lock-outline</v-icon>
                      <span class="setting-title">読み取り専用モード</span>
                    </div>
                    <v-switch
                      :model-value="readonlyMode"
                      color="primary"
                      hide-details
                      density="compact"
                      class="setting-switch"
                      @update:model-value="emit('update:readonlyMode', $event as boolean)"
                    />
                  </div>
                </div>
              </template>
            </div>
          </v-window-item>

          <!-- タブ 3: 外観・サイズ -->
          <v-window-item value="appearance" :transition="false" :reverse-transition="false">
            <div class="tab-panel">
              <div class="section-label">サイズ・配置</div>
              <div class="settings-section">
                <!-- ズーム -->
                <div class="setting-row">
                  <div class="setting-label-group">
                    <v-icon size="19" color="medium-emphasis" class="setting-icon">mdi-magnify-plus-outline</v-icon>
                    <span class="setting-title">ズーム</span>
                  </div>
                  <div class="d-flex align-center">
                    <v-btn
                      icon="mdi-minus"
                      variant="flat"
                      density="compact"
                      size="small"
                      class="setting-round-btn"
                      :disabled="(zoomPercent ?? 100) <= ZOOM_PERCENT.min"
                      aria-label="ズームアウト"
                      @click="handleZoomOut"
                    />
                    <TooltipBtn
                      :tooltip="(zoomPercent ?? 100) === 100 ? '標準倍率（100%）' : 'クリックで100%にリセット'"
                      variant="text"
                      density="compact"
                      size="small"
                      class="setting-value-text px-1 text-none"
                      @click="emit('update:zoomPercent', 100)"
                    >
                      {{ zoomPercent ?? 100 }}%
                    </TooltipBtn>
                    <v-btn
                      icon="mdi-plus"
                      variant="flat"
                      density="compact"
                      size="small"
                      class="setting-round-btn"
                      :disabled="(zoomPercent ?? 100) >= ZOOM_PERCENT.max"
                      aria-label="ズームイン"
                      @click="handleZoomIn"
                    />
                    <div class="setting-divider mx-1"></div>
                    <TooltipBtn
                      icon="mdi-restore"
                      :tooltip="`100%にリセット (${resetShortcutText})`"
                      variant="flat"
                      density="compact"
                      size="small"
                      class="setting-round-btn"
                      :disabled="(zoomPercent ?? 100) === 100"
                      aria-label="100%にリセット"
                      @click="emit('update:zoomPercent', 100)"
                    />
                  </div>
                </div>

                <!-- カレンダーの横幅 -->
                <div class="setting-row">
                  <div class="setting-label-group">
                    <v-icon size="19" color="medium-emphasis" class="setting-icon">mdi-arrow-expand-horizontal</v-icon>
                    <span class="setting-title">カレンダー幅</span>
                  </div>
                  <v-btn-toggle
                    v-model="selectedCalendarWidth"
                    mandatory
                    density="compact"
                    color="primary"
                    variant="outlined"
                    class="setting-toggle"
                  >
                    <v-btn
                      v-for="preset in calendarPresets"
                      :key="preset.value"
                      :value="preset.value"
                      class="toggle-btn"
                    >
                      {{ preset.label }}
                    </v-btn>
                  </v-btn-toggle>
                </div>

                <!-- バーの高さ -->
                <div class="setting-row">
                  <div class="setting-label-group">
                    <v-icon size="19" color="medium-emphasis" class="setting-icon">mdi-arrow-expand-vertical</v-icon>
                    <span class="setting-title">行の高さ</span>
                  </div>
                  <v-btn-toggle
                    v-model="selectedBarHeight"
                    mandatory
                    density="compact"
                    color="primary"
                    variant="outlined"
                    class="setting-toggle"
                  >
                    <v-btn
                      v-for="preset in BAR_HEIGHT_PRESETS"
                      :key="preset.value"
                      :value="preset.value"
                      class="toggle-btn"
                    >
                      {{ preset.label }}
                    </v-btn>
                  </v-btn-toggle>
                </div>

                <!-- バーの影 -->
                <div class="setting-row">
                  <div class="setting-label-group">
                    <v-icon size="19" color="medium-emphasis" class="setting-icon">mdi-box-shadow</v-icon>
                    <span class="setting-title">バーの影</span>
                  </div>
                  <v-btn-toggle
                    v-model="selectedBarShadow"
                    mandatory
                    density="compact"
                    color="primary"
                    variant="outlined"
                    class="setting-toggle"
                  >
                    <v-btn
                      v-for="preset in BAR_SHADOW_PRESETS"
                      :key="preset.value"
                      :value="preset.value"
                      class="toggle-btn"
                    >
                      {{ preset.label }}
                    </v-btn>
                  </v-btn-toggle>
                </div>

                <!-- タスク名の表示位置 -->
                <div class="setting-row">
                  <div class="setting-label-group">
                    <v-icon size="19" color="medium-emphasis" class="setting-icon">mdi-format-text-wrapping-overflow</v-icon>
                    <span class="setting-title">タスク名の位置</span>
                  </div>
                  <v-btn-toggle
                    v-model="selectedBarLabelPosition"
                    mandatory
                    density="compact"
                    color="primary"
                    variant="outlined"
                    class="setting-toggle"
                  >
                    <v-btn
                      v-for="preset in BAR_LABEL_POSITION_PRESETS"
                      :key="preset.value"
                      :value="preset.value"
                      class="toggle-btn"
                    >
                      {{ preset.label }}
                    </v-btn>
                  </v-btn-toggle>
                </div>
              </div>

              <v-divider class="my-2.5" />

              <div class="section-label">テーマ</div>
              <div class="theme-card-group mt-1">
                <div
                  v-for="option in themeOptions"
                  :key="option.value"
                  class="theme-card"
                  :class="{ active: currentTheme === option.value }"
                  role="button"
                  tabindex="0"
                  :aria-pressed="currentTheme === option.value"
                  @click="currentTheme = option.value"
                  @keydown.enter.prevent="currentTheme = option.value"
                  @keydown.space.prevent="currentTheme = option.value"
                >
                  <div class="theme-card-thumbnail-wrapper">
                    <img :src="option.image" :alt="option.title" class="theme-card-img" />
                    <v-icon
                      v-if="currentTheme === option.value"
                      size="16"
                      color="primary"
                      class="theme-check-badge"
                    >
                      mdi-check-circle
                    </v-icon>
                  </div>
                  <span class="theme-card-title mt-1">{{ option.title }}</span>
                </div>
              </div>
            </div>
          </v-window-item>
        </v-window>
      </div>

      <!-- 固定フッター（1行横並び） -->
      <div class="settings-footer d-flex align-center">
        <v-tooltip
          :text="
            hasProjectDefault
              ? 'このプロジェクトのデフォルト表示設定に戻します（個人設定をリセット）'
              : '標準の初期表示設定に戻します（個人設定をリセット）'
          "
          location="top"
        >
          <template #activator="{ props: tooltipProps }">
            <div v-bind="tooltipProps">
              <v-btn
                size="small"
                variant="outlined"
                prepend-icon="mdi-restore"
                class="text-none footer-btn"
                :disabled="!canResetToDefault || savingDefault"
                @click="emit('reset-to-default')"
              >
                デフォルトに戻す
              </v-btn>
            </div>
          </template>
        </v-tooltip>

        <v-spacer />

        <div v-if="isOwner" class="d-flex align-center" style="gap: 6px">
          <v-tooltip
            text="現在の表示項目・サイズ設定・行ヘッダー幅をこのプロジェクトのデフォルト値として保存します（テーマ・読み取り専用モードは除く）"
            location="top"
          >
            <template #activator="{ props: tooltipProps }">
              <div v-bind="tooltipProps">
                <v-btn
                  size="small"
                  color="primary"
                  variant="tonal"
                  prepend-icon="mdi-content-save-outline"
                  class="text-none footer-btn"
                  :loading="savingDefault"
                  :disabled="savingDefault"
                  @click="emit('save-as-project-default')"
                >
                  既定に保存
                </v-btn>
              </div>
            </template>
          </v-tooltip>

          <TooltipBtn
            v-if="hasProjectDefault"
            icon="mdi-delete-outline"
            variant="tonal"
            color="warning"
            density="compact"
            size="small"
            tooltip="プロジェクトのデフォルト設定を解除して標準設定に戻す"
            :disabled="savingDefault"
            @click="emit('clear-project-default')"
          />
        </div>
      </div>
    </v-card>
  </v-menu>
</template>

<style scoped>
.display-settings-card {
  user-select: none;
  display: flex;
  flex-direction: column;
  width: min(432px, calc(100vw - 24px));
  max-height: calc(100dvh - 72px);
  overflow: hidden;
}

.settings-header {
  flex: 0 0 auto;
  padding: 12px 16px 8px;
}

.settings-tabs-bar {
  flex: 0 0 auto;
  border-bottom: 1px solid rgba(var(--v-border-color), var(--v-border-opacity));
  padding: 0 8px;
}

.settings-tab {
  min-width: 0 !important;
  padding: 0 8px !important;
  font-size: 13px !important;
  font-weight: 600 !important;
  letter-spacing: 0 !important;
}

.tab-count-badge {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  min-width: 16px;
  height: 16px;
  padding: 0 4px;
  margin-left: 5px;
  border-radius: 999px;
  font-size: 10px;
  font-weight: 700;
  line-height: 1;
  background-color: rgba(var(--v-theme-primary), 0.14);
  color: rgb(var(--v-theme-primary));
}

.settings-body {
  flex: 1 1 auto;
  overflow-y: auto;
  padding: 12px 16px;
  min-height: 368px;
}

@media (max-height: 680px) {
  .settings-body {
    min-height: 0;
  }
}

.settings-window {
  overflow: visible;
}

.tab-panel {
  animation: tabFadeIn 0.14s ease-out;
}

@keyframes tabFadeIn {
  from {
    opacity: 0;
  }
  to {
    opacity: 1;
  }
}

.settings-footer {
  flex: 0 0 auto;
  padding: 9px 16px;
  border-top: 1px solid rgba(var(--v-border-color), var(--v-border-opacity));
  background-color: rgba(var(--v-theme-on-surface), 0.02);
  gap: 8px;
}

.footer-btn {
  font-size: 12px !important;
  letter-spacing: 0 !important;
}

.section-label {
  font-size: 11px;
  font-weight: 700;
  letter-spacing: 0.4px;
  color: rgba(var(--v-theme-on-surface), 0.6);
  margin-bottom: 6px;
  padding-left: 2px;
}

.settings-section {
  display: flex;
  flex-direction: column;
  gap: 2px;
}

/* 2列コンパクトトグルグリッド */
.compact-toggle-grid {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 6px;
}

.compact-toggle-grid.single-col {
  grid-template-columns: minmax(0, 1fr);
}

.compact-toggle-card {
  display: flex;
  align-items: center;
  gap: 7px;
  height: 35px;
  padding: 0 9px;
  border-radius: 7px;
  border: 1px solid rgba(var(--v-border-color), var(--v-border-opacity));
  background-color: rgba(var(--v-theme-on-surface), 0.02);
  color: rgb(var(--v-theme-on-surface));
  cursor: pointer;
  text-align: left;
  transition:
    background-color 0.15s ease,
    border-color 0.15s ease;
}

.compact-toggle-card:hover {
  background-color: rgba(var(--v-theme-on-surface), 0.055);
  border-color: rgba(var(--v-theme-on-surface), 0.22);
}

.compact-toggle-card:focus-visible {
  outline: 2px solid rgb(var(--v-theme-primary));
  outline-offset: 1px;
}

.compact-toggle-card.active {
  background-color: rgba(var(--v-theme-primary), 0.08);
  border-color: rgba(var(--v-theme-primary), 0.42);
}

.compact-toggle-card.active:hover {
  background-color: rgba(var(--v-theme-primary), 0.12);
}

.compact-toggle-card.sub-card {
  height: 32px;
  padding: 0 8px;
  background-color: rgb(var(--v-theme-surface));
}

.compact-toggle-card.sub-card.active {
  background-color: rgba(var(--v-theme-primary), 0.09);
}

.compact-toggle-icon {
  flex-shrink: 0;
  color: rgba(var(--v-theme-on-surface), 0.58);
  transition: color 0.15s ease;
}

.compact-toggle-card.active .compact-toggle-icon {
  color: rgb(var(--v-theme-primary));
}

.compact-toggle-label {
  flex: 1 1 auto;
  min-width: 0;
  font-size: 12.5px;
  font-weight: 500;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.mini-switch {
  flex: 0 0 auto;
  position: relative;
  width: 26px;
  height: 15px;
  border-radius: 999px;
  background-color: rgba(var(--v-theme-on-surface), 0.24);
  transition: background-color 0.16s ease;
}

.compact-toggle-card.active .mini-switch {
  background-color: rgb(var(--v-theme-primary));
}

.mini-switch-thumb {
  position: absolute;
  top: 2px;
  left: 2px;
  width: 11px;
  height: 11px;
  border-radius: 50%;
  background-color: #ffffff;
  box-shadow: 0 1px 2px rgba(0, 0, 0, 0.25);
  transition: transform 0.16s ease;
}

.compact-toggle-card.active .mini-switch-thumb {
  transform: translateX(11px);
}

/* 通常設定行 */
.setting-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  min-height: 34px;
  padding: 2px 6px;
  border-radius: 6px;
  transition: background-color 0.15s ease;
}

.setting-row:hover {
  background-color: rgba(var(--v-theme-on-surface), 0.04);
}

/* サブ設定コンテナ */
.sub-panel {
  display: flex;
  flex-direction: column;
  gap: 5px;
  margin: 2px 0 4px 10px;
  padding: 6px 10px;
  border-radius: 7px;
  border-left: 2px solid rgba(var(--v-theme-primary), 0.4);
  background-color: rgba(var(--v-theme-on-surface), 0.03);
}

.sub-panel-grid {
  gap: 8px;
  padding: 8px 10px;
}

.sub-panel-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  min-height: 30px;
  gap: 8px;
}

.sub-columns-block {
  display: flex;
  flex-direction: column;
}

.grid-column-chips {
  display: flex;
  flex-wrap: wrap;
  gap: 5px;
}

.grid-col-chip {
  height: 24px !important;
  font-size: 11.5px !important;
}

.setting-label-group {
  display: flex;
  align-items: center;
  gap: 8px;
  min-width: 0;
}

.setting-icon {
  flex-shrink: 0;
}

.setting-title {
  font-size: 13.5px;
  font-weight: 500;
  color: rgb(var(--v-theme-on-surface));
  white-space: nowrap;
}

.setting-title.sub-title {
  font-size: 12.5px;
}

.setting-switch {
  flex: 0 0 auto;
}

.setting-round-btn {
  width: 26px !important;
  height: 26px !important;
  min-width: 26px !important;
  border-radius: 50% !important;
  background-color: rgba(var(--v-theme-on-surface), 0.08) !important;
  color: rgb(var(--v-theme-on-surface)) !important;
  box-shadow: none !important;
}

.setting-round-btn:hover {
  background-color: rgba(var(--v-theme-on-surface), 0.16) !important;
}

.setting-value-text {
  min-width: 44px !important;
  height: 26px !important;
  font-weight: 600;
  font-size: 12.5px !important;
  letter-spacing: 0;
  color: rgb(var(--v-theme-on-surface));
}

.setting-divider {
  width: 1px;
  height: 16px;
  background-color: rgba(var(--v-border-color), var(--v-border-opacity));
}

/* セグメントボタン */
.setting-toggle {
  height: 28px !important;
  border-radius: 6px !important;
  background-color: rgba(var(--v-theme-on-surface), 0.03);
}

.setting-toggle .toggle-btn {
  height: 28px !important;
  min-width: 34px !important;
  padding: 0 8px !important;
  font-size: 12px !important;
  font-weight: 500;
  letter-spacing: 0;
}

/* テーマカード選択 */
.theme-card-group {
  display: flex;
  gap: 10px;
  justify-content: space-between;
}

.theme-card {
  flex: 1;
  display: flex;
  flex-direction: column;
  align-items: center;
  padding: 7px 6px;
  border-radius: 8px;
  border: 1.5px solid rgba(var(--v-border-color), var(--v-border-opacity));
  background-color: rgba(var(--v-theme-on-surface), 0.02);
  cursor: pointer;
  transition: all 0.2s ease;
}

.theme-card:hover {
  border-color: rgba(var(--v-theme-primary), 0.5);
  background-color: rgba(var(--v-theme-on-surface), 0.05);
}

.theme-card:focus-visible {
  outline: 2px solid rgb(var(--v-theme-primary));
  outline-offset: 1px;
}

.theme-card.active {
  border-color: rgb(var(--v-theme-primary));
  background-color: rgba(var(--v-theme-primary), 0.08);
}

.theme-card-thumbnail-wrapper {
  position: relative;
  width: 100%;
  display: flex;
  justify-content: center;
}

.theme-card-img {
  width: 100%;
  max-width: 88px;
  aspect-ratio: 16 / 10;
  object-fit: cover;
  border-radius: 4px;
  box-shadow: 0 1px 3px rgba(0, 0, 0, 0.2);
}

.theme-check-badge {
  position: absolute;
  top: -4px;
  right: -2px;
  background-color: rgb(var(--v-theme-surface));
  border-radius: 50%;
}

.theme-card-title {
  font-size: 12.5px;
  font-weight: 500;
  color: rgb(var(--v-theme-on-surface));
}

.theme-card.active .theme-card-title {
  color: rgb(var(--v-theme-primary));
  font-weight: 600;
}

/* アニメーション */
.expand-enter-active,
.expand-leave-active {
  transition: all 0.18s ease;
  overflow: hidden;
}

.expand-enter-from,
.expand-leave-to {
  opacity: 0;
  transform: translateY(-4px);
  max-height: 0;
  margin-top: 0;
  margin-bottom: 0;
  padding-top: 0;
  padding-bottom: 0;
}

.progress-line-date-input {
  height: 26px;
  padding: 0 6px;
  font-size: 12px;
  border-radius: 6px;
  border: 1px solid rgba(var(--v-border-color), 0.35);
  background-color: rgba(var(--v-theme-surface), 1);
  color: rgb(var(--v-theme-on-surface));
  outline: none;
  max-width: 132px;
}

.progress-line-date-input:focus {
  border-color: rgb(var(--v-theme-primary));
}
</style>
