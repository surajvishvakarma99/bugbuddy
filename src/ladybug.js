
import * as THREE from "three";
import { RoomEnvironment } from "three/addons/environments/RoomEnvironment.js";

const COLOURS = {
  red: { label: "Red", shell: "#c8180f", rim: "#6e0905" },
  yellow: { label: "Yellow", shell: "#f0c419", rim: "#a9800a" },
};
const START = Math.random() < 0.5 ? "red" : "yellow";
const INK = "#17130a";
const SPOTS = [
  [0.2, 0.16], [0.52, 0.14], [0.84, 0.1],
  [0.36, -0.14], [0.7, -0.16],
  [0.2, -0.42], [0.52, -0.43], [0.83, -0.45],
  [0.36, -0.66], [0.66, -0.68],
  [0.3, -0.88],
];
const SPOT_R = 0.05; // spot radius, as a share of body length
const THORAX_SPOTS = [[0, 0.05], [0.5, 0.3], [0.56, -0.28]], THORAX_R = 0.045;

const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
const lerp = (a, b, t) => a + (b - a) * t;
const rand = (a, b) => a + Math.random() * (b - a);
const ease = (t) => t * t * (3 - 2 * t);
const angDiff = (a, b) => Math.atan2(Math.sin(b - a), Math.cos(b - a)); // shortest turn from a to b

// a damped spring: low damping overshoots, which is what makes the wings snap
class Spring {
  constructor(v = 0, k = 260, d = 26) { this.v = v; this.t = v; this.vel = 0; this.k = k; this.d = d; }
  step(dt) {
    for (let i = 0; i < 4; i++) { const h = dt / 4; this.vel += (this.k * (this.t - this.v) - this.d * this.vel) * h; this.v += this.vel * h; }
    return this.v;
  }
}

// ---------- shapes ----------

function shell({ a, b, h, cy = 0, from, to, side, paint, map: given, segU = 22, segV = 44, tex = [192, 384] }) {
  const g = (t) => Math.sqrt(Math.max(0, 1 - t * t));
  const pos = [], uv = [], idx = [];
  for (let j = 0; j <= segV; j++) {
    const v = j / segV, y = lerp(from, to, v), t = (y - cy) / b;
    for (let i = 0; i <= segU; i++) {
      const u = i / segU, s = Math.sin((u * Math.PI) / 2); // rows bunch up at the edge, where the dome turns down
      pos.push(side * s * a * g(t), y, h * g(t) * Math.sqrt(1 - s * s));
      uv.push(u, v);
    }
  }
  const row = segU + 1;
  for (let j = 0; j < segV; j++) for (let i = 0; i < segU; i++) {
    const k = j * row + i;
    if (side > 0) idx.push(k, k + 1, k + row, k + 1, k + row + 1, k + row);
    else idx.push(k, k + row, k + 1, k + 1, k + row, k + row + 1);
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
  geo.setAttribute("uv", new THREE.Float32BufferAttribute(uv, 2));
  geo.setIndex(idx);
  geo.computeVertexNormals();
  if (given) return { geo, map: given }; // the other half: same texture, the geometry mirrors it
  const [W, H] = tex, cv = Object.assign(document.createElement("canvas"), { width: W, height: H });
  const ctx = cv.getContext("2d"), img = ctx.createImageData(W, H), c = [0, 0, 0];
  for (let py = 0; py < H; py++) {
    const t = (lerp(from, to, 1 - (py + 0.5) / H) - cy) / b;
    for (let px = 0; px < W; px++) {
      const s = Math.sin((((px + 0.5) / W) * Math.PI) / 2);
      paint(s, t, g(t) * Math.sqrt(1 - s * s), c, s * g(t));
      const o = (py * W + px) * 4;
      img.data[o] = c[0]; img.data[o + 1] = c[1]; img.data[o + 2] = c[2]; img.data[o + 3] = 255;
    }
  }
  ctx.putImageData(img, 0, 0);
  const map = new THREE.CanvasTexture(cv);
  map.colorSpace = THREE.SRGBColorSpace;
  map.anisotropy = 4;
  return { geo, map };
}

const hex = (h) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16));
const put = (c, rgb, k = 1) => { c[0] = rgb[0] * k; c[1] = rgb[1] * k; c[2] = rgb[2] * k; };
const mix = (c, rgb, f) => { c[0] = lerp(c[0], rgb[0], f); c[1] = lerp(c[1], rgb[1], f); c[2] = lerp(c[2], rgb[2], f); };
function spotOn(x, t, zn, a, b, h, spots, r) {
  let k = 0;
  for (const [sx, sy] of spots) {
    const sz = Math.sqrt(Math.max(0, 1 - sx * sx - sy * sy));
    const dx = (x - sx) * a, dy = (t - sy) * b, dz = (zn - sz) * h, d = Math.sqrt(dx * dx + dy * dy + dz * dz);
    k = Math.max(k, clamp((r - d) / (r * 0.12) + 0.5, 0, 1)); // a crisp edge, softened over a few texels
  }
  return k;
}
const MASKS = {};
function masked(key, length) {
  const m = (MASKS[key] ??= new Float32Array(length).fill(-1));
  let i = 0;
  return { get(calc) { const v = m[i]; return v >= 0 ? (i++, v) : (m[i++] = calc()); } };
}

