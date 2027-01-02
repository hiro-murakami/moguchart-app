import message from '@/modules/message'
import { isEmailFormat } from '@/modules/utils'

export type ComponentRule = (value: any) => string | boolean

const inputRules = {
  none: () => true,
  required: (value: string | any[]) => {
    if (Array.isArray(value)) {
      return !!value.length || message.ERROR_INPUT_REQUIRE
    }
    return !!value || message.ERROR_INPUT_REQUIRE
  },
  within: (max: number) => (value: string) => !value || value.length <= max || message.ERROR_INPUT_WITHIN(max),
  length: (length: number) => (value: string) =>
    !value || value.length === length || message.ERROR_INPUT_LENGTH(length),
  minNumber: (min: number) => (value: any) => {
    if (value === null || value === undefined || value === '') return true
    const num = Number(value)
    return (!isNaN(num) && num >= min) || message.ERROR_INPUT_MIN(min)
  },
  isMailAddress: (value: any) => {
    if (!value) return true
    let email = ''
    if (typeof value === 'object' && value !== null) {
      email = value.value || value.email || value.id || value.title || ''
    } else if (typeof value === 'string') {
      const emailMatch = value.match(/<([^>]+)>|\(([^)]+@[^)]+)\)/)
      email = emailMatch ? (emailMatch[1] || emailMatch[2] || value) : value
    } else {
      email = String(value)
    }
    email = email.trim()
    if (!email) return true
    return isEmailFormat(email) || message.ERROR_INVALID_MAIL_ADDRESS
  },
  areMailAddresses: (values: (string | { value: string })[]) => {
    if (!values || values.length === 0) return true
    const emails = values.map((v) => (typeof v === 'string' ? v : v?.value ?? ''))
    // 匿名ユーザーのuid（メールアドレス形式でない値）はバリデーション対象外とする
    const hasInvalid = emails.some((value) => isEmailFormat(value) ? false : value.includes('@') ? true : false)
    return !hasInvalid || message.ERROR_INVALID_MAIL_ADDRESS
  },
  /** 改行区切りテキスト内の各行がメールアドレス形式であることを検証する */
  areMailAddressLines: (value: string) => {
    if (!value) return true
    const lines = value.split('\n')
    const invalidLines: number[] = []
    lines.forEach((line, i) => {
      const trimmed = line.trim()
      if (trimmed && !/^[\w\-._]+@[\w\-._]+\.[A-Za-z]+$/.test(trimmed)) {
        invalidLines.push(i + 1)
      }
    })
    if (invalidLines.length === 0) return true
    return `${invalidLines.join(', ')} 行目: ${message.ERROR_INVALID_MAIL_ADDRESS}`
  },
  /** パスワード強度チェック（8〜128文字、英字・数字を各1文字以上） */
  password: (value: string) => {
    if (!value) return true
    const validLength = value.length >= 8 && value.length <= 128
    const hasLetter = /[A-Za-z]/.test(value)
    const hasNumber = /[0-9]/.test(value)
    return (validLength && hasLetter && hasNumber) || message.ERROR_PASSWORD_POLICY
  },
  /** パスワード確認一致チェック */
  passwordConfirm: (getTarget: () => string) => (value: string) => {
    if (!value) return true
    return value === getTarget() || message.ERROR_PASSWORD_MISMATCH
  },
  dateBefore: (target: string) => (value: string) => {
    if (!value || !target) return true
    return value <= target || message.ERROR_DATE_BEFORE
  },
  dateAfter: (target: string) => (value: string) => {
    if (!value || !target) return true
    return value >= target || message.ERROR_DATE_AFTER
  },
  dateOnOrAfter:
    (target: string, targetLabel: string, unitLabel: string = '日付') =>
    (value: string) => {
      if (!value || !target) return true
      return value >= target || message.ERROR_DATE_ON_OR_AFTER(targetLabel, unitLabel)
    },
  dateOnOrBefore:
    (target: string, targetLabel: string, unitLabel: string = '日付') =>
    (value: string) => {
      if (!value || !target) return true
      return value <= target || message.ERROR_DATE_ON_OR_BEFORE(targetLabel, unitLabel)
    },
}

export default inputRules
