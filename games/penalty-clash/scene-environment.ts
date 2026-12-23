import * as T from "three";

export const HALF_GOAL = 3.66;
export const GOAL_HEIGHT = 2.44;
export const SPOT = 10.8;
export const BALL_RADIUS = 0.112;

const colors = [0x293849, 0x3e646f, 0x68787c, 0x476659, 0xb79959, 0x374658, 0x88999a];

function texture(width: number, height: number, draw: (ctx: CanvasRenderingContext2D) => void) {
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext("2d");
  if (ctx) draw(ctx);
  const map = new T.CanvasTexture(canvas);
  map.colorSpace = T.SRGBColorSpace;
  return map;
}

export function fieldShadow() {
  const map = texture(64, 64, (ctx) => {
    const gradient = ctx.createRadialGradient(32, 32, 0, 32, 32, 32);
    gradient.addColorStop(0, "rgba(2,10,8,.73)");
    gradient.addColorStop(0.5, "rgba(2,10,8,.43)");
    gradient.addColorStop(1, "rgba(2,10,8,0)");
    ctx.fillStyle = gradient;
    ctx.fillRect(0, 0, 64, 64);
  });
  const shadow = new T.Mesh(new T.PlaneGeometry(1, 1), new T.MeshBasicMaterial({
    map,
    transparent: true,
    depthWrite: false,
    polygonOffset: true,
    polygonOffsetFactor: -1,
  }));
  shadow.rotation.x = -Math.PI / 2;
  shadow.position.y = 0.014;
  return shadow;
}

function finishShadow(scene: T.Scene, x: number, z: number) {
  const shadow = fieldShadow();
  shadow.position.x = x;
  shadow.position.z = z;
  shadow.scale.set(0.7, 0.5, 1);
  scene.add(shadow);
}

function box(parent: T.Object3D, geometry: T.BoxGeometry, material: T.Material, x: number, y: number, z: number) {
  const mesh = new T.Mesh(geometry, material);
  mesh.position.set(x, y, z);
  parent.add(mesh);
  return mesh;
}

function addPitch(scene: T.Scene) {
  const grass = texture(256, 256, (ctx) => {
    ctx.fillStyle = "#367449";
    ctx.fillRect(0, 0, 256, 256);
    let state = 144;
    for (let i = 0; i < 19000; i += 1) {
      state = (Math.imul(1664525, state) + 1013904223) >>> 0;
      const x = state >>> 24;
      const y = (state >>> 16) & 255;
      ctx.fillStyle = i % 2 ? "rgba(16,43,28,.17)" : "rgba(127,165,85,.14)";
      ctx.fillRect(x, y, 1 + (state & 3), 1);
    }
  });
  grass.wrapS = grass.wrapT = T.RepeatWrapping;
  grass.repeat.set(7, 1.65);
  grass.anisotropy = 8;
  const turf = new T.MeshStandardMaterial({ map: grass, color: 0xc3d9a9, roughness: 1 });
  const striped = new T.MeshStandardMaterial({ map: grass, color: 0xa9c996, roughness: 1 });
  const segment = new T.PlaneGeometry(48, 3.4);
  for (let stripe = 0; stripe < 14; stripe += 1) {
    const strip = new T.Mesh(segment, stripe % 2 ? striped : turf);
    strip.rotation.x = -Math.PI / 2;
    strip.position.z = stripe * 3.4 - 6.8;
    scene.add(strip);
  }
  const paint = new T.MeshBasicMaterial({ color: 0xc9e0c7 });
  function mark(x: number, z: number, width: number, depth: number) {
    const line = new T.Mesh(new T.PlaneGeometry(width, depth), paint);
    line.rotation.x = -Math.PI / 2;
    line.position.set(x, 0.011, z);
    scene.add(line);
  }
  mark(0, 0, 48, 0.08);
  mark(0, 5.5, 18.34, 0.075);
  mark(0, 16.5, 40.3, 0.075);
  for (const side of [-1, 1]) {
    mark(side * 9.17, 2.75, 0.075, 5.5);
    mark(side * 20.15, 8.25, 0.075, 16.5);
  }
  const arc = new T.Mesh(new T.RingGeometry(9.15, 9.23, 64, 1, Math.PI * 0.215, Math.PI * 0.57), paint);
  arc.rotation.x = -Math.PI / 2;
  arc.rotation.z = Math.PI;
  arc.position.set(0, 0.011, SPOT);
  scene.add(arc);
  const spot = new T.Mesh(new T.CircleGeometry(0.085, 18), paint);
  spot.rotation.x = -Math.PI / 2;
  spot.position.set(0, 0.012, SPOT);
  scene.add(spot);
}

function lightGlow() {
  return texture(128, 128, (ctx) => {
    const glow = ctx.createRadialGradient(64, 64, 0, 64, 64, 64);
    glow.addColorStop(0, "rgba(238,253,255,.95)");
    glow.addColorStop(0.13, "rgba(174,231,255,.72)");
    glow.addColorStop(0.4, "rgba(103,177,255,.16)");
    glow.addColorStop(1, "rgba(111,180,255,0)");
    ctx.fillStyle = glow;
    ctx.fillRect(0, 0, 128, 128);
  });
}

