// Standalone verification script for Headless Canvas draw() rendering loop,
// letterboxing math, finite coordinate assertions (NaN / Infinity guard), and
//
// Run: npx tsx scripts/canvas-render-check.ts

import { existsSync, readFileSync } from "node:fs";
import { VIRTUAL_VIEWPORT } from "@derasarium/shared";
import { PrismDropEngine } from "../games/prism-drop/engine";
import { PenaltyClashEngine } from "../games/penalty-clash/engine";
import { StackTowerEngine } from "../games/stack-tower/engine";
import { Blitz2048Engine } from "../games/2048-blitz/engine";
import { NeonSnakeEngine } from "../games/neon-snake/engine";
import { HEIST_COLORS, HEIST_LOCALES } from "../games/memory-heist/constants";
import { MemoryHeistEngine } from "../games/memory-heist/engine";
import { BrickBreakerEngine } from "../games/brick-breaker/engine";
import { BlitzChessEngine } from "../games/blitz-chess/engine";
import { Connect4Engine } from "../games/connect-4/engine";
import { CheckersEngine } from "../games/checkers/engine";

let failures = 0;
let totalVerifiedDrawCalls = 0;

function check(label: string, pass: boolean, detail?: string) {
  if (pass) {
    console.log(`  PASS  ${label}`);
  } else {
    failures++;
    console.log(`  FAIL  ${label}${detail ? ` — ${detail}` : ""}`);
  }
}

// ---------------------------------------------------------------------------
// Mock CanvasRenderingContext2D with Strict Finite Number Guard
// ---------------------------------------------------------------------------
function createMockCanvasContext(onFill?: (style: CanvasRenderingContext2D["fillStyle"]) => void) {
  function assertFinite(methodName: string, ...args: Array<{ name: string; val: unknown }>) {
    for (const { name, val } of args) {
      if (typeof val === "number" && !Number.isFinite(val)) {
        throw new Error(`NaN/Infinite canvas coordinate in ${methodName} [${name} = ${val}]`);
      }
    }
    totalVerifiedDrawCalls++;
  }

  const mockCtx = {
    fillStyle: "#000000",
    strokeStyle: "#000000",
    lineWidth: 1,
    shadowColor: "transparent",
    shadowBlur: 0,
    globalAlpha: 1,
    font: "10px sans-serif",
    textAlign: "left" as CanvasTextAlign,
    textBaseline: "alphabetic" as CanvasTextBaseline,

    measureText(text: string) {
      assertFinite("measureText");
      return { width: text.length * 10 };
    },
    clearRect(x: number, y: number, w: number, h: number) {
      assertFinite("clearRect", { name: "x", val: x }, { name: "y", val: y }, { name: "w", val: w }, { name: "h", val: h });
    },
    fillRect(x: number, y: number, w: number, h: number) {
      assertFinite("fillRect", { name: "x", val: x }, { name: "y", val: y }, { name: "w", val: w }, { name: "h", val: h });
      onFill?.(this.fillStyle);
    },
    strokeRect(x: number, y: number, w: number, h: number) {
      assertFinite("strokeRect", { name: "x", val: x }, { name: "y", val: y }, { name: "w", val: w }, { name: "h", val: h });
    },
    rect(x: number, y: number, w: number, h: number) {
      assertFinite("rect", { name: "x", val: x }, { name: "y", val: y }, { name: "w", val: w }, { name: "h", val: h });
    },
    roundRect(x: number, y: number, w: number, h: number) {
      assertFinite("roundRect", { name: "x", val: x }, { name: "y", val: y }, { name: "w", val: w }, { name: "h", val: h });
    },
    beginPath() {
      totalVerifiedDrawCalls++;
    },
    moveTo(x: number, y: number) {
      assertFinite("moveTo", { name: "x", val: x }, { name: "y", val: y });
    },
    lineTo(x: number, y: number) {
      assertFinite("lineTo", { name: "x", val: x }, { name: "y", val: y });
    },
    arc(x: number, y: number, radius: number, _startAngle: number, _endAngle: number) {
      assertFinite("arc", { name: "x", val: x }, { name: "y", val: y }, { name: "radius", val: radius });
    },
    closePath() {
      totalVerifiedDrawCalls++;
    },
    stroke() {
      totalVerifiedDrawCalls++;
    },
    fill() {
      totalVerifiedDrawCalls++;
      onFill?.(this.fillStyle);
    },
    drawImage(_image: unknown, dx: number, dy: number, dw?: number, dh?: number) {
      assertFinite("drawImage", { name: "dx", val: dx }, { name: "dy", val: dy }, { name: "dw", val: dw ?? 0 }, { name: "dh", val: dh ?? 0 });
    },
    fillText(_text: string, x: number, y: number) {
      assertFinite("fillText", { name: "x", val: x }, { name: "y", val: y });
    },
    strokeText(_text: string, x: number, y: number) {
      assertFinite("strokeText", { name: "x", val: x }, { name: "y", val: y });
    },
    setTransform(a: number, b: number, c: number, d: number, e: number, f: number) {
      assertFinite("setTransform", { name: "a", val: a }, { name: "b", val: b }, { name: "c", val: c }, { name: "d", val: d }, { name: "e", val: e }, { name: "f", val: f });
    },
    transform(a: number, b: number, c: number, d: number, e: number, f: number) {
      assertFinite("transform", { name: "a", val: a }, { name: "b", val: b }, { name: "c", val: c }, { name: "d", val: d }, { name: "e", val: e }, { name: "f", val: f });
    },
    save() {
      totalVerifiedDrawCalls++;
    },
    restore() {
      totalVerifiedDrawCalls++;
    },
  } as unknown as CanvasRenderingContext2D;

  return mockCtx;
}