// a thin tube between two points, re-aimed every frame (the legs)
const UP = new THREE.Vector3(0, 1, 0), tmp = new THREE.Vector3(), tmp2 = new THREE.Vector3();
function rod(radius, mat) { const m = new THREE.Mesh(new THREE.CylinderGeometry(radius * 0.8, radius, 1, 6, 1), mat); m.frustumCulled = false; return m; }
function aim(mesh, p, q) {
  tmp.subVectors(q, p);
  const len = tmp.length() || 1e-4;
  mesh.position.addVectors(p, q).multiplyScalar(0.5);
  mesh.scale.set(1, len, 1);
  mesh.quaternion.setFromUnitVectors(UP, tmp.divideScalar(len));
}

// a hind wing laid out along +x from its root
function hindWing(len, wid) {
  const s = new THREE.Shape();
  s.moveTo(0, wid * 0.1);
  s.quadraticCurveTo(len * 0.45, wid * 0.62, len * 0.97, wid * 0.16);
  s.quadraticCurveTo(len * 1.06, -wid * 0.22, len * 0.78, -wid * 0.42);
  s.quadraticCurveTo(len * 0.35, -wid * 0.58, 0, -wid * 0.14);
  s.closePath();
  const geo = new THREE.ShapeGeometry(s, 16), p = geo.attributes.position, uv = geo.attributes.uv;
  for (let i = 0; i < p.count; i++) uv.setXY(i, p.getX(i) / (len * 1.06), (p.getY(i) + wid * 0.6) / (wid * 1.25));
  const cv = Object.assign(document.createElement("canvas"), { width: 256, height: 128 }), ctx = cv.getContext("2d"), Y = (y) => 128 - y;
  ctx.fillStyle = "rgba(214, 190, 160, 0.7)"; ctx.fillRect(0, 0, 256, 128);
  ctx.strokeStyle = "rgba(80, 50, 32, 0.95)"; ctx.lineCap = "round";
  ctx.lineWidth = 5; ctx.beginPath(); ctx.moveTo(0, Y(72)); ctx.quadraticCurveTo(110, Y(122), 236, Y(84)); ctx.stroke(); // leading edge
  ctx.lineWidth = 2.2;
  [[60, 96], [120, 90], [170, 64], [200, 40], [150, 22], [90, 18]].forEach(([x, y], i) => {
    ctx.beginPath(); ctx.moveTo(4, Y(66 - i * 4)); ctx.quadraticCurveTo(x * 0.5, Y(y + 18), x, Y(y)); ctx.stroke();
  });
  ctx.lineWidth = 1.2; ctx.beginPath(); ctx.moveTo(150, Y(96)); ctx.lineTo(168, Y(70)); ctx.stroke(); // the crease
  const map = new THREE.CanvasTexture(cv); map.colorSpace = THREE.SRGBColorSpace;
  return { geo, mat: new THREE.MeshStandardMaterial({ map, transparent: true, opacity: 0.9, side: THREE.DoubleSide, depthWrite: false, roughness: 0.3 }) };
}

// ---------- the model ----------

