<script setup lang="ts">
import { nextTick, ref, watch } from 'vue'
import type { VForm } from 'vuetify/components'
import inputRules from '@/modules/inputRules'
import { useUserStore } from '@/stores/useUserStore'
import { useSnackbar } from '@/composables/useSnackbar'
import { getAuthErrorMessage } from '@/modules/authErrors'

const props = defineProps<{
  modelValue: boolean
}>()

const emit = defineEmits<{
  (e: 'update:modelValue', value: boolean): void
}>()

const userStore = useUserStore()
const snackbar = useSnackbar()

const formRef = ref<VForm | null>(null)
const formValid = ref(false)
const currentPassword = ref('')
const newPassword = ref('')
const confirmPassword = ref('')

const showCurrentPassword = ref(false)
const showNewPassword = ref(false)
const showConfirmPassword = ref(false)

const isSubmitting = ref(false)
const errorMessage = ref('')

const resetForm = () => {
  currentPassword.value = ''
  newPassword.value = ''
  confirmPassword.value = ''
  showCurrentPassword.value = false
  showNewPassword.value = false
  showConfirmPassword.value = false
  errorMessage.value = ''
  isSubmitting.value = false
  formRef.value?.resetValidation()
}

watch(
  () => props.modelValue,
  async (opened) => {
    if (opened) {
      resetForm()
      await nextTick()
      formRef.value?.resetValidation()
    }
  },
)

watch(newPassword, () => {
  if (confirmPassword.value) {
    formRef.value?.validate()
  }
})

const close = () => {
  if (isSubmitting.value) return
  emit('update:modelValue', false)
}

const submit = async () => {
  if (isSubmitting.value) return
  errorMessage.value = ''
  const validation = await formRef.value?.validate()
  if (!validation?.valid) return

  isSubmitting.value = true
  try {
    await userStore.changePassword(currentPassword.value, newPassword.value)
    snackbar({ message: 'パスワードを変更しました', color: 'success' })
    emit('update:modelValue', false)
  } catch (error) {
    errorMessage.value = getAuthErrorMessage(error, 'reauth')
  } finally {
    isSubmitting.value = false
  }
}
</script>

<template>
  <v-dialog :model-value="modelValue" max-width="460" :persistent="isSubmitting" @update:model-value="!$event && close()">
    <v-card v-draggable-dialog>
      <v-card-title class="pa-6 pb-2">パスワードの変更</v-card-title>
      <v-card-text class="pa-6 pt-3">
        <v-alert
          v-if="errorMessage"
          type="error"
          variant="tonal"
          density="compact"
          class="mb-4 text-body-2"
          closable
          @click:close="errorMessage = ''"
        >
          {{ errorMessage }}
        </v-alert>

        <v-form ref="formRef" v-model="formValid" @submit.prevent="submit">
          <v-text-field
            v-model="currentPassword"
            label="現在のパスワード"
            :type="showCurrentPassword ? 'text' : 'password'"
            autocomplete="current-password"
            variant="outlined"
            density="comfortable"
            prepend-inner-icon="mdi-lock-outline"
            :append-inner-icon="showCurrentPassword ? 'mdi-eye-off' : 'mdi-eye'"
            hide-details="auto"
            class="mb-3"
            :disabled="isSubmitting"
            :rules="[inputRules.required]"
            @click:append-inner="showCurrentPassword = !showCurrentPassword"
          />

          <v-text-field
            v-model="newPassword"
            label="新しいパスワード"
            :type="showNewPassword ? 'text' : 'password'"
            autocomplete="new-password"
            variant="outlined"
            density="comfortable"
            prepend-inner-icon="mdi-lock-reset"
            :append-inner-icon="showNewPassword ? 'mdi-eye-off' : 'mdi-eye'"
            hint="8〜128文字（英字・数字を各1文字以上）"
            persistent-hint
            hide-details="auto"
            class="mb-3"
            :disabled="isSubmitting"
            :rules="[inputRules.required, inputRules.password]"
            @click:append-inner="showNewPassword = !showNewPassword"
          />

          <v-text-field
            v-model="confirmPassword"
            label="新しいパスワード（確認）"
            :type="showConfirmPassword ? 'text' : 'password'"
            autocomplete="new-password"
            variant="outlined"
            density="comfortable"
            prepend-inner-icon="mdi-lock-check-outline"
            :append-inner-icon="showConfirmPassword ? 'mdi-eye-off' : 'mdi-eye'"
            hide-details="auto"
            :disabled="isSubmitting"
            :rules="[inputRules.required, inputRules.passwordConfirm(() => newPassword)]"
            @click:append-inner="showConfirmPassword = !showConfirmPassword"
          />
        </v-form>
      </v-card-text>
      <v-card-actions class="pa-6 pt-0">
        <v-spacer />
        <v-btn color="grey-darken-1" variant="text" :disabled="isSubmitting" @click="close"> キャンセル </v-btn>
        <v-btn
          color="primary"
          variant="flat"
          class="ml-2"
          :loading="isSubmitting"
          :disabled="!formValid"
          @click="submit"
        >
          変更する
        </v-btn>
      </v-card-actions>
    </v-card>
  </v-dialog>
</template>
