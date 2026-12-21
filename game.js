import * as THREE from './vendor/three.module.min.js';
import { createAudio } from './audio.js';

const audio = createAudio(), sfx = audio.sfx;

// ---------- tuning ----------
const H = 0.6;            // floor height
const BASE = 3.2;         // starting slab width
const RANGE = 5;          // how far the slab travels each side
const PERFECT = 0.12;     // snap tolerance for a perfect drop
const GROUND = -2.4;      // street level (the lobby fills the space up to floor 0)
const LAND = 12.5;        // half-size of the city block diorama
const STAGE = { balcony: 5, clouds: 8, birds: 14, planes: 22, dusk: 25, night: 60 };   // floor where each appears
const speedFor = lvl => Math.min(2.8 + (lvl - 1) * 0.13, 10);
// perfect-streak bonuses (the ladder repeats every 10 in a row)
const BONUS = { steady: 0.85, widen: 0.6, maxW: BASE + 0.8, slowmo: 0.45, slowSecs: 6, balanceFloors: 5 };
const TIERS = [[3, 'wider floor'], [6, 'slow-mo'], [10, 'perfect balance']];
// special slabs: glass must land perfectly or it shatters; heavy is never cut, but can topple the tower
const SPECIAL = { glassFrom: 20, heavyFrom: 15, glass: 0.13, heavy: 0.12, heavyGrow: 0.8, heavyWeight: 4 };
const HASH = location.hash;
if (HASH === '#autoplay-special') Object.assign(SPECIAL, { glassFrom: 3, heavyFrom: 2, glass: 0.3, heavy: 0.3 });   // test aid

const rand = (a, b) => a + Math.random() * (b - a);
const pick = a => a[Math.random() * a.length | 0];
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));

// ---------- DOM ----------
const $ = id => document.getElementById(id);
const ui = {
  hud: $('hud'), warn: $('warn'), score: $('score'), best: $('best'), streak: $('streak'), bonus: $('bonus'), tint: $('tint'), pop: $('pop'), hint: $('hint'),
  start: $('start'), over: $('over'), final: $('final'), newBest: $('newBest'), overBest: $('overBest')
};

// ---------- persistent best ----------
let best = 0;
try { best = +localStorage.getItem('towerstack.best') || 0; } catch {}
const saveBest = () => { try { localStorage.setItem('towerstack.best', best); } catch {} };

// ---------- three setup ----------
const canvas = $('stage');
const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: true });
renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
const scene = new THREE.Scene();

const cam = new THREE.OrthographicCamera(-1, 1, 1, -1, 0.1, 400);
const ELEV = THREE.MathUtils.degToRad(33);   // gentle angle, not too steep
const AZIM = Math.PI / 4;
const DIST = 60;
const HORIZ = new THREE.Vector3(Math.sin(AZIM), 0, Math.cos(AZIM));      // toward the camera, flat
const RIGHT = new THREE.Vector3(Math.cos(AZIM), 0, -Math.sin(AZIM));     // screen right, flat
const camDir = new THREE.Vector3();
let camAz = AZIM, shake = 0;      // camera azimuth (orbits at game over) and shake strength
const camTarget = new THREE.Vector3();
let camY = 0, zoom = 1, zoomGoal = 1, overY = 0;

const hemi = new THREE.HemisphereLight(0xffffff, 0x3a4660, 1.25);
scene.add(hemi);
const sun = new THREE.DirectionalLight(0xffffff, 2.1);
sun.position.set(2, 10, 7);          // lights top most, +z face medium, +x face darkest
scene.add(sun, sun.target);

// ---------- shared geometry / materials ----------
const unitBox = new THREE.BoxGeometry(1, 1, 1);
const unitEdges = new THREE.EdgesGeometry(unitBox);
const sphereGeo = new THREE.SphereGeometry(1, 14, 10);
const canopyGeo = new THREE.IcosahedronGeometry(1, 0);
const wheelGeo = new THREE.CylinderGeometry(0.13, 0.13, 0.1, 12).rotateX(Math.PI / 2);
const fuselageGeo = new THREE.CylinderGeometry(0.16, 0.12, 2.4, 12).rotateZ(Math.PI / 2);

const mats = new Map();
const lam = (c, flat = false) => {
  const k = c + flat;
  if (!mats.has(k)) mats.set(k, new THREE.MeshLambertMaterial({ color: c, flatShading: flat }));
  return mats.get(k);
};
function box(parent, w, h, d, x, y, z, color) {
  const m = new THREE.Mesh(unitBox, lam(color));
  m.scale.set(w, h, d); m.position.set(x, y, z);
  parent.add(m);
  return m;
}
function mesh(parent, geo, color, x, y, z, s = 1) {
  const m = new THREE.Mesh(geo, typeof color === 'string' ? lam(color) : color);
  m.position.set(x, y, z); m.scale.setScalar(s);
  parent.add(m);
  return m;
}

// ---------- facades: windows + balconies (instanced so a tall tower stays cheap) ----------
const CAP = 12000;
function instanced(mat) {
  const m = new THREE.InstancedMesh(unitBox, mat, CAP);
  m.count = 0; m.frustumCulled = false;
  m.instanceColor = new THREE.InstancedBufferAttribute(new Float32Array(CAP * 3), 3);
  scene.add(m);
  return m;
}
const glass = instanced(new THREE.MeshBasicMaterial());
const balc = instanced(new THREE.MeshLambertMaterial());
const rail = instanced(new THREE.MeshLambertMaterial());
const dummy = new THREE.Object3D(), tmpC = new THREE.Color();
function put(im, x, y, z, sx, sy, sz, color) {
  if (im.count >= CAP) return;
  dummy.position.set(x, y, z); dummy.scale.set(sx, sy, sz); dummy.updateMatrix();
  im.setMatrixAt(im.count, dummy.matrix);
  im.setColorAt(im.count, tmpC.set(color));
  im.count++;
  im.instanceMatrix.needsUpdate = true; im.instanceColor.needsUpdate = true;
}
const GLASS = ['#2f4a6e', '#3b5c85', '#4d6f99', '#27405f', '#5b7fa8'];
const LIT = ['#ffe39a', '#ffd27a', '#fff0c2'];
const winColor = (lit = 0.16) => Math.random() < lit ? pick(LIT) : pick(GLASS);

// Windows on all four sides (the game-over orbit sees every face). Optional balconies under every other window.
function facade(cx, cy, cz, w, d, o = {}) {
  const winH = o.winH ?? 0.3, step = o.step ?? 0.8;
  for (const f of [{ n: 'x', len: d, half: w / 2 }, { n: 'z', len: w, half: d / 2 },
    { n: 'x', len: d, half: -w / 2, neg: 1 }, { n: 'z', len: w, half: -d / 2, neg: 1 }]) {
    const count = f.len < 0.45 ? 0 : Math.max(1, Math.floor(f.len / step));
    if (!count) continue;
    const sp = f.len / count, ww = Math.min(o.maxW ?? 0.42, sp - 0.18);
    const at = (out, along, y, sOut, sAlong, sy, im, col) => (out = f.neg ? -out : out, f.n === 'x')
      ? put(im, cx + f.half + out, y, cz + along, sOut, sy, sAlong, col)
      : put(im, cx + along, y, cz + f.half + out, sAlong, sy, sOut, col);
    for (let i = 0; i < count; i++) {
      const t = -f.len / 2 + sp * (i + 0.5);
      at(0.012, t, cy, 0.03, ww, winH, glass, o.color ?? winColor(o.lit));
      if (o.balcony && ww > 0.15 && i % 2 === o.parity) {
        const by = cy - winH / 2 - 0.02;
        at(0.13, t, by, 0.26, ww + 0.18, 0.05, balc, '#ece7dc');
        at(0.255, t, by + 0.09, 0.025, ww + 0.18, 0.14, rail, '#f7f4ee');
      }
    }
  }
}

