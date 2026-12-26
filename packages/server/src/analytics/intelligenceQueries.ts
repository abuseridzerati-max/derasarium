// All buckets and retention windows use UTC. Keep tables behind the range predicates
// and return only aggregate values. The previous cohort gets the same follow-up time.
const periods = `
  periods AS (
    SELECT 0 AS period, $1::date AS starts, $2::date AS ends, $4::date AS observed
    UNION ALL
    SELECT 1, $3::date, $1::date, $4::date - ($2::date - $1::date)
  )
`

const events = `
  active_events AS MATERIALIZED (
    SELECT user_id, created_at, (created_at AT TIME ZONE 'UTC')::date AS day
    FROM product_events
    WHERE event_name IN ('match_completed', 'return_activity')
      AND created_at >= LEAST($1::date - 30, $3::date)::timestamptz
      AND created_at < $2::date::timestamptz
  ),
  signups AS MATERIALIZED (
    SELECT p.period, p.observed, e.user_id, (MIN(e.created_at) AT TIME ZONE 'UTC')::date AS day
    FROM periods p
    JOIN product_events e ON e.event_name = 'signup'
      AND e.created_at >= p.starts::timestamptz AND e.created_at < p.ends::timestamptz
    GROUP BY p.period, p.observed, e.user_id
  )
`

export const platformQuery = `
  WITH ${periods}, ${events},
  activity AS (
    SELECT p.period, a.day,
      COUNT(DISTINCT a.user_id) FILTER (WHERE a.day >= p.ends - 1)::int AS daily,
      COUNT(DISTINCT a.user_id) FILTER (WHERE a.day >= p.ends - 7)::int AS weekly,
      COUNT(DISTINCT a.user_id) FILTER (WHERE a.day >= p.ends - 30)::int AS monthly,
      COUNT(DISTINCT a.user_id) FILTER (WHERE a.day >= p.starts)::int AS active
    FROM periods p
    JOIN active_events a ON a.day >= LEAST(p.starts, p.ends - 30) AND a.day < p.ends
    GROUP BY GROUPING SETS ((p.period), (p.period, a.day))
  ),
  registration AS (
    SELECT period, day, COUNT(*)::int AS signups
    FROM signups
    GROUP BY GROUPING SETS ((period), (period, day))
  ),
  previously_active AS (
    SELECT p.period, COUNT(*)::int AS returning_players
    FROM periods p
    JOIN LATERAL (
      SELECT DISTINCT user_id FROM active_events a WHERE a.day >= p.starts AND a.day < p.ends
    ) a ON true
    WHERE EXISTS (
      SELECT FROM product_events e
      WHERE e.user_id = a.user_id AND e.event_name IN ('match_completed', 'return_activity')
        AND e.created_at < p.starts::timestamptz
    )
    GROUP BY p.period
  ),
  retention AS (
    SELECT s.period, offsets.days, COUNT(*)::int AS mature,
      COUNT(*) FILTER (WHERE EXISTS (
        SELECT FROM product_events e
        WHERE e.user_id = s.user_id AND e.event_name IN ('match_completed', 'return_activity')
          AND e.created_at >= (s.day + offsets.days)::timestamptz
          AND e.created_at < (s.day + offsets.days + 1)::timestamptz
      ))::int AS retained
    FROM signups s
    JOIN (VALUES (1), (7), (30)) offsets(days) ON s.day + offsets.days < s.observed
    GROUP BY s.period, offsets.days
  ),
  buckets AS (
    SELECT period, day FROM activity WHERE day IS NOT NULL
    UNION SELECT period, day FROM registration WHERE day IS NOT NULL
    UNION SELECT period, NULL::date FROM periods
  )
  SELECT b.period, b.day::text, a.daily, a.weekly, a.monthly, a.active, r.signups, pa.returning_players,
    (SELECT jsonb_object_agg(days, jsonb_build_object('successes', retained, 'sample', mature))
     FROM retention t WHERE t.period = b.period AND b.day IS NULL) AS retention
  FROM buckets b
  LEFT JOIN activity a ON a.period = b.period AND a.day IS NOT DISTINCT FROM b.day
  LEFT JOIN registration r ON r.period = b.period AND r.day IS NOT DISTINCT FROM b.day
  LEFT JOIN previously_active pa ON pa.period = b.period AND b.day IS NULL
`