// ---------------------------------------------------------------------------
// Test 1: Fixed Virtual Resolution Letterboxing Math Validation
// ---------------------------------------------------------------------------
console.log("Test 1: Fixed Virtual Resolution Letterboxing Math Validation\n");

function calculateLetterboxDimensions(containerW: number, containerH: number) {
  const targetRatio = VIRTUAL_VIEWPORT.width / VIRTUAL_VIEWPORT.height;
  const containerRatio = containerW / containerH;
  let displayW: number;
  let displayH: number;

  if (containerRatio > targetRatio) {
    displayH = containerH;
    displayW = containerH * targetRatio;
  } else {
    displayW = containerW;
    displayH = containerW / targetRatio;
  }
  return { displayW, displayH, ratio: displayW / displayH };
}

{
  const viewports = [
    { w: 1920, h: 1080, label: "1080p Desktop" },
    { w: 1024, h: 768, label: "Tablet 4:3" },
    { w: 375, h: 812, label: "Mobile Portrait" },
    { w: 2560, h: 1080, label: "Ultrawide 21:9" },
  ];

  let mathPass = true;
  for (const vp of viewports) {
    const { displayW, displayH, ratio } = calculateLetterboxDimensions(vp.w, vp.h);
    const valid = Number.isFinite(displayW) && Number.isFinite(displayH) && Math.abs(ratio - 16 / 9) < 0.001;
    if (!valid) mathPass = false;
  }

  check("Letterboxing maintains 16:9 logical aspect ratio across all viewports", mathPass);
  check("Virtual resolution matches canonical 1280x720 constant", VIRTUAL_VIEWPORT.width === 1280 && VIRTUAL_VIEWPORT.height === 720);
}

// ---------------------------------------------------------------------------
// Test 3.6: Prism Drop 300-Frame Headless Canvas draw() Suite
// ---------------------------------------------------------------------------
console.log("\nTest 3.6: Prism Drop 300-Frame Headless Canvas draw() Suite\n");

