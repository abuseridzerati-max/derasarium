import { useEffect, useRef, useState, type FormEvent } from 'react'
import {
  INTELLIGENCE_RETENTION_DAYS,
  MAX_INTELLIGENCE_DAYS,
  type IntelligenceDay,
  type IntelligenceGame,
  type IntelligenceRate,
  type IntelligenceRatingDistribution,
  type IntelligenceReport,
} from '../../../shared/src/intelligence'
import { apiFetch, ApiError } from '../lib/api'
import { ActivityChart, Growth, Metric } from './IntelligenceCharts'
import { count, rateSample, rateValue, retentionAdvice, shortDay } from './IntelligenceFormatting'
import './intelligence.css'

const DAY = 86_400_000
const REPORT_PATH = '/api/admin/intelligence'
type Range = { start: string; end: string }

function lastDays(days: number): Range {
  const today = Date.parse(new Date().toISOString().slice(0, 10))
  return {
    start: new Date(today - days * DAY).toISOString().slice(0, 10),
    end: new Date(today - DAY).toISOString().slice(0, 10),
  }
}

function getInitialRange(): Range {
  const params = new URLSearchParams(window.location.search)
  const start = params.get('from')
  const end = params.get('through')
  return start && end ? { start, end } : lastDays(30)
}

function updateBookmark(entries: Record<string, string>) {
  const url = new URL(window.location.href)
  for (const [key, value] of Object.entries(entries)) {
    if (value) url.searchParams.set(key, value)
    else url.searchParams.delete(key)
  }
  window.history.replaceState(window.history.state, '', url)
}

function dataThrough(coverage: string | null, end: string, value: number): number | null {
  return coverage && coverage.slice(0, 10) <= end ? value : null
}

function fullCoverage(coverage: string | null, start: string, value: number): number | null {
  return coverage && coverage.slice(0, 10) <= start ? value : null
}

function rollingStart(end: string, days: number): string {
  return new Date(Date.parse(end) - (days - 1) * DAY).toISOString().slice(0, 10)
}

function completeGameDays(days: IntelligenceDay[], start: string, end: string): IntelligenceDay[] {
  const observed = new Map(days.map(day => [day.day, day]))
  const series: IntelligenceDay[] = []
  for (let current = Date.parse(start); current <= Date.parse(end); current += DAY) {
    const day = new Date(current).toISOString().slice(0, 10)
    series.push(observed.get(day) ?? { day, activePlayers: 0, matches: 0, registrations: 0 })
  }
  return series
}

function rateDifference(current: IntelligenceRate, previous: IntelligenceRate): string {
  if (!current.sample || !previous.sample) return 'Unavailable'
  const change = (current.successes / current.sample - previous.successes / previous.sample) * 100
  return `${change > 0 ? '+' : ''}${change.toFixed(1)} pp`
}

function RetentionTable({ current, previous }: {
  current: IntelligenceGame['current']['retention']
  previous: IntelligenceGame['previous']['retention']
}) {
  return <div className="intelligence-table-wrap" tabIndex={0} role="region" aria-label="Retention comparison">
    <table className="intelligence-table">
      <thead><tr><th scope="col">Return day</th><th scope="col">Selected period</th><th scope="col">Previous period</th><th scope="col">Change</th></tr></thead>
      <tbody>{INTELLIGENCE_RETENTION_DAYS.map(day => <tr key={day}>
        <th scope="row">Day {day}</th>
        <td>{rateValue(current[day])}<small>{rateSample(current[day])}</small></td>
        <td>{rateValue(previous[day])}<small>{rateSample(previous[day])}</small></td>
        <td>{rateDifference(current[day], previous[day])}</td>
      </tr>)}</tbody>
    </table>
  </div>
}