// ---------- the street: a little city-block diorama ----------
const city = new THREE.Group();
scene.add(city);
const ROAD = [4.6, 7.4];          // road strip runs along x
{
  const L2 = LAND * 2;
  box(city, L2, 1.6, L2, 0, GROUND - 0.9, 0, '#8a7560');                         // earth
  box(city, L2, 0.1, LAND + ROAD[0], 0, GROUND - 0.05, (ROAD[0] - LAND) / 2, '#8fbf6a'); // grass behind
  box(city, L2, 0.1, LAND - ROAD[1], 0, GROUND - 0.05, (ROAD[1] + LAND) / 2, '#8fbf6a'); // grass in front
  box(city, L2, 0.1, ROAD[1] - ROAD[0], 0, GROUND - 0.05, 6, '#4a4e57');            // asphalt
  for (const [z0, z1] of [[3.4, ROAD[0]], [ROAD[1], 8.6]])                          // sidewalks
    box(city, L2, 0.18, z1 - z0, 0, GROUND - 0.01, (z0 + z1) / 2, '#d8d3c8');
  box(city, 10.5, 0.14, 9, 0.25, GROUND - 0.03, -0.5, '#cfc8ba');                    // plaza
  for (let x = -LAND + 0.8; x < LAND; x += 1.6)                                      // lane dashes
    if (Math.abs(x) > 1.4) box(city, 0.8, 0.012, 0.08, x, GROUND + 0.006, 6, '#f2efe6');
  for (let z = ROAD[0] + 0.25; z < ROAD[1]; z += 0.4)                                // crosswalk
    box(city, 2.2, 0.012, 0.22, 0, GROUND + 0.006, z, '#f2efe6');

  // neighbouring buildings (kept out of the slab's sliding path)
  const BLD = [
    [-9, -9, 5, 5, 3.4, '#c9b8a3'], [-9.5, -1, 4, 4, 2.4, '#a7b5c4'], [-1, -9.5, 4, 4, 2.8, '#d4c2b0'],
    [8, -8, 4, 5, 2.2, '#b9a6b8'], [9, -1.5, 3.5, 3.5, 2.4, '#c7c0a2'],
    [-8, 10.6, 5, 3, 1.5, '#d9a58f'], [4.5, 10.6, 5, 3, 1.3, '#9fb7a5'], [10.5, 10.6, 3, 3, 1.8, '#e0c38c']
  ];
  for (const [x, z, w, d, h, c] of BLD) {
    box(city, w, h, d, x, GROUND + h / 2, z, c);
    box(city, w + 0.12, 0.12, d + 0.12, x, GROUND + h + 0.06, z, '#7b7468');
    if (h < 2) facade(x, GROUND + 0.55, z, w, d, { winH: 0.65, step: 1.2, maxW: 0.9 });   // shopfronts
    else for (let y = GROUND + 0.5; y < GROUND + h - 0.3; y += 0.6) facade(x, y, z, w, d);
  }

  // trees
  const tree = (x, z, s = 1) => {
    box(city, 0.14 * s, 0.5 * s, 0.14 * s, x, GROUND + 0.25 * s, z, '#6d4c35');
    mesh(city, canopyGeo, lam(pick(['#4f9a4a', '#5fae56', '#3f8a46']), true), x, GROUND + 0.8 * s, z, 0.5 * s);
  };
  for (const x of [-11, -4.5, -1.8, 1.8, 8.3, 12]) tree(x, 9.1, rand(0.9, 1.2));
  for (const [x, z] of [[-6.6, -5], [6.6, -4], [4.5, -11.3], [-11.6, 4], [11.6, 2.6], [-5, -11.6], [11.5, -11.5], [-11.8, -4.5], [6.5, 1.8], [-6.2, 2]])
    tree(x, z, rand(0.9, 1.3));

  // street lamps
  for (const x of [-10, -5.5, 5.5, 10]) {
    box(city, 0.07, 1.2, 0.07, x, GROUND + 0.6, 4.4, '#3b3f47');
    box(city, 0.35, 0.06, 0.12, x, GROUND + 1.2, 4.55, '#3b3f47');
  }
}

// ---------- cars ----------
const CAR_COLORS = ['#e63946', '#f4a261', '#2a9d8f', '#264653', '#e9c46a', '#f8f8f8', '#457b9d', '#8d99ae', '#6a4c93'];
function makeCar() {
  const g = new THREE.Group();
  const bus = Math.random() < 0.12, taxi = !bus && Math.random() < 0.15;
  const L = bus ? 2.4 : 1.15, col = bus ? '#f2b134' : taxi ? '#ffcc1a' : pick(CAR_COLORS);
  box(g, L, 0.3, 0.6, 0, 0.3, 0, col);
  if (bus) {
    box(g, L - 0.05, 0.4, 0.6, 0, 0.65, 0, col);
    box(g, L - 0.4, 0.17, 0.62, 0.08, 0.68, 0, '#2f4a6e');
  } else {
    box(g, 0.62, 0.24, 0.54, -0.06, 0.57, 0, '#2f4a6e');
    box(g, 0.56, 0.05, 0.56, -0.06, 0.71, 0, col);
    if (taxi) box(g, 0.2, 0.08, 0.12, -0.06, 0.77, 0, '#222');
  }
  box(g, 0.04, 0.08, 0.12, L / 2, 0.32, 0.18, '#fff6d0');
  box(g, 0.04, 0.08, 0.12, L / 2, 0.32, -0.18, '#fff6d0');
  for (const sx of [-1, 1]) for (const sz of [-1, 1])
    mesh(g, wheelGeo, '#1f1f24', sx * (L / 2 - 0.26), 0.13, sz * 0.28);
  return g;
}
const lanes = [{ z: 5.35, dir: 1, speed: 3.4, t: 0 }, { z: 6.65, dir: -1, speed: 2.9, t: 1.2 }];
const cars = [];
function addCar(lane, x) {
  const g = makeCar();
  g.position.set(x, GROUND, lane.z);
  g.rotation.y = lane.dir > 0 ? 0 : Math.PI;
  city.add(g);
  cars.push({ g, lane });
}

// ---------- people ----------
const SHIRTS = ['#e76f51', '#2a9d8f', '#e9c46a', '#f4f1de', '#3d5a80', '#d62828', '#8338ec', '#ff8fab', '#06d6a0'];
const PANTS = ['#2b2d42', '#3d5a80', '#5c4d3c', '#222222', '#6b705c'];
const SKIN = ['#f1c27d', '#e0ac69', '#c68642', '#8d5524', '#ffdbac'];
function makePerson() {
  const g = new THREE.Group(), legs = [], pants = pick(PANTS);
  for (const s of [-1, 1]) {
    const hip = new THREE.Group();
    hip.position.set(0, 0.22, s * 0.045);
    box(hip, 0.07, 0.22, 0.07, 0, -0.11, 0, pants);
    g.add(hip); legs.push(hip);
  }
  const body = new THREE.Group();
  box(body, 0.13, 0.24, 0.2, 0, 0.34, 0, pick(SHIRTS));
  mesh(body, sphereGeo, pick(SKIN), 0, 0.53, 0, 0.075);
  if (Math.random() < 0.3) box(body, 0.16, 0.05, 0.16, 0, 0.6, 0, pick(PANTS));   // hat
  g.add(body);
  return { g, legs, body, ph: Math.random() * 6 };
}
const walkers = [];
const PATHS = [3.85, 4.2, 7.8, 8.15];   // sidewalk tracks
function addWalker(x) {
  const p = makePerson();
  p.dir = Math.random() < 0.5 ? 1 : -1;
  p.speed = rand(0.55, 0.95);
  p.g.position.set(x ?? -p.dir * LAND, GROUND + 0.08, pick(PATHS) + rand(-0.06, 0.06));
  p.g.rotation.y = p.dir > 0 ? 0 : Math.PI;
  city.add(p.g);
  walkers.push(p);
}
let walkerTimer = 0;
// fill the street so it's lively from the first frame
for (const lane of lanes) for (let x = -LAND + 2; x < LAND - 2; x += rand(4.5, 8)) addCar(lane, x);
for (let i = 0; i < 12; i++) addWalker(rand(-LAND + 1, LAND - 1));

