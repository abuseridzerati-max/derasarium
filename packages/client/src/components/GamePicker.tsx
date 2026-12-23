import { useEffect, useRef } from 'react'
import { useTranslation } from 'react-i18next'
import { GAME_MANIFESTS } from '@derasarium/shared'
import { getLibraryTitle, selectLibraryGames } from '../lib/library'
import { CloseIcon, ChevronRightIcon } from './icons'
import GameArtwork from './GameArtwork'

type Props = {
  preferred?: string[]
  mode: 'practice' | 'challenge'
  onPick: (id: string, title: string) => void
  onClose: () => void
}

export default function GamePicker({ mode, onPick, onClose, preferred = [] }: Props) {
  const { t } = useTranslation()
  const dialog = useRef<HTMLDialogElement>(null)
  const order = new Set(preferred)
  const games = selectLibraryGames(GAME_MANIFESTS)
  const ordered = [
    ...selectLibraryGames(games, { category: 'recent', recent: [...order] }),
    ...games.filter(game => !order.has(game.id)),
  ]
  const solo = mode === 'practice'
  useEffect(() => {
    const el = dialog.current!
    el.showModal()
    return () => el.close()
  }, [])

  return (
    <dialog ref={dialog} className="arcade-picker" aria-labelledby="picker-title"
      onCancel={onClose} onClick={e => { if (e.target === e.currentTarget) onClose() }}>
      <div>
        <header>
          <button className="ac-btn ac-btn--ghost" aria-label={t('common.close')} onClick={onClose}>
            <CloseIcon size={18} />
          </button>
          <h2 id="picker-title">{t(solo ? 'home.choosePractice' : 'home.chooseChallenge')}</h2>
          <p>{t(solo ? 'home.practiceHint' : 'home.inviteHint')}</p>
        </header>
        <div className="arcade-picker__games">
          {ordered.map(game => (
            <button key={game.id} onClick={() => onPick(game.id, game.title)}>
              <GameArtwork gameId={game.id} />
              <span>{getLibraryTitle(game)}</span>
              <ChevronRightIcon size={16} />
            </button>
          ))}
        </div>
      </div>
    </dialog>
  )
}
