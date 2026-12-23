import type {
  MemoryHeistCarColorId,
  MemoryHeistPropKind,
  MemoryHeistRoundReveal,
  MemoryHeistScenePublic,
} from "@derasarium/shared";
import { HEIST_LOCALES } from "./constants";

type Pen = CanvasRenderingContext2D;
const images = new Map<string, HTMLImageElement>();
let pending: Promise<void> | undefined;

// Fetch the entire public art set together. Network requests must not identify
// the next locale, the missing object or the answer to a question.
export function loadHeistArt(): Promise<void> {
  if (typeof Image === "undefined") return Promise.resolve();
  if (!pending) {
    const files = ["cast", ...HEIST_LOCALES.map((l) => l.id), "vault"];
    pending = Promise.all(
      files.map(
        (name) =>
          new Promise<void>((resolve) => {
            const image = new Image();
            image.onload = () => {
              images.set(name, image);
              resolve();
            };
            image.onerror = () => resolve();
            image.src = "/games/memory-heist/" + name + ".webp";
          }),
      ),
    ).then(() => undefined);
  }
  return pending;
}

export function paintVault(c: Pen, w: number, h: number) {
  const vault = images.get("vault");
  if (!vault) return false;
  c.drawImage(vault, 0, 0, w, h);
  return true;
}

// Explicit atlas coordinates independent of RNG palette order.
const vehicle: Record<MemoryHeistCarColorId, number> = {
  crimson: 0,
  cobalt: 1,
  emerald: 2,
  gold: 3,
  silver: 4,
  orange: 5,
};
const exhibit: Record<MemoryHeistPropKind, number> = {
  briefcase: 0,
  painting: 1,
  vase: 2,
  lantern: 3,
  crown: 4,
  safe: 5,
  telescope: 6,
  statue: 7,
  blueprint: 8,
  clock: 9,
  chalice: 10,
  camera: 11,
};

function shadow(c: Pen, x: number, y: number, rx: number, ry: number) {
  c.fillStyle = "#020911bb";
  c.beginPath();
  c.ellipse(x, y, rx, ry, 0, 0, Math.PI * 2);
  c.fill();
}

function displayCase(c: Pen, atlas: HTMLImageElement, kind: MemoryHeistPropKind, x: number, y: number, s: number) {
  const index = exhibit[kind];
  c.save();
  c.translate(x, y);
  c.strokeStyle = "#e5bd78ab";
  c.lineWidth = 2;
  c.beginPath();
  c.moveTo(0, 68 - y);
  c.lineTo(0, -38 * s);
  c.stroke();
  c.scale(s, s);
  c.fillStyle = "#ecc47a";
  c.beginPath();
  c.arc(0, -42, 5, 0, Math.PI * 2);
  c.fill();
  // Velvet, brass and a pool of light separate the clues from bright windows.
  c.shadowColor = "#010817ce";
  c.shadowBlur = 10;
  c.fillStyle = "#08172bee";
  c.strokeStyle = "#d3ac65";
  c.lineWidth = 1.7;
  c.beginPath();
  c.roundRect(-38, -41, 76, 81, [32, 32, 4, 4]);
  c.fill();
  c.shadowBlur = 0;
  c.stroke();
  c.fillStyle = "#18334b";
  c.fillRect(-41, 36, 82, 8);
  c.fillStyle = "#f4cc82";
  c.fillRect(-43, 35, 86, 3);
  c.drawImage(atlas, (index % 4) * 132, 1072 + Math.floor(index / 4) * 132, 132, 132, -32, -31, 64, 64);
  c.restore();
}

function paintLocation(c: Pen, place: HTMLImageElement, w: number, h: number) {
  c.drawImage(place, 0, 65, w, h - 65);
}

export class HeistIllustration {
  private round = -1;
  private illustrated = false;

  constructor() {
    void loadHeistArt();
  }

  paintBlueprint(c: Pen, locale: string, round: number, w: number, h: number) {
    const place = images.get(locale);
    if (!place || !this.illustrated || this.round !== round) return false;
    paintLocation(c, place, w, h);
    c.fillStyle = "rgba(3, 28, 54, 0.54)";
    c.fillRect(0, 65, w, h - 65);
    return true;
  }

