import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { getGameTitle, type QueueStateEntry } from '@derasarium/shared'
import { useAuth } from '../auth/AuthContext'
import { buildLobbyCountSummaryItems, pickSwitchLobbyStake } from '../matchmaking/lobbyState'
import { useLobbyCounts } from '../matchmaking/useLobbyCounts'
import { RatingBadge } from './RatingBadge'

type LiveQueueListProps = {
  onFindOpponent: (id: string, title: string, stake?: number, currency?: 'COINS') => void
  onOpenCompetitions?: (id: string, title: string) => void
}

export default function LiveQueueList({ onFindOpponent, onOpenCompetitions }: LiveQueueListProps) {
  const { t } = useTranslation()
  const { user } = useAuth()
  const { counts, entries, totalWaiting } = useLobbyCounts()
  const [now, setNow] = useState(Date.now())
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    if (entries.length === 0) return
    const interval = setInterval(() => {
      setNow(Date.now())
    }, 1000)
    return () => clearInterval(interval)
  }, [entries.length])

  function formatTime(queuedAt: number): string {
    const elapsedSec = Math.max(0, Math.floor((now - queuedAt) / 1000))
    const mins = Math.floor(elapsedSec / 60)
      .toString()
      .padStart(2, '0')
    const secs = (elapsedSec % 60).toString().padStart(2, '0')
    return `${mins}:${secs}`
  }

  function handleDirectMatch(entry: QueueStateEntry) {
    setError(null)
    const gameTitle = getGameTitle(entry.gameId)

    // Guest enforcement guard
    if (!user && entry.stake > 0) {
      setError(
        t('lobby.guestWagerError', {
          defaultValue: 'Guests can play free. Sign in to join this match.',
        }),
      )
      return
    }

    // Balance check
    if (user && entry.stake > 0) {
      const userBalance = user.balances.coins
      if (userBalance < entry.stake) {
        setError(
          t('lobby.insufficientBalance', {
            currency: entry.currency,
            available: userBalance,
            required: entry.stake,
            defaultValue: `Insufficient ${entry.currency} balance (${userBalance} available, ${entry.stake} required).`,
          }),
        )
        return
      }
    }

    onFindOpponent(entry.gameId, gameTitle, entry.stake, entry.currency)
  }

  function handleChipClick(gameId: string, title: string, waitingCount: number) {
    setError(null)
    if (waitingCount > 0) {
      const stake = pickSwitchLobbyStake(entries, gameId, {
        isGuest: !user,
        availableCoins: user?.balances.coins ?? 0,
      })
      onFindOpponent(gameId, title, stake, 'COINS')
      return
    }
    if (onOpenCompetitions) {
      onOpenCompetitions(gameId, title)
    } else {
      onFindOpponent(gameId, title, 0, 'COINS')
    }
  }

  const isIdle = entries.length === 0
  const summaryItems = buildLobbyCountSummaryItems(counts, { includeZero: true })

  return (
    <section
      className={`ac-panel ac-lobby${isIdle ? ' ac-lobby--idle' : ''}`}
      aria-label={t('lobby.title', { defaultValue: 'Live Matchmaking Lobby' })}
      style={{
        padding: isIdle ? '12px 14px' : 'var(--space-5)',
        marginBottom: 'var(--space-4)',
        background: 'var(--color-surface)',
        border: '1px solid var(--color-border)',
        borderRadius: isIdle ? 'var(--radius-md)' : 'var(--radius-lg)',
        position: 'relative',
        overflow: 'hidden',
      }}
    >
      {/* Header Bar */}
      <div
        className="ac-lobby__header"
        style={{
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          flexWrap: 'wrap',
          gap: 'var(--space-2)',
          marginBottom: isIdle && !error ? 0 : 'var(--space-4)',
          userSelect: 'none',
        }}
      >
        <div className="ac-lobby__title-group" style={{ display: 'flex', alignItems: 'center', gap: isIdle ? '8px' : 'var(--space-3)', minWidth: 0 }}>
          <div
            className="ac-lobby__icon"
            style={{
              width: isIdle ? '24px' : '36px',
              height: isIdle ? '24px' : '36px',
              borderRadius: 'var(--radius-xs)',
              background: 'var(--color-primary-subtle)',
              border: '1px solid var(--color-primary-border)',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              fontSize: isIdle ? '12px' : '16px',
              color: 'var(--color-primary-hover)',
              flexShrink: 0,
            }}
          >
            ⚡
          </div>
          <div style={{ minWidth: 0 }}>
            <h2
              className="ac-lobby__title"
              style={{
                margin: 0,
                fontSize: isIdle ? 'var(--font-size-sm, 0.875rem)' : 'var(--font-size-lg, 1.25rem)',
                fontWeight: 'var(--font-weight-bold, 700)',
                color: 'var(--color-text)',
                letterSpacing: '-0.01em',
                whiteSpace: isIdle ? 'nowrap' : undefined,
                overflow: isIdle ? 'hidden' : undefined,
                textOverflow: isIdle ? 'ellipsis' : undefined,
              }}
            >
              {t('lobby.title', { defaultValue: 'Live Matchmaking Lobby' })}
            </h2>
            {!isIdle && (
              <p
                className="ac-lobby__subtitle"
                style={{
                  margin: '2px 0 0 0',
                  fontSize: 'var(--font-size-xs, 0.75rem)',
                  color: 'var(--color-text-muted)',
                }}
              >
                {t('lobby.subtitle', {
                  defaultValue: 'Real-time arena queue — click Match to instantly join and play',
                })}
              </p>
            )}
          </div>
        </div>

        <div
          style={{
            display: 'inline-flex',
            alignItems: 'center',
            gap: '6px',
            flexShrink: 0,
            background: totalWaiting > 0 ? 'rgba(16, 185, 129, 0.14)' : 'rgba(255, 255, 255, 0.04)',
            border: totalWaiting > 0 ? '1px solid rgba(16, 185, 129, 0.42)' : '1px solid var(--color-border)',
            color: totalWaiting > 0 ? 'var(--color-primary-hover)' : 'var(--color-text-muted)',
            padding: '3px 10px',
            borderRadius: 'var(--radius-full, 9999px)',
            fontSize: 'var(--font-size-xs, 0.75rem)',
            fontFamily: 'var(--font-mono)',
            fontVariantNumeric: 'tabular-nums',
            fontWeight: 'var(--font-weight-bold, 700)',
            whiteSpace: 'nowrap',
          }}
          data-testid="live-lobby-total-badge"
        >
          <span
            style={{
              display: 'inline-block',
              width: '8px',
              height: '8px',
              borderRadius: '50%',
              background: totalWaiting > 0 ? 'var(--color-primary)' : 'var(--color-text-muted)',
              boxShadow: totalWaiting > 0 ? '0 0 8px rgba(16, 185, 129, 0.75)' : 'none',
            }}
          />
          <span>
            {totalWaiting === 0
              ? t('lobby.noPlayersWaiting', { defaultValue: '0 players waiting' })
              : t('lobby.playersWaiting', {
                  count: totalWaiting,
                  defaultValue: `${totalWaiting} players waiting`,
                })}
          </span>
        </div>
      </div>

      {/* Live Per-Game Waiting Counts Strip (always visible so players self-route to populated games) */}
      <div
        className="ac-lobby-counts-bar"
        role="group"
        aria-label={t('lobby.liveCountsAria', { defaultValue: 'Live waiting counts per game' })}
        data-testid="live-lobby-counts-strip"
      >
        {summaryItems.map((item, idx) => (
          <button
            key={item.gameId}
            type="button"
            className={`ac-lobby-count-chip${item.isActive ? ' is-active' : ''}`}
            onClick={() => handleChipClick(item.gameId, item.title, item.waitingCount)}
            title={
              item.isActive
                ? t('lobby.waitingInGame', {
                    count: item.waitingCount,
                    game: item.title,
                    defaultValue: `${item.waitingCount} waiting in ${item.title}`,
                  })
                : item.title
            }
          >
            <span className="ac-lobby-count-chip__dot" aria-hidden="true" />
            <span className="ac-lobby-count-chip__num">{item.waitingCount}</span>
            <span>
              {idx === 0 && item.isActive
                ? t('lobby.waitingInGame', {
                    count: item.waitingCount,
                    game: item.title,
                    defaultValue: `${item.waitingCount} waiting in ${item.title}`,
                  }).replace(new RegExp(`^${item.waitingCount}\\s*`), '')
                : item.title}
            </span>
          </button>
        ))}
      </div>

      {/* Error / Alert Banner */}
      {error && (
        <div
          role="alert"
          style={{
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            gap: 'var(--space-3)',
            background: 'rgba(248, 113, 113, 0.12)',
            border: '1px solid rgba(248, 113, 113, 0.3)',
            color: 'var(--color-danger, #f87171)',
            padding: 'var(--space-3) var(--space-4)',
            borderRadius: 'var(--radius-md, 12px)',
            marginTop: 'var(--space-3)',
            marginBottom: 'var(--space-3)',
            fontSize: 'var(--font-size-sm, 0.875rem)',
          }}
        >
          <span>{error}</span>
          <button
            type="button"
            onClick={() => setError(null)}
            aria-label={t('common.close', { defaultValue: 'Close' })}
            style={{
              background: 'none',
              border: 'none',
              color: 'var(--color-danger, #f87171)',
              cursor: 'pointer',
              fontSize: '16px',
              lineHeight: 1,
              padding: '2px 6px',
            }}
          >
            ✕
          </button>
        </div>
      )}

      {/* Live Queue Cards */}
      {entries.length === 0 ? null : (
        <div
          style={{
            display: 'grid',
            gridTemplateColumns: 'repeat(auto-fill, minmax(320px, 1fr))',
            gap: 'var(--space-3)',
            marginTop: 'var(--space-4)',
          }}
        >
          {entries.map((entry) => {
            const isSelf = user?.id === entry.userId
            const gameTitle = getGameTitle(entry.gameId)

            return (
              <div
                key={entry.socketId}
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                  gap: 'var(--space-3)',
                  background: 'var(--color-surface-raised)',
                  border: isSelf ? '1px solid var(--color-primary-border)' : '1px solid var(--color-border)',
                  borderRadius: 'var(--radius-md, 12px)',
                  padding: 'var(--space-3) var(--space-4)',
                  transition: 'border-color var(--transition-fast, 120ms), box-shadow var(--transition-fast, 120ms)',
                  position: 'relative',
                }}
              >
                {/* Player & Game Info */}
                <div style={{ display: 'flex', alignItems: 'center', gap: 'var(--space-3)', minWidth: 0 }}>
                  <div
                    style={{
                      width: '40px',
                      height: '40px',
                      borderRadius: '50%',
                      background: isSelf
                        ? 'linear-gradient(135deg, #10b981 0%, #059669 100%)'
                        : 'linear-gradient(135deg, rgba(16, 185, 129, 0.28) 0%, rgba(56, 189, 248, 0.28) 100%)',
                      border: isSelf ? '2px solid var(--color-primary-hover)' : '1px solid var(--color-border)',
                      color: '#ffffff',
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'center',
                      fontWeight: 'var(--font-weight-bold, 700)',
                      fontSize: 'var(--font-size-sm, 0.875rem)',
                      flexShrink: 0,
                      userSelect: 'none',
                    }}
                  >
                    {entry.username ? entry.username.slice(0, 2).toUpperCase() : '??'}
                  </div>

                  <div style={{ minWidth: 0 }}>
                    <div
                      style={{
                        display: 'flex',
                        alignItems: 'center',
                        gap: '6px',
                        fontWeight: 'var(--font-weight-bold, 700)',
                        fontSize: 'var(--font-size-sm, 0.875rem)',
                        color: 'var(--color-text)',
                        overflow: 'hidden',
                        textOverflow: 'ellipsis',
                        whiteSpace: 'nowrap',
                      }}
                    >
                      <span style={{ overflow: 'hidden', textOverflow: 'ellipsis' }}>{entry.username}</span>
                      {typeof entry.rating === 'number' && (
                        <RatingBadge
                          rating={entry.rating}
                          tier={entry.ratingTier}
                          provisional={entry.ratingProvisional}
                          compact
                        />
                      )}
                      {isSelf && (
                        <span
                          style={{
                            fontSize: 'var(--font-size-xs, 0.75rem)',
                            color: 'var(--color-primary-hover)',
                            fontWeight: 'var(--font-weight-medium, 500)',
                            userSelect: 'none',
                          }}
                        >
                          {t('lobby.you', { defaultValue: '(You)' })}
                        </span>
                      )}
                    </div>

                    <div
                      style={{
                        display: 'flex',
                        alignItems: 'center',
                        gap: '6px',
                        fontSize: 'var(--font-size-xs, 0.75rem)',
                        color: 'var(--color-text-muted)',
                        marginTop: '2px',
                        userSelect: 'none',
                      }}
                    >
                      <span style={{ color: 'var(--color-text)', fontWeight: 'var(--font-weight-medium, 500)' }}>
                        {gameTitle}
                      </span>
                      <span>·</span>
                      <span style={{ fontFamily: 'var(--font-mono)', fontVariantNumeric: 'tabular-nums' }}>
                        {t('lobby.searching', { time: formatTime(entry.queuedAt) })}
                      </span>
                    </div>
                  </div>
                </div>

                {/* Stake Pill & Primary Action */}
                <div style={{ display: 'flex', alignItems: 'center', gap: 'var(--space-2)', flexShrink: 0 }}>
                  <span
                    style={{
                      padding: '3px 8px',
                      borderRadius: 'var(--radius-full, 9999px)',
                      fontSize: 'var(--font-size-xs, 0.75rem)',
                      fontFamily: 'var(--font-mono)',
                      fontVariantNumeric: 'tabular-nums',
                      fontWeight: 'var(--font-weight-bold, 700)',
                      userSelect: 'none',
                      background:
                        entry.stake === 0
                          ? 'rgba(148, 163, 184, 0.12)'
                          : entry.currency === 'COINS'
                          ? 'rgba(251, 191, 36, 0.12)'
                          : 'rgba(56, 189, 248, 0.12)',
                      border:
                        entry.stake === 0
                          ? '1px solid rgba(148, 163, 184, 0.25)'
                          : entry.currency === 'COINS'
                          ? '1px solid rgba(251, 191, 36, 0.25)'
                          : '1px solid rgba(56, 189, 248, 0.25)',
                      color:
                        entry.stake === 0
                          ? '#94a3b8'
                          : 'var(--color-secondary, #fbbf24)',
                    }}
                  >
                    {entry.stake === 0
                      ? t('lobby.freePlay', { defaultValue: 'Free Play' })
                      : `${entry.stake} ${t('common.coins', { defaultValue: 'Coins' })}`}
                  </span>

                  {!isSelf ? (
                    <button
                      type="button"
                      className="ac-btn ac-btn--primary"
                      style={{
                        padding: '4px 12px',
                        fontSize: 'var(--font-size-xs, 0.75rem)',
                        fontWeight: 'var(--font-weight-bold, 700)',
                        height: '30px',
                        userSelect: 'none',
                      }}
                      onClick={() => handleDirectMatch(entry)}
                    >
                      ▶ {t('lobby.matchBtn', { defaultValue: 'Match' })}
                    </button>
                  ) : (
                    <span
                      style={{
                        fontSize: 'var(--font-size-xs, 0.75rem)',
                        color: 'var(--color-primary-hover)',
                        fontWeight: 'var(--font-weight-medium, 500)',
                        padding: '4px 8px',
                        userSelect: 'none',
                      }}
                    >
                      {t('lobby.waitingOpponent', { defaultValue: 'Waiting…' })}
                    </span>
                  )}
                </div>
              </div>
            )
          })}
        </div>
      )}
    </section>
  )
}
