import { randomInt, randomUUID } from "node:crypto";
import {
  SPOT_GAME_ID, SPOT_HIT, SPOT_MISS, SPOT_ROUNDS, SPOT_LOAD_MS, SPOT_ROUND_MS,
  SPOT_REVEAL_MS, SPOT_TARGETS, SPOT_COOLDOWN_MS,
  type SpotSeat, type SpotTapPayload, type SpotPhase, type SpotStatePayload,
  type SpotEndedPayload, type SpotRoundResult, type SpotSummary, type SpotRoundStats,
} from "@derasarium/shared";
import { spotRank } from "./scoring";
import { renderPair, sceneNames, variantCount } from "./art";

function sample(n: number, count: number) {
  const pool = Array.from({length:n}, (_,i)=>i);
  return Array.from({length:count}, () => pool.splice(randomInt(pool.length),1)[0]!);
}

// Only opaque, short-lived image handles leave the server. The public match
// seed is unrelated to either the scene order or the selected differences.
const media = new Map<string, { a: Buffer; b: Buffer }>();
export function readSpotImage(id: string, side: string) {
  if (side === "a" || side === "b") return media.get(id)?.[side];
}

function newTurn() {
  return {
    found: new Set<number>(), accepted: new Set<string>(), misses: 0, ready: false,
    elapsed: null as number | null, lastAt: -Infinity, lastTap: null as SpotStatePayload["lastTap"],
  };
}

type Turn = ReturnType<typeof newTurn>;
function stats(turn: Turn): SpotRoundStats {
  return {found:turn.found.size, misses:turn.misses, score:turn.found.size*SPOT_HIT-turn.misses*SPOT_MISS,
    elapsedMs:turn.elapsed ?? SPOT_ROUND_MS};
}


export class SpotGame {
  private readonly scenes = sample(sceneNames.length, SPOT_ROUNDS);
  private readonly history: SpotRoundResult[] = [];
  private turns = {p1:newTurn(), p2:newTurn()};
  private phase: SpotPhase = "loading";
  private until = 0;
  private roundIndex = 0;
  private roundId = "";
  private imageId = "";
  private targets: ReturnType<typeof renderPair>["targets"] = [];
  private reason: SpotEndedPayload["reason"] = "completed";
  private loser: SpotSeat | null = null;

  constructor(readonly matchId: string, private names: Record<SpotSeat,string>, private solo = false) {
    this.load();
  }

  private get scene() { return this.scenes[this.roundIndex]!; }
  get ended() { return this.phase === "ended"; }
  get finalReveal() { return this.phase === "reveal" && this.history.length === SPOT_ROUNDS; }
  private load() {
    this.dispose();
    this.phase = "loading";
    this.turns = {p1:newTurn(),p2:newTurn()};
    this.roundId = randomUUID();
    this.imageId = randomUUID();
    const {a,b,targets} = renderPair(this.scene,sample(variantCount(this.scene),SPOT_TARGETS));
    this.targets = targets;
    media.set(this.imageId,{a,b});
    this.until = Date.now() + SPOT_LOAD_MS;
  }

  dispose() { media.delete(this.imageId); }

  private play(now: number) {
    this.phase = "playing";
    this.until = now + SPOT_ROUND_MS;
  }

  private reveal(now: number) {
    this.history.push({roundIndex:this.roundIndex,scene:sceneNames[this.scene]!,p1:stats(this.turns.p1),p2:stats(this.turns.p2)});
    this.phase = "reveal";
    this.until = now + SPOT_REVEAL_MS;
  }

  advance(now = Date.now()) {
    if (this.ended || now < this.until) return false;
    if (this.phase === "loading") {
      if (this.solo) return false;
      this.play(now);
    } else if (this.phase === "playing") this.reveal(now);
    else if (this.roundIndex + 1 === SPOT_ROUNDS) this.phase = "ended";
    else { this.roundIndex++; this.load(); }
    return true;
  }

