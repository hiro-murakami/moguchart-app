import { inject, type InjectionKey } from 'vue'
import type { AuthFormMode } from '@/components/AuthForm.vue'

export interface OpenLoginDialogOptions {
  mode?: AuthFormMode
  showGuestNotice?: boolean
  continueUrl?: string
  navigateToTopAfterAuth?: boolean
}

export type OpenLoginDialogFunction = (options?: OpenLoginDialogOptions) => void

export const loginDialogKey: InjectionKey<OpenLoginDialogFunction> = Symbol('loginDialog')

export const useLoginDialog = () => {
  const openLoginDialog = inject(loginDialogKey)
  if (!openLoginDialog) {
    throw new Error('openLoginDialog() is not provided.')
  }
  return openLoginDialog
}
