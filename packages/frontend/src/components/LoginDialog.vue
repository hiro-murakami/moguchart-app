<script setup lang="ts">
import { nextTick, ref, watch } from 'vue'
import AuthForm, { type AuthFormMode } from '@/components/AuthForm.vue'

const props = withDefaults(
  defineProps<{
    modelValue: boolean
    initialMode?: AuthFormMode
    showGuestNotice?: boolean
    continueUrl?: string
  }>(),
  {
    initialMode: 'login',
    showGuestNotice: false,
    continueUrl: undefined,
  },
)

const emit = defineEmits<{
  (e: 'update:modelValue', value: boolean): void
  (e: 'authenticated'): void
}>()

const authFormRef = ref<InstanceType<typeof AuthForm> | null>(null)

watch(
  () => props.modelValue,
  async (opened) => {
    if (opened) {
      await nextTick()
      authFormRef.value?.reset(props.initialMode)
    }
  },
)

const close = () => {
  emit('update:modelValue', false)
}

const handleAuthenticated = () => {
  emit('authenticated')
  close()
}
</script>

<template>
  <v-dialog :model-value="modelValue" max-width="460" @update:model-value="emit('update:modelValue', $event)">
    <v-card v-draggable-dialog>
      <v-toolbar color="primary" dark density="comfortable">
        <v-toolbar-title>{{ initialMode === 'signup' ? 'アカウント登録 / ログイン' : 'ログイン' }}</v-toolbar-title>
        <v-spacer />
        <v-btn icon="mdi-close" variant="text" aria-label="閉じる" @click="close" />
      </v-toolbar>

      <v-card-text class="pa-6">
        <AuthForm
          ref="authFormRef"
          :initial-mode="initialMode"
          :show-guest-notice="showGuestNotice"
          :continue-url="continueUrl"
          @authenticated="handleAuthenticated"
        />
      </v-card-text>
    </v-card>
  </v-dialog>
</template>
