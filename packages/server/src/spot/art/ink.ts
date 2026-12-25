import { Path2D, type SKRSContext2D } from "@napi-rs/canvas";

export const width = 800;
export const height = 600;
export const ink = "#233a37";
export const paper = "#fff3cd";
export const cream = "#fffae8";
export const gold = "#ffc44f";
export const rust = "#ed744c";
export const mint = "#68cda0";
export const green = "#338a68";
export const teal = "#268690";
export const blue = "#4d83ac";

export class Illustration {
  constructor(private readonly context: SKRSContext2D) {}

  at(x: number, y: number, draw: () => void) {
    this.context.save();
    this.context.translate(x, y);
    draw();
    this.context.restore();
  }

  box(x: number, y: number, w: number, h: number, fill: string, r = 0, stroke?: string, weight = 2.5) {
    const p = new Path2D();
    p.roundRect(x, y, w, h, r);
    this.paint(p, fill, stroke, weight);
  }

  oval(x: number, y: number, rx: number, ry: number, fill: string, stroke?: string, weight = 2.5) {
    const p = new Path2D();
    p.ellipse(x, y, rx, ry, 0, 0, Math.PI * 2);
    this.paint(p, fill, stroke, weight);
  }

  shape(d: string, fill: string, stroke?: string, weight = 2.5) {
    this.paint(new Path2D(d), fill, stroke, weight);
  }

  line(d: string, color = ink, weight = 3) {
    this.shape(d, "", color, weight);
  }

  private paint(p: Path2D, fill: string, stroke: string | undefined, weight: number) {
    if (fill) {
      this.context.fillStyle = fill;
      this.context.fill(p);
    }
    if (stroke) {
      this.context.lineWidth = weight;
      this.context.strokeStyle = stroke;
      this.context.lineJoin = "round";
      this.context.lineCap = "round";
      this.context.stroke(p);
    }
  }
}

export type Feature = readonly [
  x: number,
  y: number,
  draw: (art: Illustration, changed: boolean) => void,
];

export type Scene = {
  name: string;
  background: (art: Illustration) => void;
  features: readonly Feature[];
};

export function cloud(a: Illustration, scale = 1, color = cream) {
  a.shape(
    `M ${-50 * scale} 8 C ${-50 * scale} -9 ${-36 * scale} -16 ${-24 * scale} -11 C ${-19 * scale} ${-44 * scale} ${20 * scale} ${-41 * scale} ${29 * scale} -13 C ${52 * scale} -16 ${58 * scale} 10 ${44 * scale} 13 H ${-41 * scale} Q ${-50 * scale} 13 ${-50 * scale} 8 Z`,
    color,
  );
}

export function flower(a: Illustration, x: number, y: number, color: string, size = 10) {
  for (let i = 0; i < 5; i += 1) {
    const theta = i * Math.PI * 2 / 5;
    a.oval(x + size * Math.cos(theta), y + size * Math.sin(theta), size * 0.7, size * 0.7, color);
  }
  a.oval(x, y, size * 0.59, size * 0.59, gold, ink, 1.7);
}

export function plant(a: Illustration, changed: boolean, pot = rust) {
  a.oval(0, 31, 35, 6, "#233a3730");
  a.shape("M-26 5 H26 L20 30 H-20 Z", pot, ink);
  a.box(-29, -3, 58, 11, pot, 3, ink);
  a.line("M-13 13 L-10 24 M0 13 V25 M13 13 L10 24", cream, 2);
  a.line("M0 -5 Q-3 -22 -1 -36 M0 -9 L-18 -26 M0 -12 L18 -30", ink, 3);
  if (changed) {
    flower(a, -20, -24, cream, 7);
    flower(a, 19, -27, rust, 7);
    flower(a, -1, -38, cream, 8);
    return;
  }
  a.shape("M-2 -13 Q-36 -15 -35 -40 Q-7 -39 -2 -13 M0 -16 Q3 -45 32 -46 Q29 -19 0 -16 M-1 -24 Q-19 -36 -4 -52 Q12 -42 -1 -24", mint, ink);
  a.line("M-23 -32 L-10 -21 M19 -35 L8 -24", green, 2);
}

export function bird(a: Illustration, changed: boolean, color = cream) {
  a.shape(changed ? "M-26 3 L-46 -13 L-42 9 L-30 15 Z" : "M-25 5 L-44 2 L-34 18 Z", color, ink);
  a.shape("M-33 11 Q-17 -18 5 -9 Q10 -34 30 -22 Q48 -8 32 7 Q17 30 -19 24 Z", color, ink);
  a.shape("M33 -12 L47 -7 L34 -1 Z", gold, ink);
  a.oval(27, -13, 2.7, 3.1, ink);
  if (changed) a.shape("M-22 12 Q-10 1 12 3 Q7 18 -12 19 Z", rust, ink, 2);
  else a.line("M-16 12 Q-4 18 10 9", ink, 2.2);
  a.line("M0 24 L-2 32 M12 21 L14 30", ink, 2);
}

export function citrus(a: Illustration, x: number, y: number, color: string) {
  a.oval(x, y, 12, 12, color, ink, 2);
  a.line(`M${x - 5} ${y - 3} q2 -5 7 -5`, cream, 2.3);
  a.shape(`M${x} ${y - 11} q3 -12 13 -9 q-1 7 -13 9`, green, ink, 1.7);
}

export function sideHatch(a: Illustration, x: number, y: number, count: number, color = ink) {
  for (let i = 0; i < count; i += 1) {
    const offset = x + i * 8;
    a.line(`M${offset} ${y} l-4 7`, color, 1.6);
  }
}

