import { lazy, Suspense, useCallback, useEffect, useRef, useState } from 'react'
import { hasPermission, type AdminPermission } from '@derasarium/shared'
import { apiFetch, ApiError } from '../lib/api'
import BrandLockup from '../components/BrandLockup'
import {
  BoltIcon,
  CoinIcon,
  EyeIcon,
  GamepadIcon,
  HistoryIcon,
  LogOutIcon,
  SearchIcon,
  SupportIcon,
  TrendingIcon,
  TrophyIcon,
  UserIcon,
  UsersIcon,
} from '../components/icons'
import type { AdminUser, Tab } from './adminTypes'
import AdminAccess, { AdminReauthPrompt, AccessSettings } from './AdminAccess'
import './adminConsole.css'
import './command.css'

const Operations = lazy(() => import('./OperationsWorkspace'))
const Intelligence = lazy(() => import('./IntelligenceView'))
const Panels = lazy(() => import('./CommandPanels'))
type Session = { user: AdminUser; permissions: AdminPermission[]; environment: string }
type Route = { id: Tab; label: string; path: string; permission: AdminPermission }
type Group = [string, typeof UserIcon, Route[]]

const route = (id: Tab, label: string, path: string, permission: AdminPermission = 'ADMIN_VIEW_AUDIT') => ({
  id,
  label,
  path,
  permission,
})
const sections: Group[] = [
  ['Overview', TrendingIcon, [route('dashboard', 'Executive overview', 'overview', 'ANALYTICS_VIEW')]],
  ['Players', UsersIcon, [route('users', 'Player directory', 'players', 'USERS_VIEW')]],
  [
    'Game intelligence',
    GamepadIcon,
    [
      route('games', 'Performance', 'games', 'ANALYTICS_VIEW'),
      route('lifecycle', 'Lifecycle', 'games/lifecycle', 'ANALYTICS_VIEW'),
      route('competitions_eligibility', 'Certification', 'games/certification', 'COMPETITIONS_VIEW'),
    ],
  ],
  [
    'Tournaments',
    TrophyIcon,
    [
      route('competitions_overview', 'Overview', 'tournaments', 'COMPETITIONS_VIEW'),
      route('competitions_instances', 'Brackets & history', 'tournaments/instances', 'COMPETITIONS_VIEW'),
      route('competitions_templates', 'Templates', 'tournaments/templates', 'COMPETITIONS_VIEW'),
    ],
  ],
  [
    'Live operations',
    BoltIcon,
    [route('live', 'Live now', 'live'), route('matches', 'Match history', 'live/matches', 'MATCHES_VIEW')],
  ],
  [
    'Economy',
    CoinIcon,
    [
      route('ledger', 'Coin ledger', 'economy', 'WALLET_VIEW'),
      route('competitions_accounting', 'Sandbox accounting', 'economy/sandbox', 'WALLET_VIEW'),
      route('test_funding', 'Test funding', 'economy/funding', 'WALLET_GRANT_SANDBOX'),
    ],
  ],
  ['Support', SupportIcon, [route('support', 'Customer support', 'support', 'SUPPORT_VIEW')]],
  ['Integrity', EyeIcon, [route('integrity', 'Integrity & fair play', 'integrity', 'MATCHES_VIEW')]],
  [
    'Growth & partners',
    TrendingIcon,
    [
      route('analytics', 'Acquisition & funnels', 'growth', 'ANALYTICS_VIEW'),
      route('partners', 'Partners', 'growth/partners', 'PARTNERS_VIEW'),
    ],
  ],
  [
    'Infrastructure',
    HistoryIcon,
    [
      route('capacity', 'Capacity', 'infrastructure'),
      route('operations', 'Service health', 'infrastructure/health'),
    ],
  ],
  [
    'Administration',
    UserIcon,
    [
      route('security', 'Access & sessions', 'administration'),
      route('staff', 'Staff accounts', 'administration/staff', 'ADMIN_MANAGE_ADMINS'),
      route('audit', 'Audit trail', 'administration/audit'),
      route('maintenance', 'Maintenance', 'administration/maintenance', 'ADMIN_MANAGE_ADMINS'),
    ],
  ],
]
const routes = sections.flatMap(([, , items]) => items)
function locationRoute() {
  const path = location.pathname.replace(/^\/admin(?:\/|$)/, '').replace(/\/$/, '')
  return { path, focus: new URLSearchParams(location.search).get('id') || '', search: '' }
}

