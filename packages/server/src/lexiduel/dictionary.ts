import { randomInt } from "node:crypto";
import { readFileSync } from "node:fs";
import { mulberry32, LEXIDUEL_DEFAULT_LOCALE } from "@derasarium/shared";

export type LexiDuelWordDifficulty = "common" | "standard" | "challenge";

export type LexiDuelWordPack = {
  locale: string;
  wordLength: number;
  alphabet: string;
  source: string;
  targets: readonly string[];
  allowedSet: ReadonlySet<string>;
  tournamentTargets: readonly string[];
  dailyTargets: readonly string[];
  difficulty: ReadonlyMap<string, LexiDuelWordDifficulty>;
  definitions: ReadonlyMap<string, string>;
};

type RawWordPackJson = {
  locale: string;
  wordLength: number;
  alphabet: string;
  source?: string;
  targets: string[];
  allowed: string[];
  tournamentTargets: string[];
  dailyTargets: string[];
  difficulty: Record<LexiDuelWordDifficulty, string[]>;
  definitions: Record<string, string>;
};

const DICTIONARY_FILES: Readonly<Record<string, URL>> = {
  en: new URL("./dictionaries/en.json", import.meta.url),
};

const packCache = new Map<string, LexiDuelWordPack>();

function normalizeLocale(_locale?: string): string {
  return LEXIDUEL_DEFAULT_LOCALE;
}

export function getLexiDuelWordPack(locale: string = LEXIDUEL_DEFAULT_LOCALE): LexiDuelWordPack {
  const key = normalizeLocale(locale);
  const cached = packCache.get(key);
  if (cached) return cached;

  const fileUrl = DICTIONARY_FILES[key];
  const raw = JSON.parse(readFileSync(fileUrl, "utf8")) as RawWordPackJson;

  const wordLength = Number(raw.wordLength) || 5;
  const alphabet = String(raw.alphabet || "ABCDEFGHIJKLMNOPQRSTUVWXYZ");
  const alphabetSet = new Set(Array.from(alphabet));

  const isValidWord = (w: string): boolean => {
    if (w.length !== wordLength) return false;
    for (const ch of w) {
      if (!alphabetSet.has(ch)) return false;
    }
    return true;
  };

  const targetSet = new Set<string>();
  for (const w of raw.targets) {
    const normalized = String(w).trim().toUpperCase();
    if (isValidWord(normalized)) {
      targetSet.add(normalized);
    }
  }

  const allowedSet = new Set<string>(targetSet);
  for (const w of raw.allowed) {
    const normalized = String(w).trim().toUpperCase();
    if (isValidWord(normalized)) {
      allowedSet.add(normalized);
    }
  }

  const targets = Array.from(targetSet);
  if (targets.length === 0) {
    throw new Error(`LexiDuel word pack '${key}' contains no valid target words.`);
  }

  const pack: LexiDuelWordPack = {
    locale: key,
    wordLength,
    alphabet,
    source: raw.source ?? "public-domain",
    targets,
    allowedSet,
    tournamentTargets: raw.tournamentTargets,
    dailyTargets: raw.dailyTargets,
    difficulty: new Map(
      Object.entries(raw.difficulty).flatMap(([level, words]) =>
        words.map((word): [string, LexiDuelWordDifficulty] => [word, level as LexiDuelWordDifficulty]),
      ),
    ),
    definitions: new Map(Object.entries(raw.definitions)),
  };
  packCache.set(key, pack);
  return pack;
}

/** Deterministic selection for checks and reproducible fixtures. */
export function selectSeededTargetWord(seed: number, locale: string = LEXIDUEL_DEFAULT_LOCALE): string {
  const pack = getLexiDuelWordPack(locale);
  const rng = mulberry32(seed >>> 0);
  const index = Math.floor(rng() * pack.targets.length);
  return pack.targets[index]!;
}

function selectRandomTarget(targets: readonly string[], exclude: readonly string[]): string {
  const excluded = new Set(exclude.map((word) => word.toUpperCase()));
  const freshTargets = targets.filter((word) => !excluded.has(word));
  const pool = freshTargets.length > 0 ? freshTargets : targets;
  return pool[randomInt(pool.length)]!;
}

export function selectPrivateTargetWord(locale: string, exclude: readonly string[]): string {
  return selectRandomTarget(getLexiDuelWordPack(locale).tournamentTargets, exclude);
}

export function selectPracticeTargetWord(locale: string, exclude: readonly string[]): string {
  return selectRandomTarget(getLexiDuelWordPack(locale).targets, exclude);
}

const DAY_MS = 86_400_000;
const DAILY_EPOCH_MS = Date.UTC(2025, 0, 1);

export function getLexiDuelDailyDate(now: number): string {
  return new Date(now).toISOString().slice(0, 10);
}

/** The committed daily pool order is part of the UTC puzzle schedule. */
export function selectDailyTargetWord(now: number, locale: string = LEXIDUEL_DEFAULT_LOCALE): string {
  const { dailyTargets } = getLexiDuelWordPack(locale);
  const day = Math.floor((now - DAILY_EPOCH_MS) / DAY_MS);
  const index = ((day % dailyTargets.length) + dailyTargets.length) % dailyTargets.length;
  return dailyTargets[index]!;
}

export function getWordDefinition(word: string): string {
  return getLexiDuelWordPack().definitions.get(word.trim().toUpperCase()) ?? "";
}

export function isValidLexiDuelGuess(word: string, locale: string = LEXIDUEL_DEFAULT_LOCALE): boolean {
  const pack = getLexiDuelWordPack(locale);
  return pack.allowedSet.has(word.trim().toUpperCase());
}

export function getSupportedLexiDuelLocales(): string[] {
  return Object.keys(DICTIONARY_FILES);
}
