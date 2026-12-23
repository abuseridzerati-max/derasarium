import { useTranslation } from 'react-i18next'
import { POLICY_NAV_ITEMS } from '@derasarium/shared'
import { useAuth } from '../auth/AuthContext'
import { canViewSandboxGelUi } from '../lib/sandboxVisibility'
import BrandLockup from './BrandLockup'
import '../styles/activity.css'

type FooterProps = { onNavigate: (path: string) => void }

export default function Footer({ onNavigate }: FooterProps) {
  const { t } = useTranslation()
  const { user } = useAuth()
  const commercialMoneyEnabled = import.meta.env.VITE_COMMERCIAL_MONEY_ENABLED === 'true'
  const isStaffRole = Boolean(
    user?.role && ['OWNER', 'SUPER_ADMIN', 'ADMIN', 'MODERATOR', 'SUPPORT'].includes(user.role),
  )
  const showSandboxDisclaimer = (commercialMoneyEnabled || isStaffRole) && canViewSandboxGelUi(user)
  const currentPath = globalThis.location?.pathname.replace(/\/+$/, '') || '/'
  const columns = [
    { id: 'EXPLORE', heading: t('policies.footer.exploreHeading', 'Explore and support'), items: POLICY_NAV_ITEMS.filter((item) => item.category !== 'LEGAL') },
    { id: 'LEGAL', heading: t('policies.footer.legalHeading', 'Legal'), items: POLICY_NAV_ITEMS.filter((item) => item.category === 'LEGAL') },
  ]

  function handleLinkClick(e: React.MouseEvent<HTMLAnchorElement>, path: string) {
    if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return
    e.preventDefault()
    const reduceMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches
    window.scrollTo({ top: 0, behavior: reduceMotion ? 'instant' : 'smooth' })
    onNavigate(path)
  }

  return (
    <footer className="site-footer site-footer--compact">
      <div className="site-footer__columns">
        <div className="site-footer__brand">
          <a className="site-footer__logo" href="/" aria-label="Derasarium Home" onClick={(e) => handleLinkClick(e, '/')}>
            <BrandLockup size="md" />
          </a>
          <p>{t('footer.tagline')}</p>
        </div>
        {columns.map((column) => (
          <nav key={column.id} aria-label={column.heading}>
            <h2>{column.heading}</h2>
            <ul>
              {column.items.map((item) => (
                <li key={item.path}>
                  <a
                    href={item.path}
                    aria-current={currentPath === item.path ? 'page' : undefined}
                    onClick={(e) => handleLinkClick(e, item.path)}
                  >
                    {t(item.titleKey)}
                  </a>
                </li>
              ))}
            </ul>
          </nav>
        ))}
      </div>
      <div className="site-footer__bottom">
        <p>
          {showSandboxDisclaimer
            ? 'TEST / SANDBOX ENVIRONMENT — NO REAL MONEY. GEL-denominated values shown here are simulated and have zero real-world value. They cannot be deposited, withdrawn or redeemed. No real payment rails or real-money prizes are active.'
            : t('footer.coinsNotice')}
        </p>
      </div>
    </footer>
  )
}
