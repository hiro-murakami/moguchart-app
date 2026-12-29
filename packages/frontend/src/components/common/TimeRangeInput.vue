<script setup lang="ts">
import { ref, computed } from 'vue'
import dayjs from 'dayjs'
import { useTheme } from 'vuetify'
import inputRules from '@/modules/inputRules'
import { granularityToInputType } from '@/modules/utils'
import { toTimeRangeDisplayColors } from '@/modules/timeRanges'
import type {
  ProjectGranularity,
  TimeRange,
  TimeRangeBorderStyle,
  TimeRangeLabelPosition,
  TimeRangePattern,
} from '@functions/types/shared'

const props = withDefaults(
  defineProps<{
    modelValue: TimeRange
    granularity?: ProjectGranularity
    expanded?: boolean
  }>(),
  {
    granularity: 'daily',
    expanded: undefined,
  },
)

const emit = defineEmits<{
  (e: 'update:modelValue', value: TimeRange): void
  (e: 'delete'): void
  (e: 'update:expanded', value: boolean): void
}>()

const vuetifyTheme = useTheme()
const internalExpanded = ref(false)

const isExpanded = computed({
  get: () => props.expanded ?? internalExpanded.value,
  set: (val) => {
    internalExpanded.value = val
    emit('update:expanded', val)
  },
})

const inputType = computed(() => granularityToInputType(props.granularity))

const name = computed({
  get: () => props.modelValue.name,
  set: (val) => emit('update:modelValue', { ...props.modelValue, name: val }),
})

const start = computed({
  get: () => props.modelValue.start,
  set: (val) => {
    const nextEnd = !props.modelValue.end && val ? val : props.modelValue.end
    emit('update:modelValue', { ...props.modelValue, start: val, end: nextEnd })
  },
})

const end = computed({
  get: () => props.modelValue.end,
  set: (val) => emit('update:modelValue', { ...props.modelValue, end: val }),
})

const color = computed({
  get: () => props.modelValue.color || '#3B82F6',
  set: (val) => emit('update:modelValue', { ...props.modelValue, color: val || '#3B82F6' }),
})

const borderStyle = computed<TimeRangeBorderStyle>({
  get: () => props.modelValue.borderStyle ?? 'dashed',
  set: (val) => emit('update:modelValue', { ...props.modelValue, borderStyle: val }),
})

const pattern = computed<TimeRangePattern>({
  get: () => props.modelValue.pattern ?? 'none',
  set: (val) => emit('update:modelValue', { ...props.modelValue, pattern: val }),
})

const labelPosition = computed<TimeRangeLabelPosition>({
  get: () => props.modelValue.labelPosition ?? 'header',
  set: (val) => emit('update:modelValue', { ...props.modelValue, labelPosition: val }),
})

const borderStyleOptions: Array<{ title: string; value: TimeRangeBorderStyle }> = [
  { title: '破線', value: 'dashed' },
  { title: '実線', value: 'solid' },
  { title: 'なし', value: 'none' },
]

const patternOptions: Array<{ title: string; value: TimeRangePattern }> = [
  { title: '塗りつぶし', value: 'none' },
  { title: '斜線ハッチング', value: 'hatched' },
]

const labelPositionOptions: Array<{ title: string; value: TimeRangeLabelPosition }> = [
  { title: 'ヘッダー', value: 'header' },
  { title: 'タイムライン上部', value: 'body-top' },
  { title: '両方', value: 'both' },
  { title: '非表示', value: 'none' },
]

const formattedPeriod = computed(() => {
  const fmt =
    props.granularity === 'monthly'
      ? 'YYYY/MM'
      : props.granularity === 'hourly'
        ? 'YYYY/MM/DD HH:mm'
        : 'YYYY/MM/DD'
  const s = start.value ? dayjs(start.value) : null
  const e = end.value ? dayjs(end.value) : null
  const sStr = s && s.isValid() ? s.format(fmt) : start.value
  const eStr = e && e.isValid() ? e.format(fmt) : end.value
  if (sStr && eStr) {
    return sStr === eStr ? sStr : `${sStr} 〜 ${eStr}`
  }
  return sStr || eStr || ''
})