// ---------- the lobby (ground floor of our tower) ----------
const PED_H = H / 2 - GROUND;
const lobbyMat = new THREE.MeshLambertMaterial();
const pedestal = new THREE.Mesh(unitBox, lobbyMat);
pedestal.scale.set(BASE, PED_H, BASE);
pedestal.position.set(0, GROUND + PED_H / 2, 0);
scene.add(pedestal);
facade(0, GROUND + 0.6, 0, BASE, BASE, { winH: 1.0, step: 1.05, maxW: 0.85 });   // glass storefront
facade(0, GROUND + 1.75, 0, BASE, BASE);
facade(0, GROUND + 2.35, 0, BASE, BASE);
box(scene, BASE + 0.1, 0.06, 0.45, 0, GROUND + 1.22, BASE / 2 + 0.22, '#c8553d');  // awnings
box(scene, 0.45, 0.06, BASE + 0.1, BASE / 2 + 0.22, GROUND + 1.22, 0, '#c8553d');
const STATIC = [glass.count, balc.count, rail.count];

// ---------- floors ----------
let baseHue = Math.random() * 360;
const colorFor = lvl => new THREE.Color().setHSL(((baseHue + lvl * 5) % 360) / 360, 0.5, 0.64);

let hazardTex;
function slab(lvl, x, z, w, d, kind = 'normal') {
  let mat;
  if (kind === 'glass') {
    mat = new THREE.MeshLambertMaterial({ color: '#c4ecff', emissive: '#7cc8ff', emissiveIntensity: 0.3, transparent: true, opacity: 0.45, depthWrite: false });
  } else if (kind === 'heavy') {
    mat = new THREE.MeshLambertMaterial({ color: '#4f5661' });
  } else mat = new THREE.MeshLambertMaterial({ color: colorFor(lvl) });
  const m = new THREE.Mesh(unitBox, mat);
  m.scale.set(w, H, d);
  if (kind === 'glass') {                    // bright frame so the glass reads
    m.add(new THREE.LineSegments(unitEdges, new THREE.LineBasicMaterial({ color: '#ffffff', transparent: true, opacity: 0.9 })));
  }
  if (kind === 'heavy') {                    // steel slab with a hazard-stripe band
    if (!hazardTex) {
      const cv = document.createElement('canvas'), x2 = cv.getContext('2d');
      cv.width = 64; cv.height = 32;
      x2.fillStyle = '#ffcc1a'; x2.fillRect(0, 0, 64, 32);
      x2.fillStyle = '#1d1d1f';
      for (let i = -32; i < 64; i += 32) { x2.beginPath(); x2.moveTo(i, 32); x2.lineTo(i + 16, 32); x2.lineTo(i + 48, 0); x2.lineTo(i + 32, 0); x2.fill(); }
      hazardTex = new THREE.CanvasTexture(cv);
      hazardTex.wrapS = THREE.RepeatWrapping; hazardTex.colorSpace = THREE.SRGBColorSpace;
    }
    const tex = hazardTex.clone(); tex.repeat.set(Math.max(w, d) * 2.5, 1); tex.needsUpdate = true;
    const band = new THREE.Mesh(unitBox, new THREE.MeshLambertMaterial({ map: tex }));
    band.scale.set(1.006, 0.32, 1.006);
    m.add(band);
    for (const y of [0.42, -0.42]) {         // darker steel lips top and bottom
      const lip = new THREE.Mesh(unitBox, new THREE.MeshLambertMaterial({ color: '#3a4049' }));
      lip.scale.set(1.012, 0.12, 1.012); lip.position.y = y; m.add(lip);
    }
  }
  m.position.set(x, lvl * H, z);
  scene.add(m);
  return m;
}
function disposeMesh(m) {
  m.parent?.remove(m);
  m.traverse(o => { if (o.material && !o.userData.shared) { o.material.map?.dispose(); o.material.dispose(); } });
}

// ---------- sky life: clouds, birds, planes ----------
const skyObjs = [];
const cloudMat = () => new THREE.MeshLambertMaterial({ color: '#ffffff', transparent: true, opacity: 0, emissive: '#dfe8f5', emissiveIntensity: 0.35 });
function makeCloud() {
  const g = new THREE.Group(), mat = cloudMat(), n = 4 + (Math.random() * 3 | 0), len = rand(2.5, 5);
  for (let i = 0; i < n; i++) {
    const s = rand(0.6, 1.2) * (1 - Math.abs(i / (n - 1) - 0.5));
    const m = mesh(g, sphereGeo, mat, (i / (n - 1) - 0.5) * len, rand(-0.1, 0.25), rand(-0.4, 0.4), 1);
    m.scale.set(s + 0.5, (s + 0.5) * 0.62, s + 0.5);
  }
  g.userData.mat = mat;
  return g;
}
function makeBird() {
  const g = new THREE.Group(), wings = [];
  box(g, 0.26, 0.08, 0.09, 0, 0, 0, '#2b2b36');
  box(g, 0.08, 0.06, 0.06, 0.15, 0.03, 0, '#2b2b36');
  for (const s of [-1, 1]) {
    const pivot = new THREE.Group();
    box(pivot, 0.14, 0.025, 0.42, 0, 0, s * 0.21, '#3a3a48');
    g.add(pivot); wings.push([pivot, s]);
  }
  g.userData = { wings, ph: Math.random() * 6 };
  return g;
}
const TAILS = ['#d62828', '#1d3557', '#2a9d8f', '#f77f00'];
const trailMat = new THREE.MeshBasicMaterial({ color: '#ffffff', transparent: true, opacity: 0.4 });
function makePlane() {
  const g = new THREE.Group(), tail = pick(TAILS);
  mesh(g, fuselageGeo, '#f5f5f5', 0, 0, 0);
  box(g, 0.55, 0.05, 2.6, 0.1, -0.03, 0, '#e3e6ea');
  box(g, 0.4, 0.45, 0.05, -1.05, 0.25, 0, tail);
  box(g, 0.3, 0.04, 0.9, -1.05, 0.02, 0, '#e3e6ea');
  box(g, 1.6, 0.05, 0.33, 0.1, 0.06, 0, '#2f4a6e');   // window stripe hint
  const blink = [['#ff3b3b', 1.3], ['#3bff6a', -1.3]].map(([c, z]) => {     // wingtip nav lights
    const m = new THREE.Mesh(unitBox, new THREE.MeshBasicMaterial({ color: c }));
    m.scale.setScalar(0.09); m.position.set(0.05, 0, z); g.add(m); return m;
  });
  g.userData.blink = blink;
  const tr = new THREE.Mesh(unitBox, trailMat);
  tr.scale.set(8, 0.06, 0.06); tr.position.set(-5.3, 0, 0);
  g.add(tr);
  return g;
}

