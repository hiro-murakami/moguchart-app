<script setup lang="ts">
import { computed, ref, useAttrs, watch } from 'vue'
import inputRules from '@/modules/inputRules'
import { formatValueForDateInput } from '@/modules/utils'

defineOptions({
  inheritAttrs: false,
})

const props = withDefaults(
  defineProps<{
    modelValue: string
    type?: 'month' | 'date' | 'datetime-local'
    labelDaily?: string
    labelMonthly?: string
    labelDatetime?: string
    min?: string
    max?: string
    compareTarget?: string
    compareRule?: 'before' | 'after'
    customRules?: any[]
    required?: boolean
  }>(),
  {
    required: true,
  },
)

const emit = defineEmits<{
  (e: 'update:modelValue', value: string): void
}>()

const attrs = useAttrs()

const inputType = computed(() => props.type || 'date')

const padYear = (year: number): string => String(year).padStart(4, '0')
const pad2 = (n: number): string => String(n).padStart(2, '0')

/**
 * YYYY-MM-DD 文字列をローカルタイムゾーンの Date オブジェクトへ変換する。
 * setFullYear を使うことで 0〜99 年の 1900 年加算や UTC パースによる日付ずれを回避する。
 */
const parseYmdToLocalDate = (ymd: string | undefined | null): Date | null => {
  if (!ymd) return null
  const match = /^(\d{4,})-(\d{2})-(\d{2})/.exec(ymd)
  if (!match) return null
  const year = Number(match[1])
  const month = Number(match[2])
  const day = Number(match[3])
  if (month < 1 || month > 12 || day < 1 || day > 31) return null
  const d = new Date(0)
  d.setFullYear(year, month - 1, day)
  d.setHours(0, 0, 0, 0)
  if (
    Number.isNaN(d.getTime()) ||
    d.getFullYear() !== year ||
    d.getMonth() !== month - 1 ||
    d.getDate() !== day
  ) {
    return null
  }
  return d
}

const formatLocalDateToYmd = (val: unknown): string => {
  if (val instanceof Date && !Number.isNaN(val.getTime())) {
    return `${padYear(val.getFullYear())}-${pad2(val.getMonth() + 1)}-${pad2(val.getDate())}`
  }
  if (typeof val === 'string') {
    return formatValueForDateInput(val, 'date')
  }
  return ''
}

const extractDatePart = (value: string | undefined | null): string => {
  if (!value) return ''
  const match = /^(\d{4,}-\d{2}-\d{2})/.exec(value)
  return match ? match[1] : ''
}

const extractTimePart = (value: string | undefined | null): string => {
  if (!value) return ''
  const match = /[T ](\d{2}:\d{2})/.exec(value)
  return match ? match[1] : ''
}

const isBooleanAttrTruthy = (val: unknown): boolean => val === '' || val === true || val === 'true'

const getAttr = (kebab: string, camel?: string): unknown => {
  if (kebab in attrs) return attrs[kebab]
  if (camel && camel in attrs) return attrs[camel]
  return undefined
}

const isDisabled = computed(() => isBooleanAttrTruthy(getAttr('disabled')))
const isReadonly = computed(() => isBooleanAttrTruthy(getAttr('readonly')))
const isClearable = computed(() => isBooleanAttrTruthy(getAttr('clearable')))
const attrHint = computed(() => getAttr('hint') as string | undefined)
const attrPersistentHint = computed(() => isBooleanAttrTruthy(getAttr('persistent-hint', 'persistentHint')))
const attrHideDetails = computed(() => {
  const val = getAttr('hide-details', 'hideDetails')
  if (val === '') return true
  return val as boolean | 'auto' | undefined
})
const attrDensity = computed(() => (getAttr('density') as 'default' | 'comfortable' | 'compact' | undefined) ?? 'compact')
const attrVariant = computed(
  () =>
    (getAttr('variant') as 'outlined' | 'filled' | 'underlined' | 'plain' | 'solo' | 'solo-inverted' | 'solo-filled' | undefined) ??
    'outlined',
)

const displayValue = computed(() => formatValueForDateInput(props.modelValue, inputType.value))
const formattedMin = computed(() => (props.min ? formatValueForDateInput(props.min, inputType.value) : undefined))
const formattedMax = computed(() => (props.max ? formatValueForDateInput(props.max, inputType.value) : undefined))

