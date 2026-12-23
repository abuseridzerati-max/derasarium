import {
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
  { id: "crimson", label: "Crimson Red", hex: "#dc2626" },
  { id: "cobalt", label: "Cobalt Blue", hex: "#2563eb" },
  { id: "emerald", label: "Emerald Green", hex: "#10b981" },
  { id: "gold", label: "Amber Gold", hex: "#f59e0b" },
  { id: "silver", label: "Frost Silver", hex: "#cbd5e1" },
  { id: "orange", label: "Sunset Orange", hex: "#f97316" },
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

function shuffleWithRng<T>(items: readonly T[], rng: RandomFn): T[] {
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

function buildPeople(
  count: number,
  targetHats: number,
  rng: RandomFn,
  difficulty: number,
): MemoryHeistScenePerson[] {
  const people: MemoryHeistScenePerson[] = [];
  const laneCount = count;
  const hatFlags: boolean[] = [];
  for (let i = 0; i < count; i++) {
    hatFlags.push(i < targetHats);
  }
  const shuffledHats = shuffleWithRng(hatFlags, rng);
  const minX = 0.1;
  const maxX = 0.9;
  const step = laneCount > 1 ? (maxX - minX) / (laneCount - 1) : 0;

  for (let i = 0; i < count; i++) {
    const jitterX = (rng() - 0.5) * Math.min(0.055, step * 0.35);
    const x = clamp(minX + step * i + jitterX, 0.09, 0.91);
    const y = clamp(0.61 + (i % 2 === 0 ? 0.02 : 0.07) + (rng() - 0.5) * 0.03, 0.58, 0.72);
    const hasHat = shuffledHats[i];
    const hat: MemoryHeistHatStyle = hasHat ? pickOne(HAT_STYLES, rng) : "none";
    const carryRoll = rng();
    const carrying: "umbrella" | "bag" | "none" =
      difficulty >= 3 && carryRoll < 0.25
        ? "umbrella"
        : carryRoll < 0.55
          ? "bag"
          : "none";
    people.push({
      id: `person_${i}`,
      x,
      y,
      scale: clamp(0.88 + (y - 0.58) * 1.1, 0.85, 1.08),
      coatColor: pickOne(COAT_COLORS, rng),
      hat,
      hatColor: pickOne(HAT_COLORS, rng),
      facing: rng() < 0.5 ? -1 : 1,
      carrying,
    });
  }
  return people;
}

function buildCars(
  count: number,
  rng: RandomFn,
): MemoryHeistSceneCar[] {
  const palette = shuffleWithRng(CAR_COLOR_DEFS, rng);
  const slots: Array<{ slot: "left" | "center" | "right"; x: number; y: number }> =
    count === 1
      ? [{ slot: "center", x: clamp(0.36 + rng() * 0.28, 0.3, 0.7), y: 0.77 }]
      : count === 2
        ? [
            { slot: "left", x: clamp(0.24 + (rng() - 0.5) * 0.06, 0.19, 0.3), y: 0.78 },
            { slot: "right", x: clamp(0.75 + (rng() - 0.5) * 0.06, 0.7, 0.81), y: 0.78 },
          ]
        : [
            { slot: "left", x: 0.21, y: 0.78 },
            { slot: "center", x: 0.5, y: 0.76 },
            { slot: "right", x: 0.79, y: 0.78 },
          ];

  return slots.map((s, idx) => {
    const col = palette[idx % palette.length];
    return {
      id: `car_${idx}`,
      x: s.x,
      y: s.y,
      scale: count === 3 ? 0.84 : 0.96,
      colorId: col.id,
      colorHex: col.hex,
      label: col.label,
      slot: s.slot,
      facing: idx % 2 === 0 ? 1 : -1,
      headlightsOn: rng() < 0.65,
    };
  });
}

function buildProps(
  count: number,
  rng: RandomFn,
): MemoryHeistSceneProp[] {
  const chosen = shuffleWithRng(PROP_CATALOG, rng).slice(0, count);
  const propSlots: Array<{ x: number; y: number }> = [
    { x: 0.14, y: 0.5 },
    { x: 0.28, y: 0.48 },
    { x: 0.42, y: 0.5 },
    { x: 0.58, y: 0.49 },
    { x: 0.72, y: 0.48 },
    { x: 0.86, y: 0.5 },
    { x: 0.34, y: 0.36 },
    { x: 0.66, y: 0.36 },
  ];
  const pickedSlots = shuffleWithRng(propSlots, rng).slice(0, count);
  return chosen.map((def, idx) => ({
    id: `prop_${idx}_${def.kind}`,
    kind: def.kind,
    label: def.label,
    x: clamp(pickedSlots[idx].x + (rng() - 0.5) * 0.03, 0.1, 0.9),
    y: clamp(pickedSlots[idx].y + (rng() - 0.5) * 0.025, 0.3, 0.54),
    scale: 0.95 + rng() * 0.15,
    accentHex: def.accentHex,
  }));
}

function pickSafeDiamondSpot(
  locale: HeistLocaleConfig,
  people: readonly MemoryHeistScenePerson[],
  props: readonly MemoryHeistSceneProp[],
  rng: RandomFn,
): { x: number; y: number } {
  const candidates = shuffleWithRng(locale.diamondSpots, rng);
  for (const spot of candidates) {
    const blockedByProp = props.some(
      (p) => Math.hypot(p.x - spot.x, p.y - spot.y) < 0.085,
    );
    const blockedByPerson = people.some(
      (p) => Math.hypot(p.x - spot.x, p.y - spot.y) < 0.085,
    );
    if (!blockedByProp && !blockedByPerson) {
      return {
        x: clamp(spot.x + (rng() - 0.5) * 0.02, 0.1, 0.9),
        y: clamp(spot.y + (rng() - 0.5) * 0.02, 0.2, 0.85),
      };
    }
  }
  const fallback = candidates[0];
  return {
    x: clamp(fallback.x, 0.12, 0.88),
    y: clamp(fallback.y, 0.2, 0.84),
  };
}

function buildNumericOptions(correct: number, maxVal: number, rng: RandomFn): {
  options: string[];
  correctIndex: number;
} {
  const set = new Set<number>([correct]);
  const offsets = shuffleWithRng([-2, -1, 1, 2, 3, -3], rng);
  for (const d of offsets) {
    if (set.size >= 4) break;
    const candidate = correct + d;
    if (candidate >= 0 && candidate <= maxVal) {
      set.add(candidate);
    }
  }
  let extra = 0;
  while (set.size < 4) {
    set.add(extra++);
  }
  const ordered = shuffleWithRng([...set], rng);
  return {
    options: ordered.map((n) => String(n)),
    correctIndex: ordered.indexOf(correct),
  };
}

export function generateMemoryHeistMatch(
  seed: number,
  totalRounds = MEMORY_HEIST_ROUNDS,
): MemoryHeistRoundSecret[] {
  const count = Math.max(1, Math.min(7, Math.floor(totalRounds)));
  const random = createSeededRandom((seed ^ 0x51a7c9e3) >>> 0);
  const rng = random.stream("memory-heist");
  const questionRng = random.stream("question-order");
  const localesOrder = shuffleWithRng(HEIST_LOCALES, rng);
  const archetypes: readonly MemoryHeistQuestionKind[] = [
    "car_color",
    "hat_count",
    "missing_object",
    "diamond_location",
  ];
  const questionOrder = shuffleWithRng(archetypes, questionRng);
  if (count >= 5) {
    // Allow the repeat anywhere it fits so a fourth kind cannot be deduced from three distinct kinds.
    const repeatedKind = pickOne(archetypes, questionRng);
    const insertionPoints = [0, 1, 2, 3, 4].filter(
      (i) => questionOrder[i - 1] !== repeatedKind && questionOrder[i] !== repeatedKind,
    );
    questionOrder.splice(pickOne(insertionPoints, questionRng), 0, repeatedKind);
  }
  while (questionOrder.length < count) {
    const previous = questionOrder[questionOrder.length - 1];
    questionOrder.push(pickOne(archetypes.filter((kind) => kind !== previous), questionRng));
  }

  const rounds: MemoryHeistRoundSecret[] = [];
  for (let i = 0; i < count; i++) {
    const locale = localesOrder[i % localesOrder.length];
    const difficulty = Math.min(5, i + 1);
    const kind = questionOrder[i];

    // Strictly escalating visual density by difficulty 1..5
    const peopleCount =
      difficulty === 1 ? 3 : difficulty === 2 ? 5 : difficulty === 3 ? 6 : difficulty === 4 ? 7 : 9;
    const carCount =
      difficulty <= 2 ? 1 : difficulty === 3 ? 2 : difficulty === 4 ? 2 : 3;
    const propCount =
      difficulty === 1 ? 3 : difficulty === 2 ? 4 : difficulty === 3 ? 5 : difficulty === 4 ? 6 : 7;

    const minHats = difficulty >= 4 ? 2 : 1;
    const maxHats = Math.min(peopleCount - 1, difficulty + 2);
    const targetHats = minHats + Math.floor(rng() * Math.max(1, maxHats - minHats + 1));

    const people = buildPeople(peopleCount, targetHats, rng, difficulty);
    const cars = buildCars(carCount, rng);
    const props = buildProps(propCount, rng);
    const diamondSpot = pickSafeDiamondSpot(locale, people, props, rng);
    const clockHour = 1 + Math.floor(rng() * 12);
    const clockMinute = pickOne([0, 15, 30, 45] as const, rng);

    const sceneBefore: MemoryHeistScenePublic = {
      locale: locale.id,
      localeTitle: locale.title,
      difficulty,
      roundIndex: i,
      variant: kind === "missing_object" ? "before" : "single",
      clockHour,
      clockMinute,
      people,
      cars,
      props,
      diamond: {
        x: diamondSpot.x,
        y: diamondSpot.y,
        size: difficulty >= 5 ? 16 : 19,
      },
    };

    const blueprint: MemoryHeistBlueprintPublic = {
      locale: locale.id,
      localeTitle: locale.title,
      landmarks: locale.landmarks.map((l) => ({ ...l })),
    };

    if (kind === "car_color") {
      const targetCar =
        cars.length === 1
          ? cars[0]
          : pickOne(cars, rng);
      const distractors = shuffleWithRng(
        CAR_COLOR_DEFS.filter((c) => c.id !== targetCar.colorId),
        rng,
      ).slice(0, 3);
      const optionObjs = shuffleWithRng([targetCar, ...distractors.map((d) => ({ label: d.label }))], rng);
      const options = optionObjs.map((o) => o.label);
      const correctOptionIndex = options.indexOf(targetCar.label);
      const prompt =
        cars.length === 1
          ? "What colour was the parked car?"
          : `What colour was the parked car on the ${targetCar.slot}?`;

      rounds.push({
        roundIndex: i,
        difficulty,
        kind,
        prompt,
        options,
        correctOptionIndex,
        correctAnswerLabel: targetCar.label,
        highlightCarId: targetCar.id,
        sceneBefore,
        blueprint,
      });
    } else if (kind === "hat_count") {
      const exactHatCount = people.filter((p) => p.hat !== "none").length;
      const { options, correctIndex } = buildNumericOptions(exactHatCount, peopleCount, rng);
      rounds.push({
        roundIndex: i,
        difficulty,
        kind,
        prompt: "How many people were wearing hats?",
        options,
        correctOptionIndex: correctIndex,
        correctAnswerLabel: String(exactHatCount),
        highlightHats: true,
        sceneBefore,
        blueprint,
      });
    } else if (kind === "missing_object") {
      const missingIdx = Math.floor(rng() * props.length);
      const missingProp = props[missingIdx];
      const remainingProps = props.filter((p) => p.id !== missingProp.id);
      const distractors = shuffleWithRng(remainingProps, rng).slice(0, 3).map((prop) => prop.label);
      if (distractors.length < 3) {
        // The three-prop scene needs one more choice while keeping its difficulty.
        const absentProps = PROP_CATALOG.filter((entry) => !props.some((prop) => prop.kind === entry.kind));
        distractors.push(pickOne(absentProps, rng).label);
      }
      const options = shuffleWithRng([missingProp.label, ...distractors], rng);
      const correctOptionIndex = options.indexOf(missingProp.label);
      const sceneAfter: MemoryHeistScenePublic = {
        ...sceneBefore,
        variant: "after",
        props: remainingProps,
      };
      rounds.push({
        roundIndex: i,
        difficulty,
        kind,
        prompt: "Which object was missing from the second image?",
        options,
        correctOptionIndex,
        correctAnswerLabel: missingProp.label,
        missingProp,
        sceneBefore,
        sceneAfter,
        blueprint,
      });
    } else {
      const hitRadiusPx =
        difficulty >= 5 ? MEMORY_HEIST_DIAMOND_RADIUS_D5 : MEMORY_HEIST_DIAMOND_RADIUS_D4;
      rounds.push({
        roundIndex: i,
        difficulty,
        kind: "diamond_location",
        prompt: "Where was the hidden diamond?",
        correctAnswerLabel: `${Math.round(diamondSpot.x * 100)}%, ${Math.round(diamondSpot.y * 100)}%`,
        diamondTarget: {
          x: diamondSpot.x,
          y: diamondSpot.y,
          hitRadiusPx,
        },
        sceneBefore,
        blueprint,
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
    kind: round.kind,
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
  if (p1.totalAnswerMs !== p2.totalAnswerMs) {
    return p1.totalAnswerMs < p2.totalAnswerMs ? "p1" : "p2";
  }
  return null;
}

export function encodeMemoryHeistMatchScore(
  standing: MemoryHeistStandingInput,
  _totalRounds = MEMORY_HEIST_ROUNDS,
): number {
  if (standing.forfeited) return 0;
  const clampedCorrect = clamp(Math.floor(standing.correctCount), 0, 7);
  const clampedCorrectMs = clamp(Math.round(standing.correctAnswerMs), 0, 180_000);
  const clampedTotalMs = clamp(Math.round(standing.totalAnswerMs), 0, 199_800);
  const correctBucket = (clampedCorrect + 1) * 200_000_000;
  const correctSpeedTier = (180_000 - clampedCorrectMs) * 1_000;
  const totalSpeedTier = 999 - Math.floor(clampedTotalMs / 200);
  return clamp(correctBucket + correctSpeedTier + totalSpeedTier, 0, 2_147_483_647);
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
