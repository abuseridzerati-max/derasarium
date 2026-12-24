export const MEMORY_HEIST_GAME_ID = "memory-heist";
export const MEMORY_HEIST_ROUNDS = 10;
export const MEMORY_HEIST_FRIEND_ROUND_COUNTS = [5, 10, 15, 20] as const;
export const MEMORY_HEIST_OBSERVE_MS = 8_000;
export const MEMORY_HEIST_DIFF_SPLIT_MS = 4_000;
export const MEMORY_HEIST_QUESTION_MS = 12_000;
export const MEMORY_HEIST_REVEAL_MS = 10_000;
export const MEMORY_HEIST_CORRECT_POINTS = 10_000;
export const MEMORY_HEIST_MAX_SPEED_BONUS = 1_000;
export const MEMORY_HEIST_DIAMOND_RADIUS_D4 = 105;
export const MEMORY_HEIST_DIAMOND_RADIUS_D5 = 88;

export type MemoryHeistSeat = "p1" | "p2";
export type MemoryHeistPhase = "observe" | "question" | "reveal" | "ended";
export type MemoryHeistPhotoId = "case-workbench" | "case-palette" | "case-pasta" | "case-picnic"
  | "case-memo" | "case-breakfast" | "case-windows" | "case-promenade"
  | "case-peloton" | "case-project" | "case-shore" | "case-bicycle";
export type MemoryHeistMode = "photos" | "standard" | "changes" | "academy";
export type MemoryHeistLocaleId = MemoryHeistPhotoId
  | "midnight-street"
  | "museum-gallery"
  | "harbor-dock"
  | "grand-station"
  | "rooftop-vault"
  | "night-market"
  | "museum-archive"
  | "lighthouse-quay"
  | "platform-nine"
  | "observatory-terrace";

export const MEMORY_HEIST_QUESTION_KINDS = [
  "car_color", "hat_count", "missing_object", "diamond_location",
  "object_count", "leftmost_object", "object_row", "object_neighbor",
  "object_pair", "clock_time", "person_count", "carrying_count",
  "carrier_side", "hat_style", "person_direction", "car_count",
  "lit_car", "diamond_zone", "added_object", "moved_object",
  "changed_hat", "switched_lights", "swapped_objects", "item_display",
] as const;

export type MemoryHeistQuestionKind = MemoryHeistPhotoId | typeof MEMORY_HEIST_QUESTION_KINDS[number];
export type MemoryHeistDisplayStyle = "arch" | "frame" | "crate" | "stand";

export type MemoryHeistCarColorId =
  | "crimson"
  | "cobalt"
  | "emerald"
  | "gold"
  | "silver"
  | "orange";

export type MemoryHeistHatStyle = "none" | "fedora" | "beanie" | "cap" | "tophat";

export type MemoryHeistPropKind =
  | "briefcase"
  | "painting"
  | "vase"
  | "lantern"
  | "crown"
  | "safe"
  | "telescope"
  | "statue"
  | "blueprint"
  | "clock"
  | "chalice"
  | "camera";

export type MemoryHeistScenePerson = {
  id: string;
  x: number;
  y: number;
  scale: number;
  coatColor: string;
  hat: MemoryHeistHatStyle;
  hatColor: string;
  facing: -1 | 1;
  carrying?: "umbrella" | "bag" | "none";
  artworkIndex?: number;
};

export type MemoryHeistSceneCar = {
  id: string;
  x: number;
  y: number;
  scale: number;
  colorId: MemoryHeistCarColorId;
  colorHex: string;
  label: string;
  slot: "left" | "center" | "right";
  facing: -1 | 1;
  headlightsOn: boolean;
};

export type MemoryHeistSceneProp = {
  id: string;
  kind: MemoryHeistPropKind;
  label: string;
  x: number;
  y: number;
  scale: number;
  accentHex: string;
  displayStyle?: MemoryHeistDisplayStyle;
};

export type MemoryHeistScenePublic = {
  locale: MemoryHeistLocaleId;
  localeTitle: string;
  difficulty: number;
  roundIndex: number;
  variant: "single" | "before" | "after";
  clockHour: number;
  clockMinute: number;
  people: MemoryHeistScenePerson[];
  cars: MemoryHeistSceneCar[];
  props: MemoryHeistSceneProp[];
  diamond: {
    x: number;
    y: number;
    size: number;
  };
};

