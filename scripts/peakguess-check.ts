import express from "express";
import type { AddressInfo } from "node:net";
import {
  getGameManifest,
  isCertifiedGame,
  PEAKGUESS_AUTHORITY_VERSION,
  type PeakGuessEndedPayload,
  type PeakGuessErrorPayload,
  type PeakGuessPracticeState,
  type PeakGuessRoundResultPayload,
  type PeakGuessStatePayload,
} from "@derasarium/shared";
import { getServerGamePlugin } from "../packages/server/src/games/registry";
import {
  computeSummitAltitude,
  encodePeakGuessMatchScore,
  resolvePeakGuessWinner,
  scorePeakGuessRound,
} from "../packages/server/src/peakguess/engine";
import {
  getPeakGuessPack,
  getSupportedPeakGuessLocales,
  selectSeededPrompts,
  toPublicPrompt,
} from "../packages/server/src/peakguess/packLoader";
import { PeakGuessPvpRuntime, type PeakGuessMatchCompletion } from "../packages/server/src/matchmaking/peakguessPvp";
import {
  clearPeakGuessPracticeSessionsForTests,
  getPeakGuessPracticePoolSizeForTests,
  PEAKGUESS_MAX_PRACTICE_SESSIONS,
  PEAKGUESS_PRACTICE_TTL_MS,
  peakguessRouter,
} from "../packages/server/src/routes/peakguess";
import {
  sliderPosToValue,
  valueToSliderPos,
} from "../packages/client/src/game-loader/peakguessFormat";

let passed = 0;
let failed = 0;

function check(label: string, ok: boolean, detail?: string) {
  if (ok) {
    console.log(`PASS ${label}`);
    passed++;
  } else {
    console.error(`FAIL ${label}${detail ? ` — ${detail}` : ""}`);
    failed++;
  }
}

type MockSocket = {
  connected: boolean;
  data: { userId: string; username: string };
  events: Array<{ event: string; payload: unknown }>;
  emit: (event: string, payload: unknown) => void;
};

function createMockSocket(userId: string, username: string): MockSocket {
  const sock: MockSocket = {
    connected: true,
    data: { userId, username },
    events: [],
    emit(event: string, payload: unknown) {
      sock.events.push({ event, payload });
    },
  };
  return sock;
}

