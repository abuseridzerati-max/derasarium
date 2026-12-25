import { MEMORY_HEIST_FRIEND_ROUND_COUNTS, MEMORY_HEIST_ROUNDS, GAME_MANIFEST_MAP } from "./games";

export const MAX_FRIEND_COIN_STAKE = 10_000;

export type FriendMatchRules = {
  allowRematch: boolean;
  timeControlSec?: number;
  incrementSec?: number;
  durationSec?: number;
  maxGuesses?: number;
  rounds?: number;
  roundDurationSec?: number;
  forfeitGraceSec?: number;
};

export type FriendMatchRuleFieldKey =
  | "timeControlSec"
  | "incrementSec"
  | "durationSec"
  | "maxGuesses"
  | "rounds"
  | "roundDurationSec"
  | "forfeitGraceSec";

export type FriendMatchRuleFieldConfig = {
  key: FriendMatchRuleFieldKey;
  label: string;
  options: Array<{ value: number; label: string }>;
};

export type FriendMatchRuleCategory =
  | "turn-board"
  | "connect-4"
  | "lexiduel"
  | "peakguess"
  | "penalty-clash"
  | "memory-heist"
  | "arcade";

export type FriendMatchRuleConfig = {
  gameId: string;
  category: FriendMatchRuleCategory;
  fields: FriendMatchRuleFieldConfig[];
  defaults: FriendMatchRules;
};

const TURN_BOARD_TIME_OPTIONS = [
  { value: 60, label: "1 min" },
  { value: 180, label: "3 min" },
  { value: 300, label: "5 min" },
  { value: 600, label: "10 min" },
];

const CONNECT4_TIME_OPTIONS = [
  { value: 30, label: "30 sec" },
  { value: 60, label: "1 min" },
  { value: 180, label: "3 min" },
  { value: 300, label: "5 min" },
];

const INCREMENT_OPTIONS = [
  { value: 0, label: "+0s" },
  { value: 2, label: "+2s" },
  { value: 5, label: "+5s" },
];

const LEXIDUEL_DURATION_OPTIONS = [
  { value: 90, label: "90 sec" },
  { value: 180, label: "3 min" },
  { value: 300, label: "5 min" },
];

const LEXIDUEL_GUESSES_OPTIONS = [
  { value: 5, label: "5 Guesses" },
  { value: 6, label: "6 Guesses" },
  { value: 8, label: "8 Guesses" },
];

const PEAKGUESS_ROUNDS_OPTIONS = [
  { value: 3, label: "3 Rounds" },
  { value: 5, label: "5 Rounds" },
  { value: 7, label: "7 Rounds" },
];

const PEAKGUESS_ROUND_TIME_OPTIONS = [
  { value: 10, label: "10s / Round" },
  { value: 15, label: "15s / Round" },
  { value: 25, label: "25s / Round" },
];

const PENALTY_CLASH_ROUNDS_OPTIONS = [
  { value: 3, label: "3 Kicks" },
  { value: 5, label: "5 Kicks" },
  { value: 7, label: "7 Kicks" },
];

const PENALTY_CLASH_PREP_OPTIONS = [
  { value: 8, label: "8s / Kick" },
  { value: 10, label: "10s / Kick" },
  { value: 15, label: "15s / Kick" },
];

const MEMORY_HEIST_ROUNDS_OPTIONS = MEMORY_HEIST_FRIEND_ROUND_COUNTS.map(value => ({
  value, label: value + " Rounds",
}));

const MEMORY_HEIST_ANSWER_OPTIONS = [
  { value: 10, label: "10s / Answer" },
  { value: 12, label: "12s / Answer" },
  { value: 18, label: "18s / Answer" },
];

const ARCADE_FORFEIT_OPTIONS = [
  { value: 60, label: "60s" },
  { value: 120, label: "120s" },
  { value: 180, label: "180s" },
];

function resolveCategory(gameId: string): FriendMatchRuleCategory {
  if (gameId === "blitz-chess" || gameId === "checkers") return "turn-board";
  if (gameId === "connect-4") return "connect-4";
  if (gameId === "lexiduel") return "lexiduel";
  if (gameId === "peakguess") return "peakguess";
  if (gameId === "penalty-clash") return "penalty-clash";
  if (gameId === "memory-heist") return "memory-heist";
  return "arcade";
}

