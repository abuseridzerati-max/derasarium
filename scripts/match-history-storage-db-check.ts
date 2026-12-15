// Disposable-DB behavioral verification for Match History storage optimization,
// cursor pagination, N+1 elimination, zero input-log blob serialization, and 30-day TTL retention.
// Run: npx tsx scripts/match-history-storage-db-check.ts
import "./require-disposable-test-database.ts";
import { tournamentTestDatabase } from "./tournament-test-database.ts";

import { createServer } from "node:http";
import cookieParser from "cookie-parser";
import express from "express";
import { pool } from "../packages/server/src/db/client";
import { hashPassword } from "../packages/server/src/auth/password";
import { SESSION_COOKIE_NAME, signSessionToken } from "../packages/server/src/auth/jwt";
import { ADMIN_SESSION_COOKIE_NAME } from "../packages/server/src/auth/middleware";
import { matchesRouter } from "../packages/server/src/routes/matches";
import { competitionsRouter } from "../packages/server/src/routes/competitions";
import { adminRouter } from "../packages/server/src/routes/admin";
import {
  ADVISORY_LOCK_HISTORY_RETENTION_NAMESPACE,
  pruneExpiredMatchInputLogs,
} from "../packages/server/src/matchmaking/historyRetention";

let passed = 0;
let failed = 0;

function check(label: string, condition: unknown, detail?: string): void {
  if (condition) {
    passed++;
    console.log(`  PASS  ${label}`);
  } else {
    failed++;
    console.error(`  FAIL  ${label}${detail ? ` — ${detail}` : ""}`);
  }
}

