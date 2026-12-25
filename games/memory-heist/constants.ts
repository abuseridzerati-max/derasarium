import { PHOTOS, PHOTO_IDS, isPhoto } from "./photos";
import {
  MEMORY_HEIST_QUESTION_KINDS,
  MEMORY_HEIST_FRIEND_ROUND_COUNTS,
  createSeededRandom,
  MEMORY_HEIST_CORRECT_POINTS,
  MEMORY_HEIST_DIAMOND_RADIUS_D4,
  MEMORY_HEIST_DIAMOND_RADIUS_D5,
  MEMORY_HEIST_MAX_SPEED_BONUS,
  MEMORY_HEIST_ROUNDS,
  VIRTUAL_VIEWPORT,
  type MemoryHeistAnswerChoice,
  type MemoryHeistBlueprintLandmark,
  type MemoryHeistBlueprintPublic,
  type MemoryHeistCarColorId,
  type MemoryHeistHatStyle,
  type MemoryHeistLocaleId,
  type MemoryHeistPropKind,
  type MemoryHeistQuestionKind,
  type MemoryHeistQuestionPublic,
  type MemoryHeistSceneCar,
  type MemoryHeistScenePerson,
  type MemoryHeistSceneProp,
  type MemoryHeistScenePublic,
  type MemoryHeistSeat,
  type MemoryHeistDisplayStyle,
  type MemoryHeistEvidenceMarker,
  type MemoryHeistMode,
  type RandomFn,
} from "@derasarium/shared";

// Zero purple/pink palette (obsidian, slate, emerald, gold, cyan, cobalt, crimson, orange, silver)
export const HEIST_COLORS = {
  bg: "#070a10",
  surface: "#0e1420",
  surfaceAlt: "#141d2e",
  border: "#233047",
  textPrimary: "#f3f6fc",
  textMuted: "#cbd5e1",
  emerald: "#10b981",
  emeraldLight: "#34d399",
  gold: "#f59e0b",
  goldLight: "#fbbf24",
  cyan: "#06b6d4",
  sky: "#38bdf8",
  crimson: "#ef4444",
  orange: "#f97316",
  teal: "#14b8a6",
  cobalt: "#2563eb",
} as const;

export const CAR_COLOR_DEFS: ReadonlyArray<{
  id: MemoryHeistCarColorId;
  label: string;
  hex: string;
}> = [
  { id: "crimson", label: "Crimson Red · Circle", hex: "#dc2626" },
  { id: "cobalt", label: "Cobalt Blue · Triangle", hex: "#2563eb" },
  { id: "emerald", label: "Emerald Green · Square", hex: "#10b981" },
  { id: "gold", label: "Amber Gold · Diamond", hex: "#f59e0b" },
  { id: "silver", label: "Frost Silver · Cross", hex: "#cbd5e1" },
  { id: "orange", label: "Sunset Orange · Stripes", hex: "#f97316" },
];

export const COAT_COLORS: readonly string[] = [
  "#1e293b",
  "#334155",
  "#0f4c5c",
  "#14532d",
  "#7c2d12",
  "#475569",
  "#1e3a5f",
];

export const HAT_COLORS: readonly string[] = [
  "#f59e0b",
  "#ef4444",
  "#10b981",
  "#38bdf8",
  "#f97316",
  "#e2e8f0",
];

export const HAT_STYLES: readonly Exclude<MemoryHeistHatStyle, "none">[] = [
  "fedora",
  "beanie",
  "cap",
  "tophat",
];

export const PROP_CATALOG: ReadonlyArray<{
  kind: MemoryHeistPropKind;
  label: string;
  accentHex: string;
}> = [
  { kind: "briefcase", label: "Briefcase", accentHex: "#f59e0b" },
  { kind: "painting", label: "Gold Frame Painting", accentHex: "#fbbf24" },
  { kind: "vase", label: "Jade Vase", accentHex: "#10b981" },
  { kind: "lantern", label: "Brass Lantern", accentHex: "#f97316" },
  { kind: "crown", label: "Royal Crown", accentHex: "#fbbf24" },
  { kind: "safe", label: "Steel Safe", accentHex: "#38bdf8" },
  { kind: "telescope", label: "Brass Telescope", accentHex: "#f59e0b" },
  { kind: "statue", label: "Marble Bust", accentHex: "#e2e8f0" },
  { kind: "blueprint", label: "Vault Blueprint", accentHex: "#06b6d4" },
  { kind: "clock", label: "Mantel Clock", accentHex: "#fbbf24" },
  { kind: "chalice", label: "Golden Chalice", accentHex: "#f59e0b" },
  { kind: "camera", label: "Spy Camera", accentHex: "#14b8a6" },
];

export type HeistLocaleConfig = {
  id: MemoryHeistLocaleId;
  title: string;
  skyTop: string;
  skyBottom: string;
  floorColor: string;
  trimColor: string;
  landmarks: MemoryHeistBlueprintLandmark[];
  diamondSpots: ReadonlyArray<{ x: number; y: number }>;
};

