import { GoogleAuthProvider, reauthenticateWithPopup } from 'firebase/auth'
import { auth } from '@/firebase'
import { GoogleSheetsAuthError } from './types'

/**
 * 本アプリが作成したファイルのみ操作できる最小権限（非機密 / Non-sensitive）スコープ
 * Google Sheets API v4 の spreadsheets.create / spreadsheets.batchUpdate に対応
 */
export const GOOGLE_SHEETS_SCOPE = 'https://www.googleapis.com/auth/drive.file'

/** OAuth アクセストークンのキャッシュ有効時間（安全マージン込みで 50 分） */
const TOKEN_CACHE_TTL_MS = 50 * 60 * 1000

interface CachedToken {
  uid: string
  accessToken: string
  expiresAt: number
}

/** セキュリティのため Web Storage へは保存せずメモリ上でのみ保持する */
let cachedToken: CachedToken | null = null

/**
 * キャッシュ済みの Google Sheets アクセストークンを破棄する
 * ログアウト時・ユーザー切替時・401/403 エラー時に呼び出す
 */
export function clearGoogleSheetsAccessTokenCache(): void {
  cachedToken = null
}

/**
 * Firebase Auth (GoogleAuthProvider + reauthenticateWithPopup) を用いて
 * Google Sheets API 用の OAuth アクセストークンをオンデマンド取得する
 */
export async function getGoogleSheetsAccessToken(options?: { forceConsent?: boolean }): Promise<string> {
  const currentUser = auth.currentUser
  if (!currentUser) {
    clearGoogleSheetsAccessTokenCache()
    throw new GoogleSheetsAuthError(
      'not-authenticated',
      'Google スプレッドシートへのエクスポートには Google アカウントでのログインが必要です。',
    )
  }

  if (currentUser.isAnonymous) {
    clearGoogleSheetsAccessTokenCache()
    throw new GoogleSheetsAuthError(
      'anonymous-user',
      'ゲストユーザーでは Google スプレッドシートへエクスポートできません。Google アカウントでログインしてください。',
    )
  }

  const hasGoogleProvider = currentUser.providerData.some(
    (profile) => profile?.providerId === GoogleAuthProvider.PROVIDER_ID,
  )
  if (!hasGoogleProvider) {
    clearGoogleSheetsAccessTokenCache()
    throw new GoogleSheetsAuthError(
      'not-google-user',
      'Google アカウントでログインしているユーザーのみ Google スプレッドシートへエクスポートできます。',
    )
  }

  const now = Date.now()
  if (
    !options?.forceConsent &&
    cachedToken &&
    cachedToken.uid === currentUser.uid &&
    now < cachedToken.expiresAt
  ) {
    return cachedToken.accessToken
  }

  // 別ユーザーや期限切れのキャッシュは確実にクリア
  clearGoogleSheetsAccessTokenCache()

  const provider = new GoogleAuthProvider()
  provider.addScope(GOOGLE_SHEETS_SCOPE)

  const customParams: Record<string, string> = {}
  if (currentUser.email) {
    customParams.login_hint = currentUser.email
  }
  if (options?.forceConsent) {
    customParams.prompt = 'consent'
  }
  if (Object.keys(customParams).length > 0) {
    provider.setCustomParameters(customParams)
  }

  try {
    const result = await reauthenticateWithPopup(currentUser, provider)
    const credential = GoogleAuthProvider.credentialFromResult(result)
    const accessToken = credential?.accessToken

    if (!accessToken) {
      throw new GoogleSheetsAuthError(
        'missing-token',
        'Google のアクセストークンを取得できませんでした。再度お試しください。',
      )
    }

    cachedToken = {
      uid: currentUser.uid,
      accessToken,
      expiresAt: Date.now() + TOKEN_CACHE_TTL_MS,
    }
    return accessToken
  } catch (error: any) {
    if (error instanceof GoogleSheetsAuthError) {
      throw error
    }

    const code = typeof error?.code === 'string' ? error.code : ''

    if (code === 'auth/popup-closed-by-user' || code === 'auth/cancelled-popup-request') {
      throw new GoogleSheetsAuthError('cancelled', '認証がキャンセルされました。')
    }

    if (code === 'auth/popup-blocked') {
      throw new GoogleSheetsAuthError(
        'popup-blocked',
        'ブラウザにより認証ポップアップがブロックされました。ポップアップを許可して再度お試しください。',
      )
    }

    if (code === 'auth/user-mismatch') {
      const emailHint = currentUser.email ? `（${currentUser.email}）` : ''
      throw new GoogleSheetsAuthError(
        'user-mismatch',
        `現在ログイン中の Google アカウント${emailHint}を選択してください。`,
        currentUser.email || undefined,
      )
    }

    throw new GoogleSheetsAuthError(
      'unknown',
      'Google アカウントの認証に失敗しました。しばらく待ってから再度お試しください。',
    )
  }
}