function Overview({ report, navigate }: { report: IntelligenceReport; navigate: (tab: string) => void }) {
  const { platform, previousPlatform, period, coverage } = report
  const coverageMap = { activePlayers: coverage.activity, registrations: coverage.registrations, matches: coverage.matches }
  const popular = report.games.filter(game => game.current.players > 0).sort((left, right) => right.current.players - left.current.players).slice(0, 5)
  const top = popular[0]?.current.players ?? 1
  const onlineTime = new Date(report.online.observedAt).toLocaleTimeString('en', { hour: '2-digit', minute: '2-digit' })
  const periodKpis = [
    { title: 'New registrations', key: 'registrations', source: coverage.registrations },
    { title: 'Resolved matches', key: 'matches', source: coverage.matches },
  ] as const

  return <>
    <div className="intelligence-metric-grid">
      <Metric title="Online players" value={count(report.online.players)} detail={`Server snapshot at ${onlineTime}`} />
      {([
        ['Daily active', 'daily', 1],
        ['Weekly active', 'weekly', 7],
        ['Monthly active', 'monthly', 30],
      ] as const).map(([title, key, days]) => <Metric
        key={key} title={title}
        value={count(fullCoverage(coverage.activity, rollingStart(period.end, days), platform[key]))}
        current={fullCoverage(coverage.activity, rollingStart(period.end, days), platform[key])}
        previous={fullCoverage(coverage.activity, rollingStart(period.comparisonEnd, days), previousPlatform[key])}
        detail={`${days}-day window through ${shortDay(period.end)}`}
      />)}
      {periodKpis.map(({ title, key, source }) => <Metric
        key={key} title={title} value={count(dataThrough(source, period.end, platform[key]))}
        current={fullCoverage(source, period.start, platform[key])} previous={fullCoverage(source, period.comparisonStart, previousPlatform[key])}
      />)}
      <Metric title="Tournament players" value={count(platform.tournamentPlayers)} detail={`${count(platform.tournamentEntries)} entries in filled Coins brackets`}
        current={platform.tournamentPlayers} previous={previousPlatform.tournamentPlayers} />
      <Metric title="Returning active players" value={platform.uniquePlayers ? rateValue({ successes: platform.returningPlayers, sample: platform.uniquePlayers }) : 'Unavailable'}
        detail={platform.uniquePlayers ? `${count(platform.returningPlayers)} of ${count(platform.uniquePlayers)} active accounts` : 'No active accounts in this period'} />
    </div>
    <div className="intelligence-dashboard-grid">
      <ActivityChart days={report.days} previousDays={report.previousDays} coverage={coverageMap} showRegistrations />
      <section className="intelligence-panel">
        <div className="intelligence-panel-heading">
          <h2>Most played games</h2>
          <button className="intelligence-button" type="button" onClick={() => navigate('games')}>Compare games</button>
        </div>
        {popular.length ? <>
          <p className="intelligence-muted">Distinct registered players with a recorded result.</p>
          <ul className="intelligence-ranking">{popular.map(game => <li key={game.id}>
            <div><span>{game.title}</span><strong>{count(game.current.players)}</strong></div>
            <div className="intelligence-meter" aria-hidden="true"><span style={{ width: `${game.current.players / top * 100}%` }} /></div>
          </li>)}</ul>
        </> : <p className="intelligence-empty">No recorded players in this period.</p>}
      </section>
      <section className="intelligence-panel">
        <h2>Registration retention</h2>
        <p className="intelligence-muted">Registered accounts that returned or recorded a match on that UTC day. Cohorts use an equal follow-up window.</p>
        <RetentionTable current={platform.retention} previous={previousPlatform.retention} />
      </section>
    </div>
  </>
}

