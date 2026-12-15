// Guard with centralized disposable database check before anything else
import "./require-disposable-test-database.ts";
import { tournamentTestDatabase } from "./tournament-test-database.ts";

import { randomUUID } from "node:crypto";
import { createServer } from "node:http";
import cookieParser from "cookie-parser";
import cors from "cors";
import express from "express";
import { pool } from "../packages/server/src/db/client";
import { hashPassword } from "../packages/server/src/auth/password";
import { SESSION_COOKIE_NAME, signSessionToken } from "../packages/server/src/auth/jwt";
import { corsOptions } from "../packages/server/src/config/cors";
import { httpSecurity } from "../packages/server/src/config/httpSecurity";
import { competitionsRouter } from "../packages/server/src/routes/competitions";
import { TournamentService } from "../packages/server/src/competitions/tournamentService";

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

async function getCoinBalance(userId: string): Promise<number> {
  const res = await pool.query<{ coins: number }>(
    `SELECT COALESCE(SUM(amount), 0)::int AS coins FROM ledger_entries WHERE user_id = $1 AND currency = 'COINS'`,
    [userId],
  );
  return Number(res.rows[0]?.coins ?? 0);
}

async function seedCoins(userId: string, amount: number, reason: string): Promise<void> {
  await pool.query(
    `INSERT INTO ledger_entries (id, user_id, currency, amount, reason) VALUES ($1, $2, 'COINS', $3, $4)`,
    [randomUUID(), userId, amount, reason],
  );
}

/** Plays every READY bracket match to completion via persisted authority decisions (deterministic winner = player1). */
async function completeBracket(service: TournamentService, instanceId: string): Promise<string> {
  let guard = 0;
  while (guard++ < 20) {
    await service.process(instanceId);
    const root = (await pool.query(`SELECT state, winner_user_id FROM competition_tournaments WHERE instance_id = $1`, [instanceId])).rows[0];
    if (root?.state === "SETTLED") return root.winner_user_id as string;

    const readyMatches = (
      await pool.query(
        `SELECT * FROM competition_bracket_matches WHERE instance_id = $1 AND state = 'READY' ORDER BY round, position`,
        [instanceId],
      )
    ).rows;

    for (const bm of readyMatches) {
      const matchId = `m_priv_${randomUUID()}`;
      const runId = `run_priv_${randomUUID()}`;
      const attempt = Number(bm.attempt) + 1;
      await pool.query(
        `UPDATE competition_bracket_matches SET state = 'ACTIVE', attempt = $2 WHERE id = $1`,
        [bm.id, attempt],
      );
      const inst = (await pool.query(`SELECT game_id FROM competition_instances WHERE id = $1`, [instanceId])).rows[0];
      await pool.query(
        `INSERT INTO matches_history (id, game_id, player1_id, player2_id, currency, stake, seed, status, competition_instance_id)
         VALUES ($1, $2, $3, $4, 'COINS', 0, 12345, 'ACTIVE', $5)`,
        [matchId, inst.game_id, bm.player1_id, bm.player2_id, instanceId],
      );
      await pool.query(
        `INSERT INTO competition_authority_runs (id, instance_id, match_id, game_id, version, seed, owner_id, lease_until, status, bracket_match_id, bracket_attempt)
         VALUES ($1, $2, $3, $4, '1.0', 12345, 'test_owner', NOW() + interval '5 minutes', 'COMPLETED', $5, $6)`,
        [runId, instanceId, matchId, inst.game_id, bm.id, attempt],
      );
      const s1 = `sess_${randomUUID()}`;
      const s2 = `sess_${randomUUID()}`;
      const r1 = `res_${randomUUID()}`;
      const r2 = `res_${randomUUID()}`;
      await pool.query(
        `INSERT INTO competition_authority_sessions (id, run_id, user_id, status) VALUES ($1, $3, $4, 'COMPLETED'), ($2, $3, $5, 'COMPLETED')`,
        [s1, s2, runId, bm.player1_id, bm.player2_id],
      );
      await pool.query(
        `INSERT INTO competition_authority_results (id, session_id, score, ticks, reason) VALUES ($1, $3, 500, 100, 'COMPLETED'), ($2, $4, 200, 100, 'COMPLETED')`,
        [r1, r2, s1, s2],
      );
      await pool.query(
        `INSERT INTO competition_authority_decisions (run_id, kind, winner_user_id, reason, result_ids) VALUES ($1, 'WIN', $2, 'HIGHER_SCORE', $3::jsonb)`,
        [runId, bm.player1_id, JSON.stringify([r1, r2])],
      );
      await service.applyDecision(runId);
    }
  }
  throw new Error("Bracket did not settle within guard iterations");
}

