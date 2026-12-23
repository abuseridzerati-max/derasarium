import { useRef, useState, type MouseEvent } from 'react'
import Navbar from '../components/Navbar'
import Footer from '../components/Footer'
import { useAuth } from '../auth/AuthContext'
import { FAQ_CATEGORIES, FAQ_ITEMS } from '../legal/faqData'
import { useSupport } from '../support/SupportContext'
import './public-content.css'
import './helpCenter.css'

type HelpCenterPageProps = { onNavigate: (path: string) => void; mode?: 'help' | 'faq' }

function searchText(text: string) {
  return text.toLowerCase().replace(/[’']/g, '').replace(/[^a-z0-9]+/g, ' ').trim()
}

export default function HelpCenterPage({ onNavigate, mode = 'help' }: HelpCenterPageProps) {
  const { user } = useAuth()
  const { openDrawer } = useSupport()
  const [category, setCategory] = useState('all')
  const [query, setQuery] = useState('')
  const searchRef = useRef<HTMLInputElement>(null)
  const title = mode === 'faq' ? 'Frequently asked questions' : 'Help Center'
  const keywords = searchText(query).split(' ').filter(Boolean)
  const results = FAQ_ITEMS.filter((item) => {
    if (category !== 'all' && item.categoryId !== category) return false
    const searchable = searchText([item.question, item.answer, ...item.tags].join(' '))
    return keywords.every((keyword) => searchable.includes(keyword))
  })

  function followLink(event: MouseEvent<HTMLAnchorElement>) {
    if (event.button !== 0 || event.ctrlKey || event.metaKey || event.altKey || event.shiftKey) return
    event.preventDefault()
    onNavigate(event.currentTarget.pathname)
  }

  function clearFilters() {
    setQuery('')
    setCategory('all')
    searchRef.current?.focus()
  }

  return (
    <div className="public-page">
      <Navbar
        onNavigateHome={() => onNavigate('/')}
        onNavigateFriends={() => onNavigate('/friends')}
        onNavigateProfile={() => onNavigate('/profile')}
        onNavigateWallet={() => onNavigate('/wallet')}
      />
      <main className="public-page__main help-center">
        <nav className="public-breadcrumb" aria-label="Breadcrumb">
          <a href="/" onClick={followLink}>Home</a>
          <span aria-hidden="true">/</span>
          <span aria-current="page">{mode === 'faq' ? 'FAQ' : title}</span>
        </nav>
        <header className="help-center__header">
          <h1>{title}</h1>
          <p>Find answers about playing, your account, and competition results.</p>
          <div className="help-center__links">
            <a href="/reset-password" onClick={followLink}>Reset password</a>
            <a href="#help-contact">Contact support</a>
          </div>
        </header>

        <div className="help-center__layout">
          <section className="help-center__questions" aria-labelledby="help-questions">
            <h2 id="help-questions">Browse questions</h2>
            <div className="help-center__filters" role="search" aria-label="Help questions">
              <label>
                Search questions
                <input
                  ref={searchRef}
                  className="help-search"
                  type="search"
                  value={query}
                  onChange={(event) => setQuery(event.target.value)}
                  placeholder="Try ‘reset password’ or ‘refund’"
                />
              </label>
              <label>
                Topic
                <select className="help-search" value={category} onChange={(event) => setCategory(event.target.value)}>
                  <option value="all">All topics</option>
                  {FAQ_CATEGORIES.map((topic) => <option value={topic.id} key={topic.id}>{topic.title}</option>)}
                </select>
              </label>
            </div>
            <div className="help-center__result-bar">
              <p role="status">{results.length} {results.length === 1 ? 'question' : 'questions'}</p>
              {(query || category !== 'all') && (
                <button type="button" className="ac-btn ac-btn--ghost" onClick={clearFilters}>Clear filters</button>
              )}
            </div>
            {results.length === 0 ? (
              <p className="help-center__empty">Try a shorter search, choose another topic, or <a href="#help-contact">contact support</a>.</p>
            ) : (
              results.map((item) => (
                <details className="faq-item" key={item.id}>
                  <summary>{item.question}</summary>
                  <div className="faq-item__answer">
                    <p>{item.answer}</p>
                    {item.action && <a href={item.action.href} onClick={followLink}>{item.action.label}</a>}
                    {item.relatedPolicySlug && (
                      <a href={`/${item.relatedPolicySlug}`} onClick={followLink}>{item.relatedPolicyLabel}</a>
                    )}
                  </div>
                </details>
              ))
            )}
          </section>

          <section id="help-contact" className="help-center__contact" aria-labelledby="help-contact-title" tabIndex={-1}>
            <h2 id="help-contact-title">Contact support</h2>
            <p>{user ? 'Send a message and check the chat for replies.' : 'Log in to send a message through Support chat. If you’re locked out, you can request a password reset link.'}</p>
            <div className="help-center__contact-actions">
              {user ? (
                <button type="button" className="ac-btn ac-btn--primary" aria-haspopup="dialog" onClick={openDrawer}>Open Support chat</button>
              ) : (
                <a href="/login" className="ac-btn ac-btn--primary" onClick={followLink}>Log in</a>
              )}
              <a href="/contact" onClick={followLink}>More contact information</a>
            </div>
          </section>
        </div>
      </main>
      <Footer onNavigate={onNavigate} />
    </div>
  )
}
