import { useAuth } from '../auth/AuthContext'
import { useSupport } from '../support/SupportContext'
import { useEffect, type MouseEvent } from 'react'
import { useTranslation } from 'react-i18next'
import { POLICIES, type PolicyDocument } from '../legal/policyData'
import Navbar from '../components/Navbar'
import Footer from '../components/Footer'
import './public-content.css'

type PolicyPageProps = { policySlug: string; onNavigate: (path: string) => void }

function ContentBlocks({ lines }: { lines: string[] }) {
  const output: Array<{ kind: 'paragraph'; text: string } | { kind: 'list'; items: string[] } | { kind: 'steps'; items: string[] }> = []
  for (const line of lines) {
    if (line.startsWith('• ')) {
      const last = output[output.length - 1]
      if (last?.kind === 'list') last.items.push(line.slice(2))
      else output.push({ kind: 'list', items: [line.slice(2)] })
    } else if (/^\d+\. /.test(line)) {
      const last = output[output.length - 1]
      if (last?.kind === 'steps') last.items.push(line.replace(/^\d+\. /, ''))
      else output.push({ kind: 'steps', items: [line.replace(/^\d+\. /, '')] })
    } else {
      output.push({ kind: 'paragraph', text: line })
    }
  }
  return <>{output.map((block, index) => {
    if (block.kind === 'list') return <ul key={index} className="public-doc__list">{block.items.map((item, i) => <li key={i}>{item}</li>)}</ul>
    if (block.kind === 'steps') return <ol key={index} className="public-doc__list">{block.items.map((item, i) => <li key={i}>{item}</li>)}</ol>
    return <p key={index}>{block.text}</p>
  })}</>
}

export default function PolicyPage({ policySlug, onNavigate }: PolicyPageProps) {
  const { t } = useTranslation()
  const { user } = useAuth()
  const { openDrawer } = useSupport()
  const follow = (event: MouseEvent<HTMLAnchorElement>) => {
    if (event.metaKey || event.ctrlKey || event.altKey || event.shiftKey) return
    event.preventDefault()
    onNavigate(event.currentTarget.pathname)
  }
  const doc: PolicyDocument | undefined = POLICIES[policySlug]

  useEffect(() => {
    const target = document.getElementById(window.location.hash.slice(1))
    if (target) target.scrollIntoView()
    else window.scrollTo({ top: 0, behavior: 'instant' })
  }, [policySlug])

  if (!doc) {
    return (
      <div className="public-page">
        <Navbar
          onNavigateHome={() => onNavigate('/')}
          onNavigateFriends={() => onNavigate('/friends')}
          onNavigateProfile={() => onNavigate('/profile')}
          onNavigateWallet={() => onNavigate('/wallet')}
        />
        <main className="public-page__main">
          <h1>{t('policyPage.notFoundTitle')}</h1>
          <p>{t('policyPage.notFoundBody')}</p>
          <button className="ac-btn ac-btn--primary" onClick={() => onNavigate('/help')}>
            {t('policyPage.visitHelp')}
          </button>
        </main>
        <Footer onNavigate={onNavigate} />
      </div>
    )
  }

  const extraRelatedLinks: Record<string, { slug: string; title: string }> = {
    faq: { slug: 'faq', title: 'FAQ' },
    wallet: { slug: 'wallet', title: t('policyPage.extraWallet') },
    help: { slug: 'help', title: t('policyPage.extraHelp') },
  }

  const relatedDocs = doc.relatedSlugs
    .filter(slug => user || slug !== 'wallet')
    .map((slug) => POLICIES[slug] ?? extraRelatedLinks[slug])
    .filter(Boolean) as Array<{ slug: string; title: string }>
  const isLegalDraft = doc.status !== 'INFORMATIONAL' && policySlug !== 'contact'
  const directory: Record<string, string[]> = {
    accounts: ['terms', 'privacy', 'contact'],
    play: ['competition-model', 'rules', 'fair-play', 'entry-fees-prizes'],
    balances: ['coins', 'test-gel', 'sandbox-notice'],
  }

  return (
    <div className="public-page">
      <Navbar
        onNavigateHome={() => onNavigate('/')}
        onNavigateFriends={() => onNavigate('/friends')}
        onNavigateProfile={() => onNavigate('/profile')}
        onNavigateWallet={() => onNavigate('/wallet')}
      />
      <main className="public-page__main">
        <nav className="public-breadcrumb" aria-label="Breadcrumb">
          <a href="/" onClick={follow}>{t('policyPage.home')}</a><span aria-hidden="true">/</span>
          {policySlug !== 'legal' && <><a href="/legal" onClick={follow}>Policies and guides</a><span aria-hidden="true">/</span></>}
          <span aria-current="page">{doc.title}</span>
        </nav>

        <header className="public-doc__header">
          <div className="public-doc__eyebrow">{doc.statusText}</div>
          <h1>{doc.title}</h1>
          <p className="public-doc__subtitle">{doc.subtitle}</p>
          {isLegalDraft && doc.version && <div className="public-doc__metadata">{t('policyPage.draftVersion', { version: doc.version })}</div>}
          {isLegalDraft && <p className="public-doc__review-note">{t('policyPage.draftNote')}</p>}
        </header>

        <div className="public-doc__layout">
          <article className="public-doc__body">
            <p className="public-doc__summary">{doc.summary}</p>
            {policySlug === 'contact' && (
              <div className="guide-actions">
                {user
                  ? <button className="ac-btn ac-btn--primary" type="button" aria-haspopup="dialog" onClick={openDrawer}>Open support chat</button>
                  : <><a className="ac-btn ac-btn--primary" href="/login" onClick={follow}>Log in</a><a href="/reset-password" onClick={follow}>Reset password</a></>}
                <a href="/help" onClick={follow}>Help Center</a>
              </div>
            )}
            {['about', 'how-it-works', 'games-and-skill', 'competition-model'].includes(policySlug) && (
              <div className="guide-actions">
                <a className="ac-btn ac-btn--primary" href="/" onClick={follow}>Browse games</a>
                <a href="/help" onClick={follow}>Get help</a>
              </div>
            )}
            {doc.sections.map((item) => (
              <section className="public-doc__section" key={item.id} id={item.id}>
                <h2>{item.heading}</h2>
                <ContentBlocks lines={item.content} />
                {policySlug === 'legal' && <div className="guide-links">
                  {directory[item.id]?.map(slug => (
                    <a key={slug} href={'/' + slug} onClick={follow}>{POLICIES[slug].title}</a>
                  ))}
                </div>}
                {item.note && <p className="public-doc__note">{item.note}</p>}
              </section>
            ))}
            {relatedDocs.length > 0 && (
              <nav className="public-doc__related" aria-label={t('policyPage.relatedInfo')}>
                <h2>{t('policyPage.relatedInfo')}</h2>
                <ul>
                  {relatedDocs.map((related) => (
                    <li key={related.slug}>
                      <a href={`/${related.slug}`} onClick={follow}>
                        {related.title}
                      </a>
                    </li>
                  ))}
                </ul>
              </nav>
            )}
          </article>
          <aside className="public-doc__toc">
            <details key={policySlug} open={doc.sections.length <= 5}>
              <summary>{t('policyPage.onThisPage')}</summary>
              <nav aria-label={t('policyPage.onThisPage')}>
                {doc.sections.map((item) => <a key={item.id} href={`#${item.id}`}>{item.heading}</a>)}
              </nav>
            </details>
          </aside>
        </div>
      </main>
      <Footer onNavigate={onNavigate} />
    </div>
  )
}
