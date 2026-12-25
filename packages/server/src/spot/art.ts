import { createCanvas, PngFilter } from "@napi-rs/canvas";
import { beach } from "./art/beach";
import { height, Illustration, width } from "./art/ink";
import { kitchen } from "./art/kitchen";
import { market } from "./art/market";
import { park } from "./art/park";
import { reef } from "./art/reef";
import { workshop } from "./art/workshop";

const scenes = [kitchen, beach, park, workshop, market, reef] as const;
const targetRadiusX = 73;
const targetRadiusY = 72;

export const sceneNames: readonly string[] = scenes.map(scene => scene.name);

function getScene(sceneIndex: number) {
  const scene = scenes[sceneIndex];
  if (!scene) throw new RangeError("Unknown Spot the Difference scene");
  return scene;
}

export function variantCount(sceneIndex: number): number {
  return getScene(sceneIndex).features.length;
}

export function renderPair(
  sceneIndex: number,
  variants: readonly number[],
): { a: Buffer; b: Buffer; targets: { x: number; y: number; rx: number; ry: number }[] } {
  const scene = getScene(sceneIndex);
  const changed = new Set(variants);
  if (variants.length !== 5 || changed.size !== 5) {
    throw new RangeError("Spot the Difference requires five distinct variants");
  }

  const targets = variants.map(index => {
    const feature = scene.features[index];
    if (!feature) throw new RangeError("Unknown Spot the Difference variant");
    const [x, y] = feature;
    return { x: x / width, y: y / height, rx: targetRadiusX / width, ry: targetRadiusY / height };
  });

  const canvas = createCanvas(width, height);
  const art = new Illustration(canvas.getContext("2d"));
  function draw(variantIndices: ReadonlySet<number>) {
    scene.background(art);
    scene.features.forEach(([x, y, feature], index) => {
      art.at(x, y, () => feature(art, variantIndices.has(index)));
    });
    return canvas.toBuffer("image/png", { compressionLevel: 3, filters: PngFilter.None });
  }

  return { a: draw(new Set()), b: draw(changed), targets };
}


