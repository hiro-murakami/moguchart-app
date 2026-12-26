<script setup lang="ts">
import type { Project } from '@functions/types/shared'
import { useProjectListDialog, type ProjectListTab } from './composables/useProjectListDialog'
import { getContrastColor, toDateString } from '@/modules/utils'
import { UNTAGGED_VALUE } from '@/modules/constants'
import ProjectTagEditDialog from './ProjectTagEditDialog.vue'
import { mergeProps, ref, watch } from 'vue'

const props = defineProps<{
  modelValue: boolean
}>()

const emit = defineEmits<{
  (e: 'update:modelValue', value: boolean): void
  (e: 'select', projectId: string): void
  (e: 'update'): void
}>()

const {
  filteredProjects,
  tabCounts,
  currentTabTags,
  untaggedCount,
  allAvailableTags,
  loading,
  saving,
  duplicateSaving,
  deleting,
  downloading,
  restoring,
  archiving,
  tagSaving,
  activeTab,
  selectTab,
  showArchived,
  isStarred,
  toggleStar,
  searchQuery,
  includedTags,
  excludedTags,
  hasActiveTagFilter,
  isTagIncluded,
  isTagExcluded,
  toggleIncludeTag,
  toggleExcludeTag,
  removeIncludedTag,
  removeExcludedTag,
  clearTagFilters,
  clearAllFilters,
  getTagColor,
  getTagDisplayName,
  getNormalizedTags,
  highlightText,
  isProjectDetailDialogVisible,
  projectToEdit,
  isDuplicateMode,
  initialGranularity,
  isSlideScheduleDialogVisible,
  slideScheduleSaving,
  isTagEditDialogVisible,
  projectToEditTags,
  headers,
  selectProject,
  editProject,
  openTagEditDialog,
  saveProjectTags,
  newProject,
  saveProject,
  deleteProject,
  duplicateProject,
  downloadProjectJson,
  restoreProjectFromFile,
  restoreProjectFromFolder,
  archiveProject,
  unarchiveProject,
  handleOpenSlideSchedule,
  handleSlideSchedule,
  close,
} = useProjectListDialog(props, emit)

const tabItems: { value: ProjectListTab; label: string; icon: string }[] = [
  { value: 'my', label: 'マイプロジェクト', icon: 'mdi-folder-account-outline' },
  { value: 'public', label: '公開プロジェクト', icon: 'mdi-earth' },
  { value: 'starred', label: 'スター付き', icon: 'mdi-star-outline' },
  { value: 'archived', label: 'アーカイブ済', icon: 'mdi-archive-outline' },
]

const fileInput = ref<HTMLInputElement | null>(null)
const folderInput = ref<HTMLInputElement | null>(null)
const tableAreaRef = ref<HTMLElement | null>(null)
const activeTooltipKey = ref<string | null>(null)

const handleTooltipUpdate = (key: string, isOpen: boolean) => {
  if (!isOpen) {
    if (activeTooltipKey.value === key) {
      activeTooltipKey.value = null
    }
    return
  }
  const el = tableAreaRef.value?.querySelector<HTMLElement>(`[data-clamp-key="${CSS.escape(key)}"]`)
  if (el && (el.scrollHeight > el.clientHeight + 1 || el.scrollWidth > el.clientWidth + 1)) {
    activeTooltipKey.value = key
  }
}

watch([() => props.modelValue, activeTab, searchQuery, includedTags, excludedTags], () => {
  activeTooltipKey.value = null
})

const handleRestoreFileClick = () => {
  fileInput.value?.click()
}

const handleRestoreFolderClick = () => {
  folderInput.value?.click()
}

const handleFileChange = (e: Event) => {
  const target = e.target as HTMLInputElement
  if (target.files && target.files.length > 0) {
    const file = target.files[0]
    if (file) {
      restoreProjectFromFile(file)
    }
  }
  target.value = ''
}

const handleFolderChange = (e: Event) => {
  const target = e.target as HTMLInputElement
  if (target.files && target.files.length > 0) {
    restoreProjectFromFolder(Array.from(target.files))
  }
  target.value = ''
}

