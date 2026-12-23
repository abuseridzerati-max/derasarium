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
  // 1. Seeded 5-Round Escalation & Question Archetypes
  // ---------------------------------------------------------------------------
  console.log("1. Seeded 5-Round Escalation & Question Archetypes");

  const matchA = generateMemoryHeistMatch(424242, MEMORY_HEIST_ROUNDS);
  const matchA2 = generateMemoryHeistMatch(424242, MEMORY_HEIST_ROUNDS);
  const matchB = generateMemoryHeistMatch(987654, MEMORY_HEIST_ROUNDS);

  check(
    "Same seed produces identical 5-round match; different seeds vary scene layouts",
    matchA.length === 5 &&
      JSON.stringify(matchA) === JSON.stringify(matchA2) &&
      JSON.stringify(matchA) !== JSON.stringify(matchB),
    `lenA=${matchA.length}`,
  );

  const uniqueLocales = new Set(matchA.map((r) => r.sceneBefore.locale));
  const difficulties = matchA.map((r) => r.difficulty);
  check(
    "All 5 rounds visit 5 distinct heist locales with strictly escalating difficulty 1..5",
    uniqueLocales.size === 5 && difficulties.join(",") === "1,2,3,4,5",
    `locales=${[...uniqueLocales].join(",")} diffs=${difficulties.join(",")}`,
  );

  const fourRoundOrders = new Set<string>();
  const fourthKindsByPrefix = new Map<string, Set<string>>();
  const answerPositions = new Map<string, Set<number>>();
  const invalidRounds: string[] = [];
  let allCoverArchetypes = true;
  let noAdjacentRepeats = true;
  for (let seed = 0; seed < 1_024; seed++) {
    const fourRounds = generateMemoryHeistMatch(seed, 4);
    const fiveRounds = generateMemoryHeistMatch(seed, 5);
    const rounds = generateMemoryHeistMatch(seed, 7);
    const fourRoundOrder = fourRounds.map((round) => round.kind);
    const opening = rounds.slice(0, 5).map((round) => round.kind);
    const firstThree = opening.slice(0, 3);
    const prefix = firstThree.join(",");
    fourRoundOrders.add(fourRoundOrder.join(","));
    allCoverArchetypes &&= new Set(fourRoundOrder).size === 4 &&
      new Set(fiveRounds.map((round) => round.kind)).size === 4 &&
      new Set(opening).size === 4;
    noAdjacentRepeats &&= [fiveRounds, rounds].every((match) =>
      match.every((round, i) => round.kind !== match[i - 1]?.kind),
    );
    const continuations = fourthKindsByPrefix.get(prefix) ?? new Set<string>();
    continuations.add(opening[3]);
    fourthKindsByPrefix.set(prefix, continuations);

    for (const round of rounds) {
      const { kind, options, correctOptionIndex, sceneBefore, difficulty } = round;
      if (kind === "diamond_location") {
        const expectedRadius = difficulty === 5 ? MEMORY_HEIST_DIAMOND_RADIUS_D5 : MEMORY_HEIST_DIAMOND_RADIUS_D4;
        if (round.diamondTarget?.x !== sceneBefore.diamond.x ||
            round.diamondTarget?.y !== sceneBefore.diamond.y ||
            round.diamondTarget?.hitRadiusPx !== expectedRadius) {
          invalidRounds.push(`${seed}/${difficulty}/${kind}`);
        }
        continue;
      }

      const expectedLabel = kind === "car_color"
        ? sceneBefore.cars.find((car) => car.id === round.highlightCarId)?.label
        : kind === "hat_count"
          ? String(sceneBefore.people.filter((person) => person.hat !== "none").length)
          : sceneBefore.props.find((prop) =>
              !round.sceneAfter?.props.some((remaining) => remaining.id === prop.id),
            )?.label;
      if (options?.length !== 4 || new Set(options).size !== 4 || correctOptionIndex === undefined ||
          options[correctOptionIndex] !== expectedLabel || round.correctAnswerLabel !== expectedLabel ||
          (kind === "missing_object" && round.sceneAfter?.props.length !== sceneBefore.props.length - 1) ||
          (kind === "hat_count" && options.some((option) => Number(option) > sceneBefore.people.length))) {
        invalidRounds.push(`${seed}/${difficulty}/${kind}`);
      }
      if (correctOptionIndex !== undefined) {
        const key = `${kind}/${difficulty}`;
        const positions = answerPositions.get(key) ?? new Set<number>();
        positions.add(correctOptionIndex);
        answerPositions.set(key, positions);
      }
    }
  }

  check(
    "Across 1,024 seeds four-round matches cover all four kinds in all 24 orders and longer matches cover them by round five",
    allCoverArchetypes && fourRoundOrders.size === 24,
    `four-round orders=${fourRoundOrders.size}`,
  );
  // An opening with three distinct kinds can continue with any kind except the last one.
  // An opening with a repeat must continue with one of the two unseen kinds to cover all four.
  check(
    "Every opening of three rounds has all of its possible fourth kinds in longer matches",
    fourthKindsByPrefix.size === 36 && [...fourthKindsByPrefix.entries()].every(([prefix, choices]) =>
      choices.size === new Set(prefix.split(",")).size,
    ),
  );
  check("Across 1,024 five- and seven-round matches each, no adjacent question kinds repeat", noAdjacentRepeats);
  check(
    "All 7,168 generated rounds have valid scene-based answers and four choices where applicable",
    invalidRounds.length === 0,
    `first invalid rounds: ${invalidRounds.slice(0, 5).join(", ")}`,
  );
  check(
    "Each multiple-choice kind can use all four answer positions at every difficulty",
    answerPositions.size === 15 && [...answerPositions.values()].every((positions) => positions.size === 4),
  );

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
      new Set(hatRound.options).size === 4,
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
    matchA.length === 5 &&
    matchA.every((r) => {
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
    "Every round scene embeds a visible unobstructed diamond inside safe margins (anti-metagame)",
    allHaveSafeDiamond,
  );

  const diamondRound = matchA.find((round) => round.kind === "diamond_location");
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
    "Secondary tie-breaker favors lower totalAnswerMs; exact tie returns null (draw)",
    resolveMemoryHeistWinner(tieSameCorrectMsA, tieSameCorrectMsB) === "p1" &&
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
  console.log("\n3. Server-Authoritative 1v1 PvP Runtime & Anti-Cheat Zero-Leak Proof");

  let fakeNow = 1_000_000;
  const runtime = new MemoryHeistPvpRuntime();
  const p1 = createFakeSocket("mh_u1", "AgentOne");
  const p2 = createFakeSocket("mh_u2", "AgentTwo");
  const outsider = createFakeSocket("mh_intruder", "Intruder");
  let completion: MemoryHeistMatchCompletion | null = null;

  // This fixture covers each question kind in the order exercised below.
  const runtimeSeed = 29;
  const expectedRounds = generateMemoryHeistMatch(runtimeSeed, 5);
  const started = runtime.startSession({
    matchId: "m_mh_1",
    seed: runtimeSeed,
    totalRounds: 5,
    observeDurationMs: MEMORY_HEIST_OBSERVE_MS,
    questionDurationMs: MEMORY_HEIST_QUESTION_MS,
    revealDurationMs: MEMORY_HEIST_REVEAL_MS,
    startGraceMs: 0,
    nowFn: () => fakeNow,
    p1: { userId: "mh_u1", username: "AgentOne", socket: p1.socket },
    p2: { userId: "mh_u2", username: "AgentTwo", socket: p2.socket },
    onComplete: (c) => {
      completion = c;
    },
  });

  const p1Observe = p1.last<MemoryHeistStatePayload>("memory_heist:state");
  const p1ObserveJson = JSON.stringify(p1Observe ?? {});
  check(
    "Initial observe payload shows scene, keeps question=null, and leaks zero answer/target fields",
    started &&
      Boolean(p1Observe) &&
      p1Observe?.phase === "observe" &&
      p1Observe?.scene !== null &&
      p1Observe?.question === null &&
      p1Observe?.lastReveal === null &&
      !p1ObserveJson.includes("correctOptionIndex") &&
      !p1ObserveJson.includes("correctAnswerLabel") &&
      !p1ObserveJson.includes("diamondTarget") &&
      !p1ObserveJson.includes("missingPropId"),
  );

  // Reject answer during observe
  runtime.handleAnswer(p1.socket, {
    matchId: "m_mh_1",
    roundIndex: 0,
    answer: { kind: "mcq", choiceIndex: 0 },
  });
  check(
    "Rejects answer submitted during 8s observe phase with ROUND_NOT_ACCEPTING",
    p1.last<MemoryHeistErrorPayload>("memory_heist:error")?.code === "ROUND_NOT_ACCEPTING",
  );

  // Reject outsider
  runtime.handleAnswer(outsider.socket, {
    matchId: "m_mh_1",
    roundIndex: 0,
    answer: { kind: "mcq", choiceIndex: 0 },
  });
  check(
    "Rejects non-participant socket with NOT_A_PARTICIPANT",
    outsider.last<MemoryHeistErrorPayload>("memory_heist:error")?.code === "NOT_A_PARTICIPANT",
  );

  // Advance past 8s observe into Round 0 question phase
  fakeNow += MEMORY_HEIST_OBSERVE_MS + 50;
  runtime.tickNow("m_mh_1");

  const p1Q0 = p1.last<MemoryHeistStatePayload>("memory_heist:state");
  const p1Q0Json = JSON.stringify(p1Q0 ?? {});
  check(
    "Question phase hides scene (scene=null) and strips correctOptionIndex/diamondTarget from question payload",
    p1Q0?.phase === "question" &&
      p1Q0?.scene === null &&
      p1Q0?.question !== null &&
      !p1Q0Json.includes("correctOptionIndex") &&
      !p1Q0Json.includes("correctAnswerLabel") &&
      !p1Q0Json.includes("diamondTarget"),
  );

  // Malformed payloads
  runtime.handleAnswer(p1.socket, {
    matchId: "m_mh_1",
    roundIndex: 0,
    answer: { kind: "mcq", choiceIndex: 99 },
  });
  const badChoiceErr = p1.last<MemoryHeistErrorPayload>("memory_heist:error")?.code;
  runtime.handleAnswer(p1.socket, {
    matchId: "m_mh_1",
    roundIndex: 3,
    answer: { kind: "mcq", choiceIndex: 0 },
  });
  const wrongRoundErr = p1.last<MemoryHeistErrorPayload>("memory_heist:error")?.code;
  check(
    "Rejects out-of-range MCQ option (INVALID_ANSWER) and wrong roundIndex (WRONG_ROUND)",
    badChoiceErr === "INVALID_ANSWER" && wrongRoundErr === "WRONG_ROUND",
    `bad=${badChoiceErr} wrong=${wrongRoundErr}`,
  );

  // P1 answers Round 0 correctly; verify opponent sees opponentSubmitted=true but NOT P1's choice
  fakeNow += 1_500;
  runtime.handleAnswer(p1.socket, {
    matchId: "m_mh_1",
    roundIndex: 0,
    answer: { kind: "mcq", choiceIndex: expectedRounds[0]?.correctOptionIndex ?? 0 },
  });
  const p2AfterP1Submit = p2.last<MemoryHeistStatePayload>("memory_heist:state");
  check(
    "Submitting sets opponentSubmitted=true for opponent without revealing answer before round ends",
    p2AfterP1Submit?.phase === "question" &&
      p2AfterP1Submit?.opponentSubmitted === true &&
      p2AfterP1Submit?.lastReveal === null,
  );

  // Duplicate submission rejected
  runtime.handleAnswer(p1.socket, {
    matchId: "m_mh_1",
    roundIndex: 0,
    answer: { kind: "mcq", choiceIndex: expectedRounds[0]?.correctOptionIndex ?? 0 },
  });
  check(
    "Rejects duplicate submission in the same round with ALREADY_SUBMITTED",
    p1.last<MemoryHeistErrorPayload>("memory_heist:error")?.code === "ALREADY_SUBMITTED",
  );

  // P2 answers Round 0 slower -> immediately reveals Round 0
  fakeNow += 2_000;
  runtime.handleAnswer(p2.socket, {
    matchId: "m_mh_1",
    roundIndex: 0,
    answer: { kind: "mcq", choiceIndex: expectedRounds[0]?.correctOptionIndex ?? 0 },
  });
  const res0 = p1.last<MemoryHeistRoundResultPayload>("memory_heist:round_result");
  check(
    "Both submissions transition immediately to reveal and emit memory_heist:round_result with server-measured times",
    Boolean(res0) &&
      res0?.roundIndex === 0 &&
      res0?.reveal.p1.correct === true &&
      res0?.reveal.p2.correct === true &&
      res0?.reveal.p1.answerTimeMs < res0?.reveal.p2.answerTimeMs,
  );

  // Play Round 1 (hat_count): P1 correct, P2 wrong
  fakeNow += MEMORY_HEIST_REVEAL_MS + 50;
  runtime.tickNow("m_mh_1");
  fakeNow += MEMORY_HEIST_OBSERVE_MS + 50;
  runtime.tickNow("m_mh_1");
  fakeNow += 1_200;
  runtime.handleAnswer(p1.socket, {
    matchId: "m_mh_1",
    roundIndex: 1,
    answer: { kind: "mcq", choiceIndex: expectedRounds[1]?.correctOptionIndex ?? 0 },
  });
  fakeNow += 600;
  runtime.handleAnswer(p2.socket, {
    matchId: "m_mh_1",
    roundIndex: 1,
    answer: { kind: "mcq", choiceIndex: ((expectedRounds[1]?.correctOptionIndex ?? 0) + 1) % 4 },
  });

  // Round 2 (missing_object): verify 4s before -> 4s after split with zero leak!
  fakeNow += MEMORY_HEIST_REVEAL_MS + 50;
  runtime.tickNow("m_mh_1");
  const r2Before = p1.last<MemoryHeistStatePayload>("memory_heist:state");
  const beforePropCount = r2Before?.scene?.props.length ?? 0;

  fakeNow += MEMORY_HEIST_DIFF_SPLIT_MS + 50;
  runtime.tickNow("m_mh_1");
  const r2After = p1.last<MemoryHeistStatePayload>("memory_heist:state");
  const afterPropCount = r2After?.scene?.props.length ?? 0;
  const r2AfterJson = JSON.stringify(r2After ?? {});
  check(
    "Round 3 (missing_object) splits 4s BEFORE (N props) -> 4s AFTER (N-1 props) without leaking missingPropId",
    r2Before?.roundIndex === 2 &&
      r2Before?.sceneVariant === "before" &&
      r2After?.sceneVariant === "after" &&
      beforePropCount > 0 &&
      afterPropCount === beforePropCount - 1 &&
      !r2AfterJson.includes("missingProp"),
    `before=${beforePropCount} after=${afterPropCount} varB=${r2Before?.sceneVariant} varA=${r2After?.sceneVariant}`,
  );

  // Answer Round 2
  fakeNow += MEMORY_HEIST_DIFF_SPLIT_MS + 50;
  runtime.tickNow("m_mh_1");
  fakeNow += 1_000;
  runtime.handleAnswer(p1.socket, {
    matchId: "m_mh_1",
    roundIndex: 2,
    answer: { kind: "mcq", choiceIndex: expectedRounds[2]?.correctOptionIndex ?? 0 },
  });
  fakeNow += 1_000;
  runtime.handleAnswer(p2.socket, {
    matchId: "m_mh_1",
    roundIndex: 2,
    answer: { kind: "mcq", choiceIndex: expectedRounds[2]?.correctOptionIndex ?? 0 },
  });

  // Round 3 (diamond_location): test blueprint, invalid NaN/OOB rejection, hit vs miss
  fakeNow += MEMORY_HEIST_REVEAL_MS + 50;
  runtime.tickNow("m_mh_1");
  fakeNow += MEMORY_HEIST_OBSERVE_MS + 50;
  runtime.tickNow("m_mh_1");
  const r3Q = p1.last<MemoryHeistStatePayload>("memory_heist:state");
  const r3QJson = JSON.stringify(r3Q ?? {});
  check(
    "Round 4 (diamond_location) question sends static blueprint with scene=null and zero diamondTarget leak",
    r3Q?.roundIndex === 3 &&
      r3Q?.phase === "question" &&
      r3Q?.scene === null &&
      r3Q?.blueprint !== null &&
      r3Q?.question?.kind === "diamond_location" &&
      !r3QJson.includes("diamondTarget"),
  );

  runtime.handleAnswer(p1.socket, {
    matchId: "m_mh_1",
    roundIndex: 3,
    answer: { kind: "diamond", x: Number.NaN, y: 1.5 },
  });
  check(
    "Rejects NaN/out-of-bounds diamond coordinates with INVALID_ANSWER",
    p1.last<MemoryHeistErrorPayload>("memory_heist:error")?.code === "INVALID_ANSWER",
  );

  const targetD = expectedRounds[3]?.diamondTarget ?? { x: 0.5, y: 0.5, hitRadiusPx: 105 };
  fakeNow += 1_400;
  runtime.handleAnswer(p1.socket, {
    matchId: "m_mh_1",
    roundIndex: 3,
    answer: { kind: "diamond", x: targetD.x, y: targetD.y },
  });
  fakeNow += 1_000;
  // Place P2 far away from diamond
  const missX = targetD.x > 0.5 ? 0.05 : 0.95;
  const missY = targetD.y > 0.5 ? 0.05 : 0.95;
  runtime.handleAnswer(p2.socket, {
    matchId: "m_mh_1",
    roundIndex: 3,
    answer: { kind: "diamond", x: missX, y: missY },
  });
  const res3 = p1.last<MemoryHeistRoundResultPayload>("memory_heist:round_result");
  check(
    "Diamond pinpoint awards hit inside radius and misses outside radius",
    res3?.roundIndex === 3 &&
      res3?.reveal.p1.correct === true &&
      res3?.reveal.p2.correct === false,
  );

  // Round 4 (Difficulty 5 Expert Finale) -> complete match
  fakeNow += MEMORY_HEIST_REVEAL_MS + 50;
  runtime.tickNow("m_mh_1");
  const r4Secret = expectedRounds[4];
  if (r4Secret?.kind === "missing_object") {
    fakeNow += MEMORY_HEIST_DIFF_SPLIT_MS;
    runtime.tickNow("m_mh_1");
    fakeNow += MEMORY_HEIST_OBSERVE_MS - MEMORY_HEIST_DIFF_SPLIT_MS + 50;
  } else {
    fakeNow += MEMORY_HEIST_OBSERVE_MS + 50;
  }
  runtime.tickNow("m_mh_1");
  const r4Answer =
    r4Secret?.kind === "diamond_location" && r4Secret.diamondTarget
      ? { kind: "diamond" as const, x: r4Secret.diamondTarget.x, y: r4Secret.diamondTarget.y }
      : { kind: "mcq" as const, choiceIndex: r4Secret?.correctOptionIndex ?? 0 };
  fakeNow += 1_500;
  runtime.handleAnswer(p1.socket, { matchId: "m_mh_1", roundIndex: 4, answer: r4Answer });
  fakeNow += 1_200;
  runtime.handleAnswer(p2.socket, { matchId: "m_mh_1", roundIndex: 4, answer: r4Answer });

  // Advance past final reveal to end match
  fakeNow += MEMORY_HEIST_REVEAL_MS + 50;
  runtime.tickNow("m_mh_1");

  const endedP1 = p1.last<MemoryHeistEndedPayload>("memory_heist:ended");
  check(
    "Completing all 5 rounds emits memory_heist:ended and invokes onComplete awarding more accurate P1 (5/5 vs 3/5)",
    Boolean(endedP1) &&
      endedP1?.winnerSeat === "p1" &&
      endedP1?.p1.correctCount === 5 &&
      endedP1?.p2.correctCount === 3 &&
      (completion as MemoryHeistMatchCompletion | null)?.winnerSeat === "p1" &&
      !runtime.hasSession("m_mh_1"),
  );

  // Forfeit + reconnect test on a second session
  let forfeitCompletion: MemoryHeistMatchCompletion | null = null;
  const p3 = createFakeSocket("mh_u3", "SpyThree");
  const p4 = createFakeSocket("mh_u4", "SpyFour");
  runtime.startSession({
    matchId: "m_mh_forfeit",
    seed: 7777,
    startGraceMs: 0,
    nowFn: () => fakeNow,
    p1: { userId: "mh_u3", username: "SpyThree", socket: p3.socket },
    p2: { userId: "mh_u4", username: "SpyFour", socket: p4.socket },
    onComplete: (c) => {
      forfeitCompletion = c;
    },
  });
  const p3Rebound = createFakeSocket("mh_u3", "SpyThree");
  runtime.rebindSocket("m_mh_forfeit", "mh_u3", p3Rebound.socket);
  runtime.handleSync(p3Rebound.socket, { matchId: "m_mh_forfeit" });
  const syncedState = p3Rebound.last<MemoryHeistStatePayload>("memory_heist:state");
  runtime.forfeitByDisconnect("m_mh_forfeit", "mh_u3");
  check(
    "Reconnect rebinds socket & syncs state; forfeitByDisconnect crowns remaining player and cleans session",
    syncedState?.matchId === "m_mh_forfeit" &&
      (forfeitCompletion as MemoryHeistMatchCompletion | null)?.winnerSeat === "p2" &&
      (forfeitCompletion as MemoryHeistMatchCompletion | null)?.reason === "disconnect" &&
      !runtime.hasSession("m_mh_forfeit"),
  );

  runtime.close();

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
      GAME_MANIFESTS.length === 12,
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
    "Difficulty 4/5 hit radii and 8s observe / 5 rounds constants match specification",
    MEMORY_HEIST_ROUNDS === 5 &&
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