export default function AdminConsolePage(_props: { onNavigateHome?: () => void }) {
  const [session, setSession] = useState<Session | null>()
  const [problem, setProblem] = useState('')
  const [destination, setDestination] = useState(locationRoute)
  const [collapsed, setCollapsed] = useState(false)
  const [menu, setMenu] = useState(false)
  const [query, setQuery] = useState('')
  const [unread, setUnread] = useState<number | null>(null)
  const [refresh, setRefresh] = useState(0)
  const field = useRef<HTMLInputElement>(null)
  const main = useRef<HTMLElement>(null)
  const check = useCallback(async () => {
    setProblem('')
    try {
      const result = await apiFetch<Session>('/api/admin/me')
      if (!result.environment) throw Error('Missing environment')
      setSession(result)
    } catch (e) {
      setSession(null)
      if (!(e instanceof ApiError && [401, 403].includes(e.status)))
        setProblem('Could not verify the administrative session. Check the API connection.')
    }
  }, [])
  useEffect(() => {
    void check()
    const pop = () => {
      setDestination(locationRoute())
      setMenu(false)
    }
    const keys = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault()
        field.current?.focus()
      }
      if (e.key === 'Escape') setMenu(false)
    }
    const expired = () => {
      setSession(null)
      setQuery('')
      setUnread(null)
    }
    window.addEventListener('popstate', pop)
    window.addEventListener('keydown', keys)
    window.addEventListener('admin-session-expired', expired)
    return () => {
      window.removeEventListener('popstate', pop)
      window.removeEventListener('keydown', keys)
      window.removeEventListener('admin-session-expired', expired)
    }
  }, [check])
  useEffect(() => {
    if (!session || !hasPermission(session.user.role, 'SUPPORT_VIEW')) return
    const ac = new AbortController()
    void apiFetch<{ staffUnreadThreadsCount: number }>('/api/admin/support/threads?status=ACTIVE&limit=1', {
      signal: ac.signal,
    })
      .then((r) => setUnread(r.staffUnreadThreadsCount))
      .catch(() => setUnread(null))
    return () => ac.abort()
  }, [session, refresh])
  if (session === undefined)
    return (
      <p role="status" className="cc-empty">
        Verifying staff session…
      </p>
    )
  if (!session)
    return problem ? (
      <div className="cc-empty" role="alert">
        {problem} <button onClick={check}>Retry</button>
      </div>
    ) : (
      <AdminAccess onSuccess={check} />
    )
  const { user, environment } = session
  const allowed = (r: Route) =>
    hasPermission(user.role, r.permission) &&
    (!['competitions_instances', 'competitions_templates', 'operations'].includes(r.id) ||
      hasPermission(user.role, 'WALLET_VIEW'))
  const home = user.role === 'SUPPORT' ? 'support' : user.role === 'MODERATOR' ? 'integrity' : 'dashboard'
  const current = routes.find((r) => (destination.path ? r.path === destination.path : r.id === home))
  const group = sections.find((g) => g[2].includes(current!))
  const tab = current?.id
  function go(id: string, focus = '', search = '') {
    const next = routes.find((r) => r.id === id && allowed(r))
    if (!next) return
    history.pushState(null, '', '/admin/' + next.path + (focus ? '?id=' + encodeURIComponent(focus) : ''))
    setDestination({ path: next.path, focus, search })
    setMenu(false)
    setQuery('')
    window.scrollTo(0, 0)
    main.current?.focus()
  }
  async function signOut() {
    try {
      await apiFetch('/api/admin/logout', { method: 'POST' })
      location.replace('/admin')
    } catch {
      setProblem('Sign out was not confirmed. Check the connection and try again.')
    }
  }
  return (
    <div className={'admin-shell cc' + (collapsed ? ' cc-compact' : '') + (menu ? ' cc-open' : '')}>
      <AdminReauthPrompt />
      <a href="#cc-main" className="cc-skip">
        Skip navigation
      </a>
      <header className="cc-header">
        <button
          className="cc-toggle"
          onClick={() =>
            matchMedia('(max-width: 900px)').matches ? setMenu(!menu) : setCollapsed(!collapsed)
          }
          aria-label="Toggle navigation"
          aria-controls="cc-nav"
        >
          ☰
        </button>
        <div className="cc-brand">
          <BrandLockup size="sm" subtitle="COMMAND CENTER" />
        </div>
        <form
          className="admin-global-search cc-search"
          role="search"
          onSubmit={(e) => {
            e.preventDefault()
            const term = query.trim()
            if (!term) return
            const target = routes.find((r) => allowed(r) && r.label.toLowerCase() === term.toLowerCase())
            if (target) go(target.id)
            else if (term.startsWith('match:')) go('matches', term.slice(6).trim())
            else if (term.startsWith('cup:') && hasPermission(user.role, 'WALLET_VIEW'))
              go('competitions_instances', term.slice(4).trim())
            else go('users', '', term)
          }}
        >
          <SearchIcon />
          <input
            type="search"
            ref={field}
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            aria-label={hasPermission(user.role, 'WALLET_VIEW') ? 'Search players or sections, match:ID or cup:ID' : 'Search players, sections or match:ID'}
            placeholder={hasPermission(user.role, 'WALLET_VIEW') ? 'Players, sections, match:ID or cup:ID' : 'Players, sections or match:ID'}
            list="cc-sections"
          />
          <datalist id="cc-sections">
            {routes.filter(allowed).map((r) => (
              <option key={r.id} value={r.label} />
            ))}
          </datalist>
          <kbd>Ctrl K</kbd>
        </form>
        <span className="cc-environment">{environment}</span>
        {tab !== 'dashboard' && tab !== 'games' && (
          <button
            className="cc-icon"
            title="Refresh current section"
            aria-label="Refresh current section"
            onClick={() => setRefresh((n) => n + 1)}
          >
            ↻
          </button>
        )}
        <button className="cc-identity" onClick={() => go('security')}>
          {user.username}
          <small>{user.role}</small>
        </button>
        <button className="cc-icon" aria-label="Sign out" title="Sign out" onClick={signOut}>
          <LogOutIcon size={19} />
        </button>
      </header>
      {menu && <button className="cc-scrim" aria-label="Close navigation" onClick={() => setMenu(false)} />}
      <nav id="cc-nav" className="cc-nav" aria-label="Command Center">
        {sections.map(([label, Icon, items]) => {
          const next = items.find(allowed)
          if (!next) return null
          return (
            <a
              key={label}
              title={label}
              aria-label={label}
              aria-current={group?.[0] === label ? 'page' : undefined}
              href={'/admin/' + next.path}
              onClick={(e) => {
                if (!e.ctrlKey && !e.metaKey && !e.shiftKey) {
                  e.preventDefault()
                  go(next.id)
                }
              }}
            >
              <Icon size={19} />
              <span>{label}</span>
              {next.id === 'support' && !!unread && <b>{unread}</b>}
            </a>
          )
        })}
        <small>
          TEST / SANDBOX GEL
          <br />
          NO REAL MONEY
        </small>
      </nav>
      <main id="cc-main" ref={main} tabIndex={-1}>
        {problem && (
          <p role="alert" className="cc-error">
            {problem}
          </p>
        )}
        {!current || !allowed(current) ? (
          <div className="cc-empty">
            <h1>Section unavailable</h1>
            <button onClick={() => go(home)}>Return to your start page</button>
          </div>
        ) : (
          <>
            <h1>{group?.[2].length === 1 ? current.label : group?.[0]}</h1>
            {group && group[2].filter(allowed).length > 1 && (
              <nav className="cc-tabs" aria-label={group[0]}>
                {group[2].filter(allowed).map((r) => (
                  <a
                    key={r.id}
                    href={'/admin/' + r.path}
                    aria-current={r === current ? 'page' : undefined}
                    onClick={(e) => {
                      if (!e.metaKey && !e.ctrlKey) {
                        e.preventDefault()
                        go(r.id)
                      }
                    }}
                  >
                    {r.label}
                  </a>
                ))}
              </nav>
            )}
            <Suspense fallback={<p role="status">Loading {current.label}…</p>}>
              <div key={JSON.stringify([destination, refresh])}>
                {tab === 'dashboard' && <Panels tab="dashboard" go={go} user={user} />}
                {tab === 'games' || tab === 'dashboard' ? (
                  <Intelligence mode={tab === 'games' ? 'games' : 'overview'} navigate={go} />
                ) : tab === 'security' ? (
                  <AccessSettings userId={user.id} />
                ) : ['lifecycle', 'integrity', 'capacity', 'staff', 'maintenance'].includes(current.id) ? (
                  <Panels tab={current.id} go={go} user={user} />
                ) : (
                  <Operations
                    activeTab={current.id}
                    adminUser={user}
                    navigate={go}
                    search={destination.search}
                    focus={destination.focus}
                    onUnread={setUnread}
                  />
                )}
              </div>
            </Suspense>
          </>
        )}
      </main>
    </div>
  )
}
