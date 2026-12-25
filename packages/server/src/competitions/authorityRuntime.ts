import { playerPoints } from '../spot/scoring';
import { displayGameScore, penaltyTournamentScore } from '../games/playerScores';
import { prismRival } from "../matchmaking/prismDuel";
import { logger } from '../utils/safeLogger';
import { randomBytes } from 'node:crypto';
import { performance } from 'node:perf_hooks';
import { FIXED_TIMESTEP_SEC, LEXIDUEL_DURATION_MS, MEMORY_HEIST_OBSERVE_MS, MEMORY_HEIST_QUESTION_MS, MEMORY_HEIST_REVEAL_MS, MEMORY_HEIST_ROUNDS, SPOT_LOAD_MS, SPOT_REVEAL_MS, SPOT_ROUND_MS, SPOT_ROUNDS, type AuthorityBinding, type AuthorityControls, type AuthoritySnapshot, type AuthorityState, type TurnMatchEndReason, type TurnMatchSeat } from '@derasarium/shared';
import { getServerGamePlugin, type ServerGamePlugin } from '../games/registry';
import type { MatchmakingSocket } from '../matchmaking/socketAuth';
import { getOnlineSocket } from '../matchmaking/presence';
import { lexiduelPvpRuntime, supportsLexi } from '../matchmaking/lexiduelPvp';
import { HEIST_DELIVERY_MS, memoryHeistPvpRuntime, supportsHeist } from '../matchmaking/memoryHeistPvp';
import { spotPvpRuntime } from '../matchmaking/spotPvp';
import { penaltyClashPvpRuntime } from '../matchmaking/penaltyClashPvp';
import { supportsConnect, supportsCheckers, supportsChess, turnBasedPvpRuntime } from '../matchmaking/turnBasedPvp';
import { AuthorityStore, defaultAuthorityCapTicks } from './authorityStore';
import { measureAdmission } from './authorityAdmission';
import { recordAdmission, recordAuthorityError, recordAuthorityReconnect } from './operationsTelemetry';
import { pool } from '../db/client';
import { TournamentService } from './tournamentService';
import { supportedTournamentRules, coinTournamentsEnabled, ensureCoinTournamentCatalog, ensureTournamentCatalog, knockoutEnabled } from './tournamentPersistence';

