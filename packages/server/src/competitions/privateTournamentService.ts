import { randomBytes, randomUUID } from "node:crypto";
import {
  GAME_COMPETITION_CERTIFICATIONS,
  PRIVATE_TOURNAMENT_INVITE_CODE_PATTERN,
  PRIVATE_TOURNAMENT_MAX_ACTIVE_PER_HOST,
  PRIVATE_TOURNAMENT_WAITING_MS,
  validatePrivateTournamentInput,
  type PrivateTournamentParticipantView,
  type PrivateTournamentView,
  type TournamentCapacity,
} from "@derasarium/shared";
import { pool } from "../db/client";
import { getBalances } from "../wallet/ledger";
import {
  coinTournamentsEnabled,
  PRIVATE_COIN_TEMPLATE_PREFIX,
  tournamentLock,
  tournamentTx,
} from "./tournamentPersistence";
import { freezePrivateCoinTournamentTerms } from "./tournamentRules";
import { TournamentService } from "./tournamentService";

function domainError(code: string, message?: string) {
  return Object.assign(new Error(message ?? code), { code });
}

type PrivateTournamentJoinRow = {
  id: string;
  invite_code: string;
  creator_user_id: string;
  template_id: string;
  instance_id: string;
  game_id: string;
  rules_version: string;
  title: string;
  participant_capacity: number;
  entry_fee_coins: number;
  prize_pool_coins: number;
  expires_at: Date;
  created_at: Date;
  host_username: string;
  instance_status: string;
  current_participants: number;
  tournament_state: string;
};

async function buildPrivateTournamentView(
  row: PrivateTournamentJoinRow,
  viewerUserId?: string,
): Promise<PrivateTournamentView> {
  const partRows = (
    await pool.query<{ user_id: string; username: string; seat_index: number }>(
      `SELECT cp.user_id, u.username, cp.seat_index
       FROM competition_participants cp
       JOIN users u ON u.id = cp.user_id
       WHERE cp.instance_id = $1
       ORDER BY cp.seat_index ASC`,
      [row.instance_id],
    )
  ).rows;

  const participants: PrivateTournamentParticipantView[] = partRows.map((p) => ({
    username: p.username,
    seatIndex: Number(p.seat_index),
    isHost: p.user_id === row.creator_user_id,
    isViewer: Boolean(viewerUserId && p.user_id === viewerUserId),
  }));

  return {
    id: row.id,
    inviteCode: row.invite_code,
    templateId: row.template_id,
    instanceId: row.instance_id,
    gameId: row.game_id,
    rulesVersion: row.rules_version,
    title: row.title,
    hostUsername: row.host_username,
    currency: "COINS",
    participantCapacity: Number(row.participant_capacity) as TournamentCapacity,
    currentParticipants: Number(row.current_participants),
    entryFeeCoins: Number(row.entry_fee_coins),
    prizePoolCoins: Number(row.prize_pool_coins),
    status: row.instance_status,
    tournamentState: row.tournament_state,
    expiresAt: new Date(row.expires_at).toISOString(),
    createdAt: new Date(row.created_at).toISOString(),
    viewerIsHost: Boolean(viewerUserId && row.creator_user_id === viewerUserId),
    viewerJoined: Boolean(viewerUserId && partRows.some((p) => p.user_id === viewerUserId)),
    participants,
  };
}

async function fetchPrivateTournamentRowByCode(code: string): Promise<PrivateTournamentJoinRow | null> {
  const res = await pool.query<PrivateTournamentJoinRow>(
    `SELECT
       pt.id,
       pt.invite_code,
       pt.creator_user_id,
       pt.template_id,
       pt.instance_id,
       pt.game_id,
       ci.rules_version,
       pt.title,
       pt.participant_capacity,
       pt.entry_fee_coins,
       pt.prize_pool_coins,
       pt.expires_at,
       pt.created_at,
       u.username AS host_username,
       ci.status AS instance_status,
       ci.current_participants,
       ct.state AS tournament_state
     FROM private_tournaments pt
     JOIN users u ON u.id = pt.creator_user_id
     JOIN competition_instances ci ON ci.id = pt.instance_id
     JOIN competition_tournaments ct ON ct.instance_id = pt.instance_id
     WHERE pt.invite_code = $1
     LIMIT 1`,
    [code],
  );
  return res.rows[0] ?? null;
}