const getGranularityMeta = (granularity?: string) => {
  if (granularity === 'monthly') {
    return { label: '月単位', color: 'indigo', icon: 'mdi-calendar-month' }
  }
  if (granularity === 'hourly') {
    return { label: '時間単位', color: 'orange', icon: 'mdi-clock-outline' }
  }
  return { label: '日単位', color: 'teal', icon: 'mdi-calendar-today' }
}
</script>

<template>
  <v-dialog
    :model-value="modelValue"
    @update:model-value="emit('update:modelValue', $event)"
    max-width="1400px"
    min-height="min(700px, calc(100dvh - 48px))"
    scrollable
  >
    <v-card v-draggable-dialog class="project-list-card">
      <v-card-title class="d-flex justify-space-between align-center pt-5 px-6 pb-3 flex-shrink-0">
        <span>プロジェクト一覧</span>
        <v-btn icon="mdi-close" variant="text" density="comfortable" @click="close"></v-btn>
      </v-card-title>
      <v-card-text class="px-6 pb-6 pt-0 project-list-card-text">
        <div class="project-list-body">
          <!-- 左サイドバー（4タブ ＋ タグ絞り込み） -->
          <div class="project-sidebar flex-shrink-0 mr-4">
            <v-tabs
              :model-value="activeTab"
              @update:model-value="(val: unknown) => selectTab(val as ProjectListTab)"
              direction="vertical"
              density="compact"
              color="primary"
              class="project-tabs flex-shrink-0"
            >
              <v-tab
                v-for="tab in tabItems"
                :key="tab.value"
                :value="tab.value"
                class="text-body-2 project-tab-item"
              >
                <v-icon :icon="tab.icon" size="small" class="mr-2 flex-shrink-0" />
                <span class="text-truncate flex-grow-1 text-left">{{ tab.label }}</span>
                <span class="tab-count text-caption ml-2">{{ tabCounts[tab.value] }}</span>
              </v-tab>
            </v-tabs>

            <v-divider class="my-3 flex-shrink-0" />

            <!-- タグ絞り込みセクション -->
            <div class="sidebar-tags-section">
              <div class="d-flex align-center justify-space-between px-2 mb-1 flex-shrink-0">
                <span class="text-caption font-weight-bold text-medium-emphasis d-flex align-center">
                  <v-icon icon="mdi-tag-multiple-outline" size="x-small" class="mr-1" />
                  タグで絞り込み
                </span>
                <v-btn
                  v-if="hasActiveTagFilter"
                  variant="text"
                  size="x-small"
                  color="primary"
                  density="compact"
                  @click="clearTagFilters"
                >
                  クリア
                </v-btn>
              </div>

              <div v-if="currentTabTags.length === 0" class="px-2 py-2 text-caption text-medium-emphasis">
                タグはまだ設定されていません
              </div>

              <div v-else class="sidebar-tag-list">
                <div
                  v-for="tag in currentTabTags"
                  :key="tag.name.toLowerCase()"
                  class="sidebar-tag-item"
                  :class="{
                    'is-included': isTagIncluded(tag.name),
                    'is-excluded': isTagExcluded(tag.name),
                  }"
                  :title="
                    isTagIncluded(tag.name)
                      ? `「${tag.name}」の絞り込みを解除`
                      : `「${tag.name}」で絞り込む`
                  "
                  @click="toggleIncludeTag(tag.name)"
                >
                  <v-icon
                    v-if="isTagIncluded(tag.name)"
                    icon="mdi-check"
                    size="14"
                    color="primary"
                    class="mr-1 flex-shrink-0"
                  />
                  <span
                    class="sidebar-tag-dot mr-2 flex-shrink-0"
                    :style="{ backgroundColor: tag.color }"
                  />
                  <span class="sidebar-tag-name text-body-2 text-truncate flex-grow-1">
                    {{ tag.name }}
                  </span>
                  <span class="sidebar-tag-count text-caption ml-1 flex-shrink-0">
                    {{ tag.count }}
                  </span>
                  <TooltipBtn
                    :tooltip="isTagExcluded(tag.name) ? '除外を解除' : 'このタグを除外'"
                    location="right"
                    :icon="isTagExcluded(tag.name) ? 'mdi-eye-off' : 'mdi-eye-off-outline'"
                    :color="isTagExcluded(tag.name) ? 'error' : undefined"
                    variant="text"
                    size="x-small"
                    density="compact"
                    class="sidebar-tag-exclude-btn ml-1 flex-shrink-0"
                    :class="{ 'is-active': isTagExcluded(tag.name) }"
                    @click.stop="toggleExcludeTag(tag.name)"
                  />
                </div>

                <!-- タグなし -->
                <div
                  v-if="untaggedCount > 0"
                  class="sidebar-tag-item sidebar-untagged-item"
                  :class="{
                    'is-included': isTagIncluded(UNTAGGED_VALUE),
                    'is-excluded': isTagExcluded(UNTAGGED_VALUE),
                  }"
                  :title="
                    isTagIncluded(UNTAGGED_VALUE)
                      ? '「タグなし」の絞り込みを解除'
                      : 'タグが付いていないプロジェクトを表示'
                  "
                  @click="toggleIncludeTag(UNTAGGED_VALUE)"
                >
                  <v-icon
                    v-if="isTagIncluded(UNTAGGED_VALUE)"
                    icon="mdi-check"
                    size="14"
                    color="primary"
                    class="mr-1 flex-shrink-0"
                  />
                  <v-icon
                    icon="mdi-tag-off-outline"
                    size="14"
                    class="mr-2 flex-shrink-0 text-medium-emphasis"
                  />
                  <span class="sidebar-tag-name text-body-2 text-truncate flex-grow-1 text-medium-emphasis">
                    タグなし
                  </span>
                  <span class="sidebar-tag-count text-caption ml-1 flex-shrink-0">
                    {{ untaggedCount }}
                  </span>
                  <TooltipBtn
                    :tooltip="isTagExcluded(UNTAGGED_VALUE) ? '除外を解除' : 'タグなしを除外'"
                    location="right"
                    :icon="isTagExcluded(UNTAGGED_VALUE) ? 'mdi-eye-off' : 'mdi-eye-off-outline'"
                    :color="isTagExcluded(UNTAGGED_VALUE) ? 'error' : undefined"
                    variant="text"
                    size="x-small"
                    density="compact"
                    class="sidebar-tag-exclude-btn ml-1 flex-shrink-0"
                    :class="{ 'is-active': isTagExcluded(UNTAGGED_VALUE) }"
                    @click.stop="toggleExcludeTag(UNTAGGED_VALUE)"
                  />
                </div>
              </div>
            </div>
          </div>

          <!-- テーブルエリア -->
          <div ref="tableAreaRef" class="project-table-area">
            <div class="d-flex align-center flex-wrap my-2 flex-shrink-0" style="gap: 12px">
              <v-text-field
                v-model="searchQuery"
                prepend-inner-icon="mdi-magnify"
                label="プロジェクト名・説明・タグで検索"
                variant="outlined"
                density="compact"
                hide-details
                clearable
                class="flex-grow-1"
                style="min-width: 200px"
                autocomplete="off"
              />
              <input ref="fileInput" type="file" accept=".json,.zip" style="display: none" @change="handleFileChange" />
              <input
                ref="folderInput"
                type="file"
                webkitdirectory
                multiple
                style="display: none"
                @change="handleFolderChange"
              />
              <v-menu :disabled="restoring">
                <template v-slot:activator="{ props }">
                  <v-btn
                    color="secondary"
                    prepend-icon="mdi-upload"
                    class="text-body-medium flex-shrink-0"
                    :loading="restoring"
                    v-bind="props"
                  >
                    バックアップから復元
                  </v-btn>
                </template>
                <v-list density="compact">
                  <v-list-item @click="handleRestoreFileClick">
                    <template v-slot:prepend>
                      <v-icon icon="mdi-file-upload-outline" size="small" class="mr-2"></v-icon>
                    </template>
                    <v-list-item-title>ファイルから復元 (ZIP / JSON)</v-list-item-title>
                  </v-list-item>
                  <v-list-item @click="handleRestoreFolderClick">
                    <template v-slot:prepend>
                      <v-icon icon="mdi-folder-upload-outline" size="small" class="mr-2"></v-icon>
                    </template>
                    <v-list-item-title>フォルダから復元</v-list-item-title>
                  </v-list-item>
                </v-list>
              </v-menu>
              <v-menu>
                <template v-slot:activator="{ props }">
                  <v-btn color="primary" prepend-icon="mdi-plus" class="text-body-medium flex-shrink-0" v-bind="props">
                    新規作成
                  </v-btn>
                </template>
                <v-list density="compact">
                  <v-list-item @click="newProject('hourly')">
                    <template v-slot:prepend>
                      <v-icon icon="mdi-clock-outline" size="small" class="mr-2"></v-icon>
                    </template>
                    <v-list-item-title>時間単位</v-list-item-title>
                  </v-list-item>
                  <v-list-item @click="newProject('daily')">
                    <template v-slot:prepend>
                      <v-icon icon="mdi-calendar-today" size="small" class="mr-2"></v-icon>
                    </template>
                    <v-list-item-title>日単位</v-list-item-title>
                  </v-list-item>
                  <v-list-item @click="newProject('monthly')">
                    <template v-slot:prepend>
                      <v-icon icon="mdi-calendar-month" size="small" class="mr-2"></v-icon>
                    </template>
                    <v-list-item-title>月単位</v-list-item-title>
                  </v-list-item>
                </v-list>
              </v-menu>
            </div>

            <!-- 適用中のタグフィルターバー -->
            <div
              v-if="hasActiveTagFilter"
              class="active-filter-bar d-flex align-center flex-wrap mb-2 px-2 py-1 flex-shrink-0"
              style="gap: 6px"
            >
              <span class="text-caption text-medium-emphasis mr-1">絞り込み中:</span>
              <v-chip
                v-for="tagKey in includedTags"
                :key="`inc-${tagKey.toLowerCase()}`"
                :color="getTagColor(tagKey)"
                :style="{ color: getContrastColor(getTagColor(tagKey)) }"
                variant="flat"
                size="x-small"
                label
                closable
                class="font-weight-medium"
                @click:close="removeIncludedTag(tagKey)"
              >
                <v-icon
                  :icon="tagKey === UNTAGGED_VALUE ? 'mdi-tag-off-outline' : 'mdi-tag'"
                  size="12"
                  class="mr-1"
                />
                {{ getTagDisplayName(tagKey) }}
              </v-chip>
              <v-chip
                v-for="tagKey in excludedTags"
                :key="`exc-${tagKey.toLowerCase()}`"
                color="error"
                variant="tonal"
                size="x-small"
                label
                closable
                class="font-weight-medium"
                @click:close="removeExcludedTag(tagKey)"
              >
                <v-icon icon="mdi-eye-off" size="12" class="mr-1" />
                除外: {{ getTagDisplayName(tagKey) }}
              </v-chip>
              <v-btn
                variant="text"
                size="x-small"
                color="primary"
                density="compact"
                class="ml-auto"
                @click="clearTagFilters"
              >
                すべてクリア
              </v-btn>
            </div>

            <v-data-table
              :headers="headers"
              :items="filteredProjects"
              :loading="loading || deleting || downloading || restoring || archiving || tagSaving"
              hover
              fixed-header
              density="compact"
              class="row-pointer project-data-table"
              @click:row="(_: unknown, { item }: { item: Project }) => selectProject(item)"
            >
              <template #no-data>
                <div class="py-8 text-center text-medium-emphasis">
                  <div class="text-body-2 mb-2">
                    {{
                      hasActiveTagFilter || (searchQuery ?? '').trim()
                        ? '条件に一致するプロジェクトがありません'
                        : 'プロジェクトがありません'
                    }}
                  </div>
                  <v-btn
                    v-if="hasActiveTagFilter || (searchQuery ?? '').trim()"
                    variant="tonal"
                    size="small"
                    color="primary"
                    prepend-icon="mdi-filter-off-outline"
                    @click="clearAllFilters"
                  >
                    絞り込みをクリア
                  </v-btn>
                </div>
              </template>

              <template #item.project="{ item }">
                <div class="d-flex align-center py-2 project-name-cell">
                  <TooltipBtn
                    :tooltip="isStarred(item.id) ? 'スターを外す' : 'スターを付ける'"
                    location="top"
                    :icon="isStarred(item.id) ? 'mdi-star' : 'mdi-star-outline'"
                    :color="isStarred(item.id) ? 'amber-darken-1' : 'grey'"
                    variant="text"
                    size="small"
                    density="comfortable"
                    class="mr-2 flex-shrink-0"
                    @click.stop="toggleStar(item)"
                  />
                  <div class="project-name-content">
                    <div class="font-weight-bold d-flex align-center">
                      <v-tooltip
                        :model-value="activeTooltipKey === `name-${item.id}`"
                        @update:model-value="handleTooltipUpdate(`name-${item.id}`, $event)"
                        location="top"
                        open-delay="400"
                        max-width="480"
                        :disabled="!(item.name ?? '').trim()"
                      >
                        <template #activator="{ props: tooltipProps }">
                          <div v-bind="tooltipProps" class="project-name-trigger">
                            <div
                              :data-clamp-key="`name-${item.id}`"
                              class="project-name-text"
                              v-html="highlightText(item.name)"
                            ></div>
                          </div>
                        </template>
                        <div class="project-tooltip-text" v-html="highlightText(item.name)"></div>
                      </v-tooltip>
                      <v-icon
                        v-if="item.attribute?.archived"
                        icon="mdi-archive"
                        size="small"
                        color="warning"
                        class="ml-1 flex-shrink-0"
                      />
                    </div>
                    <div class="d-flex flex-wrap align-center mt-1 project-meta-row">
                      <RoleChip :role="item.role" size="x-small" variant="tonal" class="project-meta-chip" />
                      <v-chip
                        v-if="item.public && activeTab !== 'public'"
                        color="secondary"
                        size="x-small"
                        variant="tonal"
                        prepend-icon="mdi-earth"
                        class="flex-shrink-0 project-meta-chip"
                      >
                        一般公開
                      </v-chip>
                      <v-chip
                        v-for="tag in getNormalizedTags(item)"
                        :key="tag.name.toLowerCase()"
                        :color="tag.color"
                        :style="{ color: getContrastColor(tag.color) }"
                        variant="flat"
                        size="x-small"
                        label
                        class="project-tag-chip font-weight-medium"
                        :class="{ 'is-selected': isTagIncluded(tag.name) }"
                        :title="
                          isTagIncluded(tag.name)
                            ? `「${tag.name}」の絞り込みを解除`
                            : `「${tag.name}」で絞り込む`
                        "
                        @click.stop="toggleIncludeTag(tag.name)"
                      >
                        <v-icon
                          :icon="isTagIncluded(tag.name) ? 'mdi-check' : 'mdi-tag'"
                          size="11"
                          class="mr-1"
                        />
                        <span v-html="highlightText(tag.name)" />
                      </v-chip>
                    </div>
                  </div>
                </div>
              </template>

              <template #item.attribute.description="{ item }">
                <v-tooltip
                  :model-value="activeTooltipKey === `desc-${item.id}`"
                  @update:model-value="handleTooltipUpdate(`desc-${item.id}`, $event)"
                  location="top"
                  open-delay="400"
                  max-width="480"
                  :disabled="!(item.attribute?.description ?? '').trim()"
                >
                  <template #activator="{ props: tooltipProps }">
                    <div v-bind="tooltipProps" class="py-1 project-description-cell">
                      <div
                        :data-clamp-key="`desc-${item.id}`"
                        class="project-description"
                        v-html="highlightText(item.attribute?.description)"
                      ></div>
                    </div>
                  </template>
                  <div class="project-tooltip-text" v-html="highlightText(item.attribute?.description)"></div>
                </v-tooltip>
              </template>

              <template #item.period="{ item }">
                <div class="d-flex flex-column text-caption text-no-wrap py-1">
                  <span>
                    {{ toDateString(item.start, item.attribute?.granularity === 'monthly' ? 'YYYY/MM' : 'YYYY/MM/DD') }}
                    <span class="text-grey">〜</span>
                  </span>
                  <span>{{
                    toDateString(item.end, item.attribute?.granularity === 'monthly' ? 'YYYY/MM' : 'YYYY/MM/DD')
                  }}</span>
                  <div class="mt-1">
                    <v-chip
                      :color="getGranularityMeta(item.attribute?.granularity).color"
                      :prepend-icon="getGranularityMeta(item.attribute?.granularity).icon"
                      size="x-small"
                      variant="tonal"
                      class="granularity-chip"
                    >
                      {{ getGranularityMeta(item.attribute?.granularity).label }}
                    </v-chip>
                  </div>
                </div>
              </template>

              <template #item.actions="{ item }: { item: Project }">
                <div class="d-flex justify-end align-center">
                  <!-- アーカイブ済み表示時：復元を外出し ＋ 残りを ⋮ メニュー -->
                  <template v-if="showArchived">
                    <TooltipBtn
                      tooltip="アーカイブから復元"
                      location="top"
                      :tooltip-disabled="item.role !== 'owner'"
                      icon="mdi-archive-arrow-up"
                      variant="text"
                      size="small"
                      color="success"
                      :style="{ visibility: item.role === 'owner' ? 'visible' : 'hidden' }"
                      @click.stop="unarchiveProject(item)"
                    />
                    <v-menu v-if="item.role" location="bottom end">
                      <template #activator="{ props: menuProps }">
                        <v-tooltip text="その他の操作" location="top" :open-delay="500">
                          <template #activator="{ props: tooltipProps }">
                            <v-btn
                              v-bind="mergeProps(menuProps, tooltipProps)"
                              icon="mdi-dots-vertical"
                              variant="text"
                              size="small"
                              @click.stop
                            />
                          </template>
                        </v-tooltip>
                      </template>
                      <v-list density="compact" min-width="170">
                        <v-list-item
                          v-if="item.role === 'owner'"
                          prepend-icon="mdi-tag-edit-outline"
                          title="タグを編集"
                          @click="openTagEditDialog(item)"
                        />
                        <v-list-item
                          prepend-icon="mdi-download"
                          title="ダウンロード"
                          @click="downloadProjectJson(item)"
                        />
                        <template v-if="item.role === 'owner'">
                          <v-divider class="my-1" />
                          <v-list-item
                            prepend-icon="mdi-delete"
                            title="削除"
                            base-color="error"
                            @click="deleteProject(item)"
                          />
                        </template>
                      </v-list>
                    </v-menu>
                  </template>

                  <!-- 通常表示時：編集（オーナーのみ）・複製を外出し ＋ 残りを ⋮ メニュー -->
                  <template v-else>
                    <TooltipBtn
                      tooltip="編集"
                      location="top"
                      :tooltip-disabled="item.role !== 'owner'"
                      icon="mdi-pencil"
                      variant="text"
                      size="small"
                      :style="{ visibility: item.role === 'owner' ? 'visible' : 'hidden' }"
                      @click.stop="editProject(item)"
                    />
                    <TutorialOverlay
                      :condition="modelValue && !loading && item.id === filteredProjects[0]?.id"
                      tutorial-key="duplicateBtn"
                      message="複製ボタンでサンプルプロジェクトのコピーを作成すると、編集できます"
                      placement="bottom"
                    >
                      <template #activator="{ props: overlayProps }">
                        <TooltipBtn
                          v-bind="overlayProps"
                          tooltip="複製"
                          location="top"
                          :tooltip-disabled="!item.role"
                          icon="mdi-content-copy"
                          variant="text"
                          size="small"
                          :id="`duplicate-btn-${item.id}`"
                          :style="{ visibility: item.role ? 'visible' : 'hidden' }"
                          @click.stop="duplicateProject(item)"
                        />
                      </template>
                    </TutorialOverlay>
                    <v-menu v-if="item.role" location="bottom end">
                      <template #activator="{ props: menuProps }">
                        <v-tooltip text="その他の操作" location="top" :open-delay="500">
                          <template #activator="{ props: tooltipProps }">
                            <v-btn
                              v-bind="mergeProps(menuProps, tooltipProps)"
                              icon="mdi-dots-vertical"
                              variant="text"
                              size="small"
                              @click.stop
                            />
                          </template>
                        </v-tooltip>
                      </template>
                      <v-list density="compact" min-width="170">
                        <v-list-item
                          v-if="item.role === 'owner'"
                          prepend-icon="mdi-tag-edit-outline"
                          title="タグを編集"
                          @click="openTagEditDialog(item)"
                        />
                        <v-list-item
                          v-if="item.role === 'owner'"
                          prepend-icon="mdi-archive-arrow-down"
                          title="アーカイブ"
                          base-color="warning"
                          @click="archiveProject(item)"
                        />
                        <v-list-item
                          prepend-icon="mdi-download"
                          title="ダウンロード"
                          @click="downloadProjectJson(item)"
                        />
                        <template v-if="item.role === 'owner'">
                          <v-divider class="my-1" />
                          <v-list-item
                            prepend-icon="mdi-delete"
                            title="削除"
                            base-color="error"
                            @click="deleteProject(item)"
                          />
                        </template>
                      </v-list>
                    </v-menu>
                  </template>
                </div>
              </template>
            </v-data-table>
          </div>
        </div>
      </v-card-text>
    </v-card>
  </v-dialog>

  <ProjectDetailDialog
    v-model="isProjectDetailDialogVisible"
    :project="projectToEdit"
    :initial-granularity="initialGranularity"
    :saving="saving || duplicateSaving"
    :is-duplicate="isDuplicateMode"
    @save="saveProject"
    @open-slide-schedule="handleOpenSlideSchedule"
  />

  <SlideScheduleDialog
    v-if="projectToEdit"
    v-model="isSlideScheduleDialogVisible"
    :project="projectToEdit"
    :saving="slideScheduleSaving"
    @slide="handleSlideSchedule"
  />

  <ProjectTagEditDialog
    v-model="isTagEditDialogVisible"
    :project="projectToEditTags"
    :available-tags="allAvailableTags"
    :saving="tagSaving"
    @save="saveProjectTags"
  />
