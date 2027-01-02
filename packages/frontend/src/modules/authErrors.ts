export type AuthErrorContext = 'login' | 'signup' | 'reset' | 'reauth' | 'verify' | 'google'

export function getAuthErrorCode(error: unknown): string {
  if (typeof error === 'object' && error !== null && 'code' in error) {
    const code = (error as { code?: unknown }).code
    if (typeof code === 'string') {
      return code
    }
  }
  return ''
}

export function isAuthCancelledError(error: unknown): boolean {
  const code = getAuthErrorCode(error)
  return code === 'auth/popup-closed-by-user' || code === 'auth/cancelled-popup-request'
}

/**
 * Firebase Auth のエラーコードをユーザー向けの安全な日本語メッセージに変換する。
 * Email Enumeration Protection を前提に、ログインやパスワード再設定では
 * アカウントの存在有無を断定しない文言を使用する。
 */
export function getAuthErrorMessage(error: unknown, context: AuthErrorContext = 'login'): string {
  const code = getAuthErrorCode(error)

  switch (code) {
    case 'auth/invalid-credential':
    case 'auth/wrong-password':
    case 'auth/user-not-found':
      if (context === 'reauth') {
        return '現在のパスワードが正しくありません。'
      }
      return 'メールアドレスまたはパスワードが正しくありません。Google アカウントで登録済みの場合は「Google でログイン」をご利用ください。'

    case 'auth/email-already-in-use':
      return 'このメールアドレスは既に使用されています。ログインをお試しいただくか、Google アカウントで登録済みの場合は「Google でログイン」をご利用ください。'

    case 'auth/invalid-email':
      return 'メールアドレスの形式が正しくありません。'

    case 'auth/weak-password':
      return 'パスワードの強度が不足しています。8文字以上で英字・数字を各1文字以上含めてください。'

    case 'auth/too-many-requests':
      return '試行回数が多すぎます。しばらく時間をおいてから再度お試しください。'

    case 'auth/network-request-failed':
      return 'ネットワークエラーが発生しました。接続状態を確認して再度お試しください。'

    case 'auth/user-disabled':
      return 'このアカウントは無効化されています。'

    case 'auth/popup-blocked':
      return 'ブラウザにより認証ポップアップがブロックされました。ポップアップを許可して再度お試しください。'

    case 'auth/requires-recent-login':
      return 'セキュリティのため再認証が必要です。再度ログインしてからお試しください。'

    case 'auth/operation-not-allowed':
      return 'このログイン方法は現在利用できません。管理者にお問い合わせください。'

    default:
      switch (context) {
        case 'signup':
          return 'アカウントの作成に失敗しました。時間をおいて再度お試しください。'
        case 'reset':
          return 'パスワード再設定メールの送信に失敗しました。時間をおいて再度お試しください。'
        case 'reauth':
          return 'パスワードの変更に失敗しました。時間をおいて再度お試しください。'
        case 'verify':
          return '確認メールの送信に失敗しました。しばらく時間をおいてから再度お試しください。'
        case 'google':
          return 'Google ログインに失敗しました。時間をおいて再度お試しください。'
        default:
          return 'ログインに失敗しました。時間をおいて再度お試しください。'
      }
  }
}
