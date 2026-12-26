import { useEffect, useRef, useState, type FormEvent } from 'react'
import BrandLockup from '../components/BrandLockup'
import { apiFetch, registerAdminReauth } from '../lib/api'
import './access.css'

type LoginPhase = 'password' | 'factor' | 'enrollment' | 'confirmation' | 'recovery'
type LoginResponse = { success: true; recoveryCodes?: string[] } | { stage: 'factor' | 'enrollment' }
type EnrollmentSetup = { secret: string; qrDataUrl: string; expiresIn: number }

function post<T>(path: string, body: object): Promise<T> {
  return apiFetch<T>('/api/admin' + path, { method: 'POST', body: JSON.stringify(body) })
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : 'The request could not be completed.'
}

export default function AdminAccess({ onSuccess }: { onSuccess: () => void }) {
  const [phase, setPhase] = useState<LoginPhase>('password')
  const [username, setUsername] = useState('')
  const [password, setPassword] = useState('')
  const [otp, setOtp] = useState('')
  const [setupKey, setSetupKey] = useState('')
  const [setup, setSetup] = useState<EnrollmentSetup>()
  const [recoveryCodes, setRecoveryCodes] = useState<string[]>([])
  const [savedCodes, setSavedCodes] = useState(false)
  const [error, setError] = useState('')
  const [pending, setPending] = useState(false)
  const managedField = useRef<HTMLInputElement>(null)

  useEffect(() => {
    managedField.current?.focus()
  }, [phase])

  function restart() {
    setSetup(undefined)
    setPassword('')
    setOtp('')
    setSetupKey('')
    setError('')
    setPhase('password')
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    setPending(true)
    setError('')
    try {
      if (phase === 'recovery') {
        setRecoveryCodes([])
        onSuccess()
      } else if (phase === 'enrollment') {
        setSetup(await post<EnrollmentSetup>('/access/enrollment', { username, password, setupKey: setupKey.trim() }))
        setSetupKey('')
        setPassword('')
        setPhase('confirmation')
      } else if (phase === 'confirmation') {
        const result = await post<{ recoveryCodes: string[] }>('/access/enrollment/confirm', { otp: otp.trim() })
        setRecoveryCodes(result.recoveryCodes)
        setSetup(undefined)
        setOtp('')
        setPhase('recovery')
      } else {
        const result = await post<LoginResponse>('/login', {
          username, password, ...(phase === 'factor' ? { otp: otp.trim() } : {}),
        })
        if ('success' in result) {
          setPassword('')
          setOtp('')
          onSuccess()
        } else setPhase(result.stage)
      }
    } catch (failure) {
      setError(errorMessage(failure))
    } finally {
      setPending(false)
    }
  }

  const title = {
    password: 'Staff sign-in',
    factor: 'Verify your identity',
    enrollment: 'Set up your authenticator',
    confirmation: 'Connect your authenticator',
    recovery: 'Save your recovery codes',
  }[phase]
  const action = {
    password: 'Continue',
    factor: 'Sign in',
    enrollment: 'Start setup',
    confirmation: 'Confirm setup',
    recovery: 'Open Command Center',
  }[phase]

  return (
    <main className="command-access">
      <section className="command-access__panel" aria-labelledby="command-access-title">
        <BrandLockup size="lg" subtitle="Command Center" />
        <h1 id="command-access-title">{title}</h1>
        <form className="command-access__form" onSubmit={submit}>
          {phase === 'password' && <>
            <label>Username<input ref={managedField} name="username" autoComplete="username" value={username}
              onChange={event => setUsername(event.target.value)} required maxLength={32} /></label>
            <label>Password<input name="password" type="password" autoComplete="current-password" value={password}
              onChange={event => setPassword(event.target.value)} required maxLength={128} /></label>
          </>}
          {phase === 'factor' && <>
            <p>Enter a fresh code from your authenticator app or an unused recovery code.</p>
            <label>Security code<input ref={managedField} name="otp" autoComplete="one-time-code" value={otp}
              onChange={event => setOtp(event.target.value)} required maxLength={32} /></label>
          </>}
          {phase === 'enrollment' && <>
            <p>Enter the single-use setup key provided by your platform operator.</p>
            <label>Setup key<input ref={managedField} name="setupKey" type="password" autoComplete="off"
              spellCheck={false} value={setupKey} onChange={event => setSetupKey(event.target.value)} required maxLength={64} /></label>
          </>}
          {phase === 'confirmation' && setup && <>
            <p>Scan this QR code in your authenticator app. Enter the six-digit code it generates within {Math.floor(setup.expiresIn / 60)} minutes.</p>
            <img className="command-access__qr" src={setup.qrDataUrl} alt="Scan with your authenticator app" width={184} height={184} />
            <details className="command-access__manual">
              <summary>Use a manual setup key</summary>
              <code>{setup.secret}</code>
            </details>
            <label>Authenticator code<input ref={managedField} name="otp" inputMode="numeric" pattern="[0-9]{6}"
              autoComplete="one-time-code" value={otp} onChange={event => setOtp(event.target.value)} required maxLength={6} /></label>
          </>}
          {phase === 'recovery' && <>
            <p>Store these codes somewhere safe. Each code works once and this list is shown only during setup.</p>
            <ul className="command-access__codes" aria-label="Recovery codes">
              {recoveryCodes.map(code => <li key={code}><code>{code}</code></li>)}
            </ul>
            <label className="command-access__check"><input ref={managedField} type="checkbox" checked={savedCodes}
              onChange={event => setSavedCodes(event.target.checked)} required />I saved my recovery codes.</label>
          </>}
          {error && <p className="command-access__error" role="alert">{error}</p>}
          <button className="command-access__primary" type="submit" disabled={pending || (phase === 'recovery' && !savedCodes)}>
            {pending ? 'Working…' : action}
          </button>
          {phase === 'factor' && <button type="button" className="command-access__quiet" disabled={pending} onClick={() => {
            setOtp('')
            setError('')
            setPhase('enrollment')
          }}>Set up a replacement authenticator</button>}
          {phase !== 'password' && phase !== 'recovery' &&
            <button type="button" className="command-access__quiet" disabled={pending} onClick={restart}>Back to sign-in</button>}
        </form>
      </section>
    </main>
  )
}

