// 3D model of the PHINIX twin-circuit R290 air-source heat pump, its water loop through
// Lab Cooler 2, and the Hioki power logger.  1 scene unit = 0.1 m.
// x → along the unit (circuit 1 at x < 0, circuit 2 at x > 0), y up, z → front.
import * as THREE from 'three';
import { CSS2DObject } from 'three/addons/renderers/CSS2DRenderer.js';
import { chMeta } from './data.js';

export const T_MIN = -10, T_MAX = 85;   // colour scale, °C

// ---------------------------------------------------------------- colour
export function turbo(x) {
  x = Math.min(1, Math.max(0, x));
  const c = (v) => Math.min(1, Math.max(0, v));
  return [
    c(0.13572138 + x * (4.6153926 + x * (-42.66032258 + x * (132.13108234 + x * (-152.94239396 + x * 59.28637943))))),
    c(0.09140261 + x * (2.19418839 + x * (4.84296658 + x * (-14.18503333 + x * (4.27729857 + x * 2.82956604))))),
    c(0.1066733 + x * (12.64194608 + x * (-60.58204836 + x * (110.36276771 + x * (-89.90310912 + x * 27.34824973))))),
  ];
}
export function tempRGB(t) {
  if (!Number.isFinite(t)) return [0.42, 0.45, 0.5];
  return turbo(0.07 + 0.88 * Math.min(1, Math.max(0, (t - T_MIN) / (T_MAX - T_MIN))));
}
export const cssTemp = (t) => { const c = tempRGB(t); return `rgb(${c.map((v) => Math.round(v * 255)).join(',')})`; };
export const fmt = (v, dp = 1) => (Number.isFinite(v) ? v.toFixed(dp) : '—');

// ---------------------------------------------------------------- shaders
const VS = /* glsl */ `
varying vec2 vUv; varying vec3 vN; varying vec3 vV;
void main(){
  vUv = uv; vN = normalize(normalMatrix * normal);
  vec4 mv = modelViewMatrix * vec4(position, 1.0); vV = mv.xyz;
  gl_Position = projectionMatrix * mv;
}`;
const LIGHT = /* glsl */ `
vec3 shade(vec3 c){
  vec3 n = normalize(vN);
  float dif = max(dot(n, normalize(vec3(0.3, 0.85, 0.45))), 0.0);
  float rim = pow(1.0 - abs(dot(n, normalize(-vV))), 2.0);
  return c * (0.5 + 0.6 * dif) + rim * 0.14;
}`;
// Water: chevrons moving with the flow. R290: helix stripe with droplets (liquid),
// bubble rings (vapour) or a mix (two-phase).
const PIPE_FS = /* glsl */ `
uniform vec3 uA; uniform vec3 uB; uniform float uPhase; uniform float uLen;
uniform float uKind; uniform float uFlow; uniform float uAlpha; uniform float uDim;
varying vec2 vUv; varying vec3 vN; varying vec3 vV;
float hash(vec2 p){ return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
${LIGHT}
void main(){
  vec3 col = mix(uA, uB, vUv.x);
  float s = vUv.x * uLen - uPhase;
  float a = vUv.y;
  vec3 c = col;
  if (uKind < 0.5) {
    float w = abs(fract(a * 2.0) - 0.5) * 2.0;
    float ph = fract((s + w * 0.3) / 0.9);
    float m = smoothstep(0.0, 0.06, ph) * (1.0 - smoothstep(0.2, 0.3, ph));
    c = col * (0.8 + 0.45 * m * (0.25 + 0.75 * uFlow));
  } else {
    float stripe = step(0.5, fract((s + a) / 0.48));
    c = col * (0.72 + 0.16 * stripe);
    float cs = uKind < 1.5 ? 0.16 : (uKind < 2.5 ? 0.3 : 0.22);
    vec2 g = vec2(s, a) / cs; vec2 id = floor(g); vec2 f = fract(g) - 0.5;
    float h = hash(id);
    float present = uKind < 1.5 ? 0.85 : (uKind < 2.5 ? 0.4 : 0.6);
    if (h < present) {
      f += (vec2(hash(id + 1.7), hash(id + 4.3)) - 0.5) * 0.35;
      float d = length(f);
      bool liquid = uKind < 1.5 || (uKind > 2.5 && hash(id + 2.2) < 0.5);
      if (liquid) { float r = 0.2 + 0.08 * hash(id + 9.1); c = mix(c, col * 1.3 + 0.08, smoothstep(r, r - 0.08, d) * 0.9); }
      else { float r = 0.3 + 0.1 * hash(id + 9.1); float ring = smoothstep(r, r - 0.05, d) - smoothstep(r - 0.08, r - 0.14, d); c = mix(c, vec3(1.0), ring * 0.75); }
    }
  }
  c = shade(c);
  float lum = dot(c, vec3(0.299, 0.587, 0.114));
  c = mix(c, vec3(lum * 0.45), uDim);
  gl_FragColor = vec4(c, uAlpha);
}`;
// Plate heat exchanger: two sides side by side (u < 0.5 / u > 0.5), each a vertical gradient,
// with plate lines and a chevron pressing pattern.
const HX_FS = /* glsl */ `
uniform vec3 uLT; uniform vec3 uLB; uniform vec3 uRT; uniform vec3 uRB; uniform float uPlates; uniform float uDim;
varying vec2 vUv; varying vec3 vN; varying vec3 vV;
${LIGHT}
void main(){
  float side = smoothstep(0.42, 0.58, vUv.x);
  vec3 left = mix(uLB, uLT, vUv.y), right = mix(uRB, uRT, vUv.y);
  vec3 c = mix(left, right, side);
  float chev = abs(fract(vUv.y * 9.0 + abs(vUv.x - 0.5) * 3.0) - 0.5);
  c *= 0.86 + 0.18 * smoothstep(0.1, 0.0, chev);
  float plate = abs(fract(vUv.x * uPlates) - 0.5);
  c *= 0.9 + 0.1 * smoothstep(0.0, 0.2, plate);
  c = shade(c);
  float lum = dot(c, vec3(0.299, 0.587, 0.114));
  c = mix(c, vec3(lum * 0.45), uDim);
  gl_FragColor = vec4(c, 1.0);
}`;

