import type { Pool } from "pg";
import { pool } from "../db/client";
import { logger } from "../utils/safeLogger";

export const MATCH_INPUT_LOG_TTL_DAYS = 30;
export const ADVISORY_LOCK_HISTORY_RETENTION_NAMESPACE = 2094927185;

const DEFAULT_BATCH_SIZE = 200;
const DEFAULT_MAX_BATCHES = 25;
const INITIAL_DELAY_MS = 60 * 1000;
const INTERVAL_MS = 6 * 60 * 60 * 1000;

export interface PruneMatchInputLogsOptions {
  ttlDays?: number;
  batchSize?: number;
  maxBatches?: number;
  now?: Date;
  queryPool?: Pool;
}

export interface PruneMatchInputLogsResult {
  prunedRows: number;
  batches: number;
  lockAcquired: boolean;
}

/**
 * Idempotently clears heavy raw input-log JSONB blobs (`input_log_p1`, `input_log_p2`)
 * for terminal matches older than `ttlDays` (default 30 days) while keeping the permanent
 * match summary row, match_settlements, and ledger_entries completely intact.
 *
 * Skips any active/non-terminal match and any match where either player has an open/in-review/
 * restricted risk case or an open/pending MATCH_ISSUE / FAIR_PLAY support dispute.
 *
 * PgBouncer transaction-pool safe: uses transaction-scoped `pg_try_advisory_xact_lock` +
 * `FOR UPDATE SKIP LOCKED` in small bounded batches.
 */
export async function pruneExpiredMatchInputLogs(
  options: PruneMatchInputLogsOptions = {},
): Promise<PruneMatchInputLogsResult> {
  const ttlDays =
    typeof options.ttlDays === "number" && Number.isFinite(options.ttlDays) && options.ttlDays > 0
      ? options.ttlDays
      : MATCH_INPUT_LOG_TTL_DAYS;
  const batchSize = Math.max(1, Math.min(1000, Math.floor(options.batchSize ?? DEFAULT_BATCH_SIZE)));
  const maxBatches = Math.max(1, Math.min(100, Math.floor(options.maxBatches ?? DEFAULT_MAX_BATCHES)));
  const now = options.now ?? new Date();
  const cutoff = new Date(now.getTime() - ttlDays * 86_400_000);
  const targetPool = options.queryPool ?? pool;

  let prunedRows = 0;
  let batches = 0;
  let lockAcquired = false;

  for (let b = 0; b < maxBatches; b++) {
    const client = await targetPool.connect();
    try {
      await client.query("BEGIN");
      const lockRes = await client.query<{ acquired: boolean }>(
        "SELECT pg_try_advisory_xact_lock($1, 1) AS acquired",
        [ADVISORY_LOCK_HISTORY_RETENTION_NAMESPACE],
      );
      if (!lockRes.rows[0]?.acquired) {
        await client.query("ROLLBACK");
        return { prunedRows, batches, lockAcquired };
      }
      lockAcquired = true;

      const updateRes = await client.query(
        `WITH candidates AS (
           SELECT m.id
           FROM matches_history m
           WHERE (m.input_log_p1 IS NOT NULL OR m.input_log_p2 IS NOT NULL)
             AND m.status NOT IN ('ACTIVE', 'CREATED')
             AND COALESCE(m.ended_at, m.created_at) < $1
             AND NOT EXISTS (
               SELECT 1
               FROM commercial_risk_cases rc
               WHERE rc.user_id IN (m.player1_id, m.player2_id)
                 AND rc.status IN ('OPEN', 'IN_REVIEW', 'RESTRICTED')
             )
             AND NOT EXISTS (
               SELECT 1
               FROM support_threads st
               WHERE st.user_id IN (m.player1_id, m.player2_id)
                 AND st.status IN ('OPEN', 'PENDING_PLAYER')
                 AND st.category IN ('MATCH_ISSUE', 'FAIR_PLAY')
             )
           ORDER BY m.created_at ASC, m.id ASC
           LIMIT $2
           FOR UPDATE SKIP LOCKED
         )
         UPDATE matches_history m
         SET input_log_p1 = NULL, input_log_p2 = NULL
         FROM candidates c
         WHERE m.id = c.id`,
        [cutoff, batchSize],
      );

      await client.query("COMMIT");
      const count = updateRes.rowCount ?? 0;
      batches++;
      prunedRows += count;
      if (count < batchSize) break;
    } catch (err) {
      await client.query("ROLLBACK").catch(() => {});
      throw err;
    } finally {
      client.release();
    }
  }

  return { prunedRows, batches, lockAcquired };
}

let initialTimer: ReturnType<typeof setTimeout> | null = null;
let recurringTimer: ReturnType<typeof setInterval> | null = null;
let activeRun: Promise<void> | null = null;
let stopped = false;

function triggerRetentionSweep(): void {
  if (stopped || activeRun) return;
  activeRun = pruneExpiredMatchInputLogs()
    .then((result) => {
      if (result.prunedRows > 0) {
        logger.info(
          `[retention] cleared legacy input logs on ${result.prunedRows} expired matches (${result.batches} batch(es)).`,
        );
      }
    })
    .catch((err) => {
      logger.warn("[retention] match input-log sweep notice:", err);
    })
    .finally(() => {
      activeRun = null;
    });
}

export function startMatchHistoryRetentionJob(): void {
  if (initialTimer || recurringTimer) return;
  stopped = false;
  initialTimer = setTimeout(() => {
    initialTimer = null;
    triggerRetentionSweep();
  }, INITIAL_DELAY_MS);
  initialTimer.unref();

  recurringTimer = setInterval(() => {
    triggerRetentionSweep();
  }, INTERVAL_MS);
  recurringTimer.unref();
}

export async function stopMatchHistoryRetentionJob(): Promise<void> {
  stopped = true;
  if (initialTimer) {
    clearTimeout(initialTimer);
    initialTimer = null;
  }
  if (recurringTimer) {
    clearInterval(recurringTimer);
    recurringTimer = null;
  }
  if (activeRun) {
    await activeRun.catch(() => {});
  }
}
