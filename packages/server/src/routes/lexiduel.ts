import { randomInt, randomUUID } from "node:crypto";
import { Router } from "express";
import {
  LEXIDUEL_DEFAULT_LOCALE,
  LEXIDUEL_DURATION_MS,
  LEXIDUEL_MAX_GUESSES,
  type LexiDuelGuessRow,
  type LexiDuelPlayerStatus,
  type LexiDuelPracticeState,
} from "@derasarium/shared";
import { getLexiDuelWordPack, selectSeededTargetWord } from "../lexiduel/dictionary";
import { computeUniqueLetterScore, evaluateLexiDuelGuess } from "../lexiduel/engine";
import { createRateLimiterMiddleware } from "../utils/rateLimiter";

export const PRACTICE_SESSION_TTL_MS = 15 * 60_000; // 15 minutes
export const MAX_PRACTICE_SESSIONS = 2_000;

type PracticeSession = {
  id: string;
  locale: string;
  wordLength: number;
  maxGuesses: number;
  durationMs: number;
  /** Strictly server-private until the round ends. */
  targetWord: string;
  startedAtMs: number;
  deadlineMs: number;
  lastTouchedAtMs: number;
  guesses: LexiDuelGuessRow[];
  status: LexiDuelPlayerStatus;
  solveTimeMs: number | null;
  letterScore: number;
  ended: boolean;
};

const practiceSessions = new Map<string, PracticeSession>();

function sweepExpiredPracticeSessions(now: number): void {
  for (const [id, session] of practiceSessions) {
    if (now - session.lastTouchedAtMs >= PRACTICE_SESSION_TTL_MS) {
      practiceSessions.delete(id);
    }
  }
}

function evictOldestIfAtCap(now: number): void {
  sweepExpiredPracticeSessions(now);
  while (practiceSessions.size >= MAX_PRACTICE_SESSIONS) {
    const oldestKey = practiceSessions.keys().next().value;
    if (oldestKey === undefined) break;
    practiceSessions.delete(oldestKey);
  }
}

// Background safety sweep every 5 minutes (unref'd so process shutdown is never blocked).
const sweepTimer = setInterval(() => {
  sweepExpiredPracticeSessions(Date.now());
}, 5 * 60_000);
if (typeof sweepTimer === "object" && sweepTimer !== null && "unref" in sweepTimer) {
  (sweepTimer as { unref: () => void }).unref();
}

function serializePracticeState(session: PracticeSession, now: number): LexiDuelPracticeState {
  const remainingMs = session.ended ? 0 : Math.max(0, session.deadlineMs - now);
  return {
    sessionId: session.id,
    locale: session.locale,
    wordLength: session.wordLength,
    maxGuesses: session.maxGuesses,
    durationMs: session.durationMs,
    remainingMs,
    guesses: session.guesses.map((row) => ({
      guess: row.guess,
      feedback: [...row.feedback],
      submittedAtMs: row.submittedAtMs,
    })),
    status: session.status,
    solveTimeMs: session.solveTimeMs,
    letterScore: session.letterScore,
    ended: session.ended,
    ...(session.ended ? { solutionWord: session.targetWord } : {}),
  };
}

const practiceStartLimiter = createRateLimiterMiddleware({
  windowMs: 60_000,
  maxRequests: 30,
  message: "Too many LexiDuel practice rounds started. Please wait a moment.",
});

const practiceGuessLimiter = createRateLimiterMiddleware({
  windowMs: 60_000,
  maxRequests: 120,
  message: "Too many guess attempts. Please slow down.",
});

export const lexiduelRouter = Router();

lexiduelRouter.post("/practice/start", practiceStartLimiter, (_req, res) => {
  res.setHeader("Cache-Control", "no-store");
  const now = Date.now();
  evictOldestIfAtCap(now);

  const pack = getLexiDuelWordPack(LEXIDUEL_DEFAULT_LOCALE);
  const seed = randomInt(0x7fffffff);
  const targetWord = selectSeededTargetWord(seed, pack.locale);

  const session: PracticeSession = {
    id: randomUUID(),
    locale: pack.locale,
    wordLength: pack.wordLength,
    maxGuesses: LEXIDUEL_MAX_GUESSES,
    durationMs: LEXIDUEL_DURATION_MS,
    targetWord,
    startedAtMs: now,
    deadlineMs: now + LEXIDUEL_DURATION_MS,
    lastTouchedAtMs: now,
    guesses: [],
    status: "playing",
    solveTimeMs: null,
    letterScore: 0,
    ended: false,
  };

  practiceSessions.set(session.id, session);
  res.json({ state: serializePracticeState(session, now) });
});

