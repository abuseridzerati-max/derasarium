import { randomInt, randomUUID } from "node:crypto";
import { Router } from "express";
import {
  PEAKGUESS_DEFAULT_LOCALE,
  PEAKGUESS_ROUND_MS,
  PEAKGUESS_ROUNDS,
  type PeakGuessPhase,
  type PeakGuessPracticeRoundResult,
  type PeakGuessPracticeState,
} from "@derasarium/shared";
import { computeSummitAltitude, scorePeakGuessRound } from "../peakguess/engine";
import {
  getPeakGuessPack,
  selectSeededPrompts,
  toPublicPrompt,
  type PeakGuessPack,
  type PeakGuessPromptRecord,
} from "../peakguess/packLoader";
import { createRateLimiterMiddleware } from "../utils/rateLimiter";

export const PEAKGUESS_PRACTICE_TTL_MS = 15 * 60_000; // 15 minutes
export const PEAKGUESS_MAX_PRACTICE_SESSIONS = 2_000;

type PracticeSession = {
  id: string;
  pack: PeakGuessPack;
  prompts: PeakGuessPromptRecord[];
  totalRounds: number;
  roundDurationMs: number;
  phase: PeakGuessPhase;
  roundIndex: number;
  roundStartedAtMs: number;
  roundDeadlineMs: number;
  lastTouchedAtMs: number;
  roundPoints: number[];
  totalScore: number;
  totalResponseMs: number;
  altitudeMeters: number;
  lastReveal: PeakGuessPracticeRoundResult | null;
  completedRounds: PeakGuessPracticeRoundResult[];
  ended: boolean;
};

const practiceSessions = new Map<string, PracticeSession>();

function sweepExpired(now: number): void {
  for (const [id, session] of practiceSessions) {
    if (now - session.lastTouchedAtMs >= PEAKGUESS_PRACTICE_TTL_MS) {
      practiceSessions.delete(id);
    }
  }
}

function evictIfAtCap(now: number): void {
  sweepExpired(now);
  while (practiceSessions.size >= PEAKGUESS_MAX_PRACTICE_SESSIONS) {
    const oldest = practiceSessions.keys().next().value;
    if (oldest === undefined) break;
    practiceSessions.delete(oldest);
  }
}

const sweepTimer = setInterval(() => {
  sweepExpired(Date.now());
}, 5 * 60_000);
if (typeof sweepTimer === "object" && sweepTimer !== null && "unref" in sweepTimer) {
  (sweepTimer as { unref: () => void }).unref();
}

function serializePracticeState(session: PracticeSession, now: number): PeakGuessPracticeState {
  const currentRecord = session.prompts[Math.min(session.roundIndex, session.prompts.length - 1)]!;
  const remainingMs =
    session.phase === "guessing" ? Math.max(0, session.roundDeadlineMs - now) : 0;

  return {
    sessionId: session.id,
    locale: session.pack.locale,
    totalRounds: session.totalRounds,
    roundDurationMs: session.roundDurationMs,
    phase: session.phase,
    roundIndex: session.roundIndex,
    remainingMs,
    // Security: strictly sanitized prompt (no answer field during guessing)
    currentPrompt: toPublicPrompt(currentRecord, session.pack),
    totalScore: session.totalScore,
    totalResponseMs: session.totalResponseMs,
    altitudeMeters: session.altitudeMeters,
    lastReveal: session.phase === "guessing" ? null : session.lastReveal,
    completedRounds: session.completedRounds,
    ended: session.ended,
  };
}

function lockPracticeRound(session: PracticeSession, guess: number | null, now: number): void {
  const prompt = session.prompts[session.roundIndex]!;
  const catCfg = session.pack.categories[prompt.category];
  const responseTimeMs =
    guess === null
      ? session.roundDurationMs
      : Math.max(0, Math.min(session.roundDurationMs, now - session.roundStartedAtMs));

  const scored = scorePeakGuessRound(guess, prompt.answer, catCfg.scoringMode);
  session.roundPoints.push(scored.points);
  session.totalScore += scored.points;
  session.totalResponseMs += responseTimeMs;
  session.altitudeMeters = computeSummitAltitude(session.roundPoints);

  const result: PeakGuessPracticeRoundResult = {
    roundIndex: session.roundIndex,
    prompt: toPublicPrompt(prompt, session.pack),
    trueAnswer: prompt.answer,
    guess,
    points: scored.points,
    responseTimeMs,
    delta: scored.delta,
    pctError: scored.pctError,
  };

  session.completedRounds.push(result);
  session.lastReveal = result;
  if (session.roundIndex + 1 >= session.totalRounds) {
    session.phase = "ended";
    session.ended = true;
  } else {
    session.phase = "reveal";
  }
}

