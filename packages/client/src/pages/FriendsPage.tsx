import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { FriendEntry } from '@derasarium/shared'
import { gameRegistry } from '@derasarium/games'
import Avatar from '../components/Avatar'
import Footer from '../components/Footer'
import Navbar from '../components/Navbar'
import { useAuth } from '../auth/AuthContext'
import { apiFetch, ApiError } from '../lib/api'
import { GamepadIcon, UsersIcon } from '../components/icons'
import '../styles/player-account.css'

type FriendsPageProps = {
  onNavigateHome: () => void
  onNavigateProfile: () => void
  onNavigateWallet?: () => void
  onNavigatePolicy?: (path: string) => void
  onInviteFriend: (friendUserId: string, gameId: string, gameTitle: string) => void
}

export default function FriendsPage({
  onNavigateHome,
  onNavigateProfile,
  onNavigateWallet,
  onNavigatePolicy,
  onInviteFriend,
}: FriendsPageProps) {
  const { t } = useTranslation()
  const { user } = useAuth()
  const [friends, setFriends] = useState<FriendEntry[]>([])
  const [username, setUsername] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [loading, setLoading] = useState(true)
  const [inviteFor, setInviteFor] = useState<FriendEntry | null>(null)

  async function refresh() {
    if (!user) {
      setLoading(false)
      setError(null)
      setFriends([])
      return
    }
    setLoading(true)
    setError(null)
    try {
      const res = await apiFetch<{ friends: FriendEntry[] }>('/api/friends')
      setFriends(res.friends)
    } catch (e) {
      setError(e instanceof ApiError ? e.message : t('friends.loadFailed', { defaultValue: 'Failed to load friends list.' }))
    } finally {
      setLoading(false)
    }
  }

  useEffect(() => {
    if (!user) {
      setLoading(false)
      setError(null)
      setFriends([])
      return
    }
    void refresh()
  }, [user])

  async function sendRequest(e: React.FormEvent) {
    e.preventDefault()
    setError(null)
    try {
      await apiFetch('/api/friends/request', {
        method: 'POST',
        body: JSON.stringify({ username: username.trim() }),
      })
      setUsername('')
      await refresh()
    } catch (err) {
      setError(err instanceof ApiError ? err.message : t('friends.couldNotSend', { defaultValue: 'Could not send friend request.' }))
    }
  }

  async function accept(id: string) {
    setError(null)
    try {
      await apiFetch(`/api/friends/${id}/accept`, { method: 'POST' })
      await refresh()
    } catch (err) {
      setError(err instanceof ApiError ? err.message : t('friends.couldNotAccept', { defaultValue: 'Could not accept friend request.' }))
    }
  }

  async function reject(id: string) {
    setError(null)
    try {
      await apiFetch(`/api/friends/${id}/reject`, { method: 'POST' })
      await refresh()
    } catch (err) {
      setError(err instanceof ApiError ? err.message : t('friends.couldNotReject', { defaultValue: 'Could not reject friend request.' }))
    }
  }

  async function removeFriend(id: string) {
    setError(null)
    try {
      await apiFetch(`/api/friends/${id}`, { method: 'DELETE' })
      await refresh()
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Could not remove friend.')
    }
  }

  async function cancelRequest(id: string) {
    setError(null)
    try {
      await apiFetch(`/api/friends/${id}/cancel`, { method: 'DELETE' })
      await refresh()
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Could not cancel request.')
    }
  }

  const accepted = friends.filter((f) => f.status === 'accepted')
  const incoming = friends.filter((f) => f.direction === 'incoming' && f.status === 'pending')
  const outgoing = friends.filter((f) => f.direction === 'outgoing' && f.status === 'pending')

  return (
    <div className="ac-shell">
      <Navbar
        activePage="friends"
        onNavigateHome={onNavigateHome}
        onNavigateProfile={onNavigateProfile}
        onNavigateWallet={onNavigateWallet}
        onNavigateFriends={() => {}}
      />
      <main className="ac-main player-account player-account--friends">
        <header className="player-account__heading">
          <div className="player-account__heading-copy">
            <span className="player-account__heading-icon"><UsersIcon size={24} /></span>
            <div>
              <h1>{t('friends.title')}</h1>
              <p>{t('friends.tagline')}</p>
            </div>
          </div>
        </header>

        <form onSubmit={sendRequest} className="player-account__add-friend">
          <input
            value={username}
            onChange={(e) => setUsername(e.target.value)}
            placeholder={t('friends.usernamePlaceholder')}
            aria-label={t('friends.usernamePlaceholder')}
            required
            minLength={3}
            className="ac-input"
          />
          <button type="submit" className="ac-btn ac-btn--primary">
            {t('friends.addFriendBtn')}
          </button>
        </form>

        {error && (
          <div className="player-account__friend-error">
            <span className="ac-field-error" role="alert">{error}</span>
            <button type="button" className="ac-btn ac-btn--ghost ac-btn--sm" onClick={refresh}>
              {t('common.retry')}
            </button>
          </div>
        )}

        {loading ? (
          <p className="player-account__status" role="status">{t('common.loading')}</p>
        ) : (
          <div className="player-account__friends">
            <Section title={t('friends.friendsSection')} className="player-account__roster">
              {accepted.length === 0 ? (
                <Empty>{t('friends.noFriends')}</Empty>
              ) : (
                accepted.map((f) => (
                  <Row key={f.friendshipId} username={f.username}>
                    <button type="button" className="ac-btn ac-btn--primary ac-btn--sm" onClick={() => setInviteFor(f)}>
                      {t('friends.inviteToPlay')}
                    </button>
                    <button
                      type="button"
                      className="ac-btn ac-btn--ghost ac-btn--sm"
                      onClick={() => removeFriend(f.friendshipId)}
                    >
                      Remove
                    </button>
                  </Row>
                ))
              )}
            </Section>

            <Section title={t('friends.incomingRequests')}>
              {incoming.length === 0 ? (
                <Empty>{t('friends.noIncoming')}</Empty>
              ) : (
                incoming.map((f) => (
                  <Row key={f.friendshipId} username={f.username}>
                    <button type="button" className="ac-btn ac-btn--primary ac-btn--sm" onClick={() => accept(f.friendshipId)}>
                      {t('common.accept')}
                    </button>
                    <button type="button" className="ac-btn ac-btn--ghost ac-btn--sm" onClick={() => reject(f.friendshipId)}>
                      {t('common.reject')}
                    </button>
                  </Row>
                ))
              )}
            </Section>

            <Section title={t('friends.outgoingRequests')}>
              {outgoing.length === 0 ? (
                <Empty>{t('friends.noOutgoing')}</Empty>
              ) : (
                outgoing.map((f) => (
                  <Row key={f.friendshipId} username={f.username}>
                    <button
                      type="button"
                      className="ac-btn ac-btn--ghost ac-btn--sm"
                      onClick={() => cancelRequest(f.friendshipId)}
                    >
                      {t('common.cancel')}
                    </button>
                  </Row>
                ))
              )}
            </Section>
          </div>
        )}
      </main>

      {inviteFor && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label={t('friends.inviteUserModalTitle', { username: inviteFor.username })}
          className="ac-modal-backdrop"
          onClick={() => setInviteFor(null)}
        >
          <div
            className="ac-panel ac-modal-panel player-account__invite"
            onClick={(e) => e.stopPropagation()}
          >
            <h2>
              {t('friends.inviteUserModalTitle', { username: inviteFor.username })}
            </h2>
            <div className="player-account__invite-games">
              {gameRegistry.map((g) => (
                <button
                  key={g.id}
                  type="button"
                  className="ac-btn ac-btn--ghost"
                  onClick={() => {
                    onInviteFriend(inviteFor.userId, g.id, g.name)
                    setInviteFor(null)
                  }}
                >
                  <GamepadIcon size={15} />
                  {g.name}
                </button>
              ))}
            </div>
            <button
              type="button"
              className="ac-btn ac-btn--ghost"
              onClick={() => setInviteFor(null)}
            >
              {t('common.cancel')}
            </button>
          </div>
        </div>
      )}
      <Footer onNavigate={onNavigatePolicy ?? onNavigateHome} />
    </div>
  )
}

function Section({ title, className, children }: { title: string; className?: string; children: React.ReactNode }) {
  return (
    <section className={className}>
      <h2>{title}</h2>
      <div className="player-account__friend-list">{children}</div>
    </section>
  )
}

function Empty({ children }: { children: React.ReactNode }) {
  return (
    <p className="ac-text-muted player-account__empty">
      {children}
    </p>
  )
}

function Row({ username, children }: { username: string; children: React.ReactNode }) {
  return (
    <div className="player-account__friend-row">
      <div className="player-account__friend-name">
        <Avatar username={username} size={32} />
        <strong>{username}</strong>
      </div>
      <div className="player-account__friend-actions">{children}</div>
    </div>
  )
}
