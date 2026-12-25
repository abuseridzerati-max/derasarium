import { randomUUID } from "node:crypto";
import { Router, type Response } from "express";
import {
  LEXIDUEL_DEFAULT_LOCALE,
  LEXIDUEL_DURATION_MS,
  LEXIDUEL_MAX_GUESSES,
  type LexiDuelGuessRow,
  type LexiDuelPlayerStatus,
  type LexiDuelPracticeMode,
  type LexiDuelPracticeState,
} from "@derasarium/shared";
import {
  getLexiDuelDailyDate,
  getLexiDuelWordPack,
  getWordDefinition,
  selectDailyTargetWord,
  selectPracticeTargetWord,
} from "../lexiduel/dictionary";
import { computeUniqueLetterScore, evaluateLexiDuelGuess } from "../lexiduel/engine";
import { createRateLimiterMiddleware } from "../utils/rateLimiter";

export const PRACTICE_SESSION_TTL_MS = 15 * 60_000;
export const MAX_PRACTICE_SESSIONS = 2_000;

type PracticeSession = {
  id: string;
  locale: string;
  mode: LexiDuelPracticeMode;
  dailyDate?: string;
  dailyKey?: string;
  wordLength: number;
  maxGuesses: number;
  durationMs: number;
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
const dailySessions = new Map<string, string>();

function removeSession(session: PracticeSession): void {
  practiceSessions.delete(session.id);
  if (session.dailyKey) dailySessions.delete(session.dailyKey);
}

function sweepExpiredPracticeSessions(now: number): void {
  const today = getLexiDuelDailyDate(now);
  for (const session of practiceSessions.values()) {
    const expired = session.mode === "daily"
      ? session.dailyDate !== today
      : now - session.lastTouchedAtMs >= PRACTICE_SESSION_TTL_MS;
    if (expired) removeSession(session);
  }
}

function evictOldestIfAtCap(): void {
  const oldest = practiceSessions.values().next().value;
  if (practiceSessions.size >= MAX_PRACTICE_SESSIONS && oldest) removeSession(oldest);
}

setInterval(() => sweepExpiredPracticeSessions(Date.now()), 5 * 60_000).unref();

function touchSession(session: PracticeSession, now: number): void {
  practiceSessions.delete(session.id);
  session.lastTouchedAtMs = now;
  practiceSessions.set(session.id, session);
}

function serializePracticeState(session: PracticeSession, now: number): LexiDuelPracticeState {
  const remainingMs = session.mode === "classic" && !session.ended
    ? Math.max(0, session.deadlineMs - now)
    : 0;
  return {
    sessionId: session.id,
    locale: session.locale,
    mode: session.mode,
    ...(session.dailyDate ? { dailyDate: session.dailyDate } : {}),
    wordLength: session.wordLength,
    maxGuesses: session.maxGuesses,
    durationMs: session.durationMs,
    remainingMs,
    guesses: session.guesses,
    status: session.status,
    solveTimeMs: session.solveTimeMs,
    letterScore: session.letterScore,
    ended: session.ended,
    ...(session.ended ? {
      solutionWord: session.targetWord,
      solutionDefinition: getWordDefinition(session.targetWord),
    } : {}),
  };
}

function readSession(sessionId: unknown, now: number, res: Response): PracticeSession | undefined {
  sweepExpiredPracticeSessions(now);
  if (typeof sessionId !== "string" || !sessionId.trim()) {
    res.status(400).json({ code: "INVALID_PAYLOAD", error: "Missing practice session ID." });
    return;
  }

  const session = practiceSessions.get(sessionId.trim());
  if (!session) {
    res.status(404).json({ code: "MATCH_ENDED", error: "Practice session expired. Choose a mode to continue." });
    return;
  }

  touchSession(session, now);
  if (!session.ended && session.mode === "classic" && now >= session.deadlineMs) {
    session.status = "timeout";
    session.ended = true;
  }
  return session;
}

function appendGuess(session: PracticeSession, guess: string, elapsedMs: number): void {
  session.guesses.push({
    guess,
    feedback: evaluateLexiDuelGuess(guess, session.targetWord),
    submittedAtMs: elapsedMs,
  });
  session.letterScore = computeUniqueLetterScore(session.guesses);
  if (guess === session.targetWord) {
    session.status = "solved";
    session.solveTimeMs = elapsedMs;
    session.ended = true;
  } else if (session.guesses.length >= session.maxGuesses) {
    session.status = "exhausted";
    session.ended = true;
  }
}

function normalizeWordList(raw: unknown, limit: number): string[] {
  if (!Array.isArray(raw)) return [];
  return [...new Set(raw.slice(0, limit).flatMap((word: unknown) =>
    typeof word === "string" && /^[A-Z]{5}$/i.test(word) ? [word.toUpperCase()] : [],
  ))];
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
lexiduelRouter.use((_req, res, next) => {
  res.setHeader("Cache-Control", "no-store");
  next();
});

lexiduelRouter.post("/practice/start", practiceStartLimiter, (req, res) => {
  const now = Date.now();
  sweepExpiredPracticeSessions(now);

  const mode: unknown = req.body?.mode ?? "classic";
  if (mode !== "free" && mode !== "classic" && mode !== "daily") {
    res.status(400).json({ code: "INVALID_PAYLOAD", error: "Unknown practice mode." });
    return;
  }
  const pack = getLexiDuelWordPack(LEXIDUEL_DEFAULT_LOCALE);
  let dailyDate: string | undefined;
  let dailyKey: string | undefined;
  if (mode === "daily") {
    const key: unknown = req.body?.dailyKey;
    if (typeof key !== "string" || !/^[0-9a-f]{32}$/i.test(key)) {
      res.status(400).json({ code: "INVALID_PAYLOAD", error: "Missing daily practice key." });
      return;
    }
    dailyDate = getLexiDuelDailyDate(now);
    dailyKey = dailyDate + "/" + key.toLowerCase();
    const existingId = dailySessions.get(dailyKey);
    const existing = existingId ? practiceSessions.get(existingId) : undefined;
    if (existing) {
      touchSession(existing, now);
      res.json({ state: serializePracticeState(existing, now) });
      return;
    }
  }

  evictOldestIfAtCap();
  const durationMs = mode === "classic" ? LEXIDUEL_DURATION_MS : 0;
  const dailyTarget = selectDailyTargetWord(now, pack.locale);
  const targetWord = mode === "daily"
    ? dailyTarget
    : selectPracticeTargetWord(pack.locale, [dailyTarget, ...normalizeWordList(req.body?.recentWords, 50)]);
  const session: PracticeSession = {
    id: randomUUID(),
    locale: pack.locale,
    mode,
    dailyDate,
    dailyKey,
    wordLength: pack.wordLength,
    maxGuesses: LEXIDUEL_MAX_GUESSES,
    durationMs,
    targetWord,
    startedAtMs: now,
    deadlineMs: now + durationMs,
    lastTouchedAtMs: now,
    guesses: [],
    status: "playing",
    solveTimeMs: null,
    letterScore: 0,
    ended: false,
  };

  if (dailyDate && dailyDate === req.body?.resumeDate) {
    for (const guess of normalizeWordList(req.body?.resumeGuesses, LEXIDUEL_MAX_GUESSES)) {
      if (session.ended) break;
      if (pack.allowedSet.has(guess)) appendGuess(session, guess, 0);
    }
  }
  practiceSessions.set(session.id, session);
  if (dailyKey) dailySessions.set(dailyKey, session.id);
  res.json({ state: serializePracticeState(session, now) });
});

lexiduelRouter.post("/practice/guess", practiceGuessLimiter, (req, res) => {
  const now = Date.now();
  const session = readSession(req.body?.sessionId, now, res);
  if (!session) return;

  if (session.status === "timeout") {
    res.json({ state: serializePracticeState(session, now) });
    return;
  }
  if (session.ended) {
    res.status(409).json({
      code: "ALREADY_FINISHED",
      error: "This practice round has already ended.",
      state: serializePracticeState(session, now),
    });
    return;
  }

  const pack = getLexiDuelWordPack(session.locale);
  const normalized = typeof req.body?.guess === "string" ? req.body.guess.trim().toUpperCase() : "";
  if (Array.from(normalized).length !== pack.wordLength) {
    res.status(400).json({ code: "INVALID_LENGTH", error: `Guess must be ${pack.wordLength} letters.` });
    return;
  }
  if (!/^[A-Z]+$/.test(normalized)) {
    res.status(400).json({ code: "INVALID_CHARACTERS", error: "Use letters A through Z." });
    return;
  }
  if (!pack.allowedSet.has(normalized)) {
    res.status(400).json({ code: "NOT_IN_DICTIONARY", error: "Not in word list." });
    return;
  }
  if (session.guesses.some((row) => row.guess === normalized)) {
    res.status(409).json({
      code: "DUPLICATE_GUESS",
      error: "You already tried that word.",
      state: serializePracticeState(session, now),
    });
    return;
  }

  appendGuess(session, normalized, Math.max(0, now - session.startedAtMs));
  res.json({ state: serializePracticeState(session, now) });
});

lexiduelRouter.post("/practice/timeout", practiceGuessLimiter, (req, res) => {
  const now = Date.now();
  const session = readSession(req.body?.sessionId, now, res);
  if (session) res.json({ state: serializePracticeState(session, now) });
});

export function getPracticeSessionPoolSizeForTests(): number {
  return practiceSessions.size;
}

export function clearPracticeSessionsForTests(): void {
  practiceSessions.clear();
  dailySessions.clear();
}