// Clouds drift straight across the screen; birds and planes fly along the city's diagonal axes,
// which is how things read best from an isometric angle.
const AXES = [new THREE.Vector3(1, 0, 0), new THREE.Vector3(-1, 0, 0), new THREE.Vector3(0, 0, 1), new THREE.Vector3(0, 0, -1)];
function launch(obj, kind, { vec, speed, back, yFrac, u }) {
  const halfW = cam.right / cam.zoom, halfH = cam.top / cam.zoom;
  const Y = camY + (yFrac * halfH - back * Math.sin(ELEV)) / Math.cos(ELEV);
  const mid = new THREE.Vector3().addScaledVector(HORIZ, -back).setY(Y);
  const side = Math.abs(vec.dot(RIGHT));                // screen-x travelled per world unit
  const L = (halfW + 5) / side;
  let maxD = 2 * L;
  if (u !== undefined) {                                 // start already on screen (clouds)
    mid.addScaledVector(RIGHT, u);
    obj.position.copy(mid);
    maxD = (halfW + 9 - u * Math.sign(vec.dot(RIGHT))) / side;
  } else obj.position.copy(mid).addScaledVector(vec, -L);
  obj.rotation.y = Math.atan2(-vec.z, vec.x);
  scene.add(obj);
  skyObjs.push({ obj, kind, vec, speed, maxD, d: 0, t: 0 });
}
const skyTimer = { cloud: 0, bird: 2, plane: 4 };
function spawnSky(dt, lvl) {
  const halfW = cam.right / cam.zoom;
  const live = k => skyObjs.filter(o => o.kind === k).length;
  if (lvl >= STAGE.clouds && (skyTimer.cloud -= dt) <= 0) {
    skyTimer.cloud = rand(1.2, 3.2);
    if (live('cloud') < 9 && Math.random() > nightFor(lvl) * 0.85) {   // clouds thin out up high
      const vec = RIGHT.clone().multiplyScalar(Math.random() < 0.5 ? 1 : -1);
      launch(makeCloud(), 'cloud', { vec, speed: rand(0.5, 1.1), back: rand(6, 22), yFrac: rand(-0.4, 1.1), u: rand(-halfW - 3, halfW + 3) });
    }
  }
  if (lvl >= STAGE.birds && lvl < STAGE.night && (skyTimer.bird -= dt) <= 0) {
    skyTimer.bird = rand(3, 7);
    const flock = new THREE.Group(), n = 3 + (Math.random() * 5 | 0);
    for (let i = 0; i < n; i++) {
      const b = makeBird(), k = Math.ceil(i / 2), s = i % 2 ? 1 : -1;
      b.position.set(-k * 0.5, rand(-0.1, 0.1), s * k * 0.45);
      flock.add(b);
    }
    sfx.birds();
    launch(flock, 'birds', { vec: pick(AXES), speed: rand(2.2, 3.2), back: rand(2, 10), yFrac: rand(-0.3, 0.7) });
  }
  if (lvl >= STAGE.planes && (skyTimer.plane -= dt) <= 0) {
    skyTimer.plane = rand(6, 12);
    sfx.plane();
    launch(makePlane(), 'plane', { vec: pick(AXES), speed: rand(6.5, 9), back: rand(10, 26), yFrac: rand(0.2, 0.8) });
  }
}
function updateSky(dt) {
  const halfH = cam.top / cam.zoom;
  for (let i = skyObjs.length - 1; i >= 0; i--) {
    const o = skyObjs[i], p = o.obj.position;
    o.t += dt; o.d += o.speed * dt;
    p.addScaledVector(o.vec, o.speed * dt);
    if (o.kind === 'cloud') o.obj.userData.mat.opacity = Math.min(0.92, o.t / 1.5);
    if (o.kind === 'plane') o.obj.userData.blink.forEach(m => (m.visible = (o.t % 1) < 0.5));
    if (o.kind === 'birds') {
      p.y += Math.sin(o.t * 1.3) * 0.004;
      for (const b of o.obj.children) for (const [w, s] of b.userData.wings)
        w.rotation.x = s * (0.25 + Math.sin(o.t * 11 + b.userData.ph) * 0.65);
    }
    const sy = (p.y - camY) * Math.cos(ELEV) - p.dot(HORIZ) * Math.sin(ELEV);
    if (o.d > o.maxD || sy < -halfH - 10) removeSky(i);
  }
}
function removeSky(i) {
  const o = skyObjs[i];
  scene.remove(o.obj);
  o.obj.userData.mat?.dispose();
  skyObjs.splice(i, 1);
}

// ---------- perfect trophies: flags, banners, sparklers and glowing floors stay on the tower ----------
const decor = new THREE.Group();
scene.add(decor);
const flags = [], emitters = [];
let flagCount = 0;
const FLAG_COLORS = ['#ff4d6d', '#ffd23f', '#3bceac', '#4cc9f0', '#9b5de5', '#f15bb5', '#ff8c42'];
const SPARK_COLORS = ['#fff6c8', '#ffd23f', '#ffb347', '#ff6b6b', '#4cc9f0', '#b388ff', '#7cf29a'];

// an arm sticking out of a floor corner: dx/dz is the outward direction, tilt is how far it points up
function arm(x, y, z, dx, dz, tilt, len, color) {
  const g = new THREE.Group(), a = new THREE.Group();
  g.position.set(x, y, z);
  g.rotation.y = Math.atan2(-dz, dx);
  a.rotation.z = tilt;
  g.add(a);
  box(a, len, 0.04, 0.04, len / 2, 0, 0, color);
  decor.add(g);
  const tip = new THREE.Vector3(x + dx * Math.cos(tilt) * len, y + Math.sin(tilt) * len, z + dz * Math.cos(tilt) * len);
  return { a, tip };
}

function addFlag(c) {
  const n = flagCount++, alongX = n % 2 === 0;         // alternate so stacked flags don't clash
  const { a } = arm(c.x + c.w / 2, c.lvl * H + 0.05, c.z + c.d / 2, alongX ? 1 : 0, alongX ? 0 : 1, 0.55, 1.05, '#eeeeee');
  box(a, 0.1, 0.1, 0.1, 1.07, 0, 0, '#ffd23f');                      // gold finial
  const pivot = new THREE.Group();
  pivot.position.set(0.7, 0, 0);
  box(pivot, 0.62, 0.38, 0.025, 0, -0.21, 0, FLAG_COLORS[n % FLAG_COLORS.length]);
  a.add(pivot);
  flags.push({ pivot, ph: Math.random() * 6 });
}

let bannerMat;
function addBanners(c) {
  if (!bannerMat) {
    const cv = document.createElement('canvas'), x = cv.getContext('2d');
    cv.width = 512; cv.height = 128;
    x.fillStyle = '#d62839'; x.fillRect(0, 0, 512, 128);
    x.strokeStyle = '#ffd23f'; x.lineWidth = 10; x.strokeRect(10, 10, 492, 108);
    x.fillStyle = '#ffffff'; x.textAlign = 'center'; x.textBaseline = 'middle';
    x.font = '76px "Archivo Black", "Arial Black", sans-serif';
    x.fillText('PERFECT', 256, 68);
    const tex = new THREE.CanvasTexture(cv);
    tex.colorSpace = THREE.SRGBColorSpace; tex.anisotropy = 4;
    bannerMat = new THREE.MeshBasicMaterial({ map: tex, side: THREE.DoubleSide });
  }
  const plane = new THREE.PlaneGeometry(1, 1);
  for (const [len, px, pz, ry] of [[c.w, 0, c.d / 2 + 0.06, 0], [c.d, c.w / 2 + 0.06, 0, Math.PI / 2]]) {
    const bw = Math.min(len * 0.85, 2.8), bh = bw / 4;
    const m = new THREE.Mesh(plane, bannerMat);
    m.scale.set(bw, bh, 1);
    m.rotation.y = ry;
    m.position.set(c.x + px, c.lvl * H - H / 2 - bh / 2 - 0.02, c.z + pz);   // hangs under the overhang
    decor.add(m);
  }
}

function addSparklers(c) {
  const y = c.lvl * H;
  for (const [sx, sz] of [[1, -1], [-1, 1], [1, 1]]) {
    const dx = sx * Math.SQRT1_2, dz = sz * Math.SQRT1_2;
    const { tip } = arm(c.x + sx * c.w / 2, y, c.z + sz * c.d / 2, dx, dz, 0.9, 0.45, '#5b5b66');
    emitters.push({ tip, dx, dz, acc: 0, lvl: c.lvl });
  }
  burst(c.x, y + 0.5, c.z, 260);
}

const glowMat = new THREE.MeshBasicMaterial({ color: '#ffd84d', transparent: true, opacity: 0.25, blending: THREE.AdditiveBlending, depthWrite: false });
function addGlow(c) {
  c.mesh.material.emissive.set('#ffc23a');
  c.mesh.material.emissiveIntensity = 0.65;
  const halo = new THREE.Mesh(unitBox, glowMat);
  halo.scale.set(c.w + 0.35, H + 0.2, c.d + 0.35);
  halo.position.set(c.x, c.lvl * H, c.z);
  decor.add(halo);
  burst(c.x, c.lvl * H + 0.5, c.z, 400);
}

