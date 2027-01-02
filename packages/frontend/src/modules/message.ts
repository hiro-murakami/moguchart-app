const message = {
  ERROR_INPUT_REQUIRE: '入力必須です',
  ERROR_INPUT_WITHIN: (max: number) => `${max}文字以内で入力してください`,
  ERROR_INPUT_LENGTH: (length: number) => `${length}文字で入力してください`,
  ERROR_INPUT_MIN: (min: number) => `${min}以上の数値を入力してください`,
  ERROR_INVALID_MAIL_ADDRESS: 'メールアドレス形式で入力してください',
  ERROR_PASSWORD_POLICY: '8〜128文字で、英字と数字をそれぞれ1文字以上含めてください',
  ERROR_PASSWORD_MISMATCH: 'パスワードが一致しません',
  ERROR_DATE_BEFORE: '終了日より前の日付にしてください',
  ERROR_DATE_AFTER: '開始日より後の日付にしてください',
  ERROR_DATE_ON_OR_AFTER: (targetLabel: string, unitLabel: string = '日付') =>
    `${targetLabel}以降の${unitLabel}にしてください`,
  ERROR_DATE_ON_OR_BEFORE: (targetLabel: string, unitLabel: string = '日付') =>
    `${targetLabel}以前の${unitLabel}にしてください`,
}

export default message