async function main() {
  const cleanup = await tournamentTestDatabase();

  const app = express();
  app.use(cookieParser());
  app.use(express.json());
  app.use("/api/matches", matchesRouter);
  app.use("/api/competitions", competitionsRouter);
  app.use("/api/admin", adminRouter);

  const server = createServer(app);
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", () => resolve()));
  const addr = server.address();
  const port = typeof addr === "object" && addr ? addr.port : 0;
  const base = `http://127.0.0.1:${port}`;

  const suffix = Date.now().toString(36).slice(-6);
  const userA = `mh_a_${suffix}`;
  const userB = `mh_b_${suffix}`;
  const userC = `mh_c_${suffix}`;
  const userFlagged = `mh_flg_${suffix}`;
  const userDisputed = `mh_dsp_${suffix}`;
  const userCleared = `mh_clr_${suffix}`;
  const adminId = `mh_adm_${suffix}`;
  const pwHash = await hashPassword("HistoryTest-Pass1!");

  await pool.query(
    `INSERT INTO users (id, username, email, password_hash, role, status, is_email_verified) VALUES
      ($1, $1::text, $1::text || '@example.invalid', $8, 'user', 'active', true),
      ($2, $2::text, $2::text || '@example.invalid', $8, 'user', 'active', true),
      ($3, $3::text, $3::text || '@example.invalid', $8, 'user', 'active', true),
      ($4, $4::text, $4::text || '@example.invalid', $8, 'user', 'active', true),
      ($5, $5::text, $5::text || '@example.invalid', $8, 'user', 'active', true),
      ($6, $6::text, $6::text || '@example.invalid', $8, 'user', 'active', true),
      ($7, $7::text, $7::text || '@example.invalid', $8, 'ADMIN', 'active', true)`,
    [userA, userB, userC, userFlagged, userDisputed, userCleared, adminId, pwHash],
  );

  const cookieA = `${SESSION_COOKIE_NAME}=${signSessionToken({ sub: userA }, pwHash)}`;
  const adminCookie = `${ADMIN_SESSION_COOKIE_NAME}=${signSessionToken({ sub: adminId, sessionPurpose: "admin" }, pwHash)}`;

  const call = (reqPath: string, cookie?: string) =>
    fetch(base + reqPath, {
      method: "GET",
      headers: cookie ? { Cookie: cookie } : undefined,
    });

  try {
    // Seed template + 25 competition instances for A and 3 for B first so T1 can also
    // reference a real competition_instance_id via FK for coinsOutcome === null verification.
    const tmplId = `tmpl_coin_ko_mh_${suffix}`;
    await pool.query(
      `INSERT INTO competition_templates (
         id, game_id, title, format, participant_capacity, currency, entry_fee_minor,
         rules_version, skill_assessment_version, jurisdiction, enabled
       ) VALUES ($1, 'space-blaster', 'History Test Cup', 'TOURNAMENT_BRACKET', 2, 'COINS', 50, 'v1', 'v1', 'GLOBAL', true)`,
      [tmplId],
    );
    const compBaseTime = Date.UTC(2026, 10, 2, 10, 0, 0);
    for (let i = 0; i < 25; i++) {
      const instId = `inst_a_${String(i).padStart(3, "0")}_${suffix}`;
      const regAt = new Date(compBaseTime + i * 60_000);
      await pool.query(
        `INSERT INTO competition_instances (
           id, template_id, game_id, format, participant_capacity, currency, entry_fee_minor,
           rules_version, skill_assessment_version, jurisdiction, status, current_participants, winner_user_id, created_at, settled_at
         ) VALUES ($1, $2, 'space-blaster', 'TOURNAMENT_BRACKET', 2, 'COINS', 50, 'v1', 'v1', 'GLOBAL', 'SETTLED', 2, $3, $4, $4)`,
        [instId, tmplId, userA, regAt],
      );
      await pool.query(
        `INSERT INTO competition_instance_prizes (id, instance_id, placement, amount_minor, currency)
         VALUES ($1, $2, 1, 100, 'COINS')`,
        [`prz_${instId}`, instId],
      );
      await pool.query(
        `INSERT INTO competition_participants (id, instance_id, user_id, seat_index, entry_fee_minor, status, rank, prize_won_minor, registered_at) VALUES
          ($1, $2, $3, 0, 50, 'WON', 1, 100, $5),
          ($4, $2, $6, 1, 50, 'LOST', 2, 0, $5)`,
        [`cp_a_${instId}`, instId, userA, `cp_c_${instId}`, regAt, userC],
      );
    }

    for (let i = 0; i < 3; i++) {
      const instId = `inst_b_${i}_${suffix}`;
      const regAt = new Date(compBaseTime + 9_000_000 + i * 60_000);
      await pool.query(
        `INSERT INTO competition_instances (
           id, template_id, game_id, format, participant_capacity, currency, entry_fee_minor,
           rules_version, skill_assessment_version, jurisdiction, status, current_participants, created_at
         ) VALUES ($1, $2, 'space-blaster', 'TOURNAMENT_BRACKET', 2, 'COINS', 50, 'v1', 'v1', 'GLOBAL', 'SETTLED', 2, $3)`,
        [instId, tmplId, regAt],
      );
      await pool.query(
        `INSERT INTO competition_participants (id, instance_id, user_id, seat_index, entry_fee_minor, status, registered_at)
         VALUES ($1, $2, $3, 0, 50, 'WON', $4)`,
        [`cp_b_${instId}`, instId, userB, regAt],
      );
    }

    // -------------------------------------------------------------------------
    // T1: GET /api/matches/history — 45 matches for A (mixed P1/P2 + timestamp ties + heavy JSONB),
    // 5 matches for B (IDOR), cursor pagination (20 + 20 + 5), no-store, 400 invalid cursor,
    // zero inputLogP1/P2 serialization, exact coinsOutcome math.
    // -------------------------------------------------------------------------
    const baseTime = Date.UTC(2026, 10, 1, 12, 0, 0);
    const heavyBlob = { frames: Array.from({ length: 120 }, (_, i) => ({ t: i, x: i * 3, y: i * 7 })) };
    const insertedIdsA: string[] = [];

    for (let i = 0; i < 45; i++) {
      const id = `m_a_${String(i).padStart(3, "0")}_${suffix}`;
      insertedIdsA.push(id);
      const isP1 = i % 2 === 0;
      const p1 = isP1 ? userA : userC;
      const p2 = isP1 ? userC : userA;
      // Introduce deliberate timestamp ties on pairs (i=0,1; i=2,3; ...) to verify (created_at, id) keyset ordering
      const ts = new Date(baseTime + Math.floor(i / 2) * 60_000);
      const isWin = i % 3 === 0;
      const isLoss = i % 3 === 1;
      const winnerId = isWin ? userA : isLoss ? userC : null;
      const stake = i === 0 ? 0 : 50;
      const compId = i === 1 ? `inst_a_000_${suffix}` : null;
      await pool.query(
        `INSERT INTO matches_history (
           id, game_id, player1_id, player2_id, winner_id, currency, stake, seed,
           input_log_p1, input_log_p2, score_p1, score_p2, status, created_at, started_at, ended_at, competition_instance_id
         ) VALUES ($1, 'space-blaster', $2, $3, $4, 'COINS', $5, $6, $7::jsonb, $7::jsonb, 120, 90, 'COMPLETED', $8, $8, $8, $9)`,
        [id, p1, p2, winnerId, stake, 1000 + i, JSON.stringify(heavyBlob), ts, compId],
      );
    }

    for (let i = 0; i < 5; i++) {
      const id = `m_b_${i}_${suffix}`;
      await pool.query(
        `INSERT INTO matches_history (
           id, game_id, player1_id, player2_id, winner_id, currency, stake, seed,
           score_p1, score_p2, status, created_at, ended_at
         ) VALUES ($1, 'cyber-hopper', $2, $3, $2, 'COINS', 25, $4, 50, 10, 'COMPLETED', $5, $5)`,
        [id, userB, userC, 2000 + i, new Date(baseTime + 9_000_000 + i * 1000)],
      );
    }

    const p1Res = await call("/api/matches/history?limit=20", cookieA);
    const p1Body = (await p1Res.json()) as any;
    const p1Cache = p1Res.headers.get("cache-control") ?? "";
    check(
      "T1: Page 1 returns 20 matches with Cache-Control: no-store and pagination.hasMore=true",
      p1Res.status === 200 &&
        p1Cache.includes("no-store") &&
        Array.isArray(p1Body.matches) &&
        p1Body.matches.length === 20 &&
        p1Body.pagination?.limit === 20 &&
        p1Body.pagination?.hasMore === true &&
        typeof p1Body.pagination?.nextCursor === "string",
      `status=${p1Res.status}, len=${p1Body.matches?.length}, pagination=${JSON.stringify(p1Body.pagination)}, cc=${p1Cache}`,
    );

    const p1Text = JSON.stringify(p1Body);
    check(
      "T1: History page never serializes inputLogP1, inputLogP2, or input_log payload",
      !p1Text.includes("inputLogP1") && !p1Text.includes("inputLogP2") && !p1Text.includes('"frames"'),
    );

    const badCursorRes = await call("/api/matches/history?cursor=not-a-valid-cursor!!!", cookieA);
    check("T1: Malformed cursor on /api/matches/history returns 400", badCursorRes.status === 400, `status=${badCursorRes.status}`);

    const allFetchedA: any[] = [...(p1Body.matches ?? [])];
    let cursor: string | null = p1Body.pagination?.nextCursor ?? null;
    let page2Len = 0;
    let page3Len = 0;
    let page3HasMore: boolean | null = null;
    let page3Next: string | null | undefined = undefined;

    if (cursor) {
      const p2Res = await call(`/api/matches/history?limit=20&cursor=${encodeURIComponent(cursor)}`, cookieA);
      const p2Body = (await p2Res.json()) as any;
      page2Len = p2Body.matches?.length ?? 0;
      allFetchedA.push(...(p2Body.matches ?? []));
      cursor = p2Body.pagination?.nextCursor ?? null;

      if (cursor) {
        const p3Res = await call(`/api/matches/history?limit=20&cursor=${encodeURIComponent(cursor)}`, cookieA);
        const p3Body = (await p3Res.json()) as any;
        page3Len = p3Body.matches?.length ?? 0;
        page3HasMore = p3Body.pagination?.hasMore ?? null;
        page3Next = p3Body.pagination?.nextCursor;
        allFetchedA.push(...(p3Body.matches ?? []));
      }
    }

    const uniqueIds = new Set(allFetchedA.map((m) => m.id));
    let strictlyDescending = true;
    for (let i = 1; i < allFetchedA.length; i++) {
      const prev = allFetchedA[i - 1];
      const cur = allFetchedA[i];
      if (prev.createdAt < cur.createdAt || (prev.createdAt === cur.createdAt && prev.id <= cur.id)) {
        strictlyDescending = false;
        break;
      }
    }
    const leakedUserB = allFetchedA.some((m) => String(m.id).startsWith("m_b_"));

    check(
      "T1: Cursor pagination traverses all 45 matches (20+20+5) with zero duplicates, zero gaps, descending order, and IDOR isolation",
      page2Len === 20 &&
        page3Len === 5 &&
        page3HasMore === false &&
        page3Next === null &&
        uniqueIds.size === 45 &&
        strictlyDescending &&
        !leakedUserB,
      `p2=${page2Len}, p3=${page3Len}, hasMore=${page3HasMore}, unique=${uniqueIds.size}, desc=${strictlyDescending}, leakedB=${leakedUserB}`,
    );

    const freeMatch = allFetchedA.find((m) => m.id === insertedIdsA[0]);
    const compMatch = allFetchedA.find((m) => m.id === insertedIdsA[1]);
    const winMatch = allFetchedA.find((m) => m.id === insertedIdsA[3]); // 3 % 3 === 0 win, stake 50
    const lossMatch = allFetchedA.find((m) => m.id === insertedIdsA[4]); // 4 % 3 === 1 loss, stake 50
    const drawMatch = allFetchedA.find((m) => m.id === insertedIdsA[2]); // 2 % 3 === 2 draw, stake 50
    check(
      "T1: coinsOutcome matches exact signed Coins math (+stake win, -stake loss, 0 free/draw, null tournament bracket)",
      freeMatch?.coinsOutcome === 0 &&
        compMatch?.coinsOutcome === null &&
        winMatch?.coinsOutcome === 50 &&
        lossMatch?.coinsOutcome === -50 &&
        drawMatch?.coinsOutcome === 0,
      JSON.stringify({
        free: freeMatch?.coinsOutcome,
        comp: compMatch?.coinsOutcome,
        win: winMatch?.coinsOutcome,
        loss: lossMatch?.coinsOutcome,
        draw: drawMatch?.coinsOutcome,
      }),
    );

    // -------------------------------------------------------------------------
    // T2: GET /api/competitions/mine — 25 instances for A, 3 for B, cursor pagination (20+5),
    // IDOR isolation, 400 on bad cursor, and bounded batched query count (<= 12 SQL queries!).
    // -------------------------------------------------------------------------
    // Instrument pool.query count for a full 20-item page of GET /api/competitions/mine
    let mineQueryCount = 0;
    const origQuery = pool.query.bind(pool);
    (pool as any).query = (...args: any[]) => {
      mineQueryCount++;
      return (origQuery as any)(...args);
    };
    let c1Res!: Response;
    try {
      c1Res = await call("/api/competitions/mine?limit=20", cookieA);
    } finally {
      (pool as any).query = origQuery;
    }

    const c1Body = (await c1Res.json()) as any;
    const c1Cache = c1Res.headers.get("cache-control") ?? "";
    check(
      "T2: GET /api/competitions/mine?limit=20 returns 20 instances with no-store and pagination.hasMore=true",
      c1Res.status === 200 &&
        c1Cache.includes("no-store") &&
        Array.isArray(c1Body.instances) &&
        c1Body.instances.length === 20 &&
        c1Body.pagination?.limit === 20 &&
        c1Body.pagination?.hasMore === true &&
        typeof c1Body.pagination?.nextCursor === "string",
      `status=${c1Res.status}, len=${c1Body.instances?.length}, pagination=${JSON.stringify(c1Body.pagination)}`,
    );

    check(
      "T2: Batched readMyCompetitionsPage eliminates N+1 storm (<= 12 SQL queries for 20-item page)",
      mineQueryCount <= 12,
      `observedSqlQueries=${mineQueryCount}`,
    );

    const badCompCursorRes = await call("/api/competitions/mine?cursor=invalid!!!", cookieA);
    check(
      "T2: Malformed cursor on /api/competitions/mine returns 400",
      badCompCursorRes.status === 400,
      `status=${badCompCursorRes.status}`,
    );

    const allCompA: any[] = [...(c1Body.instances ?? [])];
    let c2Len = 0;
    let c2HasMore: boolean | null = null;
    if (c1Body.pagination?.nextCursor) {
      const c2Res = await call(`/api/competitions/mine?limit=20&cursor=${encodeURIComponent(c1Body.pagination.nextCursor)}`, cookieA);
      const c2Body = (await c2Res.json()) as any;
      c2Len = c2Body.instances?.length ?? 0;
      c2HasMore = c2Body.pagination?.hasMore ?? null;
      allCompA.push(...(c2Body.instances ?? []));
    }
    const uniqueCompIds = new Set(allCompA.map((x) => x.id));
    const leakedCompB = allCompA.some((x) => String(x.id).startsWith("inst_b_"));
    check(
      "T2: Cursor pagination traverses all 25 competitions (20+5) with zero duplicates, zero gaps, and IDOR isolation",
      c2Len === 5 && c2HasMore === false && uniqueCompIds.size === 25 && !leakedCompB,
      `c2Len=${c2Len}, c2HasMore=${c2HasMore}, unique=${uniqueCompIds.size}, leakedB=${leakedCompB}`,
    );

    // -------------------------------------------------------------------------
    // T3: Single-match and Admin endpoints omit inputLogP1 / inputLogP2
    // -------------------------------------------------------------------------
    const sampleMatchId = insertedIdsA[0];
    const [singleMatchRes, adminMatchesRes, adminMatchDetailRes, adminUserRes] = await Promise.all([
      call(`/api/matches/${encodeURIComponent(sampleMatchId)}`, cookieA),
      call(`/api/admin/matches?matchId=${encodeURIComponent(sampleMatchId)}&page=notanumber&limit=999`, adminCookie),
      call(`/api/admin/matches/${encodeURIComponent(sampleMatchId)}`, adminCookie),
      call(`/api/admin/users/${encodeURIComponent(userA)}`, adminCookie),
    ]);
    const [singleMatchText, adminMatchesBody, adminDetailBody, adminUserBody] = await Promise.all([
      singleMatchRes.text(),
      adminMatchesRes.json() as Promise<any>,
      adminMatchDetailRes.json() as Promise<any>,
      adminUserRes.json() as Promise<any>,
    ]);

    const adminMatchesText = JSON.stringify(adminMatchesBody);
    const adminDetailText = JSON.stringify(adminDetailBody);
    const adminUserText = JSON.stringify(adminUserBody);

    check(
      "T3: GET /api/matches/:id, /api/admin/matches, /api/admin/matches/:id, and /api/admin/users/:id never serialize inputLogP1/inputLogP2",
      singleMatchRes.status === 200 &&
        adminMatchesRes.status === 200 &&
        adminMatchDetailRes.status === 200 &&
        adminUserRes.status === 200 &&
        !singleMatchText.includes("inputLogP1") &&
        !adminMatchesText.includes("inputLogP1") &&
        !adminMatchesText.includes('"frames"') &&
        !adminDetailText.includes("inputLogP1") &&
        !adminDetailText.includes('"frames"') &&
        !adminUserText.includes("inputLogP1") &&
        !adminUserText.includes('"frames"'),
      `statuses=[${singleMatchRes.status},${adminMatchesRes.status},${adminMatchDetailRes.status},${adminUserRes.status}]`,
    );

    check(
      "T3: GET /api/admin/matches clamps non-finite page and oversized limit cleanly without NaN",
      adminMatchesBody?.pagination?.page === 1 && adminMatchesBody?.pagination?.limit === 50,
      `pagination=${JSON.stringify(adminMatchesBody?.pagination)}`,
    );

    // -------------------------------------------------------------------------
    // T4: pruneExpiredMatchInputLogs — 30-day TTL, dispute/risk holds, ledger/summary preservation,
    // idempotency, and advisory lock contention.
    // -------------------------------------------------------------------------
    const now = new Date("2026-12-15T12:00:00.000Z");
    const daysAgo = (d: number) => new Date(now.getTime() - d * 86_400_000);
    const rawLog = JSON.stringify({ events: [{ t: 1, key: "ArrowRight" }] });

    const r1CleanOld = `ret_r1_${suffix}`;
    const r2Recent = `ret_r2_${suffix}`;
    const r3ActiveOld = `ret_r3_${suffix}`;
    const r4RiskOpen = `ret_r4_${suffix}`;
    const r5DisputeOpen = `ret_r5_${suffix}`;
    const r6ResolvedHold = `ret_r6_${suffix}`;

    const insertRetRow = (id: string, p1: string, p2: string, status: string, ts: Date) =>
      pool.query(
        `INSERT INTO matches_history (
           id, game_id, player1_id, player2_id, winner_id, currency, stake, seed,
           input_log_p1, input_log_p2, score_p1, score_p2, status, created_at, ended_at
         ) VALUES ($1, 'space-blaster', $2, $3, $2, 'COINS', 100, 4242, $4::jsonb, $4::jsonb, 500, 200, $5, $6, $6)`,
        [id, p1, p2, rawLog, status, ts],
      );

    await insertRetRow(r1CleanOld, userB, userC, "COMPLETED", daysAgo(35));
    await insertRetRow(r2Recent, userB, userC, "COMPLETED", daysAgo(10));
    await insertRetRow(r3ActiveOld, userB, userC, "ACTIVE", daysAgo(40));
    await insertRetRow(r4RiskOpen, userFlagged, userC, "COMPLETED", daysAgo(40));
    await insertRetRow(r5DisputeOpen, userDisputed, userC, "COMPLETED", daysAgo(40));
    await insertRetRow(r6ResolvedHold, userCleared, userC, "COMPLETED", daysAgo(40));

    // Seed settlement + ledger entry for r1CleanOld to confirm retention NEVER deletes/mutates them
    await pool.query(
      `INSERT INTO match_settlements (match_id, status, winner_id, loser_id, currency, stake, winner_payout, rake_fee)
       VALUES ($1, 'PAYOUT', $2, $3, 'COINS', 100, 200, 0)`,
      [r1CleanOld, userB, userC],
    );
    await pool.query(
      `INSERT INTO ledger_entries (id, user_id, currency, amount, reason)
       VALUES ($1, $2, 'COINS', 100, $3)`,
      [`led_${r1CleanOld}`, userB, `match_win_${r1CleanOld}`],
    );

    // Open commercial risk case for userFlagged
    await pool.query(
      `INSERT INTO commercial_risk_cases (id, user_id, status, signals, enforcement_action)
       VALUES ($1, $2, 'OPEN', '{"reason":"Active investigation"}'::jsonb, 'NONE')`,
      [`rc_open_${suffix}`, userFlagged],
    );
    // Cleared risk case + RESOLVED support thread for userCleared (must NOT block pruning)
    await pool.query(
      `INSERT INTO commercial_risk_cases (id, user_id, status, signals, enforcement_action)
       VALUES ($1, $2, 'CLEARED', '{"reason":"Cleared"}'::jsonb, 'NONE')`,
      [`rc_clr_${suffix}`, userCleared],
    );
    await pool.query(
      `INSERT INTO support_threads (id, user_id, category, subject, status)
       VALUES ($1, $2, 'FAIR_PLAY', 'Resolved match review', 'RESOLVED')`,
      [`st_res_${suffix}`, userCleared],
    );
    // Open FAIR_PLAY dispute thread for userDisputed (MUST block pruning)
    await pool.query(
      `INSERT INTO support_threads (id, user_id, category, subject, status)
       VALUES ($1, $2, 'FAIR_PLAY', 'Open fair play dispute', 'OPEN')`,
      [`st_open_${suffix}`, userDisputed],
    );

    const pruneRes1 = await pruneExpiredMatchInputLogs({ ttlDays: 30, batchSize: 100, now, queryPool: pool });
    const stateRows = (
      await pool.query<{
        id: string;
        has_p1: boolean;
        has_p2: boolean;
        score_p1: number;
        score_p2: number;
        winner_id: string | null;
        stake: number;
      }>(
        `SELECT id, input_log_p1 IS NOT NULL AS has_p1, input_log_p2 IS NOT NULL AS has_p2, score_p1, score_p2, winner_id, stake
         FROM matches_history WHERE id = ANY($1::text[])`,
        [[r1CleanOld, r2Recent, r3ActiveOld, r4RiskOpen, r5DisputeOpen, r6ResolvedHold]],
      )
    ).rows;
    const byId = new Map(stateRows.map((r) => [r.id, r]));

    check(
      "T4: Retention prunes clean 35d-old & cleared-hold 40d-old rows while keeping recent (10d), ACTIVE, OPEN risk, and OPEN FAIR_PLAY dispute rows",
      pruneRes1.lockAcquired === true &&
        pruneRes1.prunedRows >= 2 &&
        byId.get(r1CleanOld)?.has_p1 === false &&
        byId.get(r1CleanOld)?.has_p2 === false &&
        byId.get(r6ResolvedHold)?.has_p1 === false &&
        byId.get(r6ResolvedHold)?.has_p2 === false &&
        byId.get(r2Recent)?.has_p1 === true &&
        byId.get(r3ActiveOld)?.has_p1 === true &&
        byId.get(r4RiskOpen)?.has_p1 === true &&
        byId.get(r5DisputeOpen)?.has_p1 === true,
      `pruneRes1=${JSON.stringify(pruneRes1)}, states=${JSON.stringify(Object.fromEntries(byId))}`,
    );

    const settlementRow = (await pool.query(`SELECT status, stake, winner_id FROM match_settlements WHERE match_id = $1`, [r1CleanOld])).rows[0];
    const ledgerRow = (await pool.query(`SELECT amount, currency FROM ledger_entries WHERE id = $1`, [`led_${r1CleanOld}`])).rows[0];
    check(
      "T4: Pruned match keeps permanent summary columns, match_settlements, and ledger_entries completely intact",
      byId.get(r1CleanOld)?.score_p1 === 500 &&
        byId.get(r1CleanOld)?.score_p2 === 200 &&
        byId.get(r1CleanOld)?.winner_id === userB &&
        byId.get(r1CleanOld)?.stake === 100 &&
        settlementRow?.status === "PAYOUT" &&
        Number(ledgerRow?.amount) === 100,
    );

    const pruneRes2 = await pruneExpiredMatchInputLogs({ ttlDays: 30, batchSize: 100, now, queryPool: pool });
    check(
      "T4: Re-running pruneExpiredMatchInputLogs immediately is idempotent (prunedRows === 0)",
      pruneRes2.lockAcquired === true && pruneRes2.prunedRows === 0,
      JSON.stringify(pruneRes2),
    );

    // Advisory lock contention test
    const locker = await pool.connect();
    let contentionRes: { prunedRows: number; batches: number; lockAcquired: boolean };
    try {
      await locker.query("BEGIN");
      await locker.query("SELECT pg_advisory_xact_lock($1, 1)", [ADVISORY_LOCK_HISTORY_RETENTION_NAMESPACE]);
      contentionRes = await pruneExpiredMatchInputLogs({ ttlDays: 30, batchSize: 100, now, queryPool: pool });
      await locker.query("ROLLBACK");
    } finally {
      locker.release();
    }
    check(
      "T4: Advisory lock contention returns lockAcquired=false, prunedRows=0 without blocking",
      contentionRes.lockAcquired === false && contentionRes.prunedRows === 0,
      JSON.stringify(contentionRes),
    );
  } finally {
    if (server.listening) {
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
    await cleanup();
  }

  console.log(`\nMatch history storage DB check: ${passed} PASS, ${failed} FAIL`);
  if (failed > 0) process.exit(1);
}

main().catch((err) => {
  console.error("Fatal error in match-history-storage-db-check:", err);
  process.exit(1);
});
