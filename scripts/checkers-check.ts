import assert from "node:assert/strict";
import { CHECKERS_AUTHORITY_VERSION, type TurnMatchEndedPayload } from "@derasarium/shared";
import { countCheckersPieces, evaluateCheckersTerminal, getLegalCheckersMoves, newCheckersPosition, stepCheckers } from "../games/checkers/engine";
import { TurnBasedPvpRuntime, supportsCheckers } from "../packages/server/src/matchmaking/turnBasedPvp";
import type { MatchmakingSocket } from "../packages/server/src/matchmaking/socketAuth";

let count = 0;
function check(name: string, ok: boolean) {
  assert.ok(ok, name);
  console.log("PASS", name);
  count++;
}
function setup(pieces: Record<number, number>) {
  const p = newCheckersPosition();
  Object.assign(p.board.fill(0), pieces);
  p.repetitions = { ["1:" + p.board.join("")]: 1 };
  return p;
}
const opening = newCheckersPosition();
check("12 men each", Object.values(countCheckersPieces(opening.board)).every(n => n === 12));
check("seven opening choices", getLegalCheckersMoves(opening.board, 1, null).length === 7);
const fork = setup({42:1,46:1,33:3,17:3,37:3,7:3});
check("both routes including shorter capture allowed", getLegalCheckersMoves(fork.board, 1, null).length === 2);
const before = JSON.stringify(fork);
check("quiet move rejected without mutation", !stepCheckers(fork, 42, 35).ok && JSON.stringify(fork) === before);
check("same piece continues", stepCheckers(fork, 42, 24).ok && fork.chain === 24 && !stepCheckers(fork, 46, 28).ok);
check("single complete turn", stepCheckers(fork, 24, 10).ok && fork.active === 2 && fork.chain === null && fork.paths[0].join() === "42,24,10");
const crown = setup({17:1,10:3,12:3});
check("crowning ends chain", stepCheckers(crown, 17, 3).ok && crown.board[3] === 2 && crown.active === 2 && crown.chain === null);
check("only king jumps backwards", stepCheckers(setup({24:2,33:3}),24,42).ok && !stepCheckers(setup({24:1,33:3}),24,42).ok);
const blocked = evaluateCheckersTerminal(setup({8:1,1:3}).board, 1, null, 80);
check("blockade wins even on draw boundary", blocked.ended && blocked.winner === 2);
opening.quiet = 79;
const progress = stepCheckers(opening, 40, 33);
check("ordinary advance resets no-progress counter", progress.ok && !progress.ended && opening.quiet === 0);
const kings = setup({56:2,7:4});
kings.quiet = 78;
const first = stepCheckers(kings, 56, 49);
const second = stepCheckers(kings, 7, 14);
check("40 turns per player", first.ok && !first.ended && second.ok && second.ended?.reason === "no progress");
const loop = setup({56:2,7:4});
for (let i = 1; i <= 2; i++) {
  for (const [from, to] of [[56,49],[7,14],[49,56]]) assert.ok(stepCheckers(loop,from,to).ok);
  const move = stepCheckers(loop,14,7);
  check("repetition occurrence " + (i+1), move.ok && (i === 1 ? !move.ended : move.ended?.reason === "repetition"));
}