{
  const mockCtx = createMockCanvasContext();
  const engine = new PrismDropEngine(98765432);
  engine.resize(VIRTUAL_VIEWPORT.width, VIRTUAL_VIEWPORT.height);
  engine.reset();

  const initialCallCount = totalVerifiedDrawCalls;
  let thrownError: Error | null = null;

  try {
    for (let frame = 0; frame < 300; frame++) {
      const phase = frame % 60;
      const dropIndex = Math.floor(frame / 60);
      engine.update(1 / 60, {
        moveLeft: dropIndex % 2 === 0 && (phase === 4 || phase === 8 || phase === 12),
        moveRight: dropIndex % 2 === 1 && (phase === 4 || phase === 8 || phase === 12),
        rotateCw: phase === 16,
        hardDrop: phase === 45,
        holdPiece: frame === 20,
      });
      engine.render(mockCtx);
    }
  } catch (err) {
    thrownError = err as Error;
  }

  check(
    "Prism Drop board dimensions stay valid (200 cells) and score rises on hard drops",
    engine.board.length === 200 && engine.score > 0 && !engine.gameOver,
    `boardLen=${engine.board.length}, score=${engine.score}, gameOver=${engine.gameOver}`,
  );

  const callsInRun = totalVerifiedDrawCalls - initialCallCount;
  check("Prism Drop 300 frames execute with 0 thrown exceptions", thrownError === null, thrownError?.message);
  check("Prism Drop verified draw calls > 1,000 without NaN/Infinity", callsInRun > 1000, `Recorded ${callsInRun} calls`);
}

// ---------------------------------------------------------------------------
// Test 3.7: Penalty Clash 300-Frame Headless Canvas draw() Suite
// ---------------------------------------------------------------------------
console.log("\nTest 3.7: Penalty Clash 300-Frame Headless Canvas draw() Suite\n");

{
  const mockCtx = createMockCanvasContext();
  const engine = new PenaltyClashEngine(12345678);
  engine.resize(VIRTUAL_VIEWPORT.width, VIRTUAL_VIEWPORT.height);
  engine.reset();

  const initialCallCount = totalVerifiedDrawCalls;
  let thrownError: Error | null = null;

  try {
    for (let frame = 0; frame < 300; frame++) {
      const phase = frame % 120;
      engine.update(1 / 60, {
        aimRight: phase < 20,
        aimUp: phase < 15,
        chargeHeld: phase >= 20 && phase < 50,
        timingTap: phase === 64,
        diveX: 0.65,
        diveY: 0.72,
        diveTrigger: phase === 75,
        skipReplay: phase === 110,
      });
      engine.render(mockCtx);
    }
  } catch (err) {
    thrownError = err as Error;
  }

  const callsInRun = totalVerifiedDrawCalls - initialCallCount;
  check("Penalty Clash 300 frames execute with 0 thrown exceptions", thrownError === null, thrownError?.message);
  check("Penalty Clash verified draw calls > 1,000 without NaN/Infinity", callsInRun > 1000, `Recorded ${callsInRun} calls`);
}

// ---------------------------------------------------------------------------
// Test 3.75: Stack Tower 300-Frame Headless Canvas draw() Suite
// ---------------------------------------------------------------------------
console.log("\nTest 3.75: Stack Tower 300-Frame Headless Canvas draw() Suite\n");

{
  const mockCtx = createMockCanvasContext();
  const engine = new StackTowerEngine(24681357);
  engine.resize(VIRTUAL_VIEWPORT.width, VIRTUAL_VIEWPORT.height);
  engine.reset();

  const initialCallCount = totalVerifiedDrawCalls;
  let thrownError: Error | null = null;

  try {
    for (let frame = 0; frame < 300; frame++) {
      const top = engine.tower[engine.tower.length - 1];
      const shouldDrop = !engine.gameOver && Math.abs(engine.activeBlock.x - top.x) <= 6;
      engine.update(1 / 60, { drop: shouldDrop });
      engine.render(mockCtx);
    }
  } catch (err) {
    thrownError = err as Error;
  }

  const callsInRun = totalVerifiedDrawCalls - initialCallCount;
  check("Stack Tower 300 frames execute with 0 thrown exceptions", thrownError === null, thrownError?.message);
  check("Stack Tower verified draw calls > 1,000 without NaN/Infinity", callsInRun > 1000, `Recorded ${callsInRun} calls`);
  check("Stack Tower places blocks and scores deterministically", engine.blocksPlaced > 0 && engine.score > 0, `blocks=${engine.blocksPlaced}, score=${engine.score}`);
}