function Ratings({ gameId }: { gameId: string }) {
  const [data, setData] = useState<IntelligenceRatingDistribution | null>(null)
  const [error, setError] = useState(false)
  const [attempt, setAttempt] = useState(0)

  useEffect(() => {
    const controller = new AbortController()
    void apiFetch<IntelligenceRatingDistribution>(`${REPORT_PATH}/ratings/${encodeURIComponent(gameId)}`, { signal: controller.signal })
      .then(result => { if (!controller.signal.aborted) setData(result) })
      .catch(() => { if (!controller.signal.aborted) setError(true) })
    return () => controller.abort()
  }, [gameId, attempt])

  const sample = data?.bands.reduce((total, band) => total + band.players, 0)
  const highest = Math.max(1, ...(data?.bands.map(band => band.players) ?? []))

  return <section className="intelligence-panel">
    <h2>Rating distribution</h2>
    {error ? <div role="alert">
      <p>Rating distribution is temporarily unavailable.</p>
      <button type="button" className="intelligence-button" onClick={() => { setError(false); setAttempt(value => value + 1) }}>Try again</button>
    </div> : !data ? <p role="status" className="intelligence-empty">Loading ratings…</p> : sample ? <>
      <p className="intelligence-muted">Current ratings for {count(sample)} players with at least one rated game.</p>
      <ul className="intelligence-ranking">{data.bands.map(band => <li key={band.label}>
        <div><span>{band.label}</span><strong>{count(band.players)}</strong></div>
        <div className="intelligence-meter" aria-hidden="true"><span style={{ width: `${band.players / highest * 100}%` }} /></div>
      </li>)}</ul>
    </> : <p className="intelligence-empty">No rated players yet.</p>}
  </section>
}

function MeasuredGame({ game, report }: { game: IntelligenceGame; report: IntelligenceReport }) {
  const { current, previous } = game
  const { coverage, period } = report
  const metrics = [
    ['Completion', current.completion],
    ['Abandonment', current.abandonment],
    ['Disconnects', current.disconnects],
    ['Forfeits', current.forfeits],
    ['Rematch share', current.rematches],
    ['Tournament fill', current.tournamentFill],
  ] as const
  const duration = current.duration.seconds === null ? 'Unavailable' : `${(current.duration.seconds / 60).toFixed(1)} min`
  return <>
    <div className="intelligence-metric-grid">
      <Metric title="Recorded players" value={count(dataThrough(coverage.gameActivity, period.end, current.players))}
        current={fullCoverage(coverage.gameActivity, period.start, current.players)}
        previous={fullCoverage(coverage.gameActivity, period.comparisonStart, previous.players)} />
      <Metric title="First recorded play" value={count(dataThrough(coverage.gameActivity, period.end, current.firstTimePlayers))} />
      <Metric title="Returning players" value={count(dataThrough(coverage.gameActivity, period.end, current.returningPlayers))} />
      <Metric title="Resolved matches" value={count(dataThrough(coverage.matches, period.end, current.matches))} />
      <Metric title="Matches per player" value={current.players ? (current.recordedPlayerMatches / current.players).toFixed(1) : 'Unavailable'}
        detail="Recorded results per active player" />
      <Metric title="Average match duration" value={duration} detail={current.duration.sample ? `${count(current.duration.sample)} completed matches with timestamps` : 'No eligible timed matches'} />
    </div>
    <div className="intelligence-dashboard-grid">
      <ActivityChart key={game.id} days={completeGameDays(game.days, period.start, period.end)}
        previousDays={completeGameDays(game.previousDays, period.comparisonStart, period.comparisonEnd)}
        coverage={{ activePlayers: coverage.gameActivity, matches: coverage.matches, registrations: null }} />
      <section className="intelligence-panel">
        <h2>Game retention</h2>
        <p className="intelligence-muted">Players whose first recorded result for this game was in the period. Each return day uses only cohorts that had time to reach it.</p>
        <RetentionTable current={current.retention} previous={previous.retention} />
        <p className="intelligence-advice">{retentionAdvice(current.retention[7], previous.retention[7])}</p>
      </section>
      <section className="intelligence-panel">
        <h2>Match and tournament quality</h2>
        <dl className="intelligence-definition-list">
          {metrics.map(([title, rate]) => <div key={title}><dt>{title}</dt><dd>{rateValue(rate)}<small>{rateSample(rate)}</small></dd></div>)}
        </dl>
        <p className="intelligence-muted">Match rates use resolved attempts. Abandonment includes recorded aborts. Disconnects can also be forfeits. Rematch share uses recorded results and counts rematches once. Tournament fill covers captured and closed Coins brackets opened in the period.</p>
      </section>
      <Ratings key={game.id} gameId={game.id} />
      <section className="intelligence-panel">
        <h2>Replay storage</h2>
        <Metric title="Retained input-log bytes" value={count(current.replay.bytes)} detail={`${count(current.replay.matches)} match records in this period`} />
        <p className="intelligence-muted">Current size of stored input-log values for matches created in the period. Logs are pruned on a rolling basis.</p>
      </section>
      <section className="intelligence-panel">
        <h2>Measurement gaps</h2>
        <dl className="intelligence-definition-list">
          {[
            ['Average play session', 'No session start and end telemetry'],
            ['Per-game server and database demand', 'No usage attribution by game'],
            ['Operating cost per 1,000 matches', 'Requires per-game usage and provider rates'],
          ].map(([title, why]) => <div key={title}><dt>{title}</dt><dd>Unavailable<small>{why}</small></dd></div>)}
        </dl>
      </section>
    </div>
  </>
}