export function AdminReauthPrompt() {
  const dialog = useRef<HTMLDialogElement>(null)
  const resolver = useRef<((success: boolean) => void) | undefined>(undefined)
  const [password, setPassword] = useState('')
  const [otp, setOtp] = useState('')
  const [error, setError] = useState('')
  const [pending, setPending] = useState(false)

  function finish(success: boolean) {
    resolver.current?.(success)
    resolver.current = undefined
    dialog.current?.close()
    setPassword('')
    setOtp('')
    setError('')
  }

  useEffect(() => {
    const unregister = registerAdminReauth(() => new Promise<boolean>((resolve) => {
      if (!dialog.current) { resolve(false); return }
      resolver.current = resolve
      dialog.current.showModal()
    }))
    return () => {
      unregister()
      resolver.current?.(false)
      resolver.current = undefined
    }
  }, [])

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    setError('')
    setPending(true)
    try {
      await post('/access/reauth', { password, otp: otp.trim() })
      finish(true)
    } catch (failure) {
      setError(errorMessage(failure))
      setOtp('')
    } finally {
      setPending(false)
    }
  }

  return (
    <dialog ref={dialog} className="command-access__dialog" aria-labelledby="command-reauth-title" onCancel={event => {
      event.preventDefault()
      if (!pending) finish(false)
    }}>
      <h2 id="command-reauth-title">Confirm your identity</h2>
      <p>Enter your password and a fresh authenticator or recovery code to continue.</p>
      <form className="command-access__form" onSubmit={submit}>
        <label>Password<input type="password" name="password" autoComplete="current-password" value={password}
          onChange={event => setPassword(event.target.value)} required maxLength={128} /></label>
        <label>Security code<input name="otp" autoComplete="one-time-code" value={otp}
          onChange={event => setOtp(event.target.value)} required maxLength={32} /></label>
        {error && <p className="command-access__error" role="alert">{error}</p>}
        <div className="command-access__actions">
          <button type="button" className="command-access__quiet" onClick={() => finish(false)} disabled={pending}>Cancel</button>
          <button type="submit" className="command-access__primary" disabled={pending}>{pending ? 'Verifying…' : 'Verify'}</button>
        </div>
      </form>
    </dialog>
  )
}

type AccessHistory = {
  sessions: Array<{ id: string; startedAt: string; expiresAt: string; current: boolean }>;
  history: Array<{ id: string; outcome: 'success' | 'failure'; kind: 'sign-in' | 'reauthentication'; method?: 'authenticator' | 'recovery'; createdAt: string }>;
}

