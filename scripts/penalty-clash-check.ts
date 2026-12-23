// DB-free Behavioral & Static Verification for Penalty Clash (Game 2 of 4)
// Run: npx tsx scripts/penalty-clash-check.ts

import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  FIXED_TIMESTEP_SEC,
  GAME_MANIFEST_MAP,
  PENALTY_CLASH_GAME_ID,
  PENALTY_CLASH_MAX_FLIGHT_MS,
  PENALTY_CLASH_MIN_FLIGHT_MS,
  PENALTY_CLASH_REGULATION_KICKS,
  type PenaltyClashEndedPayload,
  type PenaltyClashErrorPayload,
  type PenaltyClashStatePayload,
} from "@derasarium/shared";
import {
  PenaltyClashEngine,
  classifyTimingGrade,
  computeShotTrajectory,
  evaluateShootoutStatus,
  resolveKickOutcome,
} from "../games/penalty-clash/engine";
import { PenaltyClashPvpRuntime } from "../packages/server/src/matchmaking/penaltyClashPvp";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

let passed = 0;
let failed = 0;

function check(label: string, ok: unknown, detail?: string): void {
  if (ok) {
    passed++;
    console.log(`  PASS  ${label}`);
  } else {
    failed++;
    console.error(`  FAIL  ${label}${detail ? ` — ${detail}` : ""}`);
  }
}

type MockSocketRecord = {
  id: string;
  data: { userId: string; username: string };
  events: Array<{ event: string; payload: unknown }>;
  emit: (event: string, payload: unknown) => boolean;
};

function makeMockSocket(id: string, userId: string, username: string): MockSocketRecord {
  const events: Array<{ event: string; payload: unknown }> = [];
  return {
    id,
    data: { userId, username },
    events,
    emit(event: string, payload: unknown) {
      events.push({ event, payload });
      return true;
    },
  };
}