export async function isPrivateTournamentInstance(instanceId: string): Promise<{
  isPrivate: boolean;
  creatorUserId?: string;
  inviteCode?: string;
  title?: string;
  hostUsername?: string;
  expiresAt?: string;
}> {
  const row = (
    await pool.query<{
      creator_user_id: string;
      invite_code: string;
      title: string;
      host_username: string;
      expires_at: Date;
    }>(
      `SELECT pt.creator_user_id, pt.invite_code, pt.title, u.username AS host_username, pt.expires_at
       FROM private_tournaments pt
       JOIN users u ON u.id = pt.creator_user_id
       WHERE pt.instance_id = $1
       LIMIT 1`,
      [instanceId],
    )
  ).rows[0];
  if (!row) return { isPrivate: false };
  return {
    isPrivate: true,
    creatorUserId: row.creator_user_id,
    inviteCode: row.invite_code,
    title: row.title,
    hostUsername: row.host_username,
    expiresAt: new Date(row.expires_at).toISOString(),
  };
}

export async function createPrivateTournament(
  creatorUserId: string,
  rawInput: unknown,
  now = Date.now(),
): Promise<{ tournament: PrivateTournamentView; availableCoins: number }> {
  if (!coinTournamentsEnabled()) {
    throw domainError("TOURNAMENT_DISABLED", "Coins tournaments are currently unavailable.");
  }

  const validation = validatePrivateTournamentInput(rawInput);
  if (!validation.valid) {
    throw domainError(validation.code, validation.error);
  }
  const { gameId, participantCapacity, entryFeeCoins, prizePoolCoins, title } = validation.value;
  const authorityVersion = GAME_COMPETITION_CERTIFICATIONS[gameId]?.authorityVersion;
  if (!authorityVersion) {
    throw domainError("GAME_NOT_CERTIFIED", "Selected game is not certified for tournaments.");
  }

  // Serialize per-host active-cap check + atomic row materialization, then release
  // the outer lockPool connection BEFORE calling TournamentService.join (which acquires
  // its own tournament-join lock). Never nest tournamentLock calls on the shared lockPool.
  const materialized = await tournamentLock(`private-tournament-create:${creatorUserId}`, async () => {
    const userRow = (await pool.query<{ status: string }>("SELECT status FROM users WHERE id = $1", [creatorUserId])).rows[0];
    if (userRow?.status !== "active") {
      throw domainError("ACCOUNT_INACTIVE", "Account must be active to create a private tournament.");
    }

    const riskRes = await pool.query(
      `SELECT 1 FROM commercial_risk_cases
       WHERE user_id = $1 AND status = 'RESTRICTED' AND enforcement_action IN ('BLOCK_ALL', 'BLOCK_COMPETITIONS')
       LIMIT 1`,
      [creatorUserId],
    );
    if (riskRes.rowCount) {
      throw domainError("RISK_REVIEW_REQUIRED", "Account is restricted from entering competitions.");
    }

    const activeHostedRes = await pool.query<{ cnt: number }>(
      `SELECT COUNT(*)::int AS cnt
       FROM private_tournaments pt
       JOIN competition_instances ci ON ci.id = pt.instance_id
       WHERE pt.creator_user_id = $1
         AND ci.status IN ('PENDING_ENTRANTS', 'LOCKED', 'ACTIVE', 'VERIFYING')`,
      [creatorUserId],
    );
    if (Number(activeHostedRes.rows[0]?.cnt ?? 0) >= PRIVATE_TOURNAMENT_MAX_ACTIVE_PER_HOST) {
      throw domainError(
        "PRIVATE_TOURNAMENT_LIMIT_REACHED",
        `You can host at most ${PRIVATE_TOURNAMENT_MAX_ACTIVE_PER_HOST} active private tournaments at once.`,
      );
    }

    if (entryFeeCoins > 0) {
      const balances = await getBalances(creatorUserId);
      if (balances.coins < entryFeeCoins) {
        throw domainError("INSUFFICIENT_FUNDS", "Insufficient Coins balance to cover the entry fee.");
      }
    }

    const inviteCode = randomBytes(16).toString("base64url");
    const templateId = `${PRIVATE_COIN_TEMPLATE_PREFIX}${randomUUID().replaceAll("-", "")}`;
    const instanceId = `inst_${randomUUID()}`;
    const privateId = `pt_${randomUUID()}`;
    const terms = freezePrivateCoinTournamentTerms(participantCapacity, entryFeeCoins, PRIVATE_TOURNAMENT_WAITING_MS);
    const createdAt = new Date(now);
    const expiresAt = new Date(now + PRIVATE_TOURNAMENT_WAITING_MS);

    await tournamentTx(async (c) => {
      await c.query(
        `INSERT INTO competition_templates (
           id, game_id, title, format, participant_capacity, currency,
           entry_fee_minor, rules_version, skill_assessment_version, jurisdiction, enabled
         ) VALUES ($1, $2, $3, 'TOURNAMENT_BRACKET', $4, 'COINS', $5, $6, 'knockout-coins-private-v1', 'GLOBAL', true)`,
        [templateId, gameId, title, participantCapacity, entryFeeCoins, authorityVersion],
      );
      await c.query(
        `INSERT INTO competition_template_prizes (id, template_id, placement, amount_minor, currency)
         VALUES ($1, $2, 1, $3, 'COINS')`,
        [`prize_${templateId}`, templateId, prizePoolCoins],
      );
      await c.query(
        `INSERT INTO competition_products (template_id, game_id, product, terms, cycle_id, provenance)
         VALUES ($1, $2, 'STANDARD', $3, NULL, 'COINS')`,
        [templateId, gameId, terms],
      );
      await c.query(
        `INSERT INTO competition_instances (
           id, template_id, game_id, format, participant_capacity, currency,
           entry_fee_minor, rules_version, skill_assessment_version, jurisdiction, created_at
         ) VALUES ($1, $2, $3, 'TOURNAMENT_BRACKET', $4, 'COINS', $5, $6, 'knockout-coins-private-v1', 'GLOBAL', $7)`,
        [instanceId, templateId, gameId, participantCapacity, entryFeeCoins, authorityVersion, createdAt],
      );
      await c.query(
        `INSERT INTO competition_instance_prizes (id, instance_id, placement, amount_minor, currency)
         VALUES ($1, $2, 1, $3, 'COINS')`,
        [`ip_${randomUUID()}`, instanceId, prizePoolCoins],
      );
      await c.query(
        `INSERT INTO competition_tournaments (instance_id, terms, cycle_id, provenance, created_at)
         VALUES ($1, $2, NULL, 'COINS', $3)`,
        [instanceId, terms, createdAt],
      );
      await c.query(
        `INSERT INTO private_tournaments (
           id, invite_code, creator_user_id, template_id, instance_id,
           game_id, title, participant_capacity, entry_fee_coins, prize_pool_coins, expires_at, created_at
         ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12)`,
        [
          privateId,
          inviteCode,
          creatorUserId,
          templateId,
          instanceId,
          gameId,
          title,
          participantCapacity,
          entryFeeCoins,
          prizePoolCoins,
          expiresAt,
          createdAt,
        ],
      );
    });

    return { inviteCode, templateId, instanceId };
  });

  if (!materialized) {
    throw domainError("INTERNAL_ERROR", "Failed to materialize private tournament.");
  }

  const { inviteCode, templateId, instanceId } = materialized;
  const service = new TournamentService();
  try {
    await service.join(templateId, creatorUserId, now, { inviteCode });
  } catch (err) {
    // Auto-void cleanly if host Coin reservation failed on a concurrent spend race
    try {
      await service.requestVoid(instanceId, "HOST_JOIN_FAILED");
      await service.process(instanceId, now);
    } catch {
      // Recovery loop will finish voiding if transient DB error occurred
    }
    throw err;
  }

  const row = await fetchPrivateTournamentRowByCode(inviteCode);
  if (!row) {
    throw domainError("INTERNAL_ERROR", "Failed to load newly created private tournament.");
  }
  const [tournament, balances] = await Promise.all([
    buildPrivateTournamentView(row, creatorUserId),
    getBalances(creatorUserId),
  ]);
  return { tournament, availableCoins: balances.coins };
}

