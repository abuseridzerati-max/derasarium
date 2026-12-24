import { createSeededRandom, type MemoryHeistPhotoId } from "@derasarium/shared";
import { generateMemoryHeistMatch, shuffleWithRng } from "../../../../games/memory-heist/constants";
import { isPhoto, PHOTO_IDS } from "../../../../games/memory-heist/photos";

// Each option is true in a different photo of the same group. The public
// prompt and unordered choices are compatible with all four observations.
type Detail = readonly [label: string, x: number, y: number];
const details: Record<MemoryHeistPhotoId, readonly [Detail, Detail, Detail]> = {
  "case-workbench": [["A claw hammer",.43,.28],["A red tool handle",.83,.32],["Pliers left of a wrench",.27,.58]],
  "case-palette": [["A wide paintbrush",.31,.75],["A blue pencil",.45,.78],["Green paint left of yellow",.7,.75]],
  "case-pasta": [["Bow-tie pasta",.32,.25],["Red tomatoes",.25,.82],["Olives right of tomatoes",.74,.82]],
  "case-picnic": [["A row of forks",.64,.26],["Blue checked napkins",.64,.78],["Spoons above plates",.34,.27]],
  "case-memo": [["Binder clips",.42,.17],["Yellow sticky notes",.68,.32],["A pencil below clips",.24,.54]],
  "case-breakfast": [["A woven basket",.44,.42],["A silver jug",.21,.58],["A mug right of a glass",.72,.71]],
  "case-windows": [["Workers on ropes",.5,.52],["Blue-gray windows",.46,.25],["Three people in a row on glass",.5,.52]],
  "case-promenade": [["Two people walking",.59,.5],["A red skirt",.7,.7],["A striped dress on the left",.52,.47]],
  "case-peloton": [["A group of cyclists",.37,.65],["Pink stripes on riders",.22,.45],["Bins on the left sidewalk",.09,.47]],
  "case-project": [["An open laptop",.5,.7],["A yellow cardigan",.19,.42],["A pointing hand above a keyboard",.7,.34]],
  "case-shore": [["A person with a camera",.55,.29],["Pale sand",.31,.72],["Waves on the right",.84,.52]],
  "case-bicycle": [["One person walking a bike",.72,.53],["A blue cap",.75,.36],["A bicycle left of its owner",.68,.5]],
};
const prompts = ["Which detail appeared in the photo?", "Which color detail did you see?", "Which arrangement matches the photo?"];

export function dealHeistDuel(seed: number, count?: number) {
  const rng = createSeededRandom(seed).stream("duel-details");
  const columns = [shuffleWithRng([0,1,2], rng), shuffleWithRng([0,1,2], rng)];
  const used = [0,0];
  return generateMemoryHeistMatch(seed, count).map(round => {
    const id = round.sceneBefore.locale;
    if (!isPhoto(id)) return round;
    const group = PHOTO_IDS.indexOf(id) < 6 ? 0 : 1;
    const column = columns[group][used[group]++ % 3];
    const pool = PHOTO_IDS.slice(group * 6, group * 6 + 6).filter(other => other !== id);
    const [correctAnswerLabel, x, y] = details[id][column];
    const choices = [id, ...shuffleWithRng(pool, rng).slice(0, 3)];
    const options = shuffleWithRng(choices, rng).map(other => details[other][column][0]);
    return { ...round, prompt: prompts[column], options, correctAnswerLabel,
      correctOptionIndex: options.indexOf(correctAnswerLabel),
      evidence: [{ x: (100 + 1080 * x) / 1280, y, radiusPx: 110 }] };
  });
}

