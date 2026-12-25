import assert from "node:assert/strict";
import type { AddressInfo } from "node:net";
import { test } from "node:test";
import express from "express";
import {
  LEXIDUEL_DURATION_MS,
  type LexiDuelPracticeState,
} from "@derasarium/shared";
import {
  getLexiDuelWordPack,
  getWordDefinition,
  selectDailyTargetWord,
  selectPrivateTargetWord,
} from "../packages/server/src/lexiduel/dictionary";
import {
  clearPracticeSessionsForTests,
  lexiduelRouter,
} from "../packages/server/src/routes/lexiduel";
import { summarizePractice } from "../packages/client/src/game-loader/lexiduelPracticeProfile";

const date = Date.UTC(2026, 11, 24);
const dayMs = 86_400_000;

test("English answer pack has unique eligible targets, difficulty tiers and definitions", () => {
  const pack = getLexiDuelWordPack();
  assert.ok(pack.targets.length >= 2000 && pack.targets.length <= 3000);
  assert.equal(new Set(pack.targets).size, pack.targets.length);
  assert.ok(pack.allowedSet.size >= 8000);
  assert.equal(pack.difficulty.size, pack.targets.length);
  assert.equal(pack.definitions.size, pack.targets.length);
  assert.equal(new Set(pack.difficulty.values()).size, 3);
  assert.ok(pack.targets.every((word) => /^[A-Z]{5}$/.test(word) && pack.allowedSet.has(word)
    && getWordDefinition(word).length > 10 && pack.difficulty.has(word)));
  assert.ok(["CONGO", "MARIA", "RAPED", "GYPSY", "JAPAN", "TRUMP"].every((word) => !pack.targets.includes(word)));
  assert.ok(["EMOJI", "GAMER", "MANGA", "MOCHI", "RAMEN", "UMAMI"].every((word) => pack.allowedSet.has(word)));
  assert.match(getWordDefinition("LEVEE"), /prevent flooding/);
  assert.match(getWordDefinition("ABACK"), /surprise/);
  console.log("PASS English dictionary pack and everyday definitions");
});

test("The UTC schedule has a unique cycle and private targets exclude daily words and recent answers", () => {
  const pack = getLexiDuelWordPack();
  const daily = new Set(pack.dailyTargets);
  assert.equal(daily.size, pack.dailyTargets.length);
  assert.ok(pack.dailyTargets.every((word) => pack.difficulty.has(word)));
  assert.ok(pack.tournamentTargets.every((word) => !daily.has(word) && pack.difficulty.get(word) !== "challenge"));
  assert.equal(selectDailyTargetWord(date), selectDailyTargetWord(date + dayMs - 1));
  assert.notEqual(selectDailyTargetWord(date), selectDailyTargetWord(date + dayMs));
  const [last, ...excluded] = pack.tournamentTargets;
  assert.equal(selectPrivateTargetWord("en", excluded), last);
  assert.ok(!daily.has(selectPrivateTargetWord("en", pack.tournamentTargets)));
  console.log("PASS Daily schedule and independent tournament pool");
});

test("Personal stats count every outcome, the solve distribution and consecutive UTC days", () => {
  const base = { word: "CRANE", finishedAt: date };
  const result = summarizePractice({
    results: {
      a: { ...base, dailyDate: "2026-12-22", mode: "daily", status: "solved", guesses: 3 },
      b: { ...base, dailyDate: "2026-12-23", mode: "daily", status: "solved", guesses: 3 },
      c: { ...base, mode: "free", status: "solved", guesses: 6, solveTimeMs: 1 },
      d: { ...base, mode: "classic", status: "timeout", guesses: 2 },
      e: { ...base, mode: "free", status: "exhausted", guesses: 6 },
      f: { ...base, mode: "classic", status: "solved", guesses: 2, solveTimeMs: 12_000 },
      g: { ...base, mode: "classic", status: "solved", guesses: 2, solveTimeMs: 15_000 },
    },
  }, "2026-12-24");
  assert.deepEqual(result.distribution, [0, 2, 2, 0, 0, 1]);
  assert.equal(result.played, 7);
  assert.equal(result.solved, 5);
  assert.equal(result.averageAttempts, 3.2);
  assert.equal(result.bestClassicTimeMs, 12_000);
  assert.equal(result.streak, 2);
  assert.equal(result.bestStreak, 2);
  const empty = summarizePractice({ results: {} }, "2026-12-24");
  assert.equal(empty.streak, 0);
  assert.equal(empty.averageAttempts, null);
  assert.equal(empty.bestClassicTimeMs, null);
  console.log("PASS Personal totals, guess distribution, daily streaks and solve records");
});