export const HEIST_LOCALES: readonly HeistLocaleConfig[] = [
  {
    id: "midnight-street",
    title: "Midnight Boulevard",
    skyTop: "#070c18",
    skyBottom: "#0f1c30",
    floorColor: "#141a26",
    trimColor: "#1e293b",
    landmarks: [
      { label: "CLOCK TOWER", x: 0.08, y: 0.16, w: 0.16, h: 0.42 },
      { label: "CAFE AWNING", x: 0.28, y: 0.24, w: 0.24, h: 0.34 },
      { label: "GALLERY FACADE", x: 0.56, y: 0.2, w: 0.22, h: 0.38 },
      { label: "CURB & ROAD", x: 0.05, y: 0.62, w: 0.9, h: 0.26 },
    ],
    diamondSpots: [
      { x: 0.16, y: 0.32 },
      { x: 0.36, y: 0.44 },
      { x: 0.64, y: 0.36 },
      { x: 0.85, y: 0.38 },
      { x: 0.24, y: 0.78 },
      { x: 0.76, y: 0.8 },
    ],
  },
  {
    id: "museum-gallery",
    title: "Grand Museum Hall",
    skyTop: "#090f1a",
    skyBottom: "#132033",
    floorColor: "#182233",
    trimColor: "#26354d",
    landmarks: [
      { label: "SKYLIGHT DOME", x: 0.28, y: 0.14, w: 0.44, h: 0.14 },
      { label: "WEST ARCHWAY", x: 0.07, y: 0.28, w: 0.2, h: 0.38 },
      { label: "CENTER PEDESTAL", x: 0.36, y: 0.34, w: 0.28, h: 0.34 },
      { label: "EAST ALCOVE", x: 0.72, y: 0.28, w: 0.2, h: 0.38 },
    ],
    diamondSpots: [
      { x: 0.15, y: 0.42 },
      { x: 0.42, y: 0.24 },
      { x: 0.58, y: 0.46 },
      { x: 0.82, y: 0.4 },
      { x: 0.3, y: 0.76 },
      { x: 0.72, y: 0.78 },
    ],
  },
  {
    id: "harbor-dock",
    title: "Foggy Harbor Pier",
    skyTop: "#06101b",
    skyBottom: "#0c2233",
    floorColor: "#16202e",
    trimColor: "#1f3247",
    landmarks: [
      { label: "CARGO CRANE", x: 0.08, y: 0.16, w: 0.22, h: 0.4 },
      { label: "WAREHOUSE #4", x: 0.34, y: 0.24, w: 0.3, h: 0.34 },
      { label: "LIGHTHOUSE", x: 0.76, y: 0.16, w: 0.16, h: 0.42 },
      { label: "TIMBER PIER", x: 0.05, y: 0.62, w: 0.9, h: 0.26 },
    ],
    diamondSpots: [
      { x: 0.18, y: 0.36 },
      { x: 0.48, y: 0.32 },
      { x: 0.84, y: 0.32 },
      { x: 0.2, y: 0.78 },
      { x: 0.52, y: 0.82 },
      { x: 0.82, y: 0.76 },
    ],
  },
  {
    id: "grand-station",
    title: "Central Rail Concourse",
    skyTop: "#0a0e17",
    skyBottom: "#172030",
    floorColor: "#1a2230",
    trimColor: "#283449",
    landmarks: [
      { label: "DEPARTURE BOARD", x: 0.34, y: 0.16, w: 0.32, h: 0.16 },
      { label: "TICKET BOOTH", x: 0.08, y: 0.32, w: 0.22, h: 0.34 },
      { label: "PLATFORM ARCH", x: 0.7, y: 0.28, w: 0.22, h: 0.38 },
      { label: "CONCOURSE FLOOR", x: 0.05, y: 0.66, w: 0.9, h: 0.22 },
    ],
    diamondSpots: [
      { x: 0.18, y: 0.44 },
      { x: 0.46, y: 0.28 },
      { x: 0.78, y: 0.42 },
      { x: 0.26, y: 0.79 },
      { x: 0.6, y: 0.77 },
      { x: 0.86, y: 0.76 },
    ],
  },
  {
    id: "rooftop-vault",
    title: "Skyline Vault Terrace",
    skyTop: "#060b14",
    skyBottom: "#0e1b2c",
    floorColor: "#131c2b",
    trimColor: "#22334a",
    landmarks: [
      { label: "HELIPAD DECK", x: 0.08, y: 0.56, w: 0.26, h: 0.28 },
      { label: "VAULT DOME", x: 0.36, y: 0.22, w: 0.28, h: 0.4 },
      { label: "SIGNAL TOWER", x: 0.72, y: 0.16, w: 0.2, h: 0.44 },
      { label: "PARAPET LEDGE", x: 0.05, y: 0.76, w: 0.9, h: 0.12 },
    ],
    diamondSpots: [
      { x: 0.16, y: 0.34 },
      { x: 0.5, y: 0.32 },
      { x: 0.82, y: 0.34 },
      { x: 0.22, y: 0.7 },
      { x: 0.54, y: 0.78 },
      { x: 0.84, y: 0.78 },
    ],
  },
];

export type MemoryHeistRoundSecret = {
  roundIndex: number;
  difficulty: number;
  kind: MemoryHeistQuestionKind;
  prompt: string;
  options?: string[];
  correctOptionIndex?: number;
  correctAnswerLabel: string;
  diamondTarget?: {
    x: number;
    y: number;
    hitRadiusPx: number;
  };
  missingProp?: MemoryHeistSceneProp;
  highlightCarId?: string;
  highlightHats?: boolean;
  evidence?: MemoryHeistEvidenceMarker[];
  sceneBefore: MemoryHeistScenePublic;
  sceneAfter?: MemoryHeistScenePublic;
  blueprint: MemoryHeistBlueprintPublic;
};

export type MemoryHeistRoundScoreResult = {
  correct: boolean;
  points: number;
  answerTimeMs: number;
  distancePx?: number;
};

export type MemoryHeistStandingInput = {
  correctCount: number;
  correctAnswerMs: number;
  totalAnswerMs: number;
  forfeited: boolean;
};

function clamp(v: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, v));
}

export function shuffleWithRng<T>(items: readonly T[], rng: RandomFn): T[] {
  const arr = [...items];
  for (let i = arr.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    const tmp = arr[i];
    arr[i] = arr[j];
    arr[j] = tmp;
  }
  return arr;
}

function pickOne<T>(items: readonly T[], rng: RandomFn): T {
  return items[Math.floor(rng() * items.length) % items.length];
}

type Point = { x: number; y: number };
type Box = { left: number; top: number; right: number; bottom: number };
type Location = HeistLocaleConfig & {
  artwork: MemoryHeistLocaleId;
  curb: boolean;
  layout: number;
  inventory: readonly MemoryHeistPropKind[];
};

const STREET = ["briefcase", "clock", "camera", "lantern", "vase", "blueprint", "safe", "painting"] as const;
const GALLERY = ["vase", "crown", "painting", "chalice", "statue", "camera", "clock", "safe"] as const;
const HARBOR = ["briefcase", "blueprint", "safe", "lantern", "camera", "telescope", "clock", "chalice"] as const;
const STATION = ["clock", "briefcase", "camera", "painting", "blueprint", "vase", "lantern", "safe"] as const;
const ROOFTOP = ["telescope", "safe", "blueprint", "lantern", "camera", "clock", "briefcase", "statue"] as const;

