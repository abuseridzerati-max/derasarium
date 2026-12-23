import * as T from "three";
import { BALL_RADIUS, GOAL_HEIGHT, HALF_GOAL } from "./scene-environment";
import type { Player } from "./scene-player";

type WorldPoint = [number, number, number];

export function drawFallback(
  ctx: CanvasRenderingContext2D,
  width: number,
  height: number,
  dpr: number,
  camera: T.Camera,
  striker: Player,
  keeper: Player,
  ball: T.Vector3,
) {
  const projected = new T.Vector3();
  const world = new T.Vector3();
  const project = (x: number, y: number, z: number) => {
    projected.set(x, y, z).project(camera);
    return [(projected.x + 1) * width / 2, (1 - projected.y) * height / 2] as const;
  };
  function line(points: WorldPoint[], color: string, thickness = 1) {
    ctx.beginPath();
    points.forEach((point, index) => {
      const [x, y] = project(...point);
      if (!index) ctx.moveTo(x, y);
      else ctx.lineTo(x, y);
    });
    ctx.strokeStyle = color;
    ctx.lineWidth = thickness;
    ctx.stroke();
  }
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  const sky = ctx.createLinearGradient(0, 0, 0, height * .54);
  sky.addColorStop(0, "#0d1829");
  sky.addColorStop(1, "#374653");
  ctx.fillStyle = sky;
  ctx.fillRect(0, 0, width, height);
  for (let row = 0; row < 12; row += 1) {
    const y = .43 + row * .26;
    const z = -5.3 - row * .59;
    const [left, top] = project(-60, y, z);
    const [right] = project(60, y, z);
    ctx.fillStyle = row % 2 ? "#304352" : "#243543";
    ctx.fillRect(left, top, right - left, height * .046);
    for (let i = -42; i <= 42; i += 1) {
      const [x, yy] = project(i * .63, y + .025 + Math.sin(i * 9 + row) * .044, z);
      ctx.fillStyle = (i * i + row) % 5 ? "#718184" : "#b29260";
      ctx.fillRect(x, yy, 1.6, 2);
    }
  }
  for (const side of [-1, 1]) {
    const [x, y] = project(side * 6.2, 4.54, -13.22);
    const radius = Math.max(19, width * .125);
    const glare = ctx.createRadialGradient(x, y, 0, x, y, radius);
    glare.addColorStop(0, "rgba(227,249,255,.93)");
    glare.addColorStop(.16, "rgba(193,224,255,.55)");
    glare.addColorStop(1, "rgba(117,179,231,0)");
    ctx.fillStyle = glare;
    ctx.fillRect(x - radius, y - radius, radius * 2, radius * 2);
  }
  const [, ground] = project(0, 0, -4.5);
  const pitch = ctx.createLinearGradient(0, ground, 0, Math.max(ground + 1, height));
  pitch.addColorStop(0, "#395c42");
  pitch.addColorStop(1, "#183f32");
  ctx.fillStyle = pitch;
  ctx.fillRect(0, ground, width, height);
  for (let i = 0; i < 5; i += 1) {
    const [, back] = project(0, 0, i * 3.4 - 4.5);
    const [, front] = project(0, 0, Math.min(i * 3.4 - 2.8, camera.position.z - .08));
    ctx.fillStyle = "#becf8710";
    ctx.fillRect(0, back, width, front - back);
  }
  for (const x of [-15, -9, -3, 3, 9, 15]) {
    const [left, top] = project(x - 2.93, .66, -4.4);
    const [right, bottom] = project(x + 2.93, .04, -4.4);
    ctx.fillStyle = "#132c32";
    ctx.fillRect(left, top, right - left, bottom - top);
    ctx.fillStyle = "#dfbb79";
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.font = `700 ${Math.max(6, (bottom - top) * .48)}px Georgia, serif`;
    ctx.fillText("DERASARIUM", (left + right) / 2, (top + bottom) / 2);
  }
  line([[-32, 0, 0], [32, 0, 0]], "#d0dfb99c", 1.5);
  line([[-9.17, 0, 0], [-9.17, 0, 5.5], [9.17, 0, 5.5], [9.17, 0, 0]], "#d0dfb99c", 1.5);
  const meshColor = "#d8e1d54a";
  for (let i = 0; i <= 30; i += 1) {
    const x = (i / 15 - 1) * HALF_GOAL;
    line([[x, 0, -1.8], [x, GOAL_HEIGHT - .21, -1.05], [x, GOAL_HEIGHT, 0]], meshColor);
  }
  for (let i = 0; i <= 12; i += 1) {
    const y = i / 12 * (GOAL_HEIGHT - .21);
    const z = -1.8 + i / 12 * .75;
    line([[-HALF_GOAL, y, z], [HALF_GOAL, y, z]], meshColor);
  }
  for (const x of [-HALF_GOAL, HALF_GOAL]) {
    line([[x, 0, 0], [x, 0, -1.8], [x, GOAL_HEIGHT - .21, -1.05], [x, GOAL_HEIGHT, 0]], "#cad9d398");
  }
  line([[-HALF_GOAL, 0, 0], [-HALF_GOAL, GOAL_HEIGHT, 0], [HALF_GOAL, GOAL_HEIGHT, 0], [HALF_GOAL, 0, 0]], "#eff3e7", Math.max(2, width * .009));

  function athlete(player: Player) {
    player.root.updateMatrixWorld(true);
    const root = player.root.position;
    const distance = Math.hypot(root.z - camera.position.z, root.x - camera.position.x);
    if (root.z > camera.position.z - .23) return;
    const [x, y] = project(root.x, .02, root.z);
    const [top, topY] = project(root.x + .18, .38, root.z);
    const size = Math.min(width / 4, Math.abs(top - x) + Math.abs(topY - y) / 3);
    const jersey = `#${player.shirt.color.getHexString()}`;
    const socks = `#${player.socks.color.getHexString()}`;
    const pants = `#${player.shorts.color.getHexString()}`;
    ctx.fillStyle = "#102a23a0";
    ctx.beginPath();
    ctx.ellipse(x, y, size * 1.5, size * .41, 0, 0, Math.PI * 2);
    ctx.fill();
    function location(joint: T.Object3D, x = 0, y = 0, z = 0): WorldPoint {
      world.set(x, y, z).applyMatrix4(joint.matrixWorld);
      return [world.x, world.y, world.z];
    }
    function circle(joint: T.Object3D, radius: number, color: string) {
      const [x, y] = project(...location(joint));
      ctx.fillStyle = color;
      ctx.beginPath();
      ctx.arc(x, y, radius, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.lineCap = "round";
    for (const leg of player.legs) {
      line([location(leg.hip), location(leg.knee)], pants, size * .58);
      line([location(leg.knee), location(leg.ankle)], socks, size * .37);
      line([location(leg.ankle), location(leg.ankle, 0, 0, -.12)], "#e3dccc", size * .28);
    }
    for (const arm of player.arms) {
      line([location(arm.shoulder), location(arm.elbow)], jersey, size * .48);
      line([location(arm.elbow), location(arm.hand)], player === keeper ? jersey : "#976043", size * .31);
      circle(arm.hand, size * .22, player === keeper ? "#f6ecc8" : "#976043");
    }
    line([location(player.body, 0, .025), location(player.body, 0, .38)], jersey, size * 1.45);
    circle(player.head, size * .41, "#ad7855");
    if (distance > .8) {
      const [bx, by] = project(...location(player.body, 0, .19));
      ctx.fillStyle = "#f1d9a4";
      ctx.font = `800 ${Math.max(7, size * .75)}px Arial, sans-serif`;
      ctx.fillText(player === keeper ? "1" : "9", bx, by);
    }
  }
  athlete(keeper);
  athlete(striker);
  if (ball.z < camera.position.z - .08) {
    const [bx, by] = project(ball.x, ball.y, ball.z);
    const [edge] = project(ball.x + BALL_RADIUS, ball.y, ball.z);
    const [, bground] = project(ball.x, 0, ball.z);
    const radius = Math.min(22, Math.max(2, Math.abs(bx - edge)));
    ctx.fillStyle = "#10291cc0";
    ctx.beginPath();
    ctx.ellipse(bx, bground, radius * 1.25, radius * .43, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = "#f4efdf";
    ctx.beginPath();
    ctx.arc(bx, by, radius, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = "#303c4a";
    ctx.beginPath();
    for (let i = 0; i < 5; i += 1) {
      const theta = i / 5 * 2 * Math.PI - Math.PI / 2;
      const x = bx + Math.cos(theta) * radius * .51;
      const y = by + Math.sin(theta) * radius * .51;
      if (!i) ctx.moveTo(x, y);
      else ctx.lineTo(x, y);
    }
    ctx.closePath();
    ctx.fill();
  }
}

