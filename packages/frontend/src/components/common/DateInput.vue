<script setup lang="ts">
import { computed, onBeforeUnmount, ref } from 'vue'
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

const textFieldRef = ref<{ $el?: HTMLElement } | null>(null)
let pendingStepDirection: 'down' | 'up' | null = null
let pendingInputEl: HTMLInputElement | null = null
let clearPendingTimer: ReturnType<typeof setTimeout> | null = null

const clearPendingStepState = () => {
  pendingStepDirection = null
  pendingInputEl = null
  if (clearPendingTimer !== null) {
    clearTimeout(clearPendingTimer)
    clearPendingTimer = null
  }
}

onBeforeUnmount(() => {
  clearPendingStepState()
})

const extractYear = (value: string | undefined | null): number | null => {
  if (!value) return null
  const match = /^(\d{4,})-/.exec(value)
  return match ? Number(match[1]) : null
}

const onKeydown = (e: KeyboardEvent) => {
  if (e.key === 'ArrowDown' || e.key === 'PageDown' || e.key === 'ArrowUp' || e.key === 'PageUp') {
    clearPendingStepState()
    pendingStepDirection = e.key === 'ArrowDown' || e.key === 'PageDown' ? 'down' : 'up'
    pendingInputEl = e.target instanceof HTMLInputElement ? e.target : null
    clearPendingTimer = setTimeout(() => {
      pendingStepDirection = null
      pendingInputEl = null
      clearPendingTimer = null
    }, 100)
  } else {
    clearPendingStepState()
  }
}

const inputType = computed(() => {
  return props.type || 'date'
})

const displayValue = computed(() => {
  return formatValueForDateInput(props.modelValue, inputType.value)
})

const defaultMax = computed(() => {
  if (inputType.value === 'month') return '9999-12'
  if (inputType.value === 'datetime-local') return '9999-12-31T23:59'
  return '9999-12-31'
})

const formattedMin = computed(() => {
  return props.min ? formatValueForDateInput(props.min, inputType.value) : undefined
})

const formattedMax = computed(() => {
  if (props.max) return formatValueForDateInput(props.max, inputType.value)
  // min のみ指定すると Chromium が下限で下矢印を押した際に 275760 年へ循環し、
  // 9/14〜12/31（月単位では 10〜12月）が無効日時 (el.value === "") になるため 4桁年上限を補完する
  if (props.min) return defaultMax.value
  return undefined
})

const onUpdateModelValue = (val: string | null) => {
  const stepDirection = pendingStepDirection
  const inputEl = pendingInputEl
  clearPendingStepState()

  const prevDisplay = displayValue.value
  let newValue = val || ''

  // Chromium の <input type="month|date|datetime-local"> は min/max 境界で矢印キーを押すと
  // 反対側の極端値（275760 年・9999 年・0001 年）へ循環したり、275760-09-13 超過・非閏年 2/29 で
  // 無効値 (el.value === "") になったりするため、境界超過のラップアラウンドを検知したら元の値で止める
  if (stepDirection && prevDisplay) {
    const prevYear = extractYear(prevDisplay)
    const nextYear = extractYear(newValue)
    const minYear = extractYear(formattedMin.value) ?? 1
    const maxYear = extractYear(formattedMax.value) ?? 275760

    const wrappedDown =
      stepDirection === 'down' &&
      prevYear !== null &&
      ((nextYear !== null && nextYear > prevYear) ||
        (!newValue && (prevYear <= minYear || inputType.value === 'month' || !/-02-29/.test(prevDisplay))))
    const wrappedUp =
      stepDirection === 'up' &&
      prevYear !== null &&
      ((nextYear !== null && nextYear < prevYear) || (!newValue && prevYear >= maxYear))

    if (wrappedDown || wrappedUp) {
      const el = inputEl ?? textFieldRef.value?.$el?.querySelector('input')
      if (el) {
        el.value = prevDisplay
      }
      return
    }
  }

  if (newValue) {
    if (inputType.value === 'month' && /^\d{4,}-\d{2}$/.test(newValue)) {
      newValue = `${newValue}-01`
    } else if (inputType.value === 'datetime-local') {
      // TZオフセットを付けずウォールクロック時刻として保持する
      // dayjs(val).format() は "+09:00" 付きになりバックエンドでUTC変換されて9時間ずれるため使用しない
      newValue = /^\d{4,}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(newValue) ? `${newValue}:00` : newValue // "YYYY-MM-DDTHH:mm" → "YYYY-MM-DDTHH:mm:ss"
    }
  }
  emit('update:modelValue', newValue)
}

const label = computed(() => {
  if (inputType.value === 'month') return props.labelMonthly || '月'
  if (inputType.value === 'datetime-local') return props.labelDatetime || '日時'
  return props.labelDaily || '日'
})

const rules = computed(() => {
  const baseRules: any[] = props.required ? [inputRules.required] : []
  if (props.compareTarget) {
    const target = formatValueForDateInput(props.compareTarget, inputType.value)

    if (props.compareRule === 'before') {
      baseRules.push(inputRules.dateBefore(target))
    } else if (props.compareRule === 'after') {
      baseRules.push(inputRules.dateAfter(target))
    }
  }
  if (props.customRules) {
    baseRules.push(...props.customRules)
  }
  return baseRules
})
</script>

<template>
  <v-text-field
    ref="textFieldRef"
    v-bind="$attrs"
    :model-value="displayValue"
    @update:model-value="onUpdateModelValue"
    @keydown="onKeydown"
    @blur="clearPendingStepState"
    @mousedown="clearPendingStepState"
    :label="label"
    :type="inputType"
    :min="formattedMin"
    :max="formattedMax"
    density="compact"
    variant="outlined"
    :rules="rules"
  />
</template>