const realTime = Date.now;
let now = 100_000;
const rt = new TurnBasedPvpRuntime();
function session(id: string, mode: "Friend" | "Tournament" | "PvP", instanceId?: string) {
  const ends: TurnMatchEndedPayload[] = [];
  function client(userId: string) {
    return { connected: true, data: { userId }, handshake: { auth: { checkersVersion: CHECKERS_AUTHORITY_VERSION } },
      emit(event: string, payload: TurnMatchEndedPayload) { if (event === "turn_match:ended") ends.push(payload); }
    } as unknown as MatchmakingSocket;
  }
  const red = client("red"), black = client("black");
  let payments = 0;
  rt.startSession({ matchId:id, gameId:"checkers", seed:42, mode, instanceId, initialClockMs:300000, incrementMs:2000,
    p1:{ userId:"red", username:"R", socket:red }, p2:{ userId:"black", username:"B", socket:black },
    onComplete: () => { payments++; } });
  const state = () => rt.getStateForUser(id,"red")!;
  const send = (socket: MatchmakingSocket, move: Record<string, unknown>, ply = state().checkers!.revision) =>
    rt.handleMove(socket, { matchId:id, move:{ ...move, ply } });
  return { state, red, black, client, send, ends, payments: () => payments };
}
try {
  Date.now = () => now;
  for (const mode of ["Tournament","Friend","PvP"] as const) {
    const room = session(mode, mode, mode === "PvP" ? undefined : "bracket");
    check("fixed 3+1 despite caller overrides " + mode, room.state().p1ClockMs === 180000 && room.state().checkers?.incrementMs === 1000);
  }
  for (const mode of ["Tournament","Friend"] as const) {
    const r = session("chain"+mode, mode);
    const base = mode === "Friend" ? 300000 : 180000;
    const bonus = mode === "Friend" ? 2000 : 1000;
    check("current protocol " + mode, supportsCheckers(r.red) && !supportsCheckers({} as MatchmakingSocket));
    r.send(r.black, {from:17,to:24});
    r.send(r.red, {from:40,to:15});
    now += 500;
    check("invalid input preserves grace " + mode, r.state().p1ClockMs === base && r.state().checkers?.graceMs === 2500);
    for (const [from,to] of [[40,33],[17,24],[44,35],[19,26],[33,19],[12,26]]) {
      r.send(r.state().activeTurn === "p1" ? r.red : r.black, {from,to});
    }
    const mid = r.state();
    check("no mid-chain increment " + mode, mid.p2ClockMs === base + 2*bonus && mid.boardState.chainFromIdx === 26 && mid.turnNumber === 5);
    r.send(r.red, {draw:"offer"});
    check("draw unavailable mid-chain " + mode, !r.state().checkers?.drawOffer);
    const fresh = r.client("black");
    rt.rebindSocket("chain"+mode, "black", fresh);
    r.send(r.black,{from:26,to:44});
    r.send(fresh,{from:26,to:44},5);
    check("reconnect, stale controller and revision " + mode, r.state().checkers?.revision === 6 && r.state().boardState.chainFromIdx === 26);
    now += 250;
    r.send(fresh,{from:26,to:44});
    const after = r.state();
    check("one increment per completed turn " + mode, after.p2ClockMs === base + 3*bonus - 250 && after.turnNumber === 6 &&
      after.checkers?.paths.at(-1)?.join() === "12,26,44" && mid.checkers?.paths.at(-1)?.join() === "12,26");
    r.send(fresh,{draw:"offer"});
    r.send(fresh,{draw:"accept"});
    check("cannot accept own draw " + mode, r.state().checkers?.drawOffer === "p2");
    r.send(r.red,{draw:"accept"});
    check("agreed draw settles once " + mode, r.payments() === 1 && r.ends.length === 2 && r.ends[0].reason === "draw");
  }
  const offers = session("draw-race", "Tournament");
  offers.send(offers.red, {from:40,to:33});
  offers.send(offers.red, {draw:"offer"});
  offers.send(offers.black, {from:17,to:24}, 1);
  check("pre-offer move cannot dismiss a new draw offer", offers.state().checkers?.revision === 2 &&
    offers.state().checkers?.drawOffer === "p1" && offers.state().turnNumber === 1);
  offers.send(offers.black, {draw:"decline"});
  offers.send(offers.red, {draw:"offer"});
  offers.send(offers.black, {from:17,to:24}, 2);
  check("decline invalidates stale moves and preserves one offer per turn", offers.state().checkers?.revision === 3 &&
    !offers.state().checkers?.drawOffer && offers.state().checkers?.offeredThisTurn === true);
  offers.send(offers.black, {from:17,to:24});
  offers.send(offers.black, {draw:"offer"});
  check("next completed turn allows a fresh offer", offers.state().turnNumber === 2 &&
    offers.state().checkers?.drawOffer === "p2" && offers.state().checkers?.revision === 5);
  const timeout = session("expiry","Tournament");
  now += 183001;
  rt.handleResign(timeout.black, {matchId:"expiry"});
  check("flag beats late resignation", timeout.ends[0].winnerSeat === "p2" && timeout.ends[0].reason === "timeout");
} finally {
  Date.now = realTime;
  rt.close();
}
console.log(count + " passed, 0 failed");
