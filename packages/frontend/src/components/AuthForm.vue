<script setup lang="ts">
import { ref, watch } from 'vue'
import type { VForm } from 'vuetify/components'
import { useUserStore } from '@/stores/useUserStore'
import inputRules from '@/modules/inputRules'
import { getAuthErrorMessage, isAuthCancelledError } from '@/modules/authErrors'

export type AuthFormMode = 'login' | 'signup' | 'reset'

const props = withDefaults(
  defineProps<{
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
  (e: 'authenticated'): void
}>()

const userStore = useUserStore()

const mode = ref<AuthFormMode>(props.initialMode)
const activeTab = ref<'login' | 'signup'>(props.initialMode === 'signup' ? 'signup' : 'login')

const displayName = ref('')
const email = ref('')
const password = ref('')
const confirmPassword = ref('')

const showPassword = ref(false)
const showConfirmPassword = ref(false)

const isSubmitting = ref(false)
const isGoogleSubmitting = ref(false)
const errorMessage = ref('')
const infoMessage = ref('')

const loginFormRef = ref<VForm | null>(null)
const signupFormRef = ref<VForm | null>(null)
const resetFormRef = ref<VForm | null>(null)

const isBusy = () => isSubmitting.value || isGoogleSubmitting.value

const clearMessages = () => {
  errorMessage.value = ''
  infoMessage.value = ''
}

const switchTab = (tab: 'login' | 'signup') => {
  activeTab.value = tab
  mode.value = tab
  password.value = ''
  confirmPassword.value = ''
  showPassword.value = false
  showConfirmPassword.value = false
  clearMessages()
}

const openResetMode = () => {
  mode.value = 'reset'
  password.value = ''
  confirmPassword.value = ''
  clearMessages()
}

const backToLogin = () => {
  activeTab.value = 'login'
  mode.value = 'login'
  clearMessages()
}

const reset = (nextMode: AuthFormMode = props.initialMode) => {
  mode.value = nextMode
  activeTab.value = nextMode === 'signup' ? 'signup' : 'login'
  displayName.value = ''
  email.value = ''
  password.value = ''
  confirmPassword.value = ''
  showPassword.value = false
  showConfirmPassword.value = false
  isSubmitting.value = false
  isGoogleSubmitting.value = false
  clearMessages()
  loginFormRef.value?.resetValidation()
  signupFormRef.value?.resetValidation()
  resetFormRef.value?.resetValidation()
}

watch(
  () => props.initialMode,
  (nextMode) => {
    mode.value = nextMode
    if (nextMode === 'login' || nextMode === 'signup') {
      activeTab.value = nextMode
    }
    clearMessages()
  },
)

watch(activeTab, (tab) => {
  if (mode.value !== 'reset' && mode.value !== tab) {
    switchTab(tab)
  }
})

watch(password, () => {
  if (mode.value === 'signup' && confirmPassword.value) {
    signupFormRef.value?.validate()
  }
})

const handleGoogleSignIn = async () => {
  if (isBusy()) return
  clearMessages()
  isGoogleSubmitting.value = true
  try {
    await userStore.signInWithGoogle()
    emit('authenticated')
  } catch (error) {
    if (!isAuthCancelledError(error)) {
      errorMessage.value = getAuthErrorMessage(error, 'google')
    }
  } finally {
    isGoogleSubmitting.value = false
  }
}

const handleEmailLogin = async () => {
  if (isBusy()) return
  clearMessages()
  const validation = await loginFormRef.value?.validate()
  if (!validation?.valid) return

  isSubmitting.value = true
  try {
    await userStore.signInWithEmail(email.value, password.value)
    emit('authenticated')
  } catch (error) {
    errorMessage.value = getAuthErrorMessage(error, 'login')
  } finally {
    isSubmitting.value = false
  }
}

const handleEmailSignUp = async () => {
  if (isBusy()) return
  clearMessages()
  const validation = await signupFormRef.value?.validate()
  if (!validation?.valid) return

  isSubmitting.value = true
  try {
    await userStore.signUpWithEmail(email.value, password.value, displayName.value, props.continueUrl)
    emit('authenticated')
  } catch (error) {
    errorMessage.value = getAuthErrorMessage(error, 'signup')
  } finally {
    isSubmitting.value = false
  }
}

const handlePasswordReset = async () => {
  if (isBusy()) return
  clearMessages()
  const validation = await resetFormRef.value?.validate()
  if (!validation?.valid) return

  isSubmitting.value = true
  try {
    await userStore.sendPasswordReset(email.value)
    infoMessage.value =
      'ご入力いただいたメールアドレスが登録されている場合、パスワード再設定用のメールを送信しました。メール内のリンクから新しいパスワードを設定してください。'
  } catch (error) {
    errorMessage.value = getAuthErrorMessage(error, 'reset')
  } finally {
    isSubmitting.value = false
  }
}

defineExpose({ reset })
</script>

<template>
  <div class="auth-form">
    <v-alert
      v-if="showGuestNotice"
      type="info"
      variant="tonal"
      density="compact"
      class="mb-4 text-body-2"
    >
      ゲストとして作成したデータは、ログイン後のアカウントには引き継がれません。
    </v-alert>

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

    <v-alert
      v-if="infoMessage"
      type="success"
      variant="tonal"
      density="compact"
      class="mb-4 text-body-2"
    >
      {{ infoMessage }}
    </v-alert>

    <!-- 上部: Google ログイン -->
    <v-btn
      block
      size="large"
      variant="outlined"
      class="text-none google-login-btn"
      :loading="isGoogleSubmitting"
      :disabled="isSubmitting"
      @click="handleGoogleSignIn"
    >
      <template #prepend>
        <GoogleIcon />
      </template>
      Google でログイン
    </v-btn>

    <div class="auth-divider my-5">
      <v-divider />
      <span class="auth-divider__label text-caption text-medium-emphasis px-3">または</span>
      <v-divider />
    </div>

    <!-- パスワード再設定ビュー -->
    <template v-if="mode === 'reset'">
      <div class="mb-3">
        <div class="text-subtitle-1 font-weight-bold mb-1">パスワードの再設定</div>
        <div class="text-caption text-medium-emphasis">
          登録済みのメールアドレスを入力してください。パスワード再設定用のリンクを送信します。
        </div>
      </div>

      <v-form ref="resetFormRef" @submit.prevent="handlePasswordReset">
        <v-text-field
          v-model="email"
          label="メールアドレス"
          type="email"
          autocomplete="email"
          variant="outlined"
          density="comfortable"
          prepend-inner-icon="mdi-email-outline"
          hide-details="auto"
          class="mb-4"
          :disabled="isBusy()"
          :rules="[inputRules.required, inputRules.isMailAddress]"
        />

        <v-btn
          type="submit"
          block
          color="primary"
          size="large"
          variant="flat"
          class="text-none"
          :loading="isSubmitting"
          :disabled="isGoogleSubmitting"
        >
          再設定メールを送信
        </v-btn>
      </v-form>

      <div class="text-center mt-3">
        <v-btn variant="text" size="small" class="text-none" :disabled="isBusy()" @click="backToLogin">
          ログイン画面に戻る
        </v-btn>
      </div>
    </template>

    <!-- ログイン / 新規登録タブ -->
    <template v-else>
      <v-tabs v-model="activeTab" grow color="primary" density="comfortable" class="mb-4">
        <v-tab value="login" class="text-none" :disabled="isBusy()">ログイン</v-tab>
        <v-tab value="signup" class="text-none" :disabled="isBusy()">新規登録</v-tab>
      </v-tabs>

      <!-- ログインタブ -->
      <v-form v-if="activeTab === 'login'" ref="loginFormRef" @submit.prevent="handleEmailLogin">
        <v-text-field
          v-model="email"
          label="メールアドレス"
          type="email"
          autocomplete="email"
          variant="outlined"
          density="comfortable"
          prepend-inner-icon="mdi-email-outline"
          hide-details="auto"
          class="mb-3"
          :disabled="isBusy()"
          :rules="[inputRules.required, inputRules.isMailAddress]"
        />

        <v-text-field
          v-model="password"
          label="パスワード"
          :type="showPassword ? 'text' : 'password'"
          autocomplete="current-password"
          variant="outlined"
          density="comfortable"
          prepend-inner-icon="mdi-lock-outline"
          :append-inner-icon="showPassword ? 'mdi-eye-off' : 'mdi-eye'"
          hide-details="auto"
          class="mb-1"
          :disabled="isBusy()"
          :rules="[inputRules.required]"
          @click:append-inner="showPassword = !showPassword"
        />

        <div class="d-flex justify-end mb-4">
          <v-btn
            variant="text"
            size="small"
            density="compact"
            class="text-none px-1"
            :disabled="isBusy()"
            @click="openResetMode"
          >
            パスワードを忘れた方はこちら
          </v-btn>
        </div>

        <v-btn
          type="submit"
          block
          color="primary"
          size="large"
          variant="flat"
          class="text-none"
          :loading="isSubmitting"
          :disabled="isGoogleSubmitting"
        >
          メールでログイン
        </v-btn>
      </v-form>

      <!-- 新規登録タブ -->
      <v-form v-else ref="signupFormRef" @submit.prevent="handleEmailSignUp">
        <v-text-field
          v-model="displayName"
          label="表示名"
          autocomplete="name"
          variant="outlined"
          density="comfortable"
          prepend-inner-icon="mdi-account-outline"
          hide-details="auto"
          class="mb-3"
          :disabled="isBusy()"
          :rules="[inputRules.required, inputRules.within(191)]"
        />

        <v-text-field
          v-model="email"
          label="メールアドレス"
          type="email"
          autocomplete="email"
          variant="outlined"
          density="comfortable"
          prepend-inner-icon="mdi-email-outline"
          hide-details="auto"
          class="mb-3"
          :disabled="isBusy()"
          :rules="[inputRules.required, inputRules.isMailAddress]"
        />

        <v-text-field
          v-model="password"
          label="パスワード"
          :type="showPassword ? 'text' : 'password'"
          autocomplete="new-password"
          variant="outlined"
          density="comfortable"
          prepend-inner-icon="mdi-lock-outline"
          :append-inner-icon="showPassword ? 'mdi-eye-off' : 'mdi-eye'"
          hint="8〜128文字（英字・数字を各1文字以上）"
          persistent-hint
          hide-details="auto"
          class="mb-3"
          :disabled="isBusy()"
          :rules="[inputRules.required, inputRules.password]"
          @click:append-inner="showPassword = !showPassword"
        />

        <v-text-field
          v-model="confirmPassword"
          label="パスワード（確認）"
          :type="showConfirmPassword ? 'text' : 'password'"
          autocomplete="new-password"
          variant="outlined"
          density="comfortable"
          prepend-inner-icon="mdi-lock-check-outline"
          :append-inner-icon="showConfirmPassword ? 'mdi-eye-off' : 'mdi-eye'"
          hide-details="auto"
          class="mb-4"
          :disabled="isBusy()"
          :rules="[inputRules.required, inputRules.passwordConfirm(() => password)]"
          @click:append-inner="showConfirmPassword = !showConfirmPassword"
        />

        <v-btn
          type="submit"
          block
          color="primary"
          size="large"
          variant="flat"
          class="text-none"
          :loading="isSubmitting"
          :disabled="isGoogleSubmitting"
        >
          新規登録（確認メールを送信）
        </v-btn>
      </v-form>
    </template>
  </div>
</template>

<style scoped lang="scss">
.google-login-btn {
  border-color: rgba(var(--v-theme-on-surface), 0.24);
  font-weight: 500;
}

.auth-divider {
  display: flex;
  align-items: center;
}

.auth-divider__label {
  white-space: nowrap;
}
</style>