const KIND = { water: 0, liq: 1, vap: 2, tp: 3 };
const v3 = (a) => new THREE.Vector3(a[0], a[1], a[2]);
const lerp = (a, b, t) => a + (b - a) * t;
const clamp = (x, a = 0, b = 1) => Math.min(b, Math.max(a, x));
const nz = (x, d = 0) => (Number.isFinite(x) ? x : d);

function roundedPath(pts, r = 0.6) {
  const path = new THREE.CurvePath();
  let prev = pts[0].clone();
  for (let i = 1; i < pts.length; i++) {
    const p = pts[i];
    if (i < pts.length - 1 && r > 0) {
      const d1 = p.clone().sub(pts[i - 1]), d2 = pts[i + 1].clone().sub(p);
      const rr = Math.min(r, d1.length() / 2, d2.length() / 2);
      const a = p.clone().sub(d1.normalize().multiplyScalar(rr));
      const b = p.clone().add(d2.normalize().multiplyScalar(rr));
      if (a.distanceTo(prev) > 1e-4) path.add(new THREE.LineCurve3(prev.clone(), a));
      path.add(new THREE.QuadraticBezierCurve3(a, p.clone(), b));
      prev = b;
    } else { path.add(new THREE.LineCurve3(prev.clone(), p.clone())); prev = p.clone(); }
  }
  return path;
}

const M = (o) => new THREE.MeshStandardMaterial(o);
const MAT = {
  frame: M({ color: 0x3a414c, metalness: 0.6, roughness: 0.4 }),
  panel: M({ color: 0xdfe4ea, metalness: 0.15, roughness: 0.6 }),
  glass: M({ color: 0xbfd6ee, metalness: 0.1, roughness: 0.05, transparent: true, opacity: 0.08, depthWrite: false, side: THREE.DoubleSide }),
  comp: M({ color: 0x23272e, metalness: 0.55, roughness: 0.35 }),
  steel: M({ color: 0x8b97a8, metalness: 0.7, roughness: 0.35 }),
  brass: M({ color: 0xc9a24a, metalness: 0.8, roughness: 0.3 }),
  black: M({ color: 0x15181d, metalness: 0.3, roughness: 0.6 }),
  blade: M({ color: 0x9aa6b6, metalness: 0.5, roughness: 0.35, side: THREE.DoubleSide }),
  blue: M({ color: 0x2c6ea6, metalness: 0.5, roughness: 0.35 }),
  hioki: M({ color: 0xe9ecef, metalness: 0.1, roughness: 0.55 }),
  hiokiDark: M({ color: 0x2a3340, metalness: 0.2, roughness: 0.6 }),
  cable: M({ color: 0x1d1f24, metalness: 0.1, roughness: 0.8 }),
  orange: M({ color: 0xe48a2a, metalness: 0.3, roughness: 0.5 }),
  floor: M({ color: 0x1a2029, metalness: 0.0, roughness: 0.95 }),
};
const INST = { '°C': 0xff9a3c, 'L/min': 0x5cff9a, 'bar g': 0x3cc8ff, '%': 0xd0d0d0, steps: 0xc9a24a, Hz: 0xffffff };

export class Plant {
  constructor(scene) {
    this.scene = scene;
    this.root = new THREE.Group();
    scene.add(this.root);
    this.pipes = [];      // { mat, tA, tB, kind, flow, phase, group }
    this.hx = [];         // { mat, temps: [LT, LB, RT, RB], group }
    this.labels = [];     // { obj, el, key, group, key: bool }
    this.cards = [];      // { obj, el, render(get), group }
    this.spin = [];       // { obj, axis, speed(get) }
    this.updaters = [];   // (get, dt, t) => void
    this.groupDim = {};
    this.build();
  }

  // ------------------------------------------------------------ primitives
  pipe(group, pts, o) {
    const P = pts.map(v3);
    const path = roundedPath(P, o.bend ?? 0.6);
    const segs = Math.max(8, Math.round(path.getLength() * 6));
    const geo = new THREE.TubeGeometry(path, segs, o.r ?? 0.3, 14, false);
    const mat = new THREE.ShaderMaterial({
      uniforms: {
        uA: { value: new THREE.Vector3() }, uB: { value: new THREE.Vector3() },
        uPhase: { value: 0 }, uLen: { value: path.getLength() / (3 * (o.r ?? 0.3)) },
        uKind: { value: KIND[o.kind] }, uFlow: { value: 0 }, uAlpha: { value: 1 }, uDim: { value: 0 },
      },
      vertexShader: VS, fragmentShader: PIPE_FS,
    });
    const mesh = new THREE.Mesh(geo, mat);
    this.root.add(mesh);
    // insulation-style end collars
    this.pipes.push({ mat, tA: o.tA, tB: o.tB || o.tA, kind: o.kind, flow: o.flow || (() => 0), phase: 0, group, scale: o.speed ?? 1 });
    return mesh;
  }

  box(mat, size, pos, parent = this.root) {
    const m = new THREE.Mesh(new THREE.BoxGeometry(...size), mat);
    m.position.set(...pos);
    parent.add(m);
    return m;
  }
  cyl(mat, r, h, pos, parent = this.root, seg = 32, rTop = r) {
    const m = new THREE.Mesh(new THREE.CylinderGeometry(rTop, r, h, seg), mat);
    m.position.set(...pos);
    parent.add(m);
    return m;
  }

  hxBlock(group, size, pos, temps, plates = 40) {
    const mat = new THREE.ShaderMaterial({
      uniforms: {
        uLT: { value: new THREE.Vector3() }, uLB: { value: new THREE.Vector3() },
        uRT: { value: new THREE.Vector3() }, uRB: { value: new THREE.Vector3() },
        uPlates: { value: plates }, uDim: { value: 0 },
      },
      vertexShader: VS, fragmentShader: HX_FS,
    });
    const m = this.box(mat, size, pos);
    this.hx.push({ mat, temps, group });
    // end frame plates
    const [w, h, d] = size;
    this.box(MAT.steel, [w + 0.25, h + 0.25, 0.18], [pos[0], pos[1], pos[2] + d / 2 + 0.09]);
    this.box(MAT.steel, [w + 0.25, h + 0.25, 0.18], [pos[0], pos[1], pos[2] - d / 2 - 0.09]);
    return m;
  }