// particles: sparks and confetti share one pool
const PMAX = 3000;
const pPos = new Float32Array(PMAX * 3).fill(-9999), pCol = new Float32Array(PMAX * 3);
const pVel = new Float32Array(PMAX * 3), pLife = new Float32Array(PMAX), pGrav = new Float32Array(PMAX), pDrag = new Float32Array(PMAX);
const pGeo = new THREE.BufferGeometry();
pGeo.setAttribute('position', new THREE.BufferAttribute(pPos, 3));
pGeo.setAttribute('color', new THREE.BufferAttribute(pCol, 3));
const points = new THREE.Points(pGeo, new THREE.PointsMaterial({
  size: 4 * Math.min(devicePixelRatio, 2), sizeAttenuation: false, vertexColors: true, depthWrite: false
}));
points.frustumCulled = false;
scene.add(points);
let pNext = 0;
function particle(x, y, z, vx, vy, vz, life, grav, drag, color) {
  const i = pNext; pNext = (pNext + 1) % PMAX;
  pPos.set([x, y, z], i * 3); pVel.set([vx, vy, vz], i * 3);
  tmpC.set(color); pCol.set([tmpC.r, tmpC.g, tmpC.b], i * 3);
  pLife[i] = life; pGrav[i] = grav; pDrag[i] = drag;
}
function burst(x, y, z, n) {          // confetti
  for (let i = 0; i < n; i++) {
    const a = Math.random() * Math.PI * 2, s = rand(2, 6);
    particle(x, y, z, Math.cos(a) * s, rand(2, 7), Math.sin(a) * s, rand(1.8, 3), 4, 1.6, pick(FLAG_COLORS));
  }
}
function updateTrophies(dt, time) {
  for (const f of flags) f.pivot.rotation.x = Math.sin(time * 4 + f.ph) * 0.35;
  glowMat.opacity = 0.2 + 0.1 * Math.sin(time * 3);
  for (const e of emitters) {
    e.acc += dt * 45;
    for (; e.acc >= 1; e.acc--) {
      const s = rand(0.6, 2.2);
      particle(e.tip.x, e.tip.y, e.tip.z, e.dx * s + rand(-0.8, 0.8), rand(0.8, 3), e.dz * s + rand(-0.8, 0.8),
        rand(0.35, 0.9), 6, 0.5, pick(SPARK_COLORS));
    }
  }
  for (let i = 0; i < PMAX; i++) {
    if (pLife[i] <= 0) continue;
    const k = i * 3;
    if ((pLife[i] -= dt) <= 0) { pPos[k + 1] = -9999; continue; }
    const drag = Math.max(0, 1 - pDrag[i] * dt);
    pVel[k] *= drag; pVel[k + 2] *= drag;
    pVel[k + 1] = pVel[k + 1] * drag - pGrav[i] * dt;
    pPos[k] += pVel[k] * dt; pPos[k + 1] += pVel[k + 1] * dt; pPos[k + 2] += pVel[k + 2] * dt;
  }
  pGeo.attributes.position.needsUpdate = true;
  pGeo.attributes.color.needsUpdate = true;
}
function clearTrophies() {
  decor.clear();
  flags.length = 0; emitters.length = 0; flagCount = 0;
  pLife.fill(0);
  for (let i = 1; i < PMAX * 3; i += 3) pPos[i] = -9999;
}

// ---------- state ----------
let state = 'idle';     // idle | play | over
let stack, cur, debris = [], rings = [], combo = 0;
let slowT = 0, balance = 0;      // slow-mo seconds left, free perfect floors left
let smashes = 0, lastSpecial = false, toppling = null, orbit = null;
const top = () => stack[stack.length - 1];

function reset() {
  if (stack) stack.slice(1).forEach(s => disposeMesh(s.mesh));
  if (cur) disposeMesh(cur.mesh);
  debris.forEach(d => disposeMesh(d.mesh)); debris = [];
  rings.forEach(r => { scene.remove(r.line); r.line.material.dispose(); }); rings = [];
  while (skyObjs.length) removeSky(skyObjs.length - 1);
  clearTrophies();
  [glass.count, balc.count, rail.count] = STATIC;
  baseHue = Math.random() * 360;
  lobbyMat.color.setHSL(((baseHue + 180) % 360) / 360, 0.18, 0.72);
  stack = [{ mesh: pedestal, x: 0, z: 0, w: BASE, d: BASE }];
  if (toppling) { toppling.falling.forEach(f => disposeMesh(f.mesh)); scene.remove(toppling.pivot); toppling = null; }
  cur = null; combo = 0; zoomGoal = 1; slowT = 0; balance = 0;
  smashes = 0; lastSpecial = false; orbit = null; camAz = AZIM; shake = 0;
  showWarn('');
  renderBonus();
  setHue(0);
}

function spawn() {
  const lvl = stack.length, prev = top();
  const axis = lvl % 2 ? 'x' : 'z';
  // the occasional special slab (never two in a row, never during perfect balance)
  let kind = 'normal';
  if (balance === 0 && !lastSpecial) {
    const r = Math.random();
    if (lvl >= SPECIAL.glassFrom && r < SPECIAL.glass) kind = 'glass';
    else if (lvl >= SPECIAL.heavyFrom && r > 1 - SPECIAL.heavy) kind = 'heavy';
  }
  lastSpecial = kind !== 'normal';
  const c = { axis, kind, x: prev.x, z: prev.z, w: prev.w, d: prev.d, dir: 1, lvl, speed: speedFor(lvl + smashes) };
  if (kind === 'heavy') {                              // comes in wider, slides a touch slower
    c.w = c.d = Math.min(BONUS.maxW, Math.max(prev.w, prev.d) + SPECIAL.heavyGrow);
    c.speed *= 0.9;
  }
  c[axis] = prev[axis] - RANGE;
  if (combo > 0) c.speed *= BONUS.steady;              // any live perfect streak steadies the slide
  c.autoAim = HASH === '#autoplay-special'             // test aid: where autoplay taps
    ? kind === 'heavy' ? prev[axis === 'x' ? 'w' : 'd'] * 0.45 : kind === 'glass' && Math.random() < 0.5 ? 0.3 : 0 : 0;
  c.mesh = slab(lvl, c.x, c.z, c.w, c.d, kind);
  showWarn(kind);
  if (kind !== 'normal') sfx.special(kind);
  if (balance > 0) {                                   // golden glow while perfect balance is active
    c.mesh.material.emissive.set('#ffb800');
    c.mesh.material.emissiveIntensity = 0.45;
  }
  cur = c;
}

function place() {
  const c = cur, prev = top(), ax = c.axis, sk = ax === 'x' ? 'w' : 'd';
  const size = c[sk];
  const delta = c[ax] - prev[ax];
  const ad = Math.abs(delta);
  c.decorStart = decor.children.length;     // trophies added from here on belong to this floor
  showWarn('');

  if (balance > 0) {                        // perfect balance: lands perfectly wherever you tap
    balance--;
    c[ax] = prev[ax];
    c.mesh.material.emissiveIntensity = 0;
    popText(balance ? `Perfect balance · ${balance} left` : 'Perfect balance!');
    sfx.balance(balance);
    ring(c);
    addFlag(c);
    return land(c);
  }

  if (ad >= (size + prev[sk]) / 2) {        // total miss
    dropChunk(c.mesh, Math.sign(delta) || 1, ax);
    sfx.fall();
    cur = null;
    return gameOver();
  }

  if (c.kind === 'glass' && ad > PERFECT) return smash(c);   // glass only survives a perfect landing

  if (ad <= PERFECT) {                      // perfect
    c[ax] = prev[ax];
    combo++;
    const step = (combo - 1) % 10 + 1;      // position on the repeating bonus ladder
    let msg = combo > 1 ? `Perfect ×${combo}` : 'Perfect!';
    if (combo === 1) msg += ' · steady';
    if (step === 3) {                       // wider floor
      c.w = Math.min(BONUS.maxW, c.w + BONUS.widen);
      c.d = Math.min(BONUS.maxW, c.d + BONUS.widen);
      msg += ' · Wider floor!';
    }
    if (step === 6) { slowT = BONUS.slowSecs; msg += ' · Slow-mo!'; }
    if (step === 10) { balance = BONUS.balanceFloors; msg += ' · Perfect balance!'; }
    ring(c);
    popText(msg);
    sfx.perfect(combo);
    if (step === 3) sfx.bonus('wide');
    if (step === 6) sfx.bonus('slow');
    if (step === 10) sfx.bonus('balance');
    addFlag(c);                             // every perfect plants a flag
    if (step === 3) addBanners(c);
    if (step === 6) addSparklers(c);
    if (step === 10) addGlow(c);
  } else if (c.kind === 'heavy') {          // heavy: never cut, lands right where it is
    combo = 0;
  } else {                                  // slice the overhang
    combo = 0;
    const s = Math.sign(delta);
    const chunkCenter = c[ax] + s * (size / 2 - ad / 2);
    c[sk] = size - ad;
    c[ax] = prev[ax] + delta / 2;
    const chunk = slab(c.lvl, ax === 'x' ? chunkCenter : c.x, ax === 'z' ? chunkCenter : c.z,
      ax === 'x' ? ad : c.w, ax === 'z' ? ad : c.d);
    dropChunk(chunk, s, ax);
    sfx.slice(c.lvl);
    sfx.fall();
  }

  land(c);
}

