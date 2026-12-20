import { useUserStore } from '@/stores/useUserStore'
import { useAlert } from '@/composables/useAlert'

/**
 * 公開URL閲覧モードから「Googleで無料作成」または「登録不要・ゲストですぐ試す」へ進む共通アクション。
 * DialogProvider の配下（子コンポーネント）から呼び出すこと。
 */
export function usePublicCreateActions(onNavigateToTop: () => void) {
  const userStore = useUserStore()
  const alert = useAlert()

  const handleCreateWithGoogle = async () => {
    await userStore.signIn()
    if (userStore.firebaseUser) {
      onNavigateToTop()
    }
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
    handleTryAsGuest,
  }
}