export const gameEngagementQuery = `
  WITH ${periods},
  observed_plays AS MATERIALIZED (
    SELECT p.period, e.game_id, e.user_id, e.match_id,
      (e.created_at AT TIME ZONE 'UTC')::date AS day
    FROM periods p
    JOIN product_events e ON e.event_name = 'match_completed'
      AND e.game_id = ANY($5::text[]) AND e.match_id IS NOT NULL
      AND e.created_at >= p.starts::timestamptz AND e.created_at < p.ends::timestamptz
  ),
  players AS MATERIALIZED (
    SELECT a.period, a.game_id, a.user_id, MIN(a.day) AS first_day,
      NOT EXISTS (
        SELECT FROM product_events e
        WHERE e.game_id = a.game_id AND e.user_id = a.user_id AND e.event_name = 'match_completed'
          AND e.match_id IS NOT NULL AND e.created_at < p.starts::timestamptz
      ) AS first_time
    FROM observed_plays a
    JOIN periods p USING (period)
    GROUP BY a.period, a.game_id, a.user_id, p.starts
  ),
  engagement AS (
    SELECT period, game_id, day, COUNT(DISTINCT user_id)::int AS players,
      COUNT(DISTINCT (match_id, user_id))::int AS player_matches,
      COUNT(DISTINCT match_id)::int AS matches
    FROM observed_plays
    GROUP BY GROUPING SETS ((period, game_id), (period, game_id, day))
  ),
  cohorts AS (
    SELECT period, game_id, COUNT(*) FILTER (WHERE first_time)::int AS first_time
    FROM players GROUP BY period, game_id
  ),
  retention AS (
    SELECT a.period, a.game_id, offsets.days, COUNT(*)::int AS mature,
      COUNT(*) FILTER (WHERE EXISTS (
        SELECT FROM product_events e
        WHERE e.game_id = a.game_id AND e.user_id = a.user_id AND e.event_name = 'match_completed'
          AND e.match_id IS NOT NULL
          AND e.created_at >= (a.first_day + offsets.days)::timestamptz
          AND e.created_at < (a.first_day + offsets.days + 1)::timestamptz
      ))::int AS retained
    FROM players a JOIN periods p USING (period)
    JOIN (VALUES (1), (7), (30)) offsets(days) ON a.first_day + offsets.days < p.observed
    WHERE a.first_time
    GROUP BY a.period, a.game_id, offsets.days
  ),
  rematches AS (
    SELECT p.period, e.game_id, COUNT(DISTINCT e.match_id)::int AS rematches
    FROM periods p
    JOIN product_events e ON e.event_name = 'rematch_completed' AND e.game_id = ANY($5::text[])
      AND e.created_at >= p.starts::timestamptz AND e.created_at < p.ends::timestamptz
    JOIN observed_plays o ON o.period = p.period AND o.game_id = e.game_id AND o.match_id = e.match_id
      AND o.user_id = e.user_id
    GROUP BY p.period, e.game_id
  )
  SELECT a.period, a.game_id, a.day::text, a.players, a.player_matches, a.matches,
    c.first_time, r.rematches,
    (SELECT jsonb_object_agg(days, jsonb_build_object('successes', retained, 'sample', mature))
     FROM retention t WHERE t.period = a.period AND t.game_id = a.game_id AND a.day IS NULL) AS retention
  FROM engagement a
  LEFT JOIN cohorts c ON c.period = a.period AND c.game_id = a.game_id AND a.day IS NULL
  LEFT JOIN rematches r ON r.period = a.period AND r.game_id = a.game_id AND a.day IS NULL
`