// ---------------------------------------------------------------------------
// Test 3.76: Seeded 2048 Blitz 300-Frame Headless Canvas draw() Suite
// ---------------------------------------------------------------------------
console.log("\nTest 3.76: Seeded 2048 Blitz 300-Frame Headless Canvas draw() Suite\n");

{
  const mockCtx = createMockCanvasContext();
  const engine = new Blitz2048Engine(13572468);
  engine.resize(VIRTUAL_VIEWPORT.width, VIRTUAL_VIEWPORT.height);
  engine.reset();

  const initialCallCount = totalVerifiedDrawCalls;
  let thrownError: Error | null = null;

  try {
    for (let frame = 0; frame < 300; frame++) {
      const phase = frame % 20;
      engine.update(1 / 60, {
        moveLeft: phase === 0,
        moveDown: phase === 5,
        moveRight: phase === 10,
        moveUp: phase === 15,
      });
      engine.render(mockCtx);
    }
  } catch (err) {
    thrownError = err as Error;
  }

  const callsInRun = totalVerifiedDrawCalls - initialCallCount;
  check("Seeded 2048 Blitz 300 frames execute with 0 thrown exceptions", thrownError === null, thrownError?.message);
  check("Seeded 2048 Blitz verified draw calls > 1,000 without NaN/Infinity", callsInRun > 1000, `Recorded ${callsInRun} calls`);
  check("Seeded 2048 Blitz executes valid moves and merges deterministically", engine.moves > 0 && engine.score > 0 && engine.bestTile >= 4, `moves=${engine.moves}, score=${engine.score}, bestTile=${engine.bestTile}`);
}

// ---------------------------------------------------------------------------
// Test 3.77: Neon Snake 300-Frame Headless Canvas draw() Suite
// ---------------------------------------------------------------------------
console.log("\nTest 3.77: Neon Snake 300-Frame Headless Canvas draw() Suite\n");

{
  const mockCtx = createMockCanvasContext();
  const engine = new NeonSnakeEngine(97531246);
  engine.resize(VIRTUAL_VIEWPORT.width, VIRTUAL_VIEWPORT.height);
  engine.reset();

  const initialCallCount = totalVerifiedDrawCalls;
  let thrownError: Error | null = null;

  try {
    for (let frame = 0; frame < 300; frame++) {
      const phase = frame % 120;
      engine.update(1 / 60, {
        moveDown: phase === 30,
        moveLeft: phase === 60,
        moveUp: phase === 90,
        moveRight: phase === 0,
      });
      engine.render(mockCtx);
    }
  } catch (err) {
    thrownError = err as Error;
  }

  const callsInRun = totalVerifiedDrawCalls - initialCallCount;
  check("Neon Snake 300 frames execute with 0 thrown exceptions", thrownError === null, thrownError?.message);
  check("Neon Snake verified draw calls > 1,000 without NaN/Infinity", callsInRun > 1000, `Recorded ${callsInRun} calls`);
  check("Neon Snake stays alive on square loop without false reversal collision", !engine.gameOver && engine.snake.length >= 4, `gameOver=${engine.gameOver}, len=${engine.snake.length}`);
}

