import { useEffect, useId, useState, type FormEvent } from 'react'
import { useTranslation } from 'react-i18next'
import {
  CURRENT_POLICY_VERSIONS,
  evaluatePasswordRequirements,
  PASSWORD_MAX_LENGTH,
  PASSWORD_MIN_LENGTH,
} from '@derasarium/shared'
import { useAuth } from '../auth/AuthContext'
import { ApiError } from '../lib/api'
import { readCapturedReferralCode } from '../lib/referralAttribution'
import { isTurnstileConfigured } from '../lib/turnstile'
import { CheckIcon, CloseIcon, CoinIcon, EyeIcon, EyeOffIcon } from './icons'
import TurnstileWidget from './TurnstileWidget'

type AuthModalMode = 'login' | 'signup' | 'forgot-password'
type SignupStep = 'account' | 'verify'

const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/
const USERNAME_PATTERN = /^[a-zA-Z0-9_]{3,20}$/

type AuthModalProps = {
  initialMode: 'login' | 'signup'
  onClose: () => void
}

export default function AuthModal({ initialMode, onClose }: AuthModalProps) {
  const { t } = useTranslation()
  const loginPasswordId = useId()
  const signupPasswordId = useId()
  const signupConfirmId = useId()
  const otpInputId = useId()

  const {
    sendRegistrationCode,
    verifyRegistrationCode,
    signUp,
    logIn,
    forgotPassword,
    clearError,
    error,
  } = useAuth()

  const [mode, setMode] = useState<AuthModalMode>(initialMode)
  const [signupStep, setSignupStep] = useState<SignupStep>('account')

  // Login & Step 1 account fields
  const [username, setUsername] = useState('')
  const [password, setPassword] = useState('')
  const [confirmPassword, setConfirmPassword] = useState('')
  const [showPassword, setShowPassword] = useState(false)
  const [showConfirmPassword, setShowConfirmPassword] = useState(false)
  const [agreeToTerms, setAgreeToTerms] = useState(false)
  const [referralCode, setReferralCode] = useState(() => readCapturedReferralCode() ?? '')
  const [referralCodeSource, setReferralCodeSource] = useState<'auto' | 'manual'>(() =>
    readCapturedReferralCode() ? 'auto' : 'manual',
  )

  // Step 1 email & Step 2 verification state
  const [email, setEmail] = useState('')
  const [verifiedEmail, setVerifiedEmail] = useState('')
  const [otpCode, setOtpCode] = useState('')
  const [verificationToken, setVerificationToken] = useState('')
  const [resendCooldown, setResendCooldown] = useState(0)
  const [devCode, setDevCode] = useState<string | null>(null)
  const [resending, setResending] = useState(false)

  // Forgot password field
  const [recoveryIdentifier, setRecoveryIdentifier] = useState('')

  // Feedback state
  const [submitting, setSubmitting] = useState(false)
  const [localError, setLocalError] = useState<string | null>(null)
  const [infoMessage, setInfoMessage] = useState<string | null>(null)
  const [turnstileToken, setTurnstileToken] = useState<string | null>(null)
  const [turnstileResetSignal, setTurnstileResetSignal] = useState(0)
  const turnstileRequired = isTurnstileConfigured()

  function resetTurnstile() {
    setTurnstileToken(null)
    setTurnstileResetSignal((prev) => prev + 1)
  }

  useEffect(() => {
    const prevTitle = document.title
    if (mode === 'signup') document.title = t('meta.titleSignup')
    else if (mode === 'login') document.title = t('meta.titleLogin')
    return () => {
      document.title = prevTitle
    }
  }, [mode, t])

  useEffect(() => {
    if (resendCooldown <= 0) return
    const timer = window.setInterval(() => {
      setResendCooldown((prev) => (prev <= 1 ? 0 : prev - 1))
    }, 1000)
    return () => window.clearInterval(timer)
  }, [resendCooldown])

  function switchMode(nextMode: AuthModalMode) {
    setMode(nextMode)
    setSignupStep('account')
    clearError()
    setLocalError(null)
    setInfoMessage(null)
    setShowPassword(false)
    setShowConfirmPassword(false)
    resetTurnstile()
  }

  function goBackToAccountStep() {
    clearError()
    setLocalError(null)
    setInfoMessage(null)
    setSignupStep('account')
    resetTurnstile()
  }

  const trimmedEmail = email.trim().toLowerCase()
  const isEmailValid = trimmedEmail.length > 0 && trimmedEmail.length <= 255 && EMAIL_PATTERN.test(trimmedEmail)
  const isUsernameValid = USERNAME_PATTERN.test(username)
  const passwordReq = evaluatePasswordRequirements(password)
  const passwordsMatch = password.length > 0 && password === confirmPassword
  const showConfirmMismatch = confirmPassword.length > 0 && !passwordsMatch
  const isVerifiedForCurrentEmail = verificationToken.length > 0 && verifiedEmail === trimmedEmail
  const canProceedAccountStep =
    isUsernameValid && isEmailValid && passwordReq.valid && passwordsMatch && agreeToTerms

  async function handleAccountStepSubmit(e: FormEvent) {
    e.preventDefault()
    clearError()
    setLocalError(null)
    setInfoMessage(null)

    if (!isUsernameValid) {
      setLocalError(t('auth.usernameHint'))
      return
    }
    if (!isEmailValid) {
      setLocalError(t('auth.emailRequired'))
      return
    }
    if (!passwordReq.valid) {
      setLocalError(t('resetPassword.policyError'))
      return
    }
    if (!passwordsMatch) {
      setLocalError(t('auth.passwordsMismatch'))
      return
    }
    if (!agreeToTerms) {
      setLocalError(t('auth.termsRequired'))
      return
    }
    if (turnstileRequired && !turnstileToken) {
      setLocalError(t('auth.turnstileRequired'))
      return
    }

    const acceptedPolicies = {
      termsVersion: CURRENT_POLICY_VERSIONS.TERMS,
      privacyVersion: CURRENT_POLICY_VERSIONS.PRIVACY,
    }
    const activeTurnstileToken = turnstileToken ?? undefined

    setSubmitting(true)
    try {
      if (isVerifiedForCurrentEmail) {
        try {
          await signUp(
            username,
            password,
            verifiedEmail,
            acceptedPolicies,
            verificationToken,
            referralCode.trim() ? { code: referralCode.trim(), source: referralCodeSource } : undefined,
            activeTurnstileToken,
          )
          onClose()
        } catch (err) {
          if (err instanceof ApiError && err.status === 400 && /verif/i.test(err.message)) {
            setVerificationToken('')
          }
        }
        return
      }

      const res = await sendRegistrationCode(trimmedEmail, {
        username,
        password,
        acceptedPolicies,
        turnstileToken: activeTurnstileToken,
      })
      setVerifiedEmail(res.email)
      setEmail(res.email)
      setResendCooldown(res.resendCooldownSeconds)
      setDevCode(res.devCode ?? null)
      setOtpCode('')
      setVerificationToken('')
      setSignupStep('verify')
    } catch (err) {
      if (
        err instanceof ApiError &&
        err.status === 429 &&
        typeof err.data?.retryAfterSeconds === 'number'
      ) {
        setResendCooldown(err.data.retryAfterSeconds)
        if (verifiedEmail === trimmedEmail) {
          clearError()
          setLocalError(null)
          setInfoMessage(t('auth.codeStillActive', { email: verifiedEmail }))
          setSignupStep('verify')
        }
      }
    } finally {
      setSubmitting(false)
      resetTurnstile()
    }
  }

  async function handleResendCode() {
    if (resendCooldown > 0 || resending || !verifiedEmail) return
    clearError()
    setLocalError(null)
    setInfoMessage(null)
    if (turnstileRequired && !turnstileToken) {
      setLocalError(t('auth.turnstileRequired'))
      return
    }
    const activeTurnstileToken = turnstileToken ?? undefined
    setResending(true)
    try {
      const res = await sendRegistrationCode(verifiedEmail, {
        turnstileToken: activeTurnstileToken,
      })
      setResendCooldown(res.resendCooldownSeconds)
      setDevCode(res.devCode ?? null)
      setVerificationToken('')
      setOtpCode('')
      setInfoMessage(t('auth.resendSuccess'))
    } catch (err) {
      if (err instanceof ApiError && typeof err.data?.retryAfterSeconds === 'number') {
        setResendCooldown(err.data.retryAfterSeconds)
      }
    } finally {
      setResending(false)
      resetTurnstile()
    }
  }

  async function handleVerifyAndSignup(e: FormEvent) {
    e.preventDefault()
    clearError()
    setLocalError(null)
    setInfoMessage(null)

    const cleanedCode = otpCode.replace(/\D/g, '')
    if (!isVerifiedForCurrentEmail && cleanedCode.length !== 6) {
      setLocalError(t('auth.codeInvalid'))
      return
    }
    if (turnstileRequired && !turnstileToken) {
      setLocalError(t('auth.turnstileRequired'))
      return
    }
    const activeTurnstileToken = turnstileToken ?? undefined

    setSubmitting(true)
    try {
      let activeToken = verificationToken
      let activeEmail = verifiedEmail

      if (!isVerifiedForCurrentEmail) {
        const res = await verifyRegistrationCode(verifiedEmail, cleanedCode)
        activeToken = res.verificationToken
        activeEmail = res.email
        setVerificationToken(res.verificationToken)
        setVerifiedEmail(res.email)
      }

      try {
        await signUp(
          username,
          password,
          activeEmail,
          {
            termsVersion: CURRENT_POLICY_VERSIONS.TERMS,
            privacyVersion: CURRENT_POLICY_VERSIONS.PRIVACY,
          },
          activeToken,
          referralCode.trim() ? { code: referralCode.trim(), source: referralCodeSource } : undefined,
          activeTurnstileToken,
        )
        onClose()
      } catch (signupErr) {
        if (
          signupErr instanceof ApiError &&
          signupErr.status === 400 &&
          /verif/i.test(signupErr.message)
        ) {
          setVerificationToken('')
        }
      }
    } catch {
      // error is surfaced via useAuth().error
    } finally {
      setSubmitting(false)
      resetTurnstile()
    }
  }

  async function handleLoginSubmit(e: FormEvent) {
    e.preventDefault()
    clearError()
    setLocalError(null)
    setInfoMessage(null)
    setSubmitting(true)
    try {
      await logIn(username, password)
      onClose()
    } catch {
      // error is surfaced via useAuth().error
    } finally {
      setSubmitting(false)
    }
  }

  async function handleForgotSubmit(e: FormEvent) {
    e.preventDefault()
    clearError()
    setLocalError(null)
    setInfoMessage(null)
    if (!recoveryIdentifier.trim()) return
    setSubmitting(true)
    try {
      const msg = await forgotPassword(recoveryIdentifier.trim())
      setInfoMessage(msg || 'Password reset link sent if an account exists.')
    } catch {
      // error is surfaced via useAuth().error
    } finally {
      setSubmitting(false)
    }
  }

  const displayedError = localError || error

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={mode === 'signup' ? t('auth.signupTitle') : t('auth.loginTitle')}
      className="ac-modal-backdrop ac-modal-backdrop--high"
      onClick={onClose}
    >
      <div className="ac-panel ac-modal-panel" style={{ maxWidth: 420 }} onClick={(e) => e.stopPropagation()}>
        {mode === 'forgot-password' ? (
          <div>
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 'var(--space-2)' }}>
              <h2 style={{ margin: 0 }}>Reset Password</h2>
              <button
                type="button"
                onClick={onClose}
                aria-label={t('common.close', { defaultValue: 'Close' })}
                className="ac-btn ac-btn--ghost"
                style={{ padding: 0, minWidth: 44, minHeight: 44, flexShrink: 0 }}
              >
                <CloseIcon size={16} />
              </button>
            </div>
            <p className="ac-text-muted" style={{ fontSize: 'var(--font-size-sm)', margin: '0 0 var(--space-4)' }}>
              Enter your email or username and we will send you a link to reset your password.
            </p>

            <form onSubmit={handleForgotSubmit} style={{ display: 'flex', flexDirection: 'column', gap: 'var(--space-4)' }}>
              <label style={{ display: 'flex', flexDirection: 'column', gap: 'var(--space-2)' }}>
                <span className="ac-text-muted" style={{ fontSize: 'var(--font-size-sm)' }}>
                  Email or Username
                </span>
                <input
                  type="text"
                  value={recoveryIdentifier}
                  onChange={(e) => setRecoveryIdentifier(e.target.value)}
                  required
                  autoFocus
                  className="ac-input"
                />
              </label>

              {infoMessage && (
                <p className="ac-field-success" role="status" style={{ fontSize: 'var(--font-size-sm)' }}>
                  {infoMessage}
                </p>
              )}

              {displayedError && (
                <p className="ac-field-error" role="alert" style={{ fontSize: 'var(--font-size-sm)' }}>
                  {displayedError}
                </p>
              )}

              <button
                type="submit"
                className="ac-btn ac-btn--primary"
                disabled={submitting || !recoveryIdentifier.trim()}
                style={{ padding: 'var(--space-3)' }}
              >
                {submitting ? t('common.pleaseWait') : 'Send Reset Link'}
              </button>
            </form>

            <button
              type="button"
              onClick={() => switchMode('login')}
              className="ac-link--secondary"
              style={{ background: 'none', border: 'none', cursor: 'pointer', marginTop: 'var(--space-4)', padding: 0 }}
            >
              ← Back to Log In
            </button>
          </div>
        ) : (
          <div>
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: mode === 'signup' ? 'var(--space-3)' : 'var(--space-5)' }}>
              <h2 style={{ margin: 0 }}>
                {mode === 'signup' ? t('auth.signupTitle') : t('auth.loginTitle')}
              </h2>
              <button
                type="button"
                onClick={onClose}
                aria-label={t('common.close', { defaultValue: 'Close' })}
                className="ac-btn ac-btn--ghost"
                style={{ padding: 0, minWidth: 44, minHeight: 44, flexShrink: 0 }}
              >
                <CloseIcon size={16} />
              </button>
            </div>

            {mode === 'signup' && (
              <>
                <div className="ac-guest-coins-callout" style={{ marginBottom: 'var(--space-4)' }} role="note">
                  <div className="ac-guest-coins-callout__text">
                    <CoinIcon size={15} />
                    <span>{t('onboarding.guestCoinsCallout', { defaultValue: 'Sign up free — start with 1,000 COINS' })}</span>
                  </div>
                </div>

                <ol className="ac-auth-steps" aria-label="Registration steps">
                  <li
                    className={`ac-auth-step ${
                      signupStep === 'account' ? 'ac-auth-step--active' : 'ac-auth-step--done'
                    }`}
                  >
                    <span className="ac-auth-step__num">{signupStep === 'account' ? '1' : '✓'}</span>
                    <span>{t('auth.stepAccount')}</span>
                  </li>
                  <li className={`ac-auth-step ${signupStep === 'verify' ? 'ac-auth-step--active' : ''}`}>
                    <span className="ac-auth-step__num">2</span>
                    <span>{t('auth.stepVerify')}</span>
                  </li>
                </ol>
              </>
            )}

            {mode === 'login' ? (
              <form onSubmit={handleLoginSubmit} style={{ display: 'flex', flexDirection: 'column', gap: 'var(--space-4)' }}>
                <label style={{ display: 'flex', flexDirection: 'column', gap: 'var(--space-2)' }}>
                  <span className="ac-text-muted" style={{ fontSize: 'var(--font-size-sm)' }}>
                    {t('auth.username')}
                  </span>
                  <input
                    name="username"
                    autoComplete="username"
                    value={username}
                    onChange={(e) => setUsername(e.target.value)}
                    required
                    minLength={3}
                    maxLength={20}
                    autoFocus
                    className="ac-input"
                  />
                </label>

                <div style={{ display: 'flex', flexDirection: 'column', gap: 'var(--space-2)' }}>
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                    <label htmlFor={loginPasswordId} className="ac-text-muted" style={{ fontSize: 'var(--font-size-sm)' }}>
                      {t('auth.password')}
                    </label>
                    <button
                      type="button"
                      onClick={() => switchMode('forgot-password')}
                      className="ac-link--secondary"
                      style={{
                        background: 'none',
                        border: 'none',
                        cursor: 'pointer',
                        fontSize: 'var(--font-size-xs)',
                        padding: 0,
                        color: 'var(--color-secondary)',
                      }}
                    >
                      Forgot password?
                    </button>
                  </div>
                  <div className="ac-password-wrap">
                    <input
                      id={loginPasswordId}
                      name="password"
                      autoComplete="current-password"
                      type={showPassword ? 'text' : 'password'}
                      value={password}
                      onChange={(e) => setPassword(e.target.value)}
                      required
                      minLength={PASSWORD_MIN_LENGTH}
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

                {displayedError && (
                  <p className="ac-field-error" role="alert" style={{ fontSize: 'var(--font-size-sm)' }}>
                    {displayedError}
                  </p>
                )}

                <button type="submit" className="ac-btn ac-btn--primary" disabled={submitting}>
                  {submitting ? t('common.pleaseWait') : t('auth.submitLogin')}
                </button>
              </form>
            ) : signupStep === 'account' ? (
              <form onSubmit={handleAccountStepSubmit} style={{ display: 'flex', flexDirection: 'column', gap: 'var(--space-4)' }}>
                <label style={{ display: 'flex', flexDirection: 'column', gap: 'var(--space-2)' }}>
                  <span className="ac-text-muted" style={{ fontSize: 'var(--font-size-sm)' }}>
                    {t('auth.username')}
                  </span>
                  <input
                    name="username"
                    autoComplete="username"
                    value={username}
                    onChange={(e) => {
                      setUsername(e.target.value)
                      if (localError) setLocalError(null)
                    }}
                    required
                    minLength={3}
                    maxLength={20}
                    autoFocus
                    className={`ac-input ${username.length > 0 && !isUsernameValid ? 'ac-input--error' : ''}`}
                  />
                  <span className={username.length > 0 && !isUsernameValid ? 'ac-field-error' : 'ac-field-hint'}>
                    {t('auth.usernameHint')}
                  </span>
                </label>

                <label style={{ display: 'flex', flexDirection: 'column', gap: 'var(--space-2)' }}>
                  <span className="ac-text-muted" style={{ fontSize: 'var(--font-size-sm)' }}>
                    {t('auth.email')}
                  </span>
                  <input
                    name="email"
                    autoComplete="email"
                    type="email"
                    value={email}
                    onChange={(e) => {
                      const nextValue = e.target.value
                      setEmail(nextValue)
                      if (localError) setLocalError(null)
                      const nextNormalized = nextValue.trim().toLowerCase()
                      if (nextNormalized !== verifiedEmail) {
                        setVerificationToken('')
                        setVerifiedEmail('')
                        setOtpCode('')
                        setDevCode(null)
                        setResendCooldown(0)
                      }
                    }}
                    placeholder="name@example.com"
                    required
                    maxLength={255}
                    className={`ac-input ${email.length > 0 && !isEmailValid ? 'ac-input--error' : ''}`}
                  />
                  {email.length > 0 && !isEmailValid && (
                    <span className="ac-field-error">{t('auth.emailRequired')}</span>
                  )}
                  {isVerifiedForCurrentEmail && (
                    <div className="ac-auth-verified-chip">
                      <span className="ac-auth-verified-chip__email" title={verifiedEmail}>
                        <CheckIcon size={14} />
                        <span>{verifiedEmail}</span>
                      </span>
                      <span style={{ color: 'var(--color-success)', fontWeight: 'var(--font-weight-semibold)', flexShrink: 0 }}>
                        {t('auth.emailVerified')}
                      </span>
                    </div>
                  )}
                </label>

                <div style={{ display: 'flex', flexDirection: 'column', gap: 'var(--space-2)' }}>
                  <label htmlFor={signupPasswordId} className="ac-text-muted" style={{ fontSize: 'var(--font-size-sm)' }}>
                    {t('auth.password')}
                  </label>
                  <div className="ac-password-wrap">
                    <input
                      id={signupPasswordId}
                      name="password"
                      autoComplete="new-password"
                      type={showPassword ? 'text' : 'password'}
                      value={password}
                      onChange={(e) => {
                        setPassword(e.target.value)
                        if (localError) setLocalError(null)
                      }}
                      required
                      minLength={PASSWORD_MIN_LENGTH}
                      maxLength={PASSWORD_MAX_LENGTH}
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
                  <label htmlFor={signupConfirmId} className="ac-text-muted" style={{ fontSize: 'var(--font-size-sm)' }}>
                    {t('auth.confirmPassword')}
                  </label>
                  <div className="ac-password-wrap">
                    <input
                      id={signupConfirmId}
                      name="confirmPassword"
                      autoComplete="new-password"
                      type={showConfirmPassword ? 'text' : 'password'}
                      value={confirmPassword}
                      onChange={(e) => {
                        setConfirmPassword(e.target.value)
                        if (localError) setLocalError(null)
                      }}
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
                    <span className="ac-field-error">{t('auth.passwordsMismatch')}</span>
                  )}
                  {confirmPassword.length > 0 && passwordsMatch && (
                    <span className="ac-field-success">{t('auth.passwordsMatch')}</span>
                  )}
                </div>

                <div className="ac-auth-checklist" aria-label="Password requirements">
                  <div className={`ac-auth-checklist__item ${passwordReq.minLength && passwordReq.maxLength ? 'ac-auth-checklist__item--met' : ''}`}>
                    <span>{passwordReq.minLength && passwordReq.maxLength ? '✓' : '○'}</span>
                    <span>{t('auth.ruleLength')}</span>
                  </div>
                  <div className={`ac-auth-checklist__item ${passwordReq.notCommon ? 'ac-auth-checklist__item--met' : ''}`}>
                    <span>{passwordReq.notCommon ? '✓' : '○'}</span>
                    <span>{t('auth.ruleNotCommon')}</span>
                  </div>
                  <div className={`ac-auth-checklist__item ${passwordReq.notSimplePattern ? 'ac-auth-checklist__item--met' : ''}`}>
                    <span>{passwordReq.notSimplePattern ? '✓' : '○'}</span>
                    <span>{t('auth.ruleNotSimple')}</span>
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
                    <span>{t('auth.ruleMatch')}</span>
                  </div>
                </div>

                <label style={{ display: 'flex', flexDirection: 'column', gap: 'var(--space-2)' }}>
                  <span className="ac-text-muted" style={{ fontSize: 'var(--font-size-sm)' }}>
                    {t('auth.referralCodeLabel')}
                  </span>
                  <input
                    name="referralCode"
                    type="text"
                    value={referralCode}
                    onChange={(e) => {
                      setReferralCode(e.target.value)
                      setReferralCodeSource('manual')
                      if (localError) setLocalError(null)
                    }}
                    placeholder={t('auth.referralCodePlaceholder')}
                    maxLength={32}
                    className="ac-input"
                    style={{ fontFamily: 'var(--font-mono)' }}
                  />
                  <span className="ac-field-hint">{t('auth.referralCodeHint')}</span>
                </label>

                <label style={{ display: 'flex', alignItems: 'flex-start', gap: 'var(--space-2)', cursor: 'pointer' }}>
                  <input
                    type="checkbox"
                    checked={agreeToTerms}
                    onChange={(e) => setAgreeToTerms(e.target.checked)}
                    required
                    style={{ marginTop: 3, accentColor: 'var(--color-primary)', cursor: 'pointer' }}
                  />
                  <span style={{ fontSize: 'var(--font-size-xs)', color: 'var(--color-text-muted)', lineHeight: 1.4 }}>
                    I agree to the{' '}
                    <a
                      href="/terms"
                      target="_blank"
                      rel="noopener noreferrer"
                      style={{ color: 'var(--color-primary-hover)', textDecoration: 'underline' }}
                      onClick={(e) => e.stopPropagation()}
                    >
                      Terms of Service
                    </a>{' '}
                    and acknowledge the{' '}
                    <a
                      href="/privacy"
                      target="_blank"
                      rel="noopener noreferrer"
                      style={{ color: 'var(--color-primary-hover)', textDecoration: 'underline' }}
                      onClick={(e) => e.stopPropagation()}
                    >
                      Privacy Policy
                    </a>.
                  </span>
                </label>

                <TurnstileWidget
                  key="signup-account"
                  action="register"
                  onTokenChange={setTurnstileToken}
                  resetSignal={turnstileResetSignal}
                />

                {displayedError && (
                  <p className="ac-field-error" role="alert" style={{ fontSize: 'var(--font-size-sm)' }}>
                    {displayedError}
                  </p>
                )}

                <button
                  type="submit"
                  className="ac-btn ac-btn--primary"
                  disabled={submitting || !canProceedAccountStep || (turnstileRequired && !turnstileToken)}
                >
                  {submitting
                    ? isVerifiedForCurrentEmail
                      ? t('common.pleaseWait')
                      : t('auth.sendingCode')
                    : isVerifiedForCurrentEmail
                      ? t('auth.submitSignup')
                      : t('auth.continueSignup')}
                </button>
              </form>
            ) : (
              <form onSubmit={handleVerifyAndSignup} style={{ display: 'flex', flexDirection: 'column', gap: 'var(--space-4)' }}>
                {isVerifiedForCurrentEmail ? (
                  <div className="ac-auth-verified-chip">
                    <span className="ac-auth-verified-chip__email" title={verifiedEmail}>
                      <CheckIcon size={14} />
                      <span>{verifiedEmail}</span>
                    </span>
                    <span style={{ color: 'var(--color-success)', fontWeight: 'var(--font-weight-semibold)', flexShrink: 0 }}>
                      {t('auth.emailVerified')}
                    </span>
                  </div>
                ) : (
                  <p className="ac-text-muted" style={{ fontSize: 'var(--font-size-sm)', margin: 0 }}>
                    {t('auth.codePrompt', { email: verifiedEmail })}
                  </p>
                )}

                {devCode && !isVerifiedForCurrentEmail && (
                  <div className="ac-auth-dev-hint" role="note">
                    <span>
                      {t('auth.devCodeLabel')}{' '}
                      <span className="ac-auth-dev-hint__code">{devCode}</span>
                    </span>
                    <button
                      type="button"
                      className="ac-btn ac-btn--ghost ac-btn--sm"
                      onClick={() => setOtpCode(devCode)}
                    >
                      Fill
                    </button>
                  </div>
                )}

                {!isVerifiedForCurrentEmail && (
                  <label htmlFor={otpInputId} style={{ display: 'flex', flexDirection: 'column', gap: 'var(--space-2)' }}>
                    <span className="ac-text-muted" style={{ fontSize: 'var(--font-size-sm)' }}>
                      {t('auth.codeLabel')}
                    </span>
                    <input
                      id={otpInputId}
                      name="otp"
                      type="text"
                      inputMode="numeric"
                      autoComplete="one-time-code"
                      pattern="[0-9]{6}"
                      maxLength={6}
                      placeholder="000000"
                      value={otpCode}
                      onChange={(e) => {
                        setOtpCode(e.target.value.replace(/\D/g, '').slice(0, 6))
                        if (localError) setLocalError(null)
                      }}
                      required
                      autoFocus
                      className="ac-input ac-otp-input"
                    />
                  </label>
                )}

                <TurnstileWidget
                  key="signup-verify"
                  action="register"
                  onTokenChange={setTurnstileToken}
                  resetSignal={turnstileResetSignal}
                />

                {infoMessage && (
                  <p className="ac-field-success" role="status" style={{ fontSize: 'var(--font-size-sm)' }}>
                    {infoMessage}
                  </p>
                )}

                {displayedError && (
                  <p className="ac-field-error" role="alert" style={{ fontSize: 'var(--font-size-sm)' }}>
                    {displayedError}
                  </p>
                )}

                <button
                  type="submit"
                  className="ac-btn ac-btn--primary"
                  disabled={
                    submitting ||
                    (!isVerifiedForCurrentEmail && otpCode.length !== 6) ||
                    (turnstileRequired && !turnstileToken)
                  }
                >
                  {submitting ? t('common.pleaseWait') : t('auth.verifyAndCreateAccount')}
                </button>

                <div className="ac-auth-resend-row">
                  <button
                    type="button"
                    onClick={goBackToAccountStep}
                    className="ac-link--secondary"
                    style={{ background: 'none', border: 'none', cursor: 'pointer', padding: 0, fontSize: 'var(--font-size-xs)' }}
                  >
                    {t('auth.editDetails')}
                  </button>

                  <button
                    type="button"
                    onClick={() => void handleResendCode()}
                    disabled={resendCooldown > 0 || resending || (turnstileRequired && !turnstileToken)}
                    className="ac-btn ac-btn--ghost ac-btn--sm"
                  >
                    {resending ? (
                      t('auth.sendingCode')
                    ) : resendCooldown > 0 ? (
                      <span className="ac-auth-timer">
                        {t('auth.resendCountdown', { seconds: resendCooldown })}
                      </span>
                    ) : (
                      t('auth.resendCode')
                    )}
                  </button>
                </div>
              </form>
            )}

            <button
              type="button"
              onClick={() => switchMode(mode === 'signup' ? 'login' : 'signup')}
              className="ac-link--secondary"
              style={{ background: 'none', border: 'none', cursor: 'pointer', marginTop: 'var(--space-4)', padding: 0 }}
            >
              {mode === 'signup' ? t('auth.alreadyHaveAccount') : t('auth.dontHaveAccount')}
            </button>
          </div>
        )}
      </div>
    </div>
  )
}
