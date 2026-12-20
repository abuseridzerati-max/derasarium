import { useEffect, useId, useState, type FormEvent } from 'react'
import { useTranslation } from 'react-i18next'
import { evaluatePasswordRequirements, PASSWORD_MAX_LENGTH, PASSWORD_MIN_LENGTH } from '@derasarium/shared'
import { useAuth } from '../auth/AuthContext'
import { EyeIcon, EyeOffIcon } from '../components/icons'

type ResetPasswordPageProps = {
  onNavigateHome: () => void
  onNavigateLogin: () => void
}

export default function ResetPasswordPage({ onNavigateHome, onNavigateLogin }: ResetPasswordPageProps) {
  const { t } = useTranslation()
  const newPasswordId = useId()
  const confirmPasswordId = useId()
  const { resetPassword, forgotPassword } = useAuth()
  const [token, setToken] = useState<string | null>(null)
  const [password, setPassword] = useState('')
  const [confirmPassword, setConfirmPassword] = useState('')
  const [showPassword, setShowPassword] = useState(false)
  const [showConfirmPassword, setShowConfirmPassword] = useState(false)
  const [submitting, setSubmitting] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [success, setSuccess] = useState(false)

  // Recovery request fallback if token is missing/expired
  const [requestEmail, setRequestEmail] = useState('')
  const [requestMessage, setRequestMessage] = useState<string | null>(null)
  const [requesting, setRequesting] = useState(false)

  useEffect(() => {
    const params = new URLSearchParams(window.location.search)
    const urlToken = params.get('token')
    if (urlToken && urlToken.trim().length > 0) {
      setToken(urlToken.trim())
    } else {
      setToken(null)
    }
  }, [])

  const passwordReq = evaluatePasswordRequirements(password)
  const passwordsMatch = password.length > 0 && password === confirmPassword
  const showConfirmMismatch = confirmPassword.length > 0 && !passwordsMatch
  const isPolicyValid = passwordReq.valid && passwordsMatch

  async function handleSubmit(e: FormEvent) {
    e.preventDefault()
    if (!token) {
      setError(t('resetPassword.missingToken'))
      return
    }
    if (!passwordsMatch) {
      setError(t('resetPassword.mismatch'))
      return
    }
    if (!passwordReq.valid) {
      setError(t('resetPassword.policyError'))
      return
    }

    setSubmitting(true)
    setError(null)
    try {
      await resetPassword(token, password)
      setSuccess(true)
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : t('resetPassword.resetFailed'))
    } finally {
      setSubmitting(false)
    }
  }

  async function handleRequestNewLink(e: FormEvent) {
    e.preventDefault()
    if (!requestEmail.trim()) return
    setRequesting(true)
    setRequestMessage(null)
    setError(null)
    try {
      const msg = await forgotPassword(requestEmail.trim())
      setRequestMessage(msg || t('resetPassword.linkSent'))
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : t('resetPassword.requestFailed'))
    } finally {
      setRequesting(false)
    }
  }

  return (
    <div className="ac-fullscreen-center">
      <div
        className="ac-panel"
        style={{
          width: '100%',
          maxWidth: 440,
          boxShadow: 'var(--shadow-elevate)',
        }}
      >
        {success ? (
          <div style={{ textAlign: 'center' }}>
            <h1 style={{ fontSize: 'var(--font-size-2xl)', margin: '0 0 var(--space-3)' }}>
              {t('resetPassword.completeTitle')}
            </h1>
            <p style={{ color: 'var(--color-success)', margin: 'var(--space-4) 0 var(--space-6)' }}>
              {t('resetPassword.completeBody')}
            </p>
            <button
              onClick={onNavigateLogin}
              className="ac-btn ac-btn--primary"
              style={{ width: '100%', padding: 'var(--space-3)' }}
            >
              {t('resetPassword.logInNow')}
            </button>
          </div>
        ) : token ? (
          <div>
            <h1 style={{ fontSize: 'var(--font-size-2xl)', margin: '0 0 var(--space-2)' }}>
              {t('resetPassword.chooseTitle')}
            </h1>
            <p className="ac-text-muted" style={{ margin: '0 0 var(--space-5)', fontSize: 'var(--font-size-sm)' }}>
              {t('resetPassword.chooseSubtitle')}
            </p>

            <form onSubmit={handleSubmit} style={{ display: 'flex', flexDirection: 'column', gap: 'var(--space-4)' }}>
              <div style={{ display: 'flex', flexDirection: 'column', gap: 'var(--space-2)' }}>
                <label htmlFor={newPasswordId} className="ac-text-muted" style={{ fontSize: 'var(--font-size-sm)' }}>
                  {t('resetPassword.newPassword')}
                </label>
                <div className="ac-password-wrap">
                  <input
                    id={newPasswordId}
                    type={showPassword ? 'text' : 'password'}
                    autoComplete="new-password"
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    required
                    minLength={PASSWORD_MIN_LENGTH}
                    maxLength={PASSWORD_MAX_LENGTH}
                    autoFocus
                    className="ac-input"
                  />
                  <button
                    type="button"
                    className="ac-password-toggle"
                    onClick={() => setShowPassword((prev) => !prev)}
                    aria-label={showPassword ? t('auth.hidePassword') : t('auth.showPassword')}
                    aria-pressed={showPassword}
                  >
                    {showPassword ? <EyeOffIcon size={16} /> : <EyeIcon size={16} />}
                  </button>
                </div>
              </div>

              <div style={{ display: 'flex', flexDirection: 'column', gap: 'var(--space-2)' }}>
                <label htmlFor={confirmPasswordId} className="ac-text-muted" style={{ fontSize: 'var(--font-size-sm)' }}>
                  {t('resetPassword.confirmPassword')}
                </label>
                <div className="ac-password-wrap">
                  <input
                    id={confirmPasswordId}
                    type={showConfirmPassword ? 'text' : 'password'}
                    autoComplete="new-password"
                    value={confirmPassword}
                    onChange={(e) => setConfirmPassword(e.target.value)}
                    required
                    className={`ac-input ${showConfirmMismatch ? 'ac-input--error' : ''}`}
                  />
                  <button
                    type="button"
                    className="ac-password-toggle"
                    onClick={() => setShowConfirmPassword((prev) => !prev)}
                    aria-label={showConfirmPassword ? t('auth.hidePassword') : t('auth.showPassword')}
                    aria-pressed={showConfirmPassword}
                  >
                    {showConfirmPassword ? <EyeOffIcon size={16} /> : <EyeIcon size={16} />}
                  </button>
                </div>
                {showConfirmMismatch && (
                  <span className="ac-field-error">{t('resetPassword.mismatch')}</span>
                )}
              </div>

              <div className="ac-auth-checklist" aria-label="Password requirements">
                <div className={`ac-auth-checklist__item ${passwordReq.minLength && passwordReq.maxLength ? 'ac-auth-checklist__item--met' : ''}`}>
                  <span>{passwordReq.minLength && passwordReq.maxLength ? '✓' : '○'}</span>
                  <span>{t('resetPassword.ruleLength')}</span>
                </div>
                <div className={`ac-auth-checklist__item ${passwordReq.notCommon ? 'ac-auth-checklist__item--met' : ''}`}>
                  <span>{passwordReq.notCommon ? '✓' : '○'}</span>
                  <span>{t('resetPassword.ruleNotCommon')}</span>
                </div>
                <div className={`ac-auth-checklist__item ${passwordReq.notSimplePattern ? 'ac-auth-checklist__item--met' : ''}`}>
                  <span>{passwordReq.notSimplePattern ? '✓' : '○'}</span>
                  <span>{t('resetPassword.ruleNotSimple')}</span>
                </div>
                <div
                  className={`ac-auth-checklist__item ${
                    passwordsMatch
                      ? 'ac-auth-checklist__item--met'
                      : showConfirmMismatch
                        ? 'ac-auth-checklist__item--error'
                        : ''
                  }`}
                >
                  <span>{passwordsMatch ? '✓' : '○'}</span>
                  <span>{t('resetPassword.ruleMatch')}</span>
                </div>
              </div>

              {error && (
                <p className="ac-field-error" role="alert" style={{ fontSize: 'var(--font-size-sm)' }}>
                  {error}
                </p>
              )}

              <button
                type="submit"
                className="ac-btn ac-btn--primary"
                disabled={submitting || !isPolicyValid}
                style={{ padding: 'var(--space-3)' }}
              >
                {submitting ? t('resetPassword.updating') : t('resetPassword.saveBtn')}
              </button>
            </form>

            <div style={{ marginTop: 'var(--space-5)', textAlign: 'center' }}>
              <button
                onClick={onNavigateHome}
                className="ac-link--secondary"
                style={{ background: 'none', border: 'none', cursor: 'pointer' }}
              >
                {t('resetPassword.returnHome')}
              </button>
            </div>
          </div>
        ) : (
          <div style={{ textAlign: 'center' }}>
            <h1 style={{ fontSize: 'var(--font-size-2xl)', margin: '0 0 var(--space-2)' }}>
              {t('resetPassword.requestTitle')}
            </h1>
            <p className="ac-text-muted" style={{ margin: '0 0 var(--space-5)', fontSize: 'var(--font-size-sm)' }}>
              {t('resetPassword.requestSubtitle')}
            </p>

            <form
              onSubmit={handleRequestNewLink}
              style={{ display: 'flex', flexDirection: 'column', gap: 'var(--space-3)', textAlign: 'left' }}
            >
              <input
                type="text"
                placeholder={t('resetPassword.emailOrUsername')}
                value={requestEmail}
                onChange={(e) => setRequestEmail(e.target.value)}
                required
                autoFocus
                className="ac-input"
              />
              <button
                type="submit"
                className="ac-btn ac-btn--primary"
                disabled={requesting || !requestEmail.trim()}
                style={{ padding: 'var(--space-3)' }}
              >
                {requesting ? t('resetPassword.sending') : t('resetPassword.sendLinkBtn')}
              </button>
            </form>

            {requestMessage && (
              <p className="ac-field-success" role="status" style={{ fontSize: 'var(--font-size-sm)', marginTop: 'var(--space-4)' }}>
                {requestMessage}
              </p>
            )}

            {error && (
              <p className="ac-field-error" role="alert" style={{ fontSize: 'var(--font-size-sm)', marginTop: 'var(--space-4)' }}>
                {error}
              </p>
            )}

            <div style={{ marginTop: 'var(--space-6)' }}>
              <button
                onClick={onNavigateLogin}
                className="ac-link--secondary"
                style={{ background: 'none', border: 'none', cursor: 'pointer' }}
              >
                {t('resetPassword.backToLogin')}
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  )
}