function addLights(scene: T.Scene) {
  scene.add(new T.HemisphereLight(0xd4e8ff, 0x819a62, 1.85));
  const key = new T.DirectionalLight(0xf1f9ff, 2.85);
  key.position.set(-7, 11, 7);
  scene.add(key);
  const rim = new T.DirectionalLight(0x84adff, 1.5);
  rim.position.set(11, 10, -8);
  scene.add(rim);
  const housing = new T.MeshBasicMaterial({ color: 0x243140 });
  const lamp = new T.MeshBasicMaterial({ color: 0xecfaff });
  const glow = new T.SpriteMaterial({ map: lightGlow(), transparent: true, depthWrite: false, blending: T.AdditiveBlending });
  const mastShape = new T.BoxGeometry(.105, 4.35, .105);
  const casingShape = new T.BoxGeometry(1.74, .61, .16);
  const bulbShape = new T.BoxGeometry(.22, .17, .025);
  for (const x of [-25.4, -14.8, -6.2, 6.2, 14.8, 25.4]) {
    const y = Math.abs(x) >= 10 ? 4.25 : 4.54;
    box(scene, mastShape, housing, x, y / 2, -13.22);
    box(scene, casingShape, housing, x, y, -13.22);
    for (let i = 0; i < 12; i += 1) {
      box(scene, bulbShape, lamp, x + (i % 6 - 2.5) * .253, y + (i < 6 ? -.11 : .11), -13.13);
    }
    const halo = new T.Sprite(glow);
    halo.position.set(x, y, -13.04);
    halo.scale.set(5.1, 2.85, 1);
    scene.add(halo);
  }
}

function advertising() {
  return texture(1024, 128, (ctx) => {
    const background = ctx.createLinearGradient(0, 0, 1024, 128);
    background.addColorStop(0, "#102329");
    background.addColorStop(.47, "#1c3135");
    background.addColorStop(1, "#102329");
    ctx.fillStyle = background;
    ctx.fillRect(0, 0, 1024, 128);
    ctx.fillStyle = "#cca969";
    ctx.fillRect(0, 0, 1024, 4);
    ctx.fillRect(0, 124, 1024, 4);
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.font = "700 66px Georgia, serif";
    ctx.fillText("DERASARIUM", 512, 66);
    for (const x of [105, 919]) {
      ctx.beginPath();
      ctx.moveTo(x, 39);
      ctx.lineTo(x + 25, 64);
      ctx.lineTo(x, 89);
      ctx.lineTo(x - 25, 64);
      ctx.closePath();
      ctx.strokeStyle = "#cca969";
      ctx.lineWidth = 5;
      ctx.stroke();
    }
  });
}

function addStands(scene: T.Scene) {
  const stand = new T.MeshStandardMaterial({ color: 0x283846, roughness: .94 });
  const ledge = new T.MeshBasicMaterial({ color: 0x536376 });
  const barrier = new T.MeshStandardMaterial({ color: 0x1c2935, roughness: .85 });
  const ad = new T.MeshBasicMaterial({ map: advertising() });
  const crowd = new T.InstancedMesh(new T.CapsuleGeometry(.095, .15, 2, 5), new T.MeshStandardMaterial({ roughness: 1 }), 1248);
  const temporary = new T.Object3D();
  const color = new T.Color();
  const terrace = new T.BoxGeometry(68, .28, .79);
  const rail = new T.BoxGeometry(68, .045, .07);
  const board = new T.PlaneGeometry(5.8, .72);
  box(scene, new T.BoxGeometry(68, 1.05, .68), barrier, 0, .52, -4.55);
  for (let i = -5; i <= 5; i += 1) {
    const mesh = new T.Mesh(board, ad);
    mesh.position.set(i * 6.05, .47, -4.19);
    scene.add(mesh);
  }
  for (let row = 0; row < 12; row += 1) {
    const y = row * .27 + .4;
    const z = -5.53 - row * .67;
    box(scene, terrace, stand, 0, y, z);
    box(scene, rail, ledge, 0, y + .144, z + .4);
    for (let index = 0; index < 104; index += 1) {
      const slot = row * 104 + index;
      const rand = Math.sin(slot * 26.671) * .5 + .5;
      const aisle = Math.abs(index % 21 - 10) < 1;
      temporary.position.set((index - 51.5) * .62 + rand * .22, y + .26 + rand * .077, z + .25 + rand * .1);
      temporary.scale.set(aisle ? 0 : .85 + rand * .9, .68 + rand * .44, 1);
      temporary.rotation.z = rand * .5 - .25;
      temporary.updateMatrix();
      crowd.setMatrixAt(slot, temporary.matrix);
      crowd.setColorAt(slot, color.setHex(colors[Math.floor(rand * colors.length) % colors.length]!));
    }
  }
  crowd.instanceMatrix.needsUpdate = true;
  scene.add(crowd);
  const flags = [];
  const pole = new T.MeshBasicMaterial({ color: 0xbfc5ca });
  const poleShape = new T.CylinderGeometry(.025, .025, 1.75, 5);
  const fabricColors = [0xd6ae63, 0x357f79, 0xc6d2cf];
  for (let i = 0; i < 14; i += 1) {
    const x = (i - 6.5) * 3.7;
    const y = 1.95 + (i % 3) * .49;
    const z = -8.9 - (i % 3) * 1.48;
    const staff = new T.Mesh(poleShape, pole);
    staff.position.set(x, y, z);
    scene.add(staff);
    const cloth = new T.PlaneGeometry(1.08, .58, 10, 4);
    cloth.translate(.54, .36, 0);
    const wave = new T.Mesh(cloth, new T.MeshStandardMaterial({
      color: fabricColors[i % fabricColors.length],
      roughness: .85,
      side: T.DoubleSide,
    }));
    wave.position.set(x, y, z);
    scene.add(wave);
    flags.push(cloth.attributes.position!);
  }
  return flags;
}