const practiceStartLimiter = createRateLimiterMiddleware({
  windowMs: 60_000,
  maxRequests: 30,
  message: "Too many PeakGuess practice rounds started. Please wait a moment.",
});

const practiceActionLimiter = createRateLimiterMiddleware({
  windowMs: 60_000,
  maxRequests: 120,
  message: "Too many estimate attempts. Please slow down.",
});

export const peakguessRouter = Router();

peakguessRouter.post("/practice/start", practiceStartLimiter, (_req, res) => {
  res.setHeader("Cache-Control", "no-store");
  const now = Date.now();
  evictIfAtCap(now);

  const pack = getPeakGuessPack(PEAKGUESS_DEFAULT_LOCALE);
  const seed = randomInt(0x7fffffff);
  const prompts = selectSeededPrompts(seed, pack.locale, PEAKGUESS_ROUNDS);

  const session: PracticeSession = {
    id: randomUUID(),
    pack,
    prompts,
    totalRounds: prompts.length,
    roundDurationMs: PEAKGUESS_ROUND_MS,
    phase: "guessing",
    roundIndex: 0,
    roundStartedAtMs: now,
    roundDeadlineMs: now + PEAKGUESS_ROUND_MS,
    lastTouchedAtMs: now,
    roundPoints: [],
    totalScore: 0,
    totalResponseMs: 0,
    altitudeMeters: 0,
    lastReveal: null,
    completedRounds: [],
    ended: false,
  };

  practiceSessions.set(session.id, session);
  res.json({ state: serializePracticeState(session, now) });
});

peakguessRouter.post("/practice/guess", practiceActionLimiter, (req, res) => {
  res.setHeader("Cache-Control", "no-store");
  const now = Date.now();
  sweepExpired(now);

  const sessionId: string = typeof req.body?.sessionId === "string" ? req.body.sessionId.trim() : "";
  const rawGuess = req.body?.guess;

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

  if (session.ended || session.phase !== "guessing") {
    res.status(409).json({
      code: "ROUND_NOT_ACCEPTING",
      error: "Current round is already locked.",
      state: serializePracticeState(session, now),
    });
    return;
  }

  if (now >= session.roundDeadlineMs) {
    lockPracticeRound(session, null, now);
    res.json({ state: serializePracticeState(session, now) });
    return;
  }

  const guessNum = typeof rawGuess === "number" ? rawGuess : Number(rawGuess);
  const prompt = session.prompts[session.roundIndex]!;
  const catCfg = session.pack.categories[prompt.category];

  if (!Number.isFinite(guessNum) || guessNum < catCfg.min || guessNum > catCfg.max) {
    res.status(400).json({
      code: "INVALID_GUESS",
      error: `Estimate must be between ${catCfg.min.toLocaleString()} and ${catCfg.max.toLocaleString()}.`,
    });
    return;
  }

  lockPracticeRound(session, Math.round(guessNum), now);
  res.json({ state: serializePracticeState(session, now) });
});

peakguessRouter.post("/practice/next", practiceActionLimiter, (req, res) => {
  res.setHeader("Cache-Control", "no-store");
  const now = Date.now();
  sweepExpired(now);

  const sessionId: string = typeof req.body?.sessionId === "string" ? req.body.sessionId.trim() : "";
  const session = sessionId ? practiceSessions.get(sessionId) : undefined;
  if (!session) {
    res.status(404).json({ code: "MATCH_ENDED", error: "Practice session not found or expired." });
    return;
  }

  practiceSessions.delete(session.id);
  session.lastTouchedAtMs = now;
  practiceSessions.set(session.id, session);

  if (session.phase === "reveal" && session.roundIndex + 1 < session.totalRounds) {
    session.roundIndex += 1;
    session.phase = "guessing";
    session.lastReveal = null;
    session.roundStartedAtMs = now;
    session.roundDeadlineMs = now + session.roundDurationMs;
  }

  res.json({ state: serializePracticeState(session, now) });
});

peakguessRouter.post("/practice/timeout", practiceActionLimiter, (req, res) => {
  res.setHeader("Cache-Control", "no-store");
  const now = Date.now();
  sweepExpired(now);

  const sessionId: string = typeof req.body?.sessionId === "string" ? req.body.sessionId.trim() : "";
  const session = sessionId ? practiceSessions.get(sessionId) : undefined;
  if (!session) {
    res.status(404).json({ code: "MATCH_ENDED", error: "Practice session not found or expired." });
    return;
  }

  if (session.phase === "guessing" && now >= session.roundDeadlineMs) {
    lockPracticeRound(session, null, now);
  }

  res.json({ state: serializePracticeState(session, now) });
});

export function getPeakGuessPracticePoolSizeForTests(): number {
  return practiceSessions.size;
}

export function clearPeakGuessPracticeSessionsForTests(): void {
  practiceSessions.clear();
}