function makeLadybug(L, key = START) {
  const sp = COLOURS[key], a = L * 0.4, b = L * 0.5, h = L * 0.42, front = 0.36 * b;
  const root = new THREE.Group(), tilt = new THREE.Group(), body = new THREE.Group();
  root.add(tilt); tilt.add(body);
  const shellRGB = hex(sp.shell), rim = hex(sp.rim), ink = hex(INK);
  const bodyMat = new THREE.MeshStandardMaterial({ color: 0x0c0c0d, roughness: 0.3 });

  // wing covers
  const covers = [], coverSpots = masked("covers", 192 * 384);
  let coverMap = null;
  for (const side of [1, -1]) {
    const { geo, map } = shell({ a, b, h, from: -0.995 * b, to: front, side, map: coverMap, paint: (s, t, zn, c, x) => {
      put(c, shellRGB, 0.72 + 0.28 * Math.pow(zn, 0.6));
      mix(c, ink, coverSpots.get(() => spotOn(x, t, zn, a, b, h, SPOTS, SPOT_R * L)));
      if (s < 0.02) mix(c, rim, 0.8); // the seam
      if (s > 0.985) mix(c, rim, 0.6); // the rim
    } });
    coverMap = map;
    const hinge = new THREE.Vector3(side * a * 0.06, front, h * 0.9);
    const yaw = new THREE.Group(), pitch = new THREE.Group();
    const mesh = new THREE.Mesh(geo, new THREE.MeshPhysicalMaterial({ map, roughness: 0.3, clearcoat: 1, clearcoatRoughness: 0.05, side: THREE.DoubleSide }));
    yaw.position.copy(hinge); mesh.position.copy(hinge).negate();
    yaw.add(pitch); pitch.add(mesh); body.add(yaw);
    covers.push({ side, yaw, pitch });
  }
  // thorax
  const pa = a * 0.9, pb = b * 0.32, pcy = b * 0.46, thoraxSpots = masked("thorax", 128 * 192);
  let thoraxMap = null;
  for (const side of [1, -1]) {
    const { geo, map } = shell({ a: pa, b: pb, h: h * 0.62, cy: pcy, from: pcy - pb * 0.9, to: pcy + pb * 0.99, side, segV: 24, tex: [128, 192], map: thoraxMap,
      paint: (s, t, zn, c, x) => {
        put(c, shellRGB, 0.8 + 0.2 * zn);
        mix(c, ink, thoraxSpots.get(() => spotOn(x, t, zn, pa, pb, h * 0.62, THORAX_SPOTS, THORAX_R * L)));
      } });
    thoraxMap = map;
    body.add(new THREE.Mesh(geo, new THREE.MeshPhysicalMaterial({ map, roughness: 0.35, clearcoat: 1, clearcoatRoughness: 0.08 })));
  }
  // head and belly
  const head = new THREE.Mesh(new THREE.SphereGeometry(1, 24, 16), bodyMat);
  head.scale.set(a * 0.34, b * 0.15, h * 0.26); head.position.set(0, b * 0.8, h * 0.06); body.add(head);
  const fleckMat = new THREE.MeshStandardMaterial({ color: 0xece6d6, roughness: 0.5 });
  for (const side of [1, -1]) {
    const fleck = new THREE.Mesh(new THREE.SphereGeometry(1, 10, 8), fleckMat);
    fleck.scale.set(a * 0.08, b * 0.045, h * 0.05); fleck.position.set(side * a * 0.17, b * 0.87, h * 0.24); body.add(fleck);
  }
  const belly = new THREE.Mesh(new THREE.SphereGeometry(1, 24, 16), bodyMat);
  belly.scale.set(a * 0.88, b * 0.8, h * 0.5); belly.position.set(0, -b * 0.08, h * 0.1); body.add(belly);

  // six legs
  const r = L * 0.02, legs = [];
  const legMat = new THREE.MeshStandardMaterial({ color: 0x1d1a18, roughness: 0.4 });
  const joint = new THREE.SphereGeometry(1, 8, 6);
  [[0.22, 0.42, 0.96, 0.78, 0.13, -0.05], [0.26, 0.04, 1.1, -0.06, 0.1, 0.05], [0.24, -0.2, 0.98, -0.62, 0.12, 0.1]].forEach(([cx, cy, fx, fy, ex, ey], i) => {
    for (const side of [1, -1]) {
      const leg = { side, pair: i, coxa: new THREE.Vector3(side * a * cx, b * cy, h * 0.12), rest: new THREE.Vector3(side * a * fx, b * fy, 0), elbow: new THREE.Vector3(side * ex * L, ey * L, 0),
        group: (i === 1) === (side > 0) ? 0 : 1,
        femur: rod(r * 1.3, legMat), tibia: rod(r, legMat), tarsus: rod(r * 0.7, legMat),
        kneeCap: new THREE.Mesh(joint, legMat), ankle: new THREE.Mesh(joint, legMat), bead: new THREE.Mesh(joint, legMat), claw: rod(r * 0.45, legMat) };
      leg.kneeCap.scale.setScalar(r * 1.3); leg.ankle.scale.setScalar(r * 0.95); leg.bead.scale.setScalar(r * 0.8);
      body.add(leg.femur, leg.tibia, leg.tarsus, leg.kneeCap, leg.ankle, leg.bead, leg.claw); legs.push(leg);
    }
  });
  // short clubbed antennae
  const ants = [], al = L * 0.16;
  for (const side of [1, -1]) {
    const g = new THREE.Group(); g.position.set(side * a * 0.2, b * 0.9, h * 0.14);
    const pts = [0, 0.33, 0.66, 1].map((t) => new THREE.Vector3(side * al * (0.15 * t + 0.35 * t * t), al * t * 0.95, al * 0.12 * Math.sin(t * Math.PI)));
    g.add(new THREE.Mesh(new THREE.TubeGeometry(new THREE.CatmullRomCurve3(pts), 12, L * 0.012, 5), bodyMat));
    const club = new THREE.Mesh(new THREE.SphereGeometry(L * 0.022, 8, 6), bodyMat); club.scale.y = 1.6; club.position.copy(pts[3]); g.add(club);
    body.add(g); ants.push({ side, g });
  }
  // hind wings
  const wing = hindWing(L * 0.82, L * 0.36), wings = [];
  for (const side of [1, -1]) {
    const base = new THREE.Group(); base.position.set(side * a * 0.2, b * 0.22, h * 0.62);
    base.scale.x = side;
    const copies = [0, 1, 2].map((k) => { const f = new THREE.Group(), m = new THREE.Mesh(wing.geo, k ? wing.mat.clone() : wing.mat); m.renderOrder = 2; f.add(m); base.add(f); return { f, m, k }; });
    base.visible = false; body.add(base); wings.push({ side, base, copies });
  }

  const open = new Spring(0, 260, 26), unfold = new Spring(0, 900, 16);
  let beat = 0;
  const bug = {
    root, tilt, a, b, h, L, open, unfold, flapping: 0, phase: 0, groom: 0, stepping: 0,
    snap() { unfold.k = 900; unfold.d = 16; },
    slow() { unfold.k = 90; unfold.d = 19; },
    pose(time, dt, legsMode) {
      const o = open.step(dt), u = clamp(unfold.step(dt), 0, 1.25);
      for (const { side, yaw, pitch } of covers) { yaw.rotation.z = side * o * 0.42; pitch.rotation.x = -o * 0.95; pitch.rotation.y = side * o * 0.25; }
      beat += dt * bug.flapping * Math.PI * 2 * 26;
      for (const { side, base, copies } of wings) {
        base.visible = u > 0.04;
        base.rotation.z = -side * lerp(1.25, 0.12, clamp(u, 0, 1));
        for (const { f, m, k } of copies) {
          f.rotation.y = -bug.flapping * 0.95 * Math.sin(beat + (k * Math.PI * 2) / 3) - (1 - bug.flapping) * 0.1;
          f.scale.set(lerp(0.25, 1, u), lerp(0.55, 1, clamp(u, 0, 1)), 1);
          m.visible = k === 0 || bug.flapping > 0.3;
          m.material.opacity = 0.9 * (bug.flapping > 0.3 ? 0.55 : 1);
        }
      }
      for (const { side, g } of ants) {
        g.rotation.z = side * (0.12 * Math.sin(time * 2.3 + side) + 0.06 * Math.sin(time * 7.1) + bug.groom * 0.35 * Math.sin(time * 9));
        g.rotation.x = 0.1 * Math.sin(time * 1.7 + side * 2) - bug.flapping * 0.3;
      }
      const stride = L * 0.34, lift = L * 0.06, knee = new THREE.Vector3(), foot = new THREE.Vector3(), toe = new THREE.Vector3();
      for (const leg of legs) {
        foot.copy(leg.rest);
        if (legsMode === "walk") {
          const p = (bug.phase + leg.group * 0.5) % 1;
          const k = bug.stepping;
          if (p < 0.5) foot.y += k * stride * (0.25 - p);
          else { const s = (p - 0.5) * 2; foot.y += k * stride * (-0.25 + 0.5 * s); foot.z += k * lift * Math.sin(s * Math.PI); }
          if (leg.pair === 0 && bug.groom > 0.01) foot.lerp(new THREE.Vector3(leg.side * a * 0.15, b * 1.02, h * 0.3 + Math.sin(time * 14 + leg.side) * L * 0.03), bug.groom);
        } else if (legsMode === "tuck") {
          foot.lerp(leg.coxa, 0.55); foot.z = -h * 0.15 - leg.pair * L * 0.02; foot.y -= L * 0.06;
        } else {
          const w = Math.sin(time * 13 + leg.pair * 2 + leg.side) * L * 0.07;
          foot.lerp(leg.coxa, 0.12);
          foot.x += leg.side * (L * 0.05 + w * 0.5); foot.y += Math.cos(time * 11 + leg.pair) * L * 0.05;
          foot.z = -(h * (legsMode === "kick" ? 0.7 : 0.45) + w);
        }
        const out = foot.clone().sub(leg.coxa); out.z = 0; out.normalize();
        knee.lerpVectors(leg.coxa, foot, 0.6).add(leg.elbow); knee.z = Math.max(foot.z, 0) + L * 0.13;
        toe.copy(foot).addScaledVector(out, L * 0.1); toe.z = foot.z;
        aim(leg.femur, leg.coxa, knee); aim(leg.tibia, knee, foot); aim(leg.tarsus, foot, toe);
        leg.kneeCap.position.copy(knee); leg.ankle.position.copy(foot); leg.bead.position.lerpVectors(foot, toe, 0.5);
        tmp2.copy(toe).addScaledVector(out, L * 0.025); tmp2.x += leg.side * L * 0.012; aim(leg.claw, toe, tmp2);
      }
    },
  };
  return bug;
}