// ---------------------------------------------------------------------------
// Exercise both pickup effects without changing gameplay state during drawing.
{
  const ctx = createMockCanvasContext();
  const game = new NeonSnakeEngine(84);
  game.orbsEaten = 4;
  game.food = { x: 11, y: 9 };
  game.render(ctx);
  for (let i = 0; i < 9; i++) game.update(1 / 60, {});
  const snapshot = () => JSON.stringify([game.score, game.snake, game.food, game.bonusFood, game.bonusFoodTicks, game.tickCount]);
  const afterApple = snapshot();
  game.render(ctx);
  check("Drawing the fifth apple pickup preserves the bonus and snake", game.score === 100 && !!game.bonusFood && snapshot() === afterApple);
  game.bonusFood = { x: 12, y: 9 };
  game.food = { x: 1, y: 1 };
  for (let i = 0; i < 8; i++) game.update(1 / 60, {});
  const afterBonus = snapshot();
  game.render(ctx);
  check("Golden apple effect preserves score and length", game.score === 400 && game.snake.length === 5 && snapshot() === afterBonus);
}

// Test 3.78: Memory Heist 300-Frame Headless Canvas draw() Suite
// ---------------------------------------------------------------------------
console.log("\nTest 3.78: Memory Heist 300-Frame Headless Canvas draw() Suite\n");

{
  const mockCtx = createMockCanvasContext();
  const engine = new MemoryHeistEngine(11223344, 1, "academy", "hat_count");
  engine.resize(VIRTUAL_VIEWPORT.width, VIRTUAL_VIEWPORT.height);
  engine.reset();

  const initialCallCount = totalVerifiedDrawCalls;
  let thrownError: Error | null = null;
  let sawObserve = false;
  let sawQuestion = false;
  let sawReveal = false;

  try {
    // Run 600 frames across 8s observe -> question -> answer -> reveal
    for (let frame = 0; frame < 600; frame++) {
      if (engine.phase === "observe") sawObserve = true;
      if (engine.phase === "question") {
        sawQuestion = true;
        const secret = engine.getCurrentRoundSecret();
        if (secret?.diamondTarget) {
          engine.update(1 / 60, { pinX:secret.diamondTarget.x,pinY:secret.diamondTarget.y,confirmPin:true });
        } else if (secret && secret.correctOptionIndex !== undefined && !engine.lockedAnswer) {
          engine.update(1 / 60, { selectOption: secret.correctOptionIndex });
        } else {
          engine.update(1 / 60, {});
        }
      } else {
        engine.update(1 / 60, {});
      }
      if (engine.phase === "reveal") sawReveal = true;
      engine.render(mockCtx);
    }
  } catch (err) {
    thrownError = err as Error;
  }

  const callsInRun = totalVerifiedDrawCalls - initialCallCount;
  check("Memory Heist 600 frames execute with 0 thrown exceptions", thrownError === null, thrownError?.message);
  check("Memory Heist verified draw calls > 1,000 without NaN/Infinity", callsInRun > 1000, `Recorded ${callsInRun} calls`);
  check("Memory Heist renders observe, question, and reveal phases and scores deterministically", sawObserve && sawQuestion && sawReveal && engine.score > 0, `obs=${sawObserve} q=${sawQuestion} rev=${sawReveal} score=${engine.score}`);
}

{
  const atlas = readFileSync(new URL("../packages/client/public/games/memory-heist/cast.webp", import.meta.url));
  // VP8X stores the canvas bounds minus one. Include the last row of four collectibles.
  check("Memory Heist atlas contains the full cast, six cars and all twelve items",
    atlas.toString("ascii", 12, 16) === "VP8X" && atlas.readUIntLE(24, 3) + 1 === 960 &&
    atlas.readUIntLE(27, 3) + 1 === 1072 + 3 * 132);
}

for (const locale of HEIST_LOCALES) {
  const path = new URL(`../packages/client/public/games/memory-heist/${locale.id}.webp`, import.meta.url);
  const image = existsSync(path) ? readFileSync(path) : undefined;
  const isWebp = image?.toString("ascii", 0, 4) === "RIFF" && image.toString("ascii", 8, 12) === "WEBP";
  check(`Memory Heist ${locale.id} has a WebP background`, isWebp);
}

