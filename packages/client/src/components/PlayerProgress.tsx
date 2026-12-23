import { useId, useRef } from 'react'
import type { PlayerProgressView } from '../lib/playerProgress'
import { getLibraryTitle } from '../lib/library'
import GameArtwork from './GameArtwork'
import { BoltIcon, CheckIcon, CloseIcon, PlayIcon, TrendingIcon, TrophyIcon } from './icons'
import '../styles/player-progress.css'

const weekdays = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday']

type Props = {
  progress: PlayerProgressView
  onPlay: () => void
  disabled: boolean
}

function daysLabel(count: number) {
  return `${count} ${count === 1 ? 'day' : 'days'}`
}

export default function PlayerProgress({ progress, onPlay, disabled }: Props) {
  const { game, dailyDone, streak, bestStreak, week, weekday, weeklyGoal, achievements, temporary } = progress
  const dialog = useRef<HTMLDialogElement>(null)
  const id = useId()
  const dialogId = `${id}-dialog`
  const title = getLibraryTitle(game)
  const activeDays = week.filter(Boolean).length
  const weekDone = activeDays >= weeklyGoal
  const nextAchievement = achievements.find(({ value, target }) => value < target)

  return (
    <>
      <section className="player-progress" aria-labelledby={`${id}-daily`}>
        <div className="player-progress__art"><GameArtwork gameId={game.id} thumbnailKey={game.thumbnail} /></div>
        <div className="player-progress__game">
          <h2 id={`${id}-daily`}>Daily challenge</h2>
          <p>{title}</p>
        </div>
        <span className="player-progress__streak">
          <BoltIcon size={14} /> {streak}-day streak
        </span>
        {dailyDone ? (
          <span className="player-progress__complete"><CheckIcon size={16} /> Complete</span>
        ) : (
          <button type="button" className="ac-btn ac-btn--primary player-progress__play"
            aria-label={`Play solo: ${title}`} disabled={disabled} onClick={onPlay}>
            <PlayIcon size={12} /> Play solo
          </button>
        )}
        <button type="button" className="ac-btn ac-btn--ghost player-progress__details"
          aria-label="View progress" aria-haspopup="dialog" aria-controls={dialogId}
          onClick={event => {
            event.currentTarget.focus()
            dialog.current?.showModal()
          }}>
          <TrendingIcon size={18} /> <span>Progress</span>
        </button>
      </section>
      <dialog
        ref={dialog}
        id={dialogId}
        className="player-progress-dialog"
        aria-labelledby={`${id}-progress`}
        onClick={event => {
          if (event.target !== event.currentTarget) return
          const { left, right, top, bottom } = event.currentTarget.getBoundingClientRect()
          if (event.clientX < left || event.clientX > right || event.clientY < top || event.clientY > bottom) {
            event.currentTarget.close()
          }
        }}
      >
        <div className="player-progress-dialog__content">
          <header className="player-progress-dialog__header">
            <h2 id={`${id}-progress`}>Your progress</h2>
            <button type="button" className="ac-btn ac-btn--ghost player-progress-dialog__close"
              aria-label="Close progress" onClick={() => dialog.current?.close()}>
              <CloseIcon size={18} />
            </button>
          </header>
          <section className="player-progress-dialog__section player-progress-dialog__daily" aria-labelledby={`${id}-goal`}>
            <div>
              <h3 id={`${id}-goal`}>Daily challenge</h3>
              {dailyDone ? (
                <p className="player-progress__complete"><CheckIcon size={14} /> {title} complete</p>
              ) : (
                <p>Finish a game of <strong>{title}</strong> today.</p>
              )}
            </div>
            <button type="button" className="ac-btn ac-btn--primary player-progress__play" disabled={disabled}
              onClick={() => {
                dialog.current?.close()
                onPlay()
              }}>
              <PlayIcon size={12} /> {dailyDone ? 'Replay solo' : 'Play solo'}
            </button>
          </section>
          <section className="player-progress-dialog__section" aria-labelledby={`${id}-week`}>
            <h3 id={`${id}-week`}>This week</h3>
            <p>{weekDone ? `Weekly goal reached with ${daysLabel(activeDays)} active.` : `${activeDays} of ${weeklyGoal} active days`}</p>
            <ul className="player-progress-dialog__week" aria-label="Activity by day" role="list">
              {weekdays.map((day, index) => {
                const active = week[index]
                const today = index === weekday
                return (
                  <li key={day} data-active={active} aria-current={today ? 'date' : undefined}>
                    <span className="player-progress-dialog__sr">{day}, {active ? 'active' : index > weekday ? 'upcoming' : 'no completed games'}</span>
                    <span className="player-progress-dialog__day" aria-hidden="true">
                      {active && <CheckIcon size={14} />}
                    </span>
                    <span aria-hidden="true">{day.slice(0, 3)}</span>
                  </li>
                )
              })}
            </ul>
          </section>
          <section className="player-progress-dialog__section" aria-labelledby={`${id}-streaks`}>
            <h3 id={`${id}-streaks`}>Active-day streak</h3>
            <dl className="player-progress-dialog__streaks">
              <div><dt>Current</dt><dd>{daysLabel(streak)}</dd></div>
              <div><dt>Best</dt><dd>{daysLabel(bestStreak)}</dd></div>
            </dl>
            {bestStreak === 0 && <p>Finish your first game to start a streak.</p>}
          </section>
          <section className="player-progress-dialog__section" aria-labelledby={`${id}-achievements`}>
            <h3 id={`${id}-achievements`}><TrophyIcon size={17} /> Achievements</h3>
            <ul className="player-progress-dialog__achievements" role="list">
              {achievements.map(({ id: achievementId, title: label, description, value, target }) => {
                const complete = value >= target
                const next = nextAchievement?.id === achievementId
                return (
                  <li key={achievementId}>
                    <div className="player-progress-dialog__achievement">
                      <strong>{label}</strong>
                      {complete ? (
                        <span className="player-progress__complete"><CheckIcon size={14} /> Earned</span>
                      ) : <span className="player-progress-dialog__count">{value} / {target}</span>}
                    </div>
                    <p>{description}</p>
                    {next && <progress aria-label={`Progress toward ${label}`} value={value} max={target} />}
                  </li>
                )
              })}
            </ul>
          </section>
          <footer className="player-progress-dialog__section player-progress-dialog__note">
            <p>Completed solo and casual 1v1 games count. Days change at local midnight.</p>
            <p>{temporary ? 'Browser storage is unavailable. Progress is saved for this tab only.' : 'Progress is saved in this browser.'}</p>
          </footer>
        </div>
      </dialog>
    </>
  )
}