  paint(c: Pen, scene: MemoryHeistScenePublic, reveal: MemoryHeistRoundReveal | null, w: number, h: number) {
    const place = images.get(scene.locale);
    const atlas = images.get("cast");
    // Never switch visual styles between the two observation images, even
    // if a late download finishes while the player is memorizing the scene.
    if (scene.roundIndex !== this.round) {
      this.round = scene.roundIndex;
      this.illustrated = !!place && !!atlas;
    }
    if (!this.illustrated || !place || !atlas) return false;

    c.save();
    paintLocation(c, place, w, h);
    const wash = c.createLinearGradient(0, 180, 0, h);
    wash.addColorStop(0, "#04203500");
    wash.addColorStop(0.5, "#03112535");
    wash.addColorStop(1, "#020a1880");
    c.fillStyle = wash;
    c.fillRect(0, 180, w, h - 180);

    for (const prop of scene.props) {
      const x = prop.x * w,
        y = prop.y * h - 44;
      displayCase(c, atlas, prop.kind, x, y, prop.scale);
      if (reveal?.missingProp?.id === prop.id) {
        c.strokeStyle = "#ffcf51";
        c.lineWidth = 5;
        c.beginPath();
        c.arc(x, y, 57, 0, Math.PI * 2);
        c.stroke();
        c.fillStyle = "#081221";
        c.fillRect(x - 55, y - 77, 110, 27);
        c.font = "bold 17px sans-serif";
        c.fillStyle = "#ffdc85";
        c.textAlign = "center";
        c.fillText("MISSING", x, y - 57);
      }
    }

    let hats = scene.roundIndex,
      bare = scene.roundIndex;
    for (const person of scene.people) {
      const hat = person.hat !== "none";
      const variant = (hat ? hats++ : bare++) % 6;
      const x = person.x * w,
        foot = person.y * h + 65;
      const height = Math.round(person.scale * 150);
      shadow(c, x, foot - 2, height * 0.21, 6);
      c.save();
      c.translate(x, foot);
      c.scale(person.facing, 1);
      c.shadowColor = "#000c1f";
      c.shadowBlur = 7;
      c.drawImage(atlas, variant * 160, hat ? 320 : 0, 160, 320, -height / 4, -height, height / 2, height);
      c.restore();
      if (hat && reveal?.highlightHats) {
        c.strokeStyle = "#ffdc65";
        c.lineWidth = 4;
        c.beginPath();
        c.arc(x, foot - height + 13, 27, 0, Math.PI * 2);
        c.stroke();
      }
    }

    for (const car of scene.cars) {
      const id = vehicle[car.colorId];
      const x = car.x * w,
        y = car.y * h + 39,
        width = 318 * car.scale,
        height = (width * 144) / 384;
      c.save();
      c.translate(x, y);
      c.scale(car.facing, 1);
      shadow(c, 0, height * 0.41, width * 0.5, 12);
      if (car.headlightsOn) {
        const beam = c.createLinearGradient(width * 0.45, 0, width * 0.8, 0);
        beam.addColorStop(0, "#ffea9c66");
        beam.addColorStop(1, "#fff7d900");
        c.fillStyle = beam;
        c.beginPath();
        c.moveTo(width * 0.45, -10);
        c.lineTo(width * 0.8, -17);
        c.lineTo(width * 0.8, 23);
        c.lineTo(width * 0.45, 3);
        c.fill();
      }
      c.drawImage(
        atlas,
        (id % 2) * 384,
        640 + Math.floor(id / 2) * 144,
        384,
        144,
        -width / 2,
        -height / 2,
        width,
        height,
      );
      if (reveal?.highlightCarId === car.id) {
        c.strokeStyle = "#ffda65";
        c.lineWidth = 5;
        c.beginPath();
        c.roundRect(-width / 2 - 7, -height / 2 - 5, width + 14, height + 10, 18);
        c.stroke();
      }
      c.restore();
    }
    c.restore();
    return true;
  }
}