{
  const engine = new MemoryHeistEngine(11223344, 1, "academy", "car_color");
  const scene = engine.activeScene;
  const sourceCar = scene?.cars[0];
  if (scene && sourceCar) {
    const car = { ...sourceCar, x: 0.5, y: 0.76, colorHex: "#a13921" };
    engine.activeScene = {
      ...scene,
      people: [],
      props: [],
      cars: [car],
      diamond: { x: car.x, y: car.y, size: scene.diamond.size },
    };
    const snapshot = () => JSON.stringify([engine.phase, engine.remainingMs, engine.tickCount, engine.score, engine.activeScene]);
    const before = snapshot();
    const fills: Array<CanvasRenderingContext2D["fillStyle"]> = [];
    const ctx = createMockCanvasContext((style) => fills.push(style));
    let rendered = false;
    try {
      engine.render(ctx);
      rendered = true;
    } catch {
      // Keep the assertion output free of scene coordinates.
    }
    check("Memory Heist headless render preserves observe state", rendered && engine.phase === "observe" && snapshot() === before);
    const carFill = fills.lastIndexOf(car.colorHex);
    check("Memory Heist renders the diamond above an overlapping car", rendered && carFill >= 0 && fills.lastIndexOf(HEIST_COLORS.sky) > carFill);
  } else {
    check("Memory Heist observe fixture contains a parked car", false);
  }
}

// ---------------------------------------------------------------------------
// Test 3.79: Brick Breaker 300-Frame Headless Canvas draw() Suite
// ---------------------------------------------------------------------------
console.log("\nTest 3.79: Brick Breaker 300-Frame Headless Canvas draw() Suite\n");

{
  const mockCtx = createMockCanvasContext();
  const engine = new BrickBreakerEngine(55667788);
  engine.resize(VIRTUAL_VIEWPORT.width, VIRTUAL_VIEWPORT.height);
  engine.reset();

  const initialCallCount = totalVerifiedDrawCalls;
  let thrownError: Error | null = null;

  try {
    for (let frame = 0; frame < 300; frame++) {
      engine.update(1 / 60, {
        left: engine.ballX < engine.paddleX - 6,
        right: engine.ballX > engine.paddleX + 6,
      });
      engine.render(mockCtx);
    }
  } catch (err) {
    thrownError = err as Error;
  }

  const callsInRun = totalVerifiedDrawCalls - initialCallCount;
  check("Brick Breaker 300 frames execute with 0 thrown exceptions", thrownError === null, thrownError?.message);
  check("Brick Breaker verified draw calls > 1,000 without NaN/Infinity", callsInRun > 1000, `Recorded ${callsInRun} calls`);
  check("Brick Breaker tracks paddle, hits bricks, and scores deterministically", engine.score > 0 && engine.lives > 0, `score=${engine.score}, lives=${engine.lives}`);
}

// ---------------------------------------------------------------------------
// Test 3.80: Blitz Chess 300-Frame Headless Canvas draw() Suite
// ---------------------------------------------------------------------------
console.log("\nTest 3.80: Blitz Chess 300-Frame Headless Canvas draw() Suite\n");

{
  const mockCtx = createMockCanvasContext();
  const engine = new BlitzChessEngine(77889900);
  engine.resize(VIRTUAL_VIEWPORT.width, VIRTUAL_VIEWPORT.height);
  engine.reset();

  const initialCallCount = totalVerifiedDrawCalls;
  let thrownError: Error | null = null;

  try {
    for (let frame = 0; frame < 300; frame++) {
      if (frame > 0 && frame % 60 === 0 && !engine.gameOver && engine.getActiveTurn() === "w") {
        const m = engine.getFirstLegalWhiteMove();
        engine.update(1 / 60, m ? { moveFrom: m.from, moveTo: m.to } : {});
      } else {
        engine.update(1 / 60, {});
      }
      engine.render(mockCtx);
    }
  } catch (err) {
    thrownError = err as Error;
  }

  const callsInRun = totalVerifiedDrawCalls - initialCallCount;
  check("Blitz Chess 300 frames execute with 0 thrown exceptions", thrownError === null, thrownError?.message);
  check("Blitz Chess verified draw calls > 1,000 without NaN/Infinity", callsInRun > 1000, `Recorded ${callsInRun} calls`);
  check("Blitz Chess executes player moves and deterministic AI responses", engine.turnNumber >= 4, `turnNumber=${engine.turnNumber}`);
}

