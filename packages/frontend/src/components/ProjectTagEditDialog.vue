<script setup lang="ts">
import { ref, watch } from 'vue'
import type { Project, ProjectTag } from '@functions/types/shared'
import { normalizeProjectTags } from '@/modules/projectTags'
import ProjectTagInput from './common/ProjectTagInput.vue'

const props = defineProps<{
  modelValue: boolean
  project: Project | null
  availableTags: ProjectTag[]
  saving?: boolean
}>()

const emit = defineEmits<{
  (e: 'update:modelValue', value: boolean): void
  (e: 'save', tags: ProjectTag[]): void
}>()

const localTags = ref<ProjectTag[]>([])
const tagInputRef = ref<InstanceType<typeof ProjectTagInput> | null>(null)

watch(
  () => props.modelValue,
  (isOpen) => {
    if (isOpen) {
      localTags.value = props.project?.attribute?.tags
        ? props.project.attribute.tags.map((t) => ({ ...t }))
        : []
    }
  },
)

const close = () => {
  if (props.saving) return
  emit('update:modelValue', false)
}

const handleSave = () => {
  if (props.saving) return
  const committed = tagInputRef.value?.commitPendingInput() ?? true
  if (!committed) return
  emit('save', normalizeProjectTags(localTags.value))
}
</script>

<template>
  <v-dialog
    :model-value="modelValue"
    @update:model-value="(val: boolean) => !val && close()"
    max-width="520px"
  >
    <v-card v-draggable-dialog>
      <v-card-title class="d-flex justify-space-between align-center pt-5 px-6 pb-1">
        <div class="d-flex align-center" style="min-width: 0">
          <v-icon icon="mdi-tag-multiple-outline" class="mr-2" color="primary" />
          <span>タグを編集</span>
        </div>
        <v-btn icon="mdi-close" variant="text" density="comfortable" :disabled="saving" @click="close" />
      </v-card-title>
      <v-card-subtitle v-if="project?.name" class="px-6 pb-2 text-truncate">
        {{ project.name }}
      </v-card-subtitle>
      <v-card-text class="px-6 pt-3 pb-4">
        <ProjectTagInput
          ref="tagInputRef"
          v-model="localTags"
          :available-tags="availableTags"
        />
        <div class="text-caption text-medium-emphasis mt-3">
          付与したタグをクリックすると色を変更できます。タグは閲覧者にも表示されます。
        </div>
      </v-card-text>
      <v-card-actions class="px-6 pb-5 pt-0">
        <v-spacer />
        <v-btn color="grey-darken-1" variant="text" :disabled="saving" @click="close">
          キャンセル
        </v-btn>
        <v-btn color="primary" variant="flat" :loading="saving" :disabled="saving" @click="handleSave">
          保存
        </v-btn>
      </v-card-actions>
    </v-card>
  </v-dialog>
</template>