const baseLocations: readonly Location[] = HEIST_LOCALES.map((locale, i) => ({
  ...locale,
  artwork: locale.id,
  curb: i === 0 || i === 2,
  layout: i,
  inventory: [STREET, GALLERY, HARBOR, STATION, ROOFTOP][i],
}));

function annex(
  base: Location,
  id: MemoryHeistLocaleId,
  title: string,
  layout: number,
  curb: boolean,
  landmarks: MemoryHeistBlueprintLandmark[],
): Location {
  return { ...base, id, title, layout, curb, landmarks };
}

export const HEIST_LOCATIONS: readonly Location[] = [
  ...baseLocations,
  annex(baseLocations[0], "night-market", "Night Market Arcade", 5, false, [
    { label: "MARKET CANOPY", x: 0.06, y: 0.19, w: 0.88, h: 0.22 },
    { label: "STALLS", x: 0.12, y: 0.45, w: 0.76, h: 0.22 },
  ]),
  annex(baseLocations[1], "museum-archive", "Museum Archive Wing", 6, false, [
    { label: "ARCHIVE CABINETS", x: 0.08, y: 0.26, w: 0.84, h: 0.35 },
    { label: "CENTER AISLE", x: 0.36, y: 0.62, w: 0.28, h: 0.25 },
  ]),
  annex(baseLocations[2], "lighthouse-quay", "Lighthouse Service Quay", 7, true, [
    { label: "HARBOR BEACON", x: 0.77, y: 0.14, w: 0.13, h: 0.33 },
    { label: "STONE QUAY", x: 0.05, y: 0.61, w: 0.9, h: 0.27 },
  ]),
  annex(baseLocations[3], "platform-nine", "Platform Nine", 8, false, [
    { label: "PLATFORM ARCH", x: 0.22, y: 0.17, w: 0.54, h: 0.44 },
    { label: "BOARDING EDGE", x: 0.05, y: 0.72, w: 0.9, h: 0.12 },
  ]),
  annex(baseLocations[4], "observatory-terrace", "Observatory Terrace", 9, false, [
    { label: "STAR DOME", x: 0.30, y: 0.14, w: 0.40, h: 0.43 },
    { label: "PARAPET", x: 0.05, y: 0.56, w: 0.90, h: 0.12 },
  ]),
];

const MAX_ROUNDS = MEMORY_HEIST_FRIEND_ROUND_COUNTS[MEMORY_HEIST_FRIEND_ROUND_COUNTS.length - 1];
const CHANGE_KINDS = [
  "missing_object", "added_object", "moved_object", "changed_hat", "switched_lights", "swapped_objects",
] as const satisfies readonly MemoryHeistQuestionKind[];
const IMPACTS_CURB = new Set<MemoryHeistQuestionKind>(["car_color", "car_count", "lit_car", "switched_lights"]);
const CHANGE_QUESTIONS = new Set<MemoryHeistQuestionKind>(CHANGE_KINDS);
const ACADEMY_KINDS = ["person_count", "hat_count", "object_count", "clock_time", "diamond_location"] as const;
const DISPLAY_STYLES = ["arch", "frame", "crate", "stand"] as const;
const DISPLAY_LABELS: Record<MemoryHeistDisplayStyle, string> = {
  arch: "Arched case",
  frame: "Square frame",
  crate: "Wooden crate",
  stand: "Open stand",
};
const HAT_LABELS: Record<MemoryHeistHatStyle, string> = {
  none: "No hat", fedora: "Fedora", beanie: "Beanie", cap: "Visor cap", tophat: "Top hat",
};
const BANDS = ["Far left", "Center left", "Center right", "Far right"];
const PROP_COLORS = new Map(PROP_CATALOG.map((prop) => [prop.kind, prop]));
export const HEIST_CLOCK = { x: 0.5, y: 0.161, radius: 45 };
export const HEIST_PERSON_HEIGHT = 135;
export const HEIST_CAR_WIDTH = 246;
export const HEIST_CAR_HEIGHT = HEIST_CAR_WIDTH * 144 / 384;

function displaySlots(layout: number): Point[] {
  const offset = ((layout % 3) - 1) * 0.013;
  return [0.10, 0.25, 0.41, 0.57, 0.73, 0.89].flatMap((x, i) => [
    { x: x + offset, y: 0.344 + (i % 2) * 0.008 },
    { x: x - offset, y: 0.485 + ((i + layout) % 2) * 0.008 },
  ]);
}

function buildPeople(count: number, rng: RandomFn, layout: number): MemoryHeistScenePerson[] {
  const hatCount = 1 + Math.floor(rng() * Math.min(count - 1, 5));
  const hatFlags = shuffleWithRng(Array.from({ length: count }, (_, i) => i < hatCount), rng);
  const carrier = Math.floor(rng() * count);
  const lanes = shuffleWithRng(Array.from({ length: 9 }, (_, i) => i), rng).slice(0, count).sort((a, b) => a - b);
  return lanes.map((lane, i) => ({
    id: "person_" + i,
    x: 0.095 + lane * 0.101 + (rng() - 0.5) * 0.012,
    y: 0.778 + ((lane + layout) % 3) * 0.008 + rng() * 0.003,
    scale: 0.85 + (lane % 3) * 0.035 + rng() * 0.025,
    coatColor: pickOne(COAT_COLORS, rng),
    hat: hatFlags[i] ? pickOne(HAT_STYLES, rng) : "none",
    hatColor: pickOne(HAT_COLORS, rng),
    facing: rng() < 0.5 ? -1 : 1,
    carrying: i === carrier ? "bag" : rng() < 0.4 ? "umbrella" : "none",
    artworkIndex: Math.floor(rng() * 6),
  }));
}

