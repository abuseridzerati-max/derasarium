// Guard with centralized disposable database check before anything else
import "./require-disposable-test-database.ts";
import { tournamentTestDatabase } from "./tournament-test-database.ts";

import { randomUUID } from "node:crypto";
import { createServer } from "node:http";
import cookieParser from "cookie-parser";
import cors from "cors";
import express from "express";
import {
  CURRENT_POLICY_VERSIONS,
  type AdminPartnersOverviewResponse,
  type PartnerDashboardResponse,
  type PartnerLedgerPageResponse,
  type PartnerPlayersPageResponse,
} from "@derasarium/shared";
import { pool } from "../packages/server/src/db/client";
import { hashPassword } from "../packages/server/src/auth/password";
import { SESSION_COOKIE_NAME, signEmailVerificationToken, signSessionToken } from "../packages/server/src/auth/jwt";
import { ADMIN_SESSION_COOKIE_NAME } from "../packages/server/src/auth/middleware";
import { corsOptions } from "../packages/server/src/config/cors";
import { httpSecurity } from "../packages/server/src/config/httpSecurity";
import { authRouter } from "../packages/server/src/routes/auth";
import { usersRouter } from "../packages/server/src/routes/users";
import { partnerRouter } from "../packages/server/src/routes/partner";
import { adminRouter } from "../packages/server/src/routes/admin";
import {
  accruePartnerCommissionsForSettledTournament,
  syncPartnerStatementLifecycle,
} from "../packages/server/src/partners/partnerService";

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

async function seedUser(
  id: string,
  username: string,
  pwHash: string,
  role: "OWNER" | "ADMIN" | "MODERATOR" | "SUPPORT" | "partner" | "user" = "user",
  createdAt?: Date,
): Promise<void> {
  await pool.query(
    `INSERT INTO users (id, username, email, password_hash, role, status, is_email_verified, created_at)
     VALUES ($1, $2, $3, $4, $5, 'active', true, $6)`,
    [id, username, `${username}@partner-test.example`, pwHash, role, createdAt ?? new Date()],
  );
}

async function seedSandboxFunding(userId: string, eventType: string, amountMinor: number): Promise<void> {
  const ref = `ref_${randomUUID().slice(0, 12)}`;
  const idem = `idem_${randomUUID().slice(0, 12)}`;
  await pool.query(
    `INSERT INTO sandbox_ledger_entries (id, accounting_reference_id, idempotency_key, user_id, account_id, event_type, currency, amount_minor, balance_type, description)
     VALUES
      ($1, $2, $3, NULL, 'platform:treasury:GEL', $4, 'GEL', $5, 'AVAILABLE', 'Test treasury debit'),
      ($6, $2, $7, $8, $9, $4, 'GEL', $10, 'AVAILABLE', 'Test player funding credit')`,
    [
      `sle_tr_${randomUUID().slice(0, 12)}`,
      ref,
      `${idem}_tr`,
      eventType,
      -amountMinor,
      `sle_pl_${randomUUID().slice(0, 12)}`,
      `${idem}_pl`,
      userId,
      `user:${userId}:GEL`,
      amountMinor,
    ],
  );
}

async function seedTournamentInstance(params: {
  id: string;
  templateId: string;
  title: string;
  gameId: string;
  currency: "GEL" | "COINS";
  entryFeeMinor: number;
  capacity: number;
  status: string;
  participants: string[];
  settledAt?: Date;
}): Promise<void> {
  await pool.query(
    `INSERT INTO competition_templates (id, game_id, title, format, participant_capacity, currency, entry_fee_minor, rules_version, skill_assessment_version, jurisdiction, enabled)
     VALUES ($1, $2, $3, 'TOURNAMENT_BRACKET', $4, $5, $6, 'v1', 'knockout-v1', 'GE', true)
     ON CONFLICT (id) DO NOTHING`,
    [params.templateId, params.gameId, params.title, params.capacity, params.currency, params.entryFeeMinor],
  );
  await pool.query(
    `INSERT INTO competition_instances (id, template_id, game_id, format, participant_capacity, currency, entry_fee_minor, rules_version, skill_assessment_version, jurisdiction, status, current_participants, winner_user_id, settled_at)
     VALUES ($1, $2, $3, 'TOURNAMENT_BRACKET', $4, $5, $6, 'v1', 'knockout-v1', 'GE', $7, $8, $9, $10)`,
    [
      params.id,
      params.templateId,
      params.gameId,
      params.capacity,
      params.currency,
      params.entryFeeMinor,
      params.status,
      params.participants.length,
      params.participants[0] ?? null,
      params.settledAt ?? new Date(),
    ],
  );
  for (let i = 0; i < params.participants.length; i++) {
    await pool.query(
      `INSERT INTO competition_participants (id, instance_id, user_id, seat_index, entry_fee_minor, status)
       VALUES ($1, $2, $3, $4, $5, 'SUBMITTED')`,
      [`part_${randomUUID().slice(0, 12)}`, params.id, params.participants[i], i, params.entryFeeMinor],
    );
  }
}

