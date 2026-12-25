import assert from "node:assert/strict";
import { createCanvas, loadImage } from "@napi-rs/canvas";
import { renderPair, sceneNames, variantCount } from "../packages/server/src/spot/art";

const width = 800;
const height = 600;
const pngSignature = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
type Target = ReturnType<typeof renderPair>["targets"][number];

let passed = 0;
let failed = 0;

async function check(label: string, run: () => void | Promise<void>) {
  try {
    await run();
    console.log(`PASS ${label}`);
    passed += 1;
  } catch (error) {
    console.error(`FAIL ${label}: ${error instanceof Error ? error.message : String(error)}`);
    failed += 1;
  }
}

async function pixels(buffer: Buffer) {
  assert.deepEqual(buffer.subarray(0, 8), pngSignature);
  const image = await loadImage(buffer);
  assert.equal(image.width, width);
  assert.equal(image.height, height);
  const canvas = createCanvas(width, height);
  const ctx = canvas.getContext("2d");
  ctx.drawImage(image, 0, 0);
  return ctx.getImageData(0, 0, width, height).data;
}

function normalizedDistance(x: number, y: number, target: Target) {
  return ((x - target.x) / target.rx) ** 2 + ((y - target.y) / target.ry) ** 2;
}

function verifyGeometry(targets: Target[]) {
  for (let i = 0; i < targets.length; i += 1) {
    const target = targets[i];
    assert.ok(target.rx >= 0.05 && target.ry > 0);
    const { x, y, rx, ry } = target;
    assert.ok(x >= rx && x + rx <= 1 && y >= ry && y + ry <= 1, `ellipse ${i} crosses the frame`);
    for (const other of targets.slice(0, i)) {
      const distance = ((x - other.x) / (rx + other.rx)) ** 2 + ((y - other.y) / (ry + other.ry)) ** 2;
      assert.ok(distance > 1, `ellipse ${i} overlaps another variant`);
    }
  }
}

function verifyDiff(before: Uint8ClampedArray, after: Uint8ClampedArray, targets: Target[]) {
  const stats = targets.map(() => ({ visible: 0, left: width, right: 0, top: height, bottom: 0 }));
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const i = (y * width + x) * 4;
      assert.ok(before[i + 3] === 255 && after[i + 3] === 255, "non-opaque frame");
      const contrast = Math.max(
        Math.abs(before[i] - after[i]),
        Math.abs(before[i + 1] - after[i + 1]),
        Math.abs(before[i + 2] - after[i + 2]),
      );
      if (contrast === 0) continue;

      const owner = targets.findIndex(target => normalizedDistance((x + 0.5) / width, (y + 0.5) / height, target) <= 1);
      assert.ok(owner >= 0, `changed pixel (${x}, ${y}) is outside the exposed target bounds`);
      if (contrast < 42) continue;

      const area = stats[owner];
      area.visible += 1;
      area.left = Math.min(area.left, x);
      area.right = Math.max(area.right, x);
      area.top = Math.min(area.top, y);
      area.bottom = Math.max(area.bottom, y);
    }
  }
  stats.forEach(({ visible, left, right, top, bottom }, index) => {
    assert.ok(visible >= 170, `difference ${index} has only ${visible} high-contrast pixels`);
    assert.ok(right - left >= 14 && bottom - top >= 12, `difference ${index} is too narrow at phone size`);
  });
}

async function main() {
  await check("scene library has six distinct named illustrations", () => {
    assert.ok(sceneNames.length >= 6);
    assert.equal(new Set(sceneNames).size, sceneNames.length);
  });

  for (const [index, name] of sceneNames.entries()) {
    await check(`${name} has at least ten disjoint and bounded tap areas`, () => {
      const count = variantCount(index);
      assert.ok(count >= 10);
      const targets = Array.from({ length: count }, (_, variant) => {
        const variants = Array.from({ length: 5 }, (__, offset) => (variant + offset) % count);
        return renderPair(index, variants).targets[0];
      });
      verifyGeometry(targets);
    });

    let original: Buffer | undefined;
    const count = variantCount(index);
    for (let start = 0; start < count; start += 5) {
      const variants = Array.from({ length: 5 }, (_, offset) => (start + offset) % count);
      await check(`${name} variants ${variants.join(", ")} have exactly five visible localized changes`, async () => {
        const { a, b, targets } = renderPair(index, variants);
        original ??= a;
        assert.deepEqual(a, original);
        assert.equal(targets.length, 5);
        verifyDiff(await pixels(a), await pixels(b), targets);
      });
    }
  }

  await check("renderer rejects missing, repeated and unknown choices", () => {
    assert.throws(() => renderPair(-1, [0, 1, 2, 3, 4]), RangeError);
    assert.throws(() => renderPair(0, [0, 1, 2, 3]), RangeError);
    assert.throws(() => renderPair(0, [0, 1, 2, 3, 3]), RangeError);
    assert.throws(() => renderPair(0, [0, 1, 2, 3, variantCount(0)]), RangeError);
  });

  console.log(`Spot artwork: ${passed} passed, ${failed} failed`);
  if (failed) process.exitCode = 1;
}

void main();