function buildCars(count: number, rng: RandomFn): MemoryHeistSceneCar[] {
  if (!count) return [];
  const palette = shuffleWithRng(CAR_COLOR_DEFS, rng);
  const slots = shuffleWithRng([
    { slot: "left", x: 0.205 },
    { slot: "center", x: 0.502 },
    { slot: "right", x: 0.798 },
  ] as const, rng).slice(0, count);
  const lit = Math.floor(rng() * count);
  return slots.map((slot, i) => ({
    ...slot,
    x: slot.x + (rng() - 0.5) * 0.015,
    id: "car_" + i,
    y: 0.902 + (rng() - 0.5) * 0.008,
    scale: 0.94 + rng() * 0.065,
    colorId: palette[i].id,
    colorHex: palette[i].hex,
    label: palette[i].label,
    facing: rng() < 0.5 ? -1 : 1,
    headlightsOn: i === lit,
  }));
}

function makeProp(kind: MemoryHeistPropKind, id: string, spot: Point, rng: RandomFn): MemoryHeistSceneProp {
  return {
    ...PROP_COLORS.get(kind)!,
    ...spot,
    id,
    scale: 0.91 + rng() * 0.085,
    displayStyle: pickOne(DISPLAY_STYLES, rng),
  };
}

function buildProps(count: number, location: Location, rng: RandomFn): MemoryHeistSceneProp[] {
  const slots = displaySlots(location.layout);
  const row1 = shuffleWithRng(slots.filter((_, i) => i % 2 === 0), rng);
  const row2 = shuffleWithRng(slots.filter((_, i) => i % 2 === 1), rng);
  const locations = shuffleWithRng([...row1.slice(0, 2), ...row2.slice(0, 2)], rng)
    .concat(shuffleWithRng([...row1.slice(2), ...row2.slice(2)], rng))
    .slice(0, count);
  return shuffleWithRng(location.inventory, rng).slice(0, count)
    .map((kind, i) => makeProp(kind, "prop_" + i, locations[i], rng));
}

function around(spot: Point, halfWidth: number, top: number, bottom: number): Box {
  return {
    left: spot.x * VIRTUAL_VIEWPORT.width - halfWidth,
    right: spot.x * VIRTUAL_VIEWPORT.width + halfWidth,
    top: spot.y * VIRTUAL_VIEWPORT.height - top,
    bottom: spot.y * VIRTUAL_VIEWPORT.height + bottom,
  };
}

function sceneBounds(scene: MemoryHeistScenePublic): Box[] {
  return [
    around(HEIST_CLOCK, 52, 52, 52),
    ...scene.props.map((prop) => around(prop, 52 * prop.scale, 45 * prop.scale, 43 * prop.scale)),
    ...scene.people.map((person) => around(person, 60 * person.scale, HEIST_PERSON_HEIGHT * person.scale + 18, 8)),
    ...scene.cars.map((car) => around(car, HEIST_CAR_WIDTH * car.scale * 0.5, HEIST_CAR_HEIGHT * car.scale * 0.5, 52)),
  ];
}

function overlaps(a: Box, b: Box): boolean {
  return a.left < b.right && a.right > b.left && a.top < b.bottom && a.bottom > b.top;
}

export function validateHeistScene(scene: MemoryHeistScenePublic): boolean {
  if (isPhoto(scene.locale)) return !scene.props.length && !scene.people.length && !scene.cars.length &&
    scene.variant === "single" && scene.localeTitle === PHOTOS[scene.locale].title;
  const location = HEIST_LOCATIONS.find((entry) => entry.id === scene.locale);
  if (!location || (!location.curb && scene.cars.length > 0)) return false;
  if (scene.props.some(({ kind }) => !location.inventory.includes(kind))) return false;
  const diamondGlow = scene.diamond.size * 1.5;
  const boxes = [...sceneBounds(scene), around(scene.diamond, diamondGlow, diamondGlow, diamondGlow)];
  return boxes.every((box, i) =>
    box.left >= 12 && box.right <= VIRTUAL_VIEWPORT.width - 12 &&
    box.top >= 12 && box.bottom <= VIRTUAL_VIEWPORT.height - 12 &&
    boxes.slice(i + 1).every((other) => !overlaps(box, other)),
  );
}

function pickSafeDiamondSpot(scene: MemoryHeistScenePublic, rng: RandomFn): MemoryHeistScenePublic["diamond"] {
  const size = 28 - scene.difficulty;
  const glow = size * 1.5 + 7;
  const boxes = sceneBounds(scene);
  const spots = [0.13, 0.26, 0.39, 0.60, 0.74, 0.87].flatMap((x) =>
    [0.19, 0.25, 0.42, 0.56, 0.88].map((y) => ({ x: x + (rng() - 0.5) * 0.025, y })),
  );
  const spot = shuffleWithRng(spots, rng).find((candidate) =>
    !boxes.some((box) => overlaps(around(candidate, glow, glow, glow), box)),
  );
  if (!spot) throw new Error("Memory Heist has no unobstructed diamond location");
  return { ...spot, size };
}

function marker(spot: Point, radiusPx: number, variant?: "before" | "after"): MemoryHeistEvidenceMarker {
  return { x: spot.x, y: spot.y, radiusPx, ...(variant ? { variant } : {}) };
}

function personMarker(person: MemoryHeistScenePerson, variant?: "before" | "after"): MemoryHeistEvidenceMarker {
  return marker({ x: person.x, y: person.y - (HEIST_PERSON_HEIGHT * person.scale * 0.53) / VIRTUAL_VIEWPORT.height }, 30, variant);
}

function hatMarker(person: MemoryHeistScenePerson, variant?: "before" | "after"): MemoryHeistEvidenceMarker {
  return marker({ x: person.x, y: person.y - (HEIST_PERSON_HEIGHT * person.scale) / VIRTUAL_VIEWPORT.height }, 31, variant);
}

function propMarkers(props: MemoryHeistSceneProp[], variant?: "before" | "after"): MemoryHeistEvidenceMarker[] {
  return props.map((prop) => marker({ x: prop.x, y: prop.y }, 46, variant));
}

type QuestionDetails = Omit<MemoryHeistRoundSecret, "roundIndex" | "difficulty" | "kind" | "sceneBefore" | "blueprint">;