  /** Instrument bubble on a pipe, with a leader line to a live label. */
  sensor(group, key, at, off = [0, 2, 0], opts = {}) {
    const meta = chMeta(key);
    const p = v3(at), q = p.clone().add(v3(off));
    const src = opts.calc ? 'calc' : meta.group === 'plc' ? 'plc' : 'mb';
    const geo = src === 'calc' ? new THREE.OctahedronGeometry(0.42) : src === 'plc' ? new THREE.BoxGeometry(0.5, 0.5, 0.5) : new THREE.SphereGeometry(0.28, 16, 12);
    const ball = new THREE.Mesh(geo,
      new THREE.MeshStandardMaterial({ color: INST[meta.unit] ?? 0xffffff, emissive: INST[meta.unit] ?? 0xffffff, emissiveIntensity: 0.35 }));
    ball.position.copy(p);
    this.root.add(ball);
    const line = new THREE.Line(new THREE.BufferGeometry().setFromPoints([p, q]),
      new THREE.LineBasicMaterial({ color: 0x9fb0c4, transparent: true, opacity: 0.55 }));
    this.root.add(line);
    const el = document.createElement('div');
    el.className = `tag u-${(meta.unit || 'x').replace(/[^a-z]/gi, '') || 'x'} src-${src}`;
    el.innerHTML = `<b>${opts.label || meta.label}</b><span class="v">—</span><i>${meta.unit}</i>`;
    el.title = `${meta.desc}${meta.topic ? ` · ${meta.topic}` : meta.reg ? ` · device ${meta.dev} reg ${meta.reg}` : meta.field ? ` · Hioki ${meta.field}` : ''}`;
    const obj = new CSS2DObject(el);
    obj.position.copy(q);
    this.root.add(obj);
    const sub = meta.topic ? meta.topic.replace('PLC/', 'PLC ') : meta.reg ? `d${meta.dev}_${meta.reg}` : '';
    this.labels.push({ id: `s:${key}`, name: opts.label || meta.label, sub, obj, el, vEl: el.querySelector('.v'), key, group, main: !!opts.main, dp: meta.dp, isT: meta.unit === '°C', parts: [ball, line] });
  }

  /** HTML card anchored in the scene, re-rendered from values. */
  card(group, at, cls, render, main = true) {
    const el = document.createElement('div');
    el.className = `card3d ${cls}`;
    const obj = new CSS2DObject(el);
    obj.position.copy(v3(at));
    this.root.add(obj);
    const NAMES = { small: 'Fan', 'comp left': 'Compressor 1 card', 'comp right': 'Compressor 2 card', lc2: 'Lab Cooler 2 card', hioki: 'Hioki logger card' };
    this.cards.push({ id: `c:${cls}`, name: NAMES[cls] || cls, sub: 'card', obj, el, render, group, main });
  }

  equipLabel(group, text, at) {
    const el = document.createElement('div');
    el.className = 'equip';
    el.textContent = text;
    const obj = new CSS2DObject(el);
    obj.position.copy(v3(at));
    this.root.add(obj);
    this.labels.push({ id: 'equip', obj, el, group, main: true, equip: true, parts: [] });
  }

  // ------------------------------------------------------------ the plant
  build() {
    const R = this.root;
    // floor + grid
    const floor = new THREE.Mesh(new THREE.PlaneGeometry(140, 80), MAT.floor);
    floor.rotation.x = -Math.PI / 2; floor.position.set(-10, -0.01, 0);
    R.add(floor);
    const grid = new THREE.GridHelper(140, 70, 0x2b3542, 0x222a35);
    grid.position.set(-10, 0, 0);
    R.add(grid);

    this.buildCabinet();
    this.buildFans();
    for (const s of [-1, 1]) this.buildCircuit(s);
    this.buildWaterSide();
    this.buildLabCooler();
    this.buildElectrical();
    this.buildAir();
  }

  buildCabinet() {
    const X = 12.4, Z0 = -6.2, Z1 = 6.4, Y0 = 0.6, Y1 = 19;
    const posts = [[-X, Z0], [X, Z0], [-X, Z1], [X, Z1]];
    for (const [x, z] of posts) this.box(MAT.frame, [0.5, Y1 - Y0, 0.5], [x, (Y0 + Y1) / 2, z]);
    for (const y of [Y0, Y1]) {
      this.box(MAT.frame, [2 * X + 0.5, 0.4, 0.5], [0, y, Z0]);
      this.box(MAT.frame, [2 * X + 0.5, 0.4, 0.5], [0, y, Z1]);
      this.box(MAT.frame, [0.5, 0.4, Z1 - Z0], [-X, y, (Z0 + Z1) / 2]);
      this.box(MAT.frame, [0.5, 0.4, Z1 - Z0], [X, y, (Z0 + Z1) / 2]);
    }
    // base rails and drip tray
    this.box(MAT.frame, [2 * X, 0.6, 1], [0, 0.3, Z0 + 1]);
    this.box(MAT.frame, [2 * X, 0.6, 1], [0, 0.3, Z1 - 1]);
    this.box(MAT.panel, [2 * X, 0.2, Z1 - Z0], [0, Y0 + 0.1, (Z0 + Z1) / 2]);
    // glass skins so the internals show
    const g = (w, h, pos, ry = 0) => {
      const m = new THREE.Mesh(new THREE.PlaneGeometry(w, h), MAT.glass);
      m.position.set(...pos); m.rotation.y = ry; this.root.add(m);
    };
    g(2 * X, Y1 - Y0, [0, (Y0 + Y1) / 2, Z1]);
    g(Z1 - Z0, Y1 - Y0, [-X, (Y0 + Y1) / 2, (Z0 + Z1) / 2], Math.PI / 2);
    g(Z1 - Z0, Y1 - Y0, [X, (Y0 + Y1) / 2, (Z0 + Z1) / 2], Math.PI / 2);
    // top deck
    const deck = this.box(MAT.panel, [2 * X, 0.3, Z1 - Z0], [0, Y1 + 0.15, (Z0 + Z1) / 2]);
    deck.material = MAT.panel;
    // name plate
    const c = document.createElement('canvas'); c.width = 512; c.height = 96;
    const x = c.getContext('2d');
    x.fillStyle = '#e9edf2'; x.fillRect(0, 0, 512, 96);
    x.fillStyle = '#0d5ea8'; x.font = '700 52px Inter, Arial'; x.fillText('PHINIX', 24, 64);
    x.fillStyle = '#4a5563'; x.font = '500 26px Inter, Arial'; x.fillText('R290 · 2 circuits · air source', 210, 60);
    const tex = new THREE.CanvasTexture(c); tex.colorSpace = THREE.SRGBColorSpace;
    const plate = new THREE.Mesh(new THREE.PlaneGeometry(9, 1.7), new THREE.MeshBasicMaterial({ map: tex }));
    plate.position.set(0, 17.6, Z1 + 0.02);
    this.root.add(plate);
    this.equipLabel('unit', 'PHINIX air-source heat pump (R290)', [0, 22.8, 0]);
  }