</template>

<style scoped>
.project-list-card {
  display: flex;
  flex-direction: column;
  max-height: calc(100dvh - 48px);
  overflow: hidden !important;
}

.project-list-card-text {
  display: flex;
  flex-direction: column;
  flex: 1 1 auto;
  min-height: 0;
  overflow: hidden !important;
}

.project-list-body {
  display: flex;
  flex: 1 1 auto;
  min-height: 0;
  overflow: hidden;
}

.project-sidebar {
  display: flex;
  flex-direction: column;
  width: 214px;
  min-height: 0;
  padding-right: 12px;
  border-right: 1px solid rgba(var(--v-border-color), var(--v-border-opacity));
  overflow: hidden;
}

.project-tabs {
  width: 100%;
}

.project-tabs :deep(.v-tab) {
  justify-content: flex-start;
  text-transform: none;
  letter-spacing: normal;
  min-width: 0;
  padding-inline: 10px;
}

.project-tabs :deep(.v-btn__content) {
  width: 100%;
  min-width: 0;
  justify-content: flex-start;
}

.tab-count {
  opacity: 0.7;
  font-variant-numeric: tabular-nums;
}

.sidebar-tags-section {
  display: flex;
  flex-direction: column;
  flex: 1 1 auto;
  min-height: 0;
  overflow: hidden;
}

