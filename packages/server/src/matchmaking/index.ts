import { logger } from '../utils/safeLogger';
import { AuthorityRuntime, type AuthorityOptions } from '../competitions/authorityRuntime';
import { AuthorityStore } from '../competitions/authorityStore';
import type { CompetitionAccountingPort } from '../accounting/port';
import { TournamentService } from '../competitions/tournamentService';
import { coinTournamentsEnabled, isCoinTemplate, knockoutEnabled, readProduct } from '../competitions/tournamentPersistence';
import { templateService } from '../competitions/templateService';
import { isSupportedServerGame } from '../games/registry';
import type { Server as HttpServer } from "node:http";
import type { ClientToServerEvents, ServerToClientEvents } from "@derasarium/shared";
import { Server, type DefaultEventsMap } from "socket.io";
import {
  cancelInvitesForSocket,
  clearPendingInvitesForMatchStart,
  handleCancelGuestLink,
  handleCancelInvite,
  handleCreateGuestLink,
  handleInviteFriend,
  handleJoinGuestLink,
  handleRespondInvite,
} from "./invites";
import {
  clearAllActiveMatchTimers,
  createMatchForQueue,
  handleDeclineRematch,
  handleDisconnect,
  handleMatchJoin,
  handleMatchReady,
  handleReconnect,
  handleRequestRematch,
  isSocketInMatch,
  isUserInActiveOrInFlightMatch,
  markMatchPlayerPresent,
  recoverOrphanMatches,
  prismInput,
  submitScore,
} from "./matches";
import { getOnlineSocket, registerPresence, unregisterPresence } from "./presence";
import {
  clearAllSeeks,
  generateSeed,
  handleCancelQueue,
  handleExtendQueue,
  handleJoinQueue,
  setOnQueueChange,
} from "./queue";
import { emitLobbyCountsSnapshot } from "./lobbyCounts";
import { socketAuthMiddleware, guardSocketSession, type MatchmakingSocket, type MatchmakingSocketData } from "./socketAuth";
import { lexiduelPvpRuntime, supportsLexi } from "./lexiduelPvp";
import { spotPvpRuntime } from "./spotPvp";
import { penaltyClashPvpRuntime } from "./penaltyClashPvp";
import { memoryHeistPvpRuntime, supportsHeist } from "./memoryHeistPvp";
import { supportsConnect, supportsCheckers, supportsChess, turnBasedPvpRuntime } from "./turnBasedPvp";
import { rematchManager } from "./rematch";
import { getUserGameRatingForQueue } from "../ratings/ratingService";

import { checkSocketRateLimit } from "../utils/rateLimiter";
import { socketIoCorsOptions, isOriginAllowed, isSocketOrigin } from "../config/cors";
import { instanceService, lifecycleEngine } from "../competitions";
import { accountingForTemplate } from '../accounting/stagingMockRouter';
import { allowedMockUser, isMockTemplate, stagingMockAction, validMockAuthorization } from '../config/stagingMockCommercial';
import { playerCompetitionError } from '../competitions/playerError';

export type MatchmakingServer = Server<ClientToServerEvents, ServerToClientEvents, DefaultEventsMap, MatchmakingSocketData>;

let matchmakingStartup: Promise<void> = Promise.resolve();

export async function waitForMatchmakingStartup(): Promise<void> {
  await matchmakingStartup;
}