  buildFans() {
    for (const x of [-6, 6]) {
      const ring = new THREE.Mesh(new THREE.TorusGeometry(4.6, 0.25, 10, 64), MAT.frame);
      ring.rotation.x = Math.PI / 2; ring.position.set(x, 20.6, 0);
      this.root.add(ring);
      this.cyl(MAT.glass, 4.6, 1.4, [x, 19.9, 0], this.root, 48);
      // guard spokes
      for (let i = 0; i < 8; i++) {
        const sp = this.box(MAT.frame, [9.2, 0.08, 0.08], [x, 21.0, 0]);
        sp.rotation.y = (i * Math.PI) / 8;
      }
      const hub = new THREE.Group(); hub.position.set(x, 20.4, 0); this.root.add(hub);
      this.cyl(MAT.black, 0.7, 0.6, [0, 0, 0], hub);
      for (let i = 0; i < 4; i++) {
        const b = new THREE.Mesh(new THREE.BoxGeometry(3.6, 0.08, 1.4), MAT.blade);
        b.position.set(2.2, 0, 0); b.rotation.x = 0.35;
        const arm = new THREE.Group(); arm.rotation.y = (i * Math.PI) / 2; arm.add(b); hub.add(arm);
      }
      this.spin.push({ obj: hub, axis: 'y', speed: (get) => (nz(get('FAN_RPM')) / 60) * 2 * Math.PI * 0.12 });
    }
    this.card('unit', [0, 25, 0], 'small', (get) =>
      `<h4>Fan</h4><div class="row"><b>${fmt(get('FAN_RPM'), 0)}</b><i>rpm</i><b>${fmt(get('FAN_W'), 0)}</b><i>W</i></div>`, false);
  }

