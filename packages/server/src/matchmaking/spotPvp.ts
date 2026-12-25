import {
  SPOT_GAME_ID, type SpotSeat, type SpotEndedPayload, type SpotTapPayload,
  type SpotReadyPayload, type SpotSyncPayload, type MatchResolvedPayload,
} from "@derasarium/shared";
import { spotRank } from "../spot/scoring";
import { SpotGame } from "../spot/engine";
import type { MatchmakingSocket } from "./socketAuth";
import { logger } from "../utils/safeLogger";

type Player = { userId: string; username: string; socket?: MatchmakingSocket };
export type SpotMatchCompletion = {
  rankP1: number; rankP2: number;
  scoreP1: number; scoreP2: number;
  winnerSeat: SpotSeat | null;
  reason: SpotEndedPayload["reason"];
};
type Start = {
  matchId: string; p1: Player; p2: Player;
  onComplete: (result: SpotMatchCompletion) => void | Promise<void>;
};
type Duel = Start & { game: SpotGame; timer: ReturnType<typeof setInterval> };
const seats = ["p1","p2"] as const;

export class SpotPvpRuntime {
  private readonly sessions = new Map<string,Duel>();
  private readonly reports = new Map<string, {
    expires: number;
    players: Map<string,{ended:SpotEndedPayload; resolution?:MatchResolvedPayload}>;
  }>();

  isSupported(id: string) { return id === SPOT_GAME_ID; }
  hasSession(id: string) { return this.sessions.has(id); }

  protectCompletedBoard(id: string) {
    const s=this.sessions.get(id);
    if (!s) return this.reports.has(id);
    if (s.game.advance()) this.publish(s);
    return s.game.finalReveal || s.game.ended;
  }

  startSession(start: Start) {
    const id = start.matchId;
    this.cleanupSession(id);
    this.reports.delete(id);
    const game = new SpotGame(id,{p1:start.p1.username,p2:start.p2.username});
    const timer = setInterval(() => {
      const session = this.sessions.get(id);
      if (session && session.game.advance()) this.publish(session);
    },100);
    timer.unref();
    const session = {...start,game,timer};
    this.sessions.set(id,session);
    this.publish(session);
  }

  cleanupSession(id: string) {
    const s = this.sessions.get(id);
    if (!s) return;
    clearInterval(s.timer);
    s.game.dispose();
    this.sessions.delete(id);
  }

  close() {
    for (const id of this.sessions.keys()) this.cleanupSession(id);
    this.reports.clear();
  }

  private report(id: string,userId: string) {
    const item = this.reports.get(id);
    if (!item || item.expires <= Date.now()) return;
    return item.players.get(userId);
  }
  hasCompletedReport(id:string,userId:string) { return Boolean(this.report(id,userId)); }
  rememberResolution(userId:string, payload:MatchResolvedPayload) {
    const r = this.report(payload.matchId,userId);
    if (r) r.resolution = {...payload,canRematch:false,rematchMeta:undefined};
  }
  restoreResolvedMatch(socket:MatchmakingSocket,id:string) {
    const r = this.report(id,socket.data.userId);
    if (!r?.resolution || !socket.connected) return false;
    socket.emit("spot:ended",r.ended);
    socket.emit("matchResolved",r.resolution);
    return true;
  }

  private publish(s: Duel) {
    const {game,matchId} = s;
    if (!game.ended) {
      for (const seat of seats) {
        const socket = s[seat].socket;
        if (socket?.connected) socket.emit("spot:state",game.state(seat));
      }
      return;
    }
    this.cleanupSession(matchId);
    const now = Date.now();
    for (const [id,item] of this.reports) {
      if (item.expires>now && this.reports.size<2048) break;
      this.reports.delete(id);
    }
    const players = new Map(seats.map(seat=>[s[seat].userId,{ended:game.result(seat)}]));
    this.reports.set(matchId,{expires:now+60000,players});
    for (const seat of seats) {
      const p = s[seat];
      if (p.socket?.connected) p.socket.emit("spot:ended",players.get(p.userId)!.ended);
    }
    const {winnerSeat,reason,p1,p2} = players.get(s.p1.userId)!.ended;
    void Promise.resolve(s.onComplete({
      winnerSeat,reason,
      scoreP1:p1.totalScore, scoreP2:p2.totalScore,
      rankP1:spotRank(p1), rankP2:spotRank(p2),
    })).catch(e=>logger.error("[spot] completion failed",e));
  }

  private active(socket: MatchmakingSocket, id: string) {
    const s = this.sessions.get(id);
    if (!s) return;
    const seat = seats.find(k=>s[k].socket===socket && s[k].userId===socket.data.userId);
    if (!seat) return;
    if (s.game.advance()) {
      this.publish(s);
      if (s.game.ended) return;
    }
    return {s,seat};
  }
  handleReady(socket:MatchmakingSocket,p:SpotReadyPayload) {
    const a=this.active(socket,p?.matchId);
    if (!a) return;
    a.s.game.ready(a.seat,p.roundId);
    this.publish(a.s);
  }
  handleTap(socket:MatchmakingSocket,p:SpotTapPayload) {
    const a=this.active(socket,p?.matchId);
    if (!a) return;
    const message=a.s.game.tap(a.seat,p);
    if (message) socket.emit("spot:error",{matchId:p.matchId,message});
    else this.publish(a.s);
  }
  handleSync(socket:MatchmakingSocket,p:SpotSyncPayload) {
    const a=this.active(socket,p?.matchId);
    if (a) socket.emit("spot:state",a.s.game.state(a.seat));
    else {
      const r=this.report(p?.matchId,socket.data.userId);
      if (r) socket.emit("spot:ended",r.ended);
    }
  }
  rebindSocket(id:string,userId:string,socket:MatchmakingSocket) {
    const s=this.sessions.get(id);
    if (userId!==socket.data.userId) return;
    if (s) {
      const seat=seats.find(k=>s[k].userId===userId);
      if (!seat) return;
      s[seat].socket=socket;
    }
    this.handleSync(socket,{matchId:id});
  }
  handleForfeit(socket:MatchmakingSocket,p:SpotSyncPayload) {
    const a=this.active(socket,p?.matchId);
    if (!a) return;
    a.s.game.forfeit(a.seat,"forfeit");
    this.publish(a.s);
  }
  forfeitByDisconnect(id:string,userId:string) {
    const s=this.sessions.get(id);
    if (!s) return;
    const seat=seats.find(k=>s[k].userId===userId);
    if (!seat) return;
    if (this.protectCompletedBoard(id)) return;
    s.game.forfeit(seat,"disconnect");
    this.publish(s);
  }
}
export const spotPvpRuntime = new SpotPvpRuntime();
