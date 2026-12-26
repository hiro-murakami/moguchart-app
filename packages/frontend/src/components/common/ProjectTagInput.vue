<script setup lang="ts">
import { computed, nextTick, ref, watch } from 'vue'
import type { ProjectTag } from '@functions/types/shared'
import { getContrastColor } from '@/modules/utils'
import {
  PROJECT_TAG_COLOR_PRESETS,
  getDefaultTagColor,
  normalizeProjectTags,
} from '@/modules/projectTags'

const MAX_TAG_LENGTH = 48

const props = withDefaults(
  defineProps<{
    availableTags?: ProjectTag[]
    label?: string
    placeholder?: string
    showSuggestions?: boolean
  }>(),
  {
    availableTags: () => [],
    label: 'タグを追加',
    placeholder: 'タグ名を入力または候補から選択',
    showSuggestions: true,
  },
)

const modelValue = defineModel<ProjectTag[]>({ default: () => [] })

const searchInput = ref('')
const comboboxValue = ref<ProjectTag | string | null>(null)
const pendingColor = ref<string>(PROJECT_TAG_COLOR_PRESETS[0])
const hasManualColor = ref(false)
const colorMenuOpen = ref(false)
const editingColorTagKey = ref<string | null>(null)
const inputError = ref('')

const getRawTag = (item: any): ProjectTag => item?.raw ?? item

const assignedKeySet = computed(
  () => new Set(modelValue.value.map((t) => t.name.trim().toLowerCase())),
)

/** まだ付与されていない既存タグ候補 */
const unassignedCandidates = computed<ProjectTag[]>(() =>
  props.availableTags.filter((t) => !assignedKeySet.value.has(t.name.trim().toLowerCase())),
)

/** クイック追加チップとして並べる候補（最大12件） */
const quickSuggestions = computed<ProjectTag[]>(() => unassignedCandidates.value.slice(0, 12))

/** 入力文字列に応じてデフォルト色を自動プレビュー（手動変更していない場合） */
watch(searchInput, (val) => {
  inputError.value = ''
  if (hasManualColor.value) return
  const trimmed = (val ?? '').trim()
  if (!trimmed) {
    pendingColor.value = PROJECT_TAG_COLOR_PRESETS[0]
    return
  }
  const matched = props.availableTags.find(
    (t) => t.name.trim().toLowerCase() === trimmed.toLowerCase(),
  )
  pendingColor.value = matched ? matched.color : getDefaultTagColor(trimmed)
})

const resetInput = () => {
  comboboxValue.value = null
  searchInput.value = ''
  hasManualColor.value = false
  pendingColor.value = PROJECT_TAG_COLOR_PRESETS[0]
  inputError.value = ''
}

const addTag = (name: string, color?: string): boolean => {
  const trimmed = name.trim()
  if (!trimmed) return false
  if (trimmed.length > MAX_TAG_LENGTH) {
    inputError.value = `${MAX_TAG_LENGTH}文字以内で入力してください`
    return false
  }

  const key = trimmed.toLowerCase()
  const existingIdx = modelValue.value.findIndex((t) => t.name.trim().toLowerCase() === key)
  const resolvedColor =
    color ||
    props.availableTags.find((t) => t.name.trim().toLowerCase() === key)?.color ||
    getDefaultTagColor(trimmed)

  if (existingIdx !== -1) {
    // 既存タグの色だけ更新
    const updated = modelValue.value.map((t, idx) =>
      idx === existingIdx ? { ...t, color: resolvedColor } : t,
    )
    modelValue.value = normalizeProjectTags(updated)
  } else {
    modelValue.value = normalizeProjectTags([
      ...modelValue.value,
      { name: trimmed, color: resolvedColor },
    ])
  }
  return true
}

const handleComboboxSelect = (val: ProjectTag | string | null) => {
  if (!val) return
  if (typeof val === 'object' && 'name' in val) {
    if (addTag(val.name, val.color)) {
      nextTick(() => resetInput())
    }
  }
}

const addTagFromInput = (): boolean => {
  const raw =
    typeof comboboxValue.value === 'string'
      ? comboboxValue.value
      : comboboxValue.value?.name || searchInput.value
  const trimmed = (raw ?? '').trim()
  if (!trimmed) return false

  const matched = props.availableTags.find(
    (t) => t.name.trim().toLowerCase() === trimmed.toLowerCase(),
  )
  const colorToUse = hasManualColor.value
    ? pendingColor.value
    : matched?.color || pendingColor.value || getDefaultTagColor(trimmed)

  if (addTag(trimmed, colorToUse)) {
    nextTick(() => resetInput())
    return true
  }
  return false
}

