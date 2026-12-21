import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { getGameTitle, type QueueStateEntry } from '@derasarium/shared'
import { useAuth } from '../auth/AuthContext'
import { buildLobbyCountSummaryItems, pickSwitchLobbyStake } from '../matchmaking/lobbyState'
import { useLobbyCounts } from '../matchmaking/useLobbyCounts'
import { BoltIcon, CloseIcon, PlayIcon } from './icons'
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
      className={`ac-panel ac-lobby${isIdle ? ' ac-lobby--idle' : ''}${error ? ' has-error' : ''}`}
      aria-label={t('lobby.title', { defaultValue: 'Live Matchmaking Lobby' })}
    >
      {/* Header Bar */}
      <div className="ac-lobby__header">
        <div className="ac-lobby__title-group">
          <div className="ac-lobby__icon" aria-hidden="true">
            <BoltIcon size={isIdle ? 13 : 16} />
          </div>
          <div className="ac-lobby__heading-copy">
            <h2 className="ac-lobby__title">
              {t('lobby.title', { defaultValue: 'Live Matchmaking Lobby' })}
            </h2>
            {!isIdle && (
              <p className="ac-lobby__subtitle">
                {t('lobby.subtitle', {
                  defaultValue: 'Real-time arena queue — click Match to instantly join and play',
                })}
              </p>
            )}
          </div>
        </div>

        <div
          className={`ac-lobby__total-badge${totalWaiting > 0 ? ' is-active' : ''}`}
          data-testid="live-lobby-total-badge"
        >
          <span
            className={`ac-live-dot${totalWaiting > 0 ? ' ac-live-dot--pulse' : ' ac-live-dot--idle'}`}
            aria-hidden="true"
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
        <div role="alert" className="ac-lobby__error">
          <span>{error}</span>
          <button
            type="button"
            className="ac-lobby__error-close"
            onClick={() => setError(null)}
            aria-label={t('common.close', { defaultValue: 'Close' })}
          >
            <CloseIcon size={14} />
          </button>
        </div>
      )}

      {/* Live Queue Entries */}
      {entries.length === 0 ? null : (
        <div className="ac-lobby__grid">
          {entries.map((entry) => {
            const isSelf = user?.id === entry.userId
            const gameTitle = getGameTitle(entry.gameId)

            return (
              <div
                key={entry.socketId}
                className={`ac-lobby__entry${isSelf ? ' ac-lobby__entry--self' : ''}`}
              >
                {/* Player & Game Info */}
                <div className="ac-lobby__player">
                  <div className={`ac-lobby__avatar${isSelf ? ' ac-lobby__avatar--self' : ''}`}>
                    {entry.username ? entry.username.slice(0, 2).toUpperCase() : '??'}
                  </div>

                  <div className="ac-lobby__identity">
                    <div className="ac-lobby__name-row">
                      <span className="ac-lobby__name">{entry.username}</span>
                      {typeof entry.rating === 'number' && (
                        <RatingBadge
                          rating={entry.rating}
                          tier={entry.ratingTier}
                          provisional={entry.ratingProvisional}
                          compact
                        />
                      )}
                      {isSelf && (
                        <span className="ac-lobby__you">
                          {t('lobby.you', { defaultValue: '(You)' })}
                        </span>
                      )}
                    </div>

                    <div className="ac-lobby__meta">
                      <span className="ac-lobby__game">{gameTitle}</span>
                      <span>·</span>
                      <span className="ac-lobby__timer">
                        {t('lobby.searching', { time: formatTime(entry.queuedAt) })}
                      </span>
                    </div>
                  </div>
                </div>

                {/* Stake Pill & Primary Action */}
                <div className="ac-lobby__right">
                  <span
                    className={`ac-lobby__stake${entry.stake > 0 ? ' ac-lobby__stake--coins' : ''}`}
                  >
                    {entry.stake === 0
                      ? t('lobby.freePlay', { defaultValue: 'Free Play' })
                      : `${entry.stake} ${t('common.coins', { defaultValue: 'Coins' })}`}
                  </span>

                  {!isSelf ? (
                    <button
                      type="button"
                      className="ac-btn ac-btn--primary ac-lobby__match-btn"
                      onClick={() => handleDirectMatch(entry)}
                    >
                      <PlayIcon size={11} />
                      <span>{t('lobby.matchBtn', { defaultValue: 'Match' })}</span>
                    </button>
                  ) : (
                    <span className="ac-lobby__waiting-text">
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
