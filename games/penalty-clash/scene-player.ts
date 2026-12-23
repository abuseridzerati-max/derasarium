import * as T from "three";
import { BALL_RADIUS, fieldShadow } from "./scene-environment";

const joint = (x: number, y: number, z: number, parent: T.Object3D) => {
  const group = new T.Group();
  group.position.set(x, y, z);
  parent.add(group);
  return group;
};

function surface(color: number, roughness = .72) {
  return new T.MeshStandardMaterial({ color, roughness });
}

function nameplate(number: string, ink: string) {
  const canvas = document.createElement("canvas");
  canvas.width = 128;
  canvas.height = 128;
  const ctx = canvas.getContext("2d");
  if (ctx) {
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.fillStyle = ink;
    ctx.font = "900 88px Arial, sans-serif";
    ctx.fillText(number, 64, 64);
  }
  const map = new T.CanvasTexture(canvas);
  map.colorSpace = T.SRGBColorSpace;
  return new T.MeshBasicMaterial({ map, transparent: true, depthWrite: false });
}

function band(geometry: T.SphereGeometry, parent: T.Object3D, material: T.Material, x: number, y: number, z: number, rx: number, ry: number, rz: number) {
  const mesh = new T.Mesh(geometry, material);
  mesh.position.set(x, y, z);
  mesh.scale.set(rx, ry, rz);
  parent.add(mesh);
  return mesh;
}

export function buildPlayer(scene: T.Scene, keeper: boolean) {
  const root = new T.Group();
  scene.add(root);
  const shadow = fieldShadow();
  shadow.scale.set(.97, .65, 1);
  scene.add(shadow);
  const body = joint(0, 0, 0, root);
  const shirt = surface(0x1b8176);
  const trim = surface(0xe2bb73);
  const shorts = surface(0x153842);
  const socks = surface(0x197265);
  const skin = surface(keeper ? 0xb37c50 : 0x9c6245, .8);
  const hair = surface(keeper ? 0x453022 : 0x201a18);
  const studs = surface(0x202728);
  const shoes = surface(keeper ? 0x292b27 : 0xe7e3ce, .56);
  const gloves = surface(0xf4f1de, .51);
  const gloveGrip = surface(0xf5c14b, .62);
  const glovePads = surface(0x262f4a);
  const sphere = new T.SphereGeometry(1, 12, 9);
  const fill = (parent: T.Object3D, material: T.Material, x: number, y: number, z: number, rx: number, ry: number, rz: number) => band(sphere, parent, material, x, y, z, rx, ry, rz);
  fill(body, shorts, 0, -.014, 0, .16, .128, .108);
  const torso = new T.Mesh(new T.CylinderGeometry(.183, .131, .384, 12), shirt);
  torso.position.y = .235;
  torso.scale.set(1.18, 1, .66);
  body.add(torso);
  fill(body, shirt, 0, .413, 0, .185, .08, .101);
  fill(body, trim, 0, .464, 0, .071, .024, .059);
  fill(body, skin, 0, .506, 0, .051, .068, .052);
  const head = joint(0, .592, 0, body);
  fill(head, skin, 0, .044, 0, .082, .112, .084);
  fill(head, skin, 0, .041, -.08, .026, .037, .035);
  fill(head, skin, 0, -.001, -.019, .061, .055, .061);
  fill(head, hair, 0, .107, .012, .084, .066, .081);
  for (const side of [-1, 1]) {
    fill(head, skin, side * .078, .046, 0, .018, .029, .018);
    fill(head, hair, side * .082, .056, -.068, .017, .007, .005);
  }

  const number = nameplate(keeper ? "1" : "9", "#f2e3b8");
  const badge = new T.Mesh(new T.PlaneGeometry(.228, .226), number);
  badge.position.set(0, .247, keeper ? -.131 : .131);
  badge.rotation.y = keeper ? Math.PI : 0;
  body.add(badge);
  const crest = new T.Mesh(new T.CircleGeometry(.029, 4), trim);
  crest.position.set(.079, .348, -.132);
  crest.rotation.y = Math.PI;
  body.add(crest);

  const arms = [-1, 1].map((side) => {
    const shoulder = joint(side * .183, .374, 0, body);
    fill(shoulder, shirt, 0, -.061, 0, .07, .102, .071);
    fill(shoulder, trim, 0, -.121, 0, .059, .028, .062);
    fill(shoulder, keeper ? shirt : skin, 0, -.172, 0, .052, .08, .052);
    const elbow = joint(0, -.22, 0, shoulder);
    fill(elbow, keeper ? shirt : skin, 0, -.088, 0, .043, .111, .046);
    fill(elbow, keeper ? glovePads : trim, 0, -.162, 0, keeper ? .061 : .046, .031, .05);
    if (keeper) fill(elbow, gloveGrip, 0, -.174, -.029, .052, .019, .032);
    const hand = joint(0, -.209, 0, elbow);
    fill(hand, keeper ? gloves : skin, 0, 0, 0, keeper ? .064 : .035, keeper ? .078 : .066, keeper ? .043 : .034);
    if (keeper) {
      fill(hand, gloveGrip, 0, -.022, -.032, .055, .039, .022);
      for (let i = -1; i <= 1; i += 1) fill(hand, gloves, i * .029, -.058, -.008, .018, .037, .023);
    }
    fill(hand, keeper ? gloves : skin, -side * .035, .007, -.008, .024, .04, .023);
    return { shoulder, elbow, hand };
  });
  const legs = [-1, 1].map((side) => {
    const hip = joint(side * .089, -.019, 0, body);
    fill(hip, shorts, 0, -.114, 0, .084, .167, .085);
    fill(hip, trim, side * .069, -.079, 0, .015, .118, .021);
    fill(hip, skin, 0, -.26, 0, .059, .137, .062);
    const knee = joint(0, -.395, .008, hip);
    fill(knee, skin, 0, -.013, -.012, .062, .089, .061);
    fill(knee, socks, 0, -.194, 0, .057, .211, .058);
    fill(knee, trim, 0, -.1, 0, .058, .024, .061);
    const ankle = joint(0, -.399, 0, knee);
    fill(ankle, shoes, 0, -.026, -.062, .059, .062, .124);
    fill(ankle, studs, 0, -.069, -.071, .057, .021, .129);
    return { hip, knee, ankle };
  });
  return { root, body, head, arms, legs, shadow, shirt, trim, shorts, socks };
}