function addGoal(scene: T.Scene) {
  const frame = new T.MeshStandardMaterial({ color: 0xf4f9f2, metalness: .23, roughness: .31 });
  const support = new T.MeshStandardMaterial({ color: 0xb3c5ca, roughness: .52 });
  const postGeometry = new T.CylinderGeometry(.061, .061, GOAL_HEIGHT, 12);
  const bar = new T.Mesh(new T.CylinderGeometry(.061, .061, HALF_GOAL * 2 + .07, 12), frame);
  bar.rotation.z = Math.PI / 2;
  bar.position.y = GOAL_HEIGHT;
  scene.add(bar);
  for (const side of [-1, 1]) {
    const post = new T.Mesh(postGeometry, frame);
    post.position.set(side * HALF_GOAL, GOAL_HEIGHT / 2, 0);
    scene.add(post);
    const foot = new T.Vector3(side * HALF_GOAL, .04, -1.94);
    const top = new T.Vector3(side * HALF_GOAL, GOAL_HEIGHT, 0);
    const brace = new T.Mesh(new T.CylinderGeometry(.021, .03, top.distanceTo(foot), 8), support);
    brace.position.copy(top).add(foot).multiplyScalar(.5);
    brace.quaternion.setFromUnitVectors(new T.Vector3(0, 1, 0), top.sub(foot).normalize());
    scene.add(brace);
    finishShadow(scene, side * HALF_GOAL, 0);
  }

  const netSegments: number[] = [];
  function surface(a: T.Vector3, b: T.Vector3, c: T.Vector3, d: T.Vector3, across: number, down: number) {
    const from = new T.Vector3();
    const to = new T.Vector3();
    for (let i = 0; i <= across; i += 1) {
      from.lerpVectors(a, b, i / across);
      to.lerpVectors(c, d, i / across);
      for (let j = 0; j < down; j += 1) {
        netSegments.push(...from.clone().lerp(to, j / down).toArray(), ...from.clone().lerp(to, (j + 1) / down).toArray());
      }
    }
    for (let i = 0; i <= down; i += 1) {
      from.lerpVectors(a, c, i / down);
      to.lerpVectors(b, d, i / down);
      for (let j = 0; j < across; j += 1) {
        netSegments.push(...from.clone().lerp(to, j / across).toArray(), ...from.clone().lerp(to, (j + 1) / across).toArray());
      }
    }
  }
  function edge(x: number) {
    return [
      new T.Vector3(x, .035, 0),
      new T.Vector3(x, GOAL_HEIGHT, 0),
      new T.Vector3(x, .035, -1.94),
      new T.Vector3(x, GOAL_HEIGHT - .26, -1.06),
    ] as const;
  }
  const left = edge(-HALF_GOAL);
  const right = edge(HALF_GOAL);
  surface(left[2], right[2], left[3], right[3], 42, 15);
  surface(left[1], right[1], left[3], right[3], 42, 7);
  surface(...left, 15, 10);
  surface(...right, 15, 10);
  const base = new Float32Array(netSegments);
  const positions = new T.BufferAttribute(base.slice(), 3).setUsage(T.DynamicDrawUsage);
  const geometry = new T.BufferGeometry().setAttribute("position", positions);
  const net = new T.LineSegments(geometry, new T.LineBasicMaterial({ color: 0xdee8e6, transparent: true, opacity: .37 }));
  net.frustumCulled = false;
  scene.add(net);
  return { base, positions };
}

export function buildEnvironment(scene: T.Scene) {
  scene.background = new T.Color(0x101d35);
  scene.fog = new T.FogExp2(0x243449, .022);
  addPitch(scene);
  const flags = addStands(scene);
  addLights(scene);
  return { flags, net: addGoal(scene) };
}

