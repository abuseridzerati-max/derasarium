import { logger } from '../utils/safeLogger';
// Competition HTTP Routes (Derasarium Competition Economy — Phase 3)
// Implements DERASARIUM — FINAL COMPETITION DOMAIN CONTRACT Sections 20 & 21
// Public read endpoints for templates and instances, and RBAC-protected administrative endpoints.

import { Router } from "express";
import { attachSession, requireAuth, requireOwnerAdmin } from "../auth/middleware";
import { requirePermission } from "../auth/permissions";
import { instanceService } from "../competitions/instanceService";
import { templateService } from "../competitions/templateService";
import { lifecycleEngine } from "../competitions/lifecycleEngine";
import { SandboxAccountingAdapter } from "../accounting/sandboxAdapter";
import { accountingForTemplate } from '../accounting/stagingMockRouter';
import { CommercialLedger } from '../accounting/commercialLedger';
import { pool } from '../db/client';
import { allowedMockUser, isMockTemplate, validMockAuthorization } from '../config/stagingMockCommercial';
import { createRateLimiterMiddleware } from "../utils/rateLimiter";
import { decodeHistoryCursor, parseHistoryLimit } from "../utils/cursorPagination";
import { readCatalogRooms, readCoinTournamentCatalog, readMyCompetitionsPage, readPlayerInstance, readTournamentCatalog } from '../competitions/playerReadModel';
import { coinTournamentsEnabled, ensureCoinTournamentCatalog, ensureTournamentCatalog, isCoinTemplate, isPrivateCoinTemplate, knockoutEnabled } from '../competitions/tournamentPersistence';
import {
  cancelPrivateTournamentByCode,
  createPrivateTournament,
  isPrivateTournamentInstance,
  listMyPrivateTournaments,
  readPrivateTournamentByCode,
} from '../competitions/privateTournamentService';
import { getBalances } from '../wallet/ledger';
import type { RecentTournamentWinner, RecentWinnersResponse } from '@derasarium/shared';

const competitionsLimiter = createRateLimiterMiddleware({
  windowMs: 60 * 1000,
  maxRequests: 60,
  message: "Too many competition requests. Please wait a moment.",
});

const privateCreateLimiter = createRateLimiterMiddleware({
  windowMs: 10 * 60 * 1000,
  maxRequests: 10,
  message: "Too many private tournaments created recently. Please wait a few minutes.",
});

const privateReadLimiter = createRateLimiterMiddleware({
  windowMs: 60 * 1000,
  maxRequests: 60,
  message: "Too many invite lookups. Please wait a moment.",
});

export const competitionsRouter = Router();
competitionsRouter.use(competitionsLimiter);
const sandboxAdapter = new SandboxAccountingAdapter();

// ---------------------------------------------------------------------------
// Public Read Endpoints
// ---------------------------------------------------------------------------

/**
 * GET /api/competitions/templates
 * Lists all enabled competition templates and their prize schedules.
 */
competitionsRouter.get("/templates", attachSession, async (req, res) => {
  try {
    const wantsCoins = String(req.query.currency ?? "").toUpperCase() === "COINS" || String(req.query.mode ?? "").toLowerCase() === "coins";
    const gameId = typeof req.query.gameId === "string" ? req.query.gameId.trim() : "";
    if (wantsCoins) {
      const enabled = coinTournamentsEnabled();
      const coinIds = enabled ? await ensureCoinTournamentCatalog() : [];
      const coinTemplates = coinIds.length ? await readCoinTournamentCatalog((await templateService.listTemplates(coinIds)).filter(t => t.enabled), req.userId) : [];
      const selected = gameId ? coinTemplates.filter((template) => template.gameId === gameId) : coinTemplates;
      res.setHeader('Cache-Control','no-store');
      res.json({ templates: selected, rooms: await readCatalogRooms(selected.map(t => t.id), req.userId),
        playerMode: 'coins', joiningAvailable: enabled });
      return;
    }
    // Include disabled templates so an intentionally closed catalog stays empty.
    const tournaments=knockoutEnabled();
    if(!tournaments){
      const allTemplates = await templateService.listTemplates();
      if (allTemplates.length === 0) await templateService.ensureDefaultTemplates(allTemplates);
    }
    // Public player discovery must use the same certification, authority-version,
    // and live-template-shape gate as registration. Admin views still use
    // listTemplates() to inspect disabled and legacy rows.
    const productIds=tournaments?await ensureTournamentCatalog():null;
    const templates = productIds?await readTournamentCatalog((await templateService.listTemplates(productIds)).filter(t=>t.enabled),req.userId):await templateService.listEnabledTemplates();
    const publicTemplates=templates.filter(template=>!isMockTemplate(template.id)&&!isPrivateCoinTemplate(template.id));
    const selected=gameId ? publicTemplates.filter((template) => template.gameId === gameId) : publicTemplates;
    res.setHeader('Cache-Control','no-store');
    res.json({ templates:selected, rooms:await readCatalogRooms(selected.map(t=>t.id),req.userId),
      playerMode:'sandbox', joiningAvailable:process.env.ENABLE_COMPETITION_AUTHORITY==='true' });
  } catch (err: any) {
    logger.error("[competitions] Failed to load public competition templates:", err);
    res.status(500).json({ error: "Competition catalog is temporarily unavailable. Please retry." });
  }
});