  /** One refrigerant circuit. s = -1 → circuit 1 (left), s = +1 → circuit 2 (right). */
  buildCircuit(s) {
    const n = s < 0 ? 1 : 2, C = `C${n}`, g = `c${n}`;
    const X = (x) => s * x;
    const hz = (get) => clamp(nz(get(`${C}_HZ`)) / 110);
    // --- compressor (DC inverter, vertical shell)
    const comp = new THREE.Group(); comp.position.set(X(8), 0.8, 1.5); this.root.add(comp);
    this.cyl(MAT.comp, 1.6, 5, [0, 2.6, 0], comp);
    const dome = new THREE.Mesh(new THREE.SphereGeometry(1.6, 32, 16, 0, Math.PI * 2, 0, Math.PI / 2), MAT.comp);
    dome.position.set(0, 5.1, 0); comp.add(dome);
    const bot = new THREE.Mesh(new THREE.SphereGeometry(1.6, 32, 16, 0, Math.PI * 2, Math.PI / 2, Math.PI / 2), MAT.comp);
    bot.position.set(0, 0.1, 0); comp.add(bot);
    this.cyl(MAT.black, 0.9, 0.5, [0, 3.6, 1.55], comp, 24).rotation.x = Math.PI / 2; // terminal box
    for (const [fx, fz] of [[-1.2, -1.2], [1.2, -1.2], [-1.2, 1.2], [1.2, 1.2]]) this.cyl(MAT.frame, 0.25, 0.5, [fx, -0.9, fz], comp, 12);
    // accumulator
    this.cyl(MAT.comp, 0.7, 3.2, [X(10.6), 3.4, 1.5]);
    this.updaters.push((get, dt, t) => {
      const a = hz(get) * 0.05;
      comp.position.x = X(8) + Math.sin(t * 2 * Math.PI * nz(get(`${C}_HZ`)) / 6) * a;
      comp.position.z = 1.5 + Math.cos(t * 2 * Math.PI * nz(get(`${C}_HZ`)) / 7) * a;
    });
    this.equipLabel(g, `Compressor ${n}`, [X(8), 8.2, 4.2]);

    // --- condenser BPHE (refrigerant on the outer half, water on the inner half)
    const cx = X(3.5);
    this.hxBlock(g, [2.6, 7, 1.4], [cx, 4.6, 3.2],
      s < 0 ? [`${C}_DIS`, `${C}_AF`, 'PX_WOUT', 'PX_WIN'] : ['PX_WOUT', 'PX_WIN', `${C}_DIS`, `${C}_AF`], 30);
    for (const [px, py] of [[X(4.3), 7.4], [X(4.3), 1.8], [X(2.7), 7.4], [X(2.7), 1.8]]) this.cyl(MAT.steel, 0.34, 0.9, [px, py, 4.3], this.root, 16).rotation.x = Math.PI / 2;
    this.equipLabel(g, `Condenser ${n} (BPHE)`, [cx, 9.0, 5.6]);

    // --- EEV
    // low down on the liquid riser at the front, well clear of the discharge line (y 7.4-9.6)
    const eev = new THREE.Group(); eev.position.set(X(5.8), 4.4, 4.75); this.root.add(eev);
    this.cyl(MAT.brass, 0.45, 1.6, [0, 0.8, 0], eev, 16);
    // stepper-motor head sticks out sideways so the two-phase line can leave the top of the body
    const head = new THREE.Group(); head.position.set(s * 1.0, 0.8, 0); eev.add(head);
    this.cyl(MAT.black, 0.6, 1.2, [0, 0, 0], head, 20).rotation.z = Math.PI / 2;
    this.box(MAT.orange, [0.12, 0.9, 0.12], [s * 0.62, 0, 0.45], head);
    // the orange index mark turns with the step count, so valve movement is visible
    this.spin.push({ obj: head, axis: 'x', speed: () => 0, angle: (get) => nz(get(`${C}_EEV`)) / 480 * Math.PI * 4 });
    this.equipLabel(g, `EEV ${n}`, [X(7.4), 4.2, 6.6]);

    // --- coil (circuit's half of the back face) + serpentine tube
    const coilMat = new THREE.MeshStandardMaterial({ color: 0x7f8c9a, metalness: 0.4, roughness: 0.5, transparent: true, opacity: 0.55, map: finTexture() });
    const coil = this.box(coilMat, [11.2, 15.5, 1.2], [X(6.0), 10.0, -5.0]);
    coil.renderOrder = 1;
    this.updaters.push((get) => { const c = tempRGB(get(`${C}_COIL`)); coilMat.color.setRGB(0.45 + c[0] * 0.55, 0.45 + c[1] * 0.55, 0.45 + c[2] * 0.55); });
    this.equipLabel(g, `Air coil ${n} (evaporator)`, [X(6), 18.4, -6.6]);

    // --- refrigerant pipes
    const rFlow = (get) => hz(get);
    // discharge: dome → condenser top (outer port)
    this.pipe(g, [[X(8), 7.4, 1.5], [X(8), 9.6, 1.5], [X(4.3), 9.6, 1.5], [X(4.3), 9.6, 4.75], [X(4.3), 7.4, 4.75]],
      { kind: 'vap', r: 0.32, tA: `${C}_DIS`, flow: rFlow, speed: 1.6 });
    // liquid: condenser bottom → riser → EEV
    this.pipe(g, [[X(4.3), 1.8, 4.75], [X(5.8), 1.8, 4.75], [X(5.8), 4.4, 4.75]],
      { kind: 'liq', r: 0.22, tA: `${C}_AF`, flow: rFlow, speed: 0.6 });
    // two-phase: EEV → top of coil → serpentine through the coil
    const rows = [16.5, 14.5, 12.5, 10.5, 8.5, 6.5, 4.5];
    const serp = [[X(5.8), 6.0, 4.75], [X(5.8), 16.5, 4.75], [X(5.8), 16.5, -4.2], [X(1.0), 16.5, -4.2]];
    rows.forEach((y, i) => {
      const xa = i % 2 === 0 ? X(1.0) : X(11.0), xb = i % 2 === 0 ? X(11.0) : X(1.0);
      if (i) serp.push([xa, y, -4.2]);
      serp.push([xb, y, -4.2]);
    });
    this.pipe(g, serp, { kind: 'tp', r: 0.22, tA: `${C}_TEV`, tB: `${C}_SUC`, flow: rFlow, speed: 1.2, bend: 0.9 });
    // suction: coil outlet → accumulator → compressor
    this.pipe(g, [[X(11.0), 4.5, -4.2], [X(11.0), 3.0, -4.2], [X(10.6), 3.0, -2.0], [X(10.6), 5.4, -2.0], [X(10.6), 5.4, 1.5]],
      { kind: 'vap', r: 0.32, tA: `${C}_SUC`, flow: rFlow, speed: 1.6 });
    this.pipe(g, [[X(10.6), 1.6, 1.5], [X(10.6), 1.2, 1.5], [X(9.2), 1.2, 1.5], [X(9.2), 2.6, 1.5]],
      { kind: 'vap', r: 0.28, tA: `${C}_SUC`, flow: rFlow, speed: 1.6 });

    // --- sensors
    // (3) exhaust on the discharge line just after the compressor
    this.sensor(g, `${C}_DIS`, [X(8), 8.7, 1.5], [X(-2.6), 1.6, 0.4], { main: true });
    // (4) antifreeze: refrigerant liquid pipe at the plate HX outlet, before the EEV
    this.sensor(g, `${C}_AF`, [X(5.1), 1.8, 4.75], [X(-0.4), -1.0, 2.6]);
    this.sensor(g, `${C}_EEV`, [X(5.8), 5.2, 4.75], [X(1.2), 1.4, 2.4], { main: true });
    // (5) coil sensor clipped to a coil tube, likely on the distributor side
    this.sensor(g, `${C}_COIL`, [X(2.6), 16.5, -4.2], [X(0.6), 1.8, 2.4]);
    // (10) evaporating: not a sensor, R290 saturation at LP calculated by the PHINIX
    this.sensor(g, `${C}_TEV`, [X(10.6), 4.0, -2.0], [X(2.8), -1.0, -0.8], { calc: true });
    // (9) low-pressure transducer on the suction pipe
    this.sensor(g, `${C}_LP`, [X(10.6), 5.4, -0.8], [X(2.8), 1.6, 0.2]);
    // (8) suction temperature at the compressor inlet
    this.sensor(g, `${C}_SUC`, [X(9.9), 1.2, 1.5], [X(2.2), -0.6, 2.6], { main: true });

    // --- compressor / inverter card (Hz, current, voltage, est. power)
    this.card(g, [X(8), 0.5, 12], `comp ${s < 0 ? 'left' : 'right'}`, (get) => `
      <h4>Compressor ${n} <small>inverter ${n}</small></h4>
      <div class="big"><b>${fmt(get(`${C}_HZ`), 0)}</b><i>Hz</i></div>
      <div class="grid">
        <span>Current</span><b>${fmt(get(`${C}_A`), 1)} A</b>
        <span>Supply</span><b>${fmt(get(`${C}_V`), 0)} V</b>
        <span>DC link</span><b>${fmt(get(`${C}_DC`), 0)} V</b>
        <span>Power ≈</span><b>${fmt(get(`${C}_PEST`), 2)} kW</b>
        <span>Superheat</span><b>${fmt(get(`${C}_SH`), 1)} K</b>
        <span>R290 flow</span><b>${fmt(get(`${C}_MREF`), 0)} kg/h</b>
      </div>`);
  }