export type Player = ReturnType<typeof buildPlayer>;

export function setKit(player: Player, home: boolean, keeper = false) {
  player.shirt.color.setHex(keeper ? 0x204ac7 : home ? 0x147e73 : 0x7d315f);
  player.trim.color.setHex(keeper ? 0xfabe46 : home ? 0xf4c16c : 0xf0a3b2);
  player.shorts.color.setHex(keeper ? 0x151e5a : home ? 0x173e42 : 0x48304e);
  player.socks.color.setHex(keeper ? 0x254bba : home ? 0x1b746a : 0x713050);
}

export function pose(player: Player, values: {
  x: number; y: number; z: number; yaw: number; tilt: number; lean: number;
  arms: [number, number]; elbows: [number, number]; stride: [number, number]; knees: [number, number];
  spread: number; feet?: number;
}) {
  player.root.position.set(values.x, values.y, values.z);
  player.root.rotation.y = values.yaw;
  player.body.rotation.set(values.lean, 0, values.tilt);
  player.head.rotation.x = -values.lean * .6;
  player.shadow.position.x = values.x + Math.sin(values.tilt) * .35;
  player.shadow.position.z = values.z;
  player.shadow.material.opacity = Math.max(.5, 1 - (values.y - .9) * .45);
  player.shadow.scale.set(.72 + Math.abs(values.tilt) * 1.3, .57, 1);
  player.arms.forEach(({ shoulder, elbow, hand }, index) => {
    const side = index === 0 ? -1 : 1;
    shoulder.rotation.set(values.arms[index] ?? 0, 0, side * values.spread);
    elbow.rotation.x = values.elbows[index] ?? 0;
    hand.rotation.x = -.14;
  });
  player.legs.forEach(({ hip, knee, ankle }, index) => {
    hip.rotation.x = values.stride[index] ?? 0;
    hip.rotation.z = (index === 0 ? -1 : 1) * (values.feet ?? .05);
    knee.rotation.x = -(values.knees[index] ?? 0);
    ankle.rotation.x = -(hip.rotation.x + knee.rotation.x) * .68;
  });
}

export function buildBall(scene: T.Scene) {
  const ball = new T.Group();
  const shell = new T.Mesh(new T.SphereGeometry(BALL_RADIUS, 24, 18), surface(0xf2eee0, .46));
  ball.add(shell);
  const ico = new T.IcosahedronGeometry(1);
  const vertices = ico.getAttribute("position");
  const centers = new Map<string, T.Vector3>();
  for (let i = 0; i < vertices.count; i += 1) {
    const vertex = new T.Vector3().fromBufferAttribute(vertices, i).normalize();
    centers.set(vertex.toArray().map((value) => value.toFixed(4)).join(","), vertex);
  }
  ico.dispose();
  const panels = [];
  for (const center of centers.values()) {
    const tangent = new T.Vector3().crossVectors(center, new T.Vector3(0, 1, 0)).normalize();
    const bitangent = new T.Vector3().crossVectors(center, tangent);
    const rim = Array.from({ length: 5 }, (_, i) => {
      const angle = i * 2 * Math.PI / 5;
      return center.clone().addScaledVector(tangent, Math.cos(angle) * .34).addScaledVector(bitangent, Math.sin(angle) * .34);
    });
    const project = (point: T.Vector3) => point.clone().normalize().multiplyScalar(BALL_RADIUS * 1.014).toArray();
    for (let i = 0; i < rim.length; i += 1) {
      const a = rim[i]!;
      const b = rim[(i + 1) % rim.length]!;
      const halfway = a.clone().lerp(b, .5);
      panels.push(...project(center), ...project(a), ...project(halfway), ...project(center), ...project(halfway), ...project(b));
    }
  }
  const patches = new T.BufferGeometry().setAttribute("position", new T.Float32BufferAttribute(panels, 3));
  patches.computeVertexNormals();
  ball.add(new T.Mesh(patches, surface(0x273644, .57)));
  scene.add(ball);
  const shadow = fieldShadow();
  scene.add(shadow);
  return { ball, shadow };
}