// ---------- the page it lives on ----------

export function mountLadybug(canvas, { moving = () => true, onScreen = () => true, ready = () => {}, still = false, maxPixelRatio = 1.75 } = {}) {
  const renderer = new THREE.WebGLRenderer({ canvas, alpha: true, antialias: true, preserveDrawingBuffer: true });
  renderer.setPixelRatio(Math.min(devicePixelRatio, maxPixelRatio));
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  const scene = new THREE.Scene();
  scene.environment = new THREE.PMREMGenerator(renderer).fromScene(new RoomEnvironment(), 0.04).texture;
  const camera = new THREE.PerspectiveCamera(30, 1, 10, 6000);
  const sun = new THREE.DirectionalLight(0xffffff, 2.4); sun.position.set(-0.45, 0.6, 1); scene.add(sun);
  scene.add(new THREE.HemisphereLight(0xffffff, 0x888888, 0.6));

  // soft shadow on the page
  const cv = Object.assign(document.createElement("canvas"), { width: 128, height: 128 }), g2 = cv.getContext("2d");
  const gr = g2.createRadialGradient(64, 64, 0, 64, 64, 64);
  gr.addColorStop(0, "rgba(0,0,0,1)"); gr.addColorStop(0.45, "rgba(0,0,0,.55)"); gr.addColorStop(1, "rgba(0,0,0,0)");
  g2.fillStyle = gr; g2.fillRect(0, 0, 128, 128);
  const shadow = new THREE.Mesh(new THREE.PlaneGeometry(1, 1), new THREE.MeshBasicMaterial({ map: new THREE.CanvasTexture(cv), transparent: true, depthWrite: false, color: 0x000000 }));
  shadow.renderOrder = -1; scene.add(shadow);

  let W = 1, H = 1, L = 80, key = START, bug = null;
  const D = 1600, pos = { x: 0, y: 0, z: 0 };
  const models = {};
  function build() {
    if (bug) scene.remove(bug.root);
    const k = `${key}:${Math.round(L)}`;
    bug = models[k] ??= makeLadybug(L, key);
    bug.open.v = bug.open.t = 0; bug.unfold.v = bug.unfold.t = 0; bug.flapping = 0;
    scene.add(bug.root);
  }
  function resize() {
    W = Math.max(1, canvas.clientWidth); H = Math.max(1, canvas.clientHeight);
    renderer.setSize(W, H, false);
    camera.fov = (2 * Math.atan(H / 2 / D) * 180) / Math.PI; camera.aspect = W / H;
    camera.position.set(W / 2, -H / 2, D); camera.lookAt(W / 2, -H / 2, 0); camera.updateProjectionMatrix();
    const next = clamp(Math.min(W, H) * 0.2, 50, 130);
    if (!bug || Math.abs(next - L) > 8) { L = next; const had = !!bug; build(); if (had) settle(); }
    if (!pos.x) { pos.x = W * 0.5; pos.y = H * 0.45; }
    if (renderer.info.render.frame) renderer.render(scene, camera);
  }

  // ---------- what it is doing ----------
  let mode = "pause", modeT = 0, time = 0, heading = -Math.PI * 0.6, bank = 0, roll = 0, rollTo = 0, vz = 0, goal = null, flight = null, after = null;
  const setMode = (m) => { mode = m; modeT = 0; };
  const settle = () => { pos.z = 0; roll = rollTo = bank = 0; if (mode !== "rest") setMode("pause"); };
  const somewhere = () => ({ x: rand(L, W - L), y: rand(L, H - L * 1.6) });
  const toward = (p) => Math.atan2(p.y - pos.y, p.x - pos.x);
  const near = (p, r) => Math.hypot(p.x - pos.x, p.y - pos.y) < r;

  function fly(to, then) {
    const dx = to.x - pos.x, dy = to.y - pos.y, len = Math.hypot(dx, dy) || 1, bend = (Math.random() < 0.5 ? -1 : 1) * Math.min(L * 3, len * 0.6);
    const nx = -dy / len, ny = dx / len;
    flight = { from: { ...pos }, to, t: 0, dur: clamp(len / 300, 1.1, 3),
      c1: { x: pos.x + dx * 0.25 + nx * bend, y: pos.y + dy * 0.25 + ny * bend - L }, c2: { x: to.x - dx * 0.2 - nx * bend * 0.6, y: to.y - dy * 0.2 - ny * bend * 0.6 } };
    after = then; setMode("fly");
  }
  const bez = (f, t, k) => { const u = 1 - t; return u * u * u * f.from[k] + 3 * u * u * t * f.c1[k] + 3 * u * t * t * f.c2[k] + t * t * t * f.to[k]; };
  let flyAfterRighting = false;
  const takeOff = () => {
    if (mode === "upturned" || mode === "righting") { flyAfterRighting = true; if (mode === "upturned") setMode("righting"); return; }
    goal = somewhere(); setMode("takeoff");
  };
  const upright = (dt) => { roll = lerp(Math.atan2(Math.sin(roll), Math.cos(roll)), 0, Math.min(1, dt * 12)); rollTo = 0; };

  // ---------- your hand ----------
  const hand = { x: -1e4, y: -1e4, speed: 0, t: 0, mouse: false, down: null, dragging: false };
  const local = (e) => { const r = canvas.getBoundingClientRect(); return { x: e.clientX - r.left, y: e.clientY - r.top }; };
  const onGround = () => ["walk", "pause", "watch", "upturned", "righting", "rest"].includes(mode);
  canvas.addEventListener("pointermove", (e) => {
    const p = local(e), now = performance.now();
    hand.speed = lerp(hand.speed, (Math.hypot(p.x - hand.x, p.y - hand.y) / Math.max(1, now - hand.t)) * 1000, 0.5);
    Object.assign(hand, p, { t: now, mouse: e.pointerType === "mouse" });
    if (hand.down && !hand.dragging && Math.hypot(p.x - hand.down.x, p.y - hand.down.y) > 5) { hand.dragging = true; setMode("held"); }
    canvas.style.cursor = hand.dragging ? "grabbing" : onGround() && near(p, L * 0.7) ? "grab" : "";
  });
  canvas.addEventListener("pointerdown", (e) => {
    const p = local(e);
    if (!onGround() || !near(p, L * 0.75)) return;
    hand.down = p; Object.assign(hand, p);
    canvas.setPointerCapture(e.pointerId);
    e.preventDefault();
  });
  const letGo = () => {
    if (!hand.down) return;
    if (hand.dragging) { vz = 0; rollTo = Math.random() < 0.7 ? Math.PI : 0; setMode("fall"); }
    else takeOff();
    hand.down = null; hand.dragging = false; canvas.style.cursor = "";
  };
  canvas.addEventListener("pointerup", letGo);
  canvas.addEventListener("pointercancel", () => { if (hand.dragging) letGo(); else hand.down = null; });
  canvas.addEventListener("touchstart", (e) => { const p = local(e.touches[0]); if (onGround() && near(p, L * 0.75)) e.preventDefault(); }, { passive: false });
  canvas.addEventListener("pointerleave", () => { hand.x = hand.y = -1e4; });

  // ---------- one step ----------
  function step(dt, live) {
    time += dt; modeT += dt;
    let legs = "walk";
    if (live && (mode === "walk" || mode === "pause" || mode === "watch") && hand.mouse && near(hand, L * 2.6) && !hand.down) {
      if (hand.speed > 1500) takeOff();
      else if (mode !== "watch") setMode("watch");
    }
    if (mode !== "walk") bug.stepping = Math.max(0, bug.stepping - dt * 3);
    if (mode === "rest") {
      if (live) setMode("pause");
    } else if (mode === "walk") {
      const want = toward(goal), d = Math.hypot(goal.x - pos.x, goal.y - pos.y);
      heading += clamp(angDiff(heading, want), -2.6 * dt, 2.6 * dt);
      const v = L * (Math.abs(angDiff(heading, want)) > 1.2 ? 0.35 : 1) * clamp(d / L, 0.3, 1);
      pos.x += Math.cos(heading) * v * dt; pos.y += Math.sin(heading) * v * dt;
      bug.phase += (v * dt) / (L * 0.34);
      bug.stepping = Math.min(1, bug.stepping + dt * 4);
      bug.groom = lerp(bug.groom, 0, dt * 6);
      if (d < L * 0.15 || !live) setMode("pause");
    } else if (mode === "pause") {
      bug.groom = lerp(bug.groom, modeT > 0.5 && modeT < 2.6 ? 1 : 0, dt * 4);
      if (live && modeT > 3.2) { if (Math.random() < 0.12) takeOff(); else { goal = somewhere(); setMode("walk"); } }
    } else if (mode === "watch") {
      heading += clamp(angDiff(heading, toward(hand)), -3 * dt, 3 * dt);
      bug.groom = lerp(bug.groom, 0, dt * 6);
      if (!near(hand, L * 3.4) && modeT > 0.6) { goal = somewhere(); setMode("walk"); }
    } else if (mode === "takeoff") {
      upright(dt);
      bug.open.t = 1; bug.snap();
      if (modeT > 0.1) bug.unfold.t = 1;
      if (modeT > 0.14) bug.flapping = Math.min(1, bug.flapping + dt * 10);
      legs = modeT > 0.2 ? "tuck" : "walk";
      pos.z = Math.max(0, (modeT - 0.18) * 90);
      if (modeT > 0.32) fly(goal, () => setMode("landing"));
    } else if (mode === "fly") {
      legs = "tuck"; upright(dt);
      const f = flight; f.t = Math.min(1, f.t + dt / f.dur);
      const t = ease(f.t), nx = bez(f, t, "x"), ny = bez(f, t, "y");
      if (Math.hypot(nx - pos.x, ny - pos.y) > 0.3) { const turn = angDiff(heading, Math.atan2(ny - pos.y, nx - pos.x)); heading += turn * Math.min(1, dt * 10); bank = lerp(bank, clamp(turn * 6, -0.6, 0.6), dt * 4); }
      pos.x = nx; pos.y = ny; pos.z = lerp(f.from.z, 0, t) + Math.sin(Math.PI * t) * L * 2.2;
      if (f.t >= 1) { bank = 0; after(); }
    } else if (mode === "landing") {
      pos.z = Math.max(0, pos.z - dt * 160);
      if (pos.z === 0) { bug.flapping = Math.max(0, bug.flapping - dt * 6); bug.unfold.t = 0; bug.slow(); if (bug.unfold.v < 0.15) bug.open.t = 0; }
      if (pos.z === 0 && bug.open.v < 0.05 && bug.unfold.v < 0.06) setMode("pause");
    } else if (mode === "held") {
      legs = "flail"; upright(dt);
      pos.x = lerp(pos.x, hand.x, Math.min(1, dt * 14)); pos.y = lerp(pos.y, hand.y + L * 0.2, Math.min(1, dt * 14)); pos.z = lerp(pos.z, L * 1.2, dt * 8);
      bank = Math.sin(time * 5) * 0.18; heading += Math.sin(time * 2.1) * dt * 0.6;
    } else if (mode === "fall") {
      legs = "flail";
      vz -= 2200 * dt; pos.z += vz * dt; bank = lerp(bank, 0, dt * 6);
      roll = lerp(roll, rollTo, Math.min(1, dt * 9));
      if (pos.z <= 0) { pos.z = 0; roll = rollTo; setMode(rollTo ? "upturned" : "pause"); }
    } else if (mode === "upturned") {
      legs = "kick";
      roll = Math.PI + Math.sin(modeT * 7) * 0.2 * Math.min(1, modeT);
      if (modeT > 1.5) setMode("righting");
    } else if (mode === "righting") {
      legs = "kick";
      const k = ease(Math.min(1, modeT / (flyAfterRighting ? 0.3 : 0.55))); roll = Math.PI + k * Math.PI;
      if (k >= 1) { roll = rollTo = 0; setMode("pause"); if (flyAfterRighting) { flyAfterRighting = false; takeOff(); } }
    }
    if (pos.z === 0 && mode !== "fly") { pos.x = clamp(pos.x, L * 0.6, W - L * 0.6); pos.y = clamp(pos.y, L * 0.6, H - L * 0.6); }
    bug.pose(time, dt, legs);
  }

  function place() {
    const { root, tilt, a, h } = bug;
    root.position.set(pos.x, -pos.y, pos.z);
    root.rotation.z = -heading - Math.PI / 2;
    tilt.rotation.y = roll + bank;
    tilt.position.z = (h * 0.95 * (1 - Math.cos(roll))) / 2 + Math.abs(Math.sin(roll)) * a * 0.55;
    const off = L * 0.1 + pos.z * 0.35, s = L * (1.25 + pos.z / (L * 3));
    shadow.position.set(pos.x + off, -pos.y - off, 0.1);
    shadow.rotation.z = root.rotation.z;
    shadow.scale.set(s * 0.95, s * 1.1, 1);
    const dark = document.documentElement.dataset.theme === "dark";
    shadow.material.opacity = (dark ? 0.5 : 0.32) / (1 + pos.z / L);
  }

  addEventListener("resize", resize);
  resize();
  if (still) { mode = "rest"; heading = -Math.PI * 0.62; }

  let last = performance.now();
  function frame(now) {
    const dt = Math.min(1 / 30, (now - last) / 1000); last = now;
    if (onScreen()) {
      step(still ? 0 : dt, moving());
      place();
      renderer.render(scene, camera);
      ready();
    }
    requestAnimationFrame(frame);
  }
  requestAnimationFrame(frame);

  const zoom = (k, x, y) => {
    if (k <= 1.001) camera.clearViewOffset();
    else camera.setViewOffset(camera.aspect, 1, (x - 0.5 / k) * camera.aspect, y - 0.5 / k, camera.aspect / k, 1 / k);
  };
  return {
    zoom,
    setColour(next) { if (next === key) return; key = next; build(); settle(); },
    isNear: (x, y) => onGround() && near({ x, y }, L * 0.75),
    busy: () => !!hand.down,
  };
}