const sortOptions = [
  ['players', 'Recorded players'],
  ['matches', 'Resolved matches'],
  ['day7', 'Day 7 retention'],
  ['day30', 'Day 30 retention'],
  ['title', 'Game title'],
] as const
type Sort = typeof sortOptions[number][0]

function rankScore(game: IntelligenceGame, sort: Exclude<Sort, 'title'>): number {
  if (sort === 'players' || sort === 'matches') return game.current[sort]
  const rate = game.current.retention[sort === 'day7' ? 7 : 30]
  return rate.sample ? rate.successes / rate.sample : -1
}

function GameCatalogue({ report, select }: { report: IntelligenceReport; select: (id: string) => void }) {
  const [sort, setSort] = useState<Sort>('players')
  const [filter, setFilter] = useState('')
  const [page, setPage] = useState(0)
  const pageSize = 10
  const matching = report.games.filter(game => game.title.toLowerCase().includes(filter.toLowerCase().trim()))
    .sort((left, right) => (sort === 'title' ? 0 : rankScore(right, sort) - rankScore(left, sort)) || left.title.localeCompare(right.title))
  const visible = matching.slice(page * pageSize, (page + 1) * pageSize)
  const { coverage, period } = report

  return <section className="intelligence-panel">
    <div className="intelligence-panel-heading"><h2>Game comparison</h2>
      <div className="intelligence-table-controls">
        <label>Find a game<input type="search" value={filter} onChange={event => { setFilter(event.target.value); setPage(0) }} /></label>
        <label>Sort by<select value={sort} onChange={event => { setSort(event.target.value as Sort); setPage(0) }}>
          {sortOptions.map(([id, label]) => <option key={id} value={id}>{label}</option>)}
        </select></label>
      </div>
    </div>
    {visible.length ? <>
      <div className="intelligence-table-wrap" tabIndex={0} role="region" aria-label="Game comparison results">
        <table className="intelligence-table">
          <thead><tr>
            <th scope="col">Game</th><th scope="col">Players</th><th scope="col">Matches</th><th scope="col">First play</th>
            <th scope="col">Returning</th><th scope="col">Day 7</th><th scope="col">Day 30</th>
          </tr></thead>
          <tbody>{visible.map(game => <tr key={game.id}>
            <th scope="row"><button type="button" className="intelligence-link" onClick={() => select(game.id)}>{game.title}</button></th>
            <td>{count(dataThrough(coverage.gameActivity, period.end, game.current.players))}
              <Growth current={fullCoverage(coverage.gameActivity, period.start, game.current.players)}
                previous={fullCoverage(coverage.gameActivity, period.comparisonStart, game.previous.players)} />
            </td>
            <td>{count(dataThrough(coverage.matches, period.end, game.current.matches))}</td>
            <td>{count(dataThrough(coverage.gameActivity, period.end, game.current.firstTimePlayers))}</td>
            <td>{count(dataThrough(coverage.gameActivity, period.end, game.current.returningPlayers))}</td>
            <td>{rateValue(game.current.retention[7])}<small>{rateSample(game.current.retention[7])}</small></td>
            <td>{rateValue(game.current.retention[30])}<small>{rateSample(game.current.retention[30])}</small></td>
          </tr>)}</tbody>
        </table>
      </div>
      {matching.length > pageSize && <div className="intelligence-pagination">
        <span>{page * pageSize + 1}–{Math.min((page + 1) * pageSize, matching.length)} of {matching.length} games</span>
        <button type="button" className="intelligence-button" disabled={page === 0} onClick={() => setPage(value => value - 1)}>Previous</button>
        <button type="button" className="intelligence-button" disabled={(page + 1) * pageSize >= matching.length} onClick={() => setPage(value => value + 1)}>Next</button>
      </div>}
    </> : <p className="intelligence-empty">No games match that search.</p>}
  </section>
}

