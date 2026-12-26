import { openHeistFrame } from '../packages/client/src/lib/heistTransport';
import { dealHeistDuel } from "../packages/server/src/matchmaking/heistDeck";
import { PHOTO_IDS, PHOTOS, isPhoto } from "../games/memory-heist/photos";
// DB-free Behavioral, Anti-Cheat, Scoring & Asset Verification for Memory Heist.
// Run: npx tsx scripts/memory-heist-check.ts
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  GAME_MANIFESTS,
  MEMORY_HEIST_AUTHORITY_VERSION,
  MEMORY_HEIST_CORRECT_POINTS,
  MEMORY_HEIST_DIAMOND_RADIUS_D4,
  MEMORY_HEIST_DIAMOND_RADIUS_D5,
  MEMORY_HEIST_DIFF_SPLIT_MS,
  MEMORY_HEIST_GAME_ID,
  MEMORY_HEIST_OBSERVE_MS,
  MEMORY_HEIST_QUESTION_MS,
  MEMORY_HEIST_REVEAL_MS,
  MEMORY_HEIST_ROUNDS,
  type MemoryHeistEndedPayload,
  type MemoryHeistErrorPayload,
  type MemoryHeistRoundResultPayload,
  type MemoryHeistStatePayload,
} from "@derasarium/shared";
import {
  encodeMemoryHeistMatchScore,
  generateMemoryHeistMatch,
  resolveMemoryHeistWinner,
  scoreMemoryHeistRound,
} from "../games/memory-heist/constants";
import { MemoryHeistEngine } from "../games/memory-heist/engine";
import {
  MemoryHeistPvpRuntime,
  type MemoryHeistMatchCompletion,
} from "../packages/server/src/matchmaking/memoryHeistPvp";
import type { MatchmakingSocket } from "../packages/server/src/matchmaking/socketAuth";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

let passed = 0;
let failed = 0;

function check(label: string, condition: unknown, detail?: string): void {
  if (condition) {
    passed++;
    console.log(`  PASS  ${label}`);
  } else {
    failed++;
    console.error(`  FAIL  ${label}${detail ? ` — ${detail}` : ""}`);
  }
}

type EmittedEvent = { event: string; payload: unknown };

function createFakeSocket(userId: string, username: string) {
  const events: EmittedEvent[] = [];
  const socket = {
    id: `sock_${userId}`,
    connected: true,
    data: { userId, username, isGuest: false, readyAck: true },
    emit(event: string, payload: unknown) {
      events.push({ event, payload });
      return true;
    },
  } as unknown as MatchmakingSocket;
  return {
    socket,
    events,
    last<T>(name: string): T | undefined {
      for (let i = events.length - 1; i >= 0; i--) {
        if (events[i].event === name) return events[i].payload as T;
      }
      return undefined;
    },
  };
}