/** Constructor dependencies only; never populated from socket or HTTP messages. */
export interface AuthorityOptions { capTicks?: number; countdownMs?: number; readyMs?: number; reconnectMs?: number; seedFactory?: () => number }
/** Single held state or discrete hop pulses. Accepted controls are discarded after consumption. */
export class LiveControls {
  seq = -1; private tokens = 12; private refill = 0; lastInput = -Infinity;
  held = { moveLeft:false,moveRight:false,moveUp:false,moveDown:false,shootPressed:false };
  hopPulses = { hopUp: false, hopDown: false, hopLeft: false, hopRight: false };
  movePulses = { moveUp: false, moveDown: false, moveLeft: false, moveRight: false };
  cellInput: { action?: 'reveal' | 'flag'; col?: number; row?: number } = {};
  chessMove: { moveFrom?: string; moveTo?: string; resign?: boolean } = {};
  c4Move: { dropCol?: number; resign?: boolean } = {};
  chkMove: { from?: number; to?: number; resign?: boolean } = {};
  prismPulses = { moveLeft: false, moveRight: false, softDrop: false, hardDrop: false, rotateCw: false, rotateCcw: false, holdPiece: false };
  dropPending = false;
  accept(p: AuthorityControls, now: number, snapshotTimes: Map<number,number>, gameId = 'prism-drop') {
    if (!Number.isSafeInteger(p.seq) || p.seq <= this.seq) throw Error('INPUT_SEQUENCE');
    if (!Number.isSafeInteger(p.snapshot) || now-(snapshotTimes.get(p.snapshot)??-Infinity)>500) throw Error('INPUT_STALE');
    this.tokens=Math.min(12,this.tokens+Math.max(0,now-this.refill)*0.06); this.refill=now;
    if (this.tokens<1) throw Error('INPUT_RATE');
    if (gameId === 'checkers') {
      if (p.resign !== undefined && typeof p.resign !== 'boolean') throw Error('INPUT_SHAPE');
      if (p.chkFrom !== undefined || p.chkTo !== undefined) {
        if (typeof p.chkFrom !== 'number' || typeof p.chkTo !== 'number' || !Number.isInteger(p.chkFrom) || !Number.isInteger(p.chkTo) || p.chkFrom < 0 || p.chkFrom >= 64 || p.chkTo < 0 || p.chkTo >= 64) throw Error('INPUT_SHAPE');
      }
      this.tokens--; this.seq=p.seq; this.lastInput=now;
      if (p.resign) this.chkMove = { resign: true };
      else if (p.chkFrom !== undefined && p.chkTo !== undefined) this.chkMove = { from: p.chkFrom, to: p.chkTo };
    } else if (gameId === 'connect-4') {
      if (p.resign !== undefined && typeof p.resign !== 'boolean') throw Error('INPUT_SHAPE');
      if (p.dropCol !== undefined && (typeof p.dropCol !== 'number' || !Number.isInteger(p.dropCol) || p.dropCol < 0 || p.dropCol > 6)) throw Error('INPUT_SHAPE');
      this.tokens--; this.seq=p.seq; this.lastInput=now;
      if (p.resign) this.c4Move = { resign: true };
      else if (p.dropCol !== undefined) this.c4Move = { dropCol: p.dropCol };
    } else if (gameId === 'blitz-chess') {
      if (p.resign !== undefined && typeof p.resign !== 'boolean') throw Error('INPUT_SHAPE');
      if (p.moveFrom !== undefined || p.moveTo !== undefined) {
        if (typeof p.moveFrom !== 'string' || typeof p.moveTo !== 'string' || !/^[a-h][1-8]$/.test(p.moveFrom) || !/^[a-h][1-8]$/.test(p.moveTo)) throw Error('INPUT_SHAPE');
      }
      this.tokens--; this.seq=p.seq; this.lastInput=now;
      if (p.resign) this.chessMove = { resign: true };
      else if (p.moveFrom && p.moveTo) this.chessMove = { moveFrom: p.moveFrom, moveTo: p.moveTo };
    } else if (gameId === 'brick-breaker') {
      for (const k of ['left','right'] as const) if (p[k] !== undefined && typeof p[k] !== 'boolean') throw Error('INPUT_SHAPE');
      this.tokens--; this.seq=p.seq; this.lastInput=now;
      this.held={moveLeft:Boolean(p.left),moveRight:Boolean(p.right),moveUp:false,moveDown:false,shootPressed:false};
    } else if (gameId === '2048-blitz' || gameId === 'neon-snake') {
      const moveKeys = ['moveUp','moveDown','moveLeft','moveRight'] as const;
      for (const k of moveKeys) if (p[k] !== undefined && typeof p[k] !== 'boolean') throw Error('INPUT_SHAPE');
      this.tokens--; this.seq=p.seq; this.lastInput=now;
      this.movePulses = {
        moveUp: this.movePulses.moveUp || Boolean(p.moveUp),
        moveDown: this.movePulses.moveDown || Boolean(p.moveDown),
        moveLeft: this.movePulses.moveLeft || Boolean(p.moveLeft),
        moveRight: this.movePulses.moveRight || Boolean(p.moveRight),
      };
    } else if (gameId === 'stack-tower') {
      if (p.drop !== undefined && typeof p.drop !== 'boolean') throw Error('INPUT_SHAPE');
      this.tokens--; this.seq=p.seq; this.lastInput=now;
      this.dropPending = this.dropPending || Boolean(p.drop);
    } else if (gameId === 'prism-drop') {
      const prismKeys = ['moveLeft','moveRight','softDrop','hardDrop','rotateCw','rotateCcw','holdPiece'] as const;
      for (const k of prismKeys) if (p[k] !== undefined && typeof p[k] !== 'boolean') throw Error('INPUT_SHAPE');
      this.tokens--; this.seq=p.seq; this.lastInput=now;
      this.prismPulses = {
        moveLeft: this.prismPulses.moveLeft || Boolean(p.moveLeft),
        moveRight: this.prismPulses.moveRight || Boolean(p.moveRight),
        softDrop: Boolean(p.softDrop),
        hardDrop: this.prismPulses.hardDrop || Boolean(p.hardDrop),
        rotateCw: this.prismPulses.rotateCw || Boolean(p.rotateCw),
        rotateCcw: this.prismPulses.rotateCcw || Boolean(p.rotateCcw),
        holdPiece: this.prismPulses.holdPiece || Boolean(p.holdPiece),
      };
    } else {
      for (const k of ['left','right','up','down','fire'] as const) if (typeof p[k] !== 'boolean') throw Error('INPUT_SHAPE');
      this.tokens--; this.seq=p.seq; this.lastInput=now;
      this.held={moveLeft:Boolean(p.left),moveRight:Boolean(p.right),moveUp:Boolean(p.up),moveDown:Boolean(p.down),shootPressed:this.held.shootPressed||Boolean(p.fire)};
    }
  }
  take(now: number, gameId = 'prism-drop') {
    if (now-this.lastInput>250) this.neutral();
    if (gameId === 'checkers') {
      const m = this.chkMove;
      this.chkMove = {};
      return m;
    }
    if (gameId === 'connect-4') {
      const m = this.c4Move;
      this.c4Move = {};
      return m;
    }
    if (gameId === 'blitz-chess') {
      const m = this.chessMove;
      this.chessMove = {};
      return m;
    }
    if (gameId === 'brick-breaker') {
      return { left: this.held.moveLeft, right: this.held.moveRight };
    }
    if (gameId === '2048-blitz' || gameId === 'neon-snake') {
      const moves = { ...this.movePulses };
      this.movePulses = { moveUp: false, moveDown: false, moveLeft: false, moveRight: false };
      return moves;
    }
    if (gameId === 'stack-tower') {
      const drop = this.dropPending;
      this.dropPending = false;
      return { drop };
    }
    if (gameId === 'prism-drop') {
      const p = { ...this.prismPulses };
      this.prismPulses = { moveLeft: false, moveRight: false, softDrop: this.prismPulses.softDrop, hardDrop: false, rotateCw: false, rotateCcw: false, holdPiece: false };
      return p;
    }
    const input={...this.held}; this.held.shootPressed=false; return input;
  }
  neutral() {
    this.held={moveLeft:false,moveRight:false,moveUp:false,moveDown:false,shootPressed:false};
    this.hopPulses = { hopUp: false, hopDown: false, hopLeft: false, hopRight: false };
    this.movePulses = { moveUp: false, moveDown: false, moveLeft: false, moveRight: false };
    this.cellInput = {};
    this.chessMove = {};
    this.c4Move = {};
    this.chkMove = {};
    this.prismPulses = { moveLeft: false, moveRight: false, softDrop: false, hardDrop: false, rotateCw: false, rotateCcw: false, holdPiece: false };
    this.dropPending = false;
  }
}
interface Player {
  userId:string; username:string; sessionId:string; binding?:AuthorityBinding; socket?:MatchmakingSocket;
  state:AuthorityState; gameState:unknown; pvpScore?:number;
  disconnectedAt:number|null; snapshots:Map<number,number>; snapshotSeq:number; pending:Promise<void>; readyPendingEpoch?:number;
}
type DirectPvpKind = 'none' | 'turn-based' | 'lexiduel' | 'spot-the-difference' | 'penalty-clash' | 'memory-heist';
function resolveDirectPvpKind(gameId: string): DirectPvpKind {
  if (turnBasedPvpRuntime.isSupported(gameId)) return 'turn-based';
  if (lexiduelPvpRuntime.isSupported(gameId)) return 'lexiduel';
  if (spotPvpRuntime.isSupported(gameId)) return 'spot-the-difference';
  if (penaltyClashPvpRuntime.isSupported(gameId)) return 'penalty-clash';
  if (memoryHeistPvpRuntime.isSupported(gameId)) return 'memory-heist';
  return 'none';
}
interface Run {
  id:string; instanceId:string; matchId:string; gameId:string; version:string; seed:number; pvpMode:boolean; pvpKind:DirectPvpKind; plugin:ServerGamePlugin<any>; players:Player[]; created:number; createdWallMs:number;
  bracketMatchId?:string; readyMs:number; capTicks:number;
  startAt:number|null; deadline:number|null; startMono:number|null; ticks:number; snapshot:number;
  stopped:boolean; starting:boolean; leaseConfirmed:number; lastSnapshot:number; lastSnapshotPublished?:number;
  delivery:{generated:number;emitAttempts:number;backpressure:number;bytes:number;maxBytes:number;maxCreationToEmitMs:number;transports:Record<string,number>};
  metrics:{ activeLeaseMaxMs:number; waitingLeaseMaxMs:number; finalizingLeaseMaxMs:number; maxSnapshotGapMs:number; controls:number; maxTickMs:number; startMs:number; snapshotMs:number; maxSnapshotMs:number; snapshots:number; bindMaxMs:number; resultWriteMaxMs:number };
  timer:ReturnType<typeof setInterval>;
}
const activeAuthorityRuntimes = new Set<AuthorityRuntime>();

export function getActiveAuthorityMatchesLive(nowMs = Date.now()) {
  const results: Array<{
    matchId: string;
    gameId: string;
    mode: "Tournament" | "Competition";
    players: Array<{ userId: string; username: string }>;
    startedAt: string;
    elapsedSeconds: number;
  }> = [];
  for (const runtime of activeAuthorityRuntimes) {
    for (const r of runtime.runs.values()) {
      if (r.stopped) continue;
      const startedAtMs = r.startAt ?? r.createdWallMs;
      results.push({
        matchId: r.matchId,
        gameId: r.gameId,
        mode: r.bracketMatchId ? "Tournament" : "Competition",
        players: r.players.map((p) => ({
          userId: p.userId,
          username: p.socket?.data.username ?? getOnlineSocket(p.userId)?.data.username ?? p.userId,
        })),
        startedAt: new Date(startedAtMs).toISOString(),
        elapsedSeconds: Math.max(0, Math.floor((nowMs - startedAtMs) / 1000)),
      });
    }
  }
  return results;
}

