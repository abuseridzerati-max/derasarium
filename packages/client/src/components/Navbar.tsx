import { useEffect, useRef, useState, type KeyboardEvent, type MouseEvent, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { useAuth } from '../auth/AuthContext'
import { canViewSandboxGelUi } from '../lib/sandboxVisibility'
import AuthModal from './AuthModal'
import Avatar from './Avatar'
import BrandLockup from './BrandLockup'
import {
  ChevronDownIcon,
  ChevronRightIcon,
  CoinIcon,
  GamepadIcon,
  LogOutIcon,
  SupportIcon,
  UserIcon,
  UsersIcon,
  WalletIcon,
} from './icons'
import '../styles/navigation.css'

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
  activePage,
}: NavbarProps) {
  const { t } = useTranslation()
  const { user, logOut } = useAuth()
  const showSandboxGel = canViewSandboxGelUi(user)
  const [openMenu, setOpenMenu] = useState<'primary' | 'account' | null>(null)
  const [authModalMode, setAuthModalMode] = useState<'login' | 'signup' | null>(null)
  const primaryRef = useRef<HTMLDivElement>(null)
  const primaryTriggerRef = useRef<HTMLButtonElement>(null)
  const accountRef = useRef<HTMLDivElement>(null)
  const accountTriggerRef = useRef<HTMLButtonElement>(null)
  const dropdownRef = useRef<HTMLDivElement>(null)
  const accountStart = useRef<'first' | 'last'>('first')
  const primaryOpen = openMenu === 'primary'
  const accountOpen = openMenu === 'account'
  const gamesActive = activePage === 'home' || activePage === 'competitions'
  const guideActive = globalThis.location?.pathname.replace(/\/+$/, '') === '/how-it-works'

  useEffect(() => {
    if (!openMenu) return
    const container = openMenu === 'account' ? accountRef.current : primaryRef.current
    function handleOutside(e: PointerEvent) {
      if (e.target instanceof Node && !container?.contains(e.target)) setOpenMenu(null)
    }
    document.addEventListener('pointerdown', handleOutside)
    return () => document.removeEventListener('pointerdown', handleOutside)
  }, [openMenu])

  useEffect(() => {
    if (!accountOpen) return
    const items = dropdownRef.current?.querySelectorAll<HTMLButtonElement>('[role="menuitem"]')
    if (!items?.length) return
    items[accountStart.current === 'last' ? items.length - 1 : 0]?.focus()
  }, [accountOpen])

  function handleAccountKeyDown(e: KeyboardEvent<HTMLDivElement>) {
    if (!accountOpen) {
      if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
        e.preventDefault()
        accountStart.current = e.key === 'ArrowUp' ? 'last' : 'first'
        setOpenMenu('account')
      }
      return
    }
    if (e.key === 'Tab') {
      accountTriggerRef.current?.focus()
      setOpenMenu(null)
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
      items[(idx > 0 ? idx : items.length) - 1]?.focus()
    } else if (e.key === 'Home') {
      e.preventDefault()
      items[0]?.focus()
    } else if (e.key === 'End') {
      e.preventDefault()
      items[items.length - 1]?.focus()
    }
  }

  function handleEscape(e: KeyboardEvent<HTMLElement>) {
    if (e.key !== 'Escape' || !openMenu) return
    e.preventDefault()
    setOpenMenu(null)
    const trigger = openMenu === 'account' ? accountTriggerRef : primaryTriggerRef
    trigger.current?.focus()
  }

  function handleBrandClick() {
    setOpenMenu(null)
    onNavigateHome()
    const reduceMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches
    window.scrollTo({ top: 0, behavior: reduceMotion ? 'instant' : 'smooth' })
  }

  function handlePrimaryLink(e: MouseEvent<HTMLAnchorElement>) {
    if (!primaryOpen || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return
    primaryTriggerRef.current?.focus()
    setOpenMenu(null)
  }

  function runAndClose(action: () => void) {
    setOpenMenu(null)
    accountTriggerRef.current?.focus()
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
      <nav className="ac-nav__inner" aria-label="Primary navigation" onKeyDown={handleEscape}>
        <div className="ac-nav__left">
          <button
            type="button"
            className="ac-nav__brand"
            aria-label="Derasarium Home"
            aria-current={activePage === 'home' ? 'page' : undefined}
            onClick={handleBrandClick}
          >
            <BrandLockup size="sm" />
          </button>
        </div>

        <div
          className="ac-nav__primary"
          ref={primaryRef}
          onBlur={(e) => {
            if (primaryOpen && !e.currentTarget.contains(e.relatedTarget)) setOpenMenu(null)
          }}
        >
          <button
            ref={primaryTriggerRef}
            type="button"
            className="ac-nav__primary-toggle"
            aria-label="Browse navigation"
            aria-expanded={primaryOpen}
            aria-controls="ac-primary-navigation"
            onClick={() => setOpenMenu(primaryOpen ? null : 'primary')}
          >
            <GamepadIcon size={20} />
            <ChevronDownIcon size={12} />
          </button>
          <div id="ac-primary-navigation" className="ac-nav__destinations" data-expanded={primaryOpen}>
            <a
              href="/#arena-games"
              className={gamesActive ? 'is-active' : undefined}
              aria-current={activePage === 'home' ? 'location' : undefined}
              onClick={handlePrimaryLink}
            >
              <GamepadIcon size={17} /> {t('home.gamesLink')}
            </a>
            <a href="/how-it-works" aria-current={guideActive ? 'page' : undefined} onClick={handlePrimaryLink}>
              <SupportIcon size={17} /> {t('home.learnLink')}
            </a>
          </div>
        </div>
        <div className="ac-nav__right">
          {user && (
            <button
              type="button"
              className="ac-nav__balances"
              onClick={onNavigateWallet}
              disabled={!onNavigateWallet}
              aria-current={activePage === 'wallet' ? 'page' : undefined}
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
            <div
              ref={accountRef}
              className="ac-nav__account"
              onKeyDown={handleAccountKeyDown}
              onBlur={(e) => {
                if (accountOpen && !e.currentTarget.contains(e.relatedTarget)) setOpenMenu(null)
              }}
            >
              <button
                ref={accountTriggerRef}
                type="button"
                id="ac-account-trigger"
                className={`ac-nav__avatar-btn${accountOpen ? ' is-open' : ''}`}
                aria-label={t('navigation.accountMenu')}
                aria-expanded={accountOpen}
                aria-haspopup="menu"
                aria-controls="ac-account-menu"
                onClick={() => {
                  accountStart.current = 'first'
                  setOpenMenu(accountOpen ? null : 'account')
                }}
              >
                <Avatar username={user.username} size={34} />
                <ChevronDownIcon className="ac-nav__account-chevron" />
              </button>

              <div
                ref={dropdownRef}
                id="ac-account-menu"
                className={`ac-nav__dropdown${accountOpen ? ' is-open' : ''}`}
                role="menu"
                aria-labelledby="ac-account-trigger"
                hidden={!accountOpen}
              >
                <div className="ac-nav__dropdown-header" role="presentation">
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

                <div className="ac-nav__dropdown-group" role="group" aria-label={t('navigation.accountMenu')}>
                  <MenuItem
                    label={t('navigation.profile')}
                    icon={<UserIcon size={15} />}
                    active={activePage === 'profile' || activePage === 'history'}
                    onClick={() => runAndClose(onNavigateProfile)}
                  />
                  {onNavigateWallet && (
                    <MenuItem
                      label={t('navigation.wallet', { defaultValue: 'Wallet' })}
                      icon={<WalletIcon size={15} />}
                      active={activePage === 'wallet'}
                      onClick={() => runAndClose(onNavigateWallet)}
                    />
                  )}
                  {onNavigateFriends && (
                    <MenuItem
                      label={t('navigation.friends')}
                      icon={<UsersIcon size={15} />}
                      active={activePage === 'friends'}
                      onClick={() => runAndClose(onNavigateFriends)}
                    />
                  )}
                </div>

                <div className="ac-nav__dropdown-divider" role="separator" />

                <div className="ac-nav__dropdown-group" role="presentation">
                  <MenuItem
                    label={t('navigation.logout')}
                    icon={<LogOutIcon size={15} />}
                    danger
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
}: {
  label: string
  icon: ReactNode
  onClick: () => void
  active?: boolean
  danger?: boolean
}) {
  return (
    <button
      type="button"
      role="menuitem"
      tabIndex={-1}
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
