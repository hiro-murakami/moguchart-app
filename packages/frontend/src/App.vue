<script setup lang="ts">
import { provideLoading } from '@/composables/useLoading'
import { useUserStore } from '@/stores/useUserStore'
import { useProjectStore } from '@/stores/useProjectStore'
import { storeToRefs } from 'pinia'
import { onMounted, onUnmounted, ref, computed, watch, provide } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import headerImage from '@/assets/header2.png'
import { VERSION } from '@functions/types/shared'
import AppUserMenu from '@/components/AppUserMenu.vue'
import PublicCreateButton from '@/components/PublicCreateButton.vue'
import PublicPromoBadge from '@/components/PublicPromoBadge.vue'
import LoginDialog from '@/components/LoginDialog.vue'
import EmailVerificationPrompt from '@/components/EmailVerificationPrompt.vue'
import type { AuthFormMode } from '@/components/AuthForm.vue'
import { loginDialogKey, type OpenLoginDialogOptions } from '@/composables/useLoginDialog'
import { fetchPublicProject } from '@/modules/publicApi'

const { isLoading } = provideLoading()
const userStore = useUserStore()
const projectStore = useProjectStore()
const route = useRoute()
const router = useRouter()
const { firebaseUser, currentTheme, versionUpdated } = storeToRefs(userStore)
const showUserDetail = ref(false)
const showManual = ref(false)
const showReleaseNotes = ref(false)
const showApiKeyManage = ref(false)

/** ログインモーダルダイアログの状態 */
const showLoginDialog = ref(false)
const loginDialogInitialMode = ref<AuthFormMode>('login')
const loginDialogGuestNotice = ref(false)
const loginDialogContinueUrl = ref<string | undefined>(undefined)
/** 公開閲覧CTA経由で認証（確認完了含む）を終えた後にトップへ遷移するフラグ */
const pendingNavigateToTopAfterAuth = ref(false)

const openLoginDialog = (options?: OpenLoginDialogOptions) => {
  loginDialogInitialMode.value = options?.mode ?? 'login'
  loginDialogGuestNotice.value = options?.showGuestNotice ?? false
  loginDialogContinueUrl.value = options?.continueUrl
  pendingNavigateToTopAfterAuth.value = options?.navigateToTopAfterAuth ?? false
  showLoginDialog.value = true
}
provide(loginDialogKey, openLoginDialog)

/** 未ログインで公開プロジェクトを閲覧中かどうか */
const isPublicViewMode = ref(false)
/** 公開プロジェクトの判定中フラグ */
const isCheckingPublicProject = ref(false)
/** 公開プロジェクト判定済みの ID キャッシュ（重複チェック防止） */
let lastCheckedPublicId = ''

// 子コンポーネント（useGanttChartView）からアクセスできるように provide
provide('isPublicViewMode', isPublicViewMode)

/** 公開閲覧モード用のテーマオーバーライド（DisplaySettingsMenu から更新される） */
const publicThemeOverride = ref<'light' | 'dark' | 'system' | null>(null)
provide('publicThemeOverride', publicThemeOverride)