function multipleChoice(
  prompt: string,
  correctAnswerLabel: string,
  pool: readonly string[],
  rng: RandomFn,
  extra: Partial<QuestionDetails> = {},
): QuestionDetails {
  const distractors = [...new Set(pool)].filter((label) => label !== correctAnswerLabel);
  if (distractors.length < 3) throw new Error("Memory Heist needs four distinct choices for " + prompt);
  const options = shuffleWithRng([correctAnswerLabel, ...shuffleWithRng(distractors, rng).slice(0, 3)], rng);
  return { ...extra, prompt, options, correctAnswerLabel, correctOptionIndex: options.indexOf(correctAnswerLabel) };
}

function numericChoice(
  prompt: string,
  answer: number,
  max: number,
  rng: RandomFn,
  evidence: MemoryHeistEvidenceMarker[],
): QuestionDetails {
  const values = Array.from({ length: Math.max(3, max) + 1 }, (_, i) => i)
    .sort((a, b) => Math.abs(a - answer) - Math.abs(b - answer))
    .slice(0, 5)
    .map(String);
  return multipleChoice(prompt, String(answer), values, rng, { evidence });
}

function band(x: number): string {
  return BANDS[Math.min(3, Math.floor(x * 4))];
}

function timeLabel(hour: number, minute: number): string {
  return `${hour}:${String(minute).padStart(2, "0")}`;
}

function changedScene(
  scene: MemoryHeistScenePublic,
  diff: Partial<Pick<MemoryHeistScenePublic, "props" | "cars" | "people">>,
): MemoryHeistScenePublic {
  return { ...scene, ...diff, variant: "after" };
}

function openDisplaySlots(scene: MemoryHeistScenePublic, location: Location): Point[] {
  const distance = (a: Point, b: Point) =>
    Math.hypot((a.x - b.x) * VIRTUAL_VIEWPORT.width, (a.y - b.y) * VIRTUAL_VIEWPORT.height);
  return displaySlots(location.layout).filter((spot) =>
    !scene.props.some((prop) => prop.x === spot.x && prop.y === spot.y) &&
    distance(spot, scene.diamond) > 110,
  );
}