async function run(): Promise<void> {
  console.log("=== Memory Heist — Behavioral, Observation, Anti-Cheat & PvP Check ===\n");

  // ---------------------------------------------------------------------------
  const late = new MemoryHeistPvpRuntime()
  let time = 0
  const seat = createFakeSocket("a", "A")
  const first = dealHeistDuel(21)[0]
  const otherSeat = createFakeSocket("b", "B")
  late.startSession({ matchId:"late", seed:21, nowFn:()=>time, startGraceMs:0,
    p1:{userId:"a",username:"A",socket:seat.socket}, p2:{userId:"b",username:"B",socket:otherSeat.socket}, onComplete:()=>{} })
  await late.whenPrepared("late")
  const received = seat.last<MemoryHeistStatePayload>("memory_heist:state")!.deliveryId
  for (const player of [seat, otherSeat]) late.handleSync(player.socket,{matchId:"late", received})
  time=8000
  late.tickNow("late")
  time+=12000
  late.handleAnswer(seat.socket,{matchId:"late",roundIndex:0,answer:first.diamondTarget?{kind:"diamond",x:first.diamondTarget.x,y:first.diamondTarget.y}:{kind:"mcq",choiceIndex:first.correctOptionIndex!}})
  check("The exact deadline rejects a submission before the next server tick",seat.last<MemoryHeistErrorPayload>("memory_heist:error")?.code==="ROUND_NOT_ACCEPTING")
  late.close()
  const standing={correctCount:4,correctAnswerMs:10000,totalAnswerMs:15010,forfeited:false}
  const other={...standing,totalAnswerMs:15150}
  check("Wrong guess speed cannot create a winner when settlement draws", resolveMemoryHeistWinner(standing,other)===null && encodeMemoryHeistMatchScore(standing)===encodeMemoryHeistMatchScore(other))
  check("Every correct answer through 20 dominates speed",encodeMemoryHeistMatchScore({...standing,correctCount:20,correctAnswerMs:359980})>encodeMemoryHeistMatchScore({...standing,correctCount:19,correctAnswerMs:0}))
  const standard = generateMemoryHeistMatch(424242);
  check("Identical seeds reproduce the case while different seeds vary", standard.length === 10 &&
    JSON.stringify(standard) === JSON.stringify(generateMemoryHeistMatch(424242)) &&
    JSON.stringify(standard) !== JSON.stringify(generateMemoryHeistMatch(424243)));
  const matchA = Array.from({length:1024},(_,seed)=>generateMemoryHeistMatch(seed)).flat();
  check("Ten unique locations and question types with pairwise escalation",new Set(standard.map(r=>r.kind)).size===10 &&
    new Set(standard.map(r=>r.sceneBefore.locale)).size===10 && standard.map(r=>r.difficulty).join()==="1,1,2,2,3,3,4,4,5,5");
  check("All 24 illustrated types and 12 photo cases occur across seeded matches",new Set(matchA.map(r=>r.kind)).size===24+PHOTO_IDS.length);
  const positions=new Map<string,Set<number>>();
  for(const r of matchA) if(r.correctOptionIndex!==undefined) {
    const indexes=positions.get(r.kind)??new Set<number>();
    indexes.add(r.correctOptionIndex);
    positions.set(r.kind,indexes);
  }
  check("Every MCQ kind can use all four answer positions",positions.size===23+PHOTO_IDS.length && [...positions.values()].every(v=>v.size===4));
  check("Every choice has exactly one correct label",matchA.every(r=>r.diamondTarget ||
    r.options?.length===4 && new Set(r.options).size===4 && r.options[r.correctOptionIndex!]===r.correctAnswerLabel));
  const hatRound = matchA.find((round) => round.kind === "hat_count");
  const actualHatCount = hatRound
    ? hatRound.sceneBefore.people.filter((p) => p.hat !== "none").length
    : -1;
  const hatCorrectLabel =
    hatRound && hatRound.options && hatRound.correctOptionIndex !== undefined
      ? hatRound.options[hatRound.correctOptionIndex]
      : "";
  check(
    "hat_count answer matches exact unobstructed count of hat-wearing people drawn in scene",
    Boolean(hatRound) &&
      hatCorrectLabel === String(actualHatCount) &&
      new Set(hatRound?.options).size === 4,
    `actual=${actualHatCount} label=${hatCorrectLabel}`,
  );

  const diffRound = matchA.find((round) => round.kind === "missing_object");
  const beforeIds = new Set((diffRound?.sceneBefore.props ?? []).map((p) => p.id));
  const afterIds = new Set((diffRound?.sceneAfter?.props ?? []).map((p) => p.id));
  const removedProps = (diffRound?.sceneBefore.props ?? []).filter((p) => !afterIds.has(p.id));
  const diffCorrectLabel =
    diffRound && diffRound.options && diffRound.correctOptionIndex !== undefined
      ? diffRound.options[diffRound.correctOptionIndex]
      : "";
  check(
    "missing_object removes exactly 1 prop from sceneBefore -> sceneAfter matching the correct option",
    Boolean(diffRound?.sceneAfter) &&
      beforeIds.size - afterIds.size === 1 &&
      removedProps.length === 1 &&
      removedProps[0].label === diffCorrectLabel &&
      diffRound?.missingProp?.id === removedProps[0].id,
    `removed=${removedProps.map((p) => p.label).join(",")} correct=${diffCorrectLabel}`,
  );

  const allHaveSafeDiamond =
    matchA.length === 10240 &&
    matchA.filter(r=>!isPhoto(r.kind)).every((r) => {
      const d = r.sceneBefore.diamond;
      return (
        Number.isFinite(d.x) &&
        Number.isFinite(d.y) &&
        d.x >= 0.08 &&
        d.x <= 0.92 &&
        d.y >= 0.16 &&
        d.y <= 0.88
      );
    });
  check(
    "Every illustrated scene embeds a visible unobstructed diamond inside safe margins (anti-metagame)",
    allHaveSafeDiamond,
  );

  const diamondRound = matchA.find((round) => round.kind === "diamond_location" && round.difficulty < 5 && round.blueprint.landmarks.length >= 3);
  check(
    "diamond_location uses the standard hit radius (105px) before Difficulty 5 and supplies landmarks",
    Boolean(diamondRound?.diamondTarget) &&
      diamondRound?.diamondTarget?.hitRadiusPx === MEMORY_HEIST_DIAMOND_RADIUS_D4 &&
      diamondRound?.blueprint.landmarks.length >= 3,
  );

  // ---------------------------------------------------------------------------
  // 2. Accuracy-First, Speed-Breaks-Ties Scoring & Comparator
  // ---------------------------------------------------------------------------
  console.log("\n2. Accuracy-First, Speed-Breaks-Ties Scoring & Comparator");

  const r1 = matchA.find((round) => round.kind === "car_color");
  const fastCorrect = r1
    ? scoreMemoryHeistRound(r1, { kind: "mcq", choiceIndex: r1.correctOptionIndex! }, 1_200, MEMORY_HEIST_QUESTION_MS)
    : { correct: false, points: 0, answerTimeMs: 0 };
  const slowCorrect = r1
    ? scoreMemoryHeistRound(r1, { kind: "mcq", choiceIndex: r1.correctOptionIndex! }, 9_600, MEMORY_HEIST_QUESTION_MS)
    : { correct: false, points: 0, answerTimeMs: 0 };
  const wrongIdx = r1 ? ((r1.correctOptionIndex ?? 0) + 1) % 4 : 0;
  const wrongInstant = r1
    ? scoreMemoryHeistRound(r1, { kind: "mcq", choiceIndex: wrongIdx }, 400, MEMORY_HEIST_QUESTION_MS)
    : { correct: true, points: 1, answerTimeMs: 0 };

  check(
    "Correct round awards 10,000 base + [0..1,000] speed bonus; wrong awards 0",
    fastCorrect.correct &&
      slowCorrect.correct &&
      fastCorrect.points > slowCorrect.points &&
      fastCorrect.points > MEMORY_HEIST_CORRECT_POINTS &&
      fastCorrect.points <= MEMORY_HEIST_CORRECT_POINTS + 1_000 &&
      !wrongInstant.correct &&
      wrongInstant.points === 0,
    `fast=${fastCorrect.points} slow=${slowCorrect.points} wrong=${wrongInstant.points}`,
  );

  const accurateSlow = { correctCount: 4, correctAnswerMs: 45_000, totalAnswerMs: 55_000, forfeited: false };
  const inaccurateFast = { correctCount: 3, correctAnswerMs: 500, totalAnswerMs: 1_000, forfeited: false };
  check(
    "Accuracy strictly dominates speed: 4/5 slow (45s) beats 3/5 instant (0.5s)",
    resolveMemoryHeistWinner(accurateSlow, inaccurateFast) === "p1" &&
      resolveMemoryHeistWinner(inaccurateFast, accurateSlow) === "p2",
  );

  const tieFastCorrect = { correctCount: 4, correctAnswerMs: 8_500, totalAnswerMs: 20_000, forfeited: false };
  const tieSlowCorrect = { correctCount: 4, correctAnswerMs: 14_200, totalAnswerMs: 16_000, forfeited: false };
  check(
    "Equal accuracy breaks ties by faster correctAnswerMs (ignoring faster wrong guesses)",
    resolveMemoryHeistWinner(tieFastCorrect, tieSlowCorrect) === "p1" &&
      resolveMemoryHeistWinner(tieSlowCorrect, tieFastCorrect) === "p2",
  );

  const tieSameCorrectMsA = { correctCount: 4, correctAnswerMs: 10_000, totalAnswerMs: 15_000, forfeited: false };
  const tieSameCorrectMsB = { correctCount: 4, correctAnswerMs: 10_000, totalAnswerMs: 19_000, forfeited: false };
  check(
    "Wrong-answer time cannot break a tie",
    resolveMemoryHeistWinner(tieSameCorrectMsA, tieSameCorrectMsB) === null && encodeMemoryHeistMatchScore(tieSameCorrectMsA)===encodeMemoryHeistMatchScore(tieSameCorrectMsB) &&
      resolveMemoryHeistWinner(tieSameCorrectMsA, { ...tieSameCorrectMsA }) === null,
  );

  const encAccurate = encodeMemoryHeistMatchScore(accurateSlow, 5);
  const encInaccurate = encodeMemoryHeistMatchScore(inaccurateFast, 5);
  const encTieFast = encodeMemoryHeistMatchScore(tieFastCorrect, 5);
  const encTieSlow = encodeMemoryHeistMatchScore(tieSlowCorrect, 5);
  check(
    "encodeMemoryHeistMatchScore preserves winner ordering and stays 32-bit safe (<= 2,147,483,647)",
    encAccurate > encInaccurate &&
      encTieFast > encTieSlow &&
      encAccurate <= 2_147_483_647 &&
      encInaccurate >= 0,
    `encAcc=${encAccurate} encInacc=${encInaccurate} tieF=${encTieFast} tieS=${encTieSlow}`,
  );

  // ---------------------------------------------------------------------------
  // 3. Server-Authoritative 1v1 PvP Runtime & Anti-Cheat Zero-Leak Proof
  // ---------------------------------------------------------------------------
  console.log("3. Server-controlled observations, answer deadlines, suspense and recovery");
  let fakeNow = 1_000_000;
  const runtime = new MemoryHeistPvpRuntime();
  const p1 = createFakeSocket("mh_u1", "AgentOne");
  const p2 = createFakeSocket("mh_u2", "AgentTwo");
  const outsider = createFakeSocket("mh_intruder", "Intruder");
  const completions: MemoryHeistMatchCompletion[] = [];
  const matchId = "m_mh_1";
  const players = {
    p1: { userId: "mh_u1", username: "AgentOne", socket: p1.socket },
    p2: { userId: "mh_u2", username: "AgentTwo", socket: p2.socket },
    nowFn: () => fakeNow,
    onComplete: (result: MemoryHeistMatchCompletion) => { completions.push(result); },
  };
  const state = (player = p1) => player.last<MemoryHeistStatePayload>("memory_heist:state")!;
  function advance(ms: number) {
    fakeNow += ms;
    runtime.tickNow(matchId);
  }
  let seed = 0;
  while (seed < 1000) {
    const sample = generateMemoryHeistMatch(seed);
    if (sample.some(r => r.diamondTarget) && sample.some(r => r.sceneAfter)) break;
    seed++;
  }
  const rounds = dealHeistDuel(seed);
  const practicePrompts = new Set<string>(Object.values(PHOTOS).flatMap(photo => photo.clues.map(c => c[0])));
  const possibilities = new Map<string,Set<string>>();
  for (let n=0; n<300; n++) {
    for (const r of dealHeistDuel(n)) {
      if (!isPhoto(r.kind)) continue;
      const key = r.prompt + JSON.stringify([...(r.options ?? [])].sort());
      if (!possibilities.has(key)) possibilities.set(key,new Set());
      possibilities.get(key)!.add(r.correctAnswerLabel);
    }
  }
  check("Competitive clues do not use the practice answer key", rounds.every(r=>!isPhoto(r.kind) || !practicePrompts.has(r.prompt)));
  check("Identical competitive prompts and choice sets allow all four answers across photos",
    [...possibilities.values()].filter(labels => labels.size === 4).length >= 60);
  const pairs = matchA.filter(r=>r.kind==="object_pair");
  check("All four pair choices share both labels symmetrically", pairs.length>0 && pairs.every(r=>{
    const labels = r.options!.map(s=>s.split(" + "));
    return [0,1].every(i=>labels.every(pair=>labels.filter(other=>other[i]===pair[i]).length===2));
  }));
  function ready(game = runtime) {
    const received = state().deliveryId;
    for (const player of [p1,p2]) game.handleSync(player.socket,{matchId,received});
  }
  runtime.startSession({ ...players, matchId, seed });
  await runtime.whenPrepared(matchId);
  check("Countdown withholds the first image", !state());
  advance(2400);
  const p1Observe = state();
  let maxBytes = 0;
  let seenDiff = false;
  for (const round of rounds) {
    const i = round.roundIndex;
    const answer = round.diamondTarget
      ? { kind: "diamond" as const, x: round.diamondTarget.x, y: round.diamondTarget.y }
      : { kind: "mcq" as const, choiceIndex: round.correctOptionIndex! };
    const submit = (player: typeof p1, roundIndex = i) =>
      runtime.handleAnswer(player.socket, { matchId, roundIndex, answer });
    const first = state();
    maxBytes = Math.max(maxBytes, first.observationImage?.length ?? 0);
    check("Shared pixels only in observation " + i,
      first.phase === "observe" && first.remainingMs === 8000 && first.roundIndex === i &&
      !!first.observationImage && !first.observationImage.startsWith("data:") && !first.frameKey && !state(p2).frameKey &&
      first.observationImage === state(p2).observationImage &&
      !first.scene && !first.question && !first.blueprint && !first.lastReveal &&
      !JSON.stringify(first).includes("correctOptionIndex"));
    if (i === 0) {
      runtime.handleSync(p1.socket,{matchId,received:first.deliveryId});
      runtime.handleSync(p2.socket,{matchId,received:"stale"});
      advance(6500);
      runtime.handleSync(p2.socket,{matchId});
      check("Slow delivery holds both clocks and stale receipts are ignored", !!first.deliveryId &&
        state(p2).deliveryId === first.deliveryId && state(p2).remainingMs === 8000);
    }
    if (i === 1) {
      const p1Events = p1.events.length;
      const p2Events = p2.events.length;
      runtime.handleSync(p1.socket,{matchId,received:first.deliveryId});
      runtime.handleSync(p1.socket,{matchId,received:first.deliveryId});
      advance(7_999);
      check("A duplicate receipt cannot start observation or trigger early replay",
        p1.events.length === p1Events && p2.events.length === p2Events && runtime.hasSession(matchId));
      advance(1);
      const retry = state(p2);
      check("Warm delivery retries only the late seat with the same sealed frame and a fresh receipt ID",
        p1.events.length === p1Events && p2.events.length === p2Events + 1 &&
        !!retry.deliveryId && retry.deliveryId !== first.deliveryId &&
        retry.observationImage === first.observationImage && retry.remainingMs === 8_000 &&
        !retry.frameKey && !retry.scene && !retry.question && !retry.blueprint);
      advance(3_999);
      check("Recovery sends once and holds both clocks until the late receipt",
        p1.events.length === p1Events && p2.events.length === p2Events + 1 && runtime.hasSession(matchId));
      runtime.handleSync(p2.socket,{matchId,received:retry.deliveryId});
    } else {
      ready();
    }
    check("Start signal preserves full study time without resending pixels " + i,
      !!state().frameStarted && state().remainingMs === 8000 && !state().observationImage && !!state(p2).frameStarted);
    const opened = await openHeistFrame(first.observationImage!, state().frameKey!);
    check("Only the shared start key unlocks the JPEG " + i, state().frameKey === state(p2).frameKey &&
      opened.startsWith("data:image/jpeg;base64,/9j/") && !state(p2).observationImage);
    submit(p1);
    check("Cannot answer during observation " + i,
      p1.last<MemoryHeistErrorPayload>("memory_heist:error")?.code === "ROUND_NOT_ACCEPTING");
    const previousKey = state().frameKey!;
    advance(4000);
    if (round.sceneAfter) {
      seenDiff = true;
      check("Only the new frame is sent at the change " + i,
        first.sceneVariant === "before" && state().sceneVariant === "after" &&
        state().observationImage && state().observationImage !== first.observationImage &&
        state().observationImage === state(p2).observationImage && !state().scene);
      const second = state();
      const locked = await openHeistFrame(second.observationImage!, previousKey).then(()=>false,()=>true);
      if (i === rounds.findIndex(candidate => candidate.sceneAfter)) {
        runtime.handleSync(p1.socket,{matchId,received:second.deliveryId});
        advance(8_000);
        check("Change shutter recovery keeps its sealed pixels and four-second timer",
          state(p2).deliveryId !== second.deliveryId && state(p2).observationImage === second.observationImage &&
          state(p2).remainingMs === 4_000 && !state(p2).frameKey);
        runtime.handleSync(p2.socket,{matchId,received:second.deliveryId});
        check("Original ACK in flight during retry starts the shared change clock",
          state().frameStarted && state(p2).frameStarted && state().remainingMs === 4_000 &&
          state(p2).remainingMs === 4_000 && state().frameKey === state(p2).frameKey);
      } else {
        advance(1400);
        ready();
      }
      check("Change shutter has a fresh key " + i, locked && !second.frameKey &&
        (await openHeistFrame(second.observationImage!, state().frameKey!)).startsWith("data:image/jpeg;base64,/9j/"));
    }
    advance(4000);
    const question = state();
    check("Question hides evidence " + i, question.phase === "question" &&
      question.question?.kind === (isPhoto(round.kind) ? "photo_detail" : round.kind) && !question.scene && !question.observationImage &&
      !question.lastReveal && Boolean(question.blueprint) === Boolean(round.diamondTarget) &&
      !/correctOptionIndex|diamondTarget|missingProp/.test(JSON.stringify(question)));
    submit(outsider);
    submit(p1,i+1);
    check("Participant and round validation " + i,
      outsider.last<MemoryHeistErrorPayload>("memory_heist:error")?.code === "NOT_A_PARTICIPANT" &&
      p1.last<MemoryHeistErrorPayload>("memory_heist:error")?.code === "WRONG_ROUND");
    runtime.handleAnswer(p1.socket, { matchId, roundIndex:i, answer:round.diamondTarget
      ? { kind:"diamond", x:NaN, y:1.5 } : { kind:"mcq", choiceIndex:4 } });
    check("Invalid input rejected " + i, p1.last<MemoryHeistErrorPayload>("memory_heist:error")?.code === "INVALID_ANSWER");
    advance(1200);
    submit(p1);
    submit(p1);
    check("One submission per seat and opponent choice private " + i,
      p1.last<MemoryHeistErrorPayload>("memory_heist:error")?.code === "ALREADY_SUBMITTED" &&
      state(p2).opponentSubmitted && !state(p2).yourLockedAnswer && !state(p2).lastReveal);
    advance(600);
    if (round.diamondTarget) {
      runtime.handleAnswer(p2.socket,{matchId,roundIndex:i,answer:{kind:"diamond",x:0,y:0}});
    } else submit(p2);
    const result = p1.last<MemoryHeistRoundResultPayload>("memory_heist:round_result");
    check("Server timing and both answers in reveal " + i, state().phase === "reveal" &&
      result?.roundIndex === i && result.reveal.p1.correct &&
      result.reveal.p2.correct === !round.diamondTarget &&
      result.reveal.p1.answerTimeMs === 1200 && result.reveal.p2.answerTimeMs === 1800 &&
      !!result.reveal.revealSceneAfter === !!round.sceneAfter);
    await runtime.whenPrepared(matchId);
    advance(9999);
    runtime.handleSync(p1.socket,{matchId});
    check("Suspense cannot end early, including final round " + i,
      state().phase === "reveal" && state().remainingMs === 1 && !state().observationImage && !completions.length);
    advance(1);
  }
  const ended = p1.last<MemoryHeistEndedPayload>("memory_heist:ended");
  check("All ten rounds settle once after final suspense", seenDiff && ended?.rounds.length === 10 &&
    ended.winnerSeat === "p1" && ended.p1.correctCount === 10 && ended.p2.correctCount === 9 &&
    completions.length === 1 && completions[0].scoreP1 > completions[0].scoreP2 && !runtime.hasSession(matchId));
  check("Largest observation stays below 512 KiB encoded", maxBytes > 0 && maxBytes < 524288, String(maxBytes));
  console.log("Maximum sampled observation bytes",maxBytes);

  runtime.startSession({...players, matchId, seed, startGraceMs:0});
  await runtime.whenPrepared(matchId);
  const packet = state().observationImage!;
  ready();
  const oldImage = await openHeistFrame(packet, state().frameKey!);
  const replacement = createFakeSocket("mh_u1", "AgentOne");
  advance(950);
  runtime.rebindSocket(matchId,"mh_u1",replacement.socket);
  runtime.handleSync(p1.socket,{matchId});
  runtime.handleForfeit(p1.socket,{matchId});
  check("Reconnect keeps original image and clock, replaced socket cannot take control",
    state(replacement).observationImage === oldImage && state(replacement).remainingMs === 7050 && runtime.hasSession(matchId));
  runtime.forfeitByDisconnect(matchId, "mh_u1");
  check("Disconnect crowns remaining player and clears session",
    completions.at(-1)?.reason === "disconnect" && completions.at(-1)?.winnerSeat === "p2" &&
    completions.at(-1)?.scoreP1 === 0 && !runtime.hasSession(matchId));

  const tied = new MemoryHeistPvpRuntime(async () => ({first:"image",second:"changed"}));
  for (const suddenDeath of [false,true]) {
    tied.startSession({...players,matchId,seed,startGraceMs:0,suddenDeath});
    const count = suddenDeath ? 11 : 10;
    for (let i=0;i<count;i++) {
      await tied.whenPrepared(matchId);
      const split = state().sceneVariant === "before";
      ready(tied);
      if (split) { fakeNow += 4000; tied.tickNow(matchId); ready(tied); }
      for(const duration of [split ? 4000 : 8000,12000,10000]) {
        fakeNow += duration;
        tied.tickNow(matchId);
      }
    }
    check("Exact tie follows " + (suddenDeath ? "one knockout decider then bracket replay" : "casual draw"),
      !tied.hasSession(matchId) && completions.at(-1)?.winnerSeat === null &&
      p1.last<MemoryHeistEndedPayload>("memory_heist:ended")?.rounds.length === count);
  }
  let aborted = 0;
  tied.startSession({...players,matchId,seed,startGraceMs:0,onRenderFailure:()=>{aborted++;}});
  await tied.whenPrepared(matchId);
  const bothMissing = state().deliveryId;
  fakeNow += 25_000;
  tied.tickNow(matchId);
  const bothRetried = state().deliveryId;
  check("A cold frame gives both connected seats one retry when both are missing",
    !!bothRetried && !!state(p2).deliveryId && bothRetried !== bothMissing &&
    state(p2).deliveryId !== bothMissing && aborted === 0 && tied.hasSession(matchId));
  const completedBeforeMissing = completions.length;
  fakeNow += 4_000;
  tied.tickNow(matchId);
  check("Both deliveries missing at the hard limit cancels without scoring",
    aborted === 1 && !tied.hasSession(matchId) && completions.length === completedBeforeMissing);
  tied.startSession({...players,matchId,seed,startGraceMs:0});
  await tied.whenPrepared(matchId);
  const pending = state().deliveryId;
  tied.handleSync(p1.socket,{matchId,received:pending});
  const p2Events = p2.events.length;
  p2.socket.connected = false;
  fakeNow += 25_000;
  tied.tickNow(matchId);
  check("Automatic recovery skips a disconnected socket", p2.events.length === p2Events);
  const p2Replacement = createFakeSocket("mh_u2", "AgentTwo");
  tied.rebindSocket(matchId,"mh_u2",p2Replacement.socket);
  p2.socket.connected = true;
  tied.handleSync(p2.socket,{matchId,received:pending});
  check("Replacement receives pending ciphertext and the old socket cannot ACK it",
    !!state(p2Replacement).deliveryId && state(p2Replacement).observationImage === state().observationImage &&
    !state().frameKey && !state(p2Replacement).frameKey && tied.hasSession(matchId));
  fakeNow += 4_000;
  tied.handleSync(p2Replacement.socket,{matchId,received:state(p2Replacement).deliveryId});
  tied.tickNow(matchId);
  check("Receipt at the hard limit cannot stall or void the match despite reconnect", !tied.hasSession(matchId) &&
    completions.at(-1)?.reason === "disconnect" && completions.at(-1)?.winnerSeat === "p1");
  aborted = 0;
  const completedBeforeRenderError = completions.length;
  const broken = new MemoryHeistPvpRuntime(async () => { throw Error("Missing asset"); });
  broken.startSession({...players,matchId,seed,onRenderFailure:()=>{aborted++;}});
  await broken.whenPrepared(matchId);
  check("Render failure cancels without scoring", aborted === 1 && !broken.hasSession(matchId) && completions.length === completedBeforeRenderError);
  runtime.close();
  tied.close();
  broken.close();



  // ---------------------------------------------------------------------------
  // 4. Catalog Registration, Hybrid Asset & Determinism Invariants
  // ---------------------------------------------------------------------------
  console.log("\n4. Catalog Registration, Hybrid Asset & Determinism Invariants");

  const mhManifest = GAME_MANIFESTS.find((m) => m.id === MEMORY_HEIST_GAME_ID);
  const msManifest = GAME_MANIFESTS.find((m) => m.id === "minesweeper-sprint");
  check(
    "memory-heist is registered & LEVEL_3_CERTIFIED in GAME_MANIFESTS (minesweeper-sprint removed)",
    Boolean(mhManifest) &&
      mhManifest?.certified === true &&
      mhManifest?.authorityVersion === MEMORY_HEIST_AUTHORITY_VERSION &&
      !msManifest &&
      GAME_MANIFESTS.length === 13,
  );

  const webpPath = path.join(root, "packages/client/public/covers/memory-heist.webp");
  const oldWebpPath = path.join(root, "packages/client/public/covers/minesweeper-sprint.webp");
  let validWebp = false;
  if (existsSync(webpPath)) {
    const buf = readFileSync(webpPath);
    validWebp =
      buf.length > 1000 &&
      buf.subarray(0, 4).toString("ascii") === "RIFF" &&
      buf.subarray(8, 12).toString("ascii") === "WEBP";
  }
  check(
    "Bespoke memory-heist.webp exists with valid WEBP magic bytes and minesweeper-sprint.webp is removed",
    validWebp && !existsSync(oldWebpPath),
  );

  const constSrc = readFileSync(path.join(root, "games/memory-heist/constants.ts"), "utf8");
  const enginePath = path.join(root, "games/memory-heist/engine.ts");
  const engineSrc = existsSync(enginePath) ? readFileSync(enginePath, "utf8") : "";
  check(
    "games/memory-heist/constants.ts and engine.ts contain zero Math.random() or Date.now() calls",
    existsSync(enginePath) &&
      !/Math\.random\s*\(|Date\.now\s*\(/.test(constSrc) &&
      !/Math\.random\s*\(|Date\.now\s*\(/.test(engineSrc),
  );

  check(
    "Difficulty 4/5 hit radii and 8s observe / 12s answer / 10s reveal / 10 rounds constants match specification",
    MEMORY_HEIST_ROUNDS === 10 && MEMORY_HEIST_QUESTION_MS===12000 && MEMORY_HEIST_REVEAL_MS===10000 &&
      MEMORY_HEIST_OBSERVE_MS === 8_000 &&
      MEMORY_HEIST_DIFF_SPLIT_MS === 4_000 &&
      MEMORY_HEIST_DIAMOND_RADIUS_D4 === 105 &&
      MEMORY_HEIST_DIAMOND_RADIUS_D5 === 88,
  );

  // Regression guard: applyPvpState syncs custom friend-match totalRounds and yourCorrectAnswerMs
  const mirror = new MemoryHeistEngine(1);
  if (p1Observe) {
    mirror.applyPvpState({
      ...p1Observe,
      totalRounds: 7,
      yourCorrectAnswerMs: 4_250,
    });
  }
  check(
    "MemoryHeistEngine.applyPvpState syncs custom friend-match totalRounds (7) and yourCorrectAnswerMs",
    mirror.totalRounds === 7 && mirror.correctAnswerMs === 4_250,
    `totalRounds=${mirror.totalRounds} correctAnswerMs=${mirror.correctAnswerMs}`,
  );

  console.log(`\nMemory Heist check: ${passed} PASS, ${failed} FAIL`);
  if (failed > 0) process.exitCode = 1;
}

run().catch((err) => {
  console.error("FAIL memory-heist-check:", err);
  process.exitCode = 1;
});