export class AuthorityRuntime {
  readonly runs=new Map<string,Run>();
  readonly metrics={ticks:0,tickMs:0,maxTickMs:0,snapshots:0,bytes:0,maxLeaseRoundtripMs:0};
  private readonly competitionSockets=new Map<string,MatchmakingSocket>();
  private readonly latestCompetitionSocketByUser=new Map<string,MatchmakingSocket>();
  private recoveryTimer:ReturnType<typeof setInterval>;
  private leaseTimer:ReturnType<typeof setInterval>;
  private renewing=false;
  private recovering=false;
  private recoveryFailed=false;
  private catalogAt=0;
  private coinCatalogAt=0;
  constructor(readonly store=new AuthorityStore(), readonly options:AuthorityOptions={}) {
    activeAuthorityRuntimes.add(this);
    this.leaseTimer=setInterval(()=>{
      if(this.renewing||!this.runs.size)return;
      this.renewing=true;const sent=performance.now(),runs=[...this.runs.values()];
      const phases=runs.map(r=>r.stopped?'finalizingLeaseMaxMs' as const:r.startMono!==null&&sent>=r.startMono?'activeLeaseMaxMs' as const:'waitingLeaseMaxMs' as const);
      void store.renew(runs.map(r=>r.id)).then(ids=>{
        const elapsed=performance.now()-sent;
        this.metrics.maxLeaseRoundtripMs=Math.max(this.metrics.maxLeaseRoundtripMs,elapsed);
        runs.forEach((r,i)=>{const key=phases[i];r.metrics[key]=Math.max(r.metrics[key],elapsed);});
        for(const r of runs){if(ids.has(r.id))r.leaseConfirmed=sent;else if(!r.stopped)void this.finish(r,'LEASE_LOST',undefined,true);}
      }).catch(()=>{
        const elapsed=performance.now()-sent;
        this.metrics.maxLeaseRoundtripMs=Math.max(this.metrics.maxLeaseRoundtripMs,elapsed);
        runs.forEach((r,i)=>{const key=phases[i];r.metrics[key]=Math.max(r.metrics[key],elapsed);});
        logger.warn('[authority] heartbeat failed',JSON.stringify({durationMs:elapsed,runCount:runs.length}));
        for(const r of runs)void this.finish(r,'LEASE_LOST',undefined,true);
      }).finally(()=>{this.renewing=false});
    },500);this.leaseTimer.unref();
    this.recoveryTimer=setInterval(()=>{
      if(this.recovering)return;this.recovering=true;
      void store.recover().then(()=>this.pumpTournaments()).then(()=>{this.recoveryFailed=false}).catch(err=>{
        if(!this.recoveryFailed)logger.warn('[authority] Recovery delayed; durable outcomes are preserved and will retry.',err instanceof Error?err.message:String(err));
        this.recoveryFailed=true;
      }).finally(()=>{this.recovering=false;});
    },1000);
    this.recoveryTimer.unref();
  }
  /** Records the exact socket participating in a competition so presence-only sockets (e.g. InviteProvider) cannot hijack authority:session delivery. */
  registerCompetitionSocket(userId:string,instanceId:string,socket:MatchmakingSocket) {
    if(!socket.connected)return;
    this.competitionSockets.set(`${instanceId}:${userId}`,socket);
    this.latestCompetitionSocketByUser.set(userId,socket);
  }
  private resolvePlayerSocket(instanceId:string,userId:string):MatchmakingSocket|undefined {
    const scoped=this.competitionSockets.get(`${instanceId}:${userId}`);
    if(scoped?.connected)return scoped;
    if(scoped)this.competitionSockets.delete(`${instanceId}:${userId}`);
    const latest=this.latestCompetitionSocketByUser.get(userId);
    if(latest?.connected)return latest;
    if(latest)this.latestCompetitionSocketByUser.delete(userId);
    return getOnlineSocket(userId);
  }
  controlsBoard(socket: MatchmakingSocket, matchId: string): boolean {
    for (const run of this.runs.values()) {
      if (run.matchId !== matchId || !run.pvpMode || run.stopped) continue;
      return run.players.some(player => player.userId === socket.data.userId && player.socket === socket);
    }
    return false;
  }