// ---------------------------------------------------------------------------
// Test 3.81: Connect 4 300-Frame Headless Canvas draw() Suite
// ---------------------------------------------------------------------------
console.log("\nTest 3.81: Connect 4 300-Frame Headless Canvas draw() Suite\n");

{
  const mockCtx = createMockCanvasContext();
  const engine = new Connect4Engine(77771111);
  engine.resize(VIRTUAL_VIEWPORT.width, VIRTUAL_VIEWPORT.height);
  engine.reset();

  const initialCallCount = totalVerifiedDrawCalls;
  let thrownError: Error | null = null;

  try {
    const dropOrder = [3, 2, 4, 1, 5];
    let dropIdx = 0;
    for (let frame = 0; frame < 300; frame++) {
      const shouldDrop = frame > 0 && frame % 55 === 0 && !engine.gameOver && engine.activePlayer === 1;
      const col = dropOrder[dropIdx % dropOrder.length];
      if (shouldDrop && engine.canDropInColumn(col)) {
        dropIdx++;
        engine.update(1 / 60, { dropCol: col });
      } else {
        engine.update(1 / 60, {});
      }
      engine.render(mockCtx);
    }
  } catch (err) {
    thrownError = err as Error;
  }

  const callsInRun = totalVerifiedDrawCalls - initialCallCount;
  check("Connect 4 300 frames execute with 0 thrown exceptions", thrownError === null, thrownError?.message);
  check("Connect 4 verified draw calls > 1,000 without NaN/Infinity", callsInRun > 1000, `Recorded ${callsInRun} calls`);
  check("Connect 4 executes player drops and deterministic AI responses", engine.turnNumber >= 4, `turnNumber=${engine.turnNumber}`);
}

// ---------------------------------------------------------------------------
// Test 3.82: Checkers 300-Frame Headless Canvas draw() Suite
// ---------------------------------------------------------------------------
console.log("\nTest 3.82: Checkers 300-Frame Headless Canvas draw() Suite\n");

{
  const mockCtx = createMockCanvasContext();
  const engine = new CheckersEngine(88882222);
  engine.resize(VIRTUAL_VIEWPORT.width, VIRTUAL_VIEWPORT.height);
  engine.reset();

  const initialCallCount = totalVerifiedDrawCalls;
  let thrownError: Error | null = null;

  try {
    for (let frame = 0; frame < 300; frame++) {
      if (frame > 0 && frame % 55 === 0 && !engine.gameOver && engine.activePlayer === 1) {
        const move = engine.getFirstLegalP1Move();
        engine.update(1 / 60, move ? { from: move.from, to: move.to } : {});
      } else {
        engine.update(1 / 60, {});
      }
      engine.render(mockCtx);
    }
  } catch (err) {
    thrownError = err as Error;
  }

  const callsInRun = totalVerifiedDrawCalls - initialCallCount;
  check("Checkers 300 frames execute with 0 thrown exceptions", thrownError === null, thrownError?.message);
  check("Checkers verified draw calls > 1,000 without NaN/Infinity", callsInRun > 1000, `Recorded ${callsInRun} calls`);
  check("Checkers executes player moves and deterministic AI responses", engine.turnNumber >= 4, `turnNumber=${engine.turnNumber}`);
}

// ---------------------------------------------------------------------------
// Replay drivers were retired; each active game renderer is exercised directly above.

console.log(`\nTotal verified canvas draw operations: ${totalVerifiedDrawCalls}`);
console.log(`${failures === 0 ? "ALL PASS" : `${failures} FAILURE(S)`}`);
process.exit(failures === 0 ? 0 : 1);