lexiduelRouter.post("/practice/guess", practiceGuessLimiter, (req, res) => {
  res.setHeader("Cache-Control", "no-store");
  const now = Date.now();
  sweepExpiredPracticeSessions(now);

  const sessionId: string = typeof req.body?.sessionId === "string" ? req.body.sessionId.trim() : "";
  const rawGuess: string = typeof req.body?.guess === "string" ? req.body.guess : "";

  if (!sessionId) {
    res.status(400).json({ code: "INVALID_PAYLOAD", error: "Missing practice sessionId." });
    return;
  }

  const session = practiceSessions.get(sessionId);
  if (!session) {
    res.status(404).json({ code: "MATCH_ENDED", error: "Practice session not found or expired." });
    return;
  }

  // Refresh LRU order & TTL touch
  practiceSessions.delete(session.id);
  session.lastTouchedAtMs = now;
  practiceSessions.set(session.id, session);

  if (!session.ended && now >= session.deadlineMs) {
    session.status = "timeout";
    session.ended = true;
    res.json({ state: serializePracticeState(session, now) });
    return;
  }

  if (session.ended || session.status !== "playing") {
    res.status(409).json({
      code: "ALREADY_FINISHED",
      error: "This practice round has already ended.",
      state: serializePracticeState(session, now),
    });
    return;
  }

  const pack = getLexiDuelWordPack(session.locale);
  const normalized = rawGuess.trim().toUpperCase();
  const chars = Array.from(normalized);

  if (chars.length !== pack.wordLength) {
    res.status(400).json({ code: "INVALID_LENGTH", error: `Guess must be ${pack.wordLength} letters.` });
    return;
  }

  const alphabetSet = new Set(Array.from(pack.alphabet));
  if (!chars.every((ch) => alphabetSet.has(ch))) {
    res.status(400).json({ code: "INVALID_CHARACTERS", error: "Guess contains unsupported characters." });
    return;
  }

  if (!pack.allowedSet.has(normalized)) {
    res.status(400).json({ code: "NOT_IN_DICTIONARY", error: "Not in word list." });
    return;
  }

  const elapsedMs = Math.max(0, now - session.startedAtMs);
  const feedback = evaluateLexiDuelGuess(normalized, session.targetWord);

  session.guesses.push({
    guess: normalized,
    feedback,
    submittedAtMs: elapsedMs,
  });
  session.letterScore = computeUniqueLetterScore(session.guesses);

  if (normalized === session.targetWord) {
    session.status = "solved";
    session.solveTimeMs = elapsedMs;
    session.ended = true;
  } else if (session.guesses.length >= session.maxGuesses) {
    session.status = "exhausted";
    session.ended = true;
  }

  res.json({ state: serializePracticeState(session, now) });
});

lexiduelRouter.post("/practice/timeout", practiceGuessLimiter, (req, res) => {
  res.setHeader("Cache-Control", "no-store");
  const now = Date.now();
  sweepExpiredPracticeSessions(now);

  const sessionId = typeof req.body?.sessionId === "string" ? req.body.sessionId.trim() : "";
  const session = sessionId ? practiceSessions.get(sessionId) : undefined;
  if (!session) {
    res.status(404).json({ code: "MATCH_ENDED", error: "Practice session not found or expired." });
    return;
  }

  if (!session.ended && now >= session.deadlineMs) {
    session.status = "timeout";
    session.ended = true;
  }

  res.json({ state: serializePracticeState(session, now) });
});

/** Test-only helper to inspect bounded session pool invariants. */
export function getPracticeSessionPoolSizeForTests(): number {
  return practiceSessions.size;
}

export function clearPracticeSessionsForTests(): void {
  practiceSessions.clear();
}