const baseRules = computed(() => {
  const list: any[] = props.required ? [inputRules.required] : []
  if (props.compareTarget) {
    const target = formatValueForDateInput(props.compareTarget, inputType.value)
    if (props.compareRule === 'before') {
      list.push(inputRules.dateBefore(target))
    } else if (props.compareRule === 'after') {
      list.push(inputRules.dateAfter(target))
    }
  }
  if (props.customRules) {
    list.push(...props.customRules)
  }
  return list
})

// ---- date モード (v-date-input) ----
const dateModel = computed<Date | null>(() => {
  const datePart = inputType.value === 'datetime-local' ? extractDatePart(displayValue.value) : displayValue.value
  return parseYmdToLocalDate(datePart)
})

const minDateObj = computed<Date | undefined>(() => {
  const datePart = inputType.value === 'datetime-local' ? extractDatePart(formattedMin.value) : formattedMin.value
  return parseYmdToLocalDate(datePart) ?? undefined
})

const maxDateObj = computed<Date | undefined>(() => {
  const datePart = inputType.value === 'datetime-local' ? extractDatePart(formattedMax.value) : formattedMax.value
  return parseYmdToLocalDate(datePart) ?? undefined
})

/**
 * v-date-input の validationValue は Date | null になるため、
 * 文字列ベースの既存ルール（inputRules / customRules）がそのまま動くよう正規化して渡す。
 */
const dateModeRules = computed(() =>
  baseRules.value.map((rule) => {
    if (typeof rule !== 'function') return rule
    return (val: unknown) => rule(formatLocalDateToYmd(val))
  }),
)

const onUpdateDateModel = (val: unknown) => {
  if (val == null || val === '') {
    emit('update:modelValue', '')
    return
  }
  const ymd = formatLocalDateToYmd(val)
  if (!ymd) return
  emit('update:modelValue', ymd)
}

// ---- month モード (v-text-field + v-menu + v-month-picker) ----
const monthMenu = ref(false)
const monthMenuRef = ref<{ contentEl?: HTMLElement } | null>(null)
const monthTextFieldRef = ref<{ $el?: HTMLElement } | null>(null)
const monthText = ref('')

const formatMonthDisplay = (ym: string): string => (ym ? ym.replace('-', '/') : '')

watch(
  [displayValue, inputType],
  ([val, type]) => {
    if (type === 'month') {
      monthText.value = formatMonthDisplay(val)
    }
  },
  { immediate: true },
)

const clampMonth = (ym: string): string => {
  if (formattedMin.value && ym < formattedMin.value) return formattedMin.value
  if (formattedMax.value && ym > formattedMax.value) return formattedMax.value
  return ym
}

const parseMonthText = (raw: string): string | null => {
  const trimmed = raw.trim()
  if (!trimmed) return ''
  let match = /^(\d{4,})[\/\-](\d{1,2})$/.exec(trimmed)
  if (!match) {
    match = /^(\d{4})(\d{2})$/.exec(trimmed)
  }
  if (!match) return null
  const year = Number(match[1])
  const month = Number(match[2])
  if (year < 1 || month < 1 || month > 12) return null
  return clampMonth(`${padYear(year)}-${pad2(month)}`)
}

const commitMonthText = () => {
  if (isDisabled.value || isReadonly.value) return
  const parsed = parseMonthText(monthText.value)
  if (parsed === '') {
    monthText.value = ''
    if (displayValue.value !== '') {
      emit('update:modelValue', '')
    }
    return
  }
  if (parsed !== null) {
    monthText.value = formatMonthDisplay(parsed)
    emit('update:modelValue', `${parsed}-01`)
    return
  }
  // 不正な入力は元の有効値へ戻す
  monthText.value = formatMonthDisplay(displayValue.value)
}

const onMonthTextUpdate = (val: string | null) => {
  if (val === null) {
    monthText.value = ''
    emit('update:modelValue', '')
    return
  }
  monthText.value = val
}

const onMonthControlClick = () => {
  if (isDisabled.value || isReadonly.value) return
  monthMenu.value = true
}