  ready(seat: SpotSeat, id: string) {
    if (id !== this.roundId || this.phase !== "loading") return;
    this.turns[seat].ready = true;
    if (this.turns.p1.ready && (this.solo || this.turns.p2.ready)) this.play(Date.now());
  }

  tap(seat: SpotSeat, p: SpotTapPayload, now = Date.now()): string | undefined {
    if (this.phase !== "playing" || now >= this.until || p.roundId !== this.roundId) return "Round closed.";
    const {x,y,tapId} = p;
    if (![x,y].every(v => Number.isFinite(v) && v >= 0 && v <= 1) ||
        typeof tapId !== "string" || !tapId || tapId.length > 64) return "Invalid tap.";
    const t = this.turns[seat];
    if (t.elapsed !== null || t.accepted.has(tapId)) return;
    if (now-t.lastAt < SPOT_COOLDOWN_MS) return "Tap a little slower.";
    const index = this.targets.findIndex(d => ((x-d.x)/d.rx)**2 + ((y-d.y)/d.ry)**2 <= 1);
    if (t.found.has(index)) return "Already found.";
    t.lastAt = now;
    t.accepted.add(tapId);
    t.lastTap = {x,y,tapId,hit:index>=0};
    if (index < 0) t.misses++;
    else t.found.add(index);
    if (t.found.size === SPOT_TARGETS) {
      t.elapsed = Math.max(0,now - (this.until-SPOT_ROUND_MS));
      if (this.solo || this.turns[seat === "p1" ? "p2" : "p1"].elapsed !== null) this.reveal(now);
    }
  }

  forfeit(seat: SpotSeat, reason: "forfeit" | "disconnect") {
    if (this.ended || this.finalReveal) return;
    if (this.phase !== "reveal") this.reveal(Date.now());
    this.loser = seat;
    this.reason = reason;
    this.phase = "ended";
  }

  private summary(seat: SpotSeat): SpotSummary {
    const rows = this.history.map(r=>r[seat]);
    if (this.phase === "playing") rows.push(stats(this.turns[seat]));
    return rows.reduce((s,r)=>({
      ...s,totalScore:s.totalScore+r.score,totalResponseMs:s.totalResponseMs+r.elapsedMs,
      found:s.found+r.found,misses:s.misses+r.misses,
    }),{username:this.names[seat],totalScore:0,totalResponseMs:0,found:0,misses:0});
  }

  state(seat: SpotSeat): SpotStatePayload {
    const now = Date.now();
    const other = seat === "p1" ? "p2" : "p1";
    const turn = this.turns[seat];
    const base = "/api/spot-the-difference/art/" + this.imageId;
    return {
      gameId:SPOT_GAME_ID,matchId:this.matchId,roundId:this.roundId,roundIndex:this.roundIndex,
      phase:this.phase,remainingMs:this.ended ? 0 : Math.max(0,this.until-now),serverTimeMs:now,
      scene:sceneNames[this.scene]!,imageA:base+"/a",imageB:base+"/b",yourSeat:seat,
      p1Username:this.names.p1,p2Username:this.names.p2,
      yourScore:this.summary(seat).totalScore,opponentScore:this.summary(other).totalScore,
      opponentFound:this.turns[other].found.size,found:[...turn.found].map(i=>this.targets[i]!),
      solutions:this.phase==="reveal" || this.ended ? this.targets : [],lastTap:turn.lastTap,
      completedRounds:[...this.history],
    };
  }

  result(seat: SpotSeat): SpotEndedPayload {
    if (!this.ended) throw Error("Round in progress");
    const p1=this.summary("p1"),p2=this.summary("p2");
    const diff=spotRank(p1)-spotRank(p2);
    const winnerSeat = this.loser ? (this.loser==="p1"?"p2":"p1") : diff===0 ? null : diff>0?"p1":"p2";
    return {gameId:SPOT_GAME_ID,matchId:this.matchId,reason:this.reason,winnerSeat,p1,p2,finalState:this.state(seat)};
  }
}
