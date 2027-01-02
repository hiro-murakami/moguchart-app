import { defineStore } from 'pinia'
import { VERSION, type User, type TutorialKey } from '@functions/types/shared'
import { selectUser, upsertUser, selectCollaborators } from '@/modules/scripts'
import {
  signInWithPopup,
  signInAnonymously,
  signInWithEmailAndPassword,
  createUserWithEmailAndPassword,
  sendEmailVerification,
  sendPasswordResetEmail,
  updateProfile,
  updatePassword,
  reauthenticateWithCredential,
  EmailAuthProvider,
  GoogleAuthProvider,
  onAuthStateChanged,
  signOut as firebaseSignOut,
  type ActionCodeSettings,
  type User as FirebaseUser,
} from 'firebase/auth'
import { auth } from '@/firebase'
import { toDateTimeString } from '@/modules/utils'
import { clearGoogleSheetsAccessTokenCache } from '@/modules/googleSheets/auth'
import { getAuthErrorCode } from '@/modules/authErrors'

let syncInFlightUid: string | null = null
let syncInFlightPromise: Promise<void> | null = null

export const useUserStore = defineStore('user', {
  state: () => ({
    user: null as User | null,
    firebaseUser: null as FirebaseUser | null,
    /**
     * Firebase User の emailVerified は reload() でインプレース更新されるため、
     * Vue のリアクティビティを確実に発火させるためにプリミティブ state として保持する
     */
    emailVerified: false,
    /** メール／パスワードプロバイダが紐づいているかどうか */
    hasPasswordProvider: false,
    /** 新規登録時の updateProfile 直後の表示名を保持（reload 前のフォールバック用） */
    authDisplayName: '',
    /** 新規登録直後の初回確認メール送信中フラグ */
    verificationEmailSending: false,
    /** 新規登録直後の初回確認メール送信に失敗した場合のフラグ */
    verificationEmailFailed: false,
    /** 過去に関わったコラボレーター（補完候補用） */
    collaborators: [] as User[],
    /** バージョンが更新されたかどうか（初回ログイン時はfalse） */
    versionUpdated: false,
    /** プロジェクト一覧ダイアログの自動表示を抑制するフラグ（匿名ログイン後の案内ダイアログ表示中に使用） */
    suppressProjectList: false,
  }),

  getters: {
    currentUser(state): User | null {
      return state.user
    },
    /** 匿名ログイン中かどうか */
    isAnonymous(state): boolean {
      return !!state.firebaseUser?.isAnonymous
    },
    /** メール／パスワード等でログイン済みだがメールアドレス未確認の状態かどうか */
    isEmailUnverified(state): boolean {
      return !!state.firebaseUser && !state.firebaseUser.isAnonymous && !state.emailVerified
    },
    /** アプリ本体を利用可能な認証済み状態かどうか（匿名またはメール確認済み） */
    isAuthenticated(state): boolean {
      return !!state.firebaseUser && (state.firebaseUser.isAnonymous || state.emailVerified)
    },
    currentTheme(state): 'light' | 'dark' | 'system' | undefined {
      return state.user?.attribute.theme
    },
  },

  actions: {
    applyFirebaseUserMeta(firebaseUser: FirebaseUser | null) {
      this.firebaseUser = firebaseUser
      this.emailVerified = !!firebaseUser?.emailVerified
      this.hasPasswordProvider = !!firebaseUser?.providerData?.some(
        (profile) => profile?.providerId === EmailAuthProvider.PROVIDER_ID,
      )
      if (firebaseUser?.displayName) {
        this.authDisplayName = firebaseUser.displayName
      } else if (!firebaseUser) {
        this.authDisplayName = ''
      }
    },

    async fetchUser(identifier: string) {
      if (!identifier) return
      this.user = await selectUser(identifier)
    },

    async saveUser(user: User) {
      await upsertUser(user)
      this.user = user
    },

    isProjectStarred(projectId: string): boolean {
      return !!this.user?.attribute?.projectSettings?.[projectId]?.starred
    },

    async toggleProjectStar(projectId: string): Promise<boolean> {
      if (!this.user || !projectId) return false
      const currentSettings = this.user.attribute?.projectSettings?.[projectId] || {}
      const nextStarred = !currentSettings.starred
      const projectSettings = {
        ...this.user.attribute?.projectSettings,
        [projectId]: {
          ...currentSettings,
          starred: nextStarred,
        },
      }
      this.user = {
        ...this.user,
        attribute: {
          ...this.user.attribute,
          projectSettings,
        },
      }
      await this.saveUser(this.user)
      return nextStarred
    },

    async completeTutorial(key: TutorialKey) {
      if (!this.user) return

      if (!this.user.attribute) this.user.attribute = {} as any
      if (!this.user.attribute.tutorialCompleted) this.user.attribute.tutorialCompleted = {}

      if (!this.user.attribute.tutorialCompleted[key]) {
        this.user.attribute.tutorialCompleted[key] = true
        await this.saveUser(this.user)
      }
    },

    /** Googleログイン（エラーを呼び出し元へ通知する） */
    async signInWithGoogle() {
      const provider = new GoogleAuthProvider()
      const credential = await signInWithPopup(auth, provider)
      this.verificationEmailFailed = false
      this.applyFirebaseUserMeta(credential.user)
    },

    /** Googleログイン（既存呼び出し元向けの後方互換ラッパー） */
    async signIn() {
      try {
        await this.signInWithGoogle()
      } catch (error) {
        console.error('Sign in error:', error)
      }
    },

    /** メール／パスワードでログイン */
    async signInWithEmail(email: string, password: string): Promise<{ emailVerified: boolean }> {
      const credential = await signInWithEmailAndPassword(auth, email.trim(), password)
      this.verificationEmailFailed = false
      this.applyFirebaseUserMeta(credential.user)
      return { emailVerified: credential.user.emailVerified }
    },

    /** メール／パスワードで新規アカウント登録し、確認メールを送信 */
    async signUpWithEmail(
      email: string,
      password: string,
      displayName: string,
      continueUrl?: string,
    ): Promise<{ verificationEmailSent: boolean }> {
      const trimmedName = displayName.trim()
      this.verificationEmailSending = true
      this.verificationEmailFailed = false
      try {
        const credential = await createUserWithEmailAndPassword(auth, email.trim(), password)

        if (trimmedName) {
          await updateProfile(credential.user, { displayName: trimmedName })
        }

        this.authDisplayName = trimmedName || credential.user.displayName || ''
        this.applyFirebaseUserMeta(auth.currentUser ?? credential.user)

        const actionCodeSettings: ActionCodeSettings = {
          url: continueUrl || window.location.origin,
        }
        try {
          await sendEmailVerification(credential.user, actionCodeSettings)
          this.verificationEmailFailed = false
          return { verificationEmailSent: true }
        } catch (error) {
          console.error('Failed to send verification email:', error)
          this.verificationEmailFailed = true
          return { verificationEmailSent: false }
        }
      } finally {
        this.verificationEmailSending = false
      }
    },

    /** 確認メールを再送信 */
    async resendVerificationEmail(continueUrl?: string) {
      const currentUser = auth.currentUser
      if (!currentUser) {
        throw new Error('認証ユーザーが見つかりません')
      }
      const actionCodeSettings: ActionCodeSettings = {
        url: continueUrl || window.location.origin,
      }
      await sendEmailVerification(currentUser, actionCodeSettings)
      this.verificationEmailFailed = false
    },

    /**
     * メールアドレスの確認完了状態を再取得する。
     * 確認完了していた場合は ID トークンを強制リフレッシュしてから DB 同期を行う。
     */
    async checkEmailVerification(): Promise<boolean> {
      const currentUser = auth.currentUser
      if (!currentUser) return false

      await currentUser.reload()
      const refreshedUser = auth.currentUser ?? currentUser

      if (!refreshedUser.emailVerified) {
        this.applyFirebaseUserMeta(refreshedUser)
        return false
      }

      // IDトークン内の email_verified クレームを即時反映させるため強制リフレッシュ
      await refreshedUser.getIdToken(true)
      this.verificationEmailFailed = false
      this.applyFirebaseUserMeta(refreshedUser)
      await this.syncAuthenticatedUser(refreshedUser)
      return true
    },

    /**
     * パスワード再設定メールを送信する。
     * Email Enumeration Protection 前提のため auth/user-not-found は成功扱いにする。
     */
    async sendPasswordReset(email: string) {
      const actionCodeSettings: ActionCodeSettings = {
        url: window.location.origin,
      }
      try {
        await sendPasswordResetEmail(auth, email.trim(), actionCodeSettings)
      } catch (error) {
        if (getAuthErrorCode(error) === 'auth/user-not-found') {
          return
        }
        throw error
      }
    },

    /** 現在のパスワードで再認証したうえでパスワードを変更 */
    async changePassword(currentPassword: string, newPassword: string) {
      const currentUser = auth.currentUser
      if (!currentUser || !currentUser.email) {
        throw new Error('認証ユーザーが見つかりません')
      }
      const credential = EmailAuthProvider.credential(currentUser.email, currentPassword)
      await reauthenticateWithCredential(currentUser, credential)
      await updatePassword(currentUser, newPassword)
    },

    /** 匿名ログイン */
    async signInAnonymously() {
      try {
        await signInAnonymously(auth)
      } catch (error) {
        console.error('Anonymous sign in error:', error)
      }
    },

    async signOut() {
      try {
        await firebaseSignOut(auth)
        this.clear()
      } catch (error) {
        console.error('Sign out error:', error)
      }
    },

    /** 認証完了済み（確認済みまたは匿名）ユーザーを DB・コラボレーター情報と同期する */
    async syncAuthenticatedUser(firebaseUser: FirebaseUser) {
      if (syncInFlightUid === firebaseUser.uid && syncInFlightPromise) {
        return syncInFlightPromise
      }

      syncInFlightUid = firebaseUser.uid
      const task = (async () => {
        try {
          // まず uid で検索
          await this.fetchUser(firebaseUser.uid)

          // uid で見つからず、email がある場合は既存ユーザー移行のため email でも検索
          if (!this.user && firebaseUser.email) {
            await this.fetchUser(firebaseUser.email)
          }

          const fallbackDisplayName =
            firebaseUser.displayName ||
            this.authDisplayName ||
            (firebaseUser.isAnonymous ? 'ゲスト' : '')

          if (this.user) {
            const previousVersion = this.user.attribute?.appVersion
            // 新規ユーザーでなく、前回バージョンが現在と異なる場合はリリースノートを表示
            this.versionUpdated = !!previousVersion && previousVersion !== VERSION
            // 過去に入り込んだ非メールアドレス文字列（UIDなど）をクリーンアップ
            const cleanHistory = (this.user.attribute?.authorityInputHistory ?? []).filter(
              (val) => typeof val === 'string' && val.includes('@'),
            )
            this.user = {
              ...this.user,
              id: firebaseUser.uid,
              email: firebaseUser.email || this.user.email || undefined,
              // 既存の displayName が設定されている場合は保持し、未設定の場合のみ初期値を設定
              displayName: this.user.displayName || fallbackDisplayName,
              attribute: {
                ...this.user.attribute,
                authorityInputHistory: cleanHistory,
                lastLoginAt: toDateTimeString(),
                photoURL: firebaseUser.photoURL ?? this.user.attribute?.photoURL ?? null,
                appVersion: VERSION,
              },
            }
          } else {
            this.user = {
              id: firebaseUser.uid,
              email: firebaseUser.email || undefined,
              displayName: fallbackDisplayName,
              attribute: {
                lastLoginAt: toDateTimeString(),
                photoURL: firebaseUser.photoURL,
                appVersion: VERSION,
              },
            }
          }

          if (this.user) {
            await this.saveUser(this.user)
          }
          // コラボレーター一覧を自動取得
          await this.fetchCollaborators()
        } finally {
          if (syncInFlightUid === firebaseUser.uid) {
            syncInFlightUid = null
            syncInFlightPromise = null
          }
        }
      })()

      syncInFlightPromise = task
      return task
    },

    initializeAuthListener() {
      onAuthStateChanged(auth, async (firebaseUser) => {
        if (!firebaseUser) {
          this.clear()
          return
        }

        this.applyFirebaseUserMeta(firebaseUser)

        // メール未確認ユーザーは DB 同期やバックエンド呼び出しを行わず、確認待ち画面に留める
        if (!firebaseUser.isAnonymous && !firebaseUser.emailVerified) {
          this.user = null
          this.collaborators = []
          this.versionUpdated = false
          return
        }

        await this.syncAuthenticatedUser(firebaseUser)
      })
    },

    /** 過去に関わったコラボレーター一覧を取得（過去の入力履歴もフォールバック統合） */
    async fetchCollaborators() {
      if (!this.firebaseUser || this.isEmailUnverified) return
      try {
        const fetched = await selectCollaborators()
        const userMap = new Map<string, User>()

        const myEmail = this.firebaseUser.email?.toLowerCase().trim()
        const myUid = this.firebaseUser.uid

        // 1. バックエンドから取得した本物のコラボレーター
        for (const u of fetched || []) {
          const lowerEmail = u.email?.toLowerCase().trim()
          if (u.id === myUid || (lowerEmail && lowerEmail === myEmail)) {
            continue
          }
          const key = u.email || u.id
          if (key) {
            userMap.set(key, u)
          }
        }

        // 2. 過去の authorityInputHistory にあるメールアドレスのフォールバック
        const history = this.user?.attribute?.authorityInputHistory ?? []
        for (const item of history) {
          if (typeof item === 'string' && item.includes('@')) {
            const lowerItem = item.toLowerCase().trim()
            if (lowerItem === myEmail || item === myUid) {
              continue
            }
            if (!userMap.has(item) && !userMap.has(lowerItem)) {
              userMap.set(item, {
                id: item,
                email: item,
                attribute: {},
              })
            }
          }
        }

        this.collaborators = Array.from(userMap.values())
      } catch (e) {
        console.warn('[useUserStore] Failed to fetch collaborators:', e)
      }
    },

    clear() {
      clearGoogleSheetsAccessTokenCache()
      syncInFlightUid = null
      syncInFlightPromise = null
      this.user = null
      this.firebaseUser = null
      this.emailVerified = false
      this.hasPasswordProvider = false
      this.authDisplayName = ''
      this.verificationEmailSending = false
      this.verificationEmailFailed = false
      this.collaborators = []
      this.versionUpdated = false
    },

    setSuppressProjectList(value: boolean) {
      this.suppressProjectList = value
    },
  },
})