.sidebar-tag-list {
  flex: 1 1 auto;
  min-height: 0;
  overflow-y: auto;
  display: flex;
  flex-direction: column;
  gap: 2px;
  padding-right: 2px;
}

.sidebar-tag-item {
  display: flex;
  align-items: center;
  min-height: 30px;
  padding: 2px 4px 2px 8px;
  border-radius: 6px;
  cursor: pointer;
  user-select: none;
  transition: background-color 0.12s ease;
}

.sidebar-tag-item:hover {
  background-color: rgba(var(--v-theme-on-surface), 0.06);
}

.sidebar-tag-item.is-included {
  background-color: rgba(var(--v-theme-primary), 0.12);
}

.sidebar-tag-item.is-included .sidebar-tag-name {
  font-weight: 600;
  color: rgb(var(--v-theme-primary));
}

.sidebar-tag-item.is-excluded {
  background-color: rgba(var(--v-theme-error), 0.08);
}

.sidebar-tag-item.is-excluded .sidebar-tag-name {
  text-decoration: line-through;
  opacity: 0.65;
}

.sidebar-tag-dot {
  width: 10px;
  height: 10px;
  border-radius: 50%;
}

.sidebar-tag-count {
  opacity: 0.65;
  font-variant-numeric: tabular-nums;
}