  buildWaterSide() {
    const g = 'water';
    const vf = (get) => clamp(nz(get('SO_VF31')) / 150);
    const half = (get) => vf(get) * 0.5;
    // inlet main → tee → both condensers (parallel)
    this.pipe(g, [[-14, 1.0, 7.4], [-14, 1.0, 5.9], [-2.7, 1.0, 5.9]], { kind: 'water', r: 0.42, tA: 'SO_TT32', tB: 'PX_WIN', flow: vf });
    this.pipe(g, [[-14, 2.2, 9.5], [-14, 1.0, 9.5], [-14, 1.0, 7.4]], { kind: 'water', r: 0.42, tA: 'SO_TT32', flow: vf });
    // tee at x = -2.7: plate HX 1 takes off straight up, plate HX 2 is fed along the header
    this.pipe(g, [[-2.7, 1.0, 5.9], [-2.7, 1.8, 5.9], [-2.7, 1.8, 4.75]], { kind: 'water', r: 0.3, tA: 'PX_WIN', flow: half });
    this.pipe(g, [[-2.7, 1.0, 5.9], [2.7, 1.0, 5.9], [2.7, 1.8, 5.9], [2.7, 1.8, 4.75]], { kind: 'water', r: 0.3, tA: 'PX_WIN', flow: half });
    this.pipe(g, [[-2.7, 7.4, 4.75], [-2.7, 7.4, 5.9], [-2.7, 8.4, 5.9]], { kind: 'water', r: 0.3, tA: 'PX_WOUT', flow: half });
    this.pipe(g, [[2.7, 7.4, 4.75], [2.7, 7.4, 5.9], [2.7, 8.4, 5.9], [-2.7, 8.4, 5.9]], { kind: 'water', r: 0.3, tA: 'PX_WOUT', flow: half });
    this.box(MAT.steel, [0.9, 0.9, 0.9], [-2.7, 1.0, 5.9]);
    this.box(MAT.steel, [0.9, 0.9, 0.9], [-2.7, 8.4, 5.9]);
    // outlet main → Lab Cooler 2 hot inlet
    this.pipe(g, [[-2.7, 8.4, 5.9], [-26.2, 8.4, 5.9], [-26.2, 8.4, 3.7]], { kind: 'water', r: 0.42, tA: 'PX_WOUT', tB: 'SO_TT33', flow: vf });
    // Lab Cooler 2 hot outlet → SO-TT31 → pump → flow meter → back
    this.pipe(g, [[-26.2, 2.2, 3.7], [-26.2, 2.2, 9.5], [-20.2, 2.2, 9.5]], { kind: 'water', r: 0.42, tA: 'SO_TT31', flow: vf });
    this.pipe(g, [[-17.6, 2.2, 9.5], [-14, 2.2, 9.5]], { kind: 'water', r: 0.42, tA: 'SO_TT31', tB: 'SO_TT32', flow: vf });
    this.equipLabel(g, 'Parallel water headers', [0, 10.2, 7.6]);

    // source pump SO-VS31
    const pump = new THREE.Group(); pump.position.set(-18.9, 2.2, 9.5); this.root.add(pump);
    const volute = this.cyl(MAT.blue, 1.2, 1.0, [0, 0, 0], pump, 32); volute.rotation.x = Math.PI / 2;
    const motor = this.cyl(MAT.blue, 0.9, 2.4, [0, 0, -1.8], pump, 24); motor.rotation.x = Math.PI / 2;
    this.cyl(MAT.frame, 0.2, 2.2, [0, -1.1, -1], pump, 8);
    const imp = new THREE.Group(); imp.position.set(0, 0, 0.55); pump.add(imp);
    for (let i = 0; i < 6; i++) { const b = this.box(MAT.steel, [1.8, 0.14, 0.1], [0, 0, 0], imp); b.rotation.z = (i * Math.PI) / 6; }
    this.spin.push({ obj: imp, axis: 'z', speed: (get) => nz(get('SO_VS31')) * 0.25 });
    this.equipLabel(g, 'Source pump', [-18.9, 5.4, 9.5]);

    // flow meter SO-VF31 (magnetic, flanged)
    const fm = this.cyl(MAT.steel, 0.75, 1.4, [-16.2, 2.2, 9.5], this.root, 24); fm.rotation.z = Math.PI / 2;
    this.box(MAT.hiokiDark, [0.9, 1.1, 0.9], [-16.2, 3.5, 9.5]);

    // sensors
    this.sensor(g, 'SO_TT33', [-17, 8.4, 5.9], [0, 2.4, 0.6], { main: true });
    this.sensor(g, 'SO_TT31', [-24, 2.2, 9.5], [-0.8, 2.6, 1.0]);
    this.sensor(g, 'SO_VS31', [-18.9, 3.2, 9.5], [-1.4, 3.6, 1.4], { main: true });
    this.sensor(g, 'SO_VF31', [-16.2, 4.1, 9.5], [1.6, 2.6, 1.0], { main: true });
    this.sensor(g, 'SO_TT32', [-14, 1.0, 8.2], [-2.2, 2.0, 1.4], { main: true });
    // (1)/(2) PHINIX water in / out at the plate HXs (one pair, shared by both parallel HXs)
    this.sensor('unit', 'PX_WIN', [-5.5, 1.0, 5.9], [0, 1.4, 2.6]);
    this.sensor('unit', 'PX_WOUT', [-5.5, 8.4, 5.9], [0, 2.0, 1.6]);
    // (7) ambient on the air inlet side of the coil
    this.sensor('unit', 'PX_AMB', [0, 11, -8.5], [0, 2.0, -1.0], { main: true });
    // (6) PLC fin thermocouple on the outdoor coil fins (air inlet face)
    this.sensor('unit', 'PH_TC32', [-7, 7.5, -5.7], [-1.4, -1.6, -2.2], { main: true });
  }

