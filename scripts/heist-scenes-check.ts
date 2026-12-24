import { PHOTO_IDS, PHOTOS, isPhoto } from "../games/memory-heist/photos";
import { MEMORY_HEIST_QUESTION_KINDS } from "@derasarium/shared";
import { generateMemoryHeistMatch, validateHeistScene } from "../games/memory-heist/constants";
import { MemoryHeistEngine } from "../games/memory-heist/engine";

let passed = 0;
let failed = 0;
function check(label: string, condition: boolean, detail = ""): void {
  console[condition ? "log" : "error"](`${condition ? "PASS" : "FAIL"} ${label}${detail ? " (" + detail + ")" : ""}`);
  if (condition) passed++;
  else failed++;
}

const standard = generateMemoryHeistMatch(42);
check("Standard delivers ten rounds", standard.length === 10);
check("Standard uses ten question kinds", new Set(standard.map((round) => round.kind)).size === 10);
check("Standard visits ten locales", new Set(standard.map((round) => round.sceneBefore.locale)).size === 10);
check("Difficulty advances in round pairs", standard.map((round) => round.difficulty).join() === "1,1,2,2,3,3,4,4,5,5");
check("Friend matches support twenty rounds", generateMemoryHeistMatch(42, 20).length === 20);
check("Match lengths share a deterministic prefix", [5, 10, 11, 15, 20].every((n) =>
  JSON.stringify(generateMemoryHeistMatch(42, n)) === JSON.stringify(generateMemoryHeistMatch(42, 20).slice(0, n)),
));

const gallery = generateMemoryHeistMatch(42, 10, "photos");
check("Photo Files has ten distinct photos", new Set(gallery.map(round=>round.kind)).size === 10 && gallery.every(round=>isPhoto(round.kind)));
check("Each photo has three distinct authored clues and evidence in-frame", PHOTO_IDS.length===12 && PHOTO_IDS.every(id=>{
  const clues=PHOTOS[id].clues;
  return new Set(clues.map(c=>c[0])).size===3 && clues.every(([,correct,a,b,c,x,y])=>new Set([correct,a,b,c]).size===4 && x>0 && x<1 && y>0 && y<1);
}));
const kinds = new Set<string>();
const answers = new Map<string, Set<number>>();
const invalid: string[] = [];
let observations = 0;
for (let seed = 0; seed < 4_096; seed++) {
  for (const mode of ["standard", "changes", "academy"] as const) {
    const rounds = generateMemoryHeistMatch(seed, mode === "standard" ? 20 : 5, mode);
    if (mode === "standard" && (
      new Set(rounds.slice(0, 10).map((round) => round.kind)).size !== 10 ||
      new Set(rounds.slice(0, 10).map((round) => round.sceneBefore.locale)).size !== 10 ||
      !isPhoto(rounds[0].kind) || new Set(rounds.filter(r=>isPhoto(r.kind)).map(r=>r.kind)).size!==12 ||
      rounds.slice(0,10).filter(r=>isPhoto(r.kind)).length!==6 ||
      !rounds.slice(0, 10).some((round) => round.diamondTarget) ||
      !rounds.slice(0, 10).some((round) => round.sceneAfter)
    )) {
      invalid.push(`${seed}/${mode}/order`);
    }
    for (const round of rounds) {
      const { kind, sceneBefore, sceneAfter, correctAnswerLabel, correctOptionIndex, options, diamondTarget } = round;
      kinds.add(kind);
      if (correctOptionIndex !== undefined) {
        const positions = answers.get(kind) ?? new Set<number>();
        positions.add(correctOptionIndex);
        answers.set(kind, positions);
      }
      observations += sceneAfter ? 2 : 1;
      if (
        !validateHeistScene(sceneBefore) || (
          sceneAfter
            ? !validateHeistScene(sceneAfter) || sceneBefore.variant !== "before" || sceneAfter.variant !== "after"
            : sceneBefore.variant !== "single" || mode === "changes"
        ) ||
        (kind === "diamond_location"
          ? !diamondTarget || diamondTarget.x !== sceneBefore.diamond.x || diamondTarget.y !== sceneBefore.diamond.y || options
          : diamondTarget || options?.length !== 4 || new Set(options).size !== 4 ||
            options[correctOptionIndex ?? -1] !== correctAnswerLabel) ||
        round.evidence?.some((evidence) => !Number.isFinite(evidence.x + evidence.y + evidence.radiusPx))
      ) {
        invalid.push(`${seed}/${mode}/${round.roundIndex}/${kind}`);
      }
    }
  }
}
check("All twenty-four question kinds appear", MEMORY_HEIST_QUESTION_KINDS.every((kind) => kinds.has(kind)), String(kinds.size));
check("All multiple-choice questions use every answer position", answers.size === 23 + PHOTO_IDS.length &&
  [...answers.values()].every((positions) => positions.size === 4), String(answers.size));
check("Seeded scenes have bounded, collision-free clues and valid answer payloads", invalid.length === 0,
  `${observations} observations, ${invalid.length} invalid ${invalid.slice(0, 5).join(", ")}`);

const diamond = new MemoryHeistEngine(42, 1, "academy", "diamond_location");
for (let i = 0; i < 80; i++) diamond.update(0.1);
diamond.update(0, { pinX: 0.3, pinY: 0.4 });
check("Practice pin movement does not submit", diamond.phase === "question" && diamond.reticleX === 0.3 && diamond.reticleY === 0.4);
diamond.update(0, { confirmPin: true });
check("Practice pin confirmation locks the selected point", diamond.activeReveal?.p1.answer?.kind === "diamond" &&
  diamond.activeReveal.p1.answer.x === 0.3 && diamond.activeReveal.p1.answer.y === 0.4);
diamond.skipReveal();
check("Practice can skip its final reveal", diamond.gameOver);
const vehicle = generateMemoryHeistMatch(42, 1, "academy", "car_color")[0];
check("The getaway-car lesson puts a valid car clue on a curb", vehicle.kind === "car_color" && vehicle.sceneBefore.cars.length > 0);
const change = new MemoryHeistEngine(42, 1, "academy", "missing_object");
for (let i = 0; i < 40; i++) change.update(0.1);
check("Change lesson transitions to the second observation at four seconds", change.sceneVariant === "after");

console.log(`${passed} passed, ${failed} failed`);
process.exitCode = Number(failed > 0);