export type MemoryHeistBlueprintLandmark = {
  label: string;
  x: number;
  y: number;
  w: number;
  h: number;
};

export type MemoryHeistBlueprintPublic = {
  locale: MemoryHeistLocaleId;
  localeTitle: string;
  landmarks: MemoryHeistBlueprintLandmark[];
};

export type MemoryHeistQuestionPublic = {
  roundIndex: number;
  difficulty: number;
  kind: MemoryHeistQuestionKind | "photo_detail";
  prompt: string;
  options?: string[];
  hitRadiusPx?: number;
};

export type MemoryHeistAnswerChoice =
  | { kind: "mcq"; choiceIndex: number }
  | { kind: "diamond"; x: number; y: number };

export type MemoryHeistPlayerRoundDetail = {
  submitted: boolean;
  answer: MemoryHeistAnswerChoice | null;
  correct: boolean;
  points: number;
  answerTimeMs: number;
  distancePx?: number;
};

export type MemoryHeistEvidenceMarker = {
  x: number;
  y: number;
  radiusPx: number;
  variant?: "before" | "after";
};

export type MemoryHeistRoundReveal = {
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
  revealSceneAfter?: MemoryHeistScenePublic;
  revealScene: MemoryHeistScenePublic;
  p1: MemoryHeistPlayerRoundDetail;
  p2: MemoryHeistPlayerRoundDetail;
};

export type MemoryHeistPlayerSummary = {
  userId: string;
  username: string;
  seat: MemoryHeistSeat;
  correctCount: number;
  totalRounds: number;
  totalScore: number;
  correctAnswerMs: number;
  totalAnswerMs: number;
  forfeited: boolean;
};

export type MemoryHeistEndReason = "completed" | "forfeit" | "disconnect";

export type MemoryHeistStatePayload = {
  matchId: string;
  yourSeat: MemoryHeistSeat;
  p1Username: string;
  p2Username: string;
  roundIndex: number;
  totalRounds: number;
  difficulty: number;
  phase: MemoryHeistPhase;
  observeDurationMs: number;
  questionDurationMs: number;
  revealDurationMs: number;
  remainingMs: number;
  serverTimeMs: number;
  sceneVariant?: "single" | "before" | "after";
  scene: MemoryHeistScenePublic | null;
  observationImage?: string;
  photoFrame?: boolean;
  deliveryId?: string;
  frameStarted?: boolean;
  frameKey?: string;
  blueprint: MemoryHeistBlueprintPublic | null;
  question: MemoryHeistQuestionPublic | null;
  yourSubmitted: boolean;
  yourLockedAnswer: MemoryHeistAnswerChoice | null;
  opponentSubmitted: boolean;
  yourCorrectCount: number;
  opponentCorrectCount: number;
  yourTotalScore: number;
  opponentTotalScore: number;
  yourCorrectAnswerMs: number;
  opponentCorrectAnswerMs: number;
  lastReveal: MemoryHeistRoundReveal | null;
  ended: boolean;
};

export type MemoryHeistRoundResultPayload = {
  matchId: string;
  roundIndex: number;
  reveal: MemoryHeistRoundReveal;
  p1: MemoryHeistPlayerSummary;
  p2: MemoryHeistPlayerSummary;
  serverTimeMs: number;
};

export type MemoryHeistEndedPayload = {
  matchId: string;
  winnerSeat: MemoryHeistSeat | null;
  reason: MemoryHeistEndReason;
  p1: MemoryHeistPlayerSummary;
  p2: MemoryHeistPlayerSummary;
  rounds: MemoryHeistRoundReveal[];
};

export type MemoryHeistAnswerPayload = {
  matchId: string;
  roundIndex: number;
  answer: MemoryHeistAnswerChoice;
};

export type MemoryHeistForfeitPayload = {
  matchId: string;
};

export type MemoryHeistSyncPayload = {
  received?: string;
  matchId: string;
};

export type MemoryHeistErrorCode =
  | "NOT_A_PARTICIPANT"
  | "MATCH_ENDED"
  | "ROUND_NOT_ACCEPTING"
  | "WRONG_ROUND"
  | "ALREADY_SUBMITTED"
  | "INVALID_ANSWER";

export type MemoryHeistErrorPayload = {
  matchId?: string;
  code: MemoryHeistErrorCode;
  message: string;
};