export const matchQualityQuery = `
  WITH ${periods},
  recorded AS (
    SELECT p.period, m.game_id, (m.created_at AT TIME ZONE 'UTC')::date AS day,
      m.status, m.started_at, m.ended_at, d.kind, d.reason
    FROM periods p JOIN matches_history m ON m.created_at >= p.starts::timestamptz
      AND m.created_at < p.ends::timestamptz
      AND m.ended_at < p.ends::timestamptz
    LEFT JOIN competition_authority_runs r ON r.match_id = m.id
    LEFT JOIN competition_authority_decisions d ON d.run_id = r.id
    WHERE m.status IN ('COMPLETED', 'DRAW', 'ABORTED', 'DISCONNECTED', 'FORFEITED', 'VOIDED', 'INTERRUPTED', 'ABANDONED', 'CANCELLED')
  ),
  classified AS (
    SELECT *, status IN ('COMPLETED', 'DRAW') AND kind IS DISTINCT FROM 'FORFEIT' AS completed,
      status = 'DISCONNECTED' OR COALESCE(reason IN ('BOTH_DISCONNECTED', 'RECONNECT_EXPIRED', 'NETWORK_UNCERTAIN'), false) AS disconnected,
      status = 'FORFEITED' OR kind IS NOT DISTINCT FROM 'FORFEIT' AS forfeited
    FROM recorded
  )
  SELECT period, game_id, day::text, COUNT(*)::int AS matches,
    COUNT(*) FILTER (WHERE completed)::int AS completed,
    COUNT(*) FILTER (WHERE status IN ('ABORTED', 'ABANDONED'))::int AS abandoned,
    COUNT(*) FILTER (WHERE disconnected)::int AS disconnected,
    COUNT(*) FILTER (WHERE forfeited)::int AS forfeited,
    COUNT(*) FILTER (WHERE completed AND ended_at >= started_at)::int AS timed,
    AVG(EXTRACT(EPOCH FROM (ended_at - started_at))) FILTER (WHERE completed AND ended_at >= started_at)::float8 AS seconds
  FROM classified
  GROUP BY GROUPING SETS ((period, game_id), (period, game_id, day))
`

export const tournamentQuery = `
  WITH ${periods},
  closed AS MATERIALIZED (
    SELECT p.period, i.game_id, i.id,
      (t.captured_at IS NOT NULL AND t.captured_at < p.ends::timestamptz) AS filled
    FROM periods p
    JOIN competition_tournaments t ON t.created_at >= p.starts::timestamptz
      AND t.created_at < p.ends::timestamptz
      AND (t.completed_at < p.ends::timestamptz OR t.captured_at < p.ends::timestamptz)
    JOIN competition_instances i ON i.id = t.instance_id
    WHERE t.provenance = 'COINS'
  ),
  brackets AS (
    SELECT period, game_id, COUNT(*)::int AS evaluated,
      COUNT(*) FILTER (WHERE filled)::int AS filled
    FROM closed GROUP BY period, game_id
  ),
  participants AS (
    SELECT c.period, COUNT(*)::int AS entries, COUNT(DISTINCT e.user_id)::int AS players
    FROM closed c JOIN competition_participants e ON e.instance_id = c.id
    WHERE c.filled
    GROUP BY c.period
  )
  SELECT b.period, b.game_id, b.evaluated, b.filled, p.entries, p.players
  FROM brackets b LEFT JOIN participants p USING (period)
`

export const replayQuery = `
  WITH ${periods}
  SELECT p.period, m.game_id, COUNT(*)::int AS matches,
    SUM(COALESCE(pg_column_size(m.input_log_p1), 0) + COALESCE(pg_column_size(m.input_log_p2), 0))::float8 AS bytes
  FROM periods p
  JOIN matches_history m ON m.created_at >= p.starts::timestamptz AND m.created_at < p.ends::timestamptz
  WHERE m.input_log_p1 IS NOT NULL OR m.input_log_p2 IS NOT NULL
  GROUP BY p.period, m.game_id
`

export const coverageQuery = `
  SELECT (SELECT created_at FROM product_events WHERE event_name = 'signup' ORDER BY created_at LIMIT 1) AS registrations,
    LEAST(
      (SELECT created_at FROM product_events WHERE event_name = 'return_activity' ORDER BY created_at LIMIT 1),
      (SELECT created_at FROM product_events WHERE event_name = 'match_completed' ORDER BY created_at LIMIT 1)
    ) AS activity,
    (SELECT created_at FROM product_events WHERE event_name = 'match_completed' ORDER BY created_at LIMIT 1) AS "gameActivity",
    (SELECT created_at FROM matches_history ORDER BY created_at LIMIT 1) AS matches
`

export const ratingsQuery = `
  SELECT bounds.low, COUNT(r.rating)::int AS players
  FROM (VALUES (100, 999), (1000, 1199), (1200, 1399), (1400, 1599), (1600, 3500)) bounds(low, high)
  LEFT JOIN player_game_ratings r ON r.game_id = $1 AND r.games_played >= 1 AND r.rating BETWEEN bounds.low AND bounds.high
  GROUP BY bounds.low ORDER BY bounds.low
`