/**
 * GET /api/competitions/recent-winners?limit=10
 * Public read-only feed of the most recent completed Coins Knockout Tournament champions.
 * Returns public username only — never exposes private user fields.
 */
competitionsRouter.get("/recent-winners", async (req, res) => {
  try {
    const parsedLimit = Number.parseInt(String(req.query.limit ?? "10"), 10);
    const limit = Number.isFinite(parsedLimit) ? Math.min(25, Math.max(1, parsedLimit)) : 10;

    const { rows } = await pool.query<{
      username: string;
      game_id: string;
      participant_capacity: number;
      prize_coins: number;
      completed_at: Date;
    }>(
      `
      SELECT
        u.username,
        ci.game_id,
        ci.participant_capacity,
        COALESCE(cip.amount_minor, ci.entry_fee_minor * ci.participant_capacity)::int AS prize_coins,
        COALESCE(ci.settled_at, ci.created_at) AS completed_at
      FROM competition_instances ci
      JOIN users u ON u.id = ci.winner_user_id
      LEFT JOIN competition_instance_prizes cip
        ON cip.instance_id = ci.id AND cip.placement = 1
      WHERE ci.status = 'SETTLED'
        AND ci.format = 'TOURNAMENT_BRACKET'
        AND ci.currency = 'COINS'
        AND ci.winner_user_id IS NOT NULL
        AND u.status = 'active'
        AND NOT EXISTS (SELECT 1 FROM private_tournaments pt WHERE pt.instance_id = ci.id)
      ORDER BY COALESCE(ci.settled_at, ci.created_at) DESC
      LIMIT $1
      `,
      [limit],
    );

    const winners: RecentTournamentWinner[] = rows.map((row) => ({
      username: row.username,
      gameId: row.game_id,
      bracketSize: Number(row.participant_capacity) || 2,
      prizeCoins: Number(row.prize_coins) || 0,
      completedAt: new Date(row.completed_at).toISOString(),
    }));

    const payload: RecentWinnersResponse = { winners };
    res.setHeader("Cache-Control", "no-store");
    res.json(payload);
  } catch (err) {
    logger.error("[competitions] Failed to load recent winners:", err);
    res.status(500).json({ error: "Recent winners are temporarily unavailable." });
  }
});

/**
 * GET /api/competitions/balance
 * Returns the authenticated user's current sandbox GEL balance.
 */
competitionsRouter.get("/balance", attachSession, requireAuth, async (req, res) => {
  try {
    const balance = await sandboxAdapter.getUserBalance(req.userId!);
    res.json({
      availableMinor: balance.availableMinor,
      reservedMinor: balance.reservedMinor,
      currency: "GEL",
      isSandbox: true,
    });
  } catch (err: any) {
    res.status(500).json({ error: "Failed to fetch sandbox balance." });
  }
});

