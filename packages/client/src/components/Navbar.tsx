import { useEffect, useRef, useState, type KeyboardEvent as ReactKeyboardEvent, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { useAuth } from '../auth/AuthContext'
import { canViewSandboxGelUi } from '../lib/sandboxVisibility'
import AuthModal from './AuthModal'
import Avatar from './Avatar'
import {
  BrandMarkIcon,
  ChevronDownIcon,
  ChevronRightIcon,
  CoinIcon,
  HistoryIcon,
  LogOutIcon,
  UserIcon,
  UsersIcon,
  WalletIcon,
} from './icons'

type NavbarProps = {
  onNavigateHome: () => void
  onNavigateProfile: () => void
  onNavigateFriends?: () => void
  onNavigateWallet?: () => void
  onNavigateHistory?: () => void
  activePage?: 'home' | 'competitions' | 'wallet' | 'profile' | 'friends' | 'history'
}

export default function Navbar({
  onNavigateHome,
  onNavigateProfile,
  onNavigateFriends,
  onNavigateWallet,
  onNavigateHistory,
  activePage,
}: NavbarProps) {
  const { t } = useTranslation()
  const { user, logOut } = useAuth()
  const showSandboxGel = canViewSandboxGelUi(user)
  const [menuOpen, setMenuOpen] = useState(false)
  const [authModalMode, setAuthModalMode] = useState<'login' | 'signup' | null>(null)
  const menuRef = useRef<HTMLDivElement>(null)
  const triggerRef = useRef<HTMLButtonElement>(null)
  const dropdownRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    if (!menuOpen) return
    function handleOutside(e: MouseEvent | TouchEvent) {
      if (menuRef.current && !menuRef.current.contains(e.target as Node)) {
        setMenuOpen(false)
      }
    }
    function handleKeyDown(e: KeyboardEvent) {
      if (e.key === 'Escape') {
        setMenuOpen(false)
        triggerRef.current?.focus()
      }
    }
    document.addEventListener('mousedown', handleOutside)
    document.addEventListener('touchstart', handleOutside)
    document.addEventListener('keydown', handleKeyDown)
    return () => {
      document.removeEventListener('mousedown', handleOutside)
      document.removeEventListener('touchstart', handleOutside)
      document.removeEventListener('keydown', handleKeyDown)
    }
  }, [menuOpen])

  function handleAccountKeyDown(e: ReactKeyboardEvent<HTMLDivElement>) {
    if (!menuOpen) {
      if (e.key === 'ArrowDown') {
        e.preventDefault()
        setMenuOpen(true)
        window.requestAnimationFrame(() => {
          dropdownRef.current?.querySelector<HTMLButtonElement>('[role="menuitem"]')?.focus()
        })
      }
      return
    }
    const items = Array.from(
      dropdownRef.current?.querySelectorAll<HTMLButtonElement>('[role="menuitem"]') ?? [],
    )
    if (!items.length) return
    const idx = items.indexOf(document.activeElement as HTMLButtonElement)
    if (e.key === 'ArrowDown') {
      e.preventDefault()
      items[(idx + 1 + items.length) % items.length]?.focus()
    } else if (e.key === 'ArrowUp') {
      e.preventDefault()
      items[(idx - 1 + items.length) % items.length]?.focus()
    } else if (e.key === 'Home') {
      e.preventDefault()
      items[0]?.focus()
    } else if (e.key === 'End') {
      e.preventDefault()
      items[items.length - 1]?.focus()
    } else if (e.key === 'Tab') {
      setMenuOpen(false)
    }
  }

  function handleBrandClick() {
    onNavigateHome()
    window.scrollTo({ top: 0, behavior: 'smooth' })
  }

  function runAndClose(action: () => void) {
    setMenuOpen(false)
    action()
  }

  const recordText =
    user && user.gamesPlayed > 0
      ? t('navigation.recordSummary', {
          won: user.gamesWon.toLocaleString(),
          played: user.gamesPlayed.toLocaleString(),
        })
      : t('navigation.newPlayer')

  return (
    <header className="ac-nav">
      <nav className="ac-nav__inner" aria-label="Primary navigation">
        <div className="ac-nav__left">
          <button
            type="button"
            className="ac-nav__brand"
            aria-label="Fugluck Home"
            aria-current={activePage === 'home' ? 'page' : undefined}
            onClick={handleBrandClick}
          >
            <span className="ac-nav__brand-mark" aria-hidden="true">
              <BrandMarkIcon size={16} />
            </span>
            <span>Fugluck</span>
          </button>
        </div>

        <div className="ac-nav__right">
          {user && (
            <button
              type="button"
              className="ac-nav__balances"
              onClick={onNavigateWallet}
              disabled={!onNavigateWallet}
              title={t('navigation.coinsTooltip')}
            >
              <span className="ac-nav__balance-chip">
                <CoinIcon size={14} />
                <span>{user.balances.coins.toLocaleString()}</span>
                <span className="ac-nav__balance-unit">{t('common.coins').toLowerCase()}</span>
              </span>

              {showSandboxGel && (
                <span
                  className="ac-nav__sandbox-chip"
                  title="TEST / SANDBOX GEL — Simulated test funds, no real money used"
                  aria-label={`TEST / SANDBOX GEL: TEST ₾${((user.balances.sandboxGelMinor ?? 0) / 100).toFixed(2)}`}
                >
                  TEST ₾{((user.balances.sandboxGelMinor ?? 0) / 100).toFixed(2)}
                </span>
              )}
            </button>
          )}

          {user ? (
            <div ref={menuRef} className="ac-nav__account" onKeyDown={handleAccountKeyDown}>
              <button
                ref={triggerRef}
                type="button"
                className={`ac-nav__avatar-btn${menuOpen ? ' is-open' : ''}`}
                aria-label={t('navigation.accountMenu')}
                aria-expanded={menuOpen}
                aria-haspopup="menu"
                aria-controls="ac-account-menu"
                onClick={() => setMenuOpen((open) => !open)}
              >
                <Avatar username={user.username} size={30} />
                <ChevronDownIcon size={13} className="ac-nav__avatar-chevron" />
              </button>

              <div
                ref={dropdownRef}
                id="ac-account-menu"
                className={`ac-nav__dropdown${menuOpen ? ' is-open' : ''}`}
                role="menu"
                aria-hidden={!menuOpen}
              >
                <div className="ac-nav__dropdown-header">
                  <Avatar username={user.username} size={36} />
                  <div className="ac-nav__dropdown-identity">
                    <div className="ac-nav__dropdown-name">{user.username}</div>
                    <div className="ac-nav__dropdown-meta">
                      <span className="ac-nav__dropdown-coins">
                        <CoinIcon size={12} />
                        <span>{user.balances.coins.toLocaleString()}</span>
                      </span>
                      <span className="ac-nav__dropdown-dot" aria-hidden="true">·</span>
                      <span>{recordText}</span>
                    </div>
                  </div>
                </div>

                <div className="ac-nav__dropdown-group">
                  <MenuItem
                    label={t('navigation.profile')}
                    icon={<UserIcon size={15} />}
                    active={activePage === 'profile'}
                    disabled={!menuOpen}
                    onClick={() => runAndClose(onNavigateProfile)}
                  />
                  <MenuItem
                    label={t('navigation.history')}
                    icon={<HistoryIcon size={15} />}
                    active={activePage === 'history'}
                    disabled={!menuOpen}
                    onClick={() =>
                      runAndClose(() => {
                        if (onNavigateHistory) {
                          onNavigateHistory()
                        } else {
                          window.history.pushState(null, '', '/history')
                          window.dispatchEvent(new PopStateEvent('popstate'))
                        }
                      })
                    }
                  />
                  {onNavigateWallet && (
                    <MenuItem
                      label={t('navigation.wallet', { defaultValue: 'Wallet' })}
                      icon={<WalletIcon size={15} />}
                      active={activePage === 'wallet'}
                      disabled={!menuOpen}
                      onClick={() => runAndClose(onNavigateWallet)}
                    />
                  )}
                  {onNavigateFriends && (
                    <MenuItem
                      label={t('navigation.friends')}
                      icon={<UsersIcon size={15} />}
                      active={activePage === 'friends'}
                      disabled={!menuOpen}
                      onClick={() => runAndClose(onNavigateFriends)}
                    />
                  )}
                </div>

                <div className="ac-nav__dropdown-divider" role="separator" />

                <div className="ac-nav__dropdown-group">
                  <MenuItem
                    label={t('navigation.logout')}
                    icon={<LogOutIcon size={15} />}
                    danger
                    disabled={!menuOpen}
                    onClick={() => runAndClose(logOut)}
                  />
                </div>
              </div>
            </div>
          ) : (
            <div className="ac-nav__auth">
              <button
                type="button"
                className="ac-btn ac-btn--ghost ac-btn--sm"
                onClick={() => setAuthModalMode('login')}
              >
                {t('navigation.login')}
              </button>
              <button
                type="button"
                className="ac-btn ac-btn--primary ac-btn--sm"
                onClick={() => setAuthModalMode('signup')}
              >
                {t('navigation.signup')}
              </button>
            </div>
          )}
        </div>
      </nav>

      {authModalMode && <AuthModal initialMode={authModalMode} onClose={() => setAuthModalMode(null)} />}
    </header>
  )
}

function MenuItem({
  label,
  icon,
  onClick,
  active = false,
  danger = false,
  disabled = false,
}: {
  label: string
  icon: ReactNode
  onClick: () => void
  active?: boolean
  danger?: boolean
  disabled?: boolean
}) {
  return (
    <button
      type="button"
      role="menuitem"
      tabIndex={disabled ? -1 : 0}
      aria-current={active ? 'page' : undefined}
      className={`ac-nav__menu-item${active ? ' is-active' : ''}${danger ? ' ac-nav__menu-item--danger' : ''}`}
      onClick={onClick}
    >
      <span className="ac-nav__menu-icon" aria-hidden="true">
        {icon}
      </span>
      <span className="ac-nav__menu-label">{label}</span>
      {active ? (
        <span className="ac-nav__menu-active-dot" aria-hidden="true" />
      ) : !danger ? (
        <ChevronRightIcon size={13} className="ac-nav__menu-chevron" />
      ) : null}
    </button>
  )
}