  buildLabCooler() {
    const g = 'water';
    this.hxBlock(g, [3.2, 8.4, 1.8], [-27, 5.3, 2.0], ['CW_TC23', 'CW_TC22', 'SO_TT33', 'SO_TT31'], 70);
    for (const [px, py] of [[-26.2, 8.4], [-26.2, 2.2], [-27.8, 8.4], [-27.8, 2.2]]) this.cyl(MAT.steel, 0.42, 1.0, [px, py, 3.3], this.root, 16).rotation.x = Math.PI / 2;
    // stand
    this.box(MAT.frame, [4.2, 0.3, 2.8], [-27, 0.9, 2.0]);
    for (const x of [-28.8, -25.2]) this.box(MAT.frame, [0.3, 0.9, 2.4], [x, 0.45, 2.0]);
    this.equipLabel(g, 'Lab Cooler 2 (WW-HX02)', [-27, 11.4, 2.0]);

    // cooling water from / to the dry coolers (via Lab Cooler 1), CW-GV21 on the supply
    const cw = (get) => clamp(nz(get('CW_GV21')) / 100);
    this.pipe(g, [[-46, 2.2, 4.4], [-27.8, 2.2, 4.4], [-27.8, 2.2, 3.7]], { kind: 'water', r: 0.36, tA: 'CW_TC22', flow: cw });
    this.pipe(g, [[-27.8, 8.4, 3.7], [-27.8, 8.4, 4.4], [-46, 8.4, 4.4]], { kind: 'water', r: 0.36, tA: 'CW_TC23', flow: cw });
    // control valve
    const vb = this.box(MAT.steel, [1.4, 1.1, 1.1], [-37, 2.2, 4.4]);
    vb.material = MAT.steel;
    this.cyl(MAT.steel, 0.12, 1.6, [-37, 3.4, 4.4], this.root, 8);
    const act = this.cyl(MAT.orange, 0.95, 0.9, [-37, 4.6, 4.4], this.root, 24);
    this.updaters.push((get) => { act.position.y = 4.4 + 0.6 * clamp(nz(get('CW_GV21')) / 100); });
    this.equipLabel(g, 'CW-GV21', [-37, 6.4, 4.4]);
    this.equipLabel(g, '← cooling water from dry coolers (after Lab Cooler 1)', [-41, 0.6, 6.2]);
    this.equipLabel(g, '← back to dry coolers', [-41, 10.2, 4.4]);
    this.sensor(g, 'CW_TC22', [-31.5, 2.2, 4.4], [0, -0.2, 2.6]);
    this.sensor(g, 'CW_TC23', [-31.5, 8.4, 4.4], [0, 2.2, 0.8]);
    this.sensor(g, 'CW_GV21', [-37, 5.2, 4.4], [-2.0, 2.6, 0.6], { main: true });

    this.card(g, [-27, 14.6, 2.0], 'lc2', (get) => `
      <h4>Lab Cooler 2 <small>heat sink</small></h4>
      <div class="grid">
        <span>Duty</span><b>${fmt(get('Q'), 1)} kW</b>
        <span>Hot side</span><b>${fmt(get('SO_TT33'), 1)} → ${fmt(get('SO_TT31'), 1)} °C</b>
        <span>CW side</span><b>${fmt(get('CW_TC22'), 1)} → ${fmt(get('CW_TC23'), 1)} °C</b>
        <span>CW-GV21</span><b>${fmt(get('CW_GV21'), 0)} %</b>
      </div>`, false);
  }

  buildElectrical() {
    const g = 'elec';
    // isolator on the right-hand side of the unit
    this.box(MAT.panel, [0.8, 3.2, 2.4], [12.9, 10, 2]);
    this.box(MAT.orange, [0.3, 0.9, 0.5], [13.4, 10.4, 2]);
    // supply cable from the floor through the CT clamps to the isolator
    const cable = (pts, r = 0.22) => {
      const path = roundedPath(pts.map(v3), 1.2);
      const m = new THREE.Mesh(new THREE.TubeGeometry(path, 80, r, 10, false), MAT.cable);
      this.root.add(m);
    };
    cable([[24, 0.2, -4], [16, 0.2, -4], [16, 8.6, -4], [16, 8.6, 2], [13.3, 8.6, 2]], 0.3);
    // CT clamps
    for (const z of [-2.6, -1.6, -0.6]) {
      const ct = new THREE.Mesh(new THREE.TorusGeometry(0.55, 0.18, 8, 24), MAT.hiokiDark);
      ct.position.set(16, 8.6, z); this.root.add(ct);
    }
    // logger on a small stand
    this.box(MAT.frame, [0.4, 6, 0.4], [20, 3, 2]);
    this.box(MAT.frame, [3, 0.3, 3], [20, 0.15, 2]);
    const body = this.box(MAT.hioki, [4.4, 3.2, 1.4], [20, 7.6, 2]);
    body.rotation.y = -0.35;
    const screen = document.createElement('canvas'); screen.width = 256; screen.height = 160;
    const tex = new THREE.CanvasTexture(screen); tex.colorSpace = THREE.SRGBColorSpace;
    const scr = new THREE.Mesh(new THREE.PlaneGeometry(3.0, 1.9), new THREE.MeshBasicMaterial({ map: tex }));
    scr.position.set(0, 0.25, 0.71); body.add(scr);
    let lastDraw = 0;
    this.updaters.push((get, dt, t) => {
      if (t - lastDraw < 0.5) return;
      lastDraw = t;
      const x = screen.getContext('2d');
      x.fillStyle = '#06141f'; x.fillRect(0, 0, 256, 160);
      x.fillStyle = '#5cffb0'; x.font = '600 18px JetBrains Mono, monospace';
      x.fillText('P', 12, 34); x.font = '700 40px JetBrains Mono, monospace';
      x.fillText(`${fmt(get('HK_P'), 2)}`, 40, 46); x.font = '600 18px JetBrains Mono, monospace'; x.fillText('kW', 200, 46);
      x.fillStyle = '#9fd4ff';
      x.fillText(`I ${fmt(get('HK_I1'), 1)} / ${fmt(get('HK_I2'), 1)} A`, 12, 90);
      x.fillText(`U ${fmt(get('HK_U1'), 0)} / ${fmt(get('HK_U2'), 0)} V`, 12, 116);
      x.fillText(`f ${fmt(get('HK_F'), 2)} Hz PF ${fmt(get('HK_PF'), 3)}`, 12, 142);
      tex.needsUpdate = true;
    });
    // CT leads
    for (const z of [-2.6, -1.6, -0.6]) cable([[16, 8.0, z], [17.5, 6, z], [19, 6.2, 1.6]], 0.06);
    this.equipLabel(g, 'Hioki power logger (meter1)', [20, 10.4, 2]);
    this.equipLabel(g, 'Isolator · 400 V 3φ supply', [13.5, 12.6, 2]);
    this.card(g, [24.5, 8, 3], 'hioki', (get) => `
      <h4>Hioki logger <small>whole unit</small></h4>
      <div class="big"><b>${fmt(get('HK_P'), 2)}</b><i>kW</i></div>
      <div class="grid">
        <span>P1 · P2 · P3</span><b>${fmt(get('HK_P1'), 2)} · ${fmt(get('HK_P2'), 2)} · ${fmt(get('HK_P3'), 2)}</b>
        <span>Current</span><b>${fmt(get('HK_I1'), 1)} / ${fmt(get('HK_I2'), 1)} A</b>
        <span>Voltage</span><b>${fmt(get('HK_U1'), 0)} / ${fmt(get('HK_U2'), 0)} V</b>
        <span>Frequency</span><b>${fmt(get('HK_F'), 2)} Hz</b>
        <span>Power factor</span><b>${fmt(get('HK_PF'), 3)}</b>
        <span>Comp 1 + 2 ≈</span><b>${fmt(get('C1_PEST') + get('C2_PEST'), 2)} kW</b>
      </div>`);
  }

