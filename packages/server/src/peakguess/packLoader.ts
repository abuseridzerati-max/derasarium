import { readFileSync } from "node:fs";
import {
  mulberry32,
  PEAKGUESS_DEFAULT_LOCALE,
  PEAKGUESS_ROUNDS,
  type PeakGuessCategory,
  type PeakGuessPromptPublic,
  type PeakGuessScoringMode,
} from "@derasarium/shared";

export type PeakGuessCategoryConfig = {
  label: string;
  unit: string;
  scoringMode: PeakGuessScoringMode;
  min: number;
  max: number;
  step: number;
};

export type PeakGuessPromptRecord = {
  id: string;
  category: PeakGuessCategory;
  prompt: string;
  entity: string;
  region: string;
  answer: number;
  wikidataId: string;
};

export type PeakGuessPack = {
  locale: string;
  version: number;
  source: string;
  categories: Readonly<Record<PeakGuessCategory, PeakGuessCategoryConfig>>;
  prompts: readonly PeakGuessPromptRecord[];
  byCategory: Readonly<Record<PeakGuessCategory, readonly PeakGuessPromptRecord[]>>;
};

type RawPackJson = {
  locale: string;
  version: number;
  source?: string;
  categories: Record<PeakGuessCategory, PeakGuessCategoryConfig>;
  prompts: PeakGuessPromptRecord[];
};

const CATEGORIES: readonly PeakGuessCategory[] = ["cities", "mountains", "rivers", "history"];

const PACK_FILES: Readonly<Record<string, URL>> = {
  en: new URL("./packs/en.json", import.meta.url),
};

const packCache = new Map<string, PeakGuessPack>();

function normalizeLocale(_locale?: string): string {
  return PEAKGUESS_DEFAULT_LOCALE;
}

export function getPeakGuessPack(locale: string = PEAKGUESS_DEFAULT_LOCALE): PeakGuessPack {
  const key = normalizeLocale(locale);
  const cached = packCache.get(key);
  if (cached) return cached;

  const raw = JSON.parse(readFileSync(PACK_FILES[key], "utf8")) as RawPackJson;
  const seenIds = new Set<string>();
  const prompts: PeakGuessPromptRecord[] = [];
  const byCategory: Record<PeakGuessCategory, PeakGuessPromptRecord[]> = {
    cities: [],
    mountains: [],
    rivers: [],
    history: [],
  };

  for (const item of raw.prompts) {
    if (!item || typeof item.id !== "string" || seenIds.has(item.id)) continue;
    const catCfg = raw.categories[item.category];
    if (!catCfg) continue;
    if (typeof item.answer !== "number" || !Number.isFinite(item.answer)) continue;
    if (item.answer < catCfg.min || item.answer > catCfg.max) continue;

    seenIds.add(item.id);
    const cleanRecord: PeakGuessPromptRecord = {
      id: item.id,
      category: item.category,
      prompt: String(item.prompt),
      entity: String(item.entity),
      region: String(item.region),
      answer: item.answer,
      wikidataId: String(item.wikidataId ?? ""),
    };
    prompts.push(cleanRecord);
    byCategory[cleanRecord.category].push(cleanRecord);
  }

  if (prompts.length < PEAKGUESS_ROUNDS) {
    throw new Error(`PeakGuess pack '${key}' must contain at least ${PEAKGUESS_ROUNDS} valid prompts.`);
  }

  const pack: PeakGuessPack = {
    locale: key,
    version: Number(raw.version) || 1,
    source: raw.source ?? "Wikidata CC0",
    categories: raw.categories,
    prompts,
    byCategory,
  };
  packCache.set(key, pack);
  return pack;
}

/**
 * Strips the secret `answer` and `wikidataId` so a prompt can be sent safely to clients.
 */
export function toPublicPrompt(
  record: PeakGuessPromptRecord,
  pack: PeakGuessPack,
): PeakGuessPromptPublic {
  const cat = pack.categories[record.category];
  return {
    id: record.id,
    category: record.category,
    categoryLabel: cat.label,
    prompt: record.prompt,
    entity: record.entity,
    region: record.region,
    unit: cat.unit,
    scoringMode: cat.scoringMode,
    min: cat.min,
    max: cat.max,
    step: cat.step,
  };
}

/**
 * Deterministically selects `roundCount` unique prompts from `match.seed` using `mulberry32(seed)`.
 * Balances categories (1 prompt from each of the 4 categories + 1 seeded wild-card),
 * then deterministically shuffles the order so both players receive identical prompts in identical order.
 */
export function selectSeededPrompts(
  seed: number,
  locale: string = PEAKGUESS_DEFAULT_LOCALE,
  roundCount: number = PEAKGUESS_ROUNDS,
): PeakGuessPromptRecord[] {
  const pack = getPeakGuessPack(locale);
  const rng = mulberry32(seed >>> 0);
  const chosen: PeakGuessPromptRecord[] = [];
  const chosenIds = new Set<string>();

  // Step 1: One seeded pick from each category that has available prompts
  const catOrder = [...CATEGORIES];
  for (let i = catOrder.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    [catOrder[i], catOrder[j]] = [catOrder[j]!, catOrder[i]!];
  }

  for (const cat of catOrder) {
    if (chosen.length >= roundCount) break;
    const pool = pack.byCategory[cat];
    if (!pool || pool.length === 0) continue;
    const idx = Math.floor(rng() * pool.length);
    const pick = pool[idx]!;
    chosen.push(pick);
    chosenIds.add(pick.id);
  }

  // Step 2: Fill remaining slot(s) from the remaining global pool without duplicates
  if (chosen.length < roundCount) {
    const remaining = pack.prompts.filter((p) => !chosenIds.has(p.id));
    while (chosen.length < roundCount && remaining.length > 0) {
      const idx = Math.floor(rng() * remaining.length);
      const [pick] = remaining.splice(idx, 1);
      if (pick) {
        chosen.push(pick);
        chosenIds.add(pick.id);
      }
    }
  }

  // Step 3: Deterministic Fisher-Yates shuffle of final round sequence
  for (let i = chosen.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    [chosen[i], chosen[j]] = [chosen[j]!, chosen[i]!];
  }

  return chosen;
}

export function getSupportedPeakGuessLocales(): string[] {
  return Object.keys(PACK_FILES);
}