// Sole entry point for this module: builds the Socket.IO server, wires
// session auth and the queue/match event handlers, and returns it. Nothing
// outside this file reaches into queue.ts/matches.ts directly.
export function attachMatchmaking(httpServer: HttpServer, _opts?: { clientOrigin?: string; authorityOptions?: AuthorityOptions; competitionAccounting?:CompetitionAccountingPort }): MatchmakingServer {
  // Trigger crash recovery for any uncompleted active matches from a prior server run
  const startup = recoverOrphanMatches().then(() => lifecycleEngine.recoverOrphanCompetitions());
  matchmakingStartup = startup.then(() => undefined);

  const io: MatchmakingServer = new Server(httpServer, {
    cors: socketIoCorsOptions,
    allowRequest: (request, done) => done(null, isSocketOrigin(request.headers.origin)),
    maxHttpBufferSize: 1 * 1024 * 1024, // 1MB payload buffer limit protection
  });

  // Internal composition seam; never populated from HTTP/socket payloads or environment switches.
  const competitionAccounting=(id:string)=>_opts?.competitionAccounting??accountingForTemplate(id);
  const authority = new AuthorityRuntime(new AuthorityStore(undefined,_opts?.competitionAccounting), _opts?.authorityOptions);
  // Stop simulation before Socket.IO disconnects players. Otherwise a maintenance
  // shutdown can look like BOTH_DISCONNECTED and wrongly void a recoverable round.
  const closeSockets = io.close.bind(io);
  io.close = (...args: Parameters<typeof io.close>) => {
    authority.close();
    turnBasedPvpRuntime.close();
    lexiduelPvpRuntime.close();
    spotPvpRuntime.close();
    penaltyClashPvpRuntime.close();
    memoryHeistPvpRuntime.close();
    clearAllSeeks();
    clearAllActiveMatchTimers();
    return closeSockets(...args);
  };
  io.engine.on('close', () => {
    authority.close();
    turnBasedPvpRuntime.close();
    lexiduelPvpRuntime.close();
    spotPvpRuntime.close();
    penaltyClashPvpRuntime.close();
    memoryHeistPvpRuntime.close();
    clearAllActiveMatchTimers();
  });
  httpServer.once('close', () => {
    authority.close();
    turnBasedPvpRuntime.close();
    lexiduelPvpRuntime.close();
    spotPvpRuntime.close();
    penaltyClashPvpRuntime.close();
    clearAllActiveMatchTimers();
  });
  io.use((socket, next) => isOriginAllowed(socket.handshake.headers.origin) ? next() : next(new Error("unauthorized")));
  io.use(socketAuthMiddleware);

  setOnQueueChange(() => {
    emitLobbyCountsSnapshot(io);
  });

  rematchManager.configureDeps({
    clearPendingInvites: clearPendingInvitesForMatchStart,
  });

  io.on("connection", (socket: MatchmakingSocket) => {
    guardSocketSession(socket);
    registerPresence(socket);
    authority.register(socket);
    // Presence and tournament transports must never take over a casual game.
    // This hint only suppresses automatic resume. Explicit joins still require
    // the authenticated participant and the server's live match.
    if (!socket.handshake.auth?.observeOnly && !socket.handshake.auth?.socketTicket) {
      handleReconnect(socket.data.userId, socket);
    }

    // Game runtimes can identify a seat by user ID. Only its current
    // transport may operate that seat, including sync and forfeit actions.
    socket.use(([event, payload], next) => {
      if (event === "match:ready" || /^(turn_match|lexiduel|spot|penalty|memory_heist):/.test(event)) {
        if (typeof payload?.matchId !== "string") return;
        // A completed report outlives its controller. Only the authenticated
        // participant can request it, and no live input is authorized here.
        if ((event === "lexiduel:sync" && lexiduelPvpRuntime.hasCompletedReport(payload.matchId, socket.data.userId)) ||
            (event === "spot:sync" && spotPvpRuntime.hasCompletedReport(payload.matchId, socket.data.userId))) {
          next();
          return;
        }
        if (!isSocketInMatch(socket, payload.matchId) &&
            (event === "match:ready" || !authority.controlsBoard(socket, payload.matchId))) return;
      }
      next();
    });
    emitLobbyCountsSnapshot(socket);

    socket.on("joinQueue", async (payload) => {
      if (!checkSocketRateLimit(socket.id, "joinQueue", 6, 10_000)) {
        socket.emit("queueError", { message: "Too many queue requests. Please wait a moment." });
        return;
      }

      if (payload?.gameId === "lexiduel" && !supportsLexi(socket)) {
        socket.emit("queueError", { message: "Refresh LexiDuel before joining the queue." });
        return;
      }
      if (payload?.gameId === "connect-4" && !supportsConnect(socket)) {
        socket.emit("queueError", { message: "Refresh Connect 4 before joining the queue." });
        return;
      }
      if (payload?.gameId === "checkers" && !supportsCheckers(socket)) {
        socket.emit("queueError", { message: "Refresh Checkers before joining the queue." });
        return;
      }
      if (payload?.gameId === "blitz-chess" && !supportsChess(socket)) {
        socket.emit("queueError", { message: "Refresh Chess before joining the queue." });
        return;
      }
      if (payload?.gameId === "memory-heist" && !supportsHeist(socket)) {
        socket.emit("queueError", { message: "Refresh Memory Heist before joining the queue." });
        return;
      }
      await handleJoinQueue(socket, payload, {
        isUserBusy: isUserInActiveOrInFlightMatch,
        clearPendingInvites: clearPendingInvitesForMatchStart,
        launchMatch: (gameId, a, b) => createMatchForQueue(gameId, a, b, generateSeed()),
        getPlayerQueueRating: getUserGameRatingForQueue,
      });
    });

    socket.on("cancelQueue", () => {
      if (!checkSocketRateLimit(socket.id, "cancelQueue", 10, 10_000)) return;
      handleCancelQueue(socket);
    });

    socket.on("extendQueue", () => {
      if (!checkSocketRateLimit(socket.id, "extendQueue", 6, 10_000)) return;
      handleExtendQueue(socket);
    });

    socket.on("match:join", (payload) => {
      if (!checkSocketRateLimit(socket.id, "match:join", 10, 10_000)) {
        socket.emit("match:error", {
          matchId: typeof payload?.matchId === "string" ? payload.matchId : "",
          code: "INVALID_PAYLOAD",
          message: "Too many match join requests.",
        });
        return;
      }
      handleMatchJoin(socket, payload);
    });

    socket.on("match:ready", (payload) => {
      if (!checkSocketRateLimit(socket.id, "match:ready", 10, 10_000)) return;
      handleMatchReady(socket, payload);
    });

    const handleJoinCompetition = async (payload: any) => {
      if (!checkSocketRateLimit(socket.id, "joinCompetition", 6, 10_000)) {
        socket.emit("competition:error", {
          code: "RATE_LIMITED",
          message: "Too many competition join requests. Please wait a moment.",
        });
        return;
      }

      // Guest Restriction (Section 10)
      if (socket.data.isGuest) {
        socket.emit("competition:error", {
          code: "GUEST_NOT_ALLOWED",
          message: "Guests are not permitted to enter competitions.",
        });
        return;
      }

      if (!payload || typeof payload.templateId !== "string") {
        socket.emit("competition:error", {
          code: "INVALID_PAYLOAD",
          message: "A valid templateId must be provided.",
        });
        return;
      }

      // Client financial inputs are strictly ignored per Section 9
      const templateId = payload.templateId;

      try {
        await startup;
        if(isMockTemplate(templateId) && (!stagingMockAction('competitions') ||
          !allowedMockUser(socket.data.userId) ||
          !validMockAuthorization((socket.handshake.auth as {stagingMockAuthorization?:unknown})?.stagingMockAuthorization)))
          throw new Error('Staging mock competition authorization required.');
        const template = await templateService.getTemplate(templateId);
        if (template?.gameId === "lexiduel" && !supportsLexi(socket)) {
          throw Object.assign(new Error("Refresh LexiDuel before joining."), {code:"GAMEPLAY_BLOCKED"});
        }
        if (template?.gameId === "connect-4" && !supportsConnect(socket)) {
          throw Object.assign(new Error("Refresh Connect 4 before joining."), {code:"GAMEPLAY_BLOCKED"});
        }
        if (template?.gameId === "checkers" && !supportsCheckers(socket)) {
          throw Object.assign(new Error("Refresh Checkers before joining."), {code:"GAMEPLAY_BLOCKED"});
        }
        if (template?.gameId === "blitz-chess" && !supportsChess(socket)) {
          throw Object.assign(new Error("Refresh Chess before joining."), {code:"GAMEPLAY_BLOCKED"});
        }
        if (template?.gameId === "memory-heist" && !supportsHeist(socket)) {
          throw Object.assign(new Error("Refresh Memory Heist before joining."), {code:"GAMEPLAY_BLOCKED"});
        }
        const isSupportedAuthorityGame = Boolean(
          template && isSupportedServerGame(template.gameId, template.rulesVersion),
        );
        const tournament=template?.format==='TOURNAMENT_BRACKET'&&(isCoinTemplate(templateId)?coinTournamentsEnabled():knockoutEnabled())?await readProduct(templateId):null;
        if (process.env.ENABLE_COMPETITION_AUTHORITY !== 'true' || !isSupportedAuthorityGame || (!tournament&&(template?.format !== 'HEAD_TO_HEAD' || template?.participantCapacity !== 2))) {
          throw Object.assign(new Error('Competition gameplay is blocked pending live authority acceptance.'), {code:'GAMEPLAY_BLOCKED'});
        }
        const inviteCode = typeof payload.inviteCode === "string" ? payload.inviteCode.trim() : undefined;
        const joinResult = tournament?await new TournamentService(competitionAccounting(templateId)).join(templateId,socket.data.userId,Date.now(),{inviteCode}):await instanceService.joinCompetitionQueue(
          templateId,
          socket.data.userId,
          competitionAccounting(templateId),
          { isGuest: Boolean(socket.data.isGuest) },
        );

        authority.registerCompetitionSocket(socket.data.userId, joinResult.instanceId, socket);

        socket.emit("competition:joined", {
          instanceId: joinResult.instanceId,
          templateId: joinResult.templateId,
          seatIndex: joinResult.seatIndex,
          currentParticipants: joinResult.currentParticipants,
          participantCapacity: joinResult.participantCapacity,
        });

        // If instance is locked (full capacity), immediately process & start ready authority match
        if (tournament) {
          await new TournamentService(competitionAccounting(templateId)).process(joinResult.instanceId);
          await authority.startReadyBracketMatches(joinResult.instanceId).catch((err) => {
            logger.error("[competition] Immediate bracket launch failed; recovery loop will retry", err);
          });
        } else if (joinResult.isLocked) {
          await authority.create(joinResult.instanceId);
        }
      } catch (err: any) {
        logger.error('[competition] join failed',err);
        socket.emit('competition:error', playerCompetitionError(err, 'COMPETITION_JOIN_FAILED'));
      }
    };

    socket.on("competition:join", handleJoinCompetition);
    socket.on("joinCompetition", handleJoinCompetition);

    const handleCancelCompetition = async (payload: { instanceId: string }) => {
      if (!payload?.instanceId) {
        socket.emit("competition:error", {
          code: "INVALID_PAYLOAD",
          message: "A valid instanceId must be provided to cancel entry.",
        });
        return;
      }

      try {
        const owned = await instanceService.getInstance(payload.instanceId);
        if (socket.data.isGuest || !owned?.participants.some(p => p.userId === socket.data.userId)) throw new Error('Participant ownership required.');
        if(isMockTemplate(owned.templateId) && (!allowedMockUser(socket.data.userId) ||
          !validMockAuthorization((socket.handshake.auth as {stagingMockAuthorization?:unknown})?.stagingMockAuthorization)))
          throw new Error('Staging mock competition authorization required.');
        const cancelResult = await lifecycleEngine.cancelUnfilledInstance(
          payload.instanceId,
          competitionAccounting(owned.templateId),
          "User cancelled entry before match lock",
          socket.data.userId,
        );

        if (cancelResult.cancelled) {
          socket.emit("competition:cancelled", {
            instanceId: payload.instanceId,
            reason: "User cancelled entry before match lock",
          });
        } else {
          socket.emit("competition:error", {
            code: "CANCEL_REJECTED",
            message: "Cannot cancel entry. The competition may already be locked or started.",
          });
        }
      } catch (err: any) {
        logger.error('[competition] cancellation failed',err);
        socket.emit('competition:error', playerCompetitionError(err, 'COMPETITION_CANCEL_FAILED'));
      }
    };

    socket.on("competition:cancel", handleCancelCompetition);

    socket.on("challengeFriend" as any, () => {
      socket.emit("inviteError", { message: "Paid private friend challenges are prohibited." });
    });

    socket.on("inviteFriend", (payload) => {
      if (!checkSocketRateLimit(socket.id, "inviteFriend", 6, 10_000)) {
        socket.emit("inviteError", { message: "Too many invite requests." });
        return;
      }
      void handleInviteFriend(socket, payload);
    });

    socket.on("respondInvite", (payload) => {
      if (!checkSocketRateLimit(socket.id, "respondInvite", 10, 10_000)) return;
      handleRespondInvite(socket, payload);
    });

    socket.on("cancelInvite", (payload) => {
      if (!checkSocketRateLimit(socket.id, "cancelInvite", 10, 10_000)) return;
      handleCancelInvite(socket, payload);
    });

    socket.on("createGuestLink", (payload) => {
      if (!checkSocketRateLimit(socket.id, "createGuestLink", 6, 10_000)) return;
      handleCreateGuestLink(socket, payload);
    });

    socket.on("joinGuestLink", (payload) => {
      if (!checkSocketRateLimit(socket.id, "joinGuestLink", 6, 10_000)) return;
      handleJoinGuestLink(socket, payload);
    });

    socket.on("cancelGuestLink", () => {
      if (!checkSocketRateLimit(socket.id, "cancelGuestLink", 10, 10_000)) return;
      handleCancelGuestLink(socket);
    });

    socket.on("rematch:offer", (payload) => {
      if (!checkSocketRateLimit(socket.id, "rematch:offer", 6, 10_000)) {
        const matchId = typeof payload?.matchId === "string" ? payload.matchId : "";
        socket.emit("rematch:unavailable", {
          matchId,
          code: "RATE_LIMITED",
          reason: "Too many rematch requests. Please wait a moment.",
        });
        return;
      }
      rematchManager.offerRematch(socket, payload);
    });

    socket.on("rematch:accept", (payload) => {
      if (!checkSocketRateLimit(socket.id, "rematch:accept", 6, 10_000)) {
        const matchId = typeof payload?.matchId === "string" ? payload.matchId : "";
        socket.emit("rematch:unavailable", {
          matchId,
          code: "RATE_LIMITED",
          reason: "Too many rematch requests. Please wait a moment.",
        });
        return;
      }
      rematchManager.acceptRematch(socket, payload);
    });

    socket.on("rematch:decline", (payload) => {
      if (!checkSocketRateLimit(socket.id, "rematch:decline", 10, 10_000)) return;
      rematchManager.declineRematch(socket, payload);
    });

    socket.on("rematch:cancel", (payload) => {
      if (!checkSocketRateLimit(socket.id, "rematch:cancel", 10, 10_000)) return;
      rematchManager.cancelRematch(socket, payload);
    });

    socket.on("requestRematch", (payload) => {
      if (!checkSocketRateLimit(socket.id, "requestRematch", 6, 10_000)) return;
      handleRequestRematch(socket, payload);
    });

    socket.on("declineRematch", (payload) => {
      if (!checkSocketRateLimit(socket.id, "declineRematch", 10, 10_000)) return;
      handleDeclineRematch(socket, payload);
    });

    socket.on("prism:input", (payload) => {
      if (checkSocketRateLimit(socket.id, "prism:input", 350, 5_000)) prismInput(socket, payload);
    });

    socket.on("submitScore", (payload) => {
      if (!checkSocketRateLimit(socket.id, "submitScore", 2, 5_000)) return;
      submitScore(socket, payload);
    });

    socket.on("turn_match:move", (payload) => {
      if (!checkSocketRateLimit(socket.id, "turn_match:move", 20, 5_000)) return;
      if (payload && typeof payload.matchId === "string") {
        markMatchPlayerPresent(payload.matchId, socket.data.userId);
      }
      turnBasedPvpRuntime.handleMove(socket, payload);
    });

    socket.on("turn_match:resign", (payload) => {
      if (!checkSocketRateLimit(socket.id, "turn_match:resign", 4, 10_000)) return;
      turnBasedPvpRuntime.handleResign(socket, payload);
    });

    socket.on("turn_match:sync", (payload) => {
      if (!checkSocketRateLimit(socket.id, "turn_match:sync", 10, 10_000)) return;
      turnBasedPvpRuntime.handleSync(socket, payload);
    });

    socket.on("lexiduel:guess", (payload) => {
      if (!checkSocketRateLimit(socket.id, "lexiduel:guess", 20, 5_000)) return;
      if (payload && typeof payload.matchId === "string") {
        markMatchPlayerPresent(payload.matchId, socket.data.userId);
      }
      lexiduelPvpRuntime.handleGuess(socket, payload);
    });

    socket.on("lexiduel:forfeit", (payload) => {
      if (!checkSocketRateLimit(socket.id, "lexiduel:forfeit", 4, 10_000)) return;
      lexiduelPvpRuntime.handleForfeit(socket, payload);
    });

    socket.on("lexiduel:sync", (payload) => {
      if (!checkSocketRateLimit(socket.id, "lexiduel:sync", 10, 10_000)) return;
      lexiduelPvpRuntime.handleSync(socket, payload);
    });

    socket.on("spot:ready", (payload) => {
      if (checkSocketRateLimit(socket.id, "spot:ready", 10, 10_000)) spotPvpRuntime.handleReady(socket, payload);
    });

    socket.on("spot:tap", (payload) => {
      if (!checkSocketRateLimit(socket.id, "spot:tap", 35, 5_000)) return;
      if (payload && typeof payload.matchId === "string") {
        markMatchPlayerPresent(payload.matchId, socket.data.userId);
      }
      spotPvpRuntime.handleTap(socket, payload);
    });

    socket.on("spot:forfeit", (payload) => {
      if (!checkSocketRateLimit(socket.id, "spot:forfeit", 4, 10_000)) return;
      spotPvpRuntime.handleForfeit(socket, payload);
    });

    socket.on("spot:sync", (payload) => {
      if (!checkSocketRateLimit(socket.id, "spot:sync", 10, 10_000)) return;
      spotPvpRuntime.handleSync(socket, payload);
    });

    socket.on("penalty:stance", (payload) => {
      if (!checkSocketRateLimit(socket.id, "penalty:stance", 30, 2_000)) return;
      if (payload && typeof payload.matchId === "string") {
        markMatchPlayerPresent(payload.matchId, socket.data.userId);
      }
      penaltyClashPvpRuntime.handleStance(socket, payload);
    });

    socket.on("penalty:shoot", (payload) => {
      if (!checkSocketRateLimit(socket.id, "penalty:shoot", 10, 5_000)) return;
      if (payload && typeof payload.matchId === "string") {
        markMatchPlayerPresent(payload.matchId, socket.data.userId);
      }
      penaltyClashPvpRuntime.handleShoot(socket, payload);
    });

    socket.on("penalty:dive", (payload) => {
      if (!checkSocketRateLimit(socket.id, "penalty:dive", 10, 5_000)) return;
      if (payload && typeof payload.matchId === "string") {
        markMatchPlayerPresent(payload.matchId, socket.data.userId);
      }
      penaltyClashPvpRuntime.handleDive(socket, payload);
    });

    socket.on("penalty:skip_replay", (payload) => {
      if (!checkSocketRateLimit(socket.id, "penalty:skip_replay", 10, 5_000)) return;
      penaltyClashPvpRuntime.handleSkipReplay(socket, payload);
    });

    socket.on("penalty:forfeit", (payload) => {
      if (!checkSocketRateLimit(socket.id, "penalty:forfeit", 4, 10_000)) return;
      penaltyClashPvpRuntime.handleForfeit(socket, payload);
    });

    socket.on("penalty:sync", (payload) => {
      if (!checkSocketRateLimit(socket.id, "penalty:sync", 10, 10_000)) return;
      penaltyClashPvpRuntime.handleSync(socket, payload);
    });

    socket.on("memory_heist:answer", (payload) => {
      if (!checkSocketRateLimit(socket.id, "memory_heist:answer", 20, 5_000)) return;
      if (payload && typeof payload.matchId === "string") {
        markMatchPlayerPresent(payload.matchId, socket.data.userId);
      }
      memoryHeistPvpRuntime.handleAnswer(socket, payload);
    });

    socket.on("memory_heist:forfeit", (payload) => {
      if (!checkSocketRateLimit(socket.id, "memory_heist:forfeit", 4, 10_000)) return;
      memoryHeistPvpRuntime.handleForfeit(socket, payload);
    });

    socket.on("memory_heist:sync", (payload) => {
      if (!checkSocketRateLimit(socket.id, "memory_heist:sync", 10, 10_000)) return;
      memoryHeistPvpRuntime.handleSync(socket, payload);
    });

    // Evidence only — no match state or outcome impact. See PROGRESS.md's
    // freeze-frame Known Gaps entry: this and the client-side auto-forfeit
    // are both things a modified client can simply not do, so this is one
    // signal to look at later, not an enforcement mechanism.
    socket.on("visibilityHidden", (payload) => {
      if (!checkSocketRateLimit(socket.id, "visibilityHidden", 5, 10_000)) return;
      if (!payload || typeof payload.matchId !== "string" || !isSocketInMatch(socket, payload.matchId)) return;
      logger.warn(`[matchmaking] visibility-hidden reported: match=${payload.matchId} user=${socket.data.username}`);
    });

    socket.on("disconnect", () => {
      cancelInvitesForSocket(socket);
      unregisterPresence(socket);
      handleDisconnect(socket);
    });
  });

  return io;
}