const handleKeydownEnter = (e: KeyboardEvent) => {
  if (e.isComposing) return
  nextTick(() => {
    const raw =
      typeof comboboxValue.value === 'string'
        ? comboboxValue.value
        : searchInput.value
    if ((raw ?? '').trim()) {
      addTagFromInput()
    }
  })
}

const selectPendingColor = (color: string) => {
  pendingColor.value = color
  hasManualColor.value = true
  colorMenuOpen.value = false
}

const handlePendingNativeColor = (e: Event) => {
  const target = e.target as HTMLInputElement
  if (target.value) {
    pendingColor.value = target.value
    hasManualColor.value = true
  }
}

const removeTag = (tagName: string) => {
  const key = tagName.trim().toLowerCase()
  modelValue.value = modelValue.value.filter((t) => t.name.trim().toLowerCase() !== key)
  if (editingColorTagKey.value === key) {
    editingColorTagKey.value = null
  }
}

const updateTagColor = (tagName: string, color: string, closeMenu = true) => {
  const key = tagName.trim().toLowerCase()
  modelValue.value = modelValue.value.map((t) =>
    t.name.trim().toLowerCase() === key ? { ...t, color } : t,
  )
  if (closeMenu) {
    editingColorTagKey.value = null
  }
}

const handleExistingNativeColor = (tagName: string, e: Event) => {
  const target = e.target as HTMLInputElement
  if (target.value) {
    updateTagColor(tagName, target.value, false)
  }
}

/** 未確定の入力テキストがあれば確定してタグ一覧へ追加する（保存・OK押下前用） */
const commitPendingInput = (): boolean => {
  const raw =
    typeof comboboxValue.value === 'string'
      ? comboboxValue.value
      : searchInput.value
  const trimmed = (raw ?? '').trim()
  if (!trimmed) return true
  return addTagFromInput()
}

defineExpose({
  commitPendingInput,
})
</script>