function HomepageExposure({ report, gameId }: { report: IntelligenceReport; gameId: string }) {
  const titles = new Map(report.games.map(game => [game.id, game.title]))
  const rows = report.homepage.games.filter(row => gameId ? row.gameId === gameId : row.impressions > 0 || row.opens > 0 || row.waitSamples > 0)
    .sort((left, right) => right.impressions - left.impressions)
  return <section className="intelligence-panel">
    <h2>Homepage exposure and matchmaking</h2>
    <p className="intelligence-muted">Measured on this server since {new Date(report.homepage.since).toUTCString()}. Opens per 100 impressions adjusts for visibility using aggregate events. Events include repeat visits. Wait time covers players in successful queue pairings on this process.</p>
    {rows.length ? <div className="intelligence-table-wrap" role="region" aria-label="Homepage visibility comparison" tabIndex={0}>
      <table className="intelligence-table">
        <thead><tr><th scope="col">Game</th><th scope="col">Impressions</th><th scope="col">Opens</th><th scope="col">Opens per 100 impressions</th><th scope="col">Mean wait · players</th></tr></thead>
        <tbody>{rows.map(row => <tr key={row.gameId}>
          <th scope="row">{titles.get(row.gameId) ?? row.gameId}</th><td>{count(row.impressions)}</td><td>{count(row.opens)}</td>
          <td>{row.impressions ? (row.opens * 100 / row.impressions).toFixed(1) : 'Unavailable'}</td><td>{row.averageWaitMs === null ? 'Unavailable' : (row.averageWaitMs / 1000).toFixed(1) + ' s · ' + count(row.waitSamples)}</td>
        </tr>)}</tbody>
      </table>
    </div> : <p className="intelligence-empty">No exposures or successful pairings have arrived on this server.</p>}
  </section>
}