const systemTheme = ref<'light' | 'dark'>(window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light')

const compactHeaderQuery = '(max-height: 820px), (max-width: 1280px)'
const isCompactHeader = ref(window.matchMedia(compactHeaderQuery).matches)
const appBarHeight = computed(() => (isCompactHeader.value ? 46 : 54))

const resolveTheme = (theme: 'light' | 'dark' | 'system' | null | undefined): 'light' | 'dark' => {
  if (!theme || theme === 'system') return systemTheme.value
  return theme
}

const effectiveTheme = computed(() => {
  // 公開閲覧モードではオーバーライドを優先
  if (isPublicViewMode.value && publicThemeOverride.value) {
    return resolveTheme(publicThemeOverride.value)
  }
  return resolveTheme(currentTheme.value)
})

const updateSystemTheme = (e: MediaQueryListEvent) => {
  systemTheme.value = e.matches ? 'dark' : 'light'
}

const updateCompactHeader = (e: MediaQueryListEvent) => {
  isCompactHeader.value = e.matches
}

onMounted(() => {
  userStore.initializeAuthListener()
  window.matchMedia('(prefers-color-scheme: dark)').addEventListener('change', updateSystemTheme)
  window.matchMedia(compactHeaderQuery).addEventListener('change', updateCompactHeader)
})

onUnmounted(() => {
  window.matchMedia('(prefers-color-scheme: dark)').removeEventListener('change', updateSystemTheme)
  window.matchMedia(compactHeaderQuery).removeEventListener('change', updateCompactHeader)
})

// バージョンアップ時にリリースノートを自動表示
watch(versionUpdated, (updated) => {
  if (updated) {
    showReleaseNotes.value = true
  }
})

/**
 * 未ログイン時に /:id ルートの場合、公開プロジェクトかどうかをチェックする。
 * 認証状態の確定を待ってから判定するため、onAuthStateChanged → firebaseUser の更新後に実行される。
 */
const checkPublicProject = async () => {
  // ログイン済みの場合は通常フロー
  if (firebaseUser.value) {
    isPublicViewMode.value = false
    lastCheckedPublicId = ''
    return
  }

  // /:id パターンの場合のみ判定
  const routeId = route.params.id as string | undefined
  if (!routeId || routeId === lastCheckedPublicId) return

  lastCheckedPublicId = routeId
  isCheckingPublicProject.value = true
  try {
    const project = await fetchPublicProject(routeId)
    if (project) {
      isPublicViewMode.value = true
      projectStore.setPublicProject(project)
    } else {
      isPublicViewMode.value = false
    }
  } catch {
    isPublicViewMode.value = false
  } finally {
    isCheckingPublicProject.value = false
  }
}

// 認証状態変更 or ルート変更で公開プロジェクトチェックを実行
watch([firebaseUser, () => route.params.id], () => {
  checkPublicProject()
}, { immediate: true })

const returnToSplash = () => {
  projectStore.setProjectId('')
  isPublicViewMode.value = false
  lastCheckedPublicId = ''
  router.push('/')
}

// 公開閲覧CTA経由でのログイン／メール確認完了時にトップへ遷移する
watch(
  () => userStore.isAuthenticated,
  (authenticated) => {
    if (authenticated && pendingNavigateToTopAfterAuth.value) {
      pendingNavigateToTopAfterAuth.value = false
      returnToSplash()
    }
  },
)

// ダイアログがキャンセル閉じされた場合やログアウト時に保留フラグをリセット
watch(showLoginDialog, (opened) => {
  if (!opened && !firebaseUser.value) {
    pendingNavigateToTopAfterAuth.value = false
  }
})

watch(firebaseUser, (user) => {
  if (!user) {
    pendingNavigateToTopAfterAuth.value = false
  }
})

/** メール確認待ち画面を表示すべきかどうか */
const shouldShowEmailVerification = computed(() => {
  return userStore.isEmailUnverified
})

/** router-view を表示すべきかどうか */
const shouldShowRouterView = computed(() => {
  return userStore.isAuthenticated || isPublicViewMode.value
})

/** LoginPrompt を表示すべきかどうか */
const shouldShowLoginPrompt = computed(() => {
  return !firebaseUser.value && !isPublicViewMode.value && !isCheckingPublicProject.value
})

const handleHeaderLoginClick = () => {
  openLoginDialog({
    mode: 'login',
    continueUrl: route.params.id ? window.location.href : window.location.origin,
  })
}
</script>

<template>
  <DialogProvider>
    <v-app :theme="effectiveTheme" :style="{ '--app-bar-height': `${appBarHeight}px` }">
      <v-app-bar color="moguChartColor" :height="appBarHeight">
        <img :src="headerImage" :height="isCompactHeader ? 28 : 32" class="header-image ml-3" @click="returnToSplash" />
        <span class="ml-2 text-label-large version-badge">v{{ VERSION }}</span>
        <v-spacer />
        <TooltipBtn
          icon="mdi-book-open-variant"
          variant="text"
          density="comfortable"
          class="mr-1"
          tooltip="操作マニュアル"
          @click="showManual = !showManual"
        />
        <PublicCreateButton
          v-if="isPublicViewMode && !firebaseUser"
          @navigate-to-top="returnToSplash"
        />
        <v-btn v-if="!firebaseUser" size="small" class="mr-2" @click="handleHeaderLoginClick"> Login </v-btn>
        <AppUserMenu
          v-else
          v-model:show-user-detail="showUserDetail"
          v-model:show-release-notes="showReleaseNotes"
          v-model:show-api-key-manage="showApiKeyManage"
        />
      </v-app-bar>
      <v-main>
        <EmailVerificationPrompt v-if="shouldShowEmailVerification" />
        <router-view v-else-if="shouldShowRouterView" />
        <LoginPrompt v-else-if="shouldShowLoginPrompt" />
        <LoginDialog
          v-model="showLoginDialog"
          :initial-mode="loginDialogInitialMode"
          :show-guest-notice="loginDialogGuestNotice"
          :continue-url="loginDialogContinueUrl"
        />
        <UserDetailDialog v-model="showUserDetail" />
        <OperationManualDrawer v-model="showManual" />
        <ReleaseNotesDialog v-model="showReleaseNotes" />
        <ApiKeyManageDialog v-model="showApiKeyManage" />
      </v-main>

      <PublicPromoBadge :visible="isPublicViewMode" @navigate-to-top="returnToSplash" />

      <v-overlay v-model="isLoading" class="align-center justify-center" persistent>
        <v-progress-circular indeterminate size="64" />
      </v-overlay>
    </v-app>
  </DialogProvider>
</template>

<style scoped lang="scss">
.header-image {
  border-radius: 6px;
  cursor: pointer;
  flex-shrink: 0;
}

.version-badge {
  opacity: 0.7;
  white-space: nowrap;
  flex-shrink: 0;
}
</style>