const timestamp = new Intl.DateTimeFormat('en', { dateStyle: 'medium', timeStyle: 'short' })
const displayDate = (value: string) => timestamp.format(new Date(value))

export function AccessSettings({ userId }: { userId: string }) {
  const [data, setData] = useState<AccessHistory>()
  const [error, setError] = useState('')
  const [status, setStatus] = useState('')
  const [selected, setSelected] = useState<{ id: string; current: boolean }>()
  const [revision, setRevision] = useState(0)
  const [pending, setPending] = useState(false)
  const confirmation = useRef<HTMLDialogElement>(null)

  useEffect(() => {
    const aborter = new AbortController()
    apiFetch<AccessHistory>('/api/admin/access/history', { signal: aborter.signal }).then(result => {
      if (!aborter.signal.aborted) setData(result)
    }).catch(failure => {
      if (!aborter.signal.aborted) setError(errorMessage(failure))
    })
    return () => aborter.abort()
  }, [userId, revision])

  function select(id: string, current: boolean) {
    setSelected({ id, current })
    confirmation.current?.showModal()
  }

  async function revoke(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (!selected) return
    setError('')
    setPending(true)
    confirmation.current?.close()
    try {
      const path = selected.id === 'all' ? '/access/sessions/revoke-all' : '/access/sessions/' + encodeURIComponent(selected.id) + '/revoke'
      await post(path, { confirm: true })
      if (selected.current) window.location.reload()
      else {
        setStatus('Administrative session revoked.')
        setRevision(previous => previous + 1)
      }
    } catch (failure) {
      setError(errorMessage(failure))
    } finally {
      setPending(false)
    }
  }

  return (
    <div className="command-access__settings">
      <section aria-labelledby="command-sessions-title">
        <h2 id="command-sessions-title">Administrative sessions</h2>
        <p>Authenticator verification is required for staff access. Sensitive changes require a fresh confirmation.</p>
        {error && <p className="command-access__error" role="alert">{error}</p>}
        {status && <p role="status">{status}</p>}
        {!data && !error && <p role="status">Loading account activity…</p>}
        {data?.sessions.length === 0 && <p>No active sessions in recent history.</p>}
        {data && data.sessions.length > 0 && <>
          <ul className="command-access__history">
            {data.sessions.map(session => (
              <li key={session.id}>
                <div><strong>{session.current ? 'Current session' : 'Administrative session'}</strong>
                  <time dateTime={session.startedAt}>{displayDate(session.startedAt)}</time>
                  <span>Expires {displayDate(session.expiresAt)}</span></div>
                <button type="button" className="command-access__quiet" disabled={pending}
                  onClick={() => select(session.id, session.current)}>Revoke</button>
              </li>
            ))}
          </ul>
          <button type="button" className="command-access__quiet" disabled={pending} onClick={() => select('all', true)}>
            Revoke all administrative sessions
          </button>
        </>}
      </section>
      <section aria-labelledby="command-signin-history-title">
        <h2 id="command-signin-history-title">Login history</h2>
        {data?.history.length === 0 && <p>No recorded sign-in activity yet.</p>}
        {data && <ul className="command-access__history">
          {data.history.map(event => (
            <li key={event.id}>
              <div>
                <strong>{event.outcome === 'success' ? 'Signed in' : event.kind === 'sign-in' ? 'Sign-in rejected' : 'Identity confirmation rejected'}</strong>
                {event.method && <span>{event.method === 'recovery' ? 'Recovery code' : 'Authenticator'}</span>}
              </div>
              <time dateTime={event.createdAt}>{displayDate(event.createdAt)}</time>
            </li>
          ))}
        </ul>}
      </section>
      <dialog ref={confirmation} className="command-access__dialog" aria-labelledby="command-revoke-title">
        <h2 id="command-revoke-title">Revoke administrative {selected?.id === 'all' ? 'sessions' : 'session'}</h2>
        <p>{selected?.current ? 'This action signs you out of Command Center on this device.' : 'This action ends the selected administrative session.'}</p>
        <form className="command-access__actions" onSubmit={revoke}>
          <button type="button" className="command-access__quiet" onClick={() => confirmation.current?.close()}>Cancel</button>
          <button type="submit" className="command-access__primary" disabled={pending}>Revoke {selected?.id === 'all' ? 'all sessions' : 'session'}</button>
        </form>
      </dialog>
    </div>
  )
}