async function run() {
  console.log("\n--- PeakGuess Server-Authoritative Verification ---\n");

  // 1. CC0 Pack Integrity
  const enPack = getPeakGuessPack("en");
  check(
    `English CC0 pack loaded with >= 150 verified prompts (${enPack.prompts.length})`,
    enPack.prompts.length >= 150,
  );
  check(
    `All 4 categories populated (cities=${enPack.byCategory.cities.length}, mountains=${enPack.byCategory.mountains.length}, rivers=${enPack.byCategory.rivers.length}, history=${enPack.byCategory.history.length})`,
    enPack.byCategory.cities.length >= 35 &&
      enPack.byCategory.mountains.length >= 35 &&
      enPack.byCategory.rivers.length >= 35 &&
      enPack.byCategory.history.length >= 35,
  );
  check(
    "Every prompt answer sits inside category-wide bounds and has a Wikidata Q-ID",
    enPack.prompts.every((p) => {
      const cfg = enPack.categories[p.category];
      return p.answer >= cfg.min && p.answer <= cfg.max && /^Q\d+$/.test(p.wikidataId);
    }),
  );
  check(
    "Locale registry is strictly English ('en') and falls back cleanly for unknown locales",
    getSupportedPeakGuessLocales().length === 1 &&
      getSupportedPeakGuessLocales()[0] === "en" &&
      getPeakGuessPack("xx").locale === "en",
  );
  check(
    "toPublicPrompt strips secret answer and wikidataId",
    (() => {
      const pub = toPublicPrompt(enPack.prompts[0]!, enPack);
      return !("answer" in pub) && !("wikidataId" in pub);
    })(),
  );

  // 2. Seeded determinism & category coverage
  const runA = selectSeededPrompts(246810, "en", 5);
  const runB = selectSeededPrompts(246810, "en", 5);
  const runC = selectSeededPrompts(135791, "en", 5);
  const catsA = new Set(runA.map((p) => p.category));
  check(
    "Same seed selects identical 5 prompts in identical order",
    runA.length === 5 && runA.map((p) => p.id).join(",") === runB.map((p) => p.id).join(","),
  );
  check(
    "Seeded 5-round selection covers all 4 categories with 5 unique prompts",
    catsA.size === 4 && new Set(runA.map((p) => p.id)).size === 5,
  );
  check(
    "Different seeds select distinct prompt sets",
    runA.map((p) => p.id).join(",") !== runC.map((p) => p.id).join(","),
  );

  // 3. Magnitude & Year scoring accuracy + clamping
  check(
    "Magnitude exact guess awards 1,000 pts",
    scorePeakGuessRound(8849, 8849, "magnitude").points === 1000,
  );
  check(
    "Magnitude 37.5% error awards 500 pts and >=75% error clamps to 0 pts",
    scorePeakGuessRound(6250, 10000, "magnitude").points === 500 &&
      scorePeakGuessRound(17500, 10000, "magnitude").points === 0 &&
      scorePeakGuessRound(30000, 10000, "magnitude").points === 0,
  );
  check(
    "Year exact guess awards 1,000 pts, 25 yrs off awards 750 pts, >=100 yrs off clamps to 0 pts",
    scorePeakGuessRound(1969, 1969, "year").points === 1000 &&
      scorePeakGuessRound(1944, 1969, "year").points === 750 &&
      scorePeakGuessRound(1869, 1969, "year").points === 0 &&
      scorePeakGuessRound(1500, 1969, "year").points === 0,
  );
  check(
    "Null/unsubmitted guess awards 0 pts",
    scorePeakGuessRound(null, 5000, "magnitude").points === 0,
  );

  // 4. Summit Altitude Meter climb & slip
  const altClimb = computeSummitAltitude([950, 880, 920]);
  const altSlip = computeSummitAltitude([950, 880, 920, 0]);
  check(
    "Summit altitude climbs on accurate rounds and slips modestly on misses without dropping below 0",
    altClimb === 2750 && altSlip < altClimb && altSlip > 2500 && computeSummitAltitude([0, 0, 0]) === 0,
  );

  // 5. Logarithmic slider UX check for cities (200k to 35M)
  const sampleCity = toPublicPrompt(enPack.byCategory.cities[0]!, enPack);
  const pos1M = valueToSliderPos(1_000_000, sampleCity);
  const pos20M = valueToSliderPos(20_000_000, sampleCity);
  const back1M = sliderPosToValue(pos1M, sampleCity);
  const back20M = sliderPosToValue(pos20M, sampleCity);
  check(
    `Logarithmic city slider gives generous travel for 1M (pos=${pos1M}/1000 -> ${back1M}) and 20M (pos=${pos20M}/1000 -> ${back20M})`,
    pos1M >= 250 && pos1M <= 400 && pos20M >= 800 && pos20M <= 950 &&
      Math.abs(back1M - 1_000_000) <= 50_000 && Math.abs(back20M - 20_000_000) <= 200_000,
  );

  // 6. Winner & tiebreaker hierarchy + 32-bit PG-safe monotonic encoding
  check(
    "Higher totalScore wins regardless of response time",
    resolvePeakGuessWinner(
      { totalScore: 3800, totalResponseMs: 62_000 },
      { totalScore: 3750, totalResponseMs: 12_000 },
    ) === "p1",
  );
  check(
    "Equal totalScore breaks tie by fastest cumulative responseTimeMs",
    resolvePeakGuessWinner(
      { totalScore: 4100, totalResponseMs: 28_400 },
      { totalScore: 4100, totalResponseMs: 28_399 },
    ) === "p2",
  );
  check(
    "Equal totalScore and equal totalResponseMs results in draw",
    resolvePeakGuessWinner(
      { totalScore: 4100, totalResponseMs: 25_000 },
      { totalScore: 4100, totalResponseMs: 25_000 },
    ) === null,
  );
  const encMax = encodePeakGuessMatchScore({ totalScore: 5000, totalResponseMs: 0 });
  const encHighSlow = encodePeakGuessMatchScore({ totalScore: 4000, totalResponseMs: 74_999 });
  const encLowFast = encodePeakGuessMatchScore({ totalScore: 3999, totalResponseMs: 1 });
  const encTieFast = encodePeakGuessMatchScore({ totalScore: 4000, totalResponseMs: 20_000 });
  check(
    "Monotonic integer encoding fits PG 32-bit int and strictly preserves score > speed ordering",
    encMax < 2_147_483_647 && encTieFast > encHighSlow && encHighSlow > encLowFast,
  );

  // 7. Live 5-round 1v1 PvP simulation & zero answer leakage
  const runtime = new PeakGuessPvpRuntime();
  const matchId = "pg-test-match-1";
  const matchSeed = 777555;
  const expectedPrompts = selectSeededPrompts(matchSeed, "en", 5);
  const p1Sock = createMockSocket("u1", "Nino");
  const p2Sock = createMockSocket("u2", "Giorgi");
  let completion: PeakGuessMatchCompletion | null = null;

  runtime.startSession({
    matchId,
    seed: matchSeed,
    revealDurationMs: 0, // immediate advance for synchronous test verification
    startGraceMs: 0,
    p1: { userId: "u1", username: "Nino", socket: p1Sock as any },
    p2: { userId: "u2", username: "Giorgi", socket: p2Sock as any },
    onComplete: (res) => {
      completion = res;
    },
  });

  // Check initial guessing state never leaks round 0 answer
  const p1Init = p1Sock.events.find((e) => e.event === "peakguess:state")?.payload as PeakGuessStatePayload;
  check(
    "Initial peakguess:state hides true answer and has no 'answer'/'trueAnswer' during guessing",
    Boolean(p1Init) &&
      p1Init.phase === "guessing" &&
      p1Init.lastReveal === null &&
      !("answer" in p1Init.currentPrompt) &&
      !JSON.stringify(p1Init).includes('"trueAnswer"'),
  );

  // Reject out-of-range guess
  runtime.handleGuess(p1Sock as any, { matchId, roundIndex: 0, guess: -999999 });
  const rangeErr = p1Sock.events.find((e) => e.event === "peakguess:error")?.payload as PeakGuessErrorPayload;
  check("Out-of-range estimate rejected with INVALID_GUESS error", rangeErr?.code === "INVALID_GUESS");

  // Play all 5 rounds: P1 guesses exact answers, P2 guesses offset values
  let leakedOpponentGuess = false;
  for (let r = 0; r < 5; r++) {
    const prompt = expectedPrompts[r]!;
    const cfg = enPack.categories[prompt.category];
    const p2Guess = Math.min(cfg.max, Math.max(cfg.min, Math.round(prompt.answer * 0.85)));

    const beforeP2Count = p2Sock.events.length;
    runtime.handleGuess(p1Sock as any, { matchId, roundIndex: r, guess: prompt.answer });
    const p2Mid = p2Sock.events.slice(beforeP2Count).find((e) => e.event === "peakguess:state")?.payload as PeakGuessStatePayload | undefined;
    if (p2Mid && ("opponentLockedGuess" in p2Mid || p2Mid.lastReveal !== null)) {
      leakedOpponentGuess = true;
    }

    runtime.handleGuess(p2Sock as any, { matchId, roundIndex: r, guess: p2Guess });
  }

  const p1RoundResults = p1Sock.events
    .filter((e) => e.event === "peakguess:round_result")
    .map((e) => e.payload as PeakGuessRoundResultPayload);
  const p1Ended = p1Sock.events.find((e) => e.event === "peakguess:ended")?.payload as PeakGuessEndedPayload;

  check("Opponent numeric guess and true answer stay strictly hidden until round locks", !leakedOpponentGuess);
  check(
    "All 5 rounds emit peakguess:round_result, end cleanly, and award p1 with 5,000 pts",
    !runtime.hasSession(matchId) &&
      p1RoundResults.length === 5 &&
      completion !== null &&
      (completion as PeakGuessMatchCompletion).winnerSeat === "p1" &&
      p1Ended?.p1.totalScore === 5000 &&
      p1Ended.p1.altitudeMeters === 5000 &&
      p1Ended.p2.totalScore < 5000,
  );

  // 8. Practice HTTP routes memory safety & zero answer leakage
  clearPeakGuessPracticeSessionsForTests();
  const app = express();
  app.use(express.json());
  app.use("/api/peakguess", peakguessRouter);
  const server = app.listen(0, "127.0.0.1");
  await new Promise<void>((resolve) => server.once("listening", resolve));
  try {
    const port = (server.address() as AddressInfo).port;
    const base = `http://127.0.0.1:${port}/api/peakguess`;

    const startRes = await fetch(`${base}/practice/start`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ locale: "en" }),
    });
    const startBody = (await startRes.json()) as { state: PeakGuessPracticeState };
    check(
      "Practice /start returns round 0 without leaking answer or trueAnswer",
      startRes.status === 200 &&
        startBody.state.phase === "guessing" &&
        startBody.state.lastReveal === null &&
        !("answer" in startBody.state.currentPrompt) &&
        !JSON.stringify(startBody.state).includes('"trueAnswer"'),
    );

    const midGuess = Math.round((startBody.state.currentPrompt.min + startBody.state.currentPrompt.max) / 2);
    const guessRes = await fetch(`${base}/practice/guess`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ sessionId: startBody.state.sessionId, guess: midGuess }),
    });
    const guessBody = (await guessRes.json()) as { state: PeakGuessPracticeState };
    check(
      "Practice /guess locks round 0 and reveals trueAnswer + scored points",
      guessRes.status === 200 &&
        guessBody.state.phase === "reveal" &&
        typeof guessBody.state.lastReveal?.trueAnswer === "number" &&
        guessBody.state.lastReveal.points >= 0 &&
        guessBody.state.lastReveal.points <= 1000,
    );

    const nextRes = await fetch(`${base}/practice/next`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ sessionId: startBody.state.sessionId }),
    });
    const nextBody = (await nextRes.json()) as { state: PeakGuessPracticeState };
    check(
      "Practice /next advances to round 1 and clears lastReveal (no answer leaked for round 1)",
      nextRes.status === 200 &&
        nextBody.state.roundIndex === 1 &&
        nextBody.state.phase === "guessing" &&
        nextBody.state.lastReveal === null &&
        !("answer" in nextBody.state.currentPrompt),
    );

    check(
      "Practice session pool enforces 15-minute TTL and 2,000 max-session cap",
      PEAKGUESS_PRACTICE_TTL_MS === 15 * 60_000 &&
        PEAKGUESS_MAX_PRACTICE_SESSIONS === 2_000 &&
        getPeakGuessPracticePoolSizeForTests() === 1,
    );

    // 9. Tournament certification & disconnect forfeit
    const manifest = getGameManifest("peakguess");
    const plugin = getServerGamePlugin("peakguess");
    check(
      "PeakGuess manifest is Tournament Certified with matching SERVER_GAME_PLUGINS authorityVersion",
      Boolean(
        manifest?.certified &&
          manifest.modes.includes("tournament") &&
          isCertifiedGame("peakguess", PEAKGUESS_AUTHORITY_VERSION) &&
          plugin?.authorityVersion === PEAKGUESS_AUTHORITY_VERSION,
      ),
    );

    const dcMatchId = "pg-dc-forfeit-1";
    const dcP1 = createMockSocket("dc1", "Sherpa");
    const dcP2 = createMockSocket("dc2", "Climber");
    let dcCompletion: PeakGuessMatchCompletion | null = null;
    runtime.startSession({
      matchId: dcMatchId,
      seed: 445566,
      startGraceMs: 0,
      p1: { userId: "dc1", username: "Sherpa", socket: dcP1 as any },
      p2: { userId: "dc2", username: "Climber", socket: dcP2 as any },
      onComplete: (c) => {
        dcCompletion = c;
      },
    });
    runtime.forfeitByDisconnect(dcMatchId, "dc2");
    check(
      "forfeitByDisconnect ends tournament PeakGuess session cleanly in favor of remaining player",
      !runtime.hasSession(dcMatchId) &&
        dcCompletion !== null &&
        (dcCompletion as PeakGuessMatchCompletion).winnerSeat === "p1" &&
        (dcCompletion as PeakGuessMatchCompletion).reason === "forfeit",
    );
  } finally {
    server.close();
    runtime.close();
    clearPeakGuessPracticeSessionsForTests();
  }

  console.log(`\nPeakGuess check: ${passed} PASS, ${failed} FAIL`);
  if (failed > 0) process.exitCode = 1;
}

run().catch((err) => {
  console.error("FAIL peakguess-check:", err);
  process.exitCode = 1;
});