const previewStyle = computed(() => {
  const isDark = vuetifyTheme.global.current.value.dark
  const { bgColor, borderColor, textColor } = toTimeRangeDisplayColors(color.value, isDark)
  const borderCss = borderStyle.value === 'none' ? 'border: 1px solid transparent;' : `border: 1px ${borderStyle.value} ${borderColor};`
  const hatchCss =
    pattern.value === 'hatched'
      ? `background-image: repeating-linear-gradient(-45deg, transparent, transparent 6px, ${borderColor} 6px, ${borderColor} 8px);`
      : ''
  return `
    height: 32px;
    border-radius: 4px;
    background-color: ${bgColor};
    ${borderCss}
    ${hatchCss}
    display: flex;
    align-items: center;
    justify-content: center;
    color: ${textColor};
    font-weight: bold;
    font-size: 0.85rem;
  `
})
</script>

<template>
  <v-card variant="outlined" class="time-range-input" style="border-color: rgba(var(--v-border-color), 0.38)">
    <!-- ヘッダー行: 削除ボタン + プレビュー + トグル -->
    <div class="d-flex align-center pa-2" style="cursor: pointer" @click="isExpanded = !isExpanded">
      <TooltipBtn
        icon="mdi-delete"
        variant="text"
        color="error"
        size="small"
        tooltip="削除"
        location="top"
        @click.stop="emit('delete')"
      />

      <div class="flex-grow-1 mx-2" :style="previewStyle">
        <span
          class="text-truncate px-2"
          :style="
            pattern === 'hatched'
              ? 'background-color: rgba(var(--v-theme-surface), 0.85); border-radius: 3px; line-height: 1.4;'
              : ''
          "
        >
          {{ name || '期間ハイライト名' }}
          <template v-if="formattedPeriod"> ({{ formattedPeriod }})</template>
        </span>
      </div>

      <v-btn
        :icon="isExpanded ? 'mdi-chevron-up' : 'mdi-chevron-down'"
        variant="text"
        size="x-small"
        @click.stop="isExpanded = !isExpanded"
      />
    </div>

    <!-- 展開時: 設定エリア -->
    <v-expand-transition>
      <div v-show="isExpanded" class="px-2 pb-2">
        <v-divider class="mb-2" />
        <v-row density="comfortable">
          <v-col cols="8">
            <v-text-field
              v-model="name"
              label="名称（例: スプリント1、リリースフリーズ）"
              density="compact"
              variant="outlined"
              hide-details="auto"
              :rules="[inputRules.required, inputRules.within(48)]"
              autocomplete="off"
            />
          </v-col>
          <v-col cols="4">
            <v-color-input
              v-model="color"
              color-pip
              label="色"
              variant="outlined"
              density="compact"
              hide-details="auto"
              pip-location="prepend-inner"
              show-swatches
            />
          </v-col>
          <v-col :cols="inputType === 'datetime-local' ? 12 : 6" sm="6">
            <DateInput
              v-model="start"
              :type="inputType"
              label-daily="開始日"
              label-monthly="開始月"
              label-datetime="開始日時"
              :compare-target="end"
              compare-rule="before"
              hide-details="auto"
            />
          </v-col>
          <v-col :cols="inputType === 'datetime-local' ? 12 : 6" sm="6">
            <DateInput
              v-model="end"
              :type="inputType"
              label-daily="終了日"
              label-monthly="終了月"
              label-datetime="終了日時"
              :compare-target="start"
              compare-rule="after"
              hide-details="auto"
            />
          </v-col>
          <v-col cols="4">
            <v-select
              v-model="pattern"
              :items="patternOptions"
              item-title="title"
              item-value="value"
              label="背景パターン"
              density="compact"
              variant="outlined"
              hide-details="auto"
            />
          </v-col>
          <v-col cols="4">
            <v-select
              v-model="borderStyle"
              :items="borderStyleOptions"
              item-title="title"
              item-value="value"
              label="境界線"
              density="compact"
              variant="outlined"
              hide-details="auto"
            />
          </v-col>
          <v-col cols="4">
            <v-select
              v-model="labelPosition"
              :items="labelPositionOptions"
              item-title="title"
              item-value="value"
              label="ラベル表示位置"
              density="compact"
              variant="outlined"
              hide-details="auto"
            />
          </v-col>
        </v-row>
      </div>
    </v-expand-transition>
  </v-card>
</template>