export async function readPrivateTournamentByCode(
  rawCode: string,
  viewerUserId?: string,
  now = Date.now(),
): Promise<PrivateTournamentView | null> {
  const code = typeof rawCode === "string" ? rawCode.trim() : "";
  if (!PRIVATE_TOURNAMENT_INVITE_CODE_PATTERN.test(code)) return null;

  let row = await fetchPrivateTournamentRowByCode(code);
  if (!row) return null;

  if (row.tournament_state === "WAITING" && now >= new Date(row.expires_at).getTime()) {
    try {
      await new TournamentService().process(row.instance_id, now);
      row = (await fetchPrivateTournamentRowByCode(code)) ?? row;
    } catch {
      // Non-fatal; recovery loop also processes expired rooms
    }
  }

  return buildPrivateTournamentView(row, viewerUserId);
}

export async function listMyPrivateTournaments(userId: string): Promise<PrivateTournamentView[]> {
  const res = await pool.query<PrivateTournamentJoinRow>(
    `SELECT
       pt.id,
       pt.invite_code,
       pt.creator_user_id,
       pt.template_id,
       pt.instance_id,
       pt.game_id,
       ci.rules_version,
       pt.title,
       pt.participant_capacity,
       pt.entry_fee_coins,
       pt.prize_pool_coins,
       pt.expires_at,
       pt.created_at,
       u.username AS host_username,
       ci.status AS instance_status,
       ci.current_participants,
       ct.state AS tournament_state
     FROM private_tournaments pt
     JOIN users u ON u.id = pt.creator_user_id
     JOIN competition_instances ci ON ci.id = pt.instance_id
     JOIN competition_tournaments ct ON ct.instance_id = pt.instance_id
     WHERE pt.creator_user_id = $1
        OR EXISTS (
          SELECT 1 FROM competition_participants cp
          WHERE cp.instance_id = pt.instance_id AND cp.user_id = $1
        )
     ORDER BY pt.created_at DESC
     LIMIT 20`,
    [userId],
  );
  return Promise.all(res.rows.map((row) => buildPrivateTournamentView(row, userId)));
}