  private findRun(instanceId:string,userId:string,matchId?:string){
    // A stopped semifinal can still be delivering receipts when the scheduler
    // starts the final. Instance-wide resume must select a live round.
    return [...this.runs.values()].find(r=>r.instanceId===instanceId&&
      (matchId===undefined?!r.stopped:r.matchId===matchId)&&r.players.some(p=>p.userId===userId));
  }
  /** Immediately launches READY bracket matches (optionally scoped to one instance) with per-match error isolation. */
  async startReadyBracketMatches(instanceId?:string){
    if(this.closed)return;
    const ready=(await pool.query(
      `SELECT b.id,b.instance_id FROM competition_bracket_matches b JOIN competition_tournaments t ON t.instance_id=b.instance_id
       JOIN competition_instances ci ON ci.id=b.instance_id AND ci.rules_version=($2::jsonb ->> ci.game_id)
       LEFT JOIN competition_special_cycles cy ON cy.id=t.cycle_id
       WHERE b.state='READY' AND t.state='PLAYING' AND ($1::text IS NULL OR b.instance_id=$1)
         AND (cy.id IS NULL OR cy.starts_at<=clock_timestamp())
       ORDER BY b.instance_id,b.round,b.position LIMIT 32`,
      [instanceId??null,supportedTournamentRules],
    )).rows;
    for(const b of ready){
      if(this.closed)return;
      // A second process may win this slot. Durable row and unique live-run locks decide ownership.
      try{
        await this.create(b.instance_id,b.id);
      }catch(e){
        const message=e instanceof Error?e.message:String(e);
        if(message!=='BRACKET_NOT_READY'){
          logger.error('[authority] Failed to start ready bracket match',JSON.stringify({instanceId:b.instance_id,bracketMatchId:b.id,error:message}));
        }
      }
    }
  }
  /** Persisted jobs also finish after the new-entry switch is turned off. */
  async pumpTournaments(){
    if(this.closed)return;
    if(knockoutEnabled()&&Date.now()-this.catalogAt>60000){
      try{await ensureTournamentCatalog();this.catalogAt=Date.now();}
      catch(e){logger.error('[authority] Failed to sync GEL knockout catalog:',e instanceof Error?e.message:String(e));}
    }
    if(coinTournamentsEnabled()&&Date.now()-this.coinCatalogAt>60000){
      try{await ensureCoinTournamentCatalog();this.coinCatalogAt=Date.now();}
      catch(e){logger.error('[authority] Failed to sync Coins tournament catalog:',e instanceof Error?e.message:String(e));}
    }
    try{
      await new TournamentService(this.store.accounting).recover();
    }catch(e){
      logger.error('[authority] Tournament service recovery error:',e instanceof Error?e.message:String(e));
    }
    const active=(await pool.query("SELECT instance_id FROM competition_tournaments WHERE state='PLAYING'")).rows.map(r=>r.instance_id);
    for(const r of this.runs.values())if(r.bracketMatchId&&!active.includes(r.instanceId)&&!r.stopped)void this.finish(r,'TOURNAMENT_VOIDED',undefined,true);
    await this.startReadyBracketMatches();
  }
  register(socket:MatchmakingSocket) {
    let windowStart=performance.now(),messages=0,lastResume=-Infinity;
    const guarded=(fn:(p:any)=>Promise<void>|void)=>(p:unknown)=>{
      if(performance.now()-windowStart>=1000){windowStart=performance.now();messages=0;}
      if(++messages>120)return;
      if(socket.data.isGuest) { socket.emit('authority:error',{code:'AUTH_REQUIRED'}); return; }
      if (!p || typeof p!=='object' || Buffer.byteLength(JSON.stringify(p))>1024) { socket.emit('authority:error',{code:'MESSAGE_SHAPE'}); return; }
      void Promise.resolve().then(()=>fn(p)).catch(e=>{const code=typeof e.message==='string'&&/^[A-Z_]+$/.test(e.message)?e.message:'AUTHORITY_UNAVAILABLE';recordAuthorityError(code);socket.emit('authority:error',{code});});
    };
    socket.on('authority:resume',guarded(async p=>{
      if(performance.now()-lastResume<500)throw Error('RESUME_RATE');lastResume=performance.now();
      if(typeof p.instanceId==='string'&&p.instanceId){
        this.registerCompetitionSocket(socket.data.userId,p.instanceId,socket);
      }
      const r=this.findRun(p.instanceId,socket.data.userId);
      if(!r) {
        const outcome=await this.store.resumeOutcome(p.instanceId,socket.data.userId);
        if(outcome) {socket.emit('authority:outcome',outcome);return;}
        throw Error('SESSION_UNAVAILABLE');
      }
      const player=r.players.find(a=>a.userId===socket.data.userId);
      if(!player) throw Error('SESSION_OWNERSHIP');
      if(r.pvpMode){
        this.bindPvp(r,player,socket);
        return;
      }
      await this.bind(r,player,socket);
    }));
    socket.on('authority:ready',guarded(async p=>{
      const {r,player}=this.authenticate(socket,p);
      if(player.state!=='CREATED'||player.readyPendingEpoch===p.epoch) throw Error('ILLEGAL_READY');
      player.readyPendingEpoch=p.epoch;
      try {
      const admission=await measureAdmission(socket);
      recordAdmission(r.instanceId,r.gameId,admission);
      logger.info('[authority] admission metrics',JSON.stringify({instanceId:r.instanceId,...admission}));
      // The peer's concurrent probe may already have ended this exact run.
      // Its terminal outcome is authoritative; there is no ready action left.
      if(r.stopped)return;
      // Reauthenticate after the asynchronous measurement so a replaced controller
      // cannot void or ready its successor's run.
      this.authenticate(socket,p);
      if(!admission.accepted) {await this.finish(r,'LATENCY_ADMISSION_FAILED',undefined,true);return;}
      if(player.state!=='CREATED')throw Error('ILLEGAL_READY');
      await this.store.ready(r.id,player.sessionId,socket.id,p.epoch); player.state='READY';
      if(r.players.every(a=>a.state==='READY')&&!r.starting) {
        r.starting=true;
        try {
          const began=performance.now();
          const timing=await this.store.start(r.id,this.options.countdownMs??3000,r.capTicks);
          r.metrics.startMs=performance.now()-began;
          if(r.stopped)return;
          Object.assign(r,timing); r.startMono=performance.now()+timing.startAt-Date.now();
          r.players.forEach(a=>{a.state='ACTIVE';});
        } catch (err) {
          logger.error('[authority] Failed to start run',JSON.stringify({instanceId:r.instanceId,matchId:r.matchId,error:err instanceof Error?err.message:String(err)}));
          await this.finish(r,'START_FAILED',undefined,true);
        }
      }
      } finally {if(player.readyPendingEpoch===p.epoch)player.readyPendingEpoch=undefined;}
    }));
    socket.on('authority:controls',guarded(p=>{
      if(this.findRun(p.instanceId,socket.data.userId,p.matchId)?.stopped)return;
      const {r,player}=this.authenticate(socket,p);
      if(player.state!=='ACTIVE'||!r.startAt||Date.now()<r.startAt) throw Error('NOT_ACTIVE');
      if(Object.keys(p).some(k=>!r.plugin.allowedControlKeys.includes(k))) throw Error('INPUT_SHAPE');
      r.plugin.applyInput(player.gameState,p,performance.now(),player.snapshots);
      r.metrics.controls++;
    }));
    socket.on('authority:forfeit',guarded(async p=>{
      const {r,player}=this.authenticate(socket,p);
      if(player.state!=='ACTIVE') throw Error('ILLEGAL_FORFEIT');
      const opponent=r.players.find(a=>a!==player)!;
      await this.finish(r,'EXPLICIT_FORFEIT',opponent.socket?.connected?player.userId:undefined,!opponent.socket?.connected);
    }));
    socket.on('disconnect',()=>{
      for(const [key,registered] of this.competitionSockets.entries()) if(registered.id===socket.id) this.competitionSockets.delete(key);
      if(this.latestCompetitionSocketByUser.get(socket.data.userId)?.id===socket.id) this.latestCompetitionSocketByUser.delete(socket.data.userId);
      for(const r of this.runs.values()) for(const p of r.players) if(p.socket?.id===socket.id) { p.disconnectedAt=performance.now(); if(!r.pvpMode&&p.gameState) r.plugin.resetControls(p.gameState,false); }
    });
  }
  authenticate(socket:MatchmakingSocket,p:AuthorityBinding) {
    const r=this.findRun(p.instanceId,socket.data.userId,p.matchId);
    const player=r?.players.find(a=>a.sessionId===p.sessionId);
    if(!r||r.stopped||!player||player.userId!==socket.data.userId||player.socket?.id!==socket.id) throw Error('SESSION_OWNERSHIP');
    const b=player.binding;
    if(!b||Object.keys(b).some(k=>p[k as keyof AuthorityBinding]!==b[k as keyof AuthorityBinding])) throw Error('SESSION_BINDING');
    if(performance.now()-r.leaseConfirmed>1900) throw Error('AUTHORITY_UNHEALTHY');
    return {r,player};
  }
  async bind(r:Run,p:Player,socket:MatchmakingSocket) {
    // Serialize simultaneous reconnects so an older database response cannot regain control.
    p.pending=p.pending.catch(()=>{}).then(async()=>{
      if(r.stopped)throw Error('SESSION_TERMINAL');
      if(p.binding&&p.disconnectedAt!==null) recordAuthorityReconnect(r.instanceId,r.gameId);
      const nonce=randomBytes(24).toString('hex');
      const began=performance.now();
      const epoch=await this.store.bind(r.id,p.sessionId,socket.id,nonce);
      r.metrics.bindMaxMs=Math.max(r.metrics.bindMaxMs,performance.now()-began);
      if(p.socket&&p.socket.id!==socket.id) p.socket.emit('authority:error',{code:'CONTROLLER_REPLACED'});
      p.socket=socket; p.disconnectedAt=null; r.plugin.resetControls(p.gameState,true); p.snapshots.clear();
      p.binding={sessionId:p.sessionId,instanceId:r.instanceId,matchId:r.matchId,gameId:r.gameId,version:r.version,nonce,epoch};
      socket.emit('authority:session',p.binding);
      this.snapshot(r,p);
    });
    return p.pending;
  }
  private async resolvePlayerUsernames(r:Run):Promise<void> {
    const missing=r.players.filter(p=>!p.username||p.username===p.userId).map(p=>p.userId);
    if(!missing.length)return;
    try {
      const res=await pool.query<{id:string;username:string}>('SELECT id, username FROM users WHERE id = ANY($1::text[])',[missing]);
      const map=new Map(res.rows.map(row=>[row.id,row.username]));
      for(const p of r.players){
        const found=map.get(p.userId);
        if(found)p.username=found;
      }
    } catch {
      // Non-fatal fallback: keep socket username or userId.
    }
  }
  private cleanupDirectPvp(r:Run) {
    if(r.pvpKind==='turn-based') turnBasedPvpRuntime.cleanupSession(r.matchId);
    else if(r.pvpKind==='lexiduel') lexiduelPvpRuntime.cleanupSession(r.matchId);
    else if(r.pvpKind==='spot-the-difference') spotPvpRuntime.cleanupSession(r.matchId);
    else if(r.pvpKind==='penalty-clash') penaltyClashPvpRuntime.cleanupSession(r.matchId);
    else if(r.pvpKind==='memory-heist') memoryHeistPvpRuntime.cleanupSession(r.matchId);
  }
  private forfeitDirectPvpByDisconnect(r:Run,userId:string) {
    if(r.pvpKind==='turn-based') turnBasedPvpRuntime.forfeitByDisconnect(r.matchId,userId);
    else if(r.pvpKind==='lexiduel') lexiduelPvpRuntime.forfeitByDisconnect(r.matchId,userId);
    else if(r.pvpKind==='spot-the-difference') spotPvpRuntime.forfeitByDisconnect(r.matchId,userId);
    else if(r.pvpKind==='penalty-clash') penaltyClashPvpRuntime.forfeitByDisconnect(r.matchId,userId);
    else if(r.pvpKind==='memory-heist') memoryHeistPvpRuntime.forfeitByDisconnect(r.matchId,userId);
  }
  private bindPvp(r:Run,p:Player,socket:MatchmakingSocket) {
    if(r.stopped)return;
    if(r.gameId==='lexiduel'&&!supportsLexi(socket))throw Error('GAMEPLAY_BLOCKED');
    if(r.gameId==='connect-4'&&!supportsConnect(socket))throw Error('GAMEPLAY_BLOCKED');
    if(r.gameId==='checkers'&&!supportsCheckers(socket))throw Error('GAMEPLAY_BLOCKED');
    if(r.gameId==='blitz-chess'&&!supportsChess(socket))throw Error('GAMEPLAY_BLOCKED');
    if(r.pvpKind==='memory-heist'&&!supportsHeist(socket))throw Error('GAMEPLAY_BLOCKED');
    if(p.socket&&p.socket.id!==socket.id&&p.socket.connected) {
      p.socket.emit('authority:error',{code:'CONTROLLER_REPLACED'});
    }
    p.socket=socket;
    p.disconnectedAt=null;
    if(socket.data.username) p.username=socket.data.username;
    const opponent=r.players.find(a=>a!==p);
    socket.emit('competition:matched',{
      matchId:r.matchId,
      instanceId:r.instanceId,
      gameId:r.gameId,
      seed:r.seed,
      opponentUsername:opponent?.username??'Opponent',
    });
    if(r.pvpKind==='turn-based') turnBasedPvpRuntime.rebindSocket(r.matchId,p.userId,socket);
    else if(r.pvpKind==='lexiduel') lexiduelPvpRuntime.rebindSocket(r.matchId,p.userId,socket);
    else if(r.pvpKind==='spot-the-difference') spotPvpRuntime.rebindSocket(r.matchId,p.userId,socket);
    else if(r.pvpKind==='penalty-clash') penaltyClashPvpRuntime.rebindSocket(r.matchId,p.userId,socket);
    else if(r.pvpKind==='memory-heist') memoryHeistPvpRuntime.rebindSocket(r.matchId,p.userId,socket);
  }
  private async finishTurnBasedPvp(r:Run,winnerSeat:TurnMatchSeat|null,reason:TurnMatchEndReason) {
    if(r.stopped)return;
    if(winnerSeat&&(reason==='resignation'||reason==='disconnect')){
      await this.finishDirectPvpScore(r,winnerSeat,Number(winnerSeat==='p1'),Number(winnerSeat==='p2'),reason);
      return;
    }
    const [p1,p2]=r.players;
    p1.pvpScore=winnerSeat==='p1'?1:0;
    p2.pvpScore=winnerSeat==='p2'?1:0;
    for(const p of r.players){
      p.state='COMPLETED';
      const score=p.pvpScore??0;
      p.pending=p.pending.then(()=>this.store.result(r.id,p.sessionId,score,1,reason.toUpperCase()));
    }
    await this.finish(r,`PVP_${reason.toUpperCase()}`,undefined,false);
  }
  private async finishDirectPvpScore(r:Run,winnerSeat:'p1'|'p2'|null,scoreP1:number,scoreP2:number,reason:string) {
    if(r.stopped)return;
    const [p1,p2]=r.players;
    let s1=Math.max(0,Math.min(2_147_483_647,Math.round(scoreP1)));
    let s2=Math.max(0,Math.min(2_147_483_647,Math.round(scoreP2)));
    const isForfeit=reason==='forfeit'||reason==='disconnect'||reason==='resignation';
    const forfeiter=isForfeit&&winnerSeat?(winnerSeat==='p1'?p2.userId:p1.userId):undefined;
    const bothInactive=r.pvpKind==='penalty-clash'&&reason==='forfeit'&&!winnerSeat;
    // A departing seat determines a forfeit even if the survivor was behind.
    // Preserve the actual goals and letter points in both players' receipts.
    const explicitForfeit=forfeiter && (r.pvpKind==='lexiduel'||r.pvpKind==='penalty-clash');
    if(bothInactive) {
      s1=s2=penaltyTournamentScore(0);
    } else if(r.pvpKind!=='spot-the-difference' && !explicitForfeit) {
      if(winnerSeat==='p1'&&s1<=s2) s1=s2+1;
      else if(winnerSeat==='p2'&&s2<=s1) s2=s1+1;
      else if(winnerSeat===null&&s1!==s2){ s1=0; s2=0; }
    }
    p1.pvpScore=s1;
    p2.pvpScore=s2;
    for(const p of r.players){
      const isLoserForfeit=Boolean(forfeiter&&p.userId===forfeiter);
      p.state=isLoserForfeit?'FORFEITED':'COMPLETED';
      const score=p.pvpScore??0;
      const resultReason=isLoserForfeit?'FORFEIT':forfeiter?'OPPONENT_FORFEIT':bothInactive?'BOTH_INACTIVE':reason.toUpperCase();
      p.pending=p.pending.then(()=>this.store.result(r.id,p.sessionId,score,1,resultReason,playerPoints(r.gameId,score)));
    }
    await this.finish(r,`PVP_${reason.toUpperCase()}`,forfeiter,false);
  }
  async create(instanceId:string,bracketMatchId?:string) {
    const record=await this.store.create(instanceId,this.options.capTicks,this.options.seedFactory?.(),bracketMatchId);
    if(this.closed)throw Error('AUTHORITY_CLOSED'); // The durable lease expires to the next owner.
    const plugin=getServerGamePlugin(record.gameId);
    if(!plugin)throw Error('AUTHORITY_UNSUPPORTED');
    const pvpKind=resolveDirectPvpKind(record.gameId);
    const pvpMode=pvpKind!=='none';
    const now=performance.now();
    const r:Run={...record,capTicks:record.capTicks??this.options.capTicks??defaultAuthorityCapTicks(record.gameId),gameId:record.gameId,version:record.version,seed:record.seed,pvpMode,pvpKind,plugin,players:record.sessions.map(s=>{
      const sock=this.resolvePlayerSocket(record.instanceId,s.userId);
      return { ...s,username:sock?.data.username??s.userId,state:'CREATED',gameState:pvpMode?null:plugin.createState(record.seed),disconnectedAt:now,snapshots:new Map(),snapshotSeq:0,pending:Promise.resolve() };
    }),created:now,createdWallMs:Date.now(),startAt:null,deadline:null,startMono:null,ticks:0,snapshot:0,stopped:false,starting:false,leaseConfirmed:now,lastSnapshot:now,delivery:{generated:0,emitAttempts:0,backpressure:0,bytes:0,maxBytes:0,maxCreationToEmitMs:0,transports:{}},metrics:{activeLeaseMaxMs:0,waitingLeaseMaxMs:0,finalizingLeaseMaxMs:0,maxSnapshotGapMs:0,controls:0,maxTickMs:0,startMs:0,snapshotMs:0,maxSnapshotMs:0,snapshots:0,bindMaxMs:0,resultWriteMaxMs:0},timer:null!};
    this.runs.set(bracketMatchId?record.matchId:instanceId,r);
    if(pvpMode){
      await this.resolvePlayerUsernames(r);
      for(const p of r.players){
        const socket=this.resolvePlayerSocket(r.instanceId,p.userId);
        if(socket?.connected){
          if(record.gameId==='lexiduel'&&!supportsLexi(socket)){
            await this.finish(r,'LEXIDUEL_INCOMPATIBLE',undefined,true);
            return r;
          }
          if(record.gameId==='connect-4'&&!supportsConnect(socket)){
            await this.finish(r,'CONNECT_INCOMPATIBLE',undefined,true);
            return r;
          }
          if(record.gameId==='checkers'&&!supportsCheckers(socket)){
            await this.finish(r,'CHECKERS_INCOMPATIBLE',undefined,true);
            return r;
          }
          if(record.gameId==='blitz-chess'&&!supportsChess(socket)){
            await this.finish(r,'CHESS_INCOMPATIBLE',undefined,true);
            return r;
          }
          if(pvpKind==='memory-heist'&&!supportsHeist(socket)){
            await this.finish(r,'HEIST_INCOMPATIBLE',undefined,true);
            return r;
          }
          p.socket=socket;
          p.disconnectedAt=null;
          if(socket.data.username)p.username=socket.data.username;
        }
      }
      try {
        const durationMs=record.gameId==='connect-4' && bracketMatchId ? 300_000 : pvpKind==='turn-based'
          ? turnBasedPvpRuntime.getInitialClockMs(record.gameId)*2+60_000
          : pvpKind==='lexiduel'
            ? LEXIDUEL_DURATION_MS+60_000
            : pvpKind==='penalty-clash'
              ? 360_000
              : pvpKind==='memory-heist'
                ? (MEMORY_HEIST_OBSERVE_MS+MEMORY_HEIST_QUESTION_MS+MEMORY_HEIST_REVEAL_MS+2*HEIST_DELIVERY_MS)*(MEMORY_HEIST_ROUNDS+Number(Boolean(bracketMatchId)))+60_000
                : (SPOT_LOAD_MS+SPOT_ROUND_MS+SPOT_REVEAL_MS)*SPOT_ROUNDS+60_000;
        const timing=typeof (this.store as any).activateDirectRun==='function'
          ? await (this.store as any).activateDirectRun(r.id,durationMs)
          : await this.store.start(r.id,0,r.capTicks);
        Object.assign(r,timing);
        r.startMono=performance.now();
        r.players.forEach(a=>{a.state='ACTIVE';});
      } catch (err) {
        logger.error('[authority] Failed to activate direct PvP tournament run',JSON.stringify({instanceId:r.instanceId,matchId:r.matchId,gameId:r.gameId,error:err instanceof Error?err.message:String(err)}));
        await this.finish(r,'START_FAILED',undefined,true);
        return r;
      }
      const [p1,p2]=r.players;
      if(p1.socket?.connected){
        p1.socket.emit('competition:matched',{matchId:r.matchId,instanceId:r.instanceId,gameId:r.gameId,seed:r.seed,opponentUsername:p2.username});
      }
      if(p2.socket?.connected){
        p2.socket.emit('competition:matched',{matchId:r.matchId,instanceId:r.instanceId,gameId:r.gameId,seed:r.seed,opponentUsername:p1.username});
      }
      if(pvpKind==='turn-based'){
        turnBasedPvpRuntime.startSession({
          matchId:r.matchId,
          gameId:r.gameId,
          seed:record.seed,
          mode:r.bracketMatchId?'Tournament':'PvP',
          replayPair:record.replayPair,
          instanceId:r.instanceId,
          p1:{userId:p1.userId,username:p1.username,socket:p1.socket},
          p2:{userId:p2.userId,username:p2.username,socket:p2.socket},
          onComplete:(winnerSeat,reason)=>this.finishTurnBasedPvp(r,winnerSeat,reason),
        });
      }else if(pvpKind==='lexiduel'){
        lexiduelPvpRuntime.startSession({
          matchId:r.matchId,
          tournament:true,
          p1:{userId:p1.userId,username:p1.username,socket:p1.socket},
          p2:{userId:p2.userId,username:p2.username,socket:p2.socket},
          onComplete:(completion)=>this.finishDirectPvpScore(r,completion.winnerSeat,completion.scoreP1,completion.scoreP2,completion.reason),
        });
      }else if(pvpKind==='spot-the-difference'){
        spotPvpRuntime.startSession({
          matchId:r.matchId,
          p1:{userId:p1.userId,username:p1.username,socket:p1.socket},
          p2:{userId:p2.userId,username:p2.username,socket:p2.socket},
          onComplete:(completion)=>this.finishDirectPvpScore(r,completion.winnerSeat,completion.rankP1,completion.rankP2,completion.reason),
        });
      }else if(pvpKind==='penalty-clash'){
        penaltyClashPvpRuntime.startSession({
          matchId:r.matchId,
          seed:record.seed,
          startGraceMs:0,
          p1:{userId:p1.userId,username:p1.username,socket:p1.socket},
          p2:{userId:p2.userId,username:p2.username,socket:p2.socket},
          onComplete:({winnerSeat,goalsP1,goalsP2,reason})=>this.finishDirectPvpScore(
            r,winnerSeat,penaltyTournamentScore(goalsP1),penaltyTournamentScore(goalsP2),reason,
          ),
        });
      }else if(pvpKind==='memory-heist'){
        memoryHeistPvpRuntime.startSession({
          suddenDeath:Boolean(r.bracketMatchId),
          onRenderFailure:()=>this.finish(r,"HEIST_RENDER_FAILED",undefined,true),
          matchId:r.matchId,
          startGraceMs:0,
          p1:{userId:p1.userId,username:p1.username,socket:p1.socket},
          p2:{userId:p2.userId,username:p2.username,socket:p2.socket},
          onComplete:(completion)=>this.finishDirectPvpScore(r,completion.winnerSeat,completion.scoreP1,completion.scoreP2,completion.reason),
        });
      }
      r.timer=setInterval(()=>this.tick(r),250); r.timer.unref();
      return r;
    }
    r.timer=setInterval(()=>this.tick(r),4); r.timer.unref();
    for(const p of r.players) { const socket=this.resolvePlayerSocket(r.instanceId,p.userId); if(socket) await this.bind(r,p,socket); }
    return r;
  }
  snapshot(r:Run,p:Player,reliable=false) {
    const began=performance.now();
    const seq=++p.snapshotSeq, createdAt=Date.now();
    const base:AuthoritySnapshot={sessionId:p.sessionId,epoch:p.binding?.epoch??0,createdAt,emittedAt:0,seq,serverTime:createdAt,startAt:r.startAt,deadline:r.deadline,state:p.state,tickCount:r.plugin.getTickCount(p.gameState),score:r.plugin.getScore(p.gameState),gameOver:false};
    const value=r.plugin.serializeSnapshot(p.gameState,base);
    if (r.gameId === 'prism-drop') {
      const other = r.players.find(seat => seat !== p);
      if (other) value.pdRival = prismRival(other.socket?.data.username || 'Rival', other.gameState);
    }
    p.snapshots.set(seq,performance.now());
    for(const [key,time] of p.snapshots) if(performance.now()-time>500) p.snapshots.delete(key);
    value.emittedAt=Date.now();
    if(p.state==='ACTIVE'&&r.startAt!==null&&value.serverTime>=r.startAt){
      const bytes=Buffer.byteLength(JSON.stringify(value));r.delivery.generated++;r.delivery.bytes+=bytes;r.delivery.maxBytes=Math.max(r.delivery.maxBytes,bytes);
      r.delivery.maxCreationToEmitMs=Math.max(r.delivery.maxCreationToEmitMs,value.emittedAt-createdAt);
      if(p.socket?.connected){r.delivery.emitAttempts++;const transport=p.socket.conn.transport.name;r.delivery.transports[transport]=(r.delivery.transports[transport]??0)+1;if(!p.socket.conn.transport.writable)r.delivery.backpressure++;}
    }
    if(p.socket?.connected) { (reliable?p.socket:p.socket.volatile).emit('authority:snapshot',value); this.metrics.snapshots++; this.metrics.bytes+=Buffer.byteLength(JSON.stringify(value)); }
    const elapsed=performance.now()-began;
    r.metrics.snapshotMs+=elapsed;r.metrics.maxSnapshotMs=Math.max(r.metrics.maxSnapshotMs,elapsed);r.metrics.snapshots++;
  }
  private async persistResult(r:Run,p:Player,reason:string) {
    const began=performance.now();
    try {await this.store.result(r.id,p.sessionId,r.plugin.getScore(p.gameState),r.plugin.getTickCount(p.gameState),reason);}
    finally {r.metrics.resultWriteMaxMs=Math.max(r.metrics.resultWriteMaxMs,performance.now()-began);}
  }
  tick(r:Run) {
    if(r.stopped)return;
    const now=performance.now();
    if(now-r.leaseConfirmed>1900) { logger.warn('[authority] lease acknowledgement age ms',Math.round(now-r.leaseConfirmed)); void this.finish(r,'LEASE_UNCERTAIN',undefined,true); return; }
    if(r.pvpMode){
      const graceMs=this.options.reconnectMs??15000;
      const disconnected=r.players.filter(p=>!p.socket?.connected);
      if(disconnected.length===2&&disconnected.every(p=>p.disconnectedAt!==null&&now-p.disconnectedAt>graceMs)){
        if(r.pvpKind==='lexiduel' && lexiduelPvpRuntime.protectCompletedBoard(r.matchId))return;
        if(r.pvpKind==='spot-the-difference' && spotPvpRuntime.protectCompletedBoard(r.matchId))return;
        this.cleanupDirectPvp(r);
        void this.finish(r,'BOTH_DISCONNECTED',undefined,true);
        return;
      }
      const gone=disconnected.length===1?disconnected.find(p=>p.state==='ACTIVE'&&p.disconnectedAt!==null&&now-p.disconnectedAt>graceMs):undefined;
      if(gone){
        this.forfeitDirectPvpByDisconnect(r,gone.userId);
      }
      return;
    }
    if(r.startMono===null) {
      if(now-r.created>(r.bracketMatchId?r.readyMs:(this.options.readyMs??30000))&&!r.starting){
        const ready=r.players.filter(p=>p.state==='READY'&&p.socket?.connected);
        const absent=r.players.find(p=>p.state==='CREATED');
        if(r.bracketMatchId&&ready.length===1&&absent)void this.finish(r,'READY_NO_SHOW',absent.userId);
        else void this.finish(r,'READY_EXPIRED',undefined,true);
      }
    } else if(now>=r.startMono) {
      const target=Math.floor((now-r.startMono)/(FIXED_TIMESTEP_SEC*1000));
      if(now-r.startMono-r.ticks*FIXED_TIMESTEP_SEC*1000>250) { void this.finish(r,'SERVER_TICK_LAG',undefined,true); return; }
      const capTicks=r.capTicks;
      while(r.ticks<target&&!r.stopped) {
        const began=performance.now(); r.ticks++;
        for(const p of r.players) if(p.state==='ACTIVE') {
          const collision=r.plugin.tick(p.gameState,FIXED_TIMESTEP_SEC,now);
          if(collision||r.plugin.isFinished(p.gameState,capTicks)) {
            p.state='COMPLETED';
            p.pending=p.pending.then(()=>this.persistResult(r,p,collision?'COLLISION':'CAP_REACHED'));
            void p.pending.catch(()=>this.finish(r,'RESULT_PERSISTENCE_FAILED',undefined,true));
          }
        }
        const cost=performance.now()-began; this.metrics.ticks++; this.metrics.tickMs+=cost; this.metrics.maxTickMs=Math.max(this.metrics.maxTickMs,cost);
        r.metrics.maxTickMs=Math.max(r.metrics.maxTickMs,cost);
      }
      if(r.players.every(p=>p.state==='COMPLETED')) { void this.finish(r,'SERVER_RESULTS'); return; }
      const disconnected=r.players.filter(p=>!p.socket?.connected);
      // A host can drain both transports just before delivering SIGTERM. Keep the
      // same reconnect grace so close() can fence recovery without refunding a
      // healthy bracket first. Two genuinely absent players still void after it.
      if(disconnected.length===2&&disconnected.every(p=>p.disconnectedAt!==null&&now-p.disconnectedAt>(this.options.reconnectMs??10000))) {
        void this.finish(r,'BOTH_DISCONNECTED',undefined,true); return;
      }
      const gone=disconnected.length===1?disconnected.find(p=>p.state==='ACTIVE'&&p.disconnectedAt!==null&&now-p.disconnectedAt>(this.options.reconnectMs??10000)):undefined;
      if(gone) {
        const opponent=r.players.find(p=>p!==gone)!;
        const healthy=opponent.state==='COMPLETED'||now-r.plugin.getLastInputAt(opponent.gameState)<1000;
        void this.finish(r,healthy?'RECONNECT_EXPIRED':'NETWORK_UNCERTAIN',healthy?gone.userId:undefined,!healthy);return;
      }
    }
    if(now-r.lastSnapshot>=50) {
      r.metrics.maxSnapshotGapMs=Math.max(r.metrics.maxSnapshotGapMs,now-(r.lastSnapshotPublished??r.created));
      r.lastSnapshotPublished=now;
      // Keep the 20Hz schedule anchored. Resetting to now on coarse timers
      // accumulated drift and reduced actual publication to roughly 16Hz.
      r.lastSnapshot+=Math.floor((now-r.lastSnapshot)/50)*50;
      r.players.forEach(p=>this.snapshot(r,p));
    }
  }
  async finish(r:Run,reason:string,forfeitUser?:string,systemVoid=false) {
    if(r.stopped)return;
    logger.info('[authority] terminal reason:',reason);
    const finished=performance.now();
    let receiptWaitMs=0, decisionAndApplyMs=0, notificationEmitMs=0;
    r.stopped=true; clearInterval(r.timer);
    if(r.pvpMode) this.cleanupDirectPvp(r);
    let resolvedOutcomeStatus:string|null=null;
    try {
      if(reason==='READY_NO_SHOW'&&forfeitUser)await this.store.noShow(r.id,forfeitUser);
      if(!r.pvpMode&&forfeitUser&&!systemVoid) for(const p of r.players) if(p.state==='ACTIVE') {
        p.state=p.userId===forfeitUser?'FORFEITED':'COMPLETED';
        p.pending=p.pending.then(()=>this.persistResult(r,p,p.userId===forfeitUser?'FORFEIT':'OPPONENT_FORFEIT'));
      }
      if(!r.pvpMode){
        for(const p of r.players){if(systemVoid)p.state='VOIDED';this.snapshot(r,p,true);}
      }
      const receiptsStarted=performance.now();
      await Promise.all(r.players.map(p=>p.pending));
      receiptWaitMs=performance.now()-receiptsStarted;
      const decisionStarted=performance.now();
      const outcome=await this.store.decide(r.id,reason,forfeitUser,systemVoid);
      resolvedOutcomeStatus=outcome.status;
      decisionAndApplyMs=performance.now()-decisionStarted;
      const notificationStarted=performance.now();
      r.players.forEach(p=>p.socket?.emit('authority:outcome',{...outcome,matchId:r.matchId,yourScore:r.pvpMode?(displayGameScore(r.gameId,p.pvpScore??null,'receipt')??undefined):r.plugin.getScore(p.gameState)}));
      notificationEmitMs=performance.now()-notificationStarted;
    } catch (err) {
      logger.error('[authority] Failed to finalize run',JSON.stringify({instanceId:r.instanceId,matchId:r.matchId,reason,error:err instanceof Error?err.message:String(err)}));
      // No speculative winner: durable decisions retry; lost state expires to recovery/refund.
      r.players.forEach(p=>p.socket?.emit('authority:error',{code:'RESULT_PENDING_RECOVERY'}));
    } finally {
      // Bounded operational evidence; never includes controls, session nonces or account identifiers.
      logger.info('[authority] run metrics',JSON.stringify({instanceId:r.instanceId,reason,ticks:r.ticks,activeMs:r.startMono===null?0:Math.max(0,finished-r.startMono),settlementMs:performance.now()-finished,receiptWaitMs,decisionAndApplyMs,notificationEmitMs,...r.metrics,delivery:r.delivery}));
      this.runs.delete(r.bracketMatchId?r.matchId:r.instanceId);
    }
    if(r.bracketMatchId&&resolvedOutcomeStatus==='ROUND_COMPLETE'){
      void this.startReadyBracketMatches(r.instanceId).catch(err=>{
        logger.error('[authority] Failed to launch next bracket round immediately',err instanceof Error?err.message:String(err));
      });
    }
  }
  private closed=false;
  close() {
    if(this.closed)return;this.closed=true;
    activeAuthorityRuntimes.delete(this);
    this.competitionSockets.clear();
    this.latestCompetitionSocketByUser.clear();
    logger.info('[authority] runtime metrics',JSON.stringify({...this.metrics,averageRunTickMs:this.metrics.ticks?this.metrics.tickMs/this.metrics.ticks:0}));
    clearInterval(this.recoveryTimer);clearInterval(this.leaseTimer);
    for(const r of this.runs.values()){
      r.stopped=true;clearInterval(r.timer);
      if(r.pvpMode)this.cleanupDirectPvp(r);
    }
    this.runs.clear();void this.store.close().catch(()=>{});
  }
}