function questionFor(
  kind: MemoryHeistQuestionKind,
  scene: MemoryHeistScenePublic,
  location: Location,
  rng: RandomFn,
): QuestionDetails {
  if (isPhoto(kind)) throw Error("A photograph requires an authored question");
  const { people, cars, props, diamond, clockHour, clockMinute, difficulty } = scene;
  const propsByX = [...props].sort((a, b) => a.x - b.x || a.y - b.y);
  const targetProp = pickOne(props, rng);
  const propLabels = location.inventory.map((kind) => PROP_COLORS.get(kind)!.label);
  const choice = (
    prompt: string,
    answer: string,
    options: readonly string[],
    extra?: Partial<QuestionDetails>,
  ) => multipleChoice(prompt, answer, options, rng, extra);
  const count = (prompt: string, answer: number, max: number, evidence: MemoryHeistEvidenceMarker[]) =>
    numericChoice(prompt, answer, max, rng, evidence);

  switch (kind) {
    case "car_color": {
      const car = pickOne(cars, rng);
      return choice(`Which paint and emblem were on the ${car.slot} car?`, car.label, CAR_COLOR_DEFS.map((entry) => entry.label),
        { highlightCarId: car.id });
    }
    case "hat_count": {
      const hats = people.filter((person) => person.hat !== "none");
      return { ...count("How many people wore hats?", hats.length, people.length, hats.map((person) => hatMarker(person))), highlightHats: true };
    }
    case "missing_object":
      return choice("Which object disappeared from the second view?", targetProp.label, props.map((prop) => prop.label), {
        missingProp: targetProp,
        sceneAfter: changedScene(scene, { props: props.filter((prop) => prop !== targetProp) }),
        evidence: propMarkers([targetProp], "before"),
      });
    case "diamond_location":
      return {
        prompt: "Place your pin where the diamond was.",
        correctAnswerLabel: "Diamond location",
        diamondTarget: {
          x: diamond.x, y: diamond.y,
          hitRadiusPx: difficulty === 5 ? MEMORY_HEIST_DIAMOND_RADIUS_D5 : MEMORY_HEIST_DIAMOND_RADIUS_D4,
        },
      };
    case "object_count":
      return count("How many objects were displayed?", props.length, 8, propMarkers(props));
    case "leftmost_object": {
      const leftmost = propsByX.find((prop) => prop.y < 0.4)!;
      return choice("Which object was farthest left on the upper shelf?", leftmost.label, props.map((prop) => prop.label),
        { evidence: propMarkers([leftmost]) });
    }
    case "object_row": {
      const positions = ["Upper left", "Upper right", "Lower left", "Lower right"];
      const area = Number(targetProp.y > 0.4) * 2 + Number(targetProp.x > 0.5);
      return choice(`Where was the ${targetProp.label} displayed?`, positions[area], positions,
        { evidence: propMarkers([targetProp]) });
    }
    case "object_neighbor": {
      const row = propsByX.filter((prop) => prop.y < 0.4);
      const i = Math.floor(rng() * (row.length - 1));
      return choice(`Which object was directly right of the ${row[i].label} on the upper shelf?`,
        row[i + 1].label, propLabels.filter((label) => label !== row[i].label),
        { evidence: propMarkers(row.slice(i, i + 2)) });
    }
    case "object_pair": {
      const pair = shuffleWithRng(props, rng).slice(0, 2);
      const absent = location.inventory.filter((kind) => !props.some((prop) => prop.kind === kind));
      const fallbackAbsent = PROP_CATALOG.filter((prop) => !props.some((known) => known.kind === prop.kind));
      const extras = shuffleWithRng([...absent.map((kind) => PROP_COLORS.get(kind)!), ...fallbackAbsent.filter((prop) => !absent.includes(prop.kind))], rng);
      return choice("Which pair of objects was displayed together?", pair.map((prop) => prop.label).join(" + "), [
        `${pair[0].label} + ${extras[0].label}`,
        `${extras[1].label} + ${pair[1].label}`,
        `${extras[1].label} + ${extras[0].label}`,
      ], { evidence: propMarkers(pair) });
    }
    case "clock_time": {
      const times = [0, 15, 30, 45].map((minute) => timeLabel(clockHour, minute));
      times.push(timeLabel(clockHour % 12 + 1, clockMinute), timeLabel((clockHour + 10) % 12 + 1, clockMinute));
      return choice("What time did the teal clock show?", timeLabel(clockHour, clockMinute), times, { evidence: [marker(HEIST_CLOCK, 54)] });
    }
    case "person_count":
      return count("How many people were in the scene?", people.length, 9, people.map((person) => personMarker(person)));
    case "carrying_count": {
      const umbrellas = people.filter((person) => person.carrying === "umbrella");
      return count("How many people carried an umbrella?", umbrellas.length, people.length - 1, umbrellas.map((person) => personMarker(person)));
    }
    case "carrier_side": {
      const carrier = people.find((person) => person.carrying === "bag")!;
      return choice("Where was the person carrying a case?", band(carrier.x), BANDS, { evidence: [personMarker(carrier)] });
    }
    case "hat_style": {
      const hat = shuffleWithRng(people.filter((person) => person.hat !== "none"), rng)[0];
      const position = people.indexOf(hat) + 1;
      return choice(`Which hat did person ${position} from the left wear?`, HAT_LABELS[hat.hat], HAT_STYLES.map((style) => HAT_LABELS[style]),
        { evidence: [hatMarker(hat)] });
    }
    case "person_direction": {
      const first = people[0];
      const last = people[people.length - 1];
      const answers = ["Both left", "Both right", "Toward each other", "Away from each other"];
      const i = first.facing === last.facing ? Number(first.facing > 0) : first.facing > 0 ? 2 : 3;
      return choice("Where were the two people at the ends facing?", answers[i], answers, {
        evidence: [personMarker(first), personMarker(last)],
      });
    }
    case "car_count":
      return count("How many cars were parked?", cars.length, 3, cars.map((car) => marker({ x: car.x, y: car.y }, 47)));
    case "lit_car": {
      const car = cars.find((entry) => entry.headlightsOn)!;
      return choice("Which car had its headlights on?", car.label, CAR_COLOR_DEFS.map((entry) => entry.label), { highlightCarId: car.id });
    }
    case "diamond_zone": {
      const diamonds = ["Upper left", "Upper right", "Lower left", "Lower right"];
      const quadrant = Number(diamond.y > 0.5) * 2 + Number(diamond.x > 0.5);
      return choice("Which quarter of the scene held the diamond?", diamonds[quadrant], diamonds, {
        evidence: [marker({ x: diamond.x, y: diamond.y }, 46)],
      });
    }
    case "added_object": {
      const candidates = location.inventory.filter((kind) => !props.some((prop) => prop.kind === kind));
      const added = makeProp(pickOne(candidates, rng), "added_prop", pickOne(openDisplaySlots(scene, location), rng), rng);
      return choice("Which object appeared in the second view?", added.label, propLabels, {
        sceneAfter: changedScene(scene, { props: [...props, added] }),
        evidence: propMarkers([added], "after"),
      });
    }
    case "moved_object": {
      const vacancies = openDisplaySlots(scene, location);
      const origin = pickOne(props.filter((prop) => vacancies.some((slot) => (slot.y < 0.4) !== (prop.y < 0.4))), rng);
      const destination = pickOne(vacancies.filter((slot) => (slot.y < 0.4) !== (origin.y < 0.4)), rng);
      const moved = { ...origin, ...destination };
      return choice("Which object moved to a different shelf?", origin.label, props.map((prop) => prop.label), {
        sceneAfter: changedScene(scene, { props: props.map((prop) => prop === origin ? moved : prop) }),
        evidence: [...propMarkers([origin], "before"), ...propMarkers([moved], "after")],
      });
    }
    case "changed_hat": {
      const person = people.find((entry) => entry.hat !== "none")!;
      const style = pickOne(HAT_STYLES.filter((hat) => hat !== person.hat), rng);
      const changed = { ...person, hat: style };
      return choice("Which hat appeared when one person changed hats?", HAT_LABELS[style], HAT_STYLES.map((hat) => HAT_LABELS[hat]), {
        sceneAfter: changedScene(scene, { people: people.map((entry) => entry === person ? changed : entry) }),
        evidence: [hatMarker(person, "before"), hatMarker(changed, "after")],
      });
    }
    case "switched_lights": {
      const car = cars.find((entry) => entry.headlightsOn)!;
      return choice("Which car switched its headlights off?", car.label, CAR_COLOR_DEFS.map((entry) => entry.label), {
        highlightCarId: car.id,
        sceneAfter: changedScene(scene, { cars: cars.map((entry) => ({ ...entry, headlightsOn: false })) }),
        evidence: [marker({ x: car.x, y: car.y }, 54, "before"), marker({ x: car.x, y: car.y }, 54, "after")],
      });
    }
    case "swapped_objects": {
      const [a, b, c, d] = shuffleWithRng(props, rng);
      const swapped = props.map((prop) => prop === a ? { ...a, x: b.x, y: b.y } : prop === b ? { ...b, x: a.x, y: a.y } : prop);
      return choice("Which two objects traded places?", `${a.label} + ${b.label}`, [
        `${a.label} + ${c.label}`, `${b.label} + ${d.label}`, `${c.label} + ${d.label}`,
      ], {
        sceneAfter: changedScene(scene, { props: swapped }),
        evidence: propMarkers([a, b]),
      });
    }
    case "item_display":
      return choice(`What held the ${targetProp.label}?`, DISPLAY_LABELS[targetProp.displayStyle ?? "arch"], Object.values(DISPLAY_LABELS),
        { evidence: propMarkers([targetProp]) });
  }
}

function photoRound(id: keyof typeof PHOTOS, roundIndex: number, difficulty: number, rng: RandomFn): MemoryHeistRoundSecret {
  const { title, clues } = PHOTOS[id];
  const level = difficulty < 3 ? 0 : difficulty === 3 ? 1 : 2;
  const [prompt, correct, a, b, c, x, y, radiusPx] = clues[rng() < 0.6 ? level : Math.floor(rng() * clues.length)];
  const sceneBefore: MemoryHeistScenePublic = {
    locale: id, localeTitle: title, roundIndex, difficulty, variant: "single",
    people: [], props: [], cars: [], clockHour: 0, clockMinute: 0, diamond: {x:0,y:0,size:0},
  };
  return {
    roundIndex, difficulty, kind:id, sceneBefore, blueprint:{ locale:id, localeTitle:title, landmarks:[] },
    ...multipleChoice(prompt,correct,[a,b,c],rng,{
      // A centered 3:2 photograph occupies 1080 of the 1280 virtual pixels.
      evidence:[{ x:(100 + 1080*x)/1280, y, radiusPx }],
    }),
  };
}