export async function cancelPrivateTournamentByCode(
  rawCode: string,
  actorUserId: string,
): Promise<
  | { kind: "not_found" }
  | { kind: "forbidden" }
  | { kind: "not_cancellable" }
  | { kind: "cancelled"; instanceId: string; availableCoins: number }
> {
  const code = typeof rawCode === "string" ? rawCode.trim() : "";
  if (!PRIVATE_TOURNAMENT_INVITE_CODE_PATTERN.test(code)) {
    return { kind: "not_found" };
  }

  const row = await fetchPrivateTournamentRowByCode(code);
  if (!row) {
    return { kind: "not_found" };
  }

  const isParticipant = (
    await pool.query(
      `SELECT 1 FROM competition_participants WHERE instance_id = $1 AND user_id = $2 LIMIT 1`,
      [row.instance_id, actorUserId],
    )
  ).rowCount;

  if (row.creator_user_id !== actorUserId && !isParticipant) {
    return { kind: "forbidden" };
  }

  const cancelled = await new TournamentService().cancel(row.instance_id, actorUserId);
  if (!cancelled) {
    return { kind: "not_cancellable" };
  }

  const balances = await getBalances(actorUserId);
  return { kind: "cancelled", instanceId: row.instance_id, availableCoins: balances.coins };
}
