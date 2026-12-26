import { useId, useState, type KeyboardEvent } from 'react'
import type { IntelligenceDay } from '../../../shared/src/intelligence'
import { count, percent, shortDay } from './IntelligenceFormatting'

export function Growth({ current, previous }: { current: number | null; previous: number | null }) {
  if (current === null || previous === null) return <small>Comparison unavailable</small>
  const difference = current - previous
  if (!previous) return <small>{difference ? 'New activity vs previous period' : 'No change vs previous period'}</small>
  return <small className={difference > 0 ? 'intelligence-gain' : undefined}>
    {difference > 0 ? '+' : ''}{percent.format(difference / previous)} vs previous period
  </small>
}

const chartLabels = {
  activePlayers: 'Active players',
  registrations: 'Registrations',
  matches: 'Resolved matches',
}

type SeriesKey = keyof typeof chartLabels
type ChartProps = {
  days: IntelligenceDay[]
  previousDays: IntelligenceDay[]
  coverage: Record<SeriesKey, string | null>
  showRegistrations?: boolean
}

function supported(day: string, coverage: string | null): boolean {
  return coverage !== null && day >= coverage.slice(0, 10)
}

export function ActivityChart({ days, previousDays, coverage, showRegistrations = false }: ChartProps) {
  const [metric, setMetric] = useState<SeriesKey>('activePlayers')
  const [position, setPosition] = useState<number | null>(null)
  const titleId = useId()
  const positionIndex = Math.min(position ?? days.length - 1, days.length - 1)
  const active = days[positionIndex]
  const previous = previousDays[positionIndex]
  const source = coverage[metric]
  const maximum = Math.max(1, ...days.map(day => day[metric]), ...previousDays.map(day => day[metric]))

  const handleKey = (event: KeyboardEvent<HTMLButtonElement>) => {
    let next = positionIndex
    if (event.key === 'ArrowLeft') next -= 1
    else if (event.key === 'ArrowRight') next += 1
    else if (event.key === 'Home') next = 0
    else if (event.key === 'End') next = days.length - 1
    else return
    event.preventDefault()
    next = Math.min(days.length - 1, Math.max(0, next))
    setPosition(next)
    event.currentTarget.parentElement?.querySelector<HTMLButtonElement>(`button[data-day-index="${next}"]`)?.focus()
  }

  return <section className="intelligence-panel" aria-labelledby={titleId}>
    <div className="intelligence-panel-heading">
      <h2 id={titleId}>Activity trend</h2>
      <fieldset className="intelligence-chart-options">
        <legend className="intelligence-sr">Activity trend metric</legend>
        {(Object.keys(chartLabels) as SeriesKey[]).filter(key => showRegistrations || key !== 'registrations').map(key =>
          <label key={key}><input type="radio" name={titleId} checked={metric === key} onChange={() => setMetric(key)} />
            <span>{chartLabels[key]}</span>
          </label>,
        )}
      </fieldset>
    </div>
    {source && days.some(day => supported(day.day, source)) ? <>
      <div className="intelligence-chart-key">
        <span>Selected period</span><span>Previous period</span>
      </div>
      {active && previous && <div className="intelligence-chart-reading" aria-live="polite">
        <strong>{shortDay(active.day)}</strong> {count(supported(active.day, source) ? active[metric] : null)}
        <span>{shortDay(previous.day)} · {count(supported(previous.day, source) ? previous[metric] : null)}</span>
      </div>}
      <div className="intelligence-chart" aria-label={`${chartLabels[metric]} by day. Use left and right arrows to explore.`}>
        {days.map((day, index) => {
          const past = previousDays[index]
          const currentValue = supported(day.day, source) ? day[metric] : null
          const previousValue = past && supported(past.day, source) ? past[metric] : null
          return <button
            key={day.day}
            type="button"
            data-day-index={index}
            tabIndex={positionIndex === index ? 0 : -1}
            aria-pressed={positionIndex === index}
            aria-label={`${shortDay(day.day)} ${count(currentValue)}. Previous ${count(previousValue)}.`}
            title={`${shortDay(day.day)} · ${count(currentValue)} | ${count(previousValue)} previous`}
            onKeyDown={handleKey}
            onFocus={() => setPosition(index)}
            onClick={() => setPosition(index)}
          >
            <span aria-hidden="true" style={{ height: currentValue === null ? '0' : `max(2px, ${currentValue / maximum * 100}%)` }} />
            <span aria-hidden="true" style={{ height: previousValue === null ? '0' : `max(2px, ${previousValue / maximum * 100}%)` }} />
          </button>
        })}
      </div>
      <div className="intelligence-chart-axis" aria-hidden="true"><span>{shortDay(days[0].day)}</span><span>{shortDay(days[days.length - 1].day)}</span></div>
    </> : <p className="intelligence-empty">No records for this metric have been collected yet.</p>}
  </section>
}

export function Metric({ title, value, detail, current, previous }: {
  title: string
  value: string
  detail?: string
  current?: number | null
  previous?: number | null
}) {
  return <div className="intelligence-metric">
    <span>{title}</span><strong>{value}</strong>
    {current !== undefined && previous !== undefined && <Growth current={current} previous={previous} />}
    {detail && <small>{detail}</small>}
  </div>
}