async function main() {
  console.log("=== Penalty Clash — Behavioral, Mechanical Skill & PvP Security Check ===\n");

  // -------------------------------------------------------------------------
  // 1. Mechanical Shooting Skill: Aim, Power & Timed-Finishing Sweet Spot
  // -------------------------------------------------------------------------
  console.log("1. Mechanical Shooting Skill (Aim, Power, Timing)");

  check(
    "classifyTimingGrade maps sweet spot (|offset|<=0.14) to perfect, mid to good, edges to poor",
    classifyTimingGrade(0) === "perfect" &&
      classifyTimingGrade(0.14) === "perfect" &&
      classifyTimingGrade(-0.12) === "perfect" &&
      classifyTimingGrade(0.25) === "good" &&
      classifyTimingGrade(-0.38) === "good" &&
      classifyTimingGrade(0.55) === "poor" &&
      classifyTimingGrade(-0.9) === "poor",
    `0=${classifyTimingGrade(0)}, 0.25=${classifyTimingGrade(0.25)}, 0.55=${classifyTimingGrade(0.55)}`,
  );

  const lowPowerShot = computeShotTrajectory({ aimX: 0.72, aimY: 0.78, power: 0.22, timingOffset: 0.02 }, 4242, 0);
  const optPowerShot = computeShotTrajectory({ aimX: 0.72, aimY: 0.78, power: 0.74, timingOffset: 0.02 }, 4242, 0);
  const rocketShot = computeShotTrajectory({ aimX: 0.72, aimY: 0.78, power: 0.96, timingOffset: 0.02 }, 4242, 0);

  check(
    "Power scales readable flight time smoothly within [430ms, 660ms] (low slower than rocket)",
    lowPowerShot.flightMs > optPowerShot.flightMs &&
      optPowerShot.flightMs > rocketShot.flightMs &&
      rocketShot.flightMs >= PENALTY_CLASH_MIN_FLIGHT_MS &&
      lowPowerShot.flightMs <= PENALTY_CLASH_MAX_FLIGHT_MS,
    `low=${lowPowerShot.flightMs}, opt=${optPowerShot.flightMs}, rocket=${rocketShot.flightMs}`,
  );

  let perfectErrSum = 0;
  let poorErrSum = 0;
  let poorOverpowerMisses = 0;
  for (let i = 0; i < 40; i++) {
    const p = computeShotTrajectory({ aimX: 0.82, aimY: 0.84, power: 0.76, timingOffset: 0.03 }, 1000 + i, i);
    const bad = computeShotTrajectory({ aimX: 0.82, aimY: 0.84, power: 0.96, timingOffset: 0.78 }, 1000 + i, i);
    perfectErrSum += Math.hypot(p.targetX - 0.82, p.targetY - 0.84);
    poorErrSum += Math.hypot(bad.targetX - 0.82, bad.targetY - 0.84);
    if (Math.abs(bad.targetX) > 1 || bad.targetY > 1) poorOverpowerMisses++;
  }
  check(
    "Perfect timing achieves tighter dispersion than mistimed overpower shots, which risk missing wide/over",
    perfectErrSum < poorErrSum * 0.4 && poorOverpowerMisses >= 10,
    `perfectErr=${perfectErrSum.toFixed(2)}, poorErr=${poorErrSum.toFixed(2)}, misses=${poorOverpowerMisses}`,
  );

  const detA = computeShotTrajectory({ aimX: -0.65, aimY: 0.72, power: 0.8, timingOffset: -0.22 }, 98765, 3);
  const detB = computeShotTrajectory({ aimX: -0.65, aimY: 0.72, power: 0.8, timingOffset: -0.22 }, 98765, 3);
  check("Shot trajectory computation is strictly deterministic for identical seed & inputs", JSON.stringify(detA) === JSON.stringify(detB));

  // -------------------------------------------------------------------------
  // 2. Mechanical Goalkeeping Skill: Pre-Shot Positioning & Dive Height/Reaction
  // -------------------------------------------------------------------------
  console.log("\n2. Mechanical Goalkeeping Skill (Positioning, Reaction Latency & Height)");

  const topRightTraj = computeShotTrajectory({ aimX: 0.78, aimY: 0.82, power: 0.72, timingOffset: 0.01 }, 777, 0);

  // Keeper positioned right (+0.45) diving high-right promptly -> SAVED
  const goodKeep = resolveKickOutcome({
    kickIndex: 0,
    roundNumber: 1,
    suddenDeath: false,
    shooter: "p1",
    keeper: "p2",
    keeperStartX: 0.45,
    trajectory: topRightTraj,
    dive: { diveX: 0.8, diveY: 0.82, diveElapsedMs: 140, preCommitted: false },
  });
  // Keeper positioned left (-0.55) diving to same top-right target late -> GOAL (positioning matters!)
  const wrongPosKeep = resolveKickOutcome({
    kickIndex: 0,
    roundNumber: 1,
    suddenDeath: false,
    shooter: "p1",
    keeper: "p2",
    keeperStartX: -0.55,
    trajectory: topRightTraj,
    dive: { diveX: 0.8, diveY: 0.82, diveElapsedMs: 220, preCommitted: false },
  });
  // Keeper diving LOW right on a TOP-RIGHT shot -> GOAL (vertical dive target matters!)
  const wrongHeightKeep = resolveKickOutcome({
    kickIndex: 0,
    roundNumber: 1,
    suddenDeath: false,
    shooter: "p1",
    keeper: "p2",
    keeperStartX: 0.35,
    trajectory: topRightTraj,
    dive: { diveX: 0.8, diveY: 0.08, diveElapsedMs: 120, preCommitted: false },
  });

  check(
    "Well-positioned keeper diving to matching corner & height saves the shot",
    !goodKeep.scored && (goodKeep.outcome === "saved" || goodKeep.outcome === "fingertip_save"),
    `outcome=${goodKeep.outcome}, scored=${goodKeep.scored}`,
  );
  check(
    "Pre-shot keeper positioning matters: opposite-side keeper cannot reach far top corner in time",
    wrongPosKeep.scored && wrongPosKeep.outcome === "goal",
    `outcome=${wrongPosKeep.outcome}, reachX=${wrongPosKeep.diveReachX.toFixed(2)}`,
  );
  check(
    "Vertical dive target matters: diving low right lets a top-right strike fly above the gloves",
    wrongHeightKeep.scored && wrongHeightKeep.outcome === "goal",
    `outcome=${wrongHeightKeep.outcome}, reachY=${wrongHeightKeep.diveReachY.toFixed(2)}`,
  );

  // Dramatic highlights & slow-motion replay triggers
  check(
    "Top-bins strike triggers dramatic=true and highlightTag='TOP BINS'",
    wrongPosKeep.dramatic === true && (wrongPosKeep.highlightTag === "TOP BINS" || wrongPosKeep.highlightTag === "PERFECT ROCKET"),
    `dramatic=${wrongPosKeep.dramatic}, tag=${wrongPosKeep.highlightTag}`,
  );

  const clutchWin = resolveKickOutcome({
    kickIndex: 9,
    roundNumber: 5,
    suddenDeath: false,
    shooter: "p2",
    keeper: "p1",
    keeperStartX: -0.5,
    trajectory: topRightTraj,
    dive: { diveX: -0.7, diveY: 0.3, diveElapsedMs: 250 },
    isClutchWinner: true,
  });
  check(
    "Winning kick triggers dramatic=true and highlightTag='CLUTCH WINNER'",
    clutchWin.scored && clutchWin.dramatic && clutchWin.highlightTag === "CLUTCH WINNER",
    `tag=${clutchWin.highlightTag}`,
  );

  // -------------------------------------------------------------------------
  // 3. Shootout Scoring: 5-Kick Regulation, Early Clinch & Pair-by-Pair Sudden Death
  // -------------------------------------------------------------------------
  console.log("\n3. Shootout Rules (5 Kicks, Early Clinch, Sudden Death)");

  const midReg = evaluateShootoutStatus({ p1Goals: 2, p2Goals: 1, p1Kicks: 2, p2Kicks: 2, regulationKicks: 5 });
  check("2-1 after 2 kicks each does not end early", !midReg.ended && !midReg.suddenDeath);

  const earlyClinch = evaluateShootoutStatus({ p1Goals: 3, p2Goals: 0, p1Kicks: 3, p2Kicks: 3, regulationKicks: 5 });
  check(
    "3-0 after 3 kicks each (P2 has only 2 left) ends immediately via early_clinch for P1",
    earlyClinch.ended && earlyClinch.winner === "p1" && earlyClinch.reason === "early_clinch",
    JSON.stringify(earlyClinch),
  );

  const tieAfterFive = evaluateShootoutStatus({ p1Goals: 4, p2Goals: 4, p1Kicks: 5, p2Kicks: 5, regulationKicks: 5 });
  check(
    "4-4 after 5 kicks each enters suddenDeath without ending",
    !tieAfterFive.ended && tieAfterFive.suddenDeath === true,
    JSON.stringify(tieAfterFive),
  );

  const sdHalfRound = evaluateShootoutStatus({ p1Goals: 5, p2Goals: 4, p1Kicks: 6, p2Kicks: 5, regulationKicks: 5 });
  check(
    "Sudden death waits for P2 to take matching 6th kick (pair-by-pair fairness)",
    !sdHalfRound.ended && sdHalfRound.suddenDeath === true,
    JSON.stringify(sdHalfRound),
  );

  const sdWinner = evaluateShootoutStatus({ p1Goals: 5, p2Goals: 4, p1Kicks: 6, p2Kicks: 6, regulationKicks: 5 });
  check(
    "5-4 after 6 kicks each crowns P1 via sudden_death_win",
    sdWinner.ended && sdWinner.winner === "p1" && sdWinner.reason === "sudden_death_win",
    JSON.stringify(sdWinner),
  );

  // -------------------------------------------------------------------------
  // 4. Practice vs AI Engine Determinism & Alternating Flow
  // -------------------------------------------------------------------------
  console.log("\n4. Practice vs AI Determinism & Flow");

  const runPractice = (seed: number) => {
    const eng = new PenaltyClashEngine(seed);
    eng.resize(1280, 720);
    eng.reset();
    for (let t = 0; t < 1800 && !eng.gameOver; t++) {
      const m = t % 180;
      eng.update(FIXED_TIMESTEP_SEC, {
        aimRight: m < 30,
        aimUp: m < 25,
        chargeHeld: m >= 35 && m < 65,
        timingTap: m === 82,
        diveX: 0.55,
        diveY: 0.65,
        diveTrigger: m === 95,
        skipReplay: m === 150,
      });
    }
    return { score: eng.score, p1Goals: eng.p1Goals, p2Goals: eng.p2Goals, kickIndex: eng.kickIndex, history: eng.history };
  };

  const pracA = runPractice(551234);
  const pracB = runPractice(551234);
  check(
    "Practice vs AI advances alternating kicks (P1 shoots, AI P2 shoots) deterministically",
    JSON.stringify(pracA) === JSON.stringify(pracB) &&
      pracA.history.length >= 2 &&
      pracA.history[0].shooter === "p1" &&
      pracA.history[1].shooter === "p2",
    `kicks=${pracA.history.length}, shooters=${pracA.history.slice(0, 2).map((k) => k.shooter).join(",")}`,
  );

  // -------------------------------------------------------------------------
  // 5. Server-Authoritative 1v1 PvP Runtime (Security, Hidden Info, Sudden Death, Reconnect, Forfeit)
  // -------------------------------------------------------------------------
  console.log("\n5. Live 1v1 Server-Authoritative PvP Runtime");

  const runtime = new PenaltyClashPvpRuntime();
  const s1 = makeMockSocket("sock_p1", "u_p1", "StrikerOne");
  const s2 = makeMockSocket("sock_p2", "u_p2", "KeeperTwo");
  const outsider = makeMockSocket("sock_out", "u_out", "Intruder");

  let completion: any = null;
  const started = runtime.startSession({
    matchId: "m_pc_1",
    seed: 9001,
    regulationKicks: 3, // Short 3-kick regulation for fast end-to-end test
    prepDurationMs: 10_000,
    replayDurationMs: 400,
    intermissionMs: 50,
    startGraceMs: 0,
    p1: { userId: "u_p1", username: "StrikerOne", socket: s1 as any },
    p2: { userId: "u_p2", username: "KeeperTwo", socket: s2 as any },
    onComplete: (c: any) => {
      completion = c;
    },
  });

  check("PenaltyClashPvpRuntime starts session and emits initial personalized state to both seats", started && runtime.hasSession("m_pc_1"));

  const initP1 = s1.events.findLast((e) => e.event === "penalty:state")?.payload as PenaltyClashStatePayload | undefined;
  const initP2 = s2.events.findLast((e) => e.event === "penalty:state")?.payload as PenaltyClashStatePayload | undefined;
  check(
    "Initial kick assigns P1 as shooter, P2 as keeper, and hides activeLaunch pre-shot",
    initP1?.yourSeat === "p1" &&
      initP2?.yourSeat === "p2" &&
      initP1?.shooterSeat === "p1" &&
      initP1?.keeperSeat === "p2" &&
      initP1?.activeLaunch === null &&
      initP2?.activeLaunch === null,
    `p1Seat=${initP1?.yourSeat}, shooter=${initP1?.shooterSeat}`,
  );

  // Outsider & out-of-turn anti-cheat rejections
  runtime.handleShoot(outsider as any, { matchId: "m_pc_1", kickIndex: 0, aimX: 0, aimY: 0.5, power: 0.7, timingOffset: 0 });
  const outsiderErr = outsider.events.at(-1)?.payload as PenaltyClashErrorPayload | undefined;
  check("Rejects non-participant socket with NOT_A_PARTICIPANT", outsiderErr?.code === "NOT_A_PARTICIPANT", outsiderErr?.code);

  runtime.handleShoot(s2 as any, { matchId: "m_pc_1", kickIndex: 0, aimX: 0, aimY: 0.5, power: 0.7, timingOffset: 0 });
  const wrongTurnErr = s2.events.at(-1)?.payload as PenaltyClashErrorPayload | undefined;
  check("Rejects keeper attempting to shoot out of turn with NOT_YOUR_TURN", wrongTurnErr?.code === "NOT_YOUR_TURN", wrongTurnErr?.code);

  runtime.handleShoot(s1 as any, { matchId: "m_pc_1", kickIndex: 0, aimX: Number.NaN, aimY: 0.5, power: 0.7, timingOffset: 0 });
  const nanErr = s1.events.at(-1)?.payload as PenaltyClashErrorPayload | undefined;
  check("Rejects NaN/malformed shot coordinates with INVALID_PAYLOAD", nanErr?.code === "INVALID_PAYLOAD", nanErr?.code);

  // Pre-shot stance visibility + hidden pre-committed dive separation
  runtime.handleStance(s2 as any, { matchId: "m_pc_1", kickIndex: 0, keeperX: -0.4 });
  const p1AfterStance = s1.events.findLast((e) => e.event === "penalty:state")?.payload as PenaltyClashStatePayload | undefined;
  check(
    "Keeper pre-shot stance is synced live to shooter (mind-games enabled)",
    Math.abs((p1AfterStance?.keeperStanceX ?? 0) - -0.4) < 0.001,
    `keeperStanceX=${p1AfterStance?.keeperStanceX}`,
  );

  // Keeper pre-commits dive BEFORE shot — shooter must NOT see dive lock or coordinates!
  runtime.handleDive(s2 as any, { matchId: "m_pc_1", kickIndex: 0, diveX: -0.8, diveY: 0.2 });
  const p2AfterPreDive = s2.events.findLast((e) => e.event === "penalty:state")?.payload as PenaltyClashStatePayload | undefined;
  const p1AfterPreDive = s1.events.findLast((e) => e.event === "penalty:state")?.payload as PenaltyClashStatePayload | undefined;
  check(
    "Pre-committed dive sets yourDiveLocked=true for keeper while keeping shooter blind",
    p2AfterPreDive?.yourDiveLocked === true && p1AfterPreDive?.yourDiveLocked === false,
  );

  // Shooter fires top-right away from keeper's left dive -> resolves immediately to GOAL!
  runtime.handleShoot(s1 as any, { matchId: "m_pc_1", kickIndex: 0, aimX: 0.76, aimY: 0.8, power: 0.75, timingOffset: 0.02 });
  const p1AfterKick0 = s1.events.findLast((e) => e.event === "penalty:state")?.payload as PenaltyClashStatePayload | undefined;
  check(
    "Kick 0 resolves server-side as a P1 goal and updates scoreboard (1-0)",
    p1AfterKick0?.lastKick?.kickIndex === 0 &&
      p1AfterKick0?.lastKick?.scored === true &&
      p1AfterKick0?.you.goals === 1,
    `lastKick=${JSON.stringify(p1AfterKick0?.lastKick?.outcome)}, goals=${p1AfterKick0?.you.goals}`,
  );

  // Reconnect & sync check
  const s1Rebound = makeMockSocket("sock_p1_v2", "u_p1", "StrikerOne");
  const reboundOk = runtime.rebindSocket("m_pc_1", "u_p1", s1Rebound as any);
  runtime.handleSync(s1Rebound as any, { matchId: "m_pc_1" });
  const syncState = s1Rebound.events.findLast((e) => e.event === "penalty:state")?.payload as PenaltyClashStatePayload | undefined;
  check(
    "Reconnect rebinds socket and sync restores exact scoreboard without resetting match",
    reboundOk && syncState?.you.goals === 1 && syncState?.matchId === "m_pc_1",
  );

  // Explicit forfeit cleanly terminates match & awards win to opponent
  runtime.handleForfeit(s2 as any, { matchId: "m_pc_1" });
  const endedEvt = s1Rebound.events.findLast((e) => e.event === "penalty:ended")?.payload as PenaltyClashEndedPayload | undefined;
  check(
    "Forfeit ends session idempotently, invokes onComplete, and emits penalty:ended with P1 winner",
    completion?.winnerSeat === "p1" &&
      completion?.reason === "forfeit" &&
      endedEvt?.winnerSeat === "p1" &&
      !runtime.hasSession("m_pc_1"),
    JSON.stringify(completion),
  );

  runtime.close();

  // -------------------------------------------------------------------------
  // 6. Catalog, Cover WebP & Zero-Purple Asset Verification
  // -------------------------------------------------------------------------
  console.log("\n6. Catalog Registration & Hybrid Asset Invariants");

  const manifest = GAME_MANIFEST_MAP[PENALTY_CLASH_GAME_ID];
  check(
    "penalty-clash is registered and LEVEL_3_CERTIFIED in GAME_MANIFESTS (cyber-hopper removed)",
    Boolean(manifest && manifest.certified && manifest.certificationScope === "LEVEL_3_CERTIFIED" && !GAME_MANIFEST_MAP["cyber-hopper"]),
  );

  const coverPath = path.join(root, "packages/client/public/covers/penalty-clash.webp");
  const coverOk =
    existsSync(coverPath) &&
    readFileSync(coverPath).toString("ascii", 8, 12) === "WEBP" &&
    !existsSync(path.join(root, "packages/client/public/covers/cyber-hopper.webp"));
  check("Bespoke penalty-clash.webp exists with valid WEBP magic bytes and cyber-hopper.webp is removed", coverOk);

  const engineSrc = readFileSync(path.join(root, "games/penalty-clash/engine.ts"), "utf8");
  check(
    "games/penalty-clash/engine.ts contains zero Math.random() or Date.now() calls (strict determinism)",
    !/\bMath\.random\s*\(|\bDate\.now\s*\(/.test(engineSrc),
  );

  check("Default regulation kicks constant equals 5", PENALTY_CLASH_REGULATION_KICKS === 5);

  console.log(`\nPenalty Clash check: ${passed} PASS, ${failed} FAIL`);
  if (failed > 0) process.exitCode = 1;
}

main().catch((err) => {
  console.error("FAIL penalty-clash-check:", err);
  process.exitCode = 1;
});