competitionsRouter.get('/mine', attachSession, requireAuth, async (req,res) => {
  res.setHeader('Cache-Control','no-store');
  const limit = parseHistoryLimit(req.query.limit);
  const cursor = decodeHistoryCursor(req.query.cursor);
  if (cursor === 'INVALID') {
    res.status(400).json({ error: 'Invalid pagination cursor.' });
    return;
  }
  try {
    const page = await readMyCompetitionsPage(req.userId!, { limit, cursor });
    res.json(page);
  }
  catch (err) {
    logger.error('[competitions] Failed to load player competitions:', err);
    res.status(500).json({error:'Your competitions are temporarily unavailable. Please retry.'});
  }
});

// ---------------------------------------------------------------------------
// Private Player-Created Coins Tournament Endpoints
// ---------------------------------------------------------------------------

/**
 * POST /api/competitions/private
 * Creates a private player-hosted Coins knockout tournament and auto-seats the host in Seat 0.
 */
competitionsRouter.post("/private", attachSession, requireAuth, privateCreateLimiter, async (req, res) => {
  res.setHeader("Cache-Control", "no-store");
  try {
    const result = await createPrivateTournament(req.userId!, req.body);
    res.status(201).json(result);
  } catch (err: any) {
    const code = typeof err?.code === "string" ? err.code : "CREATE_FAILED";
    if (code === "PRIVATE_TOURNAMENT_LIMIT_REACHED") {
      res.status(429).json({ code, error: err.message });
      return;
    }
    if (
      [
        "INVALID_PAYLOAD",
        "CURRENCY_COINS_ONLY",
        "GAME_NOT_CERTIFIED",
        "INVALID_TOURNAMENT_CAPACITY",
        "INVALID_ENTRY_FEE",
        "INVALID_TITLE",
        "INSUFFICIENT_FUNDS",
        "INSUFFICIENT_BALANCE",
      ].includes(code)
    ) {
      res.status(400).json({ code, error: err.message });
      return;
    }
    if (["ACCOUNT_INACTIVE", "RISK_REVIEW_REQUIRED"].includes(code)) {
      res.status(403).json({ code, error: err.message });
      return;
    }
    if (code === "TOURNAMENT_DISABLED") {
      res.status(503).json({ code, error: err.message });
      return;
    }
    logger.error("[competitions] Failed to create private tournament:", err);
    res.status(500).json({ error: "Could not create private tournament. Please try again." });
  }
});

/**
 * GET /api/competitions/private/mine
 * Lists private tournaments hosted or joined by the authenticated player.
 * Registered before /private/:code so 'mine' is never captured as an invite code.
 */
competitionsRouter.get("/private/mine", attachSession, requireAuth, async (req, res) => {
  res.setHeader("Cache-Control", "no-store");
  try {
    const tournaments = await listMyPrivateTournaments(req.userId!);
    res.json({ tournaments });
  } catch (err) {
    logger.error("[competitions] Failed to list player private tournaments:", err);
    res.status(500).json({ error: "Could not load your private tournaments." });
  }
});

/**
 * GET /api/competitions/private/:code
 * Returns safe public invite room metadata (public usernames only, zero PII/emails).
 */
competitionsRouter.get("/private/:code", attachSession, privateReadLimiter, async (req, res) => {
  res.setHeader("Cache-Control", "no-store");
  try {
    const tournament = await readPrivateTournamentByCode(String(req.params.code), req.userId);
    if (!tournament) {
      res.status(404).json({ code: "INVITE_NOT_FOUND", error: "Private tournament invite not found." });
      return;
    }
    res.json({ tournament });
  } catch (err) {
    logger.error("[competitions] Failed to read private tournament invite:", err);
    res.status(500).json({ error: "Could not load private tournament invite." });
  }
});

/**
 * POST /api/competitions/private/:code/cancel
 * Allows host or joined participant to cancel an unfilled WAITING private room and refund 100% of Coins.
 */
competitionsRouter.post("/private/:code/cancel", attachSession, requireAuth, async (req, res) => {
  res.setHeader("Cache-Control", "no-store");
  try {
    const outcome = await cancelPrivateTournamentByCode(String(req.params.code), req.userId!);
    if (outcome.kind === "not_found") {
      res.status(404).json({ code: "INVITE_NOT_FOUND", error: "Private tournament invite not found." });
      return;
    }
    if (outcome.kind === "forbidden") {
      res.status(403).json({ error: "Only the host or a seated participant can cancel this tournament." });
      return;
    }
    if (outcome.kind === "not_cancellable") {
      res.status(400).json({ error: "Tournament cannot be cancelled; it may already be locked or started." });
      return;
    }
    res.json({
      success: true,
      instanceId: outcome.instanceId,
      status: "CANCELLED",
      availableCoins: outcome.availableCoins,
    });
  } catch (err) {
    logger.error("[competitions] Failed to cancel private tournament:", err);
    res.status(500).json({ error: "Could not cancel private tournament." });
  }
});