<template>
  <div class="project-tag-input">
    <!-- 付与済みタグ一覧 -->
    <div v-if="modelValue.length > 0" class="d-flex flex-wrap align-center mb-2" style="gap: 6px">
      <v-menu
        v-for="tag in modelValue"
        :key="tag.name.toLowerCase()"
        :model-value="editingColorTagKey === tag.name.toLowerCase()"
        @update:model-value="
          (open: boolean) => (editingColorTagKey = open ? tag.name.toLowerCase() : null)
        "
        :close-on-content-click="false"
        location="bottom start"
      >
        <template #activator="{ props: menuProps }">
          <v-chip
            v-bind="menuProps"
            :color="tag.color"
            :style="{ color: getContrastColor(tag.color) }"
            variant="flat"
            size="small"
            label
            closable
            class="font-weight-medium tag-chip-editable"
            title="クリックで色を変更"
            @click:close.stop="removeTag(tag.name)"
          >
            <v-icon icon="mdi-tag" size="x-small" class="mr-1" />
            <span>{{ tag.name }}</span>
          </v-chip>
        </template>
        <v-card density="compact" class="pa-3 color-popover-card" elevation="6">
          <div class="text-caption text-medium-emphasis mb-2">「{{ tag.name }}」の色を変更</div>
          <div class="color-swatch-grid mb-2">
            <button
              v-for="preset in PROJECT_TAG_COLOR_PRESETS"
              :key="preset"
              type="button"
              class="color-swatch-btn"
              :class="{ 'is-selected': tag.color.toLowerCase() === preset.toLowerCase() }"
              :style="{ backgroundColor: preset }"
              :title="preset"
              @click="updateTagColor(tag.name, preset)"
            />
          </div>
          <label class="custom-color-row text-caption">
            <span>カスタム色</span>
            <input
              type="color"
              :value="tag.color"
              class="native-color-input"
              @input="handleExistingNativeColor(tag.name, $event)"
            />
          </label>
        </v-card>
      </v-menu>
    </div>

    <!-- タグ追加入力行 -->
    <div class="d-flex align-start" style="gap: 8px">
      <v-combobox
        v-model="comboboxValue"
        v-model:search="searchInput"
        :items="unassignedCandidates"
        item-title="name"
        return-object
        :label="label"
        :placeholder="placeholder"
        variant="outlined"
        density="compact"
        :error-messages="inputError"
        hide-details="auto"
        hide-no-data
        clearable
        autocomplete="off"
        class="flex-grow-1"
        @update:model-value="handleComboboxSelect"
        @keydown.enter="handleKeydownEnter"
      >
        <template #prepend-inner>
          <v-menu v-model="colorMenuOpen" :close-on-content-click="false" location="bottom start">
            <template #activator="{ props: menuProps }">
              <button
                v-bind="menuProps"
                type="button"
                class="pending-color-pip mr-1"
                :style="{ backgroundColor: pendingColor }"
                title="追加するタグの色を選択"
                @mousedown.prevent
                @click.stop
              />
            </template>
            <v-card density="compact" class="pa-3 color-popover-card" elevation="6">
              <div class="text-caption text-medium-emphasis mb-2">タグの色を選択</div>
              <div class="color-swatch-grid mb-2">
                <button
                  v-for="preset in PROJECT_TAG_COLOR_PRESETS"
                  :key="preset"
                  type="button"
                  class="color-swatch-btn"
                  :class="{ 'is-selected': pendingColor.toLowerCase() === preset.toLowerCase() }"
                  :style="{ backgroundColor: preset }"
                  :title="preset"
                  @click="selectPendingColor(preset)"
                />
              </div>
              <label class="custom-color-row text-caption">
                <span>カスタム色</span>
                <input
                  type="color"
                  :value="pendingColor"
                  class="native-color-input"
                  @input="handlePendingNativeColor"
                />
              </label>
            </v-card>
          </v-menu>
        </template>
        <template #item="{ props: itemProps, item }">
          <v-list-item v-bind="itemProps" title="">
            <template #prepend>
              <v-chip
                :color="getRawTag(item).color"
                :style="{ color: getContrastColor(getRawTag(item).color) }"
                variant="flat"
                size="x-small"
                label
                class="font-weight-medium"
              >
                <v-icon icon="mdi-tag" size="x-small" class="mr-1" />
                {{ getRawTag(item).name }}
              </v-chip>
            </template>
          </v-list-item>
        </template>
      </v-combobox>

      <v-btn
        color="primary"
        variant="tonal"
        density="comfortable"
        prepend-icon="mdi-plus"
        class="mt-1 flex-shrink-0"
        :disabled="!(typeof comboboxValue === 'string' ? comboboxValue : searchInput ?? '').trim()"
        @click="addTagFromInput"
      >
        追加
      </v-btn>
    </div>

    <!-- 既存タグからのワンクリック候補 -->
    <div
      v-if="showSuggestions && quickSuggestions.length > 0"
      class="d-flex flex-wrap align-center mt-2"
      style="gap: 4px"
    >
      <span class="text-caption text-medium-emphasis mr-1">既存のタグ:</span>
      <v-chip
        v-for="candidate in quickSuggestions"
        :key="candidate.name.toLowerCase()"
        size="x-small"
        variant="outlined"
        label
        class="suggestion-chip"
        @click="addTag(candidate.name, candidate.color)"
      >
        <span class="suggestion-dot mr-1" :style="{ backgroundColor: candidate.color }" />
        <span>+ {{ candidate.name }}</span>
      </v-chip>
    </div>
  </div>
</template>

<style scoped>
.tag-chip-editable {
  cursor: pointer;
}

.pending-color-pip {
  width: 18px;
  height: 18px;
  border-radius: 50%;
  border: 1.5px solid rgba(var(--v-border-color), 0.5);
  cursor: pointer;
  flex-shrink: 0;
  transition: transform 0.12s ease;
}

.pending-color-pip:hover {
  transform: scale(1.12);
}

.color-popover-card {
  min-width: 212px;
}

.color-swatch-grid {
  display: grid;
  grid-template-columns: repeat(7, 22px);
  gap: 6px;
}

.color-swatch-btn {
  width: 22px;
  height: 22px;
  border-radius: 50%;
  border: 2px solid transparent;
  cursor: pointer;
  transition: transform 0.12s ease;
}

.color-swatch-btn:hover {
  transform: scale(1.14);
}

.color-swatch-btn.is-selected {
  border-color: rgb(var(--v-theme-on-surface));
  box-shadow: 0 0 0 1px rgba(var(--v-theme-surface), 0.9) inset;
}

.custom-color-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding-top: 6px;
  border-top: 1px solid rgba(var(--v-border-color), var(--v-border-opacity));
  cursor: pointer;
}

.native-color-input {
  width: 36px;
  height: 22px;
  padding: 0;
  border: none;
  background: transparent;
  cursor: pointer;
}

.suggestion-chip {
  cursor: pointer;
}

.suggestion-dot {
  display: inline-block;
  width: 8px;
  height: 8px;
  border-radius: 50%;
  flex-shrink: 0;
}
</style>
