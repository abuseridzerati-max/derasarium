import express from "express";
import type { AddressInfo } from "node:net";
import {
  getGameManifest,
  isCertifiedGame,
  LEXIDUEL_AUTHORITY_VERSION,
  LEXIDUEL_DURATION_MS,
  type LexiDuelEndedPayload,
  type LexiDuelErrorPayload,
  type LexiDuelPracticeState,
  type LexiDuelStatePayload,
} from "@derasarium/shared";
import { getServerGamePlugin } from "../packages/server/src/games/registry";
import {
  getLexiDuelWordPack,
  getSupportedLexiDuelLocales,
  isValidLexiDuelGuess,
  selectSeededTargetWord,
} from "../packages/server/src/lexiduel/dictionary";
import {
  computeUniqueLetterScore,
  encodeLexiDuelMatchScore,
  evaluateLexiDuelGuess,
  resolveLexiDuelWinner,
} from "../packages/server/src/lexiduel/engine";
import { LexiDuelPvpRuntime, type LexiDuelMatchCompletion } from "../packages/server/src/matchmaking/lexiduelPvp";
import {
  clearPracticeSessionsForTests,
  getPracticeSessionPoolSizeForTests,
  lexiduelRouter,
  MAX_PRACTICE_SESSIONS,
  PRACTICE_SESSION_TTL_MS,
} from "../packages/server/src/routes/lexiduel";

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
  console.log("\n--- LexiDuel Server-Authoritative Verification ---\n");

  // 1. Dictionary pack checks
  const enPack = getLexiDuelWordPack("en");
  check(
    `English pack loaded with >= 500 targets (${enPack.targets.length})`,
    enPack.targets.length >= 500,
  );
  check(
    `English pack loaded with >= 2,000 valid guesses (${enPack.allowedSet.size})`,
    enPack.allowedSet.size >= 2000,
  );
  check(
    "All target words are 5 uppercase A-Z letters and included in allowedSet",
    enPack.targets.every((w) => /^[A-Z]{5}$/.test(w) && enPack.allowedSet.has(w)),
  );
  check(
    "Locale registry is strictly English ('en') and falls back safely for unknown locales",
    getSupportedLexiDuelLocales().length === 1 &&
      getSupportedLexiDuelLocales()[0] === "en" &&
      getLexiDuelWordPack("xx").locale === "en",
  );
  check(
    "Dictionary accepts valid 5-letter English words and rejects gibberish",
    isValidLexiDuelGuess("CRANE") && isValidLexiDuelGuess("plant") && !isValidLexiDuelGuess("ZZZZZ"),
  );

  // 2. Seeded determinism checks
  const seedA1 = selectSeededTargetWord(987654, "en");
  const seedA2 = selectSeededTargetWord(987654, "en");
  const seedDistinct = new Set(Array.from({ length: 20 }, (_, i) => selectSeededTargetWord(1000 + i * 7919, "en")));
  check("Same seed deterministically selects identical target word", seedA1 === seedA2 && seedA1.length === 5);
  check("Different seeds distribute across distinct target words", seedDistinct.size >= 15);

  // 3. Duplicate-letter-accurate evaluation checks
  check(
    "Exact match produces 5 'correct' tiles",
    evaluateLexiDuelGuess("CRANE", "CRANE").join(",") === "correct,correct,correct,correct,correct",
  );
  check(
    "Duplicate guess letter when target has 1 copy marks exact first, second absent (SPEED vs CREEP -> S absent, P present, E correct, E correct, D absent)",
    evaluateLexiDuelGuess("SPEED", "CREEP").join(",") === "absent,present,correct,correct,absent",
  );
  check(
    "Duplicate guess letter before exact match does not steal exact match (ALLEY vs PLANE -> A present, L correct, L absent, E present, Y absent)",
    evaluateLexiDuelGuess("ALLEY", "PLANE").join(",") === "present,correct,absent,present,absent",
  );
  check(
    "Two copies in target both scored when guess has two copies (GEESE vs EERIE -> G absent, E correct, E present, S absent, E correct)",
    evaluateLexiDuelGuess("GEESE", "EERIE").join(",") === "absent,correct,present,absent,correct",
  );

  // 4. Unique letter score anti-farming checks
  const repeatedRows = [
    { guess: "CRANE", feedback: evaluateLexiDuelGuess("CRANE", "CRAMP"), submittedAtMs: 1000 },
    { guess: "CRANE", feedback: evaluateLexiDuelGuess("CRANE", "CRAMP"), submittedAtMs: 2000 },
  ];
  const singleRow = [{ guess: "CRANE", feedback: evaluateLexiDuelGuess("CRANE", "CRAMP"), submittedAtMs: 1000 }];
  check(
    "Repeated identical guesses do not inflate unique letter score",
    computeUniqueLetterScore(repeatedRows) === computeUniqueLetterScore(singleRow) &&
      computeUniqueLetterScore(singleRow) === 6, // C, R, A all correct = 2 + 2 + 2
  );

  // 5. Winner & tiebreaker hierarchy
  check(
    "Solved beats unsolved regardless of letter score",
    resolveLexiDuelWinner(
      { solved: true, guessesUsed: 6, solveTimeMs: 89_000, letterScore: 10 },
      { solved: false, guessesUsed: 6, solveTimeMs: null, letterScore: 9 },
    ) === "p1",
  );
  check(
    "Fewest guesses wins even when slower",
    resolveLexiDuelWinner(
      { solved: true, guessesUsed: 3, solveTimeMs: 75_000, letterScore: 10 },
      { solved: true, guessesUsed: 4, solveTimeMs: 12_000, letterScore: 10 },
    ) === "p1",
  );
  check(
    "Equal guesses breaks tie by fastest server-measured solveTimeMs",
    resolveLexiDuelWinner(
      { solved: true, guessesUsed: 3, solveTimeMs: 24_120, letterScore: 10 },
      { solved: true, guessesUsed: 3, solveTimeMs: 24_119, letterScore: 10 },
    ) === "p2",
  );
  check(
    "Equal guesses and equal solveTimeMs results in draw",
    resolveLexiDuelWinner(
      { solved: true, guessesUsed: 3, solveTimeMs: 20_000, letterScore: 10 },
      { solved: true, guessesUsed: 3, solveTimeMs: 20_000, letterScore: 10 },
    ) === null,
  );
  check(
    "Neither solved breaks tie by highest unique letter score",
    resolveLexiDuelWinner(
      { solved: false, guessesUsed: 6, solveTimeMs: null, letterScore: 7 },
      { solved: false, guessesUsed: 6, solveTimeMs: null, letterScore: 5 },
    ) === "p1",
  );
  check(
    "Neither solved with equal unique letter score results in draw",
    resolveLexiDuelWinner(
      { solved: false, guessesUsed: 6, solveTimeMs: null, letterScore: 4 },
      { solved: false, guessesUsed: 6, solveTimeMs: null, letterScore: 4 },
    ) === null,
  );

  // Monotonic encoded score parity (3-minute match window)
  check("LEXIDUEL_DURATION_MS is configured to 3 minutes (180,000 ms)", LEXIDUEL_DURATION_MS === 180_000);
  const sFast4 = encodeLexiDuelMatchScore({ solved: true, guessesUsed: 4, solveTimeMs: 5_000, letterScore: 10 });
  const sSlow3 = encodeLexiDuelMatchScore({ solved: true, guessesUsed: 3, solveTimeMs: 179_500, letterScore: 10 });
  const sFast3 = encodeLexiDuelMatchScore({ solved: true, guessesUsed: 3, solveTimeMs: 15_000, letterScore: 10 });
  const sUnsolved = encodeLexiDuelMatchScore({ solved: false, guessesUsed: 6, solveTimeMs: null, letterScore: 9 });
  check(
    "Encoded integer match score preserves strict ordering across 3-minute window: 3-fast > 3-slow > 4-fast > unsolved",
    sFast3 > sSlow3 && sSlow3 > sFast4 && sFast4 > sUnsolved && sFast3 < 2_147_483_647,
  );

  // 6. Live 1v1 PvP runtime simulation & zero secret leakage check
  const runtime = new LexiDuelPvpRuntime();
  const matchId = "lexi-test-match-1";
  const matchSeed = 133742;
  const expectedTarget = selectSeededTargetWord(matchSeed, "en");
  const wrongWord = enPack.targets.find((w) => w !== expectedTarget)!;

  const p1Sock = createMockSocket("u1", "Alice");
  const p2Sock = createMockSocket("u2", "Bob");
  let completion: LexiDuelMatchCompletion | null = null;

  runtime.startSession({
    matchId,
    seed: matchSeed,
    startGraceMs: 0,
    p1: { userId: "u1", username: "Alice", socket: p1Sock as any },
    p2: { userId: "u2", username: "Bob", socket: p2Sock as any },
    onComplete: (res) => {
      completion = res;
    },
  });

  const p1Initial = p1Sock.events.find((e) => e.event === "lexiduel:state")?.payload as LexiDuelStatePayload;
  const p2Initial = p2Sock.events.find((e) => e.event === "lexiduel:state")?.payload as LexiDuelStatePayload;
  check(
    "Initial lexiduel:state sent to both players with zero secret target leakage",
    Boolean(p1Initial && p2Initial) &&
      !JSON.stringify(p1Initial).includes(expectedTarget) &&
      !JSON.stringify(p2Initial).includes(expectedTarget),
  );

  // Reject invalid dictionary word
  runtime.handleGuess(p1Sock as any, { matchId, guess: "QWXYZ" });
  const invalidErr = p1Sock.events.find((e) => e.event === "lexiduel:error")?.payload as LexiDuelErrorPayload;
  check("Unknown word rejected with NOT_IN_DICTIONARY error", invalidErr?.code === "NOT_IN_DICTIONARY");

  // P1 submits wrong valid word; verify P2 sees color-only row and NOT P1's guessed letters
  runtime.handleGuess(p1Sock as any, { matchId, guess: wrongWord });
  const p2AfterP1Guess = p2Sock.events.filter((e) => e.event === "lexiduel:state").at(-1)?.payload as LexiDuelStatePayload;
  check(
    "Opponent state shows feedback colors only — never leaks opponent guessed letters or target word",
    p2AfterP1Guess.opponentRows.length === 1 &&
      !("guess" in p2AfterP1Guess.opponentRows[0]) &&
      !JSON.stringify(p2AfterP1Guess).includes(wrongWord) &&
      !JSON.stringify(p2AfterP1Guess).includes(expectedTarget),
  );

  // P2 solves in 1 guess, P1 solves in 2 guesses -> P2 must win (fewest guesses)
  runtime.handleGuess(p2Sock as any, { matchId, guess: expectedTarget });
  check("Match stays active while P1 is still playing after P2 solves", runtime.hasSession(matchId) && completion === null);

  runtime.handleGuess(p1Sock as any, { matchId, guess: expectedTarget });
  const p1Ended = p1Sock.events.find((e) => e.event === "lexiduel:ended")?.payload as LexiDuelEndedPayload;
  const p2Ended = p2Sock.events.find((e) => e.event === "lexiduel:ended")?.payload as LexiDuelEndedPayload;
  check(
    "Match ends immediately when both finish, reveals solutionWord only in ended payload, and awards fewest-guesses winner (p2)",
    !runtime.hasSession(matchId) &&
      completion !== null &&
      (completion as LexiDuelMatchCompletion).winnerSeat === "p2" &&
      p1Ended?.solutionWord === expectedTarget &&
      p2Ended?.solutionWord === expectedTarget &&
      p1Ended.p1.guessesUsed === 2 &&
      p1Ended.p2.guessesUsed === 1,
  );

  // 7. Practice route memory safety & secret hiding
  clearPracticeSessionsForTests();
  const app = express();
  app.use(express.json());
  app.use("/api/lexiduel", lexiduelRouter);
  const server = app.listen(0, "127.0.0.1");
  await new Promise<void>((resolve) => server.once("listening", resolve));
  try {
    const port = (server.address() as AddressInfo).port;
    const base = `http://127.0.0.1:${port}/api/lexiduel`;

    const startRes = await fetch(`${base}/practice/start`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ locale: "en" }),
    });
    const startBody = (await startRes.json()) as { state: LexiDuelPracticeState };
    check(
      "Practice start returns active state without leaking solutionWord",
      startRes.status === 200 &&
        Boolean(startBody.state.sessionId) &&
        startBody.state.ended === false &&
        !("solutionWord" in startBody.state),
    );

    const guessRes = await fetch(`${base}/practice/guess`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ sessionId: startBody.state.sessionId, guess: "CRANE" }),
    });
    const guessBody = (await guessRes.json()) as { state: LexiDuelPracticeState };
    check(
      "Practice guess returns evaluated feedback and hides solutionWord while still playing",
      guessRes.status === 200 &&
        guessBody.state.guesses.length === 1 &&
        (guessBody.state.ended ? typeof guessBody.state.solutionWord === "string" : !("solutionWord" in guessBody.state)),
    );

    check(
      "Practice session pool enforces 15-minute TTL and bounded max-session cap",
      PRACTICE_SESSION_TTL_MS === 15 * 60_000 &&
        MAX_PRACTICE_SESSIONS > 0 &&
        MAX_PRACTICE_SESSIONS <= 10_000 &&
        getPracticeSessionPoolSizeForTests() === 1,
    );

    // 8. Tournament certification & disconnect forfeit
    const manifest = getGameManifest("lexiduel");
    const plugin = getServerGamePlugin("lexiduel");
    check(
      "LexiDuel manifest is Tournament Certified with matching SERVER_GAME_PLUGINS authorityVersion",
      Boolean(
        manifest?.certified &&
          manifest.modes.includes("tournament") &&
          isCertifiedGame("lexiduel", LEXIDUEL_AUTHORITY_VERSION) &&
          plugin?.authorityVersion === LEXIDUEL_AUTHORITY_VERSION,
      ),
    );

    const dcMatchId = "ld-dc-forfeit-1";
    const dcP1 = createMockSocket("dc1", "Alpha");
    const dcP2 = createMockSocket("dc2", "Beta");
    let dcCompletion: LexiDuelMatchCompletion | null = null;
    runtime.startSession({
      matchId: dcMatchId,
      seed: 112233,
      startGraceMs: 0,
      p1: { userId: "dc1", username: "Alpha", socket: dcP1 as any },
      p2: { userId: "dc2", username: "Beta", socket: dcP2 as any },
      onComplete: (c) => {
        dcCompletion = c;
      },
    });
    runtime.forfeitByDisconnect(dcMatchId, "dc1");
    check(
      "forfeitByDisconnect ends tournament LexiDuel session cleanly in favor of remaining player",
      !runtime.hasSession(dcMatchId) &&
        dcCompletion !== null &&
        (dcCompletion as LexiDuelMatchCompletion).winnerSeat === "p2" &&
        (dcCompletion as LexiDuelMatchCompletion).reason === "forfeit",
    );
  } finally {
    server.close();
    runtime.close();
    clearPracticeSessionsForTests();
  }

  console.log(`\nLexiDuel check: ${passed} PASS, ${failed} FAIL`);
  if (failed > 0) process.exitCode = 1;
}

run().catch((err) => {
  console.error("FAIL lexiduel-check:", err);
  process.exitCode = 1;
});