/**
 * POST /api/competitions/sandbox-faucet
 * Grants simulated sandbox test GEL to the authenticated user.
 * Explicitly for QA, automated tests, and demo verification.
 */
competitionsRouter.post("/sandbox-faucet", attachSession, requireAuth, async (req, res) => {
  try {
    const { amountMinor } = req.body ?? {};
    if (amountMinor !== undefined && (!Number.isSafeInteger(amountMinor) || amountMinor <= 0 || amountMinor > 50_000)) {
      res.status(400).json({error:'amountMinor must be a positive integer up to 50,000.'}); return;
    }
    const grantAmount = amountMinor ?? 5_000;
    const balance = await sandboxAdapter.grantSandboxTestFunds(req.userId!, grantAmount);
    res.json({
      success: true,
      grantedMinor: grantAmount,
      availableMinor: balance.availableMinor,
      reservedMinor: balance.reservedMinor,
      currency: "GEL",
      isSandbox: true,
      message: "Simulated sandbox test funds granted. No real money is charged or withdrawable.",
    });
  } catch (err: any) {
    res.status(500).json({ error: "Failed to grant sandbox test funds." });
  }
});

/**
 * POST /api/competitions/instances/:id/cancel
 * Allows a waiting participant to cancel their unfilled PENDING_ENTRANTS entry before match lock.
 */
competitionsRouter.post("/instances/:id/cancel", attachSession, requireAuth, async (req, res) => {
  try {
    const instanceId = String(req.params.id);
    const instance = await instanceService.getInstance(instanceId);
    if (!instance?.participants.some(p => p.userId === req.userId)) {
      res.status(403).json({ error: 'Participant ownership required.' });
      return;
    }
    if(isMockTemplate(instance.templateId) && (!allowedMockUser(req.userId!) ||
      !validMockAuthorization(req.header('x-staging-mock-authorization')))) {
      res.status(403).json({error:'Staging mock authorization required.'});return;
    }
    const adapter = accountingForTemplate(instance.templateId);
    const cancelRes = await lifecycleEngine.cancelUnfilledInstance(instanceId, adapter, "USER_CANCELLED",req.userId);
    if (!cancelRes.cancelled) {
      res.status(400).json({ error: "Competition cannot be cancelled; it may already be locked or started." });
      return;
    }
    if (isCoinTemplate(instance.templateId)) {
      const coinsBalance = await getBalances(req.userId!);
      res.json({
        success: true,
        instanceId,
        status: "CANCELLED",
        availableCoins: coinsBalance.coins,
      });
      return;
    }
    const balance = isMockTemplate(instance.templateId)
      ? {availableMinor:await new CommercialLedger(pool).balance({kind:'USER_AVAILABLE',userId:req.userId!},'GEL')}
      : await new SandboxAccountingAdapter().getUserBalance(req.userId!);
    res.json({
      success: true,
      instanceId,
      status: "CANCELLED",
      availableMinor: balance.availableMinor,
    });
  } catch (err: any) {
    res.status(500).json({ error: "Failed to cancel competition entry." });
  }
});

/**
 * GET /api/competitions/templates/:id
 * Retrieves details for a specific template.
 */
competitionsRouter.get("/templates/:id", async (req, res) => {
  try {
    const templateId = String(req.params.id);
    if (isPrivateCoinTemplate(templateId)) {
      res.status(404).json({ error: "Competition template not found." });
      return;
    }
    const template = await templateService.getTemplate(templateId);
    if (!template) {
      res.status(404).json({ error: "Competition template not found." });
      return;
    }
    res.json({ template });
  } catch (err: any) {
    res.status(500).json({ error: "Failed to fetch template." });
  }
});

