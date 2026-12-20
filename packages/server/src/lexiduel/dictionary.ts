import { readFileSync } from "node:fs";
import { mulberry32, LEXIDUEL_DEFAULT_LOCALE } from "@derasarium/shared";

export type LexiDuelWordPack = {
  locale: string;
  wordLength: number;
  alphabet: string;
  source: string;
  targets: readonly string[];
  allowedSet: ReadonlySet<string>;
};

type RawWordPackJson = {
  locale: string;
  wordLength: number;
  alphabet: string;
  source?: string;
  targets: string[];
  allowed: string[];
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
  };
  packCache.set(key, pack);
  return pack;
}

/**
 * Deterministically picks the hidden target word for a match from its server seed.
 * Uses @derasarium/shared's mulberry32 PRNG so both players in the match always share
 * the exact same word without ever transmitting the word to either client.
 */
export function selectSeededTargetWord(seed: number, locale: string = LEXIDUEL_DEFAULT_LOCALE): string {
  const pack = getLexiDuelWordPack(locale);
  const rng = mulberry32(seed >>> 0);
  const index = Math.floor(rng() * pack.targets.length);
  return pack.targets[index]!;
}

export function isValidLexiDuelGuess(word: string, locale: string = LEXIDUEL_DEFAULT_LOCALE): boolean {
  const pack = getLexiDuelWordPack(locale);
  return pack.allowedSet.has(word.trim().toUpperCase());
}

export function getSupportedLexiDuelLocales(): string[] {
  return Object.keys(DICTIONARY_FILES);
}
