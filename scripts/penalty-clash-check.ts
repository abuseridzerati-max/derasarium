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
import { PenaltyClashEngine } from "../games/penalty-clash/engine";
import {
  classifyTimingGrade,
  computeShotTrajectory,
  evaluateShootoutStatus,
  resolveKickOutcome,
} from "../games/penalty-clash/rules";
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
    "Power scales readable flight time smoothly within [700ms, 950ms] (low slower than rocket)",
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

  const lateCornerDive = {
    kickIndex: 0,
    roundNumber: 1,
    suddenDeath: false,
    shooter: "p1",
    keeper: "p2",
    keeperStartX: -0.1,
    dive: { diveX: 0.78, diveY: 0.82, diveElapsedMs: 450 },
  } as const;
  const cornerShot = { aimX: 0.78, aimY: 0.82, timingOffset: 0 };
  const controlled = computeShotTrajectory({ ...cornerShot, power: 0.5 }, 777, 0);
  const driven = computeShotTrajectory({ ...cornerShot, power: 1 }, 777, 0);
  check("A late corner dive can reach a controlled shot but falls short against a driven strike",
    !resolveKickOutcome({ ...lateCornerDive, trajectory: controlled }).scored &&
      resolveKickOutcome({ ...lateCornerDive, trajectory: driven }).scored);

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
  const clock = Date.now;
  let now = 10_000;
  Date.now = () => now;

  try {
    const p1 = { userId: "u_p1", username: "StrikerOne", socket: s1 as any };
    const p2 = { userId: "u_p2", username: "KeeperTwo", socket: s2 as any };
    const completions: Array<{ winnerSeat: string | null; reason: string; goalsP1?: number; goalsP2?: number }> = [];
    const startMatch = (matchId: string, regulationKicks: number) => runtime.startSession({
      matchId, seed: 9001, regulationKicks, prepDurationMs: 10_000, replayDurationMs: 400,
      intermissionMs: 50, startGraceMs: 0, p1, p2,
      onComplete: (result) => { completions.push(result); },
    });
    const state = (socket: MockSocketRecord) =>
      socket.events.findLast((event) => event.event === "penalty:state")?.payload as PenaltyClashStatePayload | undefined;
    const error = (socket: MockSocketRecord) =>
      (socket.events.at(-1)?.payload as PenaltyClashErrorPayload | undefined)?.code;
    const advance = (matchId: string, to: number) => {
      now = to;
      runtime.handleSync(s1 as any, { matchId });
    };
    const shoot = (
      socket: MockSocketRecord, matchId: string, kickIndex: number,
      action?: "charge" | "release" | "strike", aimX = 0.76, aimY = 0.8,
    ) => runtime.handleShoot(socket as any, { matchId, kickIndex, action, aimX, aimY, power: 1, timingOffset: -1 });
    const dive = (socket: MockSocketRecord, matchId: string, kickIndex: number) =>
      runtime.handleDive(socket as any, { matchId, kickIndex, diveX: -0.8, diveY: 0.2 });
    const matchId = "penalty-skill";
    check("The match starts with personalized shooter and keeper state", startMatch(matchId, 1) &&
      state(s1)?.yourSeat === "p1" && state(s2)?.keeperSeat === "p2" && state(s2)?.activeLaunch === null);
    shoot(outsider, matchId, 0, "charge");
    shoot(s2, matchId, 0, "charge");
    check("Outsiders and the keeper cannot shoot", error(outsider) === "NOT_A_PARTICIPANT" && error(s2) === "NOT_YOUR_TURN");
    shoot(s1, matchId, 0);
    check("Legacy one-shot payload cannot launch a kick", error(s1) === "INVALID_PAYLOAD" && state(s1)?.phase === "aiming");
    shoot(s1, matchId, 0, "strike");
    check("Strike before charge and release is rejected", error(s1) === "INVALID_PAYLOAD");
    shoot(s1, matchId, 0, "charge", Number.NaN);
    check("Non-finite coordinates are rejected", error(s1) === "INVALID_PAYLOAD");
    runtime.handleStance(s2 as any, { matchId, kickIndex: 0, keeperX: -0.4 });
    dive(s2, matchId, 0);
    check("Shooter sees stance but never the keeper's precommit", state(s1)?.keeperStanceX === -0.4 &&
      state(s1)?.yourDiveLocked === false && state(s2)?.yourDiveLocked === true &&
      state(s1)?.keeperMotion === undefined && state(s2)?.keeperMotion === undefined);

    shoot(s1, matchId, 0, "charge");
    check("Only the shooter sees their charge clock", state(s1)?.chargeAtMs === now && state(s2)?.chargeAtMs === undefined);
    now += 400;
    shoot(s1, matchId, 0, "charge");
    check("Duplicate charge cannot restart the clock", error(s1) === "ALREADY_SUBMITTED");
    now += 425;
    shoot(s1, matchId, 0, "release");
    check("Only the shooter sees their release clock", state(s1)?.releaseAtMs === now && state(s2)?.releaseAtMs === undefined);
    const s1ChargeReconnect = makeMockSocket("sock_p1_charge", "u_p1", "StrikerOne");
    check("Reconnect restores the shooter's private locked aim", runtime.rebindSocket(matchId, "u_p1", s1ChargeReconnect as any) &&
      state(s1ChargeReconnect)?.lockedAim?.x === 0.76 && state(s1ChargeReconnect)?.lockedAim?.y === 0.8 &&
      state(s2)?.lockedAim === undefined);
    runtime.rebindSocket(matchId, "u_p1", s1 as any);
    now += 600;
    shoot(s1, matchId, 0, "strike", -1, 0);
    const launch = state(s2);
    check("A precommit still starts a full flight with no trajectory reveal", launch?.phase === "flight" &&
      launch.activeLaunch === null && launch.ball?.t === 0 && launch.lastKick === null && state(s1)?.lockedAim === undefined);
    check("Precommitted motion starts at launch from the keeper's current stance",
      launch?.keeperMotion?.x === -0.4 && launch.keeperMotion.y === 0.34 && launch.keeperMotion.t === 0);
    const launchedAt = now;
    advance(matchId, now + 350);
    const partial = state(s1);
    check("Flight advances a partial ball sample without a target or outcome", partial?.phase === "flight" &&
      partial.activeLaunch === null && partial.lastKick === null && (partial.ball?.t ?? 0) > 0 &&
      !("targetX" in (partial.ball ?? {})));
    check("The outgoing projected ball coordinates are quantized",
      partial?.ball && Number.isInteger(partial.ball.x * 32) && Number.isInteger(partial.ball.y * 32));
    check("The shooter can see the dive move during flight", partial?.keeperMotion &&
      partial.keeperMotion.x < -0.4 && partial.keeperMotion.y < 0.34 && partial.keeperMotion.t > 0);
    advance(matchId, (launch?.phaseDeadlineMs ?? now + 1_000) - 1);
    const finalMotion = state(s1)?.keeperMotion;
    advance(matchId, now + 1);
    const first = state(s1)?.lastKick;
    check("Live dive reach matches resolution and is then omitted", finalMotion && first &&
      finalMotion.x === first.diveReachX && finalMotion.y === first.diveReachY && state(s1)?.keeperMotion === undefined);
    check("Server charge duration, release aim and strike time override claimed values", first?.trajectory.power === 0.75 &&
      first.trajectory.aimX === 0.76 && first.trajectory.aimY === 0.8 && first.trajectory.timingOffset === 0 && first.scored);
    check("Resolution occurs after a full flight, within the 700–950 ms physical bounds", first &&
      first.trajectory.flightMs >= 700 && first.trajectory.flightMs <= 950 &&
      (state(s1)?.phaseStartedAtMs ?? 0) >= launchedAt + first.trajectory.flightMs);

    const s1Rebound = makeMockSocket("sock_p1_v2", "u_p1", "StrikerOne");
    check("Reconnect restores the resolved scoreboard", runtime.rebindSocket(matchId, "u_p1", s1Rebound as any) &&
      state(s1Rebound)?.you.goals === 1);
    runtime.handleSync(s1 as any, { matchId });
    runtime.handleForfeit(s1 as any, { matchId });
    check("Replaced socket cannot retake the match through sync or forfeit", error(s1) === "NOT_A_PARTICIPANT" &&
      runtime.hasSession(matchId));

    now = state(s1Rebound)?.phaseDeadlineMs ?? now + 50;
    runtime.handleSync(s2 as any, { matchId });
    if (state(s2)?.phase === "replay") {
      now = state(s2)?.phaseDeadlineMs ?? now + 400;
      runtime.handleSync(s2 as any, { matchId });
    }
    shoot(s2, matchId, 0, "charge");
    check("A previous kick index cannot charge the next shot", error(s2) === "WRONG_KICK");
    now = state(s2)?.phaseDeadlineMs ?? now + 10_000;
    shoot(s2, matchId, 1, "charge");
    check("Input at the exact deadline is rejected before the timer callback", error(s2) === "WRONG_KICK");
    runtime.handleSync(s2 as any, { matchId });
    check("Expired preparation records a miss and no phantom save or perfect shot", state(s2)?.lastKick?.timedOut === true &&
      state(s2)?.lastKick?.scored === false && state(s2)?.you.results[0] === "miss" &&
      state(s2)?.you.perfectShots === 0 && state(s2)?.opponent.saves === 0);
    runtime.handleForfeit(s1Rebound as any, { matchId });
    const ended = s2.events.findLast((e) => e.event === "penalty:ended")?.payload as PenaltyClashEndedPayload | undefined;
    check("Tournament completion retains the exact goals including the scoreless seat",
      completions.at(-1)?.goalsP1 === 1 && completions.at(-1)?.goalsP2 === 0);
    check("A decisive kick survives winner forfeit and disconnect and settles once", ended?.winnerSeat === "p1" &&
      completions.at(-1)?.reason === "regulation_win" && !runtime.forfeitByDisconnect(matchId, "u_p1") &&
      completions.length === 1 && !runtime.hasSession(matchId));

    const reactiveId = "penalty-reaction";
    startMatch(reactiveId, 5);
    shoot(s1, reactiveId, 0, "charge");
    now += 825;
    shoot(s1, reactiveId, 0, "release");
    now += 600;
    shoot(s1, reactiveId, 0, "strike");
    const reactiveLaunch = state(s2);
    check("Keeper motion is omitted before a reactive dive is locked", reactiveLaunch?.keeperMotion === undefined);
    now += 300;
    dive(s2, reactiveId, 0);
    check("A reactive dive locks immediately but never cuts flight short", state(s2)?.phase === "flight" &&
      state(s2)?.yourDiveLocked === true && state(s2)?.lastKick === null &&
      state(s1)?.yourDiveLocked === false && state(s1)?.keeperMotion && state(s2)?.keeperMotion);
    dive(s2, reactiveId, 0);
    check("A second dive cannot replace the first", error(s2) === "ALREADY_SUBMITTED");
    now = reactiveLaunch?.phaseDeadlineMs ?? now + 750;
    dive(s2, reactiveId, 0);
    check("Dive at the exact deadline is rejected before the timer callback", error(s2) === "WRONG_KICK");
    advance(reactiveId, now);
    check("Reaction travel uses bounded server arrival credit", (state(s2)?.lastKick?.diveElapsedMs ?? 0) >= 220 &&
      (state(s2)?.lastKick?.diveElapsedMs ?? 500) <= 300);

    const idleId = "penalty-idle";
    startMatch(idleId, 5);
    for (let i = 0; i < 3; i++) {
      if (i === 2) shoot(s1, idleId, 2, "charge");
      advance(idleId, state(s1)?.phaseDeadlineMs ?? now + 10_000);
      if (state(s1)?.phase === "result") advance(idleId, state(s1)?.phaseDeadlineMs ?? now + 50);
    }
    check("Two consecutive shooter timeouts terminate repeated inactivity", !runtime.hasSession(idleId) &&
      completions.at(-1)?.reason === "forfeit");
  } finally {
    Date.now = clock;
    runtime.close();
  }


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