.sidebar-tag-exclude-btn {
  opacity: 0.3;
  transition: opacity 0.12s ease;
}

.sidebar-tag-item:hover .sidebar-tag-exclude-btn,
.sidebar-tag-exclude-btn.is-active {
  opacity: 1;
}

.sidebar-untagged-item {
  margin-top: 2px;
}

.project-table-area {
  display: flex;
  flex-direction: column;
  flex: 1 1 auto;
  min-width: 0;
  min-height: 0;
  max-height: 100%;
  overflow: hidden;
}

.active-filter-bar {
  border-radius: 6px;
  background-color: rgba(var(--v-theme-on-surface), 0.04);
}

.project-data-table {
  display: flex;
  flex-direction: column;
  flex: 1 1 auto;
  min-height: 0;
  overflow: hidden;
}

.project-data-table :deep(.v-table__wrapper) {
  flex: 1 1 auto;
  min-height: 0;
  overflow-y: auto;
}

.project-data-table :deep(thead th) {
  white-space: nowrap;
}

.row-pointer :deep(tbody tr) {
  cursor: pointer;
}

.project-name-cell {
  min-width: 240px;
}

.project-name-content {
  flex: 1 1 auto;
  min-width: 0;
}

.project-name-trigger {
  flex: 0 1 auto;
  min-width: 0;
  max-width: 100%;
}

