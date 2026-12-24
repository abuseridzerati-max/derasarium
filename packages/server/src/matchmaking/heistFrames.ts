import { createCanvas, loadImage } from "@napi-rs/canvas";
import { isPhoto } from "../../../../games/memory-heist/photos";
import { fileURLToPath } from "node:url";
import { VIRTUAL_VIEWPORT, type MemoryHeistScenePublic } from "@derasarium/shared";
import { drawHeistScene, heistArtworkManifest } from "../../../../games/memory-heist/art";
import type { MemoryHeistRoundSecret } from "../../../../games/memory-heist/constants";

// Only the fixed illustration pack is shared. Never key a public URL by an
// upcoming question, seed, answer or variant. Both seats get the same bytes.
let pack: Promise<ReadonlyMap<string, HTMLImageElement>> | undefined;
function artwork() {
  pack ??= Promise.all(heistArtworkManifest().map(async name => {
    const url = new URL("../../../client/public/games/memory-heist/" + name + ".webp", import.meta.url);
    const image = await loadImage(fileURLToPath(url));
    return [name, image as unknown as HTMLImageElement] as const;
  })).then(entries => new Map(entries)).catch(error => {
    pack = undefined;
    throw error;
  });
  return pack;
}

export type HeistFrames = { first: string; second?: string };

export async function renderHeistFrames(round: MemoryHeistRoundSecret): Promise<HeistFrames> {
  const id = round.sceneBefore.locale;
  const images = isPhoto(id)
    ? new Map([[id, await loadImage(fileURLToPath(new URL("../../../client/public/games/memory-heist/" + id + ".jpg", import.meta.url))) as unknown as HTMLImageElement]])
    : await artwork();
  const canvas = createCanvas(VIRTUAL_VIEWPORT.width, VIRTUAL_VIEWPORT.height);
  const ctx = canvas.getContext("2d");
  async function encode(scene: MemoryHeistScenePublic) {
    ctx.save();
    drawHeistScene(ctx as unknown as CanvasRenderingContext2D, scene, null, images);
    ctx.restore();
    const jpeg = await canvas.encode("jpeg", 78);
    return "data:image/jpeg;base64," + jpeg.toString("base64");
  }
  const first = await encode(round.sceneBefore);
  return round.sceneAfter ? { first, second: await encode(round.sceneAfter) } : { first };
}
