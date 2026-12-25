import { useMemo, useState, type FormEvent } from 'react'
import { useTranslation } from 'react-i18next'
import {
  getCertifiedGameManifests,
  getGameTitle,
  PRIVATE_TOURNAMENT_ENTRY_PRESETS,
  PRIVATE_TOURNAMENT_MAX_ENTRY_COINS,
  PRIVATE_TOURNAMENT_MIN_ENTRY_COINS,
  PRIVATE_TOURNAMENT_TITLE_MAX_LENGTH,
  TOURNAMENT_CAPACITIES,
  validatePrivateTournamentInput,
  type PrivateTournamentView,
  type TournamentCapacity,
} from '@derasarium/shared'
import { useAuth } from '../auth/AuthContext'
import { apiFetch, ApiError } from '../lib/api'
import { CompetitionDialog } from './CompetitionUI'

type CreatePrivateTournamentModalProps = {
  defaultGameId?: string
  onClose: () => void
  onCreated: (inviteCode: string) => void
}

export default function CreatePrivateTournamentModal({
  defaultGameId,
  onClose,
  onCreated,
}: CreatePrivateTournamentModalProps) {
  const { t } = useTranslation()
  const { user, refreshUser } = useAuth()
  const certifiedGames = useMemo(() => getCertifiedGameManifests(), [])

  const initialGame =
    defaultGameId && certifiedGames.some((g) => g.id === defaultGameId)
      ? defaultGameId
      : (certifiedGames[0]?.id ?? 'prism-drop')

  const [gameId, setGameId] = useState(initialGame)
  const [title, setTitle] = useState('')
  const [capacity, setCapacity] = useState<TournamentCapacity>(4)
  const [entryCoinsInput, setEntryCoinsInput] = useState('50')
  const [submitting, setSubmitting] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const parsedEntry =
    entryCoinsInput.trim() === ''
      ? 0
      : /^\d+$/.test(entryCoinsInput.trim())
        ? Number.parseInt(entryCoinsInput.trim(), 10)
        : Number.NaN

  const entryValid =
    Number.isSafeInteger(parsedEntry) &&
    parsedEntry >= PRIVATE_TOURNAMENT_MIN_ENTRY_COINS &&
    parsedEntry <= PRIVATE_TOURNAMENT_MAX_ENTRY_COINS

  const prizePool = entryValid ? parsedEntry * capacity : 0
  const availableCoins = user?.balances.coins ?? 0
  const insufficientCoins = Boolean(user && entryValid && parsedEntry > availableCoins)
  const selectedGameTitle = getGameTitle(gameId)

  async function handleSubmit(e: FormEvent) {
    e.preventDefault()
    setError(null)

    if (!entryValid) {
      setError(
        `Entry fee must be a whole number between ${PRIVATE_TOURNAMENT_MIN_ENTRY_COINS} and ${PRIVATE_TOURNAMENT_MAX_ENTRY_COINS.toLocaleString()} Coins.`,
      )
      return
    }

    const check = validatePrivateTournamentInput({
      gameId,
      participantCapacity: capacity,
      entryFeeCoins: parsedEntry,
      ...(title.trim().length > 0 ? { title } : {}),
    })
    if (!check.valid) {
      setError(check.error)
      return
    }

    if (insufficientCoins) {
      setError(
        t('competition.private.insufficientCoins', {
          required: parsedEntry.toLocaleString(),
          available: availableCoins.toLocaleString(),
        }),
      )
      return
    }

    setSubmitting(true)
    try {
      const res = await apiFetch<{ tournament: PrivateTournamentView; availableCoins: number }>(
        '/api/competitions/private',
        {
          method: 'POST',
          body: JSON.stringify({
            gameId: check.value.gameId,
            participantCapacity: check.value.participantCapacity,
            entryFeeCoins: check.value.entryFeeCoins,
            ...(title.trim().length > 0 ? { title: check.value.title } : {}),
          }),
        },
      )
      sessionStorage.setItem(`authority:${res.tournament.templateId}`, res.tournament.instanceId)
      await refreshUser()
      onCreated(res.tournament.inviteCode)
    } catch (err) {
      setError(err instanceof ApiError ? err.message : t('competition.errors.unavailable'))
    } finally {
      setSubmitting(false)
    }
  }

  return (
    <CompetitionDialog title={t('competition.private.modalTitle')} onClose={onClose}>
      <p className="private-tourn-subtitle">{t('competition.private.modalSubtitle')}</p>

      <form className="private-tourn-form" onSubmit={handleSubmit}>
        <div className="private-tourn-field">
          <label htmlFor="private-tourn-game">{t('competition.private.gameLabel')}</label>
          <select
            id="private-tourn-game"
            className="private-tourn-input"
            value={gameId}
            onChange={(e) => setGameId(e.target.value)}
            disabled={submitting}
          >
            {certifiedGames.map((g) => (
              <option key={g.id} value={g.id}>
                {g.title}
              </option>
            ))}
          </select>
          <p className="private-tourn-subtitle">{t(`competition.officialRules.${gameId}`)} {t('competition.replayRule')}</p>
        </div>

        <div className="private-tourn-field">
          <div className="private-tourn-field__head">
            <label htmlFor="private-tourn-title">{t('competition.private.titleLabel')}</label>
            <span className="private-tourn-mono">
              {title.length}/{PRIVATE_TOURNAMENT_TITLE_MAX_LENGTH}
            </span>
          </div>
          <input
            id="private-tourn-title"
            type="text"
            className="private-tourn-input"
            maxLength={PRIVATE_TOURNAMENT_TITLE_MAX_LENGTH}
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            placeholder={t('competition.private.titlePlaceholder', { game: selectedGameTitle })}
            disabled={submitting}
          />
        </div>

        <div className="private-tourn-field">
          <span className="private-tourn-label">{t('competition.private.capacityLabel')}</span>
          <div className="private-tourn-pill-grid" role="group" aria-label={t('competition.private.capacityLabel')}>
            {TOURNAMENT_CAPACITIES.map((size) => (
              <button
                key={size}
                type="button"
                className={`private-tourn-pill${capacity === size ? ' is-active' : ''}`}
                aria-pressed={capacity === size}
                onClick={() => setCapacity(size)}
                disabled={submitting}
              >
                {t('competition.private.playersCount', { count: size })}
              </button>
            ))}
          </div>
        </div>

        <div className="private-tourn-field">
          <span className="private-tourn-label">{t('competition.private.entryLabel')}</span>
          <div className="private-tourn-presets" role="group" aria-label={t('competition.private.entryLabel')}>
            {PRIVATE_TOURNAMENT_ENTRY_PRESETS.map((preset) => (
              <button
                key={preset}
                type="button"
                className={`private-tourn-pill private-tourn-mono${parsedEntry === preset ? ' is-active' : ''}`}
                aria-pressed={parsedEntry === preset}
                onClick={() => setEntryCoinsInput(String(preset))}
                disabled={submitting}
              >
                {preset === 0 ? t('competition.private.freePreset') : `${preset.toLocaleString()}`}
              </button>
            ))}
          </div>

          <label htmlFor="private-tourn-entry" className="private-tourn-custom-label">
            {t('competition.private.customEntryLabel')}
          </label>
          <input
            id="private-tourn-entry"
            type="number"
            inputMode="numeric"
            min={PRIVATE_TOURNAMENT_MIN_ENTRY_COINS}
            max={PRIVATE_TOURNAMENT_MAX_ENTRY_COINS}
            step={1}
            className="private-tourn-input private-tourn-mono"
            value={entryCoinsInput}
            onChange={(e) => setEntryCoinsInput(e.target.value)}
            disabled={submitting}
          />
        </div>

        <div className="private-tourn-summary">
          <div className="private-tourn-summary__row">
            <span>{t('competition.private.summaryEntry')}</span>
            <strong className="private-tourn-mono">
              {entryValid
                ? parsedEntry === 0
                  ? t('competition.free')
                  : `${parsedEntry.toLocaleString()} COINS`
                : '—'}
            </strong>
          </div>
          <div className="private-tourn-summary__row is-prize">
            <span>{t('competition.private.summaryPrize')}</span>
            <strong className="private-tourn-mono">
              {entryValid ? `${prizePool.toLocaleString()} COINS` : '—'}
            </strong>
          </div>
          <div className="private-tourn-summary__row is-muted">
            <span>{t('competition.private.summaryBalance')}</span>
            <span className="private-tourn-mono">{availableCoins.toLocaleString()} COINS</span>
          </div>
          <p className="private-tourn-summary__fee">{t('competition.private.summaryFee')}</p>
        </div>

        {insufficientCoins && (
          <p role="alert" className="competition-feedback">
            {t('competition.private.insufficientCoins', {
              required: parsedEntry.toLocaleString(),
              available: availableCoins.toLocaleString(),
            })}
          </p>
        )}

        {error && !insufficientCoins && (
          <p role="alert" className="competition-feedback">
            {error}
          </p>
        )}

        <div className="competition-dialog-actions">
          <button type="button" className="ac-btn ac-btn--ghost" onClick={onClose} disabled={submitting}>
            {t('common.cancel', { defaultValue: 'Cancel' })}
          </button>
          <button
            type="submit"
            className="ac-btn ac-btn--primary"
            disabled={submitting || !entryValid || insufficientCoins}
          >
            {submitting ? t('competition.private.creating') : t('competition.private.createSubmit')}
          </button>
        </div>
      </form>
    </CompetitionDialog>
  )
}
