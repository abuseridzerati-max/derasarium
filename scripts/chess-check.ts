import assert from "node:assert/strict";
import { BLITZ_CHESS_AUTHORITY_VERSION, type TurnMatchEndedPayload } from "@derasarium/shared";
import { BlitzChessEngine, Chess, hasMatingMaterial } from "../games/blitz-chess/engine";
import { TurnBasedPvpRuntime, supportsChess } from "../packages/server/src/matchmaking/turnBasedPvp";
import type { MatchmakingSocket } from "../packages/server/src/matchmaking/socketAuth";

let count = 0;
function check(name: string, condition: boolean) {
  assert.ok(condition, name);
  console.log("PASS", name);
  count++;
}

const play = (line: string) => {
  const game = new BlitzChessEngine(42);
  for (const token of line.split(" ")) assert.ok(game.applyMove({ from: token.slice(0, 2), to: token.slice(2) }));
  return game;
};
check("illegal pawn", !new BlitzChessEngine(1).applyMove({ from: "e2", to: "e5" }));
check("castle", play("e2e4 e7e5 g1f3 b8c6 f1c4 g8f6 e1g1").getPieceAt("f1")?.type === "r");
check("en passant", play("e2e4 a7a6 e4e5 d7d5 e5d6").capturedByWhite[0] === "p");
check("threefold", play("g1f3 g8f6 f3g1 f6g8 g1f3 g8f6 f3g1 f6g8").outcome === "draw");
for (const promotion of ["q", "r", "b", "n"] as const) {
  const game = new BlitzChessEngine(42);
  game.hydrateFromSnapshot({ tickCount: 0, score: 0, gameOver: false, chessFen: "7k/P7/8/8/8/8/8/7K w - - 0 1" });
  game.applyMove({ from: "a7", to: "a8", promotion });
  check("promotion " + promotion, game.getPieceAt("a8")?.type === promotion);
}
check("bare king cannot win on time", !hasMatingMaterial(new Chess("7k/P7/8/8/8/8/8/7K w - - 0 1"), "b"));
check("lone knight against queen", !hasMatingMaterial(new Chess("7k/6n1/8/8/8/8/8/Q6K w - - 0 1"), "b"));
check("opposing pawn may block", hasMatingMaterial(new Chess("7k/6n1/8/8/8/8/P7/7K w - - 0 1"), "b"));

const runtime = new TurnBasedPvpRuntime();
const realNow = Date.now;
let now = 100000;
function start(matchId: string, mode: "Friend" | "Tournament" | "PvP" = "Friend", instanceId?: string) {
  const results: TurnMatchEndedPayload[] = [];
  function socket(userId: string) {
    return { connected: true, data: { userId }, handshake: { auth: { chessVersion: BLITZ_CHESS_AUTHORITY_VERSION } },
      emit(event: string, payload: TurnMatchEndedPayload) { if (event === "turn_match:ended") results.push(payload); }
    } as unknown as MatchmakingSocket;
  }
  const white = socket("a"), black = socket("b");
  let settled = 0;
  runtime.startSession({ matchId, mode, instanceId, gameId: "blitz-chess", seed: 1,
    initialClockMs: 60000, incrementMs: 2000,
    p1: { userId: "a", username: "A", socket: white }, p2: { userId: "b", username: "B", socket: black },
    onComplete: () => { settled++; } });
  const state = () => runtime.getStateForUser(matchId, "a")!;
  const send = (actor: MatchmakingSocket, move: Record<string, unknown>) => runtime.handleMove(actor, { matchId, move });
  return { socket, white, black, state, send, results, settled: () => settled };
}
try {
  Date.now = () => now;
  for (const mode of ["Tournament", "PvP", "Friend"] as const) {
    const r = start(mode, mode, mode === "Friend" ? "bracket" : undefined);
    check("fixed 3+0 for " + mode + " competitive session", r.state().p1ClockMs === 180000 && r.state().chess?.incrementMs === 0);
  }
  const r = start("clock");
  check("current protocol only", supportsChess(r.white) && !supportsChess({} as MatchmakingSocket));
  now += 100;
  r.send(r.black, { ply: 0, from: "e7", to: "e5" });
  r.send(r.white, { ply: 0, from: "e2", to: "e5" });
  now += 500;
  check("illegal and out-of-turn attempts preserve grace", r.state().turnNumber === 0 && r.state().p1ClockMs === 60000);
  now += 3400;
  r.send(r.white, { ply: 0, from: "e2", to: "e4" });
  check("friend Fischer increment after elapsed second", r.state().p1ClockMs === 61000);
  r.send(r.white, { ply: 1, draw: "offer" });
  r.send(r.white, { ply: 1, draw: "accept" });
  check("cannot accept own offer", r.state().chess?.drawOffer === "p1");
  r.send(r.black, { ply: 1, draw: "decline" });
  r.send(r.white, { ply: 1, draw: "offer" });
  check("one offer per ply", r.state().chess?.drawOffer === null);
  const fresh = r.socket("b");
  runtime.rebindSocket("clock", "b", fresh);
  r.send(r.black, { ply: 1, from: "e7", to: "e5" });
  r.send(fresh, { ply: 0, from: "e7", to: "e5" });
  check("old socket and stale ply rejected", r.state().turnNumber === 1);
  r.send(fresh, { ply: 1, from: "e7", to: "e5" });
  check("rebound SAN history", r.state().chess?.moves.join(" ") === "e4 e5");
  r.send(fresh, { ply: 2, draw: "offer" });
  r.send(r.white, { ply: 2, draw: "accept" });
  check("agreed draw settles once", r.settled() === 1 && r.results[0]?.reason === "draw");
  const t = start("timeout");
  now += 63001;
  runtime.handleResign(t.black, { matchId: "timeout" });
  check("expiry precedes resignation between ticks", t.results[0]?.winnerSeat === "p2" && t.results[0].reason === "timeout");
  const m = start("mate");
  ["f2f3", "e7e5", "g2g4", "d8h4"].forEach((token, ply) =>
    m.send(ply % 2 ? m.black : m.white, { from: token.slice(0, 2), to: token.slice(2), ply }));
  check("mate recorded in both final snapshots", m.results.length === 2 && m.results.every(e =>
    e.reason === "checkmate" && e.winnerSeat === "p2" && e.finalState.chess?.moves.at(-1) === "Qh4#"));
} finally {
  Date.now = realNow;
  runtime.close();
}
console.log(count + " passed, 0 failed");