export default function IntelligenceView({ mode, navigate }: { mode: 'overview' | 'games'; navigate: (tab: string) => void }) {
  const [range, setRange] = useState<Range>(getInitialRange)
  const [draft, setDraft] = useState(range)
  const gameSelect = useRef<HTMLSelectElement>(null)
  const [selected, setSelected] = useState(() => new URLSearchParams(window.location.search).get('game') ?? '')
  const [report, setReport] = useState<IntelligenceReport | null>(null)
  const [error, setError] = useState('')
  const [loading, setLoading] = useState(true)
  const [refreshes, setRefreshes] = useState(0)
  const [formError, setFormError] = useState('')

  useEffect(() => {
    const controller = new AbortController()
    const query = new URLSearchParams({ start: range.start, end: range.end })
    void apiFetch<IntelligenceReport>(`${REPORT_PATH}?${query}`, { signal: controller.signal })
      .then(result => { if (!controller.signal.aborted) setReport(result) })
      .catch(error => {
        if (!controller.signal.aborted) setError(error instanceof ApiError ? error.message : 'Could not load the report.')
      })
      .finally(() => { if (!controller.signal.aborted) setLoading(false) })
    return () => controller.abort()
  }, [range, refreshes])

  const applyRange = (next: Range) => {
    setError('')
    setFormError('')
    setDraft(next)
    setRange(next)
    setLoading(true)
    updateBookmark({ from: next.start, through: next.end })
  }
  const applyCustomRange = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    const span = (Date.parse(draft.end) - Date.parse(draft.start)) / DAY + 1
    if (!Number.isFinite(span) || span < 1 || span > MAX_INTELLIGENCE_DAYS || draft.end > lastDays(1).end) {
      setFormError(`Choose 1 to ${MAX_INTELLIGENCE_DAYS} complete UTC days, ending yesterday or earlier.`)
      return
    }
    applyRange({ ...draft })
  }
  const showGame = (id: string) => {
    setSelected(id)
    updateBookmark({ game: id })
  }
  const view = report?.period.start === range.start && report.period.end === range.end ? report : null
  const game = mode === 'games' ? view?.games.find(row => row.id === selected) : undefined

  return <div className="intelligence-view">
    <section className="intelligence-period" aria-label="Reporting period">
      <div className="intelligence-presets" aria-label="Preset date ranges">
        {[7, 30, 90].map(days => {
          const preset = lastDays(days)
          return <button key={days} type="button" className="intelligence-button" aria-pressed={range.start === preset.start && range.end === preset.end}
            onClick={() => applyRange(preset)}>{days} days</button>
        })}
      </div>
      <form onSubmit={applyCustomRange} className="intelligence-range-form">
        <label>Start date <input required type="date" min="2000-01-01" max={lastDays(1).end} value={draft.start}
          onChange={event => setDraft({ ...draft, start: event.target.value })} /></label>
        <label>End date <input required type="date" min={draft.start || '2000-01-01'} max={lastDays(1).end} value={draft.end}
          onChange={event => setDraft({ ...draft, end: event.target.value })} /></label>
        <button type="submit" className="intelligence-button">Apply dates</button>
      </form>
      <button type="button" className="intelligence-button" disabled={loading}
        onClick={() => { setLoading(true); setError(''); setRefreshes(value => value + 1) }}>Refresh</button>
    </section>
    {formError && <p className="intelligence-error" role="alert">{formError}</p>}
    {loading && <p className="intelligence-status" role="status">Loading analytics…</p>}
    {error && <p className="intelligence-error" role="alert">{error}</p>}
    {view && <>
      <div className="intelligence-period-summary">
        <span><strong>{view.period.start} to {view.period.end}</strong> · UTC</span>
        <span>Compared with {view.period.comparisonStart} to {view.period.comparisonEnd}</span>
        <span title={view.generatedAt}>Updated {new Date(view.generatedAt).toLocaleTimeString('en', { hour: '2-digit', minute: '2-digit' })}</span>
      </div>
      {mode === 'overview' ? <Overview report={view} navigate={navigate} /> : <>
        <div className="intelligence-game-switcher">
          <label>Game dashboard<select ref={gameSelect} value={game?.id ?? ''} onChange={event => showGame(event.target.value)}>
            <option value="">All games</option>
            {[...view.games].sort((left, right) => left.title.localeCompare(right.title)).map(row =>
              <option key={row.id} value={row.id}>{row.title}</option>,
            )}
          </select></label>
          <button type="button" className="intelligence-button" onClick={() => navigate('analytics')}>Acquisition funnel</button>
        </div>
        {game ? <MeasuredGame game={game} report={view} /> : <GameCatalogue report={view} select={id => { showGame(id); gameSelect.current?.focus() }} />}
        <HomepageExposure gameId={game?.id ?? ''} report={view} />
      </>}
      <details className="intelligence-method">
        <summary>Data sources and coverage</summary>
        <p>Activity uses registered accounts that sign in, return, or post a recorded match result. Game cohorts cover the first recorded result for each game and exclude guest and local practice play.</p>
        <p>Resolved matches are durable match attempts created in the period and finalized by its end. Retention uses UTC return days and the same follow-up time for both periods, through {view.observedThrough} for the selected period.</p>
        <dl className="intelligence-definition-list">{([
          ['Account activity', view.coverage.activity],
          ['Registration events', view.coverage.registrations],
          ['Game result activity', view.coverage.gameActivity],
          ['Match history', view.coverage.matches],
        ] as const).map(([label, value]) => <div key={label}><dt>{label}</dt><dd>{value ? `First record on ${value.slice(0, 10)} UTC` : 'No records yet'}</dd></div>)}</dl>
      </details>
    </>}
  </div>
}