function land(c) {
  c.mesh.position.set(c.x, c.lvl * H, c.z);
  c.mesh.scale.set(c.w, H, c.d);
  const inst = [glass.count, balc.count, rail.count];   // where this floor's windows start
  if (c.kind === 'normal') facade(c.x, c.lvl * H + 0.02, c.z, c.w, c.d,
    { balcony: c.lvl >= STAGE.balcony && c.lvl % 3 !== 0, parity: c.lvl % 2, lit: 0.16 + 0.5 * nightFor(c.lvl) });
  if (c.kind === 'heavy') { sfx.heavy(); shake = 0.35; }
  stack.push({ mesh: c.mesh, x: c.x, z: c.z, w: c.w, d: c.d, kind: c.kind, inst,
    decor: decor.children.slice(c.decorStart ?? decor.children.length) });
  const fail = unstable();
  if (fail) { cur = null; return topple(fail); }
  setScore(stack.length - 1);
  setHue(c.lvl);
  if (stack.length > 4) ui.hint.classList.remove('on');
  renderBonus();
  spawn();
}

function dropChunk(m, s, ax) {
  const v = new THREE.Vector3(); v[ax] = s * 1.6;
  const spin = new THREE.Vector3(); spin[ax === 'x' ? 'z' : 'x'] = (ax === 'x' ? -s : s) * (1.5 + Math.random() * 2);
  debris.push({ mesh: m, v, spin });
}

// ---------- glass: shatters unless it lands perfectly ----------
const shardMat = new THREE.MeshLambertMaterial({ color: '#d8f4ff', emissive: '#8fd3ff', emissiveIntensity: 0.4, transparent: true, opacity: 0.7 });
function smash(c) {
  const m = c.mesh, p = m.position;
  for (let i = 0; i < 36; i++) {
    const s = new THREE.Mesh(unitBox, shardMat);
    s.userData.shared = true;
    s.scale.set(rand(0.2, 0.55), 0.05, rand(0.2, 0.55));
    s.position.set(p.x + rand(-c.w, c.w) / 2, p.y + rand(-0.2, 0.2), p.z + rand(-c.d, c.d) / 2);
    s.rotation.set(rand(0, 3), rand(0, 3), rand(0, 3));
    scene.add(s);
    debris.push({ mesh: s, v: new THREE.Vector3(rand(-3, 3), rand(0.5, 4), rand(-3, 3)), spin: new THREE.Vector3(rand(-9, 9), 0, rand(-9, 9)) });
  }
  for (let i = 0; i < 70; i++)
    particle(p.x, p.y, p.z, rand(-4, 4), rand(0, 5), rand(-4, 4), rand(0.4, 1), 8, 1, pick(['#ffffff', '#c4ecff', '#8fd3ff']));
  disposeMesh(m);
  cur = null;
  combo = 0; smashes++;
  popText('Smashed! No floor');
  sfx.smash();
  renderBonus();
  spawn();                                  // the same floor comes again, a little faster
}

// ---------- heavy floors: does the weight above each floor still sit over it? ----------
function unstable() {
  let W = 0, mx = 0, mz = 0;
  for (let i = stack.length - 1; i >= 1; i--) {
    const f = stack[i], w = f.w * f.d * (f.kind === 'heavy' ? SPECIAL.heavyWeight : 1);
    W += w; mx += f.x * w; mz += f.z * w;
    const s = stack[i - 1], cx = mx / W, cz = mz / W;
    const ex = Math.abs(cx - s.x) - s.w / 2, ez = Math.abs(cz - s.z) - s.d / 2;
    if (ex > 0 || ez > 0) {
      const axis = ex >= ez ? 'x' : 'z';
      return { i: i - 1, axis, sign: Math.sign(axis === 'x' ? cx - s.x : cz - s.z) || 1 };
    }
  }
  return null;
}

function topple({ i, axis, sign }) {
  const sup = stack[i], other = axis === 'x' ? 'z' : 'x', sk = axis === 'x' ? 'w' : 'd';
  const edge = sup[axis] + sign * sup[sk] / 2;
  const pivot = new THREE.Group();
  pivot.position[axis] = edge; pivot.position[other] = sup[other]; pivot.position.y = i * H + H / 2;
  scene.add(pivot); pivot.updateMatrixWorld();
  const falling = stack.splice(i + 1);
  let reach = 0;                            // how far the falling part pokes past the edge
  for (const f of falling) {
    pivot.attach(f.mesh);
    f.decor.forEach(o => pivot.attach(o));
    reach = Math.max(reach, sign * (f[axis] - edge) + f[sk] / 2);
  }
  for (let k = emitters.length - 1; k >= 0; k--) if (emitters[k].lvl > i) emitters.splice(k, 1);
  // windows are instanced: remember each one's matrix relative to the pivot so they can tip with it
  const toPivot = new THREE.Matrix4().makeTranslation(-pivot.position.x, -pivot.position.y, -pivot.position.z);
  const inst = [];
  [glass, balc, rail].forEach((im, k) => {
    for (let n = falling[0].inst[k]; n < im.count; n++) {
      const m = new THREE.Matrix4(); im.getMatrixAt(n, m);
      inst.push({ im, n, local: toPivot.clone().multiply(m) });
    }
  });
  toppling = { pivot, axis, sign, ang: 0, vel: 0, vy: 0, phase: 'tip', inst, falling, restY: GROUND + Math.max(0, reach) };
  popText('Timber! The tower toppled');
  sfx.creak();
  shake = 0.25;
  setScore(stack.length - 1);
  gameOver(2.6);
}

function updateTopple(dt) {
  const T = toppling;
  if (!T || T.phase === 'rest') return;
  if (T.phase === 'tip') {
    T.vel += (0.8 + 5 * Math.sin(T.ang)) * dt;
    T.ang = Math.min(Math.PI / 2, T.ang + T.vel * dt);
    if (T.ang >= Math.PI / 2) T.phase = 'drop';
  } else {
    T.vy -= 22 * dt;
    T.pivot.position.y += T.vy * dt;
    if (T.pivot.position.y <= T.restY) {
      T.pivot.position.y = T.restY; T.phase = 'rest';
      sfx.crash(); shake = 0.8;
      const p = T.pivot.position;
      for (let k = 0; k < 160; k++)
        particle(p.x + rand(-2, 2) + T.sign * (T.axis === 'x' ? rand(0, 8) : 0), GROUND + 0.3, p.z + rand(-2, 2) + T.sign * (T.axis === 'z' ? rand(0, 8) : 0),
          rand(-2, 2), rand(1, 4), rand(-2, 2), rand(0.8, 1.6), 5, 1.5, pick(['#b9b2a6', '#d8d2c6', '#8f887d']));
    }
  }
  if (T.axis === 'x') T.pivot.rotation.z = -T.sign * T.ang; else T.pivot.rotation.x = T.sign * T.ang;
  T.pivot.updateMatrixWorld(true);
  const m = new THREE.Matrix4();
  for (const e of T.inst) { m.multiplyMatrices(T.pivot.matrixWorld, e.local); e.im.setMatrixAt(e.n, m); }
  glass.instanceMatrix.needsUpdate = balc.instanceMatrix.needsUpdate = rail.instanceMatrix.needsUpdate = true;
}