async function main() {
  console.log("=== Partner Referrals, Commissions & Net-10 DB Integration Check ===\n");
  const cleanup = await tournamentTestDatabase();

  const app = express();
  app.use(httpSecurity, cors(corsOptions), cookieParser(), express.json());
  app.use("/api/auth", authRouter);
  app.use("/api/users", usersRouter);
  app.use("/api/partner", partnerRouter);
  app.use("/api/admin", adminRouter);

  const server = createServer(app);
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", () => resolve()));
  const base = `http://127.0.0.1:${(server.address() as { port: number }).port}`;

  try {
    const suffix = randomUUID().slice(0, 8);
    const pw = "PartnerTestPass123!";
    const pwHash = await hashPassword(pw);

    const adminId = `adm_${suffix}`;
    const partnerAUserId = `ptn_a_${suffix}`;
    const partnerBUserId = `ptn_b_${suffix}`;
    const suspendedPartnerUserId = `ptn_s_${suffix}`;
    const plainUserId = `usr_plain_${suffix}`;
    const oldUserId = `usr_old_${suffix}`;

    await seedUser(adminId, `adm_${suffix}`, pwHash, "ADMIN");
    await seedUser(partnerAUserId, `rep_alpha_${suffix}`, pwHash, "user");
    await seedUser(partnerBUserId, `rep_beta_${suffix}`, pwHash, "user");
    await seedUser(suspendedPartnerUserId, `rep_susp_${suffix}`, pwHash, "user");
    await seedUser(plainUserId, `plain_${suffix}`, pwHash, "user");
    await seedUser(oldUserId, `old_${suffix}`, pwHash, "user", new Date(Date.now() - 26 * 60 * 60 * 1000));

    const adminToken = signSessionToken({ sub: adminId, sessionPurpose: "admin" }, pwHash);
    const adminCookie = `${ADMIN_SESSION_COOKIE_NAME}=${adminToken}`;

    // -----------------------------------------------------------------------
    // 1. Partner Profile CRUD & RBAC Isolation
    // -----------------------------------------------------------------------
    console.log("1. Partner Profile CRUD & RBAC Isolation");

    const createPartnerARes = await fetch(`${base}/api/admin/partners`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Cookie: adminCookie },
      body: JSON.stringify({
        userId: partnerAUserId,
        slug: `alpha_${suffix}`,
        promoCode: `ALPHA_${suffix.toUpperCase()}`,
        status: "ACTIVE",
        reason: "Onboard partner rep Alpha",
      }),
    });
    const createPartnerABody = await createPartnerARes.json().catch(() => ({})) as any;
    check(
      "Admin creates Partner A profile (201/200) with default 500 bps",
      (createPartnerARes.status === 201 || createPartnerARes.status === 200) &&
        createPartnerABody?.partner?.slug === `alpha_${suffix}` &&
        createPartnerABody?.partner?.commissionRateBps === 500,
      `status=${createPartnerARes.status} body=${JSON.stringify(createPartnerABody)}`,
    );
    const partnerAId = createPartnerABody?.partner?.id as string | undefined;

    const createPartnerBRes = await fetch(`${base}/api/admin/partners`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Cookie: adminCookie },
      body: JSON.stringify({
        userId: partnerBUserId,
        slug: `beta_${suffix}`,
        promoCode: `BETA_${suffix.toUpperCase()}`,
        status: "ACTIVE",
        reason: "Onboard partner rep Beta",
      }),
    });
    const createPartnerBBody = await createPartnerBRes.json().catch(() => ({})) as any;
    const partnerBId = createPartnerBBody?.partner?.id as string | undefined;
    check("Admin creates Partner B profile", createPartnerBRes.status === 201 || createPartnerBRes.status === 200);

    const createSuspRes = await fetch(`${base}/api/admin/partners`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Cookie: adminCookie },
      body: JSON.stringify({
        userId: suspendedPartnerUserId,
        slug: `susp_${suffix}`,
        promoCode: `SUSP_${suffix.toUpperCase()}`,
        status: "SUSPENDED",
        reason: "Create suspended partner for RBAC test",
      }),
    });
    check("Admin creates Suspended Partner profile", createSuspRes.status === 201 || createSuspRes.status === 200);

    // Duplicate slug rejected with 409
    const dupSlugRes = await fetch(`${base}/api/admin/partners`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Cookie: adminCookie },
      body: JSON.stringify({
        userId: plainUserId,
        slug: `alpha_${suffix}`,
        promoCode: `UNIQUE_${suffix.toUpperCase()}`,
        status: "ACTIVE",
        reason: "Duplicate slug attempt",
      }),
    });
    check("Duplicate partner slug rejected with 409", dupSlugRes.status === 409, `got ${dupSlugRes.status}`);

    // Partner user role is now 'partner' and cannot log into /api/admin/login
    const partnerAdminLoginRes = await fetch(`${base}/api/admin/login`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ username: `rep_alpha_${suffix}`, password: pw }),
    });
    check("Partner account is rejected from /api/admin/login with 401", partnerAdminLoginRes.status === 401, `got ${partnerAdminLoginRes.status}`);

    const partnerACookie = `${SESSION_COOKIE_NAME}=${signSessionToken({ sub: partnerAUserId }, pwHash)}`;
    const partnerBCookie = `${SESSION_COOKIE_NAME}=${signSessionToken({ sub: partnerBUserId }, pwHash)}`;
    const suspCookie = `${SESSION_COOKIE_NAME}=${signSessionToken({ sub: suspendedPartnerUserId }, pwHash)}`;
    const plainCookie = `${SESSION_COOKIE_NAME}=${signSessionToken({ sub: plainUserId }, pwHash)}`;
    const oldCookie = `${SESSION_COOKIE_NAME}=${signSessionToken({ sub: oldUserId }, pwHash)}`;

    const suspDashRes = await fetch(`${base}/api/partner/dashboard`, { headers: { Cookie: suspCookie } });
    check("Suspended partner receives 403 on /api/partner/dashboard", suspDashRes.status === 403, `got ${suspDashRes.status}`);

    const nonPartnerDashRes = await fetch(`${base}/api/partner/dashboard`, { headers: { Cookie: plainCookie } });
    check("Non-partner player receives 403 on /api/partner/dashboard", nonPartnerDashRes.status === 403, `got ${nonPartnerDashRes.status}`);

    // -----------------------------------------------------------------------
    // 2. Permanent Lifetime Attachment, 24h Window, Anti-Self-Ref & Immutability
    // -----------------------------------------------------------------------
    console.log("\n2. Permanent Lifetime Attachment, 24h Window, Anti-Self-Ref & DB Immutability");

    // Signup with ?ref=<slug>
    const p1Email = `nikita_${suffix}@partner-test.example`;
    const p1Username = `nikita_${suffix.slice(0, 6)}`;
    const p1VerifyToken = signEmailVerificationToken(p1Email);
    const signupSlugRes = await fetch(`${base}/api/auth/signup`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        username: p1Username,
        password: pw,
        email: p1Email,
        acceptedPolicies: { termsVersion: CURRENT_POLICY_VERSIONS.TERMS, privacyVersion: CURRENT_POLICY_VERSIONS.PRIVACY },
        verificationToken: p1VerifyToken,
        referralCode: `alpha_${suffix}`,
        referralCodeSource: "auto",
      }),
    });
    const signupSlugBody = await signupSlugRes.json().catch(() => ({})) as any;
    const player1Id = signupSlugBody?.user?.id as string | undefined;
    check(
      "Signup with ?ref=<slug> attaches referred_by_partner_id permanently",
      signupSlugRes.status === 201 && signupSlugBody?.user?.referredByPartnerAttached === true && Boolean(player1Id),
      `status=${signupSlugRes.status} body=${JSON.stringify(signupSlugBody)}`,
    );

    // Signup with manual promo code for Partner A (player 2 — will test wallet rollover)
    const p2Email = `player92_${suffix}@partner-test.example`;
    const p2Username = `player92_${suffix.slice(0, 4)}`;
    const p2VerifyToken = signEmailVerificationToken(p2Email);
    const signupCodeRes = await fetch(`${base}/api/auth/signup`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        username: p2Username,
        password: pw,
        email: p2Email,
        acceptedPolicies: { termsVersion: CURRENT_POLICY_VERSIONS.TERMS, privacyVersion: CURRENT_POLICY_VERSIONS.PRIVACY },
        verificationToken: p2VerifyToken,
        referralCode: `ALPHA_${suffix.toUpperCase()}`,
        referralCodeSource: "manual",
      }),
    });
    const signupCodeBody = await signupCodeRes.json().catch(() => ({})) as any;
    const player2Id = signupCodeBody?.user?.id as string | undefined;
    check(
      "Signup with manual uppercase promo code attaches Partner A",
      signupCodeRes.status === 201 && signupCodeBody?.user?.referredByPartnerAttached === true && Boolean(player2Id),
    );

    // Manual invalid code rejected with 400
    const badManualEmail = `badref_${suffix}@partner-test.example`;
    const badManualRes = await fetch(`${base}/api/auth/signup`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        username: `badref_${suffix.slice(0, 5)}`,
        password: pw,
        email: badManualEmail,
        acceptedPolicies: { termsVersion: CURRENT_POLICY_VERSIONS.TERMS, privacyVersion: CURRENT_POLICY_VERSIONS.PRIVACY },
        verificationToken: signEmailVerificationToken(badManualEmail),
        referralCode: "NONEXISTENT_CODE",
        referralCodeSource: "manual",
      }),
    });
    check("Manual invalid referral code at signup rejected with 400", badManualRes.status === 400, `got ${badManualRes.status}`);

    // One-time 24h post-signup attachment via POST /api/users/me/referral (attach plainUserId to Partner B)
    const postAttachRes = await fetch(`${base}/api/users/me/referral`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Cookie: plainCookie },
      body: JSON.stringify({ referralCode: `BETA_${suffix.toUpperCase()}` }),
    });
    check(
      "One-time 24h post-signup attachment succeeds (200) with Cache-Control: no-store",
      postAttachRes.status === 200 && postAttachRes.headers.get("cache-control")?.includes("no-store"),
      `status=${postAttachRes.status}`,
    );

    // Re-attachment rejected with 409
    const reAttachRes = await fetch(`${base}/api/users/me/referral`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Cookie: plainCookie },
      body: JSON.stringify({ referralCode: `ALPHA_${suffix.toUpperCase()}` }),
    });
    check("Second referral attachment attempt rejected with 409", reAttachRes.status === 409, `got ${reAttachRes.status}`);

    // Account older than 24h rejected with 400
    const expiredAttachRes = await fetch(`${base}/api/users/me/referral`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Cookie: oldCookie },
      body: JSON.stringify({ referralCode: `ALPHA_${suffix.toUpperCase()}` }),
    });
    check("Post-signup attachment after 24h rejected with 400", expiredAttachRes.status === 400, `got ${expiredAttachRes.status}`);

    // Self-referral rejected with 400
    const selfRefRes = await fetch(`${base}/api/users/me/referral`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Cookie: partnerACookie },
      body: JSON.stringify({ referralCode: `ALPHA_${suffix.toUpperCase()}` }),
    });
    check("Self-referral attempt via API rejected with 400", selfRefRes.status === 400, `got ${selfRefRes.status}`);

    // DB-level immutability trigger rejects raw SQL overwrite
    let dbOverwriteRejected = false;
    if (player1Id && partnerBId) {
      try {
        await pool.query(`UPDATE users SET referred_by_partner_id = $1 WHERE id = $2`, [partnerBId, player1Id]);
      } catch {
        dbOverwriteRejected = true;
      }
    }
    check("DB trigger rejects raw SQL overwrite of users.referred_by_partner_id", dbOverwriteRejected);

    // DB-level anti-self-referral trigger rejects raw SQL self-referral
    let dbSelfRefRejected = false;
    if (partnerAId) {
      try {
        await pool.query(`UPDATE users SET referred_by_partner_id = $1 WHERE id = $2`, [partnerAId, partnerAUserId]);
      } catch {
        dbSelfRefRejected = true;
      }
    }
    check("DB trigger rejects raw SQL self-referral on users", dbSelfRefRejected);

    // -----------------------------------------------------------------------
    // 3. Settlement-Triggered Commissions, Rollover, Exclusions & Idempotency
    // -----------------------------------------------------------------------
    console.log("\n3. Settlement-Triggered Commissions, Rollover, Exclusions, Rep Co-Play & Idempotency");

    // Seed a 3rd referred player funded ONLY by PROMO_BONUS
    const promoPlayerId = `usr_promo_${suffix}`;
    await seedUser(promoPlayerId, `promo_${suffix.slice(0, 6)}`, pwHash, "user");
    if (partnerAId) {
      await pool.query(`UPDATE users SET referred_by_partner_id = $1, referred_at = now() WHERE id = $2`, [partnerAId, promoPlayerId]);
    }

    if (player1Id && player2Id) {
      // Player 1: real deposit/funding grant (DEPOSIT_CASH)
      await seedSandboxFunding(player1Id, "FUNDING_GRANT", 2000);
      // Player 2: reinvested winnings only (WALLET_WINNINGS)
      await seedSandboxFunding(player2Id, "PRIZE_PAYOUT", 2000);
      // Promo player: PROMO_BONUS only (excluded -> 0 GEL commission)
      await seedSandboxFunding(promoPlayerId, "PROMO_BONUS", 2000);
      // Partner A: funded so partner can play alongside their own referral
      await seedSandboxFunding(partnerAUserId, "FUNDING_GRANT", 2000);
    }

    const decSettledAt = new Date("2026-12-15T14:00:00.000Z");
    const tPaidId = `inst_paid_${suffix}`;
    if (player1Id && player2Id) {
      await seedTournamentInstance({
        id: tPaidId,
        templateId: `tmpl_paid_${suffix}`,
        title: "Alpha GEL 4-Player Cup",
        gameId: "space-blaster",
        currency: "GEL",
        entryFeeMinor: 1000,
        capacity: 4,
        status: "SETTLED",
        participants: [player1Id, player2Id, promoPlayerId, partnerAUserId],
        settledAt: decSettledAt,
      });

      const client = await pool.connect();
      try {
        await client.query("BEGIN");
        const r1 = await accruePartnerCommissionsForSettledTournament(client, {
          tournamentId: tPaidId,
          gameId: "space-blaster",
          provenance: "SANDBOX",
          currency: "GEL",
          entryFeeMinor: 1000,
          grossMarginMinor: 800,
          participantCapacity: 4,
          settledAt: decSettledAt,
        });
        await client.query("COMMIT");

        // Duplicate settlement callback test (idempotency)
        await client.query("BEGIN");
        const r2 = await accruePartnerCommissionsForSettledTournament(client, {
          tournamentId: tPaidId,
          gameId: "space-blaster",
          provenance: "SANDBOX",
          currency: "GEL",
          entryFeeMinor: 1000,
          grossMarginMinor: 800,
          participantCapacity: 4,
          settledAt: decSettledAt,
        });
        await client.query("COMMIT");

        check(
          "Settled paid GEL tournament credits exact 5% for DEPOSIT_CASH (50) + WALLET_WINNINGS (50), excludes PROMO_BONUS & partner's own seat",
          r1.insertedCount === 2 && r1.totalCommissionMinor === 100,
          `inserted=${r1.insertedCount} total=${r1.totalCommissionMinor}`,
        );
        check(
          "Duplicate settlement accrual call is strictly idempotent (0 duplicate rows)",
          r2.insertedCount === 0 && r2.totalCommissionMinor === 0,
          `dupInserted=${r2.insertedCount}`,
        );
      } finally {
        client.release();
      }
    }

    // Verify COINS, free GIFT, and CANCELLED/VOIDED tournaments produce 0 rows
    const tCoinsId = `inst_coins_${suffix}`;
    const tGiftId = `inst_gift_${suffix}`;
    const tVoidId = `inst_void_${suffix}`;
    if (player1Id && player2Id) {
      await seedTournamentInstance({
        id: tCoinsId,
        templateId: `tmpl_coins_${suffix}`,
        title: "Coins Cup",
        gameId: "space-blaster",
        currency: "COINS",
        entryFeeMinor: 100,
        capacity: 2,
        status: "SETTLED",
        participants: [player1Id, player2Id],
        settledAt: decSettledAt,
      });
      await seedTournamentInstance({
        id: tGiftId,
        templateId: `tmpl_gift_${suffix}`,
        title: "Free Gift Cup",
        gameId: "space-blaster",
        currency: "GEL",
        entryFeeMinor: 0,
        capacity: 2,
        status: "SETTLED",
        participants: [player1Id, player2Id],
        settledAt: decSettledAt,
      });
      await seedTournamentInstance({
        id: tVoidId,
        templateId: `tmpl_void_${suffix}`,
        title: "Cancelled GEL Cup",
        gameId: "space-blaster",
        currency: "GEL",
        entryFeeMinor: 1000,
        capacity: 2,
        status: "CANCELLED",
        participants: [player1Id, player2Id],
        settledAt: decSettledAt,
      });

      const client = await pool.connect();
      try {
        await client.query("BEGIN");
        const coinsRes = await accruePartnerCommissionsForSettledTournament(client, {
          tournamentId: tCoinsId,
          gameId: "space-blaster",
          provenance: "COINS",
          currency: "COINS",
          entryFeeMinor: 100,
          grossMarginMinor: 0,
          participantCapacity: 2,
          settledAt: decSettledAt,
        });
        const giftRes = await accruePartnerCommissionsForSettledTournament(client, {
          tournamentId: tGiftId,
          gameId: "space-blaster",
          provenance: "SANDBOX",
          currency: "GEL",
          entryFeeMinor: 0,
          grossMarginMinor: 0,
          participantCapacity: 2,
          settledAt: decSettledAt,
        });
        const voidRes = await accruePartnerCommissionsForSettledTournament(client, {
          tournamentId: tVoidId,
          gameId: "space-blaster",
          provenance: "SANDBOX",
          currency: "GEL",
          entryFeeMinor: 1000,
          grossMarginMinor: 200,
          participantCapacity: 2,
          settledAt: decSettledAt,
        });
        await client.query("COMMIT");

        check(
          "COINS, free GIFT (0 GEL), and CANCELLED tournaments produce strictly 0 commission rows",
          coinsRes.insertedCount === 0 && giftRes.insertedCount === 0 && voidRes.insertedCount === 0,
        );
      } finally {
        client.release();
      }
    }

    // Seed 6 head-to-head bracket matches between Partner A and player1Id in last 30d -> non-blocking admin alert
    if (player1Id) {
      for (let i = 0; i < 6; i++) {
        const h2hInstId = `inst_h2h_${i}_${suffix}`;
        await seedTournamentInstance({
          id: h2hInstId,
          templateId: `tmpl_h2h_${suffix}`,
          title: "H2H Bracket Alert Fixture",
          gameId: "space-blaster",
          currency: "COINS",
          entryFeeMinor: 100,
          capacity: 2,
          status: "SETTLED",
          participants: [partnerAUserId, player1Id],
          settledAt: new Date(Date.now() - 86_400_000),
        });
        await pool.query(
          `INSERT INTO competition_tournaments (instance_id, terms, provenance, state, completed_at)
           VALUES ($1, '{}'::jsonb, 'COINS', 'SETTLED', now() - interval '1 day')`,
          [h2hInstId],
        );
        await pool.query(
          `INSERT INTO competition_bracket_matches (id, instance_id, round, position, player1_id, player2_id, state, winner_user_id, completed_at)
           VALUES ($1, $2, 1, 0, $3, $4, 'COMPLETE', $3, now() - interval '1 day')`,
          [randomUUID(), h2hInstId, partnerAUserId, player1Id],
        );
      }
    }

    const adminOverviewRes = await fetch(`${base}/api/admin/partners`, { headers: { Cookie: adminCookie } });
    const adminOverview = await adminOverviewRes.json().catch(() => ({})) as AdminPartnersOverviewResponse;
    check(
      "Admin GET /api/admin/partners surfaces non-blocking >5 H2H 30d alert for Partner A + player1",
      adminOverviewRes.status === 200 &&
        Array.isArray(adminOverview.headToHeadAlerts) &&
        adminOverview.headToHeadAlerts.some(
          (a) => a.partnerId === partnerAId && a.playerUserId === player1Id && a.bracketMatchCount >= 6,
        ),
    );

    // -----------------------------------------------------------------------
    // 4. Monthly + Net-10 Lifecycle, Voiding & Mark-Paid Audit Logging
    // -----------------------------------------------------------------------
    console.log("\n4. Monthly + Net-10 Lifecycle, Chargeback Voiding & Payout");

    const ledgerRows = (adminOverview.ledger ?? []).filter((e) => e.partnerId === partnerAId);
    const statementsA = (adminOverview.statements ?? []).filter((s) => s.partnerId === partnerAId && s.periodMonth === "2026-12");
    const decStatement = statementsA[0];
    const player1LedgerEntry = ledgerRows.find((e) => e.playerUserId === player1Id);
    const player2LedgerEntry = ledgerRows.find((e) => e.playerUserId === player2Id);

    check(
      "Ledger classifies player1 as DEPOSIT_CASH and player2 as WALLET_WINNINGS",
      player1LedgerEntry?.fundingSource === "DEPOSIT_CASH" &&
        player2LedgerEntry?.fundingSource === "WALLET_WINNINGS",
      `p1=${player1LedgerEntry?.fundingSource} p2=${player2LedgerEntry?.fundingSource}`,
    );

    // Transition to Net-10 PENDING_AUDIT (2027-01-05)
    if (decStatement) {
      const c = await pool.connect();
      try {
        await c.query("BEGIN");
        await syncPartnerStatementLifecycle(c, new Date("2027-01-05T12:00:00.000Z"), partnerAId);
        await c.query("COMMIT");
      } finally {
        c.release();
      }
    }

    // Attempt early mark-paid during Net-10 window -> must fail with 409
    if (decStatement) {
      // Pass explicit server test date override via query/body? No, production route uses now().
      // Wait: since local clock is 2026-12-20, 2026-12 is currently ACCRUING, so calling mark-paid MUST return 409!
      const earlyPaidRes = await fetch(`${base}/api/admin/partners/statements/${decStatement.id}/mark-paid`, {
        method: "POST",
        headers: { "Content-Type": "application/json", Cookie: adminCookie },
        body: JSON.stringify({ payoutReference: "WIRE-TOO-EARLY" }),
      });
      check(
        "Early mark-paid before Day 11 of M+1 is rejected with 409",
        earlyPaidRes.status === 409,
        `got ${earlyPaidRes.status}`,
      );
    } else {
      check("Early mark-paid before Day 11 of M+1 is rejected with 409", false, "no decStatement");
    }

    // Void player1's ledger entry during Net-10 audit -> recalculates statement netPayableMinor from 100 to 50
    if (player1LedgerEntry) {
      const voidEntryRes = await fetch(`${base}/api/admin/partners/ledger/${player1LedgerEntry.id}/void`, {
        method: "POST",
        headers: { "Content-Type": "application/json", Cookie: adminCookie },
        body: JSON.stringify({ reason: "Bank chargeback dispute #CB-991" }),
      });
      const voidEntryBody = await voidEntryRes.json().catch(() => ({})) as any;
      check(
        "Admin void marks ledger entry VOIDED and recalculates monthly statement (100 -> 50 net payable)",
        voidEntryRes.status === 200 &&
          voidEntryBody?.entry?.status === "VOIDED" &&
          voidEntryBody?.statement?.accruedCommissionMinor === 100 &&
          voidEntryBody?.statement?.voidedCommissionMinor === 50 &&
          voidEntryBody?.statement?.netPayableMinor === 50,
        `status=${voidEntryRes.status} body=${JSON.stringify(voidEntryBody)}`,
      );

      // Verify immutable audit log row created
      const voidAudit = await pool.query(
        `SELECT 1 FROM admin_audit_logs WHERE action = 'ADMIN_PARTNER_VOID_COMMISSION' AND target_id = $1`,
        [player1LedgerEntry.id],
      );
      check("Admin void writes ADMIN_PARTNER_VOID_COMMISSION to admin_audit_logs", (voidAudit.rowCount ?? 0) === 1);
    } else {
      check("Admin void marks ledger entry VOIDED and recalculates monthly statement", false, "no player1LedgerEntry");
      check("Admin void writes ADMIN_PARTNER_VOID_COMMISSION to admin_audit_logs", false, "no player1LedgerEntry");
    }

    // Seed a mature prior-month (2026-10) tournament so Day 11+ (2026-11-11) is in the past relative to real clock -> READY_FOR_PAYOUT
    const octSettledAt = new Date("2026-10-15T12:00:00.000Z");
    const tOctId = `inst_oct_${suffix}`;
    if (player2Id) {
      await seedTournamentInstance({
        id: tOctId,
        templateId: `tmpl_oct_${suffix}`,
        title: "October Mature GEL Cup",
        gameId: "cyber-hopper",
        currency: "GEL",
        entryFeeMinor: 2000,
        capacity: 2,
        status: "SETTLED",
        participants: [player2Id, partnerAUserId],
        settledAt: octSettledAt,
      });
      const c = await pool.connect();
      try {
        await c.query("BEGIN");
        await accruePartnerCommissionsForSettledTournament(c, {
          tournamentId: tOctId,
          gameId: "cyber-hopper",
          provenance: "SANDBOX",
          currency: "GEL",
          entryFeeMinor: 2000,
          grossMarginMinor: 400,
          participantCapacity: 2,
          settledAt: octSettledAt,
        });
        await c.query("COMMIT");
      } finally {
        c.release();
      }
    }

    const overviewAfterOctRes = await fetch(`${base}/api/admin/partners`, { headers: { Cookie: adminCookie } });
    const overviewAfterOct = await overviewAfterOctRes.json().catch(() => ({})) as AdminPartnersOverviewResponse;
    const octStatement = (overviewAfterOct.statements ?? []).find(
      (s) => s.partnerId === partnerAId && s.periodMonth === "2026-10",
    );
    check(
      "Past-month (2026-10) statement automatically transitions to READY_FOR_PAYOUT after Day 11 UTC",
      octStatement?.status === "READY_FOR_PAYOUT" && octStatement?.netPayableMinor === 100,
      `status=${octStatement?.status} net=${octStatement?.netPayableMinor}`,
    );

    if (octStatement) {
      const markPaidRes = await fetch(`${base}/api/admin/partners/statements/${octStatement.id}/mark-paid`, {
        method: "POST",
        headers: { "Content-Type": "application/json", Cookie: adminCookie },
        body: JSON.stringify({ payoutReference: `BOG-WIRE-202611-${suffix}` }),
      });
      const markPaidBody = await markPaidRes.json().catch(() => ({})) as any;
      check(
        "Admin mark-paid marks READY_FOR_PAYOUT statement PAID with payoutReference & timestamp",
        markPaidRes.status === 200 &&
          markPaidBody?.statement?.status === "PAID" &&
          markPaidBody?.statement?.payoutReference === `BOG-WIRE-202611-${suffix}` &&
          Boolean(markPaidBody?.statement?.paidAt),
        `status=${markPaidRes.status} body=${JSON.stringify(markPaidBody)}`,
      );

      // Duplicate mark-paid rejected with 409
      const dupPaidRes = await fetch(`${base}/api/admin/partners/statements/${octStatement.id}/mark-paid`, {
        method: "POST",
        headers: { "Content-Type": "application/json", Cookie: adminCookie },
        body: JSON.stringify({ payoutReference: "DUPLICATE-WIRE" }),
      });
      check("Duplicate mark-paid rejected with 409", dupPaidRes.status === 409, `got ${dupPaidRes.status}`);

      // Audit log check
      const paidAudit = await pool.query(
        `SELECT 1 FROM admin_audit_logs WHERE action = 'ADMIN_PARTNER_MARK_STATEMENT_PAID' AND target_id = $1`,
        [octStatement.id],
      );
      check("Admin mark-paid writes ADMIN_PARTNER_MARK_STATEMENT_PAID to admin_audit_logs", (paidAudit.rowCount ?? 0) === 1);
    } else {
      check("Admin mark-paid marks READY_FOR_PAYOUT statement PAID", false, "no octStatement");
      check("Duplicate mark-paid rejected with 409", false, "no octStatement");
      check("Admin mark-paid writes ADMIN_PARTNER_MARK_STATEMENT_PAID to admin_audit_logs", false, "no octStatement");
    }

    // -----------------------------------------------------------------------
    // 5. Partner Scoped Endpoints & Zero PII Leakage
    // -----------------------------------------------------------------------
    console.log("\n5. Partner Scoped Endpoints (/api/partner/*) & Zero PII Leakage");

    const dashARes = await fetch(`${base}/api/partner/dashboard`, { headers: { Cookie: partnerACookie } });
    const dashA = await dashARes.json().catch(() => ({})) as PartnerDashboardResponse;
    check(
      "GET /api/partner/dashboard returns Partner A KPIs, funnel, statements & Cache-Control: no-store",
      dashARes.status === 200 &&
        dashARes.headers.get("cache-control")?.includes("no-store") &&
        dashA?.partner?.slug === `alpha_${suffix}` &&
        dashA?.kpis?.totalPaidOutMinor === 100 &&
        dashA?.funnel?.referredSignups >= 3,
      `status=${dashARes.status} kpis=${JSON.stringify(dashA?.kpis)} funnel=${JSON.stringify(dashA?.funnel)}`,
    );

    const playersARes = await fetch(`${base}/api/partner/players?page=1&limit=20`, { headers: { Cookie: partnerACookie } });
    const playersA = await playersARes.json().catch(() => ({})) as PartnerPlayersPageResponse;
    check(
      "GET /api/partner/players returns masked handles only for Partner A cohort",
      playersARes.status === 200 &&
        playersA?.players?.length >= 3 &&
        playersA.players.every((p) => p.maskedHandle.includes("***")),
    );

    const ledgerARes = await fetch(`${base}/api/partner/ledger?page=1&limit=25`, { headers: { Cookie: partnerACookie } });
    const ledgerA = await ledgerARes.json().catch(() => ({})) as PartnerLedgerPageResponse;
    check(
      "GET /api/partner/ledger returns Partner A commission feed with masked handles",
      ledgerARes.status === 200 &&
        ledgerA?.entries?.length >= 2 &&
        ledgerA.entries.every((e) => e.playerMaskedHandle.includes("***")),
    );

    // Partner B cohort isolation (must NOT see Partner A's players or ledger)
    const playersBRes = await fetch(`${base}/api/partner/players?page=1&limit=20`, { headers: { Cookie: partnerBCookie } });
    const playersB = await playersBRes.json().catch(() => ({})) as PartnerPlayersPageResponse;
    const ledgerBRes = await fetch(`${base}/api/partner/ledger?page=1&limit=25`, { headers: { Cookie: partnerBCookie } });
    const ledgerB = await ledgerBRes.json().catch(() => ({})) as PartnerLedgerPageResponse;
    check(
      "Partner B sees strictly Partner B's cohort (1 referred player, 0 Partner A ledger entries)",
      playersBRes.status === 200 &&
        playersB?.players?.length === 1 &&
        ledgerBRes.status === 200 &&
        ledgerB?.entries?.length === 0,
      `playersB=${playersB?.players?.length} ledgerB=${ledgerB?.entries?.length}`,
    );

    // Zero PII scan across all 3 Partner A JSON payloads
    const serializedPartnerPayloads = JSON.stringify({ dashA, playersA, ledgerA });
    const piiForbiddenSubstrings = [
      p1Email,
      p2Email,
      p1Username,
      p2Username,
      '"email"',
      '"phone"',
      '"ipAddress"',
      '"ip_address"',
      '"passwordHash"',
      '"cardNumber"',
    ];
    const piiLeaks = piiForbiddenSubstrings.filter((s) => serializedPartnerPayloads.includes(s));
    check(
      "Serialized /api/partner/* responses contain ZERO raw emails, unmasked usernames, phones, IPs, or card keys",
      piiLeaks.length === 0,
      `leaks=${piiLeaks.join(", ")}`,
    );
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
    await cleanup();
  }

  console.log(`\n==================================================`);
  console.log(`Partner Referrals DB Check: ${passed} PASS, ${failed} FAIL`);
  console.log(`==================================================`);

  if (failed > 0) {
    process.exitCode = 1;
  }
}

main().catch((err) => {
  console.error("Fatal error:", err);
  process.exitCode = 1;
});