export function getFriendMatchRuleConfig(gameId: string): FriendMatchRuleConfig {
  const category = resolveCategory(gameId);
  switch (category) {
    case "turn-board":
      return {
        gameId,
        category,
        fields: [
          { key: "timeControlSec", label: "Time Control", options: TURN_BOARD_TIME_OPTIONS },
          { key: "incrementSec", label: "Move Increment", options: gameId === "checkers" ? [...INCREMENT_OPTIONS, { value: 1, label: "+1s" }].sort((a,b) => a.value-b.value) : INCREMENT_OPTIONS },
        ],
        defaults: { timeControlSec: 180, incrementSec: gameId === "checkers" ? 1 : 0, allowRematch: true },
      };
    case "connect-4":
      return {
        gameId,
        category,
        fields: [
          { key: "timeControlSec", label: "Time Control", options: CONNECT4_TIME_OPTIONS },
          { key: "incrementSec", label: "Move Increment", options: INCREMENT_OPTIONS },
        ],
        defaults: { timeControlSec: 60, incrementSec: 0, allowRematch: true },
      };
    case "lexiduel":
      return {
        gameId,
        category,
        fields: [
          { key: "durationSec", label: "Match Time", options: LEXIDUEL_DURATION_OPTIONS },
          { key: "maxGuesses", label: "Max Guesses", options: LEXIDUEL_GUESSES_OPTIONS },
        ],
        defaults: { durationSec: 180, maxGuesses: 6, allowRematch: true },
      };
    case "peakguess":
      return {
        gameId,
        category,
        fields: [
          { key: "rounds", label: "Rounds", options: PEAKGUESS_ROUNDS_OPTIONS },
          { key: "roundDurationSec", label: "Round Timer", options: PEAKGUESS_ROUND_TIME_OPTIONS },
        ],
        defaults: { rounds: 5, roundDurationSec: 15, allowRematch: true },
      };
    case "penalty-clash":
      return {
        gameId,
        category,
        fields: [
          { key: "rounds", label: "Kicks Each", options: PENALTY_CLASH_ROUNDS_OPTIONS },
          { key: "roundDurationSec", label: "Kick Timer", options: PENALTY_CLASH_PREP_OPTIONS },
        ],
        defaults: { rounds: 5, roundDurationSec: 10, allowRematch: true },
      };
    case "memory-heist":
      return {
        gameId,
        category,
        fields: [
          { key: "rounds", label: "Rounds", options: MEMORY_HEIST_ROUNDS_OPTIONS },
          { key: "roundDurationSec", label: "Answer Timer", options: MEMORY_HEIST_ANSWER_OPTIONS },
        ],
        defaults: { rounds: MEMORY_HEIST_ROUNDS, roundDurationSec: 12, allowRematch: true },
      };
    case "arcade":
    default:
      if (gameId === "2048-blitz" || gameId === "neon-snake") {
        return {
          gameId, category: "arcade",
          fields: [{ key: "durationSec", label: "Duel length", options: ARCADE_FORFEIT_OPTIONS }],
          defaults: { durationSec: 120, allowRematch: true },
        };
      }
      if(gameId==="stack-tower")return {gameId,category:"arcade",fields:[{key:"durationSec",label:"Duel length",options:[60,90,120].map(value=>({value,label:value+"s"}))}],defaults:{durationSec:90,allowRematch:true}};
      return {
        gameId,
        category: "arcade",
        fields: [
          { key: "forfeitGraceSec", label: gameId === "prism-drop" ? "Finish limit after first top-out (2 min total max)" : "Finish Time Limit", options: ARCADE_FORFEIT_OPTIONS },
        ],
        defaults: { forfeitGraceSec: 120, allowRematch: true },
      };
  }
}

export function getDefaultFriendMatchRules(gameId: string): FriendMatchRules {
  return { ...getFriendMatchRuleConfig(gameId).defaults };
}

export function validateFriendMatchRules(
  gameId: string,
  raw: unknown,
): { ok: true; rules: FriendMatchRules } | { ok: false; error: string } {
  if (!Object.prototype.hasOwnProperty.call(GAME_MANIFEST_MAP, gameId)) {
    return { ok: false, error: "Unknown game for friend match rules." };
  }

  const config = getFriendMatchRuleConfig(gameId);
  if (raw === undefined || raw === null) {
    return { ok: true, rules: { ...config.defaults } };
  }
  if (typeof raw !== "object" || Array.isArray(raw)) {
    return { ok: false, error: "Custom match rules must be an object." };
  }

  const input = raw as Record<string, unknown>;
  const normalized: FriendMatchRules = { ...config.defaults };

  if (input.allowRematch !== undefined) {
    if (typeof input.allowRematch !== "boolean") {
      return { ok: false, error: "allowRematch must be a boolean." };
    }
    normalized.allowRematch = input.allowRematch;
  }

  for (const field of config.fields) {
    const val = input[field.key];
    if (val === undefined) continue;
    const allowed = field.options.some((opt) => opt.value === val);
    if (typeof val !== "number" || !Number.isInteger(val) || !allowed) {
      return { ok: false, error: `Invalid value for ${field.label}.` };
    }
    normalized[field.key] = val;
  }

  return { ok: true, rules: normalized };
}

