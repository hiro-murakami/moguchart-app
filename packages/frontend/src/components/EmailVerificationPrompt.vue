<script setup lang="ts">
import { computed, onMounted, onUnmounted, ref, watch } from 'vue'
import { useUserStore } from '@/stores/useUserStore'
import { getAuthErrorMessage } from '@/modules/authErrors'

const RESEND_COOLDOWN_SECONDS = 60
const AUTO_CHECK_THROTTLE_MS = 3000

const userStore = useUserStore()

const isChecking = ref(false)
const isResending = ref(false)
const resendCooldown = ref(0)
const infoMessage = ref('')
const errorMessage = ref('')

watch(
  () => userStore.verificationEmailFailed,
  (failed) => {
    if (failed) {
      errorMessage.value =
        '確認メールの初回送信に失敗しました。「確認メールを再送信」ボタンから再度お試しください。'
    }
  },
  { immediate: true },
)

let cooldownTimer: ReturnType<typeof setInterval> | null = null
let lastAutoCheckAt = 0

const email = computed(() => userStore.firebaseUser?.email || '')

const startCooldown = (seconds: number = RESEND_COOLDOWN_SECONDS) => {
  if (cooldownTimer) {
    clearInterval(cooldownTimer)
    cooldownTimer = null
  }
  resendCooldown.value = seconds
  cooldownTimer = setInterval(() => {
    resendCooldown.value -= 1
    if (resendCooldown.value <= 0) {
      resendCooldown.value = 0
      if (cooldownTimer) {
        clearInterval(cooldownTimer)
        cooldownTimer = null
      }
    }
  }, 1000)
}

const runVerificationCheck = async (silent: boolean) => {
  if (isChecking.value || !userStore.isEmailUnverified) return
  if (silent) {
    const now = Date.now()
    if (now - lastAutoCheckAt < AUTO_CHECK_THROTTLE_MS) return
    lastAutoCheckAt = now
  } else {
    errorMessage.value = ''
    infoMessage.value = ''
  }

  isChecking.value = true
  try {
    const verified = await userStore.checkEmailVerification()
    if (!verified && !silent) {
      infoMessage.value =
        'まだメールアドレスの確認が完了していません。メール内のリンクを開いた後、もう一度お試しください。'
    }
  } catch (error) {
    if (!silent) {
      errorMessage.value = getAuthErrorMessage(error, 'verify')
    }
  } finally {
    isChecking.value = false
  }
}

const handleManualCheck = () => {
  runVerificationCheck(false)
}

const handleVisibilityChange = () => {
  if (document.visibilityState === 'visible') {
    runVerificationCheck(true)
  }
}

const handleWindowFocus = () => {
  runVerificationCheck(true)
}

const handleResend = async () => {
  if (isResending.value || resendCooldown.value > 0) return
  errorMessage.value = ''
  infoMessage.value = ''
  isResending.value = true
  try {
    await userStore.resendVerificationEmail()
    infoMessage.value = '確認メールを再送信しました。メールボックスをご確認ください。'
    startCooldown()
  } catch (error) {
    errorMessage.value = getAuthErrorMessage(error, 'verify')
  } finally {
    isResending.value = false
  }
}

const handleSignOut = async () => {
  await userStore.signOut()
}

onMounted(() => {
  document.addEventListener('visibilitychange', handleVisibilityChange)
  window.addEventListener('focus', handleWindowFocus)
  // 新規登録直後の初回送信中でなければ、メールリンクから戻ってきたケースを即座に確認する
  if (!userStore.verificationEmailSending) {
    runVerificationCheck(true)
  }
})

onUnmounted(() => {
  document.removeEventListener('visibilitychange', handleVisibilityChange)
  window.removeEventListener('focus', handleWindowFocus)
  if (cooldownTimer) {
    clearInterval(cooldownTimer)
    cooldownTimer = null
  }
})
</script>

<template>
  <v-container class="fill-height">
    <v-row align="center" justify="center" style="min-height: calc(100dvh - var(--app-bar-height, 54px) - 32px)">
      <v-col cols="12" sm="8" md="5" lg="4">
        <v-card class="elevation-12 mx-auto" max-width="480">
          <v-toolbar color="primary" dark>
            <v-toolbar-title>メールアドレスの確認</v-toolbar-title>
          </v-toolbar>

          <v-card-text class="pa-6">
            <div class="d-flex flex-column align-center text-center mb-5">
              <v-avatar color="primary" variant="tonal" size="64" class="mb-3">
                <v-icon icon="mdi-email-check-outline" size="34" />
              </v-avatar>
              <div class="text-subtitle-1 font-weight-bold mb-2">確認メールを送信しました</div>
              <p class="text-body-2 text-medium-emphasis mb-2">
                <strong v-if="email" class="text-high-emphasis">{{ email }}</strong>
                <span v-else>ご登録のメールアドレス</span>
                宛てに確認メールを送信しています。
              </p>
              <p class="text-body-2 text-medium-emphasis mb-0">
                メール内の確認リンクをクリックすると、MoguChart の利用を開始できます。メールが届かない場合は迷惑メールフォルダもご確認ください。
              </p>
            </div>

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
              type="info"
              variant="tonal"
              density="compact"
              class="mb-4 text-body-2"
              closable
              @click:close="infoMessage = ''"
            >
              {{ infoMessage }}
            </v-alert>

            <v-btn
              block
              color="primary"
              size="large"
              variant="flat"
              prepend-icon="mdi-refresh"
              class="text-none mb-3"
              :loading="isChecking"
              @click="handleManualCheck"
            >
              確認完了をチェック
            </v-btn>

            <v-btn
              block
              variant="outlined"
              prepend-icon="mdi-email-fast-outline"
              class="text-none mb-2"
              :loading="isResending"
              :disabled="resendCooldown > 0 || isChecking"
              @click="handleResend"
            >
              {{ resendCooldown > 0 ? `確認メールを再送信（あと ${resendCooldown} 秒）` : '確認メールを再送信' }}
            </v-btn>
          </v-card-text>

          <v-divider />

          <v-card-actions class="justify-center pa-3">
            <v-btn
              variant="text"
              color="grey-darken-1"
              prepend-icon="mdi-logout"
              class="text-none"
              @click="handleSignOut"
            >
              ログアウトして別のアカウントでログイン
            </v-btn>
          </v-card-actions>
        </v-card>
      </v-col>
    </v-row>
  </v-container>
</template>