test("Practice modes keep answers private, reject repeated guesses, and recover daily progress", async (t) => {
  let now = date;
  t.mock.method(Date, "now", () => now);
  const app = express();
  app.use(express.json());
  app.use(lexiduelRouter);
  const server = app.listen(0, "127.0.0.1");
  await new Promise<void>((resolve) => server.once("listening", resolve));
  const origin = "http://127.0.0.1:" + (server.address() as AddressInfo).port;

  async function post(path: string, values: Record<string, unknown> = {}) {
    const response = await fetch(origin + "/practice/" + path, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(values),
    });
    assert.equal(response.headers.get("cache-control"), "no-store");
    const body = await response.json() as { state: LexiDuelPracticeState; code?: string };
    return { status: response.status, ...body };
  }

  try {
    await t.test("Legacy starts are timed and reveal the answer and source definition after expiry", async () => {
      const classic = await post("start");
      assert.equal(classic.state.mode, "classic");
      assert.equal(classic.state.durationMs, LEXIDUEL_DURATION_MS);
      assert.equal(classic.state.maxGuesses, 6);
      assert.equal(classic.state.solutionWord, undefined);
      assert.equal(classic.state.solutionDefinition, undefined);
      const sessionId = classic.state.sessionId;
      now += LEXIDUEL_DURATION_MS - 1;
      assert.equal((await post("timeout", { sessionId })).state.status, "playing");
      now += 1;
      const expired = await post("timeout", { sessionId });
      assert.equal(expired.state.status, "timeout");
      assert.equal(expired.state.remainingMs, 0);
      assert.ok(expired.state.solutionWord);
      assert.equal(expired.state.solutionDefinition, getWordDefinition(expired.state.solutionWord));
      const replay = await post("start", { mode: "classic", recentWords: [expired.state.solutionWord] });
      now += LEXIDUEL_DURATION_MS;
      const replayResult = await post("timeout", { sessionId: replay.state.sessionId });
      assert.notEqual(replayResult.state.solutionWord, expired.state.solutionWord);
      console.log("PASS Timed Classic clock, reveal and replay");
    });

    await t.test("Free practice remains untimed and consumes only distinct valid guesses", async () => {
      const free = await post("start", { mode: "free" });
      const sessionId = free.state.sessionId;
      assert.equal(free.state.mode, "free");
      assert.equal(free.state.durationMs, 0);
      assert.equal(free.state.remainingMs, 0);
      now += LEXIDUEL_DURATION_MS + 1;
      assert.equal((await post("timeout", { sessionId })).state.status, "playing");
      const guess = [...getLexiDuelWordPack().allowedSet].find((word) => !getLexiDuelWordPack().difficulty.has(word))!;
      const first = await post("guess", { sessionId, guess });
      assert.equal(first.state.guesses.length, 1);
      assert.equal(first.state.solutionDefinition, undefined);
      const duplicate = await post("guess", { sessionId, guess: guess.toLowerCase() });
      assert.equal(duplicate.status, 409);
      assert.equal(duplicate.code, "DUPLICATE_GUESS");
      assert.equal(duplicate.state.guesses.length, 1);
      console.log("PASS Free Practice and duplicate rejection");
    });

    await t.test("Daily starts converge per local profile and share one answer with other profiles", async () => {
      const dailyKey = "a".repeat(32);
      const first = await post("start", { mode: "daily", dailyKey });
      const second = await post("start", { mode: "daily", dailyKey: "b".repeat(32) });
      assert.notEqual(first.state.sessionId, second.state.sessionId);
      assert.equal(first.state.dailyDate, "2026-12-24");
      assert.equal(first.state.solutionWord, undefined);
      const answer = selectDailyTargetWord(now);
      const wrong = getLexiDuelWordPack().targets.find((word) => word !== answer)!;
      const progress = await post("guess", { sessionId: first.state.sessionId, guess: wrong });
      const resumed = await post("start", { mode: "daily", dailyKey });
      assert.equal(resumed.state.sessionId, first.state.sessionId);
      assert.deepEqual(resumed.state.guesses, progress.state.guesses);
      const result = await post("guess", { sessionId: first.state.sessionId, guess: answer });
      assert.equal(result.state.status, "solved");
      assert.equal(result.state.solutionWord, answer);
      assert.equal((await post("guess", { sessionId: second.state.sessionId, guess: answer })).state.solutionWord, answer);
      const reopened = await post("start", { mode: "daily", dailyKey });
      assert.deepEqual(reopened.state, result.state);

      clearPracticeSessionsForTests();
      const restored = await post("start", {
        mode: "daily", dailyKey, resumeDate: result.state.dailyDate, resumeGuesses: [wrong, wrong, answer],
      });
      assert.equal(restored.state.solutionWord, answer);
      assert.deepEqual(restored.state.guesses.map((row) => row.guess), [wrong, answer]);

      now = date + dayMs;
      const nextDay = await post("start", {
        mode: "daily", dailyKey, resumeDate: result.state.dailyDate, resumeGuesses: [wrong, answer],
      });
      assert.equal(nextDay.state.dailyDate, "2026-12-25");
      assert.equal(nextDay.state.guesses.length, 0);
      assert.equal(nextDay.state.solutionWord, undefined);
      console.log("PASS Daily puzzle sharing, restoration and UTC rollover");
    });
  } finally {
    clearPracticeSessionsForTests();
    await new Promise<void>((resolve, reject) => server.close((error) => error ? reject(error) : resolve()));
  }
});