/**
 * GET /api/competitions/instances/:id
 * Retrieves safe public status and participant summary for an instance.
 * Strictly excludes internal accounting accounts, ledger references, and private data.
 */
competitionsRouter.get("/instances/:id", attachSession, async (req, res) => {
  res.setHeader('Cache-Control','no-store');
  try {
    const instanceId = String(req.params.id);
    const privInfo = await isPrivateTournamentInstance(instanceId);
    const instance = await readPlayerInstance(instanceId, req.userId);
    if (!instance) {
      res.status(404).json({ error: "Competition instance not found." });
      return;
    }
    if (privInfo.isPrivate) {
      const isAllowed = Boolean(
        req.userId &&
          (privInfo.creatorUserId === req.userId ||
            instance.participants.some((p: { userId: string }) => p.userId === req.userId)),
      );
      if (!isAllowed) {
        res.status(404).json({ error: "Competition instance not found." });
        return;
      }
    }
    res.json({ instance });
  } catch (err: any) {
    logger.error('[competitions] Failed to load player instance:',err);
    res.status(500).json({ error: "Competition status is temporarily unavailable. Please retry." });
  }
});

// ---------------------------------------------------------------------------
// Administrative Mutation Endpoints (Protected by RBAC)
// ---------------------------------------------------------------------------

/**
 * POST /api/competitions/templates
 * Creates a new competition template.
 */
competitionsRouter.post(
  "/templates",
  attachSession,
  requireAuth,
  requireOwnerAdmin,
  requirePermission("COMPETITIONS_MANAGE"),
  async (req, res) => {
    try {
      const {
        gameId,
        title,
        format,
        participantCapacity,
        currency,
        entryFeeMinor,
        prizes,
        rulesVersion,
        skillAssessmentVersion,
        jurisdiction,
        enabled,
      } = req.body ?? {};

      const template = await templateService.createTemplate({
        gameId,
        title,
        format,
        participantCapacity,
        currency,
        entryFeeMinor,
        prizes,
        rulesVersion,
        skillAssessmentVersion,
        jurisdiction,
        enabled,
      });

      res.status(201).json({ template });
    } catch (err: any) {
      const status = err.name === "GameEligibilityError" || err.name === "TemplateValidationError" ? 400 : 500;
      res.status(status).json({ error: status === 400 ? err.message : "Failed to create template." });
    }
  },
);

/**
 * PUT /api/competitions/templates/:id
 * Updates an existing competition template.
 * Guarantees zero mutation to existing competition instances.
 */
competitionsRouter.put(
  "/templates/:id",
  attachSession,
  requireAuth,
  requireOwnerAdmin,
  requirePermission("COMPETITIONS_MANAGE"),
  async (req, res) => {
    try {
      const { title, rulesVersion, skillAssessmentVersion, jurisdiction, enabled, prizes } = req.body ?? {};
      const template = await templateService.updateTemplate(String(req.params.id), {
        title,
        rulesVersion,
        skillAssessmentVersion,
        jurisdiction,
        enabled,
        prizes,
      });
      res.json({ template });
    } catch (err: any) {
      const status = err.name === "TemplateValidationError" ? 400 : 500;
      res.status(status).json({ error: status === 400 ? err.message : "Failed to update template." });
    }
  },
);

/**
 * POST /api/competitions/templates/:id/enable
 * Enables a template.
 */
competitionsRouter.post(
  "/templates/:id/enable",
  attachSession,
  requireAuth,
  requireOwnerAdmin,
  requirePermission("COMPETITIONS_MANAGE"),
  async (req, res) => {
    try {
      const template = await templateService.enableTemplate(String(req.params.id));
      res.json({ template });
    } catch (err: any) {
      res.status(500).json({ error: "Failed to enable template." });
    }
  },
);

/**
 * POST /api/competitions/templates/:id/disable
 * Disables a template.
 */
competitionsRouter.post(
  "/templates/:id/disable",
  attachSession,
  requireAuth,
  requireOwnerAdmin,
  requirePermission("COMPETITIONS_MANAGE"),
  async (req, res) => {
    try {
      const template = await templateService.disableTemplate(String(req.params.id));
      res.json({ template });
    } catch (err: any) {
      res.status(500).json({ error: "Failed to disable template." });
    }
  },
);