async function main() {
  const cleanup = await tournamentTestDatabase();
  process.env.ENABLE_COIN_TOURNAMENTS = "true";

  const app = express();
  app.use(httpSecurity, cors(corsOptions), cookieParser(), express.json());
  app.use("/api/competitions", competitionsRouter);
  app.use(((err: unknown, _req: unknown, res: express.Response, _next: express.NextFunction) => {
    console.error("[private-tournaments-db-check] unhandled error:", err);
    res.status(500).json({ error: "Internal server error" });
  }) as express.ErrorRequestHandler);

  const server = createServer(app);
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", () => resolve()));
  const base = `http://127.0.0.1:${(server.address() as any).port}`;

  const suffix = randomUUID().slice(0, 8);
  const hostId = `pt_host_${suffix}`;
  const friend1Id = `pt_f1_${suffix}`;
  const friend2Id = `pt_f2_${suffix}`;
  const friend3Id = `pt_f3_${suffix}`;
  const extraId = `pt_ext_${suffix}`;
  const outsiderId = `pt_out_${suffix}`;
  const poorId = `pt_poor_${suffix}`;
  const capHostId = `pt_cap_${suffix}`;
  const pwHash = await hashPassword("PrivateTourn-Pass1!");

  await pool.query(
    `INSERT INTO users (id, username, email, password_hash, role, status, is_email_verified) VALUES
      ($1, $1::text, $1::text || '@example.invalid', $9, 'user', 'active', true),
      ($2, $2::text, $2::text || '@example.invalid', $9, 'user', 'active', true),
      ($3, $3::text, $3::text || '@example.invalid', $9, 'user', 'active', true),
      ($4, $4::text, $4::text || '@example.invalid', $9, 'user', 'active', true),
      ($5, $5::text, $5::text || '@example.invalid', $9, 'user', 'active', true),
      ($6, $6::text, $6::text || '@example.invalid', $9, 'user', 'active', true),
      ($7, $7::text, $7::text || '@example.invalid', $9, 'user', 'active', true),
      ($8, $8::text, $8::text || '@example.invalid', $9, 'user', 'active', true)`,
    [hostId, friend1Id, friend2Id, friend3Id, extraId, outsiderId, poorId, capHostId, pwHash],
  );

  for (const uid of [hostId, friend1Id, friend2Id, friend3Id, extraId, outsiderId, capHostId]) {
    await seedCoins(uid, 1000, `seed_initial_${uid}`);
  }
  await seedCoins(poorId, 20, `seed_poor_${poorId}`);

  const cookieFor = (uid: string) => `${SESSION_COOKIE_NAME}=${signSessionToken({ sub: uid }, pwHash)}`;
  const hostCookie = cookieFor(hostId);
  const friend1Cookie = cookieFor(friend1Id);
  const outsiderCookie = cookieFor(outsiderId);
  const poorCookie = cookieFor(poorId);
  const capHostCookie = cookieFor(capHostId);

  const call = (path: string, method = "GET", cookie?: string, body?: unknown) =>
    fetch(base + path, {
      method,
      headers: {
        ...(cookie ? { Cookie: cookie } : {}),
        ...(body !== undefined ? { "Content-Type": "application/json" } : {}),
      },
      body: body === undefined ? undefined : JSON.stringify(body),
    });

  const service = new TournamentService();

  try {
    // 1. Auth & validation rejections
    check(
      "Unauthenticated POST /api/competitions/private rejected (401)",
      (await call("/api/competitions/private", "POST", undefined, { gameId: "space-blaster", participantCapacity: 4, entryFeeCoins: 50 })).status === 401,
    );
    check(
      "Non-COINS currency rejected (400)",
      (await call("/api/competitions/private", "POST", hostCookie, { gameId: "space-blaster", participantCapacity: 4, entryFeeCoins: 50, currency: "GEL" })).status === 400,
    );
    check(
      "Negative entryFeeCoins rejected (400)",
      (await call("/api/competitions/private", "POST", hostCookie, { gameId: "space-blaster", participantCapacity: 4, entryFeeCoins: -10 })).status === 400,
    );
    check(
      "EntryFeeCoins > 10,000 rejected (400)",
      (await call("/api/competitions/private", "POST", hostCookie, { gameId: "space-blaster", participantCapacity: 4, entryFeeCoins: 10001 })).status === 400,
    );
    check(
      "Fractional entryFeeCoins rejected (400)",
      (await call("/api/competitions/private", "POST", hostCookie, { gameId: "space-blaster", participantCapacity: 4, entryFeeCoins: 25.5 })).status === 400,
    );

    const poorRes = await call("/api/competitions/private", "POST", poorCookie, {
      gameId: "space-blaster",
      participantCapacity: 2,
      entryFeeCoins: 50,
    });
    const poorRooms = await pool.query(`SELECT COUNT(*)::int AS cnt FROM competition_instances ci JOIN competition_participants cp ON cp.instance_id = ci.id WHERE cp.user_id = $1`, [poorId]);
    check(
      "Insufficient Coins rejected (400) with zero leftover participant rows",
      poorRes.status === 400 && Number(poorRooms.rows[0]?.cnt ?? -1) === 0,
      `status=${poorRes.status}`,
    );

    // 2. Create 4-player 50 COINS private tournament
    const createRes = await call("/api/competitions/private", "POST", hostCookie, {
      gameId: "space-blaster",
      participantCapacity: 4,
      entryFeeCoins: 50,
      title: "<b>Squad</b> Night Cup",
    });
    const createJson = createRes.status === 201 ? ((await createRes.json()) as any) : null;
    const priv = createJson?.tournament;
    check(
      "POST /api/competitions/private creates 4-player 50 COINS room (201, no-store, 22-char base64url inviteCode, Seat 0 auto-seated)",
      createRes.status === 201 &&
        createRes.headers.get("cache-control") === "no-store" &&
        typeof priv?.inviteCode === "string" &&
        priv.inviteCode.length === 22 &&
        priv.entryFeeCoins === 50 &&
        priv.prizePoolCoins === 200 &&
        priv.currentParticipants === 1 &&
        priv.participants?.length === 1 &&
        priv.participants[0]?.username === hostId &&
        createJson?.availableCoins === 950 &&
        (await getCoinBalance(hostId)) === 950,
      `status=${createRes.status}, body=${JSON.stringify(createJson)}`,
    );

    if (priv?.inviteCode && priv?.templateId && priv?.instanceId) {
      // 3. Public catalog isolation & IDOR hardening
      const pubCoins = (await (await call("/api/competitions/templates?currency=COINS", "GET", hostCookie)).json()) as any;
      check(
        "Private tournament is excluded from public GET /api/competitions/templates?currency=COINS",
        Array.isArray(pubCoins.templates) && !pubCoins.templates.some((t: any) => t.id === priv.templateId),
      );
      check(
        "GET /api/competitions/templates/:id returns 404 for private template",
        (await call(`/api/competitions/templates/${priv.templateId}`, "GET", hostCookie)).status === 404,
      );
      check(
        "Outsider GET /api/competitions/instances/:id returns 404 (IDOR guard)",
        (await call(`/api/competitions/instances/${priv.instanceId}`, "GET", outsiderCookie)).status === 404,
      );
      const hostInstRes = await call(`/api/competitions/instances/${priv.instanceId}`, "GET", hostCookie);
      const hostInstJson = hostInstRes.status === 200 ? ((await hostInstRes.json()) as any) : null;
      check(
        "Participant GET /api/competitions/instances/:id returns 200 with privateTournament metadata",
        hostInstRes.status === 200 && hostInstJson?.instance?.privateTournament?.inviteCode === priv.inviteCode,
      );

      // Public guest preview via invite code (no PII / email leaked)
      const guestPreviewRes = await call(`/api/competitions/private/${priv.inviteCode}`, "GET");
      const guestPreviewJson = guestPreviewRes.status === 200 ? ((await guestPreviewRes.json()) as any) : null;
      const previewStr = JSON.stringify(guestPreviewJson ?? {});
      check(
        "GET /api/competitions/private/:code returns 200 (no-store) for guests without leaking email/PII",
        guestPreviewRes.status === 200 &&
          guestPreviewRes.headers.get("cache-control") === "no-store" &&
          guestPreviewJson?.tournament?.title === "<b>Squad</b> Night Cup" &&
          !previewStr.includes("@example.invalid"),
      );

      // 4. Invite authorization & concurrent joins & 1-to-1 single-instance lock
      let missingCodeErr = "";
      try {
        await (service.join as any)(priv.templateId, friend1Id);
      } catch (e: any) {
        missingCodeErr = e?.code ?? e?.message ?? "";
      }
      check("Join private tournament without inviteCode rejected (INVITE_INVALID)", missingCodeErr === "INVITE_INVALID", `err=${missingCodeErr}`);

      let wrongCodeErr = "";
      try {
        await (service.join as any)(priv.templateId, friend1Id, Date.now(), { inviteCode: "wrong_invite_code_123456" });
      } catch (e: any) {
        wrongCodeErr = e?.code ?? e?.message ?? "";
      }
      check("Join private tournament with wrong inviteCode rejected (INVITE_INVALID)", wrongCodeErr === "INVITE_INVALID", `err=${wrongCodeErr}`);

      // 3 friends join concurrently with valid inviteCode -> fills single instance
      const joinResults = await Promise.all([
        (service.join as any)(priv.templateId, friend1Id, Date.now(), { inviteCode: priv.inviteCode }),
        (service.join as any)(priv.templateId, friend2Id, Date.now(), { inviteCode: priv.inviteCode }),
        (service.join as any)(priv.templateId, friend3Id, Date.now(), { inviteCode: priv.inviteCode }),
      ]);
      const instCountAfterFill = await pool.query(`SELECT COUNT(*)::int AS cnt FROM competition_instances WHERE template_id = $1`, [priv.templateId]);
      check(
        "3 concurrent friends join with valid inviteCode filling single 4-seat instance",
        joinResults.every((r: any) => r.instanceId === priv.instanceId) && Number(instCountAfterFill.rows[0]?.cnt) === 1,
      );

      // 5th player rejected with CYCLE_FULL and creates zero clone instances
      let fifthErr = "";
      try {
        await (service.join as any)(priv.templateId, extraId, Date.now(), { inviteCode: priv.inviteCode });
      } catch (e: any) {
        fifthErr = e?.code ?? e?.message ?? "";
      }
      const instCountAfterFifth = await pool.query(`SELECT COUNT(*)::int AS cnt FROM competition_instances WHERE template_id = $1`, [priv.templateId]);
      check(
        "5th player join rejected (CYCLE_FULL) and spawns zero clone instances",
        fifthErr === "CYCLE_FULL" && Number(instCountAfterFifth.rows[0]?.cnt) === 1,
        `err=${fifthErr}, count=${instCountAfterFifth.rows[0]?.cnt}`,
      );

      // 5. Full 4-player bracket execution -> SETTLED, exact 200 COINS awarded (0% rake), excluded from /recent-winners
      const championId = await completeBracket(service, priv.instanceId);
      const balancesAfter = await Promise.all([hostId, friend1Id, friend2Id, friend3Id].map(getCoinBalance));
      const totalCoinsAfter = balancesAfter.reduce((sum, v) => sum + v, 0);
      const championBal = await getCoinBalance(championId);
      const recentWinnersRes = await call("/api/competitions/recent-winners?limit=25", "GET");
      const recentWinnersJson = (await recentWinnersRes.json()) as any;
      check(
        "4-player private bracket settles with 0% rake (champion +150 net = 1150, total conserved = 4000)",
        championBal === 1150 && totalCoinsAfter === 4000,
        `champ=${championBal}, total=${totalCoinsAfter}`,
      );
      check(
        "Private tournament champion is excluded from public GET /api/competitions/recent-winners",
        Array.isArray(recentWinnersJson?.winners) && !recentWinnersJson.winners.some((w: any) => w.username === championId),
      );

      // 6. Free (0 COINS) 2-player private tournament full lifecycle -> SETTLED cleanly
      const hostBalBeforeFree = await getCoinBalance(hostId);
      const f1BalBeforeFree = await getCoinBalance(friend1Id);
      const freeCreateRes = await call("/api/competitions/private", "POST", hostCookie, {
        gameId: "cyber-hopper",
        participantCapacity: 2,
        entryFeeCoins: 0,
        title: "Free Practice Bracket",
      });
      const freeJson = freeCreateRes.status === 201 ? ((await freeCreateRes.json()) as any) : null;
      if (freeJson?.tournament) {
        await (service.join as any)(freeJson.tournament.templateId, friend1Id, Date.now(), { inviteCode: freeJson.tournament.inviteCode });
        const freeChamp = await completeBracket(service, freeJson.tournament.instanceId);
        check(
          "Free (0 COINS) 2-player private tournament completes & settles cleanly with zero ledger errors",
          Boolean(freeChamp) &&
            (await getCoinBalance(hostId)) === hostBalBeforeFree &&
            (await getCoinBalance(friend1Id)) === f1BalBeforeFree,
        );
      } else {
        check("Free (0 COINS) 2-player private tournament created", false, `status=${freeCreateRes.status}`);
      }

      // 7. Host cancellation on unfilled room refunds 100% of Coins to host & friend; outsider cancel rejected
      const balHostBeforeCancel = await getCoinBalance(hostId);
      const balF1BeforeCancel = await getCoinBalance(friend1Id);
      const cancelRoomRes = await call("/api/competitions/private", "POST", hostCookie, {
        gameId: "stack-tower",
        participantCapacity: 4,
        entryFeeCoins: 100,
        title: "Cancel Refund Check",
      });
      const cancelRoom = cancelRoomRes.status === 201 ? ((await cancelRoomRes.json()) as any).tournament : null;
      if (cancelRoom) {
        await (service.join as any)(cancelRoom.templateId, friend1Id, Date.now(), { inviteCode: cancelRoom.inviteCode });
        const outsiderCancel = await call(`/api/competitions/private/${cancelRoom.inviteCode}/cancel`, "POST", outsiderCookie, {});
        check("Outsider cancel rejected (403/404)", outsiderCancel.status === 403 || outsiderCancel.status === 404, `status=${outsiderCancel.status}`);

        const hostCancel = await call(`/api/competitions/private/${cancelRoom.inviteCode}/cancel`, "POST", hostCookie, {});
        check(
          "Host cancel refunds 100% of Coins to host and joined friend",
          hostCancel.status === 200 &&
            (await getCoinBalance(hostId)) === balHostBeforeCancel &&
            (await getCoinBalance(friend1Id)) === balF1BeforeCancel,
          `status=${hostCancel.status}`,
        );
      } else {
        check("Cancel room created", false);
      }

      // 8. Active hosted room cap (3 allowed, 4th returns 429) + expiry timeout auto-refund
      const capStatuses: number[] = [];
      const capRooms: any[] = [];
      for (let i = 0; i < 4; i++) {
        const r = await call("/api/competitions/private", "POST", capHostCookie, {
          gameId: "neon-snake",
          participantCapacity: 4,
          entryFeeCoins: 25,
          title: `Cap Room ${i + 1}`,
        });
        capStatuses.push(r.status);
        if (r.status === 201) capRooms.push(((await r.json()) as any).tournament);
      }
      check(
        "Active host cap allows 3 open private tournaments and rejects 4th with 429",
        capStatuses.slice(0, 3).every((s) => s === 201) && capStatuses[3] === 429,
        `statuses=${capStatuses.join(",")}`,
      );

      // Check GET /api/competitions/private/mine returns host's 3 active rooms
      const mineRes = await call("/api/competitions/private/mine", "GET", capHostCookie);
      const mineJson = mineRes.status === 200 ? ((await mineRes.json()) as any) : null;
      check(
        "GET /api/competitions/private/mine lists host's private tournaments (no-store)",
        mineRes.status === 200 && mineRes.headers.get("cache-control") === "no-store" && mineJson?.tournaments?.length === 3,
      );

      // Expiry timeout (> 30m) voids unfilled room and returns 100% Coins
      if (capRooms[0]) {
        const balBeforeExp = await getCoinBalance(capHostId);
        await service.process(capRooms[0].instanceId, Date.now() + 31 * 60 * 1000);
        const balAfterExp = await getCoinBalance(capHostId);
        const expRow = (await pool.query(`SELECT status FROM competition_instances WHERE id = $1`, [capRooms[0].instanceId])).rows[0];
        check(
          "Expired unfilled private tournament auto-voids and refunds 100% Coins",
          expRow?.status === "VOIDED" && balAfterExp === balBeforeExp + 25,
          `status=${expRow?.status}, before=${balBeforeExp}, after=${balAfterExp}`,
        );
      }

      // 9. Concurrency test: 5 simultaneous private tournament creations across distinct hosts
      // (exceeding lockPool max: 4) must all succeed with zero pool-starvation deadlock.
      const concIds = [0, 1, 2, 3, 4].map((idx) => `pt_c${idx}_${suffix}`);
      for (const uid of concIds) {
        await pool.query(
          `INSERT INTO users (id, username, email, password_hash, role, status, is_email_verified)
           VALUES ($1, $1::text, $1::text || '@example.invalid', $2, 'user', 'active', true)`,
          [uid, pwHash],
        );
        await seedCoins(uid, 500, `seed_conc_${uid}`);
      }
      const concurrentCreates = await Promise.all(
        concIds.map(async (uid, idx) => {
          const res = await call("/api/competitions/private", "POST", cookieFor(uid), {
            gameId: "space-blaster",
            participantCapacity: 2,
            entryFeeCoins: 10,
            title: `Concurrent Cup ${idx}`,
          });
          const body = (await res.json().catch(() => ({}))) as any;
          return { status: res.status, inviteCode: body?.tournament?.inviteCode };
        }),
      );
      check(
        "5 simultaneous POST /api/competitions/private creates succeed without lockPool deadlock",
        concurrentCreates.every((r) => r.status === 201 && typeof r.inviteCode === "string"),
        `statuses=${concurrentCreates.map((r) => r.status).join(",")}`,
      );

      // 10. Strict dual-currency isolation: zero writes to sandbox_* or commercial_* tables
      const isolationCounts = await pool.query<{ cnt: number }>(`
        SELECT (
          (SELECT COUNT(*) FROM sandbox_ledger_entries) +
          (SELECT COUNT(*) FROM sandbox_entry_reservations) +
          (SELECT COUNT(*) FROM commercial_operations) +
          (SELECT COUNT(*) FROM commercial_postings)
        )::int AS cnt
      `);
      check(
        "Zero rows written to sandbox_ledger_entries, sandbox_entry_reservations, commercial_operations, or commercial_postings",
        Number(isolationCounts.rows[0]?.cnt ?? -1) === 0,
        `cnt=${isolationCounts.rows[0]?.cnt}`,
      );
    } else {
      check("Skipped downstream private tournament lifecycle checks because POST /api/competitions/private failed", false);
    }
  } finally {
    if (server.listening) {
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
    await cleanup();
  }

  console.log(`\nPrivate tournaments DB integration check: ${passed} PASS, ${failed} FAIL`);
  if (failed > 0) process.exit(1);
}

main().catch((err) => {
  console.error("Fatal error in private-tournaments-db-check:", err);
  process.exit(1);
});
