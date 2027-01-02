import { useUserStore } from '@/stores/useUserStore'
import { useAlert } from '@/composables/useAlert'
import { useLoginDialog } from '@/composables/useLoginDialog'

/**
 * 公開URL閲覧モードから「Googleで無料作成」「メールで無料作成」または「登録不要・ゲストですぐ試す」へ進む共通アクション。
 * DialogProvider の配下（子コンポーネント）から呼び出すこと。
 */
export function usePublicCreateActions(onNavigateToTop: () => void) {
  const userStore = useUserStore()
  const alert = useAlert()
  const openLoginDialog = useLoginDialog()

  const handleCreateWithGoogle = async () => {
    await userStore.signIn()
    if (userStore.isAuthenticated) {
      onNavigateToTop()
    }
  }

  const handleCreateWithEmail = () => {
    openLoginDialog({
      mode: 'signup',
      continueUrl: window.location.origin,
      navigateToTopAfterAuth: true,
    })
  }

  const handleTryAsGuest = async () => {
    userStore.setSuppressProjectList(true)
    await userStore.signInAnonymously()
    if (userStore.firebaseUser) {
      onNavigateToTop()
      await alert({
        title: 'ゲストユーザーとしてログインしました',
        message: 'ゲストユーザーで作成したデータは、およそ24時間後に自動削除されます。',
      })
    }
    userStore.setSuppressProjectList(false)
  }

  return {
    handleCreateWithGoogle,
    handleCreateWithEmail,
    handleTryAsGuest,
  }
}