function questionOrder(
  locations: readonly Location[],
  mode: MemoryHeistMode,
  rng: RandomFn,
  illustrated: number[],
  lesson?: MemoryHeistQuestionKind,
): MemoryHeistQuestionKind[] {
  const used = new Set<MemoryHeistQuestionKind>();
  const plan: MemoryHeistQuestionKind[] = [];
  const candidates = mode === "changes" ? CHANGE_KINDS : mode === "academy" ? ACADEMY_KINDS : MEMORY_HEIST_QUESTION_KINDS;
  if (mode === "standard") {
    // The remaining six slots use authored photographs. Keep both
    // interactive formats within the four variable illustrated scenes.
    const diamondIndex = pickOne(illustrated, rng);
    plan[diamondIndex] = "diamond_location";
    const slots = illustrated.filter((i) => i !== diamondIndex);
    const changeIndex = pickOne(slots, rng);
    plan[changeIndex] = pickOne(CHANGE_KINDS.filter((kind) => locations[changeIndex].curb || !IMPACTS_CURB.has(kind)), rng);
    used.add(plan[diamondIndex]);
    used.add(plan[changeIndex]);
  }
  if (mode === "academy" && lesson) {
    plan[0] = lesson;
    used.add(lesson);
  }
  return locations.map((location, i) => {
    if (plan[i]) return plan[i];
    const eligible = candidates.filter((kind) => location.curb || !IMPACTS_CURB.has(kind));
    const fresh = eligible.filter((kind) => !used.has(kind));
    const kind = pickOne(fresh.length ? fresh : eligible.filter((kind) => kind !== plan[i - 1]), rng);
    used.add(kind);
    plan[i] = kind;
    return kind;
  });
}

export function generateMemoryHeistMatch(
  seed: number,
  totalRounds = MEMORY_HEIST_ROUNDS,
  mode: MemoryHeistMode = "standard",
  lesson?: MemoryHeistQuestionKind,
): MemoryHeistRoundSecret[] {
  const count = clamp(Math.floor(totalRounds) || MEMORY_HEIST_ROUNDS, 1, MAX_ROUNDS);
  const random = createSeededRandom((seed ^ 0x51a7c9e3) >>> 0);
  const orderRng = random.stream("location-order");
  const questionsRng = random.stream("question-order");
  const photos = random.stream("photo-deck");
  const objects = shuffleWithRng(PHOTO_IDS.slice(0, 6), photos);
  const people = shuffleWithRng(PHOTO_IDS.slice(6), photos);
  const deck = objects.flatMap((object, index) => [object, people[index]]);
  let nextPhoto = 0;
  const rounds: MemoryHeistRoundSecret[] = [];
  while (rounds.length < count) {
    const locations = shuffleWithRng(HEIST_LOCATIONS, orderRng);
    if (locations[0].id === rounds.at(-1)?.sceneBefore.locale) locations.push(locations.shift()!);
    if (mode === "academy" && lesson && IMPACTS_CURB.has(lesson) && !locations[0].curb) {
      const curbIndex = locations.findIndex((location) => location.curb);
      [locations[0], locations[curbIndex]] = [locations[curbIndex], locations[0]];
    }
    const illustrated = shuffleWithRng([1,2,3,4,5,6,7,8,9],orderRng).slice(0,4);
    const questions = questionOrder(locations, mode, questionsRng, illustrated, lesson);
    for (let i = 0; i < locations.length && rounds.length < count; i++) {
      const roundIndex = rounds.length;
      const location = locations[i];
      const kind = questions[i];
      const difficulty = mode === "academy" ? 1 : Math.min(5, Math.floor(roundIndex / 2) + 1);
      const rng = random.stream("scene-" + roundIndex);
      if (mode === "photos" || (mode === "standard" && !illustrated.includes(i))) {
        rounds.push(photoRound(deck[nextPhoto++ % deck.length], roundIndex, difficulty, rng));
        continue;
      }
      const sceneBefore: MemoryHeistScenePublic = {
        locale: location.id,
        localeTitle: location.title,
        difficulty,
        roundIndex,
        variant: CHANGE_QUESTIONS.has(kind) ? "before" : "single",
        people: buildPeople(2 + difficulty + Math.floor(rng() * 3), rng, location.layout),
        props: buildProps(4 + Math.floor((difficulty - 1) / 2) + Math.floor(rng() * 2), location, rng),
        cars: buildCars(location.curb ? 1 + Math.floor(rng() * 3) : 0, rng),
        clockHour: 1 + Math.floor(rng() * 12),
        clockMinute: pickOne([0, 15, 30, 45], rng),
        diamond: { x: 0, y: 0, size: 0 },
      };
      sceneBefore.diamond = pickSafeDiamondSpot(sceneBefore, rng);
      rounds.push({
        roundIndex,
        difficulty,
        kind,
        ...questionFor(kind, sceneBefore, location, rng),
        sceneBefore,
        blueprint: {
          locale: location.id,
          localeTitle: location.title,
          landmarks: location.landmarks.map((landmark) => ({ ...landmark })),
        },
      });
    }
  }
  return rounds;
}
export function sanitizeSceneForObserve(
  round: MemoryHeistRoundSecret,
  variant: "single" | "before" | "after",
): MemoryHeistScenePublic {
  const source = variant === "after" && round.sceneAfter ? round.sceneAfter : round.sceneBefore;
  return {
    locale: source.locale,
    localeTitle: source.localeTitle,
    difficulty: source.difficulty,
    roundIndex: source.roundIndex,
    variant: source.variant,
    clockHour: source.clockHour,
    clockMinute: source.clockMinute,
    people: source.people.map((p) => ({ ...p })),
    cars: source.cars.map((c) => ({ ...c })),
    props: source.props.map((p) => ({ ...p })),
    diamond: { ...source.diamond },
  };
}