const onMonthKeydown = (e: KeyboardEvent) => {
  if (e.key === 'Enter') {
    e.preventDefault()
    commitMonthText()
    monthMenu.value = false
  } else if (e.key === 'Escape') {
    monthMenu.value = false
  }
}

const onMonthBlur = (e: FocusEvent) => {
  const related = e.relatedTarget as Node | null
  if (related && (monthMenuRef.value?.contentEl?.contains(related) || monthTextFieldRef.value?.$el?.contains(related))) {
    return
  }
  commitMonthText()
  monthMenu.value = false
}

const onMonthPickerUpdate = (val: unknown) => {
  if (typeof val === 'string' && /^\d{4,}-\d{2}$/.test(val)) {
    const clamped = clampMonth(val)
    monthText.value = formatMonthDisplay(clamped)
    emit('update:modelValue', `${clamped}-01`)
    monthMenu.value = false
  }
}

// ---- datetime-local モード (v-input + v-date-input + v-time-input) ----
const datetimeInputRef = ref<{ validate?: () => Promise<string[]> } | null>(null)
const isDateFocused = ref(false)
const isTimeFocused = ref(false)

const datePart = computed(() => extractDatePart(displayValue.value))
const timePart = computed(() => extractTimePart(displayValue.value))
const minDatePart = computed(() => extractDatePart(formattedMin.value))
const minTimePart = computed(() => extractTimePart(formattedMin.value))
const maxDatePart = computed(() => extractDatePart(formattedMax.value))
const maxTimePart = computed(() => extractTimePart(formattedMax.value))

const effectiveTimeMin = computed(() =>
  datePart.value && minDatePart.value && datePart.value === minDatePart.value ? minTimePart.value || undefined : undefined,
)

const effectiveTimeMax = computed(() =>
  datePart.value && maxDatePart.value && datePart.value === maxDatePart.value ? maxTimePart.value || undefined : undefined,
)

const datetimeOuterAttrs = computed(() => {
  const out: Record<string, unknown> = {}
  if ('class' in attrs) out.class = attrs.class
  if ('style' in attrs) out.style = attrs.style
  return out
})

const datetimeInnerExtraAttrs = computed(() => {
  const omitted = new Set([
    'class',
    'style',
    'hint',
    'persistent-hint',
    'persistentHint',
    'hide-details',
    'hideDetails',
    'disabled',
    'readonly',
    'clearable',
    'density',
    'variant',
    'rules',
    'error',
    'error-messages',
    'errorMessages',
    'label',
    'placeholder',
  ])
  const out: Record<string, unknown> = {}
  for (const [key, val] of Object.entries(attrs)) {
    if (!omitted.has(key)) {
      out[key] = val
    }
  }
  return out
})

const onUpdateDatetimeDate = (val: unknown) => {
  if (val == null || val === '') {
    emit('update:modelValue', '')
    return
  }
  const nextDate = formatLocalDateToYmd(val)
  if (!nextDate) return
  const nextTime = timePart.value || '00:00'
  // TZオフセットを付けずウォールクロック時刻として保持する
  emit('update:modelValue', `${nextDate}T${nextTime}:00`)
}

const onUpdateDatetimeTime = (val: string | null) => {
  if (!datePart.value) return
  const match = typeof val === 'string' ? /^(\d{2}:\d{2})/.exec(val) : null
  const nextTime = match ? match[1] : '00:00'
  // TZオフセットを付けずウォールクロック時刻として保持する
  emit('update:modelValue', `${datePart.value}T${nextTime}:00`)
}

const onDatetimeFieldFocused = (field: 'date' | 'time', focused: boolean) => {
  if (field === 'date') {
    isDateFocused.value = focused
  } else {
    isTimeFocused.value = focused
  }
  if (!focused && !isDateFocused.value && !isTimeFocused.value) {
    datetimeInputRef.value?.validate?.()
  }
}

const dateLabel = computed(() => props.labelDaily || '日')
const monthLabel = computed(() => props.labelMonthly || '月')
const datetimeDateLabel = computed(() => props.labelDaily || '日付')
</script>