function showWarn(kind) {
  ui.warn.className = kind === 'glass' || kind === 'heavy' ? 'on ' + kind : '';
  if (kind === 'glass') ui.warn.textContent = 'Glass floor · land it perfectly';
  if (kind === 'heavy') ui.warn.textContent = "Heavy floor · won't be cut, mind the balance";
}

function ring(c) {
  const mat = new THREE.LineBasicMaterial({ color: 0xffffff, transparent: true, opacity: 1 });
  const line = new THREE.LineSegments(unitEdges, mat);
  line.position.set(c.x, c.lvl * H + H / 2 + 0.01, c.z);
  line.scale.set(c.w, 0.001, c.d);
  scene.add(line);
  rings.push({ line, t: 0, w: c.w, d: c.d });
}

// ---------- HUD ----------
function setScore(n) {
  ui.score.textContent = n;
  ui.score.classList.remove('bump'); void ui.score.offsetWidth; ui.score.classList.add('bump');
  setTimeout(() => ui.score.classList.remove('bump'), 150);
}
function renderBonus() {
  const playing = state === 'play';
  let line = '';
  if (playing && combo > 0) {
    const step = (combo - 1) % 10 + 1;
    const [at, name] = TIERS.find(([t]) => t > step) ?? [13, TIERS[0][1]];
    line = `Streak ${combo} · ${name} in ${at - step}`;
  }
  ui.streak.textContent = line;
  const chips = [];
  if (playing && combo > 0) chips.push('<span class="chip">Steady</span>');
  if (playing && slowT > 0) chips.push('<span class="chip slow">Slow-mo<i></i></span>');
  if (playing && balance > 0) chips.push(`<span class="chip gold">Perfect balance ×${balance}</span>`);
  ui.bonus.innerHTML = chips.join('');
  ui.tint.className = playing && balance > 0 ? 'on gold' : playing && slowT > 0 ? 'on' : '';
}
function setBestLabel() { ui.best.textContent = best ? `Best ${best}` : ''; }
function popText(t) {
  ui.pop.textContent = t;
  ui.pop.classList.remove('show'); void ui.pop.offsetWidth; ui.pop.classList.add('show');
}
function setHue(lvl) {
  document.documentElement.style.setProperty('--h', Math.round((baseHue + lvl * 5 + 200) % 360));
  nightGoal = nightFor(lvl);
  $('night').style.opacity = nightGoal;
}

// ---------- night: the sky darkens and stars come out as the tower climbs ----------
const nightFor = lvl => clamp((lvl - STAGE.dusk) / (STAGE.night - STAGE.dusk), 0, 1);
let night = 0, nightGoal = 0, starsDrawn = false;
const starCv = $('stars'), sctx = starCv.getContext('2d');
const STARS = Array.from({ length: 240 }, () => ({
  x: Math.random(), y: Math.random(), r: Math.random() ** 3 * 1.5 + 0.5,
  ph: Math.random() * 6, sp: rand(0.8, 3), depth: rand(0.2, 1)
}));
function drawStars(time) {
  const dpr = Math.min(devicePixelRatio, 2), w = innerWidth, h = innerHeight;
  if (starCv.width !== w * dpr || starCv.height !== h * dpr) { starCv.width = w * dpr; starCv.height = h * dpr; }
  sctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  sctx.clearRect(0, 0, w, h);
  const a = clamp((night - 0.25) / 0.6, 0, 1);
  starsDrawn = a > 0;
  if (!starsDrawn) return;
  sctx.fillStyle = '#fff';
  for (const s of STARS) {
    const y = ((s.y * h + camY * 6 * s.depth) % h + h) % h;          // slow parallax as you climb
    sctx.globalAlpha = a * (0.55 + 0.45 * Math.sin(time * s.sp + s.ph)) * (0.5 + s.depth / 2);
    sctx.beginPath(); sctx.arc(s.x * w, y, s.r, 0, 7); sctx.fill();
  }
  // the moon, with a soft glow
  const mx = w * 0.8, my = h * 0.2, mr = Math.min(w, h) * 0.06;
  const glow = sctx.createRadialGradient(mx, my, mr * 0.8, mx, my, mr * 3.5);
  glow.addColorStop(0, 'rgba(255,248,220,.35)'); glow.addColorStop(1, 'rgba(255,248,220,0)');
  sctx.globalAlpha = a;
  sctx.fillStyle = glow; sctx.fillRect(mx - mr * 4, my - mr * 4, mr * 8, mr * 8);
  sctx.fillStyle = '#f6f1dc'; sctx.beginPath(); sctx.arc(mx, my, mr, 0, 7); sctx.fill();
  sctx.fillStyle = 'rgba(180,170,140,.35)';
  for (const [dx, dy, r] of [[-0.3, -0.2, 0.22], [0.25, 0.3, 0.16], [0.35, -0.3, 0.1]]) {
    sctx.beginPath(); sctx.arc(mx + dx * mr, my + dy * mr, r * mr, 0, 7); sctx.fill();
  }
  sctx.globalAlpha = 1;
}

// ---------- flow ----------
function startGame() {
  audio.unlock();
  sfx.start();
  reset();
  state = 'play';
  ui.start.hidden = true; ui.over.hidden = true; ui.hud.hidden = false;
  ui.score.textContent = '0'; setBestLabel();
  ui.hint.textContent = 'Tap anywhere to drop the floor';
  ui.hint.classList.add('on');
  spawn();
}

function gameOver(delay = 0.8) {
  state = 'over';
  showWarn('');
  renderBonus();
  // orbit: one full circle from the top of the tower down to the street, then pull back
  orbit = { t: -delay, dur: clamp(3 + stack.length * 0.06, 3.5, 7.5), fromY: camY, toY: GROUND + 2.4 };
  ui.hint.textContent = 'Tap to skip';
  const score = stack.length - 1;
  const isNew = score > best;
  if (isNew) { best = score; saveBest(); }
  ui.final.textContent = score;
  ui.newBest.hidden = !isNew;
  ui.overBest.textContent = `Best ${best}`;
  ui.hint.classList.add('on');
  sfx.gameOver();
  if (isNew && score > 2) sfx.newBest();
}

function finishOrbit() {
  orbit = null; camAz = AZIM;
  // pull back to show the whole building, street included
  const tall = stack.length * H - GROUND;
  zoomGoal = Math.min(1, 0.56 * VIEW_H / (tall * Math.cos(ELEV) + 3));
  // centre the tower in the gap between the score (top) and the button (bottom)
  overY = (stack.length * H + GROUND) / 2 + 0.06 * VIEW_H / (zoomGoal * Math.cos(ELEV));
  ui.hint.classList.remove('on');
  ui.hud.hidden = true; ui.over.hidden = false;
}

$('startBtn').addEventListener('click', startGame);
$('againBtn').addEventListener('click', startGame);

// music / sound toggles
for (const [id, key] of [['musicBtn', 'music'], ['sfxBtn', 'sfx']]) {
  const b = $(id);
  b.setAttribute('aria-pressed', audio.prefs[key]);
  b.addEventListener('click', () => {
    audio.unlock();
    audio.setPref(key, !audio.prefs[key]);
    b.setAttribute('aria-pressed', audio.prefs[key]);
    sfx.click();
  });
}

