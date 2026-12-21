import { useId, useState, type FormEvent } from 'react'
import { useTranslation } from 'react-i18next'
import { evaluatePasswordRequirements, PASSWORD_MAX_LENGTH, PASSWORD_MIN_LENGTH } from '@derasarium/shared'
import { useAuth } from '../auth/AuthContext'
import { CloseIcon, EyeIcon, EyeOffIcon } from './icons'

type ChangePasswordModalProps = {
  isOpen: boolean
  onClose: () => void
}

export default function ChangePasswordModal({ isOpen, onClose }: ChangePasswordModalProps) {
  const { t } = useTranslation()
  const currentId = useId()
  const nextId = useId()
  const confirmId = useId()

  const { changePassword } = useAuth()
  const [currentPassword, setCurrentPassword] = useState('')
  const [newPassword, setNewPassword] = useState('')
  const [confirmPassword, setConfirmPassword] = useState('')
  const [showCurrent, setShowCurrent] = useState(false)
  const [showNew, setShowNew] = useState(false)
  const [showConfirm, setShowConfirm] = useState(false)
  const [submitting, setSubmitting] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [successMessage, setSuccessMessage] = useState<string | null>(null)

  if (!isOpen) return null

  const passwordReq = evaluatePasswordRequirements(newPassword)
  const passwordsMatch = newPassword.length > 0 && newPassword === confirmPassword
  const showConfirmMismatch = confirmPassword.length > 0 && !passwordsMatch
  const isDifferentFromCurrent = currentPassword.length > 0 && newPassword.length > 0 && currentPassword !== newPassword
  const isPolicyValid = passwordReq.valid && passwordsMatch && currentPassword.length > 0

  function handleClose() {
    setCurrentPassword('')
    setNewPassword('')
    setConfirmPassword('')
    setShowCurrent(false)
    setShowNew(false)
    setShowConfirm(false)
    setError(null)
    setSuccessMessage(null)
    onClose()
  }

  async function handleSubmit(e: FormEvent) {
    e.preventDefault()
    if (!currentPassword) {
      setError('Please enter your current password.')
      return
    }
    if (!passwordsMatch) {
      setError('New passwords do not match.')
      return
    }
    if (currentPassword === newPassword) {
      setError('New password must be different from your current password.')
      return
    }
    if (!passwordReq.valid) {
      setError(t('resetPassword.policyError'))
      return
    }

    setSubmitting(true)
    setError(null)
    setSuccessMessage(null)

    try {
      const msg = await changePassword(currentPassword, newPassword)
      setSuccessMessage(msg || 'Password updated successfully.')
      setCurrentPassword('')
      setNewPassword('')
      setConfirmPassword('')
    } catch (err: unknown) {
      setError(
        err instanceof Error
          ? err.message
          : 'Failed to update password. Please check your current password and try again.',
      )
    } finally {
      setSubmitting(false)
    }
  }

  return (
    <div className="ac-modal-backdrop ac-modal-backdrop--high" onClick={handleClose}>
      <div
        className="ac-panel ac-modal-panel"
        style={{
          maxWidth: 420,
          boxShadow: 'var(--shadow-elevate)',
        }}
        onClick={(e) => e.stopPropagation()}
      >
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 'var(--space-2)', marginBottom: 'var(--space-4)' }}>
          <h2 style={{ margin: 0, fontSize: 'var(--font-size-xl)', minWidth: 0 }}>Change Password</h2>
          <button
            type="button"
            onClick={handleClose}
            aria-label="Close"
            className="ac-btn ac-btn--ghost"
            style={{
              minWidth: 44,
              minHeight: 44,
              padding: 0,
              flexShrink: 0,
            }}
          >
            <CloseIcon size={16} />
          </button>
        </div>

        {successMessage ? (
          <div style={{ textAlign: 'center', padding: 'var(--space-2) 0' }}>
            <p style={{ color: 'var(--color-success)', margin: '0 0 var(--space-3)', fontWeight: 'var(--font-weight-bold)' }}>
              {successMessage}
            </p>
            <p className="ac-text-muted" style={{ fontSize: 'var(--font-size-sm)', margin: '0 0 var(--space-5)' }}>
              Your account password has been updated. Your current session remains active.
            </p>
            <button
              type="button"
              onClick={handleClose}
              className="ac-btn ac-btn--primary"
              style={{ width: '100%', padding: 'var(--space-3)' }}
            >
              Done
            </button>
          </div>
        ) : (
          <form onSubmit={handleSubmit} style={{ display: 'flex', flexDirection: 'column', gap: 'var(--space-4)' }}>
            <div style={{ display: 'flex', flexDirection: 'column', gap: 'var(--space-2)' }}>
              <label htmlFor={currentId} className="ac-text-muted" style={{ fontSize: 'var(--font-size-sm)' }}>
                Current Password
              </label>
              <div className="ac-password-wrap">
                <input
                  id={currentId}
                  type={showCurrent ? 'text' : 'password'}
                  value={currentPassword}
                  onChange={(e) => setCurrentPassword(e.target.value)}
                  required
                  autoFocus
                  className="ac-input"
                  autoComplete="current-password"
                />
                <button
                  type="button"
                  className="ac-password-toggle"
                  onClick={() => setShowCurrent((prev) => !prev)}
                  aria-label={showCurrent ? t('auth.hidePassword') : t('auth.showPassword')}
                  aria-pressed={showCurrent}
                >
                  {showCurrent ? <EyeOffIcon size={16} /> : <EyeIcon size={16} />}
                </button>
              </div>
            </div>

            <div style={{ display: 'flex', flexDirection: 'column', gap: 'var(--space-2)' }}>
              <label htmlFor={nextId} className="ac-text-muted" style={{ fontSize: 'var(--font-size-sm)' }}>
                New Password
              </label>
              <div className="ac-password-wrap">
                <input
                  id={nextId}
                  type={showNew ? 'text' : 'password'}
                  value={newPassword}
                  onChange={(e) => setNewPassword(e.target.value)}
                  required
                  minLength={PASSWORD_MIN_LENGTH}
                  maxLength={PASSWORD_MAX_LENGTH}
                  className="ac-input"
                  autoComplete="new-password"
                />
                <button
                  type="button"
                  className="ac-password-toggle"
                  onClick={() => setShowNew((prev) => !prev)}
                  aria-label={showNew ? t('auth.hidePassword') : t('auth.showPassword')}
                  aria-pressed={showNew}
                >
                  {showNew ? <EyeOffIcon size={16} /> : <EyeIcon size={16} />}
                </button>
              </div>
            </div>

            <div style={{ display: 'flex', flexDirection: 'column', gap: 'var(--space-2)' }}>
              <label htmlFor={confirmId} className="ac-text-muted" style={{ fontSize: 'var(--font-size-sm)' }}>
                Confirm New Password
              </label>
              <div className="ac-password-wrap">
                <input
                  id={confirmId}
                  type={showConfirm ? 'text' : 'password'}
                  value={confirmPassword}
                  onChange={(e) => setConfirmPassword(e.target.value)}
                  required
                  className={`ac-input ${showConfirmMismatch ? 'ac-input--error' : ''}`}
                  autoComplete="new-password"
                />
                <button
                  type="button"
                  className="ac-password-toggle"
                  onClick={() => setShowConfirm((prev) => !prev)}
                  aria-label={showConfirm ? t('auth.hidePassword') : t('auth.showPassword')}
                  aria-pressed={showConfirm}
                >
                  {showConfirm ? <EyeOffIcon size={16} /> : <EyeIcon size={16} />}
                </button>
              </div>
              {showConfirmMismatch && (
                <span className="ac-field-error">{t('auth.passwordsMismatch')}</span>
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
              {newPassword.length > 0 && currentPassword.length > 0 && (
                <div
                  className={`ac-auth-checklist__item ${
                    isDifferentFromCurrent ? 'ac-auth-checklist__item--met' : 'ac-auth-checklist__item--error'
                  }`}
                >
                  <span>{isDifferentFromCurrent ? '✓' : '○'}</span>
                  <span>Different from current password</span>
                </div>
              )}
            </div>

            {error && (
              <p className="ac-field-error" role="alert" style={{ fontSize: 'var(--font-size-sm)' }}>
                {error}
              </p>
            )}

            <div className="ac-modal-footer" style={{ marginTop: 'var(--space-2)' }}>
              <button
                type="button"
                onClick={handleClose}
                className="ac-btn ac-btn--ghost"
                style={{ flex: 1 }}
                disabled={submitting}
              >
                Cancel
              </button>
              <button
                type="submit"
                className="ac-btn ac-btn--primary"
                style={{ flex: 1 }}
                disabled={submitting || !isPolicyValid || !isDifferentFromCurrent}
              >
                {submitting ? 'Updating…' : 'Update Password'}
              </button>
            </div>
          </form>
        )}
      </div>
    </div>
  )
}