.project-name-text {
  display: -webkit-box;
  -webkit-box-orient: vertical;
  -webkit-line-clamp: 2;
  line-clamp: 2;
  overflow: hidden;
  line-height: 1.5;
  max-height: calc(1.5em * 2);
  overflow-wrap: break-word;
  word-break: break-word;
}

.project-meta-row {
  gap: 4px;
}

.project-meta-chip {
  opacity: 0.85;
}

.project-tag-chip {
  cursor: pointer;
  transition:
    transform 0.1s ease,
    box-shadow 0.1s ease;
}

.project-tag-chip:hover {
  transform: translateY(-1px);
  box-shadow: 0 1px 4px rgba(0, 0, 0, 0.2);
}

.project-tag-chip.is-selected {
  box-shadow: 0 0 0 1.5px rgb(var(--v-theme-on-surface));
}

.project-description-cell {
  min-width: 220px;
  max-width: 480px;
}

.project-description {
  display: -webkit-box;
  -webkit-box-orient: vertical;
  -webkit-line-clamp: 3;
  line-clamp: 3;
  overflow: hidden;
  white-space: pre-wrap;
  line-height: 1.5;
  max-height: calc(1.5em * 3);
  overflow-wrap: break-word;
  word-break: break-word;
}

.granularity-chip {
  opacity: 0.9;
}

.project-tooltip-text {
  white-space: pre-wrap;
  overflow-wrap: break-word;
  word-break: break-word;
  font-size: 0.8125rem;
  line-height: 1.5;
  max-height: 70vh;
  overflow-y: hidden;
}

.project-tooltip-text :deep(.search-highlight) {
  background-color: rgba(var(--v-theme-warning), 0.45);
  color: inherit;
  padding: 0 1px;
  border-radius: 2px;
}

:deep(.search-highlight) {
  background-color: rgba(var(--v-theme-warning), 0.35);
  color: inherit;
  padding: 0 1px;
  border-radius: 2px;
}
</style>