export function validateFriendMatchStake(
  rawStake: unknown,
  opts: { isGuest: boolean; currency?: unknown },
): { ok: true; stake: number; currency: "COINS" } | { ok: false; code: string; error: string } {
  if (opts.currency !== undefined && opts.currency !== "COINS") {
    return {
      ok: false,
      code: "INVALID_CURRENCY",
      error: "Friend matches only support virtual COINS.",
    };
  }

  const stake = rawStake === undefined || rawStake === null ? 0 : rawStake;
  if (typeof stake !== "number" || !Number.isSafeInteger(stake) || stake < 0 || stake > MAX_FRIEND_COIN_STAKE) {
    return {
      ok: false,
      code: "INVALID_STAKE",
      error: `Coins stake must be a whole number between 0 and ${MAX_FRIEND_COIN_STAKE.toLocaleString()}.`,
    };
  }

  if (opts.isGuest && stake > 0) {
    return {
      ok: false,
      code: "GUEST_CANNOT_WAGER",
      error: "Guests cannot wager COINS. Sign up free to play with Coins.",
    };
  }

  return { ok: true, stake, currency: "COINS" };
}

export function areFriendMatchRulesEqual(a: FriendMatchRules, b: FriendMatchRules): boolean {
  return (
    a.allowRematch === b.allowRematch &&
    a.timeControlSec === b.timeControlSec &&
    a.incrementSec === b.incrementSec &&
    a.durationSec === b.durationSec &&
    a.maxGuesses === b.maxGuesses &&
    a.rounds === b.rounds &&
    a.roundDurationSec === b.roundDurationSec &&
    a.forfeitGraceSec === b.forfeitGraceSec
  );
}

export function formatFriendMatchRulesSummary(gameId: string, rules: FriendMatchRules): string[] {
  const config = getFriendMatchRuleConfig(gameId);
  const merged: FriendMatchRules = { ...config.defaults, ...rules };
  const badges: string[] = [];

  if (config.category === "turn-board" || config.category === "connect-4") {
    const sec = merged.timeControlSec ?? config.defaults.timeControlSec ?? 180;
    const inc = merged.incrementSec ?? config.defaults.incrementSec ?? 0;
    const baseLabel = sec >= 60 && sec % 60 === 0 ? `${sec / 60}` : `${sec}s`;
    badges.push(`${baseLabel}+${inc}`);
  } else if (config.category === "lexiduel") {
    const dur = merged.durationSec ?? config.defaults.durationSec ?? 180;
    const guesses = merged.maxGuesses ?? config.defaults.maxGuesses ?? 6;
    badges.push(dur >= 60 && dur % 60 === 0 ? `${dur / 60} min` : `${dur}s`);
    badges.push(`${guesses} Guesses`);
  } else if (config.category === "peakguess") {
    const rounds = merged.rounds ?? config.defaults.rounds ?? 5;
    const roundSec = merged.roundDurationSec ?? config.defaults.roundDurationSec ?? 15;
    badges.push(`${rounds} Rounds`);
    badges.push(`${roundSec}s / Round`);
  } else if (config.category === "penalty-clash") {
    const kicks = merged.rounds ?? config.defaults.rounds ?? 5;
    const prepSec = merged.roundDurationSec ?? config.defaults.roundDurationSec ?? 10;
    badges.push(`${kicks} Kicks`);
    badges.push(`${prepSec}s / Kick`);
  } else if (config.category === "memory-heist") {
    const rounds = merged.rounds ?? config.defaults.rounds ?? MEMORY_HEIST_ROUNDS;
    const answerSec = merged.roundDurationSec ?? config.defaults.roundDurationSec ?? 12;
    badges.push(`${rounds} Rounds`);
    badges.push(`${answerSec}s / Answer`);
  } else if (gameId === "2048-blitz" || gameId === "neon-snake") {
    badges.push(`${merged.durationSec ?? 120}s duel`);
  } else if(gameId==="stack-tower"){
    badges.push((merged.durationSec??90)+"s duel");
  } else {
    const grace = merged.forfeitGraceSec ?? config.defaults.forfeitGraceSec ?? 120;
    badges.push(`${grace}s Finish Limit`);
    if (gameId === "prism-drop") badges.push("After top-out · 2 min total max");
  }

  badges.push(merged.allowRematch ? "Rematch On" : "Single Match");
  return badges;
}