  /** Air drawn through the back coils and blown out of the top fans. */
  buildAir() {
    const N = 700;
    const pos = new Float32Array(N * 3), col = new Float32Array(N * 3);
    const seed = Array.from({ length: N }, () => ({
      p: Math.random(), x: (Math.random() * 2 - 1) * 11, y: 2 + Math.random() * 15, j: Math.random(),
    }));
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    geo.setAttribute('color', new THREE.BufferAttribute(col, 3));
    const pts = new THREE.Points(geo, new THREE.PointsMaterial({ size: 0.28, vertexColors: true, transparent: true, opacity: 0.75, depthWrite: false }));
    this.root.add(pts);
    this.air = pts;
    this.updaters.push((get, dt) => {
      const sp = nz(get('FAN_RPM')) / 800 * 0.09;
      const ca = tempRGB(get('PX_AMB'));
      const co = tempRGB((nz(get('C1_COIL'), NaN) + nz(get('C2_COIL'), NaN)) / 2 + 2);
      for (let i = 0; i < N; i++) {
        const s = seed[i];
        s.p = (s.p + dt * sp * (0.8 + 0.4 * s.j)) % 1;
        const p = s.p, fx = s.x < 0 ? -6 : 6;
        let x, y, z, c;
        if (p < 0.35) { const u = p / 0.35; x = s.x; y = s.y; z = lerp(-13, -4.6, u); c = ca; }
        else if (p < 0.8) {
          const u = (p - 0.35) / 0.45, e = u * u;
          x = lerp(s.x, fx + (s.x - fx) * 0.35, e); y = lerp(s.y, 19.5, e); z = lerp(-3.8, 0 + (s.j - 0.5) * 3, e); c = co;
        } else { const u = (p - 0.8) / 0.2; x = fx + (s.x - fx) * (0.35 + u * 0.4); y = lerp(19.5, 28, u); z = (s.j - 0.5) * (3 + 4 * u); c = co; }
        pos[i * 3] = x; pos[i * 3 + 1] = y; pos[i * 3 + 2] = z;
        col[i * 3] = c[0]; col[i * 3 + 1] = c[1]; col[i * 3 + 2] = c[2];
      }
      geo.attributes.position.needsUpdate = true;
      geo.attributes.color.needsUpdate = true;
    });
  }

  // ------------------------------------------------------------ per frame
  setFocus(groups) {
    // groups: null = everything; otherwise list of groups kept bright
    for (const p of this.pipes) p.dimTarget = groups && !groups.includes(p.group) ? 0.75 : 0;
    for (const h of this.hx) h.mat.uniforms.uDim.value = groups && !groups.includes(h.group) ? 0.6 : 0;
    this.focus = groups;
  }
  setLabelMode(mode) { this.labelMode = mode; }
  /** Everything the label picker can switch, grouped by system. */
  labelItems() {
    return [...this.labels.filter((l) => !l.equip), ...this.cards].map(({ id, name, sub, group, main }) => ({ id, name, sub, group, main }));
  }
  /** ids shown in the overview when mode = 'sel' ('equip' = equipment names) */
  setSelected(ids) { this.selected = new Set(ids); }

  update(get, dt, t) {
    for (const p of this.pipes) {
      const u = p.mat.uniforms;
      const a = tempRGB(get(p.tA)), b = tempRGB(get(p.tB));
      u.uA.value.set(...a); u.uB.value.set(...b);
      const f = clamp(p.flow(get), 0, 1.5);
      u.uFlow.value = f;
      p.phase += dt * f * 1.6 * p.scale;
      u.uPhase.value = p.phase;
      u.uDim.value += ((p.dimTarget || 0) - u.uDim.value) * Math.min(1, dt * 4);
    }
    for (const h of this.hx) {
      const u = h.mat.uniforms;
      [u.uLT, u.uLB, u.uRT, u.uRB].forEach((uu, i) => uu.value.set(...tempRGB(get(h.temps[i]))));
    }
    for (const s of this.spin) {
      if (s.angle) s.obj.rotation[s.axis] = s.angle(get);
      else s.obj.rotation[s.axis] += dt * s.speed(get);
    }
    for (const fn of this.updaters) fn(get, dt, t);
  }

  /** Text updates (cheaper, a few times a second). */
  updateLabels(get) {
    // sel: the picked tags in the overview; every tag of the focused systems in a close-up view
    const mode = this.labelMode || 'sel';
    const sel = this.selected || new Set();
    const pick = (x, inFocus) => (mode === 'all' ? true : mode === 'sel' ? (this.focus ? inFocus && (!x.equip || sel.has('equip')) : sel.has(x.id)) : false);
    for (const l of this.labels) {
      const inFocus = !this.focus || this.focus.includes(l.group);
      const show = pick(l, inFocus);
      l.obj.visible = show;
      l.el.classList.toggle('dim', !inFocus);
      for (const p of l.parts) p.visible = mode !== 'off';
      if (!show || l.equip) continue;
      const v = get(l.key);
      l.vEl.textContent = fmt(v, l.dp);
      if (l.isT) l.el.style.setProperty('--tc', cssTemp(v));
    }
    for (const c of this.cards) {
      const inFocus = !this.focus || this.focus.includes(c.group);
      const show = pick(c, inFocus);
      c.obj.visible = show;
      c.el.classList.toggle('dim', !inFocus);
      if (show) c.el.innerHTML = c.render(get);
    }
  }
}

function finTexture() {
  const c = document.createElement('canvas'); c.width = 256; c.height = 256;
  const x = c.getContext('2d');
  x.fillStyle = '#c7ced8'; x.fillRect(0, 0, 256, 256);
  x.strokeStyle = '#8e99a8'; x.lineWidth = 1;
  for (let i = 0; i < 256; i += 4) { x.beginPath(); x.moveTo(i, 0); x.lineTo(i, 256); x.stroke(); }
  x.fillStyle = '#b07a3c';
  for (let r = 0; r < 8; r++) for (let k = 0; k < 8; k++) { x.beginPath(); x.arc(16 + k * 32 + (r % 2) * 16, 16 + r * 32, 4, 0, 7); x.fill(); }
  const t = new THREE.CanvasTexture(c);
  t.wrapS = t.wrapT = THREE.RepeatWrapping; t.repeat.set(4, 6);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}