export function buildBlueprintForDiamond(round: MemoryHeistRoundSecret): MemoryHeistBlueprintPublic {
  return {
    locale: round.blueprint.locale,
    localeTitle: round.blueprint.localeTitle,
    landmarks: round.blueprint.landmarks.map((l) => ({ ...l })),
  };
}

export function toPublicQuestion(round: MemoryHeistRoundSecret): MemoryHeistQuestionPublic {
  if (round.kind === "diamond_location") {
    return {
      roundIndex: round.roundIndex,
      difficulty: round.difficulty,
      kind: round.kind,
      prompt: round.prompt,
      hitRadiusPx: round.diamondTarget?.hitRadiusPx ?? MEMORY_HEIST_DIAMOND_RADIUS_D4,
    };
  }
  return {
    roundIndex: round.roundIndex,
    difficulty: round.difficulty,
    kind: isPhoto(round.kind) ? "photo_detail" : round.kind,
    prompt: round.prompt,
    options: round.options ? [...round.options] : [],
  };
}

export function scoreMemoryHeistRound(
  round: MemoryHeistRoundSecret,
  answer: MemoryHeistAnswerChoice | null,
  answerTimeMs: number,
  questionDurationMs: number,
): MemoryHeistRoundScoreResult {
  const safeDuration = Math.max(1, Math.round(questionDurationMs));
  const clampedMs = answer === null ? safeDuration : clamp(Math.round(answerTimeMs), 0, safeDuration);

  if (!answer) {
    return { correct: false, points: 0, answerTimeMs: safeDuration };
  }

  if (round.kind === "diamond_location") {
    if (answer.kind !== "diamond" || !round.diamondTarget) {
      return { correct: false, points: 0, answerTimeMs: clampedMs };
    }
    const dx = (answer.x - round.diamondTarget.x) * VIRTUAL_VIEWPORT.width;
    const dy = (answer.y - round.diamondTarget.y) * VIRTUAL_VIEWPORT.height;
    const distancePx = Math.round(Math.hypot(dx, dy));
    const correct = distancePx <= round.diamondTarget.hitRadiusPx;
    if (!correct) {
      return { correct: false, points: 0, answerTimeMs: clampedMs, distancePx };
    }
    const speedBonus = Math.round(
      ((safeDuration - clampedMs) / safeDuration) * MEMORY_HEIST_MAX_SPEED_BONUS,
    );
    return {
      correct: true,
      points: MEMORY_HEIST_CORRECT_POINTS + clamp(speedBonus, 0, MEMORY_HEIST_MAX_SPEED_BONUS),
      answerTimeMs: clampedMs,
      distancePx,
    };
  }

  if (answer.kind !== "mcq" || round.correctOptionIndex === undefined) {
    return { correct: false, points: 0, answerTimeMs: clampedMs };
  }

  const correct = answer.choiceIndex === round.correctOptionIndex;
  if (!correct) {
    return { correct: false, points: 0, answerTimeMs: clampedMs };
  }

  const speedBonus = Math.round(
    ((safeDuration - clampedMs) / safeDuration) * MEMORY_HEIST_MAX_SPEED_BONUS,
  );
  return {
    correct: true,
    points: MEMORY_HEIST_CORRECT_POINTS + clamp(speedBonus, 0, MEMORY_HEIST_MAX_SPEED_BONUS),
    answerTimeMs: clampedMs,
  };
}

export function resolveMemoryHeistWinner(
  p1: MemoryHeistStandingInput,
  p2: MemoryHeistStandingInput,
): MemoryHeistSeat | null {
  if (p1.forfeited && !p2.forfeited) return "p2";
  if (p2.forfeited && !p1.forfeited) return "p1";
  if (p1.forfeited && p2.forfeited) return null;

  if (p1.correctCount !== p2.correctCount) {
    return p1.correctCount > p2.correctCount ? "p1" : "p2";
  }
  if (p1.correctAnswerMs !== p2.correctAnswerMs) {
    return p1.correctAnswerMs < p2.correctAnswerMs ? "p1" : "p2";
  }
  return null;
}

const HEIST_SCORE_UNIT = 1_000_000;
const HEIST_MAX_CORRECT_MS = 500_000;

export function encodeMemoryHeistMatchScore(
  standing: MemoryHeistStandingInput,
  _totalRounds = MEMORY_HEIST_ROUNDS,
): number {
  if (standing.forfeited) return 0;
  const correct = clamp(Math.floor(standing.correctCount), 0, MAX_ROUNDS);
  const correctMs = clamp(Math.round(standing.correctAnswerMs), 0, HEIST_MAX_CORRECT_MS);
  return (correct + 1) * HEIST_SCORE_UNIT + HEIST_MAX_CORRECT_MS - correctMs;
}

export function memoryHeistCorrectAnswers(score: number): number | null {
  const correct = Math.floor(score / HEIST_SCORE_UNIT) - 1;
  return correct >= 0 && correct <= MAX_ROUNDS ? correct : null;
}

export function clientPointToHeistCoords(
  rect: { left: number; top: number; width: number; height: number },
  clientX: number,
  clientY: number,
): { x: number; y: number } | null {
  if (rect.width <= 0 || rect.height <= 0) return null;
  const aspect = VIRTUAL_VIEWPORT.width / VIRTUAL_VIEWPORT.height;
  const rectAspect = rect.width / rect.height;
  let drawW = rect.width;
  let drawH = rect.height;
  let offsetX = 0;
  let offsetY = 0;
  if (rectAspect > aspect) {
    drawW = rect.height * aspect;
    offsetX = (rect.width - drawW) / 2;
  } else {
    drawH = rect.width / aspect;
    offsetY = (rect.height - drawH) / 2;
  }
  const rx = (clientX - rect.left - offsetX) / drawW;
  const ry = (clientY - rect.top - offsetY) / drawH;
  if (rx < 0 || rx > 1 || ry < 0 || ry > 1) return null;
  return { x: clamp(rx, 0, 1), y: clamp(ry, 0, 1) };
}