addEventListener('pointerdown', e => {
  audio.unlock();                       // browsers only allow sound after a touch
  if (e.target.closest('button')) return;
  if (state === 'over' && orbit && orbit.t > 0.3) { orbit.t = orbit.dur; return; }   // skip the orbit
  if (state !== 'play') return;
  e.preventDefault();
  place();
}, { passive: false });
addEventListener('keydown', e => {
  if ((e.code === 'Space' || e.code === 'Enter') && state === 'play') { e.preventDefault(); place(); }
});

// ---------- sizing ----------
let VIEW_H = 16;
function resize() {
  const w = innerWidth, h = innerHeight, aspect = w / h;
  renderer.setSize(w, h, false);
  VIEW_H = Math.max(15, 13 / aspect);   // keep the whole slide path in view on narrow phones
  cam.top = VIEW_H / 2; cam.bottom = -VIEW_H / 2;
  cam.left = -VIEW_H * aspect / 2; cam.right = VIEW_H * aspect / 2;
  cam.updateProjectionMatrix();
}
addEventListener('resize', resize);
resize();

const AUTO = HASH.startsWith('#autoplay');   // test aid: plays itself
if (AUTO) addEventListener('load', () => setTimeout(startGame, 300));

// ---------- loop ----------
const clock = new THREE.Clock();
function updateStreet(dt, time) {
  for (const lane of lanes) {
    if ((lane.t -= dt) <= 0) { lane.t = rand(1.4, 4); addCar(lane, -lane.dir * LAND); }
  }
  for (let i = cars.length - 1; i >= 0; i--) {
    const c = cars[i], p = c.g.position;
    p.x += c.lane.dir * c.lane.speed * dt;
    c.g.scale.setScalar(clamp((LAND - Math.abs(p.x)) / 1.2, 0.001, 1));
    if (c.lane.dir * p.x > LAND) { city.remove(c.g); cars.splice(i, 1); }
  }
  if ((walkerTimer -= dt) <= 0 && walkers.length < 16) { walkerTimer = rand(0.6, 1.8); addWalker(); }
  for (let i = walkers.length - 1; i >= 0; i--) {
    const w = walkers[i], p = w.g.position;
    p.x += w.dir * w.speed * dt;
    const k = time * 7 * w.speed + w.ph;
    w.legs[0].rotation.z = Math.sin(k) * 0.55;
    w.legs[1].rotation.z = -Math.sin(k) * 0.55;
    w.body.position.y = Math.abs(Math.cos(k)) * 0.02;
    w.g.scale.setScalar(clamp((LAND - Math.abs(p.x)) / 0.4, 0.001, 1));
    if (w.dir * p.x > LAND) { city.remove(w.g); walkers.splice(i, 1); }
  }
}

function frame() {
  const dt = Math.min(clock.getDelta(), 1 / 20), time = clock.elapsedTime;

  if (state === 'play' && cur) {
    const prev = top(), ax = cur.axis;
    if (slowT > 0) { slowT = Math.max(0, slowT - dt); if (!slowT) { renderBonus(); sfx.slowEnd(); } }
    cur[ax] += cur.dir * cur.speed * (slowT > 0 ? BONUS.slowmo : 1) * dt;
    const bar = ui.bonus.querySelector('.slow i');
    if (bar) bar.style.width = (slowT / BONUS.slowSecs * 100) + '%';
    if (cur[ax] > prev[ax] + RANGE) { cur[ax] = prev[ax] + RANGE; cur.dir = -1; }
    if (cur[ax] < prev[ax] - RANGE) { cur[ax] = prev[ax] - RANGE; cur.dir = 1; }
    cur.mesh.position[ax] = cur[ax];
    // autoplay taps on target, sloppily every 13th floor, and at random during perfect balance
    if (AUTO && stack.length > 31) { if (Math.random() < 0.02) place(); }        // demo run ends around floor 30
    else if (AUTO && (balance > 0 ? Math.random() < 0.03
      : Math.abs(cur[ax] - prev[ax] - cur.autoAim) < (stack.length % 13 || cur.autoAim ? 0.08 : 0.5))) place();
  }

  updateStreet(dt, time);
  spawnSky(dt, stack.length - 1);
  updateSky(dt);
  updateTrophies(dt, time);
  updateTopple(dt);
  audio.update({ level: stack.length - 1, play: state === 'play', over: state === 'over',
    slow: slowT > 0, balance: balance > 0, night }, dt);
  night += (nightGoal - night) * Math.min(1, dt * 1.5);
  hemi.intensity = 1.25 - 0.5 * night;
  sun.intensity = 2.1 - 0.9 * night;
  if (night > 0.2 || starsDrawn) drawStars(time);

  for (let i = debris.length - 1; i >= 0; i--) {
    const d = debris[i], m = d.mesh, p = m.position;
    if (d.landed) {                               // settle on the street, then shrink away
      m.scale.multiplyScalar(1 - Math.min(1, dt * 4));
      if (m.scale.x < 0.03) { disposeMesh(m); debris.splice(i, 1); }
      continue;
    }
    d.v.y -= 24 * dt;
    p.addScaledVector(d.v, dt);
    m.rotation.x += d.spin.x * dt;
    m.rotation.z += d.spin.z * dt;
    if (p.y < GROUND + H / 2 && Math.abs(p.x) < LAND && Math.abs(p.z) < LAND) {
      p.y = GROUND + H / 2; d.landed = true; m.rotation.set(0, m.rotation.y, 0);
      sfx.land(clamp(1 - (camY - GROUND) / 30, 0, 1));   // quieter the higher you are
    } else if (p.y < camY - 60) { disposeMesh(m); debris.splice(i, 1); }
  }

  for (let i = rings.length - 1; i >= 0; i--) {
    const r = rings[i];
    r.t += dt / 0.55;
    const k = 1 + r.t * 0.5;
    r.line.scale.set(r.w * k + r.t * 0.6, 0.001, r.d * k + r.t * 0.6);
    r.line.material.opacity = Math.max(0, 1 - r.t);
    if (r.t >= 1) { scene.remove(r.line); r.line.material.dispose(); rings.splice(i, 1); }
  }

  // camera follows the top of the tower; at game over it eases out to frame the whole building
  let goalY = Math.max(0, stack.length - 1) * H + 1.2, follow = 4;
  if (state === 'over') {
    if (!orbit) goalY = overY;
    else if ((orbit.t += dt) < 0) goalY = camY;                  // hold while the last piece falls
    else if (orbit.t < orbit.dur) {
      const k = orbit.t / orbit.dur, e = k * k * (3 - 2 * k);
      camAz = AZIM + e * Math.PI * 2;
      goalY = orbit.fromY + (orbit.toY - orbit.fromY) * e;
      follow = 10;
    } else finishOrbit();
  }
  camY += (goalY - camY) * Math.min(1, dt * follow);
  zoom += (zoomGoal - zoom) * Math.min(1, dt * 3);
  if (Math.abs(cam.zoom - zoom) > 1e-4) { cam.zoom = zoom; cam.updateProjectionMatrix(); }
  camTarget.set(0, camY, 0);
  camDir.set(Math.cos(ELEV) * Math.sin(camAz), Math.sin(ELEV), Math.cos(ELEV) * Math.cos(camAz));
  cam.position.copy(camTarget).addScaledVector(camDir, DIST);
  if (shake > 0.001) {
    cam.position.x += rand(-1, 1) * shake * 0.3; cam.position.y += rand(-1, 1) * shake * 0.3;
    shake *= Math.max(0, 1 - dt * 6);
  }
  cam.lookAt(camTarget);
  sun.position.set(2, camY + 10, 7); sun.target.position.set(0, camY, 0);

  renderer.render(scene, cam);
  requestAnimationFrame(frame);
}

// ---------- boot ----------
const hot = window.claude?.hot;
function boot(data = {}) {
  if (data.best > best) { best = data.best; saveBest(); }
  reset();
  if (best) ui.start.querySelector('p').textContent += ` Best: ${best}.`;
  requestAnimationFrame(frame);
}
hot?.snapshot?.(() => ({ best }));
hot?.ready ? hot.ready(boot) : boot(hot?.data ?? {});