<template>
  <!-- 月単位: v-text-field + v-menu + v-month-picker -->
  <v-text-field
    v-if="inputType === 'month'"
    ref="monthTextFieldRef"
    v-bind="$attrs"
    :model-value="monthText"
    :validation-value="displayValue"
    :label="monthLabel"
    placeholder="yyyy/mm"
    prepend-inner-icon="$calendar"
    :density="attrDensity"
    :variant="attrVariant"
    :rules="baseRules"
    autocomplete="off"
    @update:model-value="onMonthTextUpdate"
    @click:control="onMonthControlClick"
    @keydown="onMonthKeydown"
    @blur="onMonthBlur"
  >
    <v-menu
      ref="monthMenuRef"
      v-model="monthMenu"
      activator="parent"
      location="bottom start"
      min-width="0"
      :close-on-content-click="false"
      :open-on-click="false"
    >
      <v-month-picker
        :model-value="displayValue || undefined"
        :min="formattedMin"
        :max="formattedMax"
        :disabled="isDisabled"
        :readonly="isReadonly"
        color="primary"
        hide-header
        @update:model-value="onMonthPickerUpdate"
      />
    </v-menu>
  </v-text-field>

  <!-- 日時単位: v-input + v-date-input + v-time-input -->
  <v-input
    v-else-if="inputType === 'datetime-local'"
    ref="datetimeInputRef"
    v-bind="datetimeOuterAttrs"
    class="date-input-datetime"
    :model-value="displayValue"
    :rules="baseRules"
    :hint="attrHint"
    :persistent-hint="attrPersistentHint"
    :hide-details="attrHideDetails"
    :disabled="isDisabled"
    :readonly="isReadonly"
    :focused="isDateFocused || isTimeFocused"
    :density="attrDensity"
  >
    <template #default="{ isValid }">
      <div class="date-input-datetime__fields">
        <v-date-input
          v-bind="datetimeInnerExtraAttrs"
          class="date-input-datetime__date"
          :model-value="dateModel"
          :label="datetimeDateLabel"
          :min="minDateObj"
          :max="maxDateObj"
          :disabled="isDisabled"
          :readonly="isReadonly"
          :clearable="isClearable"
          :error="isValid.value === false"
          :density="attrDensity"
          :variant="attrVariant"
          :rules="[]"
          prepend-icon=""
          prepend-inner-icon="$calendar"
          input-format="yyyy/mm/dd"
          placeholder="yyyy/mm/dd"
          color="primary"
          hide-details
          autocomplete="off"
          @update:model-value="onUpdateDatetimeDate"
          @update:focused="onDatetimeFieldFocused('date', $event)"
        />
        <v-time-input
          v-bind="datetimeInnerExtraAttrs"
          class="date-input-datetime__time"
          :model-value="timePart || null"
          label="時刻"
          format="24hr"
          :min="effectiveTimeMin"
          :max="effectiveTimeMax"
          :disabled="isDisabled || !datePart"
          :readonly="isReadonly"
          :error="isValid.value === false"
          :density="attrDensity"
          :variant="attrVariant"
          :rules="[]"
          prepend-icon=""
          prepend-inner-icon="$clock"
          color="primary"
          hide-details
          autocomplete="off"
          @update:model-value="onUpdateDatetimeTime"
          @update:focused="onDatetimeFieldFocused('time', $event)"
        />
      </div>
    </template>
  </v-input>

  <!-- 日単位: v-date-input -->
  <v-date-input
    v-else
    v-bind="$attrs"
    :model-value="dateModel"
    :label="dateLabel"
    :min="minDateObj"
    :max="maxDateObj"
    :density="attrDensity"
    :variant="attrVariant"
    :rules="dateModeRules"
    prepend-icon=""
    prepend-inner-icon="$calendar"
    input-format="yyyy/mm/dd"
    placeholder="yyyy/mm/dd"
    color="primary"
    autocomplete="off"
    @update:model-value="onUpdateDateModel"
  />
</template>

<style scoped>
.date-input-datetime :deep(.v-input__control) {
  width: 100%;
}

.date-input-datetime__fields {
  display: flex;
  align-items: flex-start;
  gap: 8px;
  width: 100%;
  flex-wrap: wrap;
}

.date-input-datetime__date {
  flex: 1 1 156px;
  min-width: 0;
}

.date-input-datetime__time {
  flex: 0 0 116px;
  width: 116px;
}
</style>
