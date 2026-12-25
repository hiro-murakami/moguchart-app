<script setup lang="ts">
import type { Project } from '@functions/types/shared'
import { useProjectListDialog } from './composables/useProjectListDialog'
import { toDateString } from '@/modules/utils'
import { ref } from 'vue'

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
  loading,
  saving,
  duplicateSaving,
  deleting,
  downloading,
  restoring,
  archiving,
  activeTab,
  showArchived,
  isStarred,
  toggleStar,
  searchQuery,
  highlightText,
  isProjectDetailDialogVisible,
  projectToEdit,
  isDuplicateMode,
  initialGranularity,
  isSlideScheduleDialogVisible,
  slideScheduleSaving,
  headers,
  selectProject,
  editProject,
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

const fileInput = ref<HTMLInputElement | null>(null)
const folderInput = ref<HTMLInputElement | null>(null)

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
          <!-- 縦タブ -->
          <v-tabs
            v-model="activeTab"
            direction="vertical"
            density="compact"
            color="primary"
            class="project-tabs flex-shrink-0 mr-4"
          >
            <v-tab value="main" class="text-body-2" prepend-icon="mdi-folder-open"> メイン </v-tab>
            <v-tab value="starred" class="text-body-2" prepend-icon="mdi-star"> スター付き </v-tab>
            <v-tab value="archived" class="text-body-2" prepend-icon="mdi-archive"> アーカイブ済 </v-tab>
          </v-tabs>

          <!-- テーブル -->
          <div class="project-table-area">
            <div class="d-flex align-center flex-wrap my-2 flex-shrink-0" style="gap: 12px">
              <v-text-field
                v-model="searchQuery"
                prepend-inner-icon="mdi-magnify"
                label="プロジェクト名・説明で検索"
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
            <v-data-table
              :headers="headers"
              :items="filteredProjects"
              :loading="loading || deleting || downloading || restoring || archiving"
              hover
              fixed-header
              density="compact"
              class="row-pointer project-data-table"
              @click:row="(_: unknown, { item }: { item: Project }) => selectProject(item)"
            >
              <template #item.project="{ item }">
                <div class="d-flex align-center py-2">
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
                  <div>
                    <div class="font-weight-bold">
                      <span v-html="highlightText(item.name)"></span>
                      <v-icon
                        v-if="item.attribute?.archived"
                        icon="mdi-archive"
                        size="small"
                        color="warning"
                        class="ml-1"
                      />
                    </div>
                    <div class="d-flex flex-wrap align-center mt-1">
                      <RoleChip :role="item.role" class="mr-1" />
                      <v-chip v-if="item.public" color="secondary" size="small"> 一般公開 </v-chip>
                    </div>
                  </div>
                </div>
              </template>
              <template #item.attribute.description="{ item }">
                <div
                  style="white-space: pre-wrap; min-width: 200px; max-width: 400px"
                  class="py-1"
                  v-html="highlightText(item.attribute?.description)"
                ></div>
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
                </div>
              </template>
              <template #item.granularity="{ item }">
                <v-chip
                  :color="
                    item.attribute?.granularity === 'monthly'
                      ? 'indigo'
                      : item.attribute?.granularity === 'hourly'
                        ? 'orange'
                        : 'teal'
                  "
                  size="small"
                  variant="tonal"
                  class="text-caption"
                >
                  {{
                    item.attribute?.granularity === 'monthly'
                      ? '月単位'
                      : item.attribute?.granularity === 'hourly'
                        ? '時間単位'
                        : '日単位'
                  }}
                </v-chip>
              </template>
              <template #item.actions="{ item }: { item: Project }">
                <div class="d-flex justify-end align-center">
                  <!-- アーカイブ済み表示時：復元ボタン -->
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
                    <TooltipBtn
                      tooltip="削除"
                      location="top"
                      :tooltip-disabled="item.role !== 'owner'"
                      icon="mdi-delete"
                      variant="text"
                      size="small"
                      color="error"
                      :style="{ visibility: item.role === 'owner' ? 'visible' : 'hidden' }"
                      @click.stop="deleteProject(item)"
                    />
                    <TooltipBtn
                      tooltip="ダウンロード"
                      location="top"
                      :tooltip-disabled="!item.role"
                      icon="mdi-download"
                      variant="text"
                      size="small"
                      :style="{ visibility: item.role ? 'visible' : 'hidden' }"
                      @click.stop="downloadProjectJson(item)"
                    />
                  </template>

                  <!-- 通常表示時：既存のアクション + アーカイブボタン -->
                  <template v-else>
                    <TooltipBtn
                      tooltip="編集"
                      location="top"
                      :tooltip-disabled="!(item.role === 'owner')"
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
                    <TooltipBtn
                      tooltip="アーカイブ"
                      location="top"
                      :tooltip-disabled="item.role !== 'owner'"
                      icon="mdi-archive-arrow-down"
                      variant="text"
                      size="small"
                      color="warning"
                      :style="{ visibility: item.role === 'owner' ? 'visible' : 'hidden' }"
                      @click.stop="archiveProject(item)"
                    />
                    <TooltipBtn
                      tooltip="削除"
                      location="top"
                      :tooltip-disabled="item.role !== 'owner'"
                      icon="mdi-delete"
                      variant="text"
                      size="small"
                      color="error"
                      :style="{ visibility: item.role === 'owner' ? 'visible' : 'hidden' }"
                      @click.stop="deleteProject(item)"
                    />
                    <TooltipBtn
                      tooltip="ダウンロード"
                      location="top"
                      :tooltip-disabled="!item.role"
                      icon="mdi-download"
                      variant="text"
                      size="small"
                      :style="{ visibility: item.role ? 'visible' : 'hidden' }"
                      @click.stop="downloadProjectJson(item)"
                    />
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

.project-table-area {
  display: flex;
  flex-direction: column;
  flex: 1 1 auto;
  min-width: 0;
  min-height: 0;
  max-height: 100%;
  overflow: hidden;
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

.project-tabs {
  min-width: 140px;
  border-right: 1px solid rgba(var(--v-border-color), var(--v-border-opacity));
}

.project-tabs :deep(.v-tab) {
  justify-content: flex-start;
  text-transform: none;
  letter-spacing: normal;
}

:deep(.search-highlight) {
  background-color: rgba(var(--v-theme-warning), 0.35);
  color: inherit;
  padding: 0 1px;
  border-radius: 2px;
}
</style>
