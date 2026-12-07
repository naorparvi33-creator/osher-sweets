import * as THREE from "three";
import { RoomEnvironment } from "three/addons/environments/RoomEnvironment.js";
import { RoundedBoxGeometry } from "three/addons/geometries/RoundedBoxGeometry.js";
import { RectAreaLightUniformsLib } from "three/addons/lights/RectAreaLightUniformsLib.js";
import { EffectComposer } from "three/addons/postprocessing/EffectComposer.js";
import { RenderPass } from "three/addons/postprocessing/RenderPass.js";
import { UnrealBloomPass } from "three/addons/postprocessing/UnrealBloomPass.js";
import { OutputPass } from "three/addons/postprocessing/OutputPass.js";
import { mergeGeometries, mergeVertices } from "three/addons/utils/BufferGeometryUtils.js";
import { Sky } from "three/addons/objects/Sky.js";
import { SMAAPass } from "three/addons/postprocessing/SMAAPass.js";
import { ShaderPass } from "three/addons/postprocessing/ShaderPass.js";

/* =====================================================================
   הקונדיטוריה של אושרת: חנות תלת־ממדית שאפשר להסתובב בה
   ויטרינת עוגות מקוררת, מקררי זכוכית, דלפק שיש, קיר מארזים ושלט ניאון.
   ===================================================================== */

const shop = document.getElementById("shop");
const host = document.getElementById("shopCanvas");
const focusCanvas = document.getElementById("shopFocus");
const tipEl = document.getElementById("shopTip");
const cardEl = document.getElementById("shopCard");
const loadEl = document.getElementById("shopLoad");
const loadBar = document.getElementById("shopLoadBar");
const OSH = window.OSH || { PRODUCTS: [] };
const P = id => OSH.PRODUCTS.find(p => p.id === id);
const PT = (p, unit) => p.price ? (p.from ? "החל מ־" : "") + "₪" + p.price + (unit && p.unit ? " " + p.unit : "") : "מחיר לפי הזמנה";
const mobile = matchMedia("(max-width: 760px), (pointer: coarse)").matches;
const still = () => matchMedia("(prefers-reduced-motion: reduce)").matches || document.documentElement.classList.contains("a11y-still");

let renderer;
try {
  renderer = new THREE.WebGLRenderer({ antialias: false, powerPreference: "high-performance" });
} catch (e) { window.OSH_SHOP_FAIL?.(); throw e; }
let PR = Math.min(devicePixelRatio, mobile ? 1.4 : 1.75); renderer.setPixelRatio(PR);
renderer.outputColorSpace = THREE.SRGBColorSpace;
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = .85;
renderer.shadowMap.enabled = true; renderer.shadowMap.autoUpdate = false; // the shop doesn't move: bake shadows, refresh only when needed
const refreshShadows = () => { renderer.shadowMap.needsUpdate = true; };
renderer.shadowMap.type = THREE.PCFSoftShadowMap;
host.appendChild(renderer.domElement);
const ANISO = renderer.capabilities.getMaxAnisotropy();
// photos arrive after the shaders are compiled: materials start with a 1px white map, so swapping in the photo never forces a new shader mid-walk (that was a stutter)
const blankTex = (() => { const t = new THREE.DataTexture(new Uint8Array([255, 255, 255, 255]), 1, 1); t.colorSpace = THREE.SRGBColorSpace; t.needsUpdate = true; return t; })();
RectAreaLightUniformsLib.init();

const scene = new THREE.Scene();
const world = new THREE.Group(); scene.add(world);
const camera = new THREE.PerspectiveCamera(mobile ? 62 : 52, 1, 0.1, 120);
camera.rotation.order = "YXZ";

/* ---------------- utilities ---------------- */
let seed = 7;
const rnd = () => { seed = (seed * 16807) % 2147483647; return (seed - 1) / 2147483646; };
const R = (a, b) => a + (b - a) * rnd();
const TAU = Math.PI * 2;
const V = (x, y, z) => new THREE.Vector3(x, y, z);

function canvasTex(w, h, draw, o = {}) {
  const c = document.createElement("canvas"); c.width = w; c.height = h;
  const g = c.getContext("2d"); draw(g, w, h);
  const t = new THREE.CanvasTexture(c);
  if (o.srgb !== false) t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = ANISO;
  if (o.repeat) { t.wrapS = t.wrapT = THREE.RepeatWrapping; t.repeat.set(o.repeat[0], o.repeat[1]); }
  return t;
}
// phones: the standard material compiles several times faster and draws cheaper; sheen/clearcoat are the only things lost
const PHYS_ONLY = ["clearcoat", "clearcoatRoughness", "ior", "sheen", "sheenColor", "sheenRoughness", "specularIntensity", "transmission"];
const M = (o) => {
  // the vitrine glass needs specularIntensity (dimmer reflections), otherwise it turns into white haze: keep it physical
  if (!mobile || o.specularIntensity !== undefined) return new THREE.MeshPhysicalMaterial(o);
  const s = { ...o }; PHYS_ONLY.forEach(k => delete s[k]);
  return new THREE.MeshStandardMaterial(s);
};
const _memo = new Map();
const memo = (k, fn) => { if (!_memo.has(k)) _memo.set(k, fn()); return _memo.get(k); };
function add(parent, geo, mat, x = 0, y = 0, z = 0, o = {}) {
  const m = new THREE.Mesh(geo, mat); m.position.set(x, y, z);
  if (o.rx) m.rotation.x = o.rx; if (o.ry) m.rotation.y = o.ry; if (o.rz) m.rotation.z = o.rz;
  if (o.s) m.scale.setScalar(o.s);
  m.castShadow = o.cast !== false; m.receiveShadow = true;
  parent.add(m); return m;
}
const BOX = (w, h, d) => new THREE.BoxGeometry(w, h, d);
const RBOX = (w, h, d, r = .01, s = 3) => new RoundedBoxGeometry(w, h, d, s, r);
/** displace vertices a little along their normals: hand-made, not CAD-perfect */
function jitter(geo, amt, f = 40, sd = 1) {
  const p = geo.attributes.position, n = geo.attributes.normal;
  for (let i = 0; i < p.count; i++) {
    const x = p.getX(i), y = p.getY(i), z = p.getZ(i);
    const k = Math.sin(x * f + sd) * Math.cos(y * f * 1.3 + sd * 2) * Math.sin(z * f * .9 + sd * 3) + .5 * Math.sin((x + z) * f * 2.7 + y * f);
    p.setXYZ(i, x + n.getX(i) * k * amt, y + n.getY(i) * k * amt, z + n.getZ(i) * k * amt);
  }
  geo.computeVertexNormals(); return geo;
}
function marble(g, w, h, base, vein, n = 26, o = {}) {
  g.fillStyle = base; g.fillRect(0, 0, w, h);
  const grd = g.createRadialGradient(w * .3, h * .4, 0, w * .3, h * .4, w);
  grd.addColorStop(0, "rgba(255,255,255,.08)"); grd.addColorStop(1, "rgba(0,0,0,.06)");
  g.fillStyle = grd; g.fillRect(0, 0, w, h);
  for (let i = 0; i < n; i++) {
    let x = R(-.2, 1.2) * w, y = R(0, 1) * h, a = R(-.7, .7) + (o.dir || 0);
    g.strokeStyle = vein; g.globalAlpha = R(.05, .35); g.lineWidth = R(.4, 2.2) * (w / 1024);
    g.filter = `blur(${R(0, 1.4)}px)`;
    g.beginPath(); g.moveTo(x, y);
    for (let k = 0; k < 60; k++) { a += R(-.35, .35); x += Math.cos(a) * w * .02; y += Math.sin(a) * w * .02; g.lineTo(x, y); }
    g.stroke();
  }
  g.filter = "none"; g.globalAlpha = 1;
}

/* ---------------- materials ---------------- */
const tex = {};
/* luxury grey marble floor: large polished slabs (1m), book-matched, white veins with soft halos + fine cracks */
function greyMarbleSlab(g, s, flipX, flipY) {
  g.save(); if (flipX) { g.translate(s, 0); g.scale(-1, 1); } if (flipY) { g.translate(0, s); g.scale(1, -1); }
  const bg = g.createLinearGradient(0, 0, s, s); bg.addColorStop(0, "#7f8186"); bg.addColorStop(.5, "#8c8e93"); bg.addColorStop(1, "#787a7f");
  g.fillStyle = bg; g.fillRect(0, 0, s, s);
  // soft cloudy body
  g.filter = `blur(${s * .03}px)`;
  for (let i = 0; i < 70; i++) { g.fillStyle = `rgba(${rnd() > .55 ? "205,207,212" : "52,54,60"},${R(.05, .14)})`; g.beginPath(); g.ellipse(R(-.1, 1.1) * s, R(-.1, 1.1) * s, R(.08, .3) * s, R(.03, .12) * s, .6 + R(-.3, .3), 0, TAU); g.fill(); }
  g.filter = "none";
  // flowing diagonal veins: soft halo + crisp core, gentle curvature
  const vein = (x, y, a, len, wdt, alpha, halo) => {
    g.beginPath(); g.moveTo(x, y); const a0 = a, ph = R(0, 6), f1 = R(.05, .09), f2 = R(.17, .26);
    for (let k = 0; k < len; k++) { const ang = a0 + Math.sin(k * f1 + ph) * .22 + Math.sin(k * f2 + ph * 2) * .09 + R(-.05, .05); x += Math.cos(ang) * s * .01; y += Math.sin(ang) * s * .01; g.lineTo(x, y); }
    if (halo) { g.filter = `blur(${halo}px)`; g.strokeStyle = `rgba(230,231,235,${alpha * .45})`; g.lineWidth = wdt * 5; g.stroke(); g.filter = "none"; }
    g.strokeStyle = `rgba(242,243,246,${alpha})`; g.lineWidth = wdt; g.stroke();
  };
  vein(R(-.2, .2) * s, R(.1, .5) * s, .55 + R(-.15, .15), 140, R(2.5, 4), .52, 10);
  vein(R(-.2, .3) * s, R(.5, .9) * s, .45 + R(-.15, .15), 140, R(1.2, 2.4), .38, 6);
  for (let i = 0; i < 3; i++) vein(R(0, 1) * s, R(0, 1) * s, .5 + R(-.6, .6), 45, R(.6, 1.2), R(.25, .4), 2);
  g.restore();
}
tex.floor = canvasTex(mobile ? 1024 : 2048, mobile ? 1024 : 2048, (g, w, h) => {
  const n = 4, s = w / n;
  for (let i = 0; i < n; i++) for (let j = 0; j < n; j++) { g.save(); g.beginPath(); g.rect(i * s, j * s, s, s); g.clip(); g.translate(i * s, j * s); greyMarbleSlab(g, s, i % 2, j % 2); g.restore(); }
  g.strokeStyle = "rgba(55,55,60,.6)"; g.lineWidth = w / 1024;
  for (let i = 0; i <= n; i++) { g.beginPath(); g.moveTo(i * s, 0); g.lineTo(i * s, h); g.stroke(); g.beginPath(); g.moveTo(0, i * s); g.lineTo(w, i * s); g.stroke(); }
}, { repeat: [1.4, 3.2] });
tex.floorRough = canvasTex(256, 256, (g, w, h) => {
  g.fillStyle = "#262626"; g.fillRect(0, 0, w, h);
  for (let i = 0; i < 220; i++) { g.fillStyle = `rgba(255,255,255,${R(0, .06)})`; g.fillRect(R(0, w), R(0, h), R(2, 24), R(1, 2)); }
  g.strokeStyle = "#bdbdbd"; g.lineWidth = 2; const s = w / 4;
  for (let i = 0; i <= 4; i++) { g.beginPath(); g.moveTo(i * s, 0); g.lineTo(i * s, h); g.stroke(); g.beginPath(); g.moveTo(0, i * s); g.lineTo(w, i * s); g.stroke(); }
}, { srgb: false, repeat: [1.4, 3.2] });
tex.whiteMarble = canvasTex(1024, 512, (g, w, h) => marble(g, w, h, "#f6f1ec", "#a89d97", 34, { dir: .3 }));
tex.whiteMarble.wrapS = tex.whiteMarble.wrapT = THREE.RepeatWrapping;
tex.plaster = canvasTex(512, 512, (g, w, h) => {
  g.fillStyle = "#d9d1c9"; g.fillRect(0, 0, w, h);
  for (let i = 0; i < 1600; i++) { g.fillStyle = `rgba(${rnd() > .5 ? "255,255,255" : "120,70,70"},${R(0, .035)})`; g.beginPath(); g.arc(R(0, w), R(0, h), R(2, 18), 0, TAU); g.fill(); }
}, { repeat: [3, 2] });
tex.walnut = canvasTex(512, 512, (g, w, h) => {
  g.fillStyle = "#3e3833"; g.fillRect(0, 0, w, h);
  for (let i = 0; i < 420; i++) { g.strokeStyle = `rgba(${rnd() > .5 ? "22,20,18" : "110,100,90"},${R(.03, .12)})`; g.lineWidth = R(.4, 1.6); g.beginPath(); const y = R(0, h), ph = R(0, 6), amp = R(.3, 1.6); g.moveTo(0, y); for (let x = 0; x <= w; x += 8) g.lineTo(x, y + Math.sin(x * .006 + ph) * amp * 3); g.stroke(); }
  g.filter = "blur(.6px)"; g.drawImage(g.canvas, 0, 0); g.filter = "none";
}, { repeat: [2, 1] });
tex.brushed = canvasTex(256, 256, (g, w, h) => {
  g.fillStyle = "#808080"; g.fillRect(0, 0, w, h);
  for (let i = 0; i < 500; i++) { g.fillStyle = `rgba(255,255,255,${R(0, .12)})`; g.fillRect(0, R(0, h), w, R(.3, 1.2)); }
}, { srgb: false, repeat: [1, 4] });

const mat = {
  floor: M({ map: tex.floor, roughnessMap: tex.floorRough, roughness: .42, metalness: 0, clearcoat: .9, clearcoatRoughness: .05 }), // polished
  plaster: M({ map: tex.plaster, roughness: .92 }),
  lacquer: M({ color: 0x26262a, roughness: .34, clearcoat: .7, clearcoatRoughness: .15 }),
  lacquer2: M({ color: 0x313136, roughness: .38, clearcoat: .6, clearcoatRoughness: .2 }),
  brass: M({ color: 0xd4ab68, metalness: 1, roughness: .26 }),
  brassDark: M({ color: 0xa47e43, metalness: 1, roughness: .38 }),
  steel: M({ color: 0xd9dcdf, metalness: 1, roughness: .28, roughnessMap: tex.brushed }),
  blackSteel: M({ color: 0x151416, metalness: .35, roughness: .42, envMapIntensity: .5 }), // stays black instead of mirroring the room
  marble: M({ map: tex.whiteMarble, roughness: .18, clearcoat: .8, clearcoatRoughness: .08 }),
  walnut: M({ map: tex.walnut, roughness: .5, clearcoat: .4, clearcoatRoughness: .3 }),
  ceiling: M({ color: 0xf3f1ed, roughness: .95 }),
  trim: M({ color: 0xf5f2ee, roughness: .55 }),
  glass: M({ color: 0xffffff, metalness: 0, roughness: 0, transparent: true, opacity: .04, depthWrite: false, side: THREE.DoubleSide, specularIntensity: .6 }),
  glassEdge: M({ color: 0xe4e8ec, roughness: .05, transparent: true, opacity: .16, depthWrite: false }),
  fridgeBack: M({ color: 0x3a3236, roughness: .5, metalness: .3 }),
  led: new THREE.MeshBasicMaterial({ color: 0xe9dccb }),
  ledCool: new THREE.MeshBasicMaterial({ color: 0xb9c0c7 }),
  bulb: new THREE.MeshStandardMaterial({ color: 0xffe6c0, emissive: 0xffd9a0, emissiveIntensity: 2.2 }),
  domeIn: new THREE.MeshStandardMaterial({ color: 0xfff1dc, emissive: 0xffe2b8, emissiveIntensity: 1.4, side: THREE.BackSide }),
  gold: M({ color: 0xe0b770, metalness: 1, roughness: .22 }),
  goldLeaf: M({ color: 0xf1cf7e, metalness: 1, roughness: .18, side: THREE.DoubleSide }),
  pearl: M({ color: 0xfffaf2, roughness: .22, clearcoat: 1, clearcoatRoughness: .05, sheen: 1, sheenColor: new THREE.Color(0xffe6ee) }),
  plate: M({ color: 0xffffff, roughness: .12, clearcoat: 1, clearcoatRoughness: .04 }),
  doily: M({ color: 0xfffbf6, roughness: .9, side: THREE.DoubleSide }),
  doilyDark: M({ color: 0x2b2b30, roughness: .85, sheen: 1, sheenColor: new THREE.Color(0x77777f) }),
  paper: M({ color: 0xfbf4ec, roughness: .85 }),
  acetate: M({ color: 0xffffff, roughness: .05, transparent: true, opacity: .05, depthWrite: false, side: THREE.DoubleSide }),
  ribbonPink: M({ color: 0xeaa1b4, roughness: .32, sheen: 1, sheenColor: new THREE.Color(0xffd6e2), sheenRoughness: .3 }),
  ribbonRed: M({ color: 0xa3122f, roughness: .3, sheen: 1, sheenColor: new THREE.Color(0xff8899) }),
  leaf: M({ color: 0x4f7a3a, roughness: .5, side: THREE.DoubleSide }),
  raspberry: M({ color: 0xb01236, roughness: .35, clearcoat: .6, clearcoatRoughness: .2, sheen: .6, sheenColor: new THREE.Color(0xff6680) }),
  blueberry: M({ color: 0x27243f, roughness: .55, sheen: 1, sheenColor: new THREE.Color(0x8a90b8), sheenRoughness: .6 }),
  cherry: M({ color: 0xa50f22, roughness: .08, clearcoat: 1, clearcoatRoughness: .02 }),
  ganache: M({ color: 0x2c160d, roughness: .16, clearcoat: 1, clearcoatRoughness: .06 }),
  darkChoc: M({ color: 0x3a1f14, roughness: .3, clearcoat: .6 }),
  stem: M({ color: 0x5b3a1c, roughness: .6 })
};
const cream = (c, o = {}) => memo("cream" + c + JSON.stringify(o), () => M({ color: c, roughness: o.r ?? .62, sheen: o.sheen ?? .35, sheenColor: new THREE.Color(0xffffff), sheenRoughness: .8, clearcoat: o.cc ?? 0, clearcoatRoughness: .3 }));
const sponge = c => memo("sponge" + c, () => M({ color: c, roughness: .95 }));

/* ---------------- piping geometry ---------------- */
function starShape(r1, r2, n = 8) {
  const s = new THREE.Shape();
  for (let i = 0; i <= n * 2; i++) {
    const a = i / (n * 2) * TAU, r = i % 2 ? r2 : r1;
    i ? s.lineTo(Math.cos(a) * r, Math.sin(a) * r) : s.moveTo(Math.cos(a) * r, Math.sin(a) * r);
  }
  return s;
}
const geoCache = {};
function rosetteGeo(k = 1) {
  const key = "ros" + k; if (geoCache[key]) return geoCache[key];
  const pts = []; const N = 36;
  for (let i = 0; i <= N; i++) { const t = i / N, a = t * TAU * 1.4, r = .0105 * k * (1 - t * .82); pts.push(V(Math.cos(a) * r, .002 * k + t * .012 * k, Math.sin(a) * r)); }
  return geoCache[key] = new THREE.ExtrudeGeometry(starShape(.0046 * k, .0032 * k, 7), { steps: 64, bevelEnabled: false, extrudePath: new THREE.CatmullRomCurve3(pts) });
}
function pipeAlong(points, k = 1, closed = true) {
  const curve = new THREE.CatmullRomCurve3(points, closed);
  return new THREE.ExtrudeGeometry(starShape(.0042 * k, .003 * k, 7), { steps: Math.max(60, points.length * 3), bevelEnabled: false, extrudePath: curve });
}
function ringPipe(r, y, k = 1, waves = 30, amp = .0016) {
  const pts = []; for (let i = 0; i < 160; i++) { const a = i / 160 * TAU; const w = Math.abs(Math.sin(a * waves / 2)); pts.push(V(Math.cos(a) * (r + w * amp * .6), y + w * amp, Math.sin(a) * (r + w * amp * .6))); }
  return pipeAlong(pts, k, true);
}
/** n instanced copies of geo around a circle */
function ring(parent, geo, material, n, r, y, o = {}) {
  const im = new THREE.InstancedMesh(geo, material, n); const d = new THREE.Object3D();
  for (let i = 0; i < n; i++) {
    const a = i / n * TAU + (o.a0 || 0);
    d.position.set(Math.cos(a) * r, y + (o.dy ? o.dy(i) : 0), Math.sin(a) * r);
    d.rotation.set(o.rx || 0, -a + (o.ry || 0), o.rz || 0); d.scale.setScalar(o.s ? o.s(i) : 1);
    d.updateMatrix(); im.setMatrixAt(i, d.matrix);
  }
  im.castShadow = true; im.receiveShadow = true; parent.add(im); return im;
}
function scatter(parent, geo, material, list) {
  const im = new THREE.InstancedMesh(geo, material, list.length); const d = new THREE.Object3D();
  list.forEach((t, i) => { d.position.set(t[0], t[1], t[2]); d.rotation.set(t[3] || 0, t[4] || 0, t[5] || 0); d.scale.setScalar(t[6] || 1); d.updateMatrix(); im.setMatrixAt(i, d.matrix); });
  im.castShadow = true; im.receiveShadow = true; parent.add(im); return im;
}
/** cake body: lathe with rounded top edge + faint spatula ridges */
function cakeBody(r, h, edge = .012, ridges = .0005) {
  const pts = [V(0, h, 0)];
  for (let i = 0; i <= 10; i++) { const a = i / 10 * Math.PI / 2; pts.push(V(r - edge + Math.sin(a) * edge, h - edge + Math.cos(a) * edge, 0)); }
  for (let i = 1; i <= 16; i++) { const y = h - edge - (h - edge) * i / 16; pts.push(V(r + Math.sin(y * 260) * ridges, y, 0)); }
  pts.push(V(r - .002, 0, 0));
  pts.reverse(); // bottom -> top so the faces point outward
  return new THREE.LatheGeometry(pts.map(p => new THREE.Vector2(p.x, p.y)), 96);
}
const raspGeo = (() => { const g = new THREE.SphereGeometry(.0085, 20, 16); g.scale(1, 1.15, 1); const p = g.attributes.position; for (let i = 0; i < p.count; i++) { const v = V(p.getX(i), p.getY(i), p.getZ(i)); const n = v.clone().normalize(); const b = Math.pow(Math.abs(Math.sin(n.x * 18) * Math.sin(n.y * 16) * Math.sin(n.z * 18)), .6) * .0014; v.addScaledVector(n, b); p.setXYZ(i, v.x, v.y, v.z); } g.computeVertexNormals(); return g; })();
const berryGeo = new THREE.SphereGeometry(.0065, 16, 12);
const pearlGeo = new THREE.SphereGeometry(.0032, 12, 10);
const cherryGeo = new THREE.SphereGeometry(.0085, 20, 16);

const goldBoard = M({ color: 0xd8b56e, metalness: .45, roughness: .3, clearcoat: .6, clearcoatRoughness: .15 }); // foil cake board, reads gold under any light
function board(g, r, m = goldBoard) { add(g, new THREE.CylinderGeometry(r, r, .004, 72), m, 0, .002, 0); }
function plate(g, r) { add(g, memo("plate" + r, () => new THREE.LatheGeometry([new THREE.Vector2(0, 0), new THREE.Vector2(r * .7, 0), new THREE.Vector2(r * .72, .004), new THREE.Vector2(r, .012), new THREE.Vector2(r * .98, .014), new THREE.Vector2(r * .7, .007), new THREE.Vector2(0, .007)], 72)), mat.plate); }
function stand(g, r, h) {
  add(g, new THREE.LatheGeometry([new THREE.Vector2(0, 0), new THREE.Vector2(r * .55, 0), new THREE.Vector2(r * .5, .012), new THREE.Vector2(r * .12, h * .25), new THREE.Vector2(r * .09, h * .9), new THREE.Vector2(r * .2, h * .97), new THREE.Vector2(r, h * .985), new THREE.Vector2(r, h), new THREE.Vector2(0, h)], 72), mat.gold);
}


/* ---- shared decorating parts, modelled after her real cakes ---- */
const shellGeo = memo("shellG", () => { // star-tip "shell": fat head, ridged, tapering tail
  const g = new THREE.SphereGeometry(1, 32, 18); const p = g.attributes.position;
  for (let i = 0; i < p.count; i++) {
    const x = p.getX(i), y = p.getY(i), z = p.getZ(i), t = (x + 1) / 2;
    const taper = Math.sin(Math.PI * Math.pow(Math.max(0, Math.min(1, t)), .55)) + .03;
    const ph = Math.atan2(z, y), ridge = 1 + .14 * Math.cos(ph * 9);
    p.setXYZ(i, x * .013, Math.max(y, -.2) * taper * ridge * .011, z * taper * ridge * .009);
  }
  g.computeVertexNormals(); return g;
});
/** shells along a closed list of points [[x,z]...]; each shell points along the path */
function shellPath(parent, pts, y, material, k = 1, every = 1, lift = 0) {
  const L = [];
  for (let i = 0; i < pts.length; i += every) { const a = pts[i], b = pts[(i + 1) % pts.length]; const ang = Math.atan2(-(b[1] - a[1]), b[0] - a[0]); L.push([a[0], y + lift, a[1], 0, ang, 0, k]); }
  return scatter(parent, shellGeo, material, L);
}
const circlePts = (r, n) => Array.from({ length: n }, (_, i) => { const a = i / n * TAU; return [Math.cos(a) * r, Math.sin(a) * r]; });
function satinBow(parent, material, x, y, z, ry = 0, k = 1) {
  const b = new THREE.Group(); b.position.set(x, y, z); b.rotation.y = ry; b.scale.setScalar(k); parent.add(b);
  const loop = memo("bowLoop2", () => { // a flat satin strip folded into an open teardrop loop
    const N = 40, wdt = .009, pos = [], idx = [];
    for (let i = 0; i <= N; i++) { const t = i / N, a = t * TAU; const x = .028 * (1 - Math.cos(a)) / 2, y = .011 * Math.sin(a) * (1 - .3 * Math.cos(a)); const tw = Math.sin(t * Math.PI) * .003; pos.push(x, y, -wdt / 2 + tw, x, y, wdt / 2 + tw); if (i < N) { const k = i * 2; idx.push(k, k + 1, k + 2, k + 1, k + 3, k + 2); } }
    const g = new THREE.BufferGeometry(); g.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3)); g.setIndex(idx); g.computeVertexNormals(); return g;
  });
  add(b, loop, material, .002, .002, 0, { rz: .25 }); add(b, loop, material, -.002, .002, 0, { ry: Math.PI, rz: .25 });
  add(b, memo("bowKnot", () => new THREE.SphereGeometry(.0055, 12, 10)), material, 0, 0, .002);
  const tail = memo("bowTail", () => { const t = new THREE.PlaneGeometry(.009, .07, 1, 8); const p = t.attributes.position; for (let i = 0; i < p.count; i++) p.setZ(i, Math.sin(p.getY(i) * 40) * .004); t.translate(0, -.035, 0); t.computeVertexNormals(); return t; });
  add(b, tail, material, -.005, -.002, .003, { rz: .3 }); add(b, tail, material, .006, -.002, .003, { rz: -.25 });
  return b;
}
const satin = c => memo("satin" + c, () => M({ color: c, roughness: .38, sheen: 1, sheenColor: new THREE.Color(c).lerp(new THREE.Color(0xffffff), .55), sheenRoughness: .35, side: THREE.DoubleSide }));
function fondantText(txt, color, size = .12, lines) {
  const t = canvasTex(1024, 1024, (c, w) => {
    c.clearRect(0, 0, w, w); c.textAlign = "center"; c.direction = "rtl"; c.textBaseline = "middle";
    const L = lines || [txt]; const fs = 190 - L.length * 20;
    c.font = `700 ${fs}px 'Assistant', sans-serif`; c.lineJoin = "round";
    L.forEach((ln, i) => { const y = w / 2 + (i - (L.length - 1) / 2) * fs * 1.05; c.strokeStyle = "rgba(0,0,0,.18)"; c.lineWidth = 16; c.strokeText(ln, w / 2 + 4, y + 6); c.fillStyle = color; c.fillText(ln, w / 2, y); c.fillStyle = "rgba(255,255,255,.18)"; c.fillText(ln, w / 2 - 3, y - 4); });
  });
  return new THREE.Mesh(new THREE.PlaneGeometry(size, size), new THREE.MeshPhysicalMaterial({ map: t, bumpMap: t, bumpScale: 3, transparent: true, roughness: .4, clearcoat: .45, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -2 }));
}
const whiteBoard = memo("wBoardM", () => M({ color: 0xffffff, roughness: .35, clearcoat: .4 }));
const newsprint = canvasTex(1024, 1024, (x, w, h) => {
  x.fillStyle = "#e9dcc4"; x.fillRect(0, 0, w, h);
  for (let col = 0; col < 4; col++) { let y = 30; while (y < h - 20) { if (rnd() < .08) { x.fillStyle = "rgba(40,30,20,.75)"; x.font = "700 34px serif"; x.fillText("THE DAILY", col * 256 + 14, y + 26); y += 44; } else { x.fillStyle = `rgba(50,40,30,${R(.25, .45)})`; x.fillRect(col * 256 + 14, y, R(150, 226), 5); y += 11; } } }
  for (let i = 0; i < 6; i++) { x.fillStyle = "rgba(60,50,40,.25)"; x.fillRect(R(0, w), R(0, h), R(80, 180), R(60, 120)); }
});
const stickerTex = canvasTex(256, 256, (x, w) => { x.fillStyle = "#fff"; x.beginPath(); x.arc(128, 128, 124, 0, TAU); x.fill(); x.fillStyle = "#f3b8c8"; x.beginPath(); x.arc(128, 100, 52, Math.PI, 0); x.fill(); x.fillStyle = "#c21e3a"; x.beginPath(); x.arc(128, 46, 14, 0, TAU); x.fill(); x.fillStyle = "#7b2d42"; x.font = "700 34px 'Frank Ruhl Libre', serif"; x.textAlign = "center"; x.direction = "rtl"; x.fillText("מתוקים של", 128, 150); x.fillText("אושר", 128, 186); x.font = "600 20px Assistant"; x.fillText("052-2305681", 128, 216); });

/* ======================= the cakes ======================= */
function chocolateCake() {
  const g = new THREE.Group(); const r = .11, h = .13;
  board(g, .135);
  const body = add(g, jitter(cakeBody(r, h), .0004, 70), cream(0x5a3020, { r: .5 }), 0, .004, 0);
  // ganache cap + drips
  add(g, new THREE.CylinderGeometry(r + .0012, r + .0012, .006, 96), mat.ganache, 0, .004 + h - .002, 0);
  const drips = []; for (let i = 0; i < 34; i++) { const a = i / 34 * TAU + R(-.05, .05); const len = R(.012, .05); drips.push([Math.cos(a) * (r + .0008), .004 + h - len / 2 - .002, Math.sin(a) * (r + .0008), 0, -a, 0, 1, len]); }
  drips.forEach(d => { const m = add(g, new THREE.CapsuleGeometry(.0042, d[7], 4, 10), mat.ganache, d[0], d[1], d[2], { ry: d[4] }); m.scale.set(1, 1, .55); });
  ring(g, rosetteGeo(1.15), mat.darkChoc, 10, r - .02, .004 + h + .002);
  // shards + gold leaf + berries
  for (let i = 0; i < 6; i++) { const a = R(0, TAU); add(g, BOX(.03, .04, .0016), mat.ganache, Math.cos(a) * .03, .004 + h + .02, Math.sin(a) * .03, { ry: a, rx: R(-.6, .6), rz: R(-.5, .5) }); }
  scatter(g, raspGeo, mat.raspberry, [[.02, .004 + h + .01, .01], [-.015, .004 + h + .01, -.02], [.0, .004 + h + .012, .025]]);
  scatter(g, berryGeo, mat.blueberry, [[-.025, .004 + h + .008, .015], [.03, .004 + h + .008, -.015]]);
  for (let i = 0; i < 7; i++) add(g, new THREE.PlaneGeometry(.008, .006), mat.goldLeaf, R(-.04, .04), .004 + h + .006 + R(0, .02), R(-.04, .04), { rx: R(-1.5, 1.5), ry: R(0, 3), cast: false });
  return g;
}
function cheesecake() {
  const g = new THREE.Group(); const r = .12;
  plate(g, .16);
  add(g, jitter(new THREE.CylinderGeometry(r, r, .018, 96), .0012, 90), sponge(0xb98a57), 0, .016, 0);
  add(g, jitter(cakeBody(r, .05, .006, .0002), .0003, 60), cream(0xf6ead2, { r: .7 }), 0, .025, 0);
  const crumbGeo = new THREE.DodecahedronGeometry(.004, 0); const L = [];
  for (let i = 0; i < 220; i++) { const a = R(0, TAU), d = Math.sqrt(rnd()) * (r - .006); L.push([Math.cos(a) * d, .077 + R(0, .004), Math.sin(a) * d, R(0, 3), R(0, 3), R(0, 3), R(.6, 1.5)]); }
  scatter(g, crumbGeo, sponge(0xd6a659), L);
  // one slice served
  return g;
}
function frenoy(withWrap = true) {
  const g = new THREE.Group(); const r = .1;
  board(g, .118);
  const base = add(g, jitter(new THREE.CylinderGeometry(r, r, .02, 96, 2), .0018, 80, 3), sponge(0xa8753f), 0, .014, 0);
  add(g, jitter(new THREE.CylinderGeometry(r - .001, r - .001, .058, 96, 4), .0004, 120), cream(0xeaa6b5, { r: .8, sheen: .6 }), 0, .053, 0);
  const marbleTex = memo("frenoyMarble", () => canvasTex(1024, 1024, (c, w, h) => {
    c.fillStyle = "#f7efe6"; c.fillRect(0, 0, w, h);
    for (let i = 0; i < 9; i++) { c.strokeStyle = i % 2 ? "#3b1c12" : "#5a2c1a"; c.lineWidth = R(10, 40); c.globalAlpha = .9; c.filter = "blur(3px)"; c.beginPath(); let x = R(0, w), y = R(0, h), a = R(0, TAU); c.moveTo(x, y); for (let k = 0; k < 40; k++) { a += R(-.5, .5); x += Math.cos(a) * 26; y += Math.sin(a) * 26; c.lineTo(x, y); } c.stroke(); }
    c.filter = "blur(1px)"; c.globalAlpha = .5; for (let i = 0; i < 40; i++) { c.strokeStyle = "#7a3f28"; c.lineWidth = R(1, 4); c.beginPath(); let x = R(0, w), y = R(0, h), a = R(0, TAU); c.moveTo(x, y); for (let k = 0; k < 30; k++) { a += R(-.3, .3); x += Math.cos(a) * 14; y += Math.sin(a) * 14; c.lineTo(x, y); } c.stroke(); }
    c.filter = "none"; c.globalAlpha = 1;
  }));
  const top = memo("frenoyTop", () => [M({ color: 0xf7efe6, roughness: .3, clearcoat: .6 }), M({ map: marbleTex, roughness: .14, clearcoat: 1, clearcoatRoughness: .05 }), M({ color: 0xf7efe6 })]);
  add(g, new THREE.CylinderGeometry(r, r, .006, 96), top, 0, .085, 0);
  const cutTex = memo("raspCut", () => canvasTex(128, 128, (c) => { c.fillStyle = "#2b1210"; c.fillRect(0, 0, 128, 128); c.fillStyle = "#f3e6d8"; c.beginPath(); c.arc(64, 64, 54, 0, TAU); c.fill(); const rg = c.createRadialGradient(64, 64, 4, 64, 64, 48); rg.addColorStop(0, "#d8435e"); rg.addColorStop(1, "#8a1430"); c.fillStyle = rg; c.beginPath(); c.arc(64, 64, 47, 0, TAU); c.fill(); for (let i = 0; i < 40; i++) { c.fillStyle = `rgba(255,${R(120, 200)},${R(140, 200)},.5)`; c.beginPath(); c.arc(64 + R(-36, 36), 64 + R(-36, 36), R(2, 5), 0, TAU); c.fill(); } }));
  const halfMat = memo("raspHalfM", () => [M({ color: 0x2f1410, roughness: .3, clearcoat: .8 }), M({ map: cutTex, roughness: .5, clearcoat: .3 }), M({ color: 0x2f1410 })]);
  const halfGeo = memo("raspHalfG", () => new THREE.CylinderGeometry(.0105, .0095, .009, 20));
  const spots = [[-.06, .03], [-.03, .06], [.01, .07], [.05, .05], [.07, .01], [.055, -.035], [.02, -.06], [-.02, -.055], [-.055, -.03], [-.07, .005], [-.015, .02], [.025, .015], [.0, -.02], [.035, -.015]];
  spots.forEach(([x, z]) => { const m = new THREE.Mesh(halfGeo, halfMat); m.position.set(x, .092, z); m.rotation.set(R(-.25, .25), R(0, 3), R(-.25, .25)); m.castShadow = true; g.add(m); });
  if (withWrap) {
    add(g, new THREE.CylinderGeometry(r + .003, r + .003, .1, 96, 1, true), mat.acetate, 0, .055, 0, { cast: false });
    add(g, new THREE.CylinderGeometry(r + .0045, r + .0045, .018, 96, 1, true), mat.ribbonPink, 0, .055, 0);
    const bow = new THREE.TorusGeometry(.014, .0045, 10, 24); bow.scale(1, .55, .5);
    add(g, bow, mat.ribbonPink, -.016, .057, r + .008, { rz: .35 }); add(g, bow, mat.ribbonPink, .016, .057, r + .008, { rz: -.35 });
    add(g, new THREE.SphereGeometry(.0055, 12, 10), mat.ribbonPink, 0, .057, r + .008);
  }
  return g;
}
function vintageCake() {
  // white vintage cake: big shell border, inner ring of small shells, side swags, pearls, satin bows, fondant letters
  const g = new THREE.Group(); const r = .11, h = .15, y0 = .008;
  add(g, BOX(.32, .008, .32), whiteBoard, 0, .004, 0);
  const ic = cream(0xfdfaf5, { r: .55, sheen: .5 });
  add(g, jitter(cakeBody(r, h, .006, .0002), .0002, 90), ic, 0, y0, 0);
  shellPath(g, circlePts(r - .006, 26), y0 + h - .001, ic, 1.45);
  shellPath(g, circlePts(r * .55, 34), y0 + h + .001, ic, .62);
  shellPath(g, circlePts(r + .004, 30), y0 + .006, ic, 1.15);
  shellPath(g, circlePts(r + .003, 30), y0 + h * .5, ic, .95);
  const n = 9;
  for (let i = 0; i < n; i++) {
    const a0 = i / n * TAU, a1 = (i + 1) / n * TAU, pts = [];
    for (let k = 0; k <= 16; k++) { const t = k / 16, a = a0 + (a1 - a0) * t; pts.push(V(Math.cos(a) * (r + .003), y0 + h - .028 - Math.sin(t * Math.PI) * .03, Math.sin(a) * (r + .003))); }
    const m = new THREE.Mesh(pipeAlong(pts, .75, false), ic); m.castShadow = true; g.add(m);
  }
  const pink = memo("pinkPearl", () => M({ color: 0xf0a8b8, roughness: .25, clearcoat: 1, sheen: 1, sheenColor: new THREE.Color(0xffe0ea) }));
  scatter(g, pearlGeo, pink, circlePts(r * .78, 16).map(([x, z]) => [x, y0 + h + .003, z, 0, 0, 0, 1.3]));
  scatter(g, pearlGeo, pink, circlePts(r - .012, 26).map(([x, z]) => [x, y0 + h + .012, z, 0, 0, 0, 1.1]));
  const txt = fondantText("", "#d9577b", .16, ["מזל טוב"]); txt.rotation.x = -Math.PI / 2; txt.position.set(0, y0 + h + .0015, 0); g.add(txt);
  const rib = satin(0xf2b8c8);
  [-.75, .75].forEach(a => satinBow(g, rib, Math.sin(a) * (r + .008), y0 + h - .022, Math.cos(a) * (r + .008), a, 1.6));
  return g;
}
function heartShape(s) {
  const sh = new THREE.Shape(); sh.moveTo(0, -s);
  sh.bezierCurveTo(s * .25, -s * .72, s * 1.12, -s * .32, s * 1.05, s * .28);
  sh.bezierCurveTo(s * .98, s * .9, s * .32, s * 1.02, 0, s * .52);
  sh.bezierCurveTo(-s * .32, s * 1.02, -s * .98, s * .9, -s * 1.05, s * .28);
  sh.bezierCurveTo(-s * 1.12, -s * .32, -s * .25, -s * .72, 0, -s);
  return sh;
}
function heartCake() {
  // white heart, double shell border, pearls, red satin bows, red fondant letters (like her "זהבה חוגגת 60")
  const g = new THREE.Group(); const s = .12, d = .085, b = .006;
  board(g, .19);
  const geo = new THREE.ExtrudeGeometry(heartShape(s), { depth: d, bevelEnabled: true, bevelThickness: b, bevelSize: b, bevelSegments: 4, curveSegments: 64 });
  geo.rotateX(-Math.PI / 2); geo.translate(0, b + .008, 0);
  const ic = cream(0xf4efe7, { r: .55, sheen: .5 });
  add(g, jitter(geo, .0002, 90), ic, 0, 0, 0);
  const top = .008 + b * 2 + d;
  const outline = (inset, n) => heartShape(s - inset).getSpacedPoints(n).slice(0, -1).map(p => [p.x, -p.y]);
  shellPath(g, outline(.004, 46), top - .002, ic, 1.25);
  shellPath(g, outline(.03, 38), top + .001, ic, .85);
  shellPath(g, outline(-.006, 52), .012, ic, 1.05);
  const pearls = outline(.02, 22).map(([x, z]) => [x, top + .011, z, 0, 0, 0, 1.45]);
  scatter(g, pearlGeo, mat.pearl, pearls);
  const txt = fondantText("", "#b3122e", .15, ["מזל טוב", "אוהבים"]); txt.rotation.x = -Math.PI / 2; txt.position.set(0, top + .0015, .005); g.add(txt);
  const red = satin(0xc0142f);
  satinBow(g, red, 0, top - .03, .125, 0, 1.2);
  satinBow(g, red, -.13, top - .01, -.03, -1.3, 1.1); satinBow(g, red, .13, top - .01, -.03, 1.3, 1.1);
  return g;
}
function tieredCake() {
  const g = new THREE.Group(); stand(g, .18, .1);
  const ic = cream(0xfffcf6, { r: .5, sheen: .5 }); let y = .1;
  const blush = cream(0xf3c3cc, { r: .5, sheen: .7 });
  [[.15, .12], [.108, .11], [.07, .1]].forEach(([r, h], i) => {
    add(g, jitter(cakeBody(r, h, .006, .0002), .0002, 80, i), ic, 0, y, 0);
    add(g, new THREE.TorusGeometry(r + .001, .004, 10, 96), mat.gold, 0, y + .004, 0, { rx: Math.PI / 2 });
    ring(g, pearlGeo, mat.pearl, Math.round(r * 500), r + .003, y + .012, { s: () => 1.1 });
    y += h;
  });
  // cascade of sugar roses
  const petal = new THREE.SphereGeometry(.012, 14, 10, 0, Math.PI); petal.scale(1, .9, .45);
  const rose = (x, yy, z, s) => { const q = new THREE.Group(); for (let k = 0; k < 9; k++) { const m = add(q, petal, blush, 0, 0, 0, { ry: k * 2.4, rx: -.3 - (k > 4 ? .5 : 0) }); m.scale.setScalar(k > 4 ? 1 : .7); } add(q, new THREE.SphereGeometry(.006, 10, 8), blush, 0, .004, 0); q.position.set(x, yy, z); q.scale.setScalar(s); g.add(q); };
  const path = [[.0, y + .008, 0, 1.2], [.05, y - .02, .045, 1], [.09, y - .07, .06, .9], [.1, y - .12, .055, 1.05], [.13, y - .18, .07, 1], [.14, y - .24, .05, .9], [.12, .14, .1, 1.1]];
  path.forEach(p => rose(p[0], p[1], p[2], p[3]));
  for (let i = 0; i < 10; i++) add(g, new THREE.PlaneGeometry(.018, .008), mat.leaf, R(.03, .14), R(.15, y), R(.04, .11), { ry: R(0, 3), rx: R(-1, 1), cast: false });
  return g;
}
function cupcake(top = 0xfff8f2, cup = 0xe8a6b4, topper = "cherry") {
  const g = new THREE.Group();
  const l = memo("liner", () => { const l = new THREE.LatheGeometry([new THREE.Vector2(0, 0), new THREE.Vector2(.017, 0), new THREE.Vector2(.0235, .036), new THREE.Vector2(.0238, .037)], 72); const p = l.attributes.position; for (let i = 0; i < p.count; i++) { const x = p.getX(i), z = p.getZ(i), a = Math.atan2(z, x), k = 1 + .045 * Math.cos(a * 28); p.setX(i, x * k); p.setZ(i, z * k); } l.computeVertexNormals(); return l; });
  add(g, l, memo("cup" + cup, () => M({ color: cup, roughness: .55, side: THREE.DoubleSide, sheen: .3 })));
  add(g, memo("cdome", () => { const d = new THREE.SphereGeometry(.024, 24, 12, 0, TAU, 0, Math.PI / 2); d.scale(1, .45, 1); return d; }), sponge(0xc98d4f), 0, .034, 0);
  const swirl = memo("swirl", () => { const pts = []; for (let i = 0; i <= 80; i++) { const t = i / 80, a = t * TAU * 2.6, r = .02 * (1 - t * .85); pts.push(V(Math.cos(a) * r, .04 + t * .036, Math.sin(a) * r)); } return new THREE.ExtrudeGeometry(starShape(.0095, .0068, 8), { steps: 160, bevelEnabled: false, extrudePath: new THREE.CatmullRomCurve3(pts) }); });
  add(g, swirl, cream(top, { r: .55, sheen: .6 }), 0, 0, 0, { ry: R(0, 6) });
  if (topper === "cherry") { add(g, cherryGeo, mat.cherry, 0, .085, 0); add(g, memo("stemG", () => new THREE.CylinderGeometry(.0006, .0008, .018, 6)), mat.stem, .003, .098, 0, { rz: -.3 }); }
  else if (topper === "choc") { add(g, memo("shard", () => BOX(.022, .016, .0016)), mat.darkChoc, 0, .088, 0, { rz: .3, ry: .4 }); add(g, memo("ball", () => new THREE.SphereGeometry(.005, 12, 10)), mat.gold, .006, .079, .004); }
  else if (topper !== "none") { add(g, memo("pearlB", () => new THREE.SphereGeometry(.006, 12, 10)), mat.pearl, 0, .081, 0); const L = []; for (let i = 0; i < 24; i++) { const a = R(0, TAU), rr = R(.006, .019); L.push([Math.cos(a) * rr, R(.05, .074), Math.sin(a) * rr, R(0, 3), R(0, 3), 0, 1]); } scatter(g, memo("spr", () => new THREE.CapsuleGeometry(.0007, .003, 2, 4)), memo("sprM", () => M({ color: 0xf29bb4, roughness: .4 })), L); }
  return g;
}
function macaron(c) {
  // one merged mesh per macaron (shells + feet + filling), vertex-coloured
  const geo = memo("mac" + c, () => {
    const parts = [], col = new THREE.Color(c), fil = new THREE.Color(0xfff2e6);
    const paint = (g, cc) => { const n = g.attributes.position.count, a = new Float32Array(n * 3); for (let i = 0; i < n; i++) { a[i * 3] = cc.r; a[i * 3 + 1] = cc.g; a[i * 3 + 2] = cc.b; } g.setAttribute("color", new THREE.BufferAttribute(a, 3)); return g.toNonIndexed ? g.index ? g.toNonIndexed() : g : g; };
    const dome = new THREE.SphereGeometry(.02, 24, 10, 0, TAU, 0, Math.PI / 2); dome.scale(1, .42, 1);
    const top = dome.clone(); top.translate(0, .0135, 0); parts.push(paint(top, col));
    const f1 = jitter(new THREE.CylinderGeometry(.0196, .0192, .0035, 32, 1), .0007, 300); f1.translate(0, .0115, 0); parts.push(paint(f1, col));
    const fl = new THREE.CylinderGeometry(.0172, .0172, .0055, 32); fl.translate(0, .0075, 0); parts.push(paint(fl, fil));
    const f2 = jitter(new THREE.CylinderGeometry(.0192, .0196, .0035, 32, 1), .0007, 300, 2); f2.translate(0, .0035, 0); parts.push(paint(f2, col));
    const bot = dome.clone(); bot.rotateX(Math.PI); bot.scale(1, .2, 1); bot.translate(0, .0018, 0); parts.push(paint(bot, col));
    return mergeGeometries(parts.map(g => { const n = g.index ? g.toNonIndexed() : g; ["uv"].forEach(k => n.deleteAttribute(k)); return n; }));
  });
  const m = new THREE.Mesh(geo, macMat); m.castShadow = true; m.receiveShadow = true;
  return m;
}
const macMat = M({ vertexColors: true, roughness: .58, sheen: .3, sheenColor: new THREE.Color(0xffffff) });
const MAC = [0xf3b3c3, 0xb9d89a, 0xf6e2a1, 0xc7b1e3, 0x9ec9e6, 0xf2c49b, 0x7a4a33];
function macaronPlate() {
  const g = new THREE.Group(); plate(g, .12);
  let i = 0; for (let row = 0; row < 3; row++) for (let k = 0; k < 4; k++) { const m = macaron(MAC[i++ % MAC.length]); m.position.set(-.06 + k * .04, .008, -.035 + row * .035); m.rotation.set(-.15, R(0, 3), 0); g.add(m); }
  return g;
}
function macaronTower() {
  const g = new THREE.Group(); stand(g, .1, .02);
  let y = .03, i = 0;
  for (let lv = 0; lv < 11; lv++) { const r = .1 - lv * .0085; const n = Math.max(3, Math.round(TAU * r / .034)); for (let k = 0; k < n; k++) { const a = k / n * TAU + lv * .3; const m = macaron(MAC[i++ % MAC.length]); m.position.set(Math.cos(a) * r, y, Math.sin(a) * r); m.rotation.set(0, -a, Math.PI / 2 - .25); m.rotateZ(0); g.add(m); } y += .034; }
  const mtop = macaron(MAC[0]); mtop.position.y = y; g.add(mtop);
  return g;
}
function tart() {
  const g = new THREE.Group();
  const shell = new THREE.LatheGeometry([new THREE.Vector2(0, 0), new THREE.Vector2(.03, 0), new THREE.Vector2(.034, .004), new THREE.Vector2(.035, .017), new THREE.Vector2(.031, .018), new THREE.Vector2(.0305, .008), new THREE.Vector2(0, .008)], 72);
  const p = shell.attributes.position; for (let i = 0; i < p.count; i++) { const x = p.getX(i), z = p.getZ(i); if (Math.hypot(x, z) > .028) { const a = Math.atan2(z, x), k = 1 + .05 * Math.abs(Math.cos(a * 12)); p.setX(i, x * k); p.setZ(i, z * k); } } shell.computeVertexNormals();
  add(g, shell, sponge(0xd8a464));
  add(g, new THREE.CylinderGeometry(.03, .03, .008, 48), cream(0xf6dc95, { cc: .4 }), 0, .015, 0);
  scatter(g, raspGeo, mat.raspberry, [[.012, .024, .006, 0, 0, 0, .9], [-.012, .024, .008, 0, 1, 0, .9], [0, .024, -.013, 0, 2, 0, .9]]);
  scatter(g, berryGeo, mat.blueberry, [[.0, .023, .006], [-.006, .023, -.004], [.012, .023, -.01]]);
  add(g, new THREE.PlaneGeometry(.012, .006), mat.leaf, .004, .027, -.002, { rx: -1.2, cast: false });
  return g;
}
function tartPlatter() { const g = new THREE.Group(); plate(g, .17); [[0, 0], [.07, .02], [-.07, .02], [.035, .07], [-.035, .07], [.035, -.06], [-.035, -.06]].forEach(([x, z]) => { const t = tart(); t.position.set(x, .007, z); t.rotation.y = R(0, 3); g.add(t); }); return g; }
function dessertCup(kind = 0) {
  // her cups (photos cups-1/2): layered, whipped-cream swirl, lotus biscuit / oreo / chocolate on top
  const g = new THREE.Group(); const r = .024;
  const L = [[[0xb07a45, .014], [0xf3e6cc, .022], [0xc48a4a, .01]], [[0x2a1b17, .014], [0xf8f4ee, .022], [0x2a1b17, .008]], [[0x4a2a1a, .016], [0x7a4a2e, .024], [0xf8f1e6, .006]]][kind % 3];
  let y = .003;
  L.forEach(([c, h], i) => { add(g, G(`dcL${h}`, () => new THREE.CylinderGeometry(r - .0015, r - .0018, h, 32)), c === 0xb07a45 || c === 0x2a1b17 || c === 0x4a2a1a ? sponge(c) : cream(c, { cc: c === 0xc48a4a ? .6 : 0 }), 0, y + h / 2, 0); y += h; });
  add(g, G("dcCup", () => new THREE.CylinderGeometry(r, r * .9, .075, 32, 1, true)), plasticM(), 0, .0375, 0, { cast: false });
  const top = [0xf1e2c6, 0xfffdf8, 0x4a2618][kind % 3];
  add(g, rosetteGeo(1.35), kind % 3 === 2 ? mat.ganache : cream(top, { r: .55, sheen: .5 }), 0, y, 0, { ry: R(0, 6) });
  if (kind % 3 === 0) add(g, G("lotusG", () => RBOX(.024, .017, .0035, .0015)), memo("lotusM", () => M({ color: 0xb8763a, roughness: .7 })), .004, y + .022, 0, { rz: .25, ry: R(-.5, .5) });
  else if (kind % 3 === 1) add(g, G("oreoG", () => new THREE.CylinderGeometry(.011, .011, .004, 24)), memo("oreoM", () => M({ color: 0x1e1412, roughness: .75 })), .003, y + .02, 0, { rx: Math.PI / 2 - .3, ry: R(-.5, .5) });
  else add(g, G("cocoaG", () => new THREE.SphereGeometry(.006, 12, 10)), mat.gold, 0, y + .022, 0);
  return g;
}
function cupsTray(n = 12) { const g = new THREE.Group(); const rows = Math.ceil(n / 3), w = .18, d = rows * .056 + .015; openBox(g, w, d, .03); for (let i = 0; i < n; i++) { const c = dessertCup(Math.floor(i / 3)); c.position.set(-.056 + (i % 3) * .056, .004, -d / 2 + .036 + Math.floor(i / 3) * .056); g.add(c); } return g; }

const PUFF = [ // [glaze, topping, kind]
  [0xeee6dc, 0x2a1d17, "specks"],   // עוגיות ושמנת
  [0xdcd6d0, 0xbab3ac, "shreds"],   // קוקוס ושוקולד לבן
  [0xf1e9dc, 0xd8a65e, "nuts"],     // שוקולד לבן ואגוזים
  [0xd9a55e, 0xe7bf80, "crumble"],  // לוטוס
  [0x5a2e16, 0xe6c58f, "nuts"],     // שוקולד ואגוזים
  [0xc9c58c, 0x8fa548, "nuts"],     // פיסטוק
  [0xeba3b4, 0, "sprinkles"]        // פטל
];
const puffGeo = (() => { const g = new THREE.SphereGeometry(.02, 28, 20); g.scale(1, .78, 1); const p = g.attributes.position; for (let i = 0; i < p.count; i++) { if (p.getY(i) < -.008) p.setY(i, -.008 - (p.getY(i) + .008) * .15); } jitter(g, .0011, 180, 5); return jitter(g, .0014, 70, 9); })();
const glazeGeo = (() => { const g = new THREE.SphereGeometry(.0222, 36, 16, 0, TAU, 0, 1.38); g.scale(1, .82, 1); return jitter(g, .0006, 60, 4); })();
function puff(i) {
  const g = new THREE.Group(); const [gl, tp, kind] = PUFF[i % PUFF.length];
  add(g, puffGeo, sponge(0xd29a5c), 0, .008, 0, { ry: R(0, 6) });
  add(g, glazeGeo, memo("glaze" + gl, () => M({ color: gl, roughness: kind === "crumble" ? .7 : .25, clearcoat: kind === "crumble" ? 0 : .9, clearcoatRoughness: .1 })), 0, .008, 0, { ry: R(0, 6) });
  const L = [], n = { specks: 40, shreds: 26, nuts: 16, crumble: 34, sprinkles: 22 }[kind];
  for (let k = 0; k < n; k++) { const a = R(0, TAU), rr = Math.sqrt(rnd()) * .014; L.push([Math.cos(a) * rr, .0245 - rr * rr * 18, Math.sin(a) * rr, R(0, 3), R(0, 3), R(0, 3), kind === "nuts" ? R(.8, 1.5) : R(.6, 1.2)]); }
  if (kind === "sprinkles") { [0xff5a7a, 0x4fb3e8, 0xffd23f, 0x7ad36b, 0xffffff].forEach((c, j) => scatter(g, memo("sprG", () => new THREE.CapsuleGeometry(.0007, .0035, 2, 4)), memo("spr" + c, () => M({ color: c, roughness: .35 })), L.filter((_, k) => k % 5 === j))); }
  else {
    const geo = kind === "specks" ? memo("speckG", () => new THREE.BoxGeometry(.0012, .0006, .0012)) : kind === "shreds" ? memo("shredG", () => new THREE.BoxGeometry(.004, .0007, .0009)) : kind === "crumble" ? memo("crumbG2", () => new THREE.DodecahedronGeometry(.0018, 0)) : memo("nutG", () => jitter(new THREE.DodecahedronGeometry(.0024, 0), .0004, 400));
    scatter(g, geo, memo("tp" + tp, () => M({ color: tp, roughness: .65 })), L);
  }
  return g;
}
function puffBox(cols, rows, idOff = 0, sty = 0) {
  // her real boxes: big = white card box with clear lid + newspaper liner + brown satin ribbon + logo sticker;
  //                small = all-clear box, newspaper liner, pale-yellow ribbon with a big bow
  const big = cols * rows > 12;
  const g = new THREE.Group(); const w = cols * .046 + .02, d = rows * .046 + .02, h = .068;
  const flav = big ? [0, 1, 2, 3, 4, 5] : [6, 4, 5];
  if (big) {
    const card = memo("whiteCard", () => M({ color: 0xfbfaf7, roughness: .7 }));
    add(g, BOX(w + .008, .004, d + .008), card, 0, .002, 0);
    const wh = .032; [[0, d / 2 + .002, w + .008, .004], [0, -d / 2 - .002, w + .008, .004]].forEach(([x, z, a, b]) => add(g, BOX(a, wh, b), card, x, wh / 2, z));
    [[w / 2 + .002, 0], [-w / 2 - .002, 0]].forEach(([x, z]) => add(g, BOX(.004, wh, d), card, x, wh / 2, z));
  } else add(g, BOX(w + .004, .003, d + .004), mat.acetate, 0, .0015, 0, { cast: false });
  add(g, new THREE.PlaneGeometry(w - .004, d - .004), memo("newsM", () => M({ map: newsprint, roughness: .9, polygonOffset: true, polygonOffsetFactor: -1 })), 0, .0058, 0, { rx: -Math.PI / 2, cast: false });
  let i = 0; for (let r = 0; r < rows; r++) for (let c = 0; c < cols; c++) { const pf = puff(big ? flav[c % 6] : flav[r % 3]); pf.position.set(-w / 2 + .033 + c * .046 + R(-.003, .003), .004, -d / 2 + .033 + r * .046 + R(-.003, .003)); pf.scale.setScalar(R(.92, 1.06)); g.add(pf); i++; }
  add(g, BOX(w + .006, h, d + .006), mat.acetate, 0, h / 2 + .001, 0, { cast: false });
  const eg = new THREE.LineSegments(new THREE.EdgesGeometry(BOX(w + .006, h, d + .006)), memo("edgeM", () => new THREE.LineBasicMaterial({ color: 0xffffff, transparent: true, opacity: .55 }))); eg.position.y = h / 2 + .001; g.add(eg);
  const rib = big ? satin(0x7a4a2a) : satin(0xf3e7a4);
  const rx = big ? w * .02 : 0, rz = big ? d * .12 : 0;
  add(g, BOX(.0085, .0012, d + .01), rib, rx, h + .002, 0); add(g, BOX(w + .01, .0012, .0085), rib, 0, h + .0022, rz);
  add(g, BOX(.0085, h, .0012), rib, rx, h / 2, d / 2 + .0045); add(g, BOX(.0012, h, .0085), rib, w / 2 + .0045, h / 2, rz);
  satinBow(g, rib, rx, h + .006, rz, 0, big ? 1 : 1.5).rotation.x = -1.2;
  if (big) add(g, new THREE.CircleGeometry(.016, 32), memo("stickM", () => M({ map: stickerTex, roughness: .4, clearcoat: .6 })), w / 2 - .03, h + .0025, d / 2 - .03, { rx: -Math.PI / 2, cast: false });
  return g;
}
function cupcakeTray(kind) {
  const g = new THREE.Group(); add(g, RBOX(.21, .008, .15, .003), mat.gold, 0, .004, 0);
  const many = kind === 3;
  const cols = [[0xfff8f2, 0xe8a6b4, "cherry"], [0x6e4030, 0x7b2d42, "choc"], [0xf7dcd6, 0xc9d7b0, "sprinkle"]];
  for (let i = 0; i < 6; i++) { const c = many ? cols[i % 3] : cols[kind - 1]; const k = many ? [0xf7dcd6, 0xb8a2d4, 0xc9e3d6, 0xfbe7a6][i % 4] : c[0]; const cc = cupcake(k, c[1], c[2]); cc.position.set(-.068 + (i % 3) * .068, .008, -.035 + Math.floor(i / 3) * .07); g.add(cc); }
  return g;
}

/* photo-topped sheet cake (gan cake): her real photo becomes the edible print */
const loader = new THREE.TextureLoader();
const thumb = s => s.replace("images/", "images/thumbs/");
const mini = s => s.replace("images/", "images/mini/"); // 480px copies: the 3D only needs small textures (fast on phones)
const imgCache = {};
function loadImg(src) {
  if (!imgCache[src]) imgCache[src] = new Promise(res => { const im = new Image(); im.onload = () => res(im); im.onerror = () => res(null); im.src = src; });
  return imgCache[src];
}
function sheetCake(p, w, d, colA = 0xf08fb0, colB = 0x6fd36a) {
  // her gan cakes: white box, thick rosette border (two colours like the real one), white inner frame, edible print in the middle
  const g = new THREE.Group(); const h = .05;
  const card = memo("whiteCard", () => M({ color: 0xfbfaf7, roughness: .7 }));
  add(g, BOX(w + .04, .004, d + .04), card, 0, .002, 0);
  [[0, (d + .04) / 2], [0, -(d + .04) / 2]].forEach(([x, z]) => add(g, BOX(w + .044, .03, .004), card, x, .015, z));
  [[(w + .04) / 2, 0], [-(w + .04) / 2, 0]].forEach(([x, z]) => add(g, BOX(.004, .03, d + .04), card, x, .015, z));
  add(g, jitter(RBOX(w, h, d, .006, 3), .0002, 90), cream(0xfffcf7, { r: .55 }), 0, .004 + h / 2, 0);
  const top = .004 + h;
  const iw = w * .52, id = d * .56;
  const photoMat = M({ color: 0xffffff, roughness: .38, clearcoat: .35, map: blankTex });
  add(g, new THREE.PlaneGeometry(iw, id), photoMat, 0, top + .0015, 0, { rx: -Math.PI / 2, cast: false });
  const src = p && (p.gallery?.[0] || p.img);
  if (src) loadImg(mini(src)).then(im => { if (!im) return; const c = document.createElement("canvas"); c.width = 512; c.height = Math.round(512 * id / iw); const x = c.getContext("2d"); const sc = Math.max(c.width / (im.width * .5), c.height / (im.height * .42)); const sw = c.width / sc, sh = c.height / sc; x.drawImage(im, (im.width - sw) / 2, (im.height - sh) / 2, sw, sh, 0, 0, c.width, c.height); const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = ANISO; photoMat.map = t; });
  const rect = (W, D, step) => { const pts = []; const per = [[-W / 2, -D / 2, W / 2, -D / 2], [W / 2, -D / 2, W / 2, D / 2], [W / 2, D / 2, -W / 2, D / 2], [-W / 2, D / 2, -W / 2, -D / 2]]; per.forEach(([x0, z0, x1, z1]) => { const n = Math.max(1, Math.round(Math.hypot(x1 - x0, z1 - z0) / step)); for (let i = 0; i < n; i++) pts.push([x0 + (x1 - x0) * i / n, z0 + (z1 - z0) * i / n]); }); return pts; };
  // inner white frame of small shells
  shellPath(g, rect(iw + .014, id + .014, .016), top + .001, cream(0xffffff), .75);
  // thick rosette field: left half colour A, right half colour B
  const ros = rosetteGeo(1.35);
  const LA = [], LB = [];
  for (let ring = 0; ring < 3; ring++) {
    const W2 = w - .02 - ring * .028, D2 = d - .02 - ring * .028; if (W2 < iw + .02 || D2 < id + .02) break;
    rect(W2, D2, .027).forEach(([x, z]) => (x < 0 ? LA : LB).push([x, top - .002, z, 0, R(0, 6), 0, R(.9, 1.1)]));
  }
  scatter(g, ros, cream(colA, { r: .5, sheen: .6 }), LA); scatter(g, ros, cream(colB, { r: .5, sheen: .6 }), LB);
  const pl = []; for (let i = 0; i < 30; i++) { const side = rnd() < .5; const x = (side ? -1 : 1) * R(iw / 2 + .015, w / 2 - .01), z = R(-d / 2 + .01, d / 2 - .01); pl.push([x, top + .014, z, 0, 0, 0, 1.2]); }
  scatter(g, pearlGeo, mat.pearl, pl);
  return g;
}


/* ================= 1:1 models of her real products, built from the photos she sent ================= */
/** a material whose map is a crop of one of her real photos (crop = [x0,y0,x1,y1] as fractions) */
function photoMat(src, crop = [0, 0, 1, 1], o = {}) {
  return memo("ph|" + src + crop.join() + (o.r ?? "") + (o.cc ?? ""), () => {
    const m = M({ color: 0xffffff, roughness: o.r ?? .42, clearcoat: o.cc ?? .25, clearcoatRoughness: .25, map: blankTex });
    loadImg(mini(src)).then(im => im || loadImg(thumb(src))).then(im => { // 480px copy is plenty for a 3D texture (≈4× smaller download)
      if (!im) return;
      const sx = im.width * crop[0], sy = im.height * crop[1], sw = im.width * (crop[2] - crop[0]), sh = im.height * (crop[3] - crop[1]);
      const c = document.createElement("canvas"); c.width = Math.round(sw); c.height = Math.round(sh);
      c.getContext("2d").drawImage(im, sx, sy, sw, sh, 0, 0, c.width, c.height);
      const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = ANISO; m.map = t;
    });
    return m;
  });
}
const cardM = () => memo("whiteCard", () => M({ color: 0xfbfaf7, roughness: .7 }));
const G = (k, fn) => memo("geo|" + k, fn); // shared geometry → optimize() can instance it
/** her white bakery box, lid off: base + low walls (+ optional liner) */
function openBox(g, w, d, wallH = .032, liner = null) {
  const card = cardM();
  add(g, G(`obB${w}${d}`, () => BOX(w, .004, d)), card, 0, .002, 0);
  [d / 2, -d / 2].forEach(z => add(g, G(`obW${w}${wallH}`, () => BOX(w + .004, wallH, .004)), card, 0, wallH / 2, z));
  [w / 2, -w / 2].forEach(x => add(g, G(`obS${d}${wallH}`, () => BOX(.004, wallH, d)), card, x, wallH / 2, 0));
  if (liner) add(g, G(`obL${w}${d}`, () => new THREE.PlaneGeometry(w - .006, d - .006)), liner, 0, .0045, 0, { rx: -Math.PI / 2, cast: false });
}
const plasticM = () => memo("plasticM", () => M({ color: 0xffffff, roughness: .06, transparent: true, opacity: .1, depthWrite: false, side: THREE.DoubleSide, clearcoat: 1 }));
function clearLid(g, w, d, h, y0 = .001) {
  add(g, G(`lid${w}${h}${d}`, () => BOX(w, h, d)), plasticM(), 0, y0 + h / 2, 0, { cast: false });
  const eg = new THREE.LineSegments(G(`lidE${w}${h}${d}`, () => new THREE.EdgesGeometry(BOX(w, h, d))), memo("edgeM", () => new THREE.LineBasicMaterial({ color: 0xffffff, transparent: true, opacity: .55 })));
  eg.position.y = y0 + h / 2; g.add(eg);
}
function ribbonCross(g, w, d, h, rib, bowK = 1.2, diag = 0) {
  const r = new THREE.Group(); r.rotation.y = diag; g.add(r);
  add(r, BOX(.0085, .0012, d + .012), rib, 0, h + .002, 0); add(r, BOX(w + .012, .0012, .0085), rib, 0, h + .0022, 0);
  add(r, BOX(.0085, h, .0012), rib, 0, h / 2, d / 2 + .005); add(r, BOX(.0085, h, .0012), rib, 0, h / 2, -d / 2 - .005);
  add(r, BOX(.0012, h, .0085), rib, w / 2 + .005, h / 2, 0); add(r, BOX(.0012, h, .0085), rib, -w / 2 - .005, h / 2, 0);
  satinBow(r, rib, 0, h + .006, 0, 0, bowK).rotation.x = -1.2;
}
/** sprinkles for a whole box in one draw call per colour */
function confetti(g, spots, cols, n, rad, yTop, size = 1) {
  const L = cols.map(() => []);
  spots.forEach(([x, z, y], s) => { for (let k = 0; k < n; k++) { const a = R(0, TAU), rr = Math.sqrt(rnd()) * rad; L[(k + s) % cols.length].push([x + Math.cos(a) * rr, (y ?? yTop) - rr * rr * 30, z + Math.sin(a) * rr, R(0, 3), R(0, 3), R(0, 3), R(.7, 1.3) * size]); } });
  const geo = G("confG", () => new THREE.BoxGeometry(.0042, .0016, .0026));
  cols.forEach((c, i) => L[i].length && scatter(g, geo, memo("conf" + c, () => M({ color: c, roughness: .4, clearcoat: .3 })), L[i]));
}

/* p1 — chocolate sheet cake in a foil tray, sprinkles laid in squares (her photo choc-1 is the real top) */
function chocTray() {
  const g = new THREE.Group(); const w = .3, d = .225, h = .042;
  const foil = memo("foilM", () => M({ color: 0xd4d6d9, metalness: 1, roughness: .34, roughnessMap: tex.brushed, side: THREE.DoubleSide }));
  const wall = G("trayWall", () => { const s = new THREE.CylinderGeometry(Math.SQRT1_2, Math.SQRT1_2 * .9, 1, 4, 1, true); s.rotateY(Math.PI / 4); s.scale(w, h, d); return s; });
  add(g, wall, foil, 0, h / 2, 0);
  add(g, BOX(w * .9, .002, d * .9), foil, 0, .001, 0);
  [[0, d / 2 + .002, w + .006, .004], [0, -d / 2 - .002, w + .006, .004]].forEach(([x, z, a, b]) => add(g, new THREE.CylinderGeometry(.0028, .0028, a, 8), foil, x, h, z, { rz: Math.PI / 2 }));
  [[w / 2 + .002, 0], [-w / 2 - .002, 0]].forEach(([x, z]) => add(g, new THREE.CylinderGeometry(.0028, .0028, d + .006, 8), foil, x, h, z, { rx: Math.PI / 2 }));
  add(g, BOX(w * .96, h - .008, d * .96), sponge(0x3a2016), 0, (h - .008) / 2 + .002, 0);
  add(g, new THREE.PlaneGeometry(w * .965, d * .965), photoMat("images/choc-1.jpg", [.035, .05, .965, .95], { r: .22, cc: .9 }), 0, h - .005, 0, { rx: -Math.PI / 2, cast: false });
  return g;
}

/* p2 — cheesecake bar: crumb base, white cheese layer, crumble top, in a clear deli tray with a red ribbon */
function cheeseBar() {
  const g = new THREE.Group(); const w = .2, d = .082;
  add(g, BOX(w + .02, .004, d + .02), memo("trayBlack", () => M({ color: 0x1b1b1d, roughness: .3, clearcoat: .6 })), 0, .002, 0);
  add(g, jitter(RBOX(w, .01, d, .003), .0006, 120), sponge(0xc28d52), 0, .009, 0);
  add(g, jitter(RBOX(w, .036, d, .004), .0003, 90), cream(0xfbf6ea, { r: .7 }), 0, .032, 0);
  add(g, jitter(RBOX(w, .006, d, .003), .001, 140, 3), sponge(0xd9a75f), 0, .052, 0);
  const L = []; for (let i = 0; i < 160; i++) L.push([R(-w / 2 + .004, w / 2 - .004), .056 + R(0, .003), R(-d / 2 + .004, d / 2 - .004), R(0, 3), R(0, 3), R(0, 3), R(.6, 1.4)]);
  scatter(g, G("crumbG", () => new THREE.DodecahedronGeometry(.0035, 0)), sponge(0xe0b26c), L);
  clearLid(g, w + .02, d + .02, .066);
  const rib = satin(0xc8102e);
  const r = new THREE.Group(); r.rotation.y = .45; g.add(r);
  add(r, BOX(.009, .0012, .14), rib, 0, .069, 0); satinBow(r, rib, 0, .072, 0, 0, 1.3).rotation.x = -1.2;
  return g;
}

/* blue watercolour heart topper with her word on it (as on the baked cheesecake) */
function heartTopper(word) {
  const t = memo("ht|" + word, () => canvasTex(256, 256, (c, w) => {
    c.save(); c.translate(128, 136); c.scale(1, -1); const s = heartShape(100); c.beginPath(); s.getPoints(60).forEach((p, i) => i ? c.lineTo(p.x, p.y) : c.moveTo(p.x, p.y)); c.restore();
    const gr = c.createLinearGradient(0, 30, 0, 240); gr.addColorStop(0, "#2f78d0"); gr.addColorStop(.6, "#1a52a8"); gr.addColorStop(1, "#4b94e0"); c.fillStyle = gr; c.fill();
    c.fillStyle = "#fff"; c.font = "500 52px 'Assistant', sans-serif"; c.textAlign = "center"; c.direction = "rtl"; c.fillText(word, 128, 140);
  }));
  return new THREE.Mesh(G("htG", () => new THREE.PlaneGeometry(.072, .072)), memo("htM|" + word, () => M({ map: t, transparent: true, alphaTest: .5, roughness: .35, side: THREE.DoubleSide })));
}
/* bakedCheese — square baked cheesecake: white piped sides, edible print, blue hearts, cream puffs with heart toppers */
function bakedCheeseCake() {
  const g = new THREE.Group(); const w = .24, d = .2, h = .05, y0 = .006;
  openBox(g, w + .07, d + .07, .03);
  add(g, jitter(RBOX(w, h, d, .008), .0004, 90), cream(0xfdfaf4, { r: .6, sheen: .5 }), 0, y0 + h / 2, 0);
  const top = y0 + h;
  const rect = (W, D, step) => { const pts = []; [[-W / 2, -D / 2, W / 2, -D / 2], [W / 2, -D / 2, W / 2, D / 2], [W / 2, D / 2, -W / 2, D / 2], [-W / 2, D / 2, -W / 2, -D / 2]].forEach(([x0, z0, x1, z1]) => { const n = Math.max(1, Math.round(Math.hypot(x1 - x0, z1 - z0) / step)); for (let i = 0; i < n; i++) pts.push([x0 + (x1 - x0) * i / n, z0 + (z1 - z0) * i / n]); }); return pts; };
  const ic = cream(0xffffff, { r: .55, sheen: .5 });
  scatter(g, rosetteGeo(1.5), ic, rect(w - .014, d - .014, .02).map(([x, z]) => [x, top - .002, z, 0, R(0, 6), 0, R(.95, 1.1)]));
  scatter(g, rosetteGeo(1.6), ic, rect(w + .006, d + .006, .021).map(([x, z]) => [x, y0, z, 0, R(0, 6), 0, 1]));
  // the edible print (cropped from her photo) and the cluster of blue fondant hearts beside it
  add(g, new THREE.PlaneGeometry(.11, .1), photoMat("images/bakedcheese-1.jpg", [.27, .295, .705, .52], { r: .35, cc: .4 }), .005, top + .0015, -.01, { rx: -Math.PI / 2, cast: false });
  const blue = memo("fondBlue", () => M({ color: 0x1d4fa6, roughness: .3, clearcoat: .7 }));
  const hg = G("hrtG", () => { const e = new THREE.ExtrudeGeometry(heartShape(.01), { depth: .003, bevelEnabled: true, bevelThickness: .0012, bevelSize: .0012, bevelSegments: 2, curveSegments: 20 }); e.rotateX(-Math.PI / 2); return e; });
  [[-.07, -.03, 1], [-.075, -.005, 1.1], [-.07, .02, 1.3], [-.06, .045, 1.7], [-.03, .05, 1.2], [-.005, .055, 1], [.02, .052, .9], [.04, .05, .8], [-.065, -.05, .8]].forEach(([x, z, s]) => add(g, hg, blue, x, top + .002, z, { s, ry: R(-.4, .4) }));
  // cream puffs along the back and right edge, each carrying a word heart
  const words = ["מסור", "רגיש", "מצחיק", "דואג", "טוב לב", "נדיב", "אכפתי"];
  const spots = [[-.085, -.075], [-.035, -.075], [.015, -.075], [.075, -.075], [.085, -.03], [.085, .015], [.085, .06]];
  spots.forEach(([x, z], i) => {
    const pf = new THREE.Group(); pf.position.set(x, top, z); g.add(pf);
    add(pf, puffGeo, sponge(0xcf8f45), 0, .013, 0, { s: 1.5, ry: R(0, 6) });
    const t = heartTopper(words[i]); t.position.set(0, .058, .006); t.rotation.set(-.45, x > .07 && z > -.06 ? -.5 : 0, 0); pf.add(t);
  });
  return g;
}

/* p5 — the tall circus cake with Dumbo: the front is her real photo wrapped on the cake, the rest is built */
function dumboCake() {
  const g = new THREE.Group(); const r = .1, h = .2, y0 = .006;
  add(g, G("wBoardR", () => new THREE.CylinderGeometry(.14, .14, .006, 72)), whiteBoard, 0, .003, 0);
  const side = memo("circusSide", () => canvasTex(1024, 512, (c, w, hh) => {
    c.fillStyle = "#fbfaf8"; c.fillRect(0, 0, w, hh); c.fillStyle = "#d3112a"; const n = 18;
    for (let i = 0; i < n; i++) { const x = i / n * w, top = hh * (.34 + (i % 3) * .05); c.beginPath(); c.moveTo(x + 6, hh); c.lineTo(x + w / n / 2, top); c.lineTo(x + w / n - 6, hh); c.fill(); }
    [["#f2d23a", 120, 120], ["#2f86d6", 380, 90], ["#d3112a", 620, 140], ["#f2d23a", 860, 100]].forEach(([col, x, y]) => { c.fillStyle = col; c.beginPath(); for (let k = 0; k < 10; k++) { const a = -Math.PI / 2 + k * Math.PI / 5, rr = k % 2 ? 14 : 34; c.lineTo(x + Math.cos(a) * rr, y + Math.sin(a) * rr); } c.fill(); });
  }));
  const ic = cream(0xfdfcf9, { r: .6, sheen: .4 });
  add(g, G("dumboBack", () => new THREE.CylinderGeometry(r, r, h, 64, 1, true, Math.PI / 2, Math.PI)), memo("circusSideM", () => M({ map: side, roughness: .62, sheen: .4, sheenColor: new THREE.Color(0xffffff) })), 0, y0 + h / 2, 0);
  // front half: u follows the projected width (x = sin θ) so the photo lands where it was taken
  const front = G("dumboFront", () => { const c = new THREE.CylinderGeometry(r, r, h, 64, 1, true, -Math.PI / 2, Math.PI); const p = c.attributes.position, uv = c.attributes.uv; for (let i = 0; i < p.count; i++) uv.setX(i, .5 + .5 * (p.getX(i) / r)); return c; });
  add(g, front, photoMat("images/theme-5.jpg", [.205, .465, .852, .94], { r: .6, cc: 0 }), 0, y0 + h / 2, 0);
  add(g, jitter(new THREE.CylinderGeometry(r + .001, r + .001, .008, 72, 1), .0009, 120), ic, 0, y0 + h, 0);
  const top = y0 + h + .004;
  // circus tent topper
  const stripes = memo("tentTex", () => canvasTex(512, 64, (c, w, hh) => { for (let i = 0; i < 16; i++) { c.fillStyle = i % 2 ? "#fbfaf6" : "#d3112a"; c.fillRect(i * w / 16, 0, w / 16, hh); } }));
  const tentM = memo("tentM", () => M({ map: stripes, roughness: .5, side: THREE.DoubleSide }));
  const tent = new THREE.Group(); tent.position.set(0, top, -.035); g.add(tent);
  add(tent, new THREE.CylinderGeometry(.055, .055, .065, 48, 1, true), tentM, 0, .0325, 0);
  add(tent, new THREE.ConeGeometry(.062, .055, 48, 1, true), tentM, 0, .065 + .0275, 0);
  add(tent, new THREE.TorusGeometry(.061, .0035, 8, 48), memo("tentRim", () => M({ color: 0xf2c230, roughness: .4 })), 0, .066, 0, { rx: Math.PI / 2 });
  add(tent, new THREE.CylinderGeometry(.0012, .0012, .03, 6), mat.stem, 0, .135, 0);
  const flag = new THREE.Shape(); flag.moveTo(0, 0); flag.lineTo(.024, -.006); flag.lineTo(0, -.013);
  add(tent, new THREE.ShapeGeometry(flag), memo("flagM", () => M({ color: 0x5aa9e6, roughness: .5, side: THREE.DoubleSide })), .001, .15, 0, { cast: false });
  // big blue "1"
  const oneT = memo("oneTex", () => canvasTex(256, 256, (c) => { c.fillStyle = "#3c9ad8"; c.font = "800 230px 'Assistant', sans-serif"; c.textAlign = "center"; c.textBaseline = "middle"; c.fillText("1", 128, 138); }));
  const oneM = memo("oneM", () => M({ map: oneT, transparent: true, alphaTest: .5, roughness: .45, clearcoat: .3, side: THREE.DoubleSide }));
  for (let k = 0; k < 7; k++) add(g, G("oneG", () => new THREE.PlaneGeometry(.09, .09)), oneM, 0, top + .042, .05 + k * .0016, { cast: k === 0 });
  // rings on sticks
  const stick = memo("stickM", () => M({ color: 0xf6f4ef, roughness: .5 }));
  [[0xe8e43a, -.12, .1, -.02], [0xd3112a, .085, .12, -.04], [0x2f86d6, .13, .085, .0]].forEach(([c, x, y, z]) => {
    add(g, G("ringG", () => { const t = new THREE.TorusGeometry(.034, .0075, 10, 48); t.scale(1, 1, .35); return t; }), memo("ringM" + c, () => M({ color: c, roughness: .5 })), x, top + y, z, { ry: x < 0 ? .35 : -.3 });
    add(g, G("stickG", () => new THREE.CylinderGeometry(.0018, .0018, .12, 6)), stick, x * .55, top + y * .45, z, { rz: x < 0 ? .7 : -.6 });
  });
  // glitter, gold and blue balls
  const glitter = memo("glitterRed", () => M({ color: 0x9c0d1c, roughness: .5, metalness: .55, clearcoat: .4 }));
  const goldB = memo("goldBall", () => M({ color: 0xd8b26a, metalness: 1, roughness: .2 }));
  const blueB = memo("blueBall", () => M({ color: 0x3d9fd8, roughness: .35, clearcoat: .6 }));
  [[glitter, -.075, .028, .02, .026], [glitter, -.055, .03, -.025, .02], [goldB, -.045, .02, .05, .018], [blueB, -.05, .026, -.005, .022],
   [goldB, .06, .026, .02, .023], [glitter, .045, .016, .045, .015], [blueB, .065, .016, .055, .014], [glitter, .085, .02, .02, .018], [goldB, .055, .014, .07, .013]]
    .forEach(([m, x, y, z, s]) => add(g, G("ballG", () => new THREE.SphereGeometry(1, 24, 16)), m, x, top + y, z, { s }));
  return g;
}

/* muffins: one cupcake core (liner, dome, swirl) + toppings added per box */
function muffinCore(g, x, z, cupC, creamC, k = 1, swirlG = "swirl") {
  const c = cupcake(creamC, cupC, "none"); c.position.set(x, .004, z); c.scale.setScalar(k); c.rotation.y = R(0, 6); g.add(c);
}
/* c1 — muffins: dark cups, white whipped cream, candy bits (photo muffins-1) */
function muffinBox(rows = 4, cols = 5) {
  const g = new THREE.Group(); const sp = .056, w = cols * sp + .02, d = rows * sp + .02;
  openBox(g, w, d, .03);
  const spots = [];
  for (let r = 0; r < rows; r++) for (let c = 0; c < cols; c++) { const x = -w / 2 + .038 + c * sp, z = -d / 2 + .038 + r * sp; muffinCore(g, x, z, 0x231916, 0xfffdf8, 1.05); spots.push([x, z, .086]); }
  confetti(g, spots, [0xff8a2a, 0xffd23f, 0xff5a8a, 0x8fd16a, 0xffffff, 0x9b6ad6], 18, .02, .086, 1.4);
  return g;
}
/* c2 — mini muffins: pink cups, pastel rosette tops in rows (photo minimuffins-1) */
function miniMuffins() {
  const g = new THREE.Group(); const rows = 5, cols = 4, sp = .044, w = cols * sp + .02, d = rows * sp + .02;
  add(g, BOX(w, .004, d), cardM(), 0, .002, 0);
  const tops = [0xf2ea6a, 0xf8c98e, 0xf6b3c6, 0xc9a2e6, 0xf4ee86, 0x8fded0];
  for (let r = 0; r < rows; r++) for (let c = 0; c < cols; c++) muffinCore(g, -w / 2 + .032 + c * sp, -d / 2 + .032 + r * sp, 0xeab7bf, tops[r % tops.length], .78);
  return g;
}
/* c3 — designed muffin tray: 12 in a white box, pink swirls, gold & fondant toppers (photo muffintray-1) */
function muffinTray() {
  const g = new THREE.Group(); const rows = 3, cols = 4, sp = .06, w = cols * sp + .03, d = rows * sp + .03;
  openBox(g, w, d, .035);
  const gold = memo("topGold", () => M({ color: 0xf0cd85, metalness: .45, roughness: .35, clearcoat: .6 }));
  const fond = memo("topPink", () => M({ color: 0xf5d1d6, roughness: .45, clearcoat: .3 }));
  let i = 0;
  for (let r = 0; r < rows; r++) for (let c = 0; c < cols; c++) {
    const x = -w / 2 + .045 + c * sp, z = -d / 2 + .045 + r * sp; muffinCore(g, x, z, 0xc9995c, 0xf19ab5, 1.1);
    const tp = i++ % 3; const m = tp === 0 ? gold : fond;
    add(g, tp === 2 ? G("tpBow", () => { const t = new THREE.TorusGeometry(.008, .0035, 8, 20); t.scale(1.6, 1, .6); return t; }) : G("tpDisc", () => new THREE.CylinderGeometry(.014, .014, .003, 6)), m, x, .1, z, { rx: tp === 2 ? 0 : -1.1, ry: R(-.5, .5) });
  }
  return g;
}
/* malabi — 20 clear cups of white malabi + 2 chocolate tubs, in a white box (photo malabi-1) */
function malabiBox() {
  const g = new THREE.Group(); const w = .3, d = .21;
  openBox(g, w, d, .035);
  const cup = G("malCup", () => new THREE.CylinderGeometry(.021, .018, .042, 32, 1, true)), fill = G("malFill", () => new THREE.CylinderGeometry(.0198, .0178, .03, 32));
  const top = G("malTop", () => new THREE.CircleGeometry(.0198, 32));
  const malM = cream(0xfbf3e4, { r: .25, cc: .7 });
  for (let r = 0; r < 4; r++) for (let c = 0; c < 5; c++) {
    const x = -w / 2 + .03 + c * .046, z = -d / 2 + .03 + r * .05;
    add(g, cup, plasticM(), x, .025, z, { cast: false }); add(g, fill, malM, x, .019, z); add(g, top, malM, x, .0342, z, { rx: -Math.PI / 2, cast: false });
  }
  [-.05, .05].forEach(z => { add(g, G("tubG", () => new THREE.CylinderGeometry(.03, .028, .038, 40)), mat.darkChoc, w / 2 - .04, .023, z); add(g, G("tubLid", () => new THREE.CylinderGeometry(.031, .031, .004, 40)), plasticM(), w / 2 - .04, .044, z, { cast: false }); add(g, G("tubLbl", () => new THREE.PlaneGeometry(.018, .012)), mat.paper, w / 2 - .04, .0465, z, { rx: -Math.PI / 2, cast: false }); });
  return g;
}
/* brulee — 12 crème brûlées in gold foil cups on newsprint, half torched (photo brulee-1) */
function bruleeBox() {
  const g = new THREE.Group(); const w = .21, d = .27;
  openBox(g, w, d, .03, memo("newsM2", () => M({ map: newsprint, roughness: .9 })));
  const cupG = G("brCup", () => { const l = new THREE.LatheGeometry([new THREE.Vector2(0, 0), new THREE.Vector2(.026, 0), new THREE.Vector2(.03, .02), new THREE.Vector2(.0315, .021), new THREE.Vector2(.029, .019), new THREE.Vector2(0, .019)], 48); const p = l.attributes.position; for (let i = 0; i < p.count; i++) { const x = p.getX(i), z = p.getZ(i), a = Math.atan2(z, x), k = 1 + .03 * Math.cos(a * 30); p.setX(i, x * k); p.setZ(i, z * k); } l.computeVertexNormals(); return l; });
  const burnt = memo("brBurnt", () => canvasTex(256, 256, (c) => { c.fillStyle = "#e9b35a"; c.fillRect(0, 0, 256, 256); for (let i = 0; i < 60; i++) { c.fillStyle = `rgba(${R(70, 140)},${R(30, 60)},10,${R(.3, .8)})`; c.beginPath(); c.arc(R(0, 256), R(0, 256), R(4, 26), 0, TAU); c.fill(); } }));
  const custard = cream(0xf2dc86, { r: .3, cc: .6 }), torched = memo("brTorch", () => M({ map: burnt, roughness: .2, clearcoat: 1, clearcoatRoughness: .05 }));
  const disc = G("brTop", () => new THREE.CircleGeometry(.0292, 40));
  for (let r = 0; r < 4; r++) for (let c = 0; c < 3; c++) { const x = -w / 2 + .038 + c * .067, z = -d / 2 + .04 + r * .064; add(g, cupG, mat.gold, x, .004, z); add(g, disc, r < 2 ? custard : torched, x, .0237, z, { rx: -Math.PI / 2, cast: false }); }
  return g;
}
/* numcake — her number tarts (photos numcake-1..6): two digits of shortcrust piped with cream,
   topped with chocolates (300) or fresh fruit (350), in a white box on a "Happy Birthday" newspaper liner */
function numCake(kind = "choc") {
  const g = new THREE.Group(); const w = .46, d = .34;
  openBox(g, w, d, .03, memo("newsM2", () => M({ map: newsprint, roughness: .9 })));
  const DIG = { // centre-lines of each digit (x right, y up), digit ~ .29 tall
    "1": [[[.0, -.145], [.0, .145]], [[.0, .145], [-.055, .1]]],
    "0": [Array.from({ length: 25 }, (_, i) => { const a = i / 24 * TAU; return [Math.sin(a) * .075, Math.cos(a) * .135]; })],
    "7": [[[-.075, .14], [.075, .14]], [[.075, .14], [-.025, -.145]]]
  };
  const pts = (digit, ox) => { const out = []; DIG[digit].forEach(line => { for (let k = 0; k < line.length - 1; k++) { const [a, b] = [line[k], line[k + 1]]; const n = Math.max(1, Math.round(Math.hypot(b[0] - a[0], b[1] - a[1]) / .022)); for (let t = 0; t <= n; t++) out.push([ox + a[0] + (b[0] - a[0]) * t / n, -(a[1] + (b[1] - a[1]) * t / n)]); } }); return out; };
  const P0 = [...pts(kind === "choc" ? "1" : "1", -.1), ...pts(kind === "choc" ? "7" : "0", .1)];
  const crust = memo("numCrust", () => M({ color: 0xd8a462, roughness: .78 }));
  const creamM = cream(0xfffaf1, { sheen: .5 });
  scatter(g, G("numBase", () => new THREE.CylinderGeometry(.04, .04, .014, 20)), crust, P0.map(([x, z]) => [x, .012, z]));
  scatter(g, G("numBase2", () => new THREE.CylinderGeometry(.038, .038, .01, 20)), crust, P0.map(([x, z]) => [x, .042, z]));
  const dol = G("numDol", () => { const s = new THREE.SphereGeometry(.013, 12, 8); s.scale(1, .85, 1); return s; });
  const L = [], L2 = []; P0.forEach(([x, z], i) => { [-1, 0, 1].forEach(s => L.push([x + s * .022, .029, z + (i % 2) * .008])); [-1, 1].forEach(s => L2.push([x + s * .02 + R(-.004, .004), .054, z + R(-.006, .006), 0, 0, 0, R(.8, 1.05)])); });
  scatter(g, dol, creamM, L); scatter(g, dol, creamM, L2);
  const top = []; P0.forEach(([x, z]) => { top.push([x - .016, z]); top.push([x + .016, z]); }); const y = .062;
  if (kind === "fruit") {
    const straw = memo("strawM", () => M({ color: 0xc8202c, roughness: .35, clearcoat: .5 }));
    const kiwi = memo("kiwiM", () => M({ color: 0x7fae2e, roughness: .4, clearcoat: .4 }));
    const orange = memo("orangeM", () => M({ color: 0xf29a1c, roughness: .4, clearcoat: .4 }));
    const grape = memo("grapeM", () => M({ color: 0x4a1830, roughness: .25, clearcoat: .8 }));
    const sg = G("strawG", () => { const c = new THREE.ConeGeometry(.012, .026, 12); return c; });
    const discG = G("fruitDisc", () => new THREE.CylinderGeometry(.015, .015, .004, 18));
    const halfG = G("fruitHalf", () => new THREE.CylinderGeometry(.016, .016, .005, 18, 1, false, 0, Math.PI));
    const ball = G("grapeG", () => new THREE.SphereGeometry(.008, 12, 10));
    const A = [[], [], [], []];
    top.forEach(([x, z], i) => { const t = i % 4, jx = R(-.012, .012), jz = R(-.01, .01);
      if (t === 0) A[0].push([x + jx, y + .006, z + jz, R(.3, 1.1), R(0, 6), 0]);
      if (t === 1) A[1].push([x + jx, y + .004, z + jz, -1.1, 0, R(-.4, .4)]);
      if (t === 2) A[2].push([x + jx, y + .006, z + jz, -1.0, R(0, 6), 0]);
      if (t === 3) { A[3].push([x + jx, y + .004, z + jz]); A[3].push([x + jx + .01, y + .004, z + jz - .006]); }
      if (i % 3 === 0) A[0].push([x - jx, y + .004, z - jz, R(.3, 1.1), R(0, 6), 0]); });
    scatter(g, sg, straw, A[0]); scatter(g, discG, kiwi, A[1]); scatter(g, halfG, orange, A[2]); scatter(g, ball, grape, A[3]);
  } else {
    const dark = memo("chocDark", () => M({ color: 0x3b1f12, roughness: .4, clearcoat: .3 }));
    const milk = memo("chocMilk", () => M({ color: 0x7a4628, roughness: .45 }));
    const white = memo("chocWhite", () => M({ color: 0xf3ead8, roughness: .5 }));
    const wafer = memo("wafer", () => M({ color: 0xd9a65c, roughness: .7 }));
    const bar = G("chocBar", () => new THREE.BoxGeometry(.03, .008, .016));
    const ball = G("chocBall", () => new THREE.SphereGeometry(.0095, 14, 10));
    const roll = G("waferRoll", () => new THREE.CylinderGeometry(.005, .005, .04, 10));
    const A = [[], [], [], [], []];
    top.forEach(([x, z], i) => { const t = i % 5, jx = R(-.012, .012), jz = R(-.01, .01);
      if (t === 0) A[0].push([x + jx, y + .01, z + jz, R(-.6, .6), R(0, 6), R(-.6, .6)]);
      if (t === 1) A[1].push([x + jx, y + .006, z + jz]);
      if (t === 2) A[2].push([x + jx, y + .008, z + jz, 0, R(0, 6), Math.PI / 2 + R(-.3, .3)]);
      if (t === 3) A[3].push([x + jx, y + .01, z + jz, R(-.5, .5), R(0, 6), R(-.5, .5)]);
      if (t === 4) A[4].push([x + jx, y + .006, z + jz]); });
    scatter(g, bar, dark, A[0]); scatter(g, ball, mat.gold, A[1]); scatter(g, roll, wafer, A[2]); scatter(g, bar, milk, A[3]); scatter(g, ball, white, A[4]);
    P0.forEach(([x, z], i) => { if (i % 6 !== 3) return; const m = macaron(MAC[(i / 6 | 0) % 4]); m.position.set(x + R(-.01, .01), y + .016, z); m.rotation.set(R(-.5, -.2), R(0, 6), R(-.3, .3)); g.add(m); });
  }
  return g;
}
/* themeCake (photo theme-1): round cake, rows of piped rosettes in ombré (cream → caramel → chocolate), white top with chocolate writing */
function themeCakeModel() {
  const g = new THREE.Group(); const r = .12, h = .15;
  add(g, new THREE.CylinderGeometry(.16, .16, .008, 48), memo("boardWhite", () => M({ color: 0xf4f1ec, roughness: .5 })), 0, .004, 0);
  add(g, new THREE.CylinderGeometry(r - .004, r - .004, h, 48), cream(0xf3e6d6), 0, .008 + h / 2, 0);
  const ros = G("rosette", () => { // piped swirl: a spiral tube that winds inward and up
    const pts = []; for (let i = 0; i <= 60; i++) { const t = i / 60, a = t * TAU * 2.2, rr = .014 * (1 - t * .8); pts.push(new THREE.Vector3(Math.cos(a) * rr, Math.sin(a) * rr, t * .009)); }
    return new THREE.TubeGeometry(new THREE.CatmullRomCurve3(pts), 60, .0055, 8, false); });
  const cols = [0x7a4a2e, 0x9c6a45, 0xc29470, 0xe2c6a8, 0xfbf3ea];
  cols.forEach((c, row) => { const y = .008 + .016 + row * .03, n = 30, L = []; for (let i = 0; i < n; i++) { const a = (i + row * .5) / n * TAU; L.push([Math.sin(a) * (r + .002), y, Math.cos(a) * (r + .002), 0, a, 0]); } scatter(g, ros, cream(c, { sheen: .5 }), L); });
  { const n = 26, L = []; for (let i = 0; i < n; i++) { const a = i / n * TAU; L.push([Math.sin(a) * (r - .012), .008 + h + .001, Math.cos(a) * (r - .012), -Math.PI / 2, 0, a]); } scatter(g, ros, cream(0xfffbf4, { sheen: .5 }), L); }
  const txt = memo("themeTopTex", () => canvasTex(512, 512, (x, w, hh) => { x.fillStyle = "#fffbf4"; x.fillRect(0, 0, w, hh); x.fillStyle = "#3a170c"; x.textAlign = "center"; x.direction = "rtl"; x.font = "700 170px 'Frank Ruhl Libre', serif"; x.fillText("22", w / 2, 210); x.font = "700 82px 'Frank Ruhl Libre', serif"; x.fillText("מזל טוב", w / 2, 315); x.fillText("אהוב שלנו", w / 2, 405); }));
  add(g, new THREE.CircleGeometry(r - .02, 48), M({ map: txt, roughness: .7, envMapIntensity: .3 }), 0, .008 + h + .0012, 0, { rx: -Math.PI / 2, cast: false });
  return g;
}
/* tray boxes of her assorted sweets (photos box-1 / bday-2) */
function sweetsBits(g, w, d, y, opts) {
  const nx = opts.nx, nz = opts.nz, sx = w / nx, sz = d / nz, skip = opts.skip || (() => false); let k = 0;
  const donutG = G("miniDonut", () => new THREE.TorusGeometry(.012, .007, 10, 20));
  const puffG = G("miniPuff", () => { const s = new THREE.SphereGeometry(.016, 14, 10); s.scale(1, .75, 1); return s; });
  const cupG = G("miniCup", () => new THREE.CylinderGeometry(.016, .013, .016, 18));
  const meringG = G("meringue", () => new THREE.ConeGeometry(.012, .022, 12));
  const glazes = [0xe58aa5, 0x5a2e16, 0xf2d7a6, 0xd06a8a];
  for (let i = 0; i < nx; i++) for (let j = 0; j < nz; j++) {
    const x = -w / 2 + sx * (i + .5), z = -d / 2 + sz * (j + .5); if (skip(x, z)) continue; const t = (k++ + i) % opts.kinds.length, kind = opts.kinds[t];
    if (kind === "mac") { const m = macaron(MAC[(i + j) % 6]); m.position.set(x, y + .002, z); m.rotation.x = -.35; g.add(m); }
    if (kind === "donut") { add(g, donutG, memo("dough", () => M({ color: 0xc98a4e, roughness: .6 })), x, y + .007, z, { rx: Math.PI / 2 }); add(g, donutG, cream(glazes[(i * 3 + j) % 4], { r: .3 }), x, y + .01, z, { rx: Math.PI / 2, s: 1.02 }); }
    if (kind === "puff") { add(g, puffG, memo("puffDough", () => M({ color: 0xd9a462, roughness: .7 })), x, y + .012, z); add(g, G("puffCap", () => { const s = new THREE.SphereGeometry(.0165, 14, 8, 0, TAU, 0, Math.PI / 2.6); s.scale(1, .75, 1); return s; }), cream([0x5a2e16, 0xf3ead8, 0xe8a6b4][(i + j) % 3], { r: .3 }), x, y + .013, z); }
    if (kind === "brulee") { add(g, cupG, memo("bruleeCup", () => M({ color: 0xf7f3ec, roughness: .4 })), x, y + .008, z); add(g, G("bruleeTop", () => new THREE.CircleGeometry(.0145, 20)), memo("bruleeTopM", () => M({ color: 0xc98432, roughness: .25, clearcoat: .8 })), x, y + .0165, z, { rx: -Math.PI / 2, cast: false }); }
    if (kind === "choc") add(g, G("chocCube", () => RBOX(.026, .016, .026, .004, 2)), memo("chocCubeM", () => M({ color: 0x4a2414, roughness: .35, clearcoat: .4 })), x, y + .008, z, { ry: R(-.3, .3) });
    if (kind === "mer") add(g, meringG, cream([0xfff7f2, 0xf6c9d6][(i + j) % 2]), x, y + .011, z);
  }
}
function plaque(text, sub, w, d, bg, ink, frame) {
  const g = new THREE.Group();
  const tex = canvasTex(512, Math.round(512 * d / w), (x, cw, ch) => { x.fillStyle = bg; x.fillRect(0, 0, cw, ch); if (frame) { x.strokeStyle = frame; x.lineWidth = 16; x.strokeRect(14, 14, cw - 28, ch - 28); } x.fillStyle = ink; x.textAlign = "center"; x.direction = "rtl"; let fs = 120; x.font = `700 ${fs}px 'Frank Ruhl Libre', serif`; while (x.measureText(text).width > cw - 70) { fs -= 6; x.font = `700 ${fs}px 'Frank Ruhl Libre', serif`; } x.fillText(text, cw / 2, sub ? ch * .5 : ch * .5 + fs * .35); if (sub) { x.font = "600 64px 'Frank Ruhl Libre', serif"; x.fillText(sub, cw / 2, ch * .5 + 80); } });
  add(g, RBOX(w, .01, d, .004, 2), memo("plaqueBase" + bg, () => M({ color: new THREE.Color(bg), roughness: .4 })), 0, .005, 0);
  add(g, new THREE.PlaneGeometry(w - .004, d - .004), M({ map: tex, roughness: .4, clearcoat: .3 }), 0, .0105, 0, { rx: -Math.PI / 2, cast: false });
  return g;
}
function boxDesignedModel() { // kraft box, assorted mini sweets, chocolate plaque with a gold frame
  const g = new THREE.Group(); const w = .42, d = .3;
  const kraft = memo("kraftM", () => M({ color: 0xa8774a, roughness: .85 }));
  add(g, BOX(w, .004, d), kraft, 0, .002, 0);
  [d / 2, -d / 2].forEach(z => add(g, BOX(w + .004, .045, .004), kraft, 0, .0225, z)); [w / 2, -w / 2].forEach(x => add(g, BOX(.004, .045, d), kraft, x, .0225, 0));
  sweetsBits(g, w - .02, d - .02, .004, { nx: 11, nz: 8, kinds: ["donut", "puff", "mac", "brulee", "choc", "puff", "mac"], skip: (x, z) => Math.abs(x) < .1 && z < .02 && z > -.12 });
  const p = plaque("חג שמח", "תודה", .19, .1, "#4a2414", "#f1d39a", "#c9a046"); p.position.set(0, .03, -.05); p.rotation.x = -.25; g.add(p);
  return g;
}
function boxBirthdayModel() { // white box, round pink name disc, chocolate number, macarons, meringues, donuts
  const g = new THREE.Group(); const w = .3, d = .42;
  openBox(g, w, d, .045);
  sweetsBits(g, w - .02, d - .02, .004, { nx: 7, nz: 10, kinds: ["mac", "mer", "donut", "choc", "mer", "donut"], skip: (x, z) => Math.hypot(x - .03, z + .06) < .09 || (x < -.02 && z > .05 && z < .17) });
  const disc = new THREE.Group(); disc.position.set(.03, .03, -.06); disc.rotation.x = -.2; g.add(disc);
  add(disc, new THREE.CylinderGeometry(.085, .085, .012, 48), memo("discGold", () => M({ color: 0xc9a046, metalness: .8, roughness: .3 })), 0, .006, 0);
  const t = canvasTex(512, 512, (x, cw, ch) => { x.fillStyle = "#ef8f7e"; x.beginPath(); x.arc(256, 256, 256, 0, TAU); x.fill(); x.strokeStyle = "#fff5ec"; x.lineWidth = 14; x.strokeRect(150, 170, 212, 172); x.fillStyle = "#fff5ec"; x.textAlign = "center"; x.direction = "rtl"; x.font = "700 120px 'Frank Ruhl Libre', serif"; x.fillText("שם", 256, 300); });
  add(disc, new THREE.CircleGeometry(.08, 48), M({ map: t, roughness: .5 }), 0, .0125, 0, { rx: -Math.PI / 2, cast: false });
  const num = plaque("10", null, .1, .1, "#5a2e16", "#e3c389", null); num.position.set(-.07, .016, .11); num.rotation.x = -.2; g.add(num);
  return g;
}
function cookiesTray() { // foil tray: walnut crinkle cookies (cookies-2) and rows of coloured coconut balls (cookies-1)
  const g = new THREE.Group(); const w = .42, d = .3;
  const foil = memo("foilM", () => M({ color: 0xd6d8dc, metalness: .85, roughness: .32 }));
  add(g, BOX(w, .004, d), foil, 0, .002, 0);
  [d / 2, -d / 2].forEach(z => add(g, BOX(w + .02, .04, .004), foil, 0, .02, z, { rx: z > 0 ? .25 : -.25 })); [w / 2, -w / 2].forEach(x => add(g, BOX(.004, .04, d + .02), foil, x, .02, 0, { rz: x > 0 ? -.25 : .25 }));
  const ck = G("crinkle", () => { const s = new THREE.SphereGeometry(.022, 16, 10); s.scale(1, .55, 1); return s; });
  const wal = G("walnut", () => { const s = new THREE.SphereGeometry(.011, 10, 8); s.scale(1, .5, .8); return s; });
  const A = [], B = []; for (let i = 0; i < 5; i++) for (let j = 0; j < 6; j++) { const x = -w / 2 + .03 + i * .042, z = -d / 2 + .028 + j * .048; A.push([x, .013, z, 0, R(0, 6), 0, R(.9, 1.05)]); B.push([x, .024, z, 0, R(0, 6), 0]); }
  scatter(g, ck, cream(0xf2ece4, { r: .9 }), A); scatter(g, wal, memo("walnutM", () => M({ color: 0x8a5a2e, roughness: .8 })), B);
  const ball = G("cocoBall", () => new THREE.SphereGeometry(.014, 14, 10)); const cc = [0xe8527a, 0xf2d21c, 0x5cb83c, 0x3d7fd6];
  cc.forEach((c, row) => { const L = []; for (let i = 0; i < 6; i++) for (let k = 0; k < 2; k++) L.push([.02 + i * .031, .016, -d / 2 + .03 + (row * 2 + k) * .033]); scatter(g, ball, cream(c, { r: .95 }), L); });
  return g;
}
/* donuts16 — 16 pink-glazed donuts with chocolate drizzle on a dark liner (photo donuts-1) */
function donutsBox() {
  const g = new THREE.Group(); const w = .25, d = .25;
  openBox(g, w, d, .035, memo("donLiner", () => M({ roughness: .85, map: canvasTex(512, 512, (c, W) => { c.fillStyle = "#3a2a22"; c.fillRect(0, 0, W, W); c.fillStyle = "rgba(235,215,190,.55)"; c.font = "700 46px serif"; for (let y = 50; y < W; y += 70) for (let x = -40; x < W; x += 230) c.fillText(rnd() < .5 ? "Bon appétit" : "Délicieux", x + (y % 140 ? 60 : 0), y); }) })));
  const drizzle = memo("drizTex", () => canvasTex(512, 128, (c, W, H) => { c.fillStyle = "#f0a2b6"; c.fillRect(0, 0, W, H); c.strokeStyle = "#5a2e1c"; c.lineWidth = 5; c.beginPath(); for (let x = 0; x <= W; x += 12) c.lineTo(x, x / 12 % 2 ? H * .2 : H * .8); c.stroke(); }));
  const dough = G("donG", () => new THREE.TorusGeometry(.0185, .0092, 16, 40)), glaze = G("glzG", () => { const t = new THREE.TorusGeometry(.0185, .0099, 16, 40, TAU); t.scale(1, 1, .7); return t; });
  const glM = memo("donGlaze", () => M({ map: drizzle, roughness: .3, clearcoat: .8 }));
  for (let r = 0; r < 4; r++) for (let c = 0; c < 4; c++) { const x = -w / 2 + .038 + c * .058, z = -d / 2 + .038 + r * .058; add(g, dough, memo("donDough", () => M({ color: 0xd9a05a, roughness: .7 })), x, .0135, z, { rx: Math.PI / 2 }); add(g, glaze, glM, x, .0162, z, { rx: Math.PI / 2, ry: 0, rz: R(0, 6) }); }
  { const spots = []; for (let r = 0; r < 4; r++) for (let c = 0; c < 4; c++) { const x = -w / 2 + .038 + c * .058, z = -d / 2 + .038 + r * .058; for (let k = 0; k < 4; k++) { const a = k / 4 * TAU + R(0, 1); spots.push([x + Math.cos(a) * .0185, z + Math.sin(a) * .0185, .0262]); } } confetti(g, spots, [0xff5a7a, 0x4fb3e8, 0xffd23f, 0xffffff], 4, .006, .0262, .8); }
  return g;
}
/* brownies — brownie squares with sprinkles & nuts in a clear box, brown polka-dot ribbon (photo brownies-1) */
function browniesBox() {
  const g = new THREE.Group(); const n = 4, sp = .046, w = n * sp + .014, d = w, h = .062;
  add(g, BOX(w + .006, .004, d + .006), plasticM(), 0, .002, 0, { cast: false });
  const spots = [];
  for (let r = 0; r < n; r++) for (let c = 0; c < n; c++) { const x = -w / 2 + .03 + c * sp, z = -d / 2 + .03 + r * sp; add(g, G("brwG", () => jitter(RBOX(.043, .032, .043, .004), .0012, 90)), sponge(0x3a2216), x, .02, z, { ry: R(-.08, .08) }); spots.push([x, z, .037]); }
  confetti(g, spots, [0xff5a7a, 0x4fb3e8, 0xffd23f, 0x7ad36b, 0xd8a058, 0xc08a50], 22, .018, .037, 1.2);
  clearLid(g, w + .008, d + .008, h);
  const dots = memo("polkaTex", () => canvasTex(64, 64, (c) => { c.fillStyle = "#5b3420"; c.fillRect(0, 0, 64, 64); c.fillStyle = "#f3e6d0"; [[16, 16], [48, 48]].forEach(([x, y]) => { c.beginPath(); c.arc(x, y, 6, 0, TAU); c.fill(); }); }, { repeat: [1, 8] }));
  ribbonCross(g, w + .008, d + .008, h, memo("polkaRib", () => M({ map: dots, roughness: .4, sheen: 1, sheenColor: new THREE.Color(0xc89a7a), side: THREE.DoubleSide })), 1.5, .1);
  return g;
}

/* ================= product boxes: the "VHS wall" of the patisserie ================= */
function labelCanvas(p, im) {
  const c = document.createElement("canvas"); c.width = 640; c.height = 800; const x = c.getContext("2d");
  x.fillStyle = "#fbf4ec"; x.fillRect(0, 0, 640, 800);
  for (let i = 0; i < 1800; i++) { x.fillStyle = `rgba(120,80,60,${R(0, .03)})`; x.fillRect(R(0, 640), R(0, 800), 2, 2); }
  x.fillStyle = "#5C1F33"; x.fillRect(0, 0, 640, 92);
  x.fillStyle = "#e3c389"; x.font = "700 40px 'Frank Ruhl Libre', serif"; x.textAlign = "center"; x.direction = "rtl"; x.fillText("מתוקים של אושר", 320, 60);
  x.strokeStyle = "#c9a46a"; x.lineWidth = 3; x.strokeRect(22, 112, 596, 470);
  if (im) { const s = Math.max(586 / im.width, 460 / im.height); x.save(); x.beginPath(); x.rect(27, 117, 586, 460); x.clip(); const pos = (p.pos || "50% 50%").split(" ").map(v => parseFloat(v) / 100); x.drawImage(im, 27 + (586 - im.width * s) * pos[0], 117 + (460 - im.height * s) * pos[1], im.width * s, im.height * s); x.restore(); }
  else { const gr = x.createLinearGradient(0, 117, 0, 577); gr.addColorStop(0, "#f7dfe3"); gr.addColorStop(1, "#ecc7cf"); x.fillStyle = gr; x.fillRect(27, 117, 586, 460); x.fillStyle = "#7B2D42"; x.font = "italic 400 120px 'Cormorant Garamond', serif"; x.textAlign = "center"; x.fillText("O·S", 320, 380); x.font = "italic 400 34px 'Cormorant Garamond', serif"; x.fillText("Pâtisserie maison", 320, 440); }
  x.fillStyle = "#5C1F33"; x.textAlign = "center"; x.direction = "rtl";
  let fs = 46; x.font = `700 ${fs}px 'Frank Ruhl Libre', serif`; while (x.measureText(p.name).width > 580 && fs > 28) { fs -= 2; x.font = `700 ${fs}px 'Frank Ruhl Libre', serif`; }
  x.fillText(p.name, 320, 650);
  x.fillStyle = "#b8935a"; x.font = "700 40px 'Assistant', sans-serif"; x.fillText(PT(p, true), 320, 715);
  x.fillStyle = "#c9a46a"; x.fillRect(220, 750, 200, 2);
  return c;
}
function spineCanvas(p) {
  const c = document.createElement("canvas"); c.width = 160; c.height = 800; const x = c.getContext("2d");
  x.fillStyle = "#5C1F33"; x.fillRect(0, 0, 160, 800); x.fillStyle = "#c9a46a"; x.fillRect(0, 60, 160, 3); x.fillRect(0, 737, 160, 3);
  x.save(); x.translate(80, 400); x.rotate(-Math.PI / 2); x.fillStyle = "#f3dcb0"; x.font = "700 44px 'Frank Ruhl Libre', serif"; x.textAlign = "center"; x.direction = "rtl"; x.textBaseline = "middle"; x.fillText(p.name, 0, 0); x.restore();
  return c;
}
const boxSide = M({ color: 0x5C1F33, roughness: .45, clearcoat: .4 });
const boxTop = M({ color: 0xfbf4ec, roughness: .8 });
const BOXSTY = [
  { body: 0x5C1F33, rib: 0xd9b97f, shape: "box", w: .22, h: .2, d: .2 },
  { body: 0xeab3c1, rib: 0x7b2d42, shape: "round", w: .21, h: .2 },
  { body: 0xf4ead9, rib: 0xc4213e, shape: "box", w: .24, h: .16, d: .22 },
  { body: 0xb9c8a8, rib: 0xfbf4ec, shape: "round", w: .18, h: .26 },
  { body: 0x1f1a1c, rib: 0xe0b770, shape: "tall", w: .17, h: .29, d: .15 },
  { body: 0xd9b97f, rib: 0x5C1F33, shape: "flat", w: .3, h: .09, d: .22 },
  { body: 0xfbe8ec, rib: 0xb8607a, shape: "box", w: .2, h: .22, d: .2 },
  { body: 0x8c2f4a, rib: 0xfbe8ec, shape: "round", w: .2, h: .16 },
  { body: 0xf7f2ea, rib: 0x2c1a12, shape: "tall", w: .16, h: .25, d: .16 }
];
function productBox(p, n = 0) {
  const st = BOXSTY[n % BOXSTY.length];
  const body = memo("bx" + st.body, () => M({ color: st.body, roughness: .42, clearcoat: .35, clearcoatRoughness: .3, sheen: .2 }));
  const rib = memo("rb" + st.rib, () => M({ color: st.rib, roughness: .28, sheen: 1, sheenColor: new THREE.Color(st.rib).lerp(new THREE.Color(0xffffff), .5), metalness: st.rib === 0xd9b97f || st.rib === 0xe0b770 ? .6 : 0 }));
  const g = new THREE.Group(); let top, front, w = st.w;
  if (st.shape === "round") {
    const r = st.w / 2, h = st.h;
    add(g, memo("rb_" + r + h, () => new THREE.CylinderGeometry(r, r, h - .035, 64)), body, 0, (h - .035) / 2, 0);
    add(g, memo("rl_" + r, () => new THREE.CylinderGeometry(r + .006, r + .006, .04, 64)), body, 0, h - .02, 0);
    add(g, memo("rr_" + r, () => new THREE.CylinderGeometry(r + .0075, r + .0075, .016, 64, 1, true)), rib, 0, h - .022, 0);
    add(g, memo("rg_" + r, () => new THREE.TorusGeometry(r + .0062, .0015, 6, 64)), mat.gold, 0, h - .001, 0, { rx: Math.PI / 2 });
    top = h; front = r;
  } else {
    const d = st.d, h = st.h;
    add(g, RBOX(w, h - .03, d, .004, 2), body, 0, (h - .03) / 2, 0);
    add(g, RBOX(w + .008, .04, d + .008, .005, 2), body, 0, h - .02, 0);
    add(g, BOX(w + .01, .012, .028), rib, 0, h - .02, 0);
    add(g, BOX(.028, h - .005, d + .012), rib, 0, (h - .005) / 2, 0);
    add(g, BOX(w + .01, .0016, .002), mat.gold, 0, h - .041, d / 2 + .005);
    top = h; front = d / 2;
  }
  const bow = memo("bowB", () => { const b = new THREE.TorusGeometry(.026, .008, 10, 28); b.scale(1, .5, .6); return b; });
  add(g, bow, rib, -.026, top + .01, 0, { rx: -Math.PI / 2 + .35, rz: .35 }); add(g, bow, rib, .026, top + .01, 0, { rx: -Math.PI / 2 + .35, rz: -.35 });
  add(g, memo("knotB", () => new THREE.SphereGeometry(.01, 14, 10)), rib, 0, top + .008, 0);
  add(g, memo("tail", () => BOX(.014, .05, .002)), rib, -.012, top - .012, front + .004, { rz: .25 });
  // leaning label card with her real photo
  const card = memo("label" + p.id, () => {
    const m = M({ color: 0xe9e4de, roughness: .62, clearcoat: .2, clearcoatRoughness: .4 });
    const t = new THREE.CanvasTexture(labelCanvas(p, null)); t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = ANISO; m.map = t;
    const src = p.gallery?.[0] || p.img; if (src) loadImg(mini(src)).then(im => { if (im) { t.image = labelCanvas(p, im); t.needsUpdate = true; } });
    return m;
  });
  const cw = .15, ch = .1875;
  const c = new THREE.Group(); c.position.set(st.shape === "flat" ? 0 : (n % 2 ? .02 : -.02), 0, front + .03); c.rotation.x = -.16; c.rotation.y = (n % 2 ? -.08 : .08); g.add(c);
  add(c, memo("cardG", () => BOX(cw + .008, ch + .008, .003)), mat.gold, 0, ch / 2 + .004, -.002);
  add(c, memo("cardP", () => new THREE.PlaneGeometry(cw, ch)), card, 0, ch / 2 + .004, .0002, { cast: false });
  return g;
}

/* ================= the room ================= */
const W = 5.6, X0 = -2.8, X1 = 2.8, ZB = -6.2, ZF = 6.6, H = 3.4;
const shadowy = [];
function buildRoom() {
  const floor = add(world, new THREE.PlaneGeometry(W, ZF - ZB), mat.floor, 0, 0, (ZF + ZB) / 2, { rx: -Math.PI / 2, cast: false });
  add(world, new THREE.PlaneGeometry(W, ZF - ZB), mat.ceiling, 0, H, (ZF + ZB) / 2, { rx: Math.PI / 2, cast: false });
  // walls
  const WZ0 = 2.3, WZ1 = 6.1, WY0 = .95, WY1 = 3.05;
  const wpart = (z0, z1, y0, y1) => add(world, new THREE.PlaneGeometry(z1 - z0, y1 - y0), mat.plaster, X0, (y0 + y1) / 2, (z0 + z1) / 2, { ry: Math.PI / 2 });
  wpart(ZB, WZ0, 0, H); wpart(WZ1, ZF, 0, H); wpart(WZ0, WZ1, 0, WY0); wpart(WZ0, WZ1, WY1, H);
  add(world, new THREE.PlaneGeometry(ZF - ZB, H), mat.plaster, X1, H / 2, (ZF + ZB) / 2, { ry: -Math.PI / 2, cast: false });
  add(world, new THREE.PlaneGeometry(W, H), mat.plaster, 0, H / 2, ZB, { cast: false });
  // wainscoting: burgundy lacquer panels with raised frames + brass rail
  const wains = (x, z0, z1, side) => {
    const L = z1 - z0; add(world, BOX(.03, 1.02, L), mat.lacquer, x + side * .015, .51, (z0 + z1) / 2, { cast: false });
    const n = Math.max(1, Math.round(L / .9));
    for (let i = 0; i < n; i++) { const zc = z0 + (i + .5) * L / n; add(world, RBOX(.02, .62, L / n - .16, .006, 2), mat.lacquer2, x + side * .035, .5, zc, { cast: false }); }
    add(world, BOX(.05, .04, L), mat.brass, x + side * .03, 1.03, (z0 + z1) / 2, { cast: false });
    add(world, BOX(.04, .12, L), mat.lacquer, x + side * .02, .06, (z0 + z1) / 2, { cast: false });
  };
  wains(X0, 2.2, ZF, 1); wains(X0, ZB, -3.7, 1); wains(X1, 4.4, ZF, -1);
  // crown moulding
  const crown = (geo, x, z, ry) => add(world, geo, mat.trim, x, H - .07, z, { ry, cast: false });
  crown(BOX(.14, .14, ZF - ZB), X0 + .07, (ZF + ZB) / 2); crown(BOX(.14, .14, ZF - ZB), X1 - .07, (ZF + ZB) / 2); crown(BOX(W, .14, .14), 0, ZB + .07);
  add(world, BOX(.02, .02, ZF - ZB), mat.brass, X0 + .145, H - .14, (ZF + ZB) / 2, { cast: false }); add(world, BOX(.02, .02, ZF - ZB), mat.brass, X1 - .145, H - .14, (ZF + ZB) / 2, { cast: false });
  // ceiling coffers
  for (let z = ZB + 1.2; z < ZF - .5; z += 1.6) add(world, BOX(W - .4, .06, .08), mat.trim, 0, H - .03, z, { cast: false });
  add(world, BOX(.08, .06, ZF - ZB - .3), mat.trim, -1.2, H - .03, (ZF + ZB) / 2, { cast: false }); add(world, BOX(.08, .06, ZF - ZB - .3), mat.trim, 1.2, H - .03, (ZF + ZB) / 2, { cast: false });
}

/* pendant lamps along the aisle */
function pendant(z, mode) {
  const g = new THREE.Group(); g.position.set(0, H, z);
  add(g, new THREE.CylinderGeometry(.006, .006, .75, 8), mat.brassDark, 0, -.375, 0, { cast: false });
  add(g, new THREE.CylinderGeometry(.05, .05, .03, 24), mat.brass, 0, -.01, 0, { cast: false });
  const dome = memo("dome", () => new THREE.SphereGeometry(.24, 48, 18, 0, TAU, 0, Math.PI / 2 - .05));
  add(g, dome, mat.brass, 0, -.77, 0, { cast: false }); add(g, dome, mat.domeIn, 0, -.77, 0, { cast: false });
  add(g, memo("bulb", () => new THREE.SphereGeometry(.055, 20, 14)), mat.bulb, 0, -.83, 0, { cast: false });
  if (mode) {
    const s = new THREE.SpotLight(0xffd9ac, 30, 8, 1.05, .75, 2); s.position.set(0, -.84, 0); s.target.position.set(0, -3, 0); g.add(s, s.target);
    if (mode === 2) { s.castShadow = true; s.shadow.mapSize.setScalar(1024); s.shadow.bias = -.0004; s.shadow.normalBias = .02; s.shadow.radius = 4; }
  }
  world.add(g);
}

/* ---------- refrigerated cake vitrine (left) ---------- */
const clickables = [];
function register(obj, id) { const p = P(id); if (!p) { console.warn("shop: unknown product id", id); return obj; } obj.userData.pid = id; clickables.push(obj); return obj; }
function tentCard(p) {
  const c = memo("tent" + p.id, () => canvasTex(512, 256, (x, w, h) => {
    x.fillStyle = "#fffaf3"; x.fillRect(0, 0, w, h); x.strokeStyle = "#c9a46a"; x.lineWidth = 6; x.strokeRect(10, 10, w - 20, h - 20); x.lineWidth = 1.5; x.strokeRect(22, 22, w - 44, h - 44);
    x.fillStyle = "#5C1F33"; x.textAlign = "center"; x.direction = "rtl"; let fs = 46; x.font = `700 ${fs}px 'Frank Ruhl Libre', serif`; while (x.measureText(p.name).width > w - 70 && fs > 26) { fs -= 2; x.font = `700 ${fs}px 'Frank Ruhl Libre', serif`; }
    x.fillText(p.name, w / 2, 112); x.fillStyle = "#b8935a"; x.font = "700 50px 'Assistant', sans-serif"; x.fillText(PT(p), w / 2, 190);
  }));
  const g = new THREE.Group(); const m = memo("tentM" + p.id, () => M({ map: c, roughness: .6 }));
  add(g, new THREE.PlaneGeometry(.19, .095), m, 0, .045, 0, { rx: -.35, cast: false });
  add(g, new THREE.PlaneGeometry(.19, .095), mat.paper, 0, .045, -.034, { rx: .35, ry: Math.PI, cast: false });
  return g;
}
function vitrine() {
  const g = new THREE.Group(); world.add(g);
  const z0 = -3.5, z1 = 2.1, L = z1 - z0, zc = (z0 + z1) / 2;
  const xb = -2.72, xf = -1.78, top = .84;
  // base: fluted lacquer front + brass kick + marble ledge
  add(g, BOX(xf - xb, top, L), mat.lacquer, (xb + xf) / 2, top / 2, zc);
  const flute = new THREE.CylinderGeometry(.0125, .0125, top - .2, 14, 1, false, 0, Math.PI);
  const nF = Math.floor(L / .027); const im = new THREE.InstancedMesh(flute, mat.lacquer2, nF); const d = new THREE.Object3D();
  for (let i = 0; i < nF; i++) { d.position.set(xf, .1 + (top - .2) / 2 + .02, z0 + .02 + i * .027); d.rotation.set(0, 0, 0); d.updateMatrix(); im.setMatrixAt(i, d.matrix); } im.receiveShadow = true; g.add(im);
  add(g, BOX(.012, .1, L), mat.brass, xf + .006, .05, zc);
  add(g, BOX(.04, .025, L + .02), mat.brass, xf + .01, top - .06, zc);
  const ledge = add(g, BOX(.2, .035, L + .04), mat.marble, xf + .06, top + .0175, zc);
  // inside deck (white marble) and rear staff wall (steel)
  add(g, BOX(xf - xb - .1, .02, L - .04), mat.steel, (xb + xf) / 2 - .05, top + .01, zc); add(g, new THREE.PlaneGeometry(xf - xb - .2, L - .1), mat.doilyDark, (xb + xf) / 2 - .05, top + .0205, zc, { rx: -Math.PI / 2, cast: false });
  add(g, BOX(.03, .6, L), mat.steel, xb + .015, top + .3, zc);
  // curved front glass + flat top glass + side glass
  const gR = .56, gcx = xf - .4, gcy = top + .02;
  const arc = new THREE.CylinderGeometry(gR, gR, L - .02, 64, 1, true, Math.PI / 2 - 1.2, 1.25);
  arc.rotateX(-Math.PI / 2); // axis along z; profile x=cos(a), y=sin(a)
  const glassA = add(g, arc, mat.glass, gcx, gcy, zc, { cast: false });
  const topY = gcy + gR * Math.sin(1.2), topX = gcx + gR * Math.cos(1.2);
  add(g, BOX(topX - xb, .008, L - .02), mat.glass, (xb + topX) / 2, topY, zc, { cast: false });
  const prof = new THREE.Shape(); prof.moveTo(xb, top + .02); for (let i = 0; i <= 20; i++) { const a = -.05 + (1.25) * (i / 20); prof.lineTo(gcx + gR * Math.cos(a), gcy + gR * Math.sin(a)); } prof.lineTo(xb, topY); prof.closePath();
  const side = new THREE.ShapeGeometry(prof); add(g, side, mat.glass, 0, 0, z0 + .01, { cast: false }); add(g, side, mat.glass, 0, 0, z1 - .01, { cast: false });
  // frame: brass top rail + chrome posts + LED canopy
  add(g, BOX(topX - xb + .02, .03, L), mat.brass, (xb + topX) / 2, topY + .02, zc);
  add(g, BOX(.012, .008, L - .1), mat.led, xb + .32, topY - .012, zc, { cast: false }); add(g, BOX(.012, .008, L - .1), mat.led, xb + .12, topY - .012, zc, { cast: false });
  [z0 + .01, z1 - .01].forEach(z => add(g, BOX(xf - xb + .02, .02, .02), mat.brass, (xb + xf) / 2, topY + .01, z));
  const rl = new THREE.RectAreaLight(0xffe9d2, 1.3, L - .2, .3); rl.position.set(xb + .3, topY - .02, zc); rl.lookAt(xb + .3, 0, zc); g.add(rl);
  // glass mid shelf (set back)
  const shelfY = top + .3;
  add(g, BOX(.36, .012, L - .1), mat.glassEdge, xb + .24, shelfY, zc, { cast: false });
  add(g, BOX(.006, .004, L - .1), memo("ledDim", () => new THREE.MeshBasicMaterial({ color: 0x9c8f80 })), xb + .41, shelfY - .01, zc, { cast: false });
  // contents on the deck: [builder, id, z]
  const deckY = top + .02, cx = xb + .48;
  const items = [[themeCakeModel, "themeCake", 1.55], [boxDesignedModel, "boxDesigned", .65], [heartCake, "heart", -.3], [() => frenoy(true), "frenoy", -1.2], [boxBirthdayModel, "boxBirthday", -2.08], [cookiesTray, "cookies", -2.95]];
  items.forEach(([fn, id, z]) => { const o = fn(); o.position.set(cx, deckY, z); o.rotation.y = Math.PI / 2 - .25; g.add(o); register(o, id); const p = P(id); if (p) { const t = tentCard(p); t.position.set(xf - .14, deckY, z); t.rotation.y = Math.PI / 2; g.add(t); } });
  // mid shelf: dessert cups and macarons
  [[() => muffinBox(3, 4), "c1", 1.5], [() => cupsTray(9), "p10", .95], [miniMuffins, "c2", .42], [muffinTray, "c3", -.15], [bruleeBox, "brulee", -.75], [browniesBox, "brownies", -1.35], [malabiBox, "malabi", -1.95], [donutsBox, "donuts16", -2.65]]
    .forEach(([fn, id, z]) => { const o = fn(); o.position.set(xb + .22, shelfY + .006, z); o.rotation.y = Math.PI / 2; g.add(o); register(o, id); });
  // brass sign on top
  const sign = canvasTex(1024, 128, (x, w, h) => { x.fillStyle = "#1e1e21"; x.fillRect(0, 0, w, h); x.fillStyle = "#e3c389"; x.font = "700 64px 'Frank Ruhl Libre', serif"; x.textAlign = "center"; x.direction = "rtl"; x.fillText("ויטרינת העוגות", w / 2, 86); });
  add(g, BOX(.012, .1, .8), [mat.brass, mat.brass, mat.brass, mat.brass, mat.brass, mat.brass], xf - .02, topY + .09, zc);
  add(g, new THREE.PlaneGeometry(.8, .1), M({ map: sign, roughness: .4 }), xf - .009, topY + .09, zc, { ry: Math.PI / 2, cast: false });
  return g;
}

/* ---------- glass-door fridges (right) ---------- */
function fridge(zc, fill) {
  const g = new THREE.Group(); world.add(g);
  const w = 1.18, dd = .76, h = 2.12, x0 = X1 - dd - .02, x1 = X1 - .02, xc = (x0 + x1) / 2;
  const t = .05, base = .16;
  const enamel = memo("fridgeEnamel", () => M({ color: 0x55514d, roughness: .5, clearcoat: .2 }));
  const chrome = memo("chrome", () => M({ color: 0xb9b9bc, metalness: .6, roughness: .22 }));
  // cabinet shell (brushed steel outside) + white enamel liner inside
  add(g, BOX(dd, t, w), mat.blackSteel, xc, h - t / 2, zc);
  add(g, BOX(dd, h, t), mat.blackSteel, xc, h / 2, zc - w / 2 + t / 2); add(g, BOX(dd, h, t), mat.blackSteel, xc, h / 2, zc + w / 2 - t / 2);
  add(g, BOX(dd - .06, h - base - .26, .004), enamel, xc + .03, base + (h - base - .26) / 2, zc - w / 2 + t + .002, { cast: false });
  add(g, BOX(dd - .06, h - base - .26, .004), enamel, xc + .03, base + (h - base - .26) / 2, zc + w / 2 - t - .002, { cast: false });
  add(g, BOX(.01, h - base - .26, w - .1), enamel, x1 - .03, base + (h - base - .26) / 2, zc, { cast: false });
  add(g, BOX(dd - .06, .01, w - .1), enamel, xc + .03, base + .005, zc, { cast: false }); // cabinet floor
  // plinth: steel kick plate with vent slots and levelling feet
  const matteBlack = memo("matteBlack", () => M({ color: 0x0e0e0f, roughness: .7, metalness: 0 }));
  add(g, BOX(dd - .02, base, w - .02), matteBlack, xc + .01, base / 2, zc);
  add(g, BOX(.006, base - .03, w - .08), matteBlack, x0 + .003, base / 2, zc); // black kick plate (was brushed steel)
  const slot = memo("ventSlot", () => BOX(.004, .012, .16)); const L = [];
  for (let r = 0; r < 3; r++) for (let c = 0; c < 5; c++) L.push([x0 - .0035, .045 + r * .033, zc - .4 + c * .2, 0, 0, 0, 1]);
  scatter(g, slot, memo("ventM", () => M({ color: 0x2a2a2c, roughness: .35, metalness: .6 })), L);
  [[-1, -1], [-1, 1], [1, -1], [1, 1]].forEach(([a, b]) => add(g, new THREE.CylinderGeometry(.02, .024, .03, 12), chrome, xc + a * (dd / 2 - .06), .015, zc + b * (w / 2 - .06)));
  // header with backlit brand
  const head = memo("fridgeHead", () => canvasTex(1024, 192, (x, W2, H2) => { const gr = x.createLinearGradient(0, 0, 0, H2); gr.addColorStop(0, "#141416"); gr.addColorStop(1, "#26262a"); x.fillStyle = gr; x.fillRect(0, 0, W2, H2); x.fillStyle = "#f6d9a8"; x.font = "700 104px 'Frank Ruhl Libre', serif"; x.textAlign = "center"; x.direction = "rtl"; x.fillText("מתוקים של אושר", W2 / 2, 118); x.font = "italic 34px 'Cormorant Garamond', serif"; x.fillStyle = "#d9b97f"; x.fillText("fresh · daily · kosher", W2 / 2, 160); }));
  add(g, BOX(.06, .22, w), mat.blackSteel, x0 - .01, h - .11, zc);
  add(g, new THREE.PlaneGeometry(w - .06, .2), memo("fridgeHeadM", () => new THREE.MeshStandardMaterial({ map: head, emissive: 0xffffff, emissiveMap: head, emissiveIntensity: .9 })), x0 - .044, h - .11, zc, { ry: -Math.PI / 2, cast: false });
  // thin glass shelves on chrome brackets, chrome front trim with a price rail
  const shelfYs = [.5, .86, 1.22, 1.58];
  const shelfGlass = memo("shelfGlass", () => M({ color: 0xcfe0da, roughness: .05, transparent: true, opacity: .34, depthWrite: false, clearcoat: 1 }));
  shelfYs.forEach(y => {
    add(g, BOX(dd - .14, .008, w - .12), shelfGlass, xc + .03, y, zc, { cast: false });
    add(g, BOX(.012, .016, w - .12), chrome, x0 + .09, y - .002, zc);
    [-1, 1].forEach(sd => add(g, BOX(dd - .14, .012, .01), chrome, xc + .03, y - .008, zc + sd * (w / 2 - .065)));
  });
  // soft LED columns behind the door frame (light the products, not the glass)
  add(g, BOX(.008, h - .5, .014), mat.ledCool, x0 + .055, h / 2, zc - w / 2 + .075, { cast: false }); add(g, BOX(.008, h - .5, .014), mat.ledCool, x0 + .055, h / 2, zc + w / 2 - .075, { cast: false });
  // glass door with slim black frame + full-height steel bar handle
  const door = new THREE.Group(); door.position.set(x0 - .012, 0, zc); g.add(door);
  const dg = add(door, BOX(.01, h - base - .26, w - .1), mat.glass, 0, base + (h - base - .26) / 2 + .01, 0); dg.userData.forceShadow = true; // keeps harsh window sun out of the cabinet
  [-1, 1].forEach(sd => add(door, BOX(.03, h - base - .24, .032), mat.blackSteel, 0, base + (h - base - .24) / 2 + .01, sd * (w / 2 - .066)));
  add(door, BOX(.03, .035, w - .1), mat.blackSteel, 0, base + .02, 0); add(door, BOX(.03, .035, w - .1), mat.blackSteel, 0, h - .25, 0);
  add(door, new THREE.CylinderGeometry(.012, .012, 1.25, 16), chrome, -.05, h / 2, w / 2 - .13);
  [.6, -.6].forEach(o => add(door, BOX(.045, .022, .022), chrome, -.028, h / 2 + o, w / 2 - .13));
  fill(g, shelfYs.map(y => y + .004), xc + .03, zc, base + .011);
  return g;
}

/* ---------- marble counter with cloche, tiered cake, macaron tower (right, front) ---------- */
function counter() {
  const g = new THREE.Group(); world.add(g);
  const z0 = .9, z1 = 4.3, zc = (z0 + z1) / 2, L = z1 - z0, xf = 1.95, xb = X1 - .02, hh = 1.0;
  add(g, BOX(xb - xf, hh - .05, L), mat.lacquer, (xf + xb) / 2, (hh - .05) / 2, zc);
  const flute = new THREE.CylinderGeometry(.0125, .0125, hh - .25, 14, 1, false, 0, Math.PI); const n = Math.floor(L / .027);
  const im = new THREE.InstancedMesh(flute, mat.lacquer2, n); const d = new THREE.Object3D();
  for (let i = 0; i < n; i++) { d.position.set(xf, .12 + (hh - .25) / 2, z0 + .02 + i * .027); d.rotation.set(0, Math.PI, 0); d.updateMatrix(); im.setMatrixAt(i, d.matrix); } im.receiveShadow = true; g.add(im);
  add(g, BOX(.012, .1, L), mat.brass, xf - .006, .05, zc);
  add(g, BOX(xb - xf + .08, .05, L + .06), mat.marble, (xf + xb) / 2 - .04, hh - .025, zc);
  add(g, BOX(.01, .012, L + .06), mat.brass, xf - .045, hh - .045, zc);
  // cloche with frenoy
  const cl = new THREE.Group(); cl.position.set(2.35, hh, 1.45); g.add(cl);
  stand(cl, .15, .09);
  const fr = frenoy(false); fr.position.y = .09; cl.add(fr);
  const clocheGlass = M({ color: 0xffffff, roughness: .03, transparent: true, opacity: .16, depthWrite: false, side: THREE.DoubleSide, clearcoat: 1, clearcoatRoughness: 0, envMapIntensity: 1.6 });
  add(cl, new THREE.CylinderGeometry(.14, .14, .1, 64, 1, true), clocheGlass, 0, .09 + .05, 0, { cast: false });
  add(cl, new THREE.SphereGeometry(.14, 64, 24, 0, TAU, 0, Math.PI / 2), clocheGlass, 0, .19, 0, { cast: false });
  add(cl, new THREE.TorusGeometry(.141, .004, 8, 64), mat.brass, 0, .092, 0, { rx: Math.PI / 2 });
  add(cl, new THREE.TorusGeometry(.02, .004, 8, 24), mat.brass, 0, .328, 0, { rx: Math.PI / 2 });
  add(cl, new THREE.SphereGeometry(.018, 16, 12), mat.brass, 0, .34, 0);
  register(cl, "frenoy");
  const tc = tentCard(P("frenoy") || { name: "", price: "" }); tc.position.set(2.08, hh, 1.45); tc.rotation.y = -Math.PI / 2; g.add(tc);
  // tiered cake
  const tier = dumboCake(); tier.position.set(2.38, hh, 2.45); tier.rotation.y = -Math.PI / 2; g.add(tier); register(tier, "p5");
  const tc2 = tentCard(P("p5") || { name: "", price: "" }); tc2.position.set(2.08, hh, 2.7); tc2.rotation.y = -Math.PI / 2; g.add(tc2);
  // macaron tower
  const mt = muffinTray(); mt.position.set(2.4, hh, 3.35); mt.rotation.y = -Math.PI / 2; g.add(mt); register(mt, "c3");
  // flowers + bell
  const vase = new THREE.Group(); vase.position.set(2.45, hh, 4.0); g.add(vase);
  add(vase, new THREE.CylinderGeometry(.06, .045, .2, 32, 1, true), mat.glass, 0, .1, 0, { cast: false });
  add(vase, new THREE.CylinderGeometry(.055, .042, .12, 24), M({ color: 0xcfe3d4, transparent: true, opacity: .35, roughness: .05 }), 0, .065, 0, { cast: false });
  const peonyMat = [cream(0xf3b7c6, { sheen: 1 }), cream(0xfbe1e7, { sheen: 1 }), cream(0xe78ea6, { sheen: 1 })];
  const pet = new THREE.SphereGeometry(.03, 14, 10, 0, Math.PI); pet.scale(1, .8, .5);
  for (let i = 0; i < 9; i++) { const f = new THREE.Group(); const a = i / 9 * TAU, r = i ? .07 : 0; f.position.set(Math.cos(a) * r, .26 + R(0, .06) + (i ? 0 : .06), Math.sin(a) * r); for (let k = 0; k < 10; k++) { add(f, pet, peonyMat[i % 3], 0, 0, 0, { ry: k * 2.39, rx: -.4 - (k > 5 ? .4 : 0), s: k > 5 ? 1 : .75 }); } vase.add(f); add(vase, new THREE.CylinderGeometry(.003, .003, .2, 5), mat.leaf, Math.cos(a) * r * .5, .18, Math.sin(a) * r * .5, { rz: Math.cos(a) * .3, rx: Math.sin(a) * .3 }); }
  for (let i = 0; i < 12; i++) add(vase, new THREE.PlaneGeometry(.05, .022), mat.leaf, R(-.08, .08), R(.2, .28), R(-.08, .08), { ry: R(0, 3), rx: R(-1, 1), cast: false });
  // menu board on the wall behind the counter
  const items = OSH.PRODUCTS.filter(p => p.price);
  const mb = canvasTex(900, 1200, (x, w, h) => {
    x.fillStyle = "#1f1a1c"; x.fillRect(0, 0, w, h);
    for (let i = 0; i < 4000; i++) { x.fillStyle = `rgba(255,255,255,${R(0, .025)})`; x.fillRect(R(0, w), R(0, h), R(1, 3), R(1, 3)); }
    x.strokeStyle = "#c9a46a"; x.lineWidth = 6; x.strokeRect(24, 24, w - 48, h - 48);
    x.fillStyle = "#f1d7a6"; x.textAlign = "center"; x.direction = "rtl"; x.font = "700 84px 'Frank Ruhl Libre', serif"; x.fillText("התפריט", w / 2, 140);
    x.font = "italic 40px 'Cormorant Garamond', serif"; x.fillStyle = "#d9b97f"; x.fillText("Pâtisserie maison", w / 2, 195);
    // every priced product fits on the board: spacing and font size shrink with the list
    const step = Math.min(58, 880 / items.length), fs = Math.round(Math.min(37, step * .74)); x.font = `600 ${fs}px 'Assistant', sans-serif`; let y = 280;
    items.forEach(p => { x.fillStyle = "#f6efe6"; x.textAlign = "right"; x.fillText(p.name, w - 80, y); x.textAlign = "left"; x.fillStyle = "#e3c389"; x.direction = "ltr"; x.fillText("₪" + p.price, 80, y); x.direction = "rtl"; x.strokeStyle = "rgba(201,164,106,.25)"; x.lineWidth = 1; x.setLineDash([4, 8]); x.beginPath(); x.moveTo(200, y - 12); x.lineTo(w - 80 - Math.min(480, x.measureText(p.name).width) - 20, y - 12); x.stroke(); x.setLineDash([]); y += step; });
  });
  add(g, BOX(.04, 1.32, 1.0), mat.walnut, X1 - .02, 2.05, 2.7);
  add(g, new THREE.PlaneGeometry(.9, 1.2), M({ map: mb, roughness: .9 }), X1 - .045, 2.05, 2.7, { ry: -Math.PI / 2, cast: false });
  // wall sconces
  [1.6, 3.8].forEach(z => sconce(X1, z, -1));
  return g;
}
function sconce(x, z, side) {
  const g = new THREE.Group(); g.position.set(x + side * .02, 2.15, z); world.add(g);
  add(g, BOX(.02, .16, .08), mat.brass, 0, 0, 0, { cast: false });
  add(g, new THREE.CylinderGeometry(.006, .006, .16, 8), mat.brass, side * .08, .02, 0, { rz: Math.PI / 2, cast: false });
  add(g, new THREE.CylinderGeometry(.045, .065, .11, 24, 1, true), memo("sconceShade", () => new THREE.MeshStandardMaterial({ color: 0xe8dccb, emissive: 0xffd8a8, emissiveIntensity: .45, roughness: .9, side: THREE.DoubleSide })), side * .16, .07, 0, { cast: false });
}

/* ---------- back wall: shelving of product boxes + neon sign ---------- */
function backWall() {
  const g = new THREE.Group(); world.add(g);
  const z = ZB, w = 4.6, x0 = -w / 2;
  add(g, BOX(w + .1, .92, .5), mat.lacquer, 0, .46, z + .25);
  for (let i = 0; i < 6; i++) { add(g, RBOX(w / 6 - .06, .7, .02, .006, 2), mat.lacquer2, x0 + (i + .5) * w / 6, .46, z + .51); add(g, new THREE.SphereGeometry(.015, 12, 10), mat.brass, x0 + (i + .5) * w / 6 + (i % 2 ? -1 : 1) * (w / 12 - .08), .62, z + .53); }
  add(g, BOX(w + .14, .04, .56), mat.marble, 0, .94, z + .27);
  add(g, BOX(w + .1, 1.8, .03), mat.walnut, 0, 1.86, z + .015);
  [-1, 1].forEach(s => add(g, BOX(.05, 1.85, .34), mat.walnut, s * (w / 2 + .02), 1.88, z + .17));
  for (let i = 1; i < 4; i++) add(g, BOX(.03, 1.8, .32), mat.walnut, x0 + i * w / 4, 1.88, z + .16);
  const shelves = [1.38, 1.86, 2.34];
  [.96, ...shelves].forEach(y => { if (y > 1) add(g, BOX(w, .035, .34), mat.walnut, 0, y, z + .17); add(g, BOX(w - .02, .008, .01), mat.led, 0, y + (y > 1 ? -.024 : .3), z + .3, { cast: false }); });
  add(g, BOX(w + .14, .06, .38), mat.walnut, 0, 2.8, z + .19);
  add(g, BOX(w + .14, .012, .382), mat.brass, 0, 2.77, z + .19);
  const rl = new THREE.RectAreaLight(0xffe9d0, 1.6, w, 1.6); rl.position.set(0, 1.9, z + 1.3); rl.lookAt(0, 1.8, z); g.add(rl);
  // brand wall: big gift boxes, hat boxes and bags printed with the "מתוקים של אושר" logo (packaging, not products)
  const BV = [
    { c: 0xf2d4d9, ink: "#7B2D42", rib: 0x7b2d42 }, // blush
    { c: 0x7b2d42, ink: "#e3c389", rib: 0xd8b77a }, // burgundy
    { c: 0xf7efe4, ink: "#7B2D42", rib: 0xd9a3ae }  // cream
  ];
  const logoTex = memo("brandLogo", () => BV.map(v => canvasTex(1024, 512, (x, cw, ch) => {
    x.clearRect(0, 0, cw, ch); x.textAlign = "center"; x.direction = "rtl"; x.fillStyle = v.ink; x.strokeStyle = v.ink;
    x.lineWidth = 5; x.beginPath(); x.ellipse(cw / 2, ch / 2, 470, 230, 0, 0, TAU); x.stroke(); x.lineWidth = 2; x.beginPath(); x.ellipse(cw / 2, ch / 2, 450, 212, 0, 0, TAU); x.stroke();
    x.font = "700 170px 'Frank Ruhl Libre', serif"; x.fillText("מתוקים", cw / 2, 245);
    x.font = "500 96px 'Frank Ruhl Libre', serif"; x.fillText("של אושר", cw / 2, 350);
    x.font = "italic 44px 'Cormorant Garamond', serif"; x.direction = "ltr"; x.fillText("Pâtisserie maison", cw / 2, 420);
  })));
  const bodyM = BV.map((v, i) => memo("brandBody" + i, () => M({ color: v.c, roughness: .62, sheen: .3, sheenColor: new THREE.Color(0xffffff) })));
  const ribM = BV.map((v, i) => memo("brandRib" + i, () => M({ color: v.rib, roughness: .35, sheen: 1, sheenColor: new THREE.Color(0xffffff) })));
  const labM = BV.map((v, i) => memo("brandLab" + i, () => M({ map: logoTex[i], transparent: true, depthWrite: false, roughness: .5, metalness: v.ink === "#e3c389" ? .5 : 0, polygonOffset: true, polygonOffsetFactor: -2 })));
  const label = (par, vi, lw, x, y, zf) => add(par, G("lab" + lw, () => new THREE.PlaneGeometry(lw, lw / 2)), labM[vi], x, y, zf, { cast: false });
  const bow = (par, vi, x, y, z) => { [-1, 1].forEach(s => add(par, G("bowT", () => new THREE.TorusGeometry(.026, .008, 8, 20)), ribM[vi], x + s * .024, y + .012, z, { rz: s * .5 })); add(par, G("bowK", () => new THREE.SphereGeometry(.012, 10, 8)), ribM[vi], x, y + .008, z); };
  const giftBox = (vi, bw, bh, bd) => {
    const b = new THREE.Group();
    add(b, G("bb" + [bw, bh, bd], () => RBOX(bw, bh - .03, bd, .006, 2)), bodyM[vi], 0, (bh - .03) / 2, 0);
    add(b, G("bl" + [bw, bd], () => RBOX(bw + .012, .04, bd + .012, .006, 2)), bodyM[vi], 0, bh - .02, 0); // lid
    const rx = -bw * .32; // ribbon band on the left third, over the lid
    add(b, BOX(.028, bh + .004, bd + .016), ribM[vi], rx, bh / 2, 0, { cast: false });
    bow(b, vi, rx, bh, 0);
    label(b, vi, Math.min(bw * .72, bh * 1.6), bw * .12, bh * .47, bd / 2 + .009);
    return b;
  };
  const hatBox = (vi, r, bh) => {
    const b = new THREE.Group();
    add(b, new THREE.CylinderGeometry(r, r, bh - .03, 48), bodyM[vi], 0, (bh - .03) / 2, 0);
    add(b, new THREE.CylinderGeometry(r + .007, r + .007, .04, 48), bodyM[vi], 0, bh - .02, 0);
    add(b, new THREE.CylinderGeometry(r + .009, r + .009, .014, 48, 1, true), ribM[vi], 0, bh - .02, 0, { cast: false });
    bow(b, vi, -r * .35, bh, r * .3);
    label(b, vi, r * 1.4, 0, bh * .45, r + .006);
    return b;
  };
  const bag = (vi, bw, bh, bd) => {
    const b = new THREE.Group();
    add(b, BOX(bw, bh, bd), bodyM[vi], 0, bh / 2, 0);
    [-1, 1].forEach(s => add(b, new THREE.TorusGeometry(bw * .22, .005, 8, 24, Math.PI), ribM[vi], 0, bh, s * bd * .3, { cast: false }));
    label(b, vi, bw * .92, 0, bh * .5, bd / 2 + .002);
    return b;
  };
  // per bay patterns: [kind, variant offset, dx, size...]
  const PAT = [
    [["gift", 0, -.27, .34, .3, .28], ["gift", 1, .2, .38, .11, .3], ["gift", 2, .2, .34, .1, .28, .11]],
    [["hat", 1, -.3, .13, .26], ["gift", 0, .04, .24, .38, .22], ["gift", 2, .34, .2, .18, .2]],
    [["bag", 2, -.24, .3, .34, .12], ["gift", 1, .22, .32, .28, .26]],
    [["gift", 0, -.22, .4, .1, .3], ["gift", 1, -.22, .36, .1, .28, .1], ["gift", 2, -.22, .32, .1, .26, .2], ["hat", 0, .3, .12, .22]]
  ];
  const lv = [[.96 + .002, .27], [1.38 + .018, .15], [1.86 + .018, .15], [2.34 + .018, .15]];
  lv.forEach(([y, dz], li) => {
    for (let b = 0; b < 4; b++) {
      const pat = PAT[(b + li * 3) % PAT.length], cx = x0 + b * w / 4 + w / 8;
      pat.forEach(([kind, vo, dx, a1, a2, a3, yOff = 0]) => {
        const vi = (vo + b + li) % 3;
        const o = kind === "hat" ? hatBox(vi, a1, a2) : kind === "bag" ? bag(vi, a1, a2, a3) : giftBox(vi, a1, a2, a3);
        o.position.set(cx + dx, y + yOff, z + dz); o.rotation.y = yOff ? (yOff * 1.2 - .08) : R(-.08, .08); g.add(o);
      });
    }
  });
  // wall lettering: raised blush-velvet letters (same colour as the chairs), lit by the room, no glow
  const letters = canvasTex(2048, 420, (x, w, h) => { x.clearRect(0, 0, w, h); x.textAlign = "center"; x.direction = "rtl"; x.font = "700 230px 'Frank Ruhl Libre', serif"; x.fillStyle = "#ffffff"; x.fillText("מתוקים של אושר", w / 2, 270); });
  const lettersShadow = canvasTex(2048, 420, (x, w, h) => { x.clearRect(0, 0, w, h); x.textAlign = "center"; x.direction = "rtl"; x.font = "700 230px 'Frank Ruhl Libre', serif"; x.filter = "blur(10px)"; x.fillStyle = "rgba(0,0,0,.55)"; x.fillText("מתוקים של אושר", w / 2 + 10, 285); });
  add(g, new THREE.PlaneGeometry(3.4, .7), new THREE.MeshBasicMaterial({ map: lettersShadow, transparent: true, depthWrite: false }), 0, 3.08, z + .035, { cast: false });
  const signMat = M({ color: 0xd9a3ae, map: letters, alphaTest: .5, roughness: .78, sheen: 1, sheenColor: new THREE.Color(0xffe0e6), sheenRoughness: .5 });
  const sideM = M({ color: 0x9a6e78, map: letters, alphaTest: .5, roughness: .8 }); for (let k = 0; k < 9; k++) add(g, new THREE.PlaneGeometry(3.4, .7), k < 8 ? sideM : signMat, 0, 3.08, z + .04 + k * .004, { cast: false }); // stacked layers = letter depth
  add(g, new THREE.PlaneGeometry(3.6, .09), mat.brass, 0, 2.86, z + .04, { cast: false }); // brass rail under the lettering
  return g;
}

/* ---------- left wall: framed decorative prints (brand art, not products — nothing to click) ---------- */
function frames() {
  const ART = [
    (x, w, h) => { // cake stand with a dome
      x.strokeStyle = "#7B2D42"; x.lineWidth = 7; x.lineCap = "round";
      x.beginPath(); x.moveTo(w / 2 - 170, 560); x.lineTo(w / 2 + 170, 560); x.stroke();
      x.beginPath(); x.moveTo(w / 2, 560); x.lineTo(w / 2, 650); x.moveTo(w / 2 - 70, 650); x.lineTo(w / 2 + 70, 650); x.stroke();
      x.beginPath(); x.rect(w / 2 - 110, 460, 220, 100); x.stroke(); x.beginPath(); x.moveTo(w / 2 - 110, 500); x.bezierCurveTo(w / 2 - 50, 520, w / 2 + 50, 480, w / 2 + 110, 500); x.stroke();
      x.strokeStyle = "#b8924f"; x.lineWidth = 5; x.beginPath(); x.arc(w / 2, 560, 190, Math.PI, 0); x.stroke(); x.beginPath(); x.arc(w / 2, 362, 16, 0, TAU); x.stroke();
      return ["Pâtisserie", "maison"];
    },
    (x, w, h) => { // whisk
      x.strokeStyle = "#7B2D42"; x.lineWidth = 6; x.lineCap = "round";
      for (let i = -3; i <= 3; i++) { x.beginPath(); x.moveTo(w / 2, 600); x.bezierCurveTo(w / 2 + i * 38, 520, w / 2 + i * 30, 330, w / 2, 300); x.stroke(); }
      x.strokeStyle = "#b8924f"; x.lineWidth = 16; x.beginPath(); x.moveTo(w / 2, 600); x.lineTo(w / 2, 690); x.stroke();
      return ["Fait main", "avec amour"];
    },
    (x, w, h) => { // logo ring + cupcake outline
      x.strokeStyle = "#b8924f"; x.lineWidth = 5; x.beginPath(); x.arc(w / 2, 480, 190, 0, TAU); x.stroke(); x.lineWidth = 2; x.beginPath(); x.arc(w / 2, 480, 172, 0, TAU); x.stroke();
      x.strokeStyle = "#7B2D42"; x.lineWidth = 7; x.lineJoin = "round";
      x.beginPath(); x.moveTo(w / 2 - 80, 500); x.lineTo(w / 2 - 55, 600); x.lineTo(w / 2 + 55, 600); x.lineTo(w / 2 + 80, 500); x.closePath(); x.stroke();
      x.beginPath(); x.moveTo(w / 2 - 95, 500); x.bezierCurveTo(w / 2 - 120, 430, w / 2 - 40, 400, w / 2 - 20, 410); x.bezierCurveTo(w / 2 - 10, 350, w / 2 + 70, 360, w / 2 + 60, 420); x.bezierCurveTo(w / 2 + 120, 420, w / 2 + 120, 490, w / 2 + 95, 500); x.closePath(); x.stroke();
      x.fillStyle = "#7B2D42"; x.beginPath(); x.arc(w / 2 + 10, 360, 14, 0, TAU); x.fill();
      return ["מתוקים של אושר", "עוגות · קאפקייקס · עיצובים"];
    },
    (x, w, h) => { // rolling pin + wheat sprig
      x.strokeStyle = "#7B2D42"; x.lineWidth = 7; x.lineCap = "round";
      x.beginPath(); x.rect(w / 2 - 150, 470, 300, 70); x.stroke(); x.beginPath(); x.moveTo(w / 2 - 150, 505); x.lineTo(w / 2 - 230, 505); x.moveTo(w / 2 + 150, 505); x.lineTo(w / 2 + 230, 505); x.stroke();
      x.strokeStyle = "#b8924f"; x.lineWidth = 5; x.beginPath(); x.moveTo(w / 2, 650); x.lineTo(w / 2, 600); x.stroke();
      for (let i = 0; i < 4; i++) [-1, 1].forEach(s => { x.beginPath(); x.ellipse(w / 2 + s * 16, 640 - i * 14 + 30, 7, 16, s * .5, 0, TAU); x.stroke(); });
      return ["נאפה טרי", "לפי הזמנה"];
    }
  ];
  const list = [1.35, .1, -1.15, -2.4];
  list.forEach((z, i) => {
    const g = new THREE.Group(); g.position.set(X0 + .02, 2.12, z); g.rotation.y = Math.PI / 2; world.add(g);
    const fw = .62, fh = .78;
    const fr = new THREE.Shape(); fr.moveTo(-fw / 2 - .06, -fh / 2 - .06); fr.lineTo(fw / 2 + .06, -fh / 2 - .06); fr.lineTo(fw / 2 + .06, fh / 2 + .06); fr.lineTo(-fw / 2 - .06, fh / 2 + .06);
    const hole = new THREE.Path(); hole.moveTo(-fw / 2, -fh / 2); hole.lineTo(-fw / 2, fh / 2); hole.lineTo(fw / 2, fh / 2); hole.lineTo(fw / 2, -fh / 2); fr.holes.push(hole);
    add(g, G("frameG", () => new THREE.ExtrudeGeometry(fr, { depth: .03, bevelEnabled: true, bevelThickness: .015, bevelSize: .012, bevelSegments: 3 })), mat.gold, 0, 0, .005);
    const tex = canvasTex(620, 780, (x, w, h) => {
      x.fillStyle = "#f8f1e7"; x.fillRect(0, 0, w, h);
      for (let k = 0; k < 2500; k++) { x.fillStyle = `rgba(120,90,60,${R(0, .035)})`; x.fillRect(R(0, w), R(0, h), 2, 2); }
      x.strokeStyle = "#c9a46a"; x.lineWidth = 3; x.strokeRect(40, 40, w - 80, h - 80);
      const [t1, t2] = ART[i](x, w, h);
      x.fillStyle = "#7B2D42"; x.textAlign = "center"; const heb = /[\u0590-\u05FF]/.test(t1); x.direction = heb ? "rtl" : "ltr";
      x.font = heb ? "700 62px 'Frank Ruhl Libre', serif" : "italic 600 76px 'Cormorant Garamond', serif"; x.fillText(t1, w / 2, 165);
      x.fillStyle = "#9c7a45"; x.font = heb ? "500 34px 'Frank Ruhl Libre', serif" : "italic 48px 'Cormorant Garamond', serif"; x.fillText(t2, w / 2, 225);
    });
    add(g, new THREE.PlaneGeometry(fw + .02, fh + .02), M({ map: tex, roughness: .85, envMapIntensity: .3 }), 0, 0, .012, { cast: false });
    add(g, new THREE.CylinderGeometry(.018, .018, .36, 16), mat.brass, 0, fh / 2 + .12, .09, { rz: Math.PI / 2, cast: false });
    add(g, BOX(.32, .006, .012), mat.led, 0, fh / 2 + .105, .1, { cast: false });
  });
}

/* ---------- storefront (seen while arriving) ---------- */
let doorL, doorR;
function facade() {
  const g = new THREE.Group(); world.add(g); const z = ZF;
  const outer = M({ color: 0x1b1b1e, roughness: .38, clearcoat: .6 });
  const dw = 1.5, dh = 2.6;
  add(g, BOX((W - dw) / 2, H, .2), [outer, outer, outer, outer, outer, mat.plaster], -(dw / 2 + (W - dw) / 4), H / 2, z + .1);
  add(g, BOX((W - dw) / 2, H, .2), [outer, outer, outer, outer, outer, mat.plaster], (dw / 2 + (W - dw) / 4), H / 2, z + .1);
  add(g, BOX(dw, H - dh, .2), [outer, outer, outer, outer, outer, mat.plaster], 0, dh + (H - dh) / 2, z + .1);
  // door frame brass
  add(g, BOX(.05, dh, .24), mat.brass, -dw / 2, dh / 2, z + .1); add(g, BOX(.05, dh, .24), mat.brass, dw / 2, dh / 2, z + .1); add(g, BOX(dw + .05, .05, .24), mat.brass, 0, dh, z + .1);
  // glass double doors
  const mk = (s) => { const pv = new THREE.Group(); pv.position.set(s * dw / 2, 0, z + .1); g.add(pv); const half = dw / 2 - .02; add(pv, BOX(half, dh - .06, .012), mat.glass, -s * half / 2, dh / 2, 0, { cast: false }); add(pv, BOX(.04, dh - .06, .03), mat.brass, -s * (half - .02), dh / 2, 0); add(pv, BOX(half, .06, .03), mat.brass, -s * half / 2, .03, 0); add(pv, BOX(half, .04, .03), mat.brass, -s * half / 2, dh - .05, 0); add(pv, new THREE.CylinderGeometry(.012, .012, .5, 12), mat.brass, -s * (half - .08), 1.1, .04); return pv; };
  doorL = mk(-1); doorR = mk(1);
  // gold sign over the door (outside)
  const sign = canvasTex(1536, 256, (x, w, h) => { x.fillStyle = "#121214"; x.fillRect(0, 0, w, h); x.strokeStyle = "#d9b97f"; x.lineWidth = 8; x.strokeRect(14, 14, w - 28, h - 28); x.fillStyle = "#f1d39a"; x.font = "700 150px 'Frank Ruhl Libre', serif"; x.textAlign = "center"; x.direction = "rtl"; x.fillText("מתוקים של אושר", w / 2, 180); });
  add(g, new THREE.PlaneGeometry(2.6, .44), new THREE.MeshStandardMaterial({ map: sign, emissive: 0xffffff, emissiveMap: sign, emissiveIntensity: .35, roughness: .4, metalness: .2 }), 0, 3.0, z + .21, { cast: false });
  // awning (stripes)
  const stripes = canvasTex(512, 64, (x, w, h) => { for (let i = 0; i < 16; i++) { x.fillStyle = i % 2 ? "#f4efe8" : "#1e1e21"; x.fillRect(i * w / 16, 0, w / 16, h); } });
  [-1, 1].forEach(s => {
    const aw = add(g, new THREE.PlaneGeometry(1.7, .9), M({ map: stripes, roughness: .7, side: THREE.DoubleSide }), s * 1.95, 2.85, z + .55, { rx: -1.0 });
    // shop window with display behind
    add(g, BOX(1.55, 1.75, .02), mat.glass, s * 1.95, 1.55, z + .2, { cast: false });
  });
  // cut holes illusion: windows are part of wall panels, so put window "openings" as lit insets
  [-1, 1].forEach(s => { const inset = add(g, new THREE.PlaneGeometry(1.5, 1.7), M({ color: 0x2a0f18, roughness: .2, metalness: .3, transparent: true, opacity: .0 }), s * 1.95, 1.55, z + .205, { cast: false }); inset.visible = false; });
  // wall lanterns: black frame, glass panes, warm bulb
  [-1, 1].forEach(s => { const l = new THREE.Group(); l.position.set(s * (dw / 2 + .3), 2.1, z + .3); g.add(l);
    add(l, BOX(.035, .02, .2), mat.blackSteel, 0, .0, -.1); // wall arm
    const lg = M({ color: 0xfff6e8, roughness: .05, transparent: true, opacity: .25, depthWrite: false });
    [[-1, -1], [-1, 1], [1, -1], [1, 1]].forEach(([a, b]) => add(l, BOX(.012, .24, .012), mat.blackSteel, a * .065, 0, b * .065));
    add(l, new THREE.ConeGeometry(.11, .07, 4), mat.blackSteel, 0, .155, 0, { ry: Math.PI / 4 }); add(l, BOX(.15, .02, .15), mat.blackSteel, 0, -.12, 0);
    [[0, .065, 0], [0, -.065, 0]].forEach(([x, zz]) => add(l, new THREE.PlaneGeometry(.12, .22), lg, x, 0, zz, { cast: false }));
    [[.065, 0], [-.065, 0]].forEach(([x]) => add(l, new THREE.PlaneGeometry(.12, .22), lg, x, 0, 0, { ry: Math.PI / 2, cast: false }));
    add(l, new THREE.SphereGeometry(.03, 16, 12), mat.bulb, 0, 0, 0, { cast: false });
  });
  const out = new THREE.PointLight(0xffc98a, 6, 6, 2); out.position.set(0, 2.5, z + 1.4); g.add(out);
  // sidewalk
  const walk = canvasTex(512, 512, (x, w, h) => { x.fillStyle = "#3a3436"; x.fillRect(0, 0, w, h); for (let i = 0; i < 9; i++) for (let j = 0; j < 9; j++) { x.fillStyle = `rgb(${60 + R(-8, 8)},${55 + R(-8, 8)},${58 + R(-8, 8)})`; x.fillRect(i * 57 + 2, j * 57 + 2, 53, 53); } }, { repeat: [3, 3] });
  add(world, new THREE.PlaneGeometry(14, 8), M({ map: walk, roughness: .45, clearcoat: .5, clearcoatRoughness: .3 }), 0, -.001, z + 4, { rx: -Math.PI / 2, cast: false });
  // potted topiaries by the door (smooth boxwood ball made of small leaves)
  const topLeafTex = memo("topLeafTex", () => canvasTex(64, 64, (x) => { x.clearRect(0, 0, 64, 64); x.fillStyle = "#fff"; x.beginPath(); x.ellipse(32, 32, 26, 13, .5, 0, TAU); x.fill(); }));
  const topLeaf = [0x3a5f2a, 0x4c7a34, 0x5f8f3e].map(c => M({ color: c, map: topLeafTex, alphaTest: .45, alphaToCoverage: true, roughness: .75, side: THREE.DoubleSide }));
  const tlg = memo("topLeafG", () => new THREE.PlaneGeometry(.05, .035));
  [-1, 1].forEach(s => { const t = new THREE.Group(); t.position.set(s * 1.05, 0, z + .55); world.add(t);
    add(t, new THREE.CylinderGeometry(.17, .13, .38, 32), mat.lacquer, 0, .19, 0); add(t, new THREE.TorusGeometry(.17, .012, 8, 48), mat.brass, 0, .38, 0, { rx: Math.PI / 2 }); add(t, new THREE.CylinderGeometry(.012, .012, .4, 8), mat.stem, 0, .55, 0);
    add(t, new THREE.SphereGeometry(.24, 40, 28), M({ color: 0x26401c, roughness: .9 }), 0, .9, 0);
    const B = [[], [], []]; for (let i = 0; i < 1400; i++) { const u = R(-1, 1), th = R(0, TAU), q = Math.sqrt(1 - u * u), r = .24 + R(0, .035); B[i % 3].push([q * Math.cos(th) * r, .9 + u * r, q * Math.sin(th) * r, R(0, 6), R(0, 6), R(0, 6), R(.8, 1.3)]); }
    B.forEach((L, k) => scatter(t, tlg, topLeaf[k], L));
  });
}


/* ---------- a big window onto the street at dusk (layered for parallax) ---------- */
function bigWindow() {
  const z0 = 2.3, z1 = 6.1, y0 = .95, y1 = 3.05, zc = (z0 + z1) / 2, L = z1 - z0, Hh = y1 - y0;
  const g = new THREE.Group(); world.add(g);
  const rev = M({ color: 0xe4ddd6, roughness: .9 });
  add(g, BOX(.26, .02, L), rev, X0 - .13, y1, zc); add(g, BOX(.26, Hh, .02), rev, X0 - .13, (y0 + y1) / 2, z0); add(g, BOX(.26, Hh, .02), rev, X0 - .13, (y0 + y1) / 2, z1);
  add(g, BOX(.4, .045, L + .16), mat.marble, X0 - .06, y0 - .02, zc);
  const fr = mat.blackSteel, xf = X0 - .22;
  add(g, BOX(.05, .06, L), fr, xf, y1 - .03, zc); add(g, BOX(.05, .06, L), fr, xf, y0 + .03, zc);
  add(g, BOX(.05, Hh, .06), fr, xf, (y0 + y1) / 2, z0 + .03); add(g, BOX(.05, Hh, .06), fr, xf, (y0 + y1) / 2, z1 - .03);
  for (let i = 1; i < 4; i++) add(g, BOX(.04, Hh, .035), fr, xf, (y0 + y1) / 2, z0 + L * i / 4);
  add(g, BOX(.04, .035, L), fr, xf, y0 + Hh * .7, zc);
  add(g, new THREE.PlaneGeometry(L, Hh), M({ color: 0xffffff, roughness: .02, transparent: true, opacity: .05, depthWrite: false }), xf + .005, (y0 + y1) / 2, zc, { ry: Math.PI / 2, cast: false });
  // outside: real 3D garden + sidewalk + trees, lit by the same sun (the sky itself is a physical sky shader)
  outdoors();
  // flower box on the outside sill
  const box = new THREE.Group(); box.position.set(X0 - .34, y0 - .02, zc); g.add(box);
  add(box, BOX(.16, .14, L - .2), mat.lacquer, 0, .07, 0);
  const fl = []; for (let i = 0; i < 90; i++) fl.push([R(-.05, .05), .15 + R(0, .06), R(-L / 2 + .15, L / 2 - .15), R(0, 3), R(0, 3), 0, R(.7, 1.3)]);
  scatter(box, new THREE.IcosahedronGeometry(.022, 1), M({ color: 0x4d7a3a, roughness: .7 }), fl);
  [0xf4a6b8, 0xffffff, 0xe0607a].forEach(c => { const L2 = []; for (let i = 0; i < 26; i++) L2.push([R(-.05, .05), .2 + R(0, .05), R(-L / 2 + .15, L / 2 - .15), 0, R(0, 3), 0, R(.8, 1.2)]); scatter(box, new THREE.SphereGeometry(.016, 10, 8), cream(c, { sheen: 1 }), L2); });
  // linen drapes + rod
  const drape = memo("drape", () => { const d = new THREE.PlaneGeometry(.55, 2.45, 40, 1); const p = d.attributes.position; for (let i = 0; i < p.count; i++) { const u = p.getX(i); p.setZ(i, Math.sin(u * 46) * .035 + Math.sin(u * 17) * .015); } d.computeVertexNormals(); return d; });
  const linen = M({ color: 0xf6ede2, roughness: .9, sheen: 1, sheenColor: new THREE.Color(0xffffff), side: THREE.DoubleSide, transmission: 0 });
  [z0 - .14, z1 + .14].forEach(z => add(g, drape, linen, X0 + .09, 2.0, z, { ry: Math.PI / 2 }));
  add(g, new THREE.CylinderGeometry(.015, .015, L + .9, 12), mat.brass, X0 + .12, 3.24, zc, { rx: Math.PI / 2, cast: false });
  // bistro table by the window
  const t = new THREE.Group(); t.position.set(X0 + .62, 0, zc); world.add(t);
  add(t, new THREE.CylinderGeometry(.33, .33, .03, 48), mat.marble, 0, .74, 0); add(t, new THREE.CylinderGeometry(.025, .025, .72, 12), mat.brass, 0, .37, 0); add(t, new THREE.CylinderGeometry(.2, .22, .02, 32), mat.brass, 0, .01, 0);
  [-1, 1].forEach(sd => { const c = new THREE.Group(); c.position.set(.12, 0, sd * .52); c.rotation.y = sd > 0 ? Math.PI : 0; t.add(c); const vel = M({ color: 0xd9a3ae, roughness: .8, sheen: 1, sheenColor: new THREE.Color(0xffe0e6) }); add(c, RBOX(.4, .08, .4, .03, 3), vel, 0, .46, 0); add(c, RBOX(.4, .42, .06, .03, 3), vel, 0, .72, -.19, { rx: -.12 }); [[-.17, -.17], [.17, -.17], [-.17, .17], [.17, .17]].forEach(([a, b]) => add(c, new THREE.CylinderGeometry(.012, .01, .44, 8), mat.brass, a, .22, b)); });
  const cake = heartCake(); cake.position.set(0, .755, 0); cake.rotation.y = -Math.PI / 2; t.add(cake); register(cake, "heart");
  add(t, new THREE.CylinderGeometry(.03, .025, .09, 20, 1, true), mat.glass, -.14, .8, .1, { cast: false });
}


/* ---------- the world outside: physically-based sky with the sun, a park across the sidewalk ---------- */
const SUN_DIR = new THREE.Vector3(-1, .46, .3).normalize();
function outdoors() {
  // physical sky (for reflections + whatever peeks above) and a real photograph of a Paris garden as the view
  // photo: "Jardin du Luxembourg – Vue sur une pelouse et quelques grands arbres", Wikimedia Commons, CC0
  const sky = new Sky(); sky.scale.setScalar(110);
  const u = sky.material.uniforms; u.turbidity.value = 2.6; u.rayleigh.value = 1.25; u.mieCoefficient.value = .0035; u.mieDirectionalG.value = .86; u.sunPosition.value.copy(SUN_DIR);
  sky.material.fragmentShader = sky.material.fragmentShader.replace("gl_FragColor = vec4( retColor, 1.0 );", "gl_FragColor = vec4( retColor * 0.42, 1.0 );");
  scene.add(sky);
  const viewMat = new THREE.MeshBasicMaterial({ color: new THREE.Color(.97, .97, .95), fog: false, toneMapped: false, map: blankTex });
  loader.load(mobile ? "images/garden-view-m.jpg" : "images/garden-view.jpg", t => { t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = ANISO; viewMat.map = t; });
  const zc = 4.2;
  const view = new THREE.Mesh(new THREE.PlaneGeometry(25, 15.1), viewMat); // 4928x2976 aspect
  view.position.set(X0 - 6.5, 3.05, zc); view.rotation.y = Math.PI / 2; world.add(view);
  const haze = new THREE.Mesh(new THREE.PlaneGeometry(14, 8), new THREE.MeshBasicMaterial({ color: 0xe8eef2, transparent: true, opacity: .05, depthWrite: false, fog: false, toneMapped: false }));
  haze.position.set(X0 - 3.2, 2.6, zc); haze.rotation.y = Math.PI / 2; world.add(haze); // a little air between us and the garden
  // ground between the window and the photo: a stone sidewalk that meets the lawn
  const stone = canvasTex(512, 512, (x, w, h) => { x.fillStyle = "#cfc6ba"; x.fillRect(0, 0, w, h); for (let i = 0; i < 8; i++) for (let j = 0; j < 8; j++) { x.fillStyle = `rgb(${200 + R(-14, 14)},${192 + R(-14, 14)},${180 + R(-14, 14)})`; x.fillRect(i * 64 + 2, j * 64 + 2, 60, 60); } }, { repeat: [3, 22] });
  add(world, new THREE.PlaneGeometry(6.6, 44), M({ map: stone, roughness: .8 }), X0 - 3.3, -.006, 3, { rx: -Math.PI / 2, cast: false });
}

/* ---------- center pedestal with flowers ---------- */
function pedestal() {
  const g = new THREE.Group(); g.position.set(0, 0, -4.95); world.add(g);
  add(g, new THREE.CylinderGeometry(.42, .46, .06, 64), mat.marble, 0, .03, 0);
  add(g, new THREE.CylinderGeometry(.08, .12, .7, 32), mat.brass, 0, .4, 0);
  add(g, new THREE.CylinderGeometry(.48, .48, .05, 64), mat.marble, 0, .77, 0);
  const t = dumboCake(); t.position.y = .795; t.scale.setScalar(1.25); g.add(t); register(t, "p5");
}


/* ---------- soft contact shadows: what makes objects sit on surfaces instead of floating ---------- */
const blobTex = canvasTex(128, 128, (x) => { const g = x.createRadialGradient(64, 64, 0, 64, 64, 64); g.addColorStop(0, "rgba(0,0,0,1)"); g.addColorStop(.55, "rgba(0,0,0,.55)"); g.addColorStop(1, "rgba(0,0,0,0)"); x.fillStyle = g; x.fillRect(0, 0, 128, 128); }, { srgb: false });
const edgeTex = canvasTex(4, 128, (x) => { const g = x.createLinearGradient(0, 0, 0, 128); g.addColorStop(0, "rgba(0,0,0,1)"); g.addColorStop(1, "rgba(0,0,0,0)"); x.fillStyle = g; x.fillRect(0, 0, 4, 128); }, { srgb: false });
const blobMat = new THREE.MeshBasicMaterial({ map: blobTex, color: 0x000000, transparent: true, opacity: .5, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -2 });
const edgeMat = new THREE.MeshBasicMaterial({ map: edgeTex, color: 0x101012, transparent: true, opacity: .5, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -2 });
function contactShadows() {
  world.updateMatrixWorld(true);
  const box = new THREE.Box3(), sz = new THREE.Vector3(), c = new THREE.Vector3();
  const L = [];
  clickables.forEach(o => {
    box.setFromObject(o); box.getSize(sz); box.getCenter(c);
    if (sz.y > Math.max(sz.x, sz.z) * 2.5 || box.min.y > 2.6) return; // wall frames etc.
    L.push([c.x, box.min.y + .0012, c.z, sz.x * 1.35 + .02, sz.z * 1.35 + .02]);
  });
  const geo = new THREE.PlaneGeometry(1, 1); geo.rotateX(-Math.PI / 2);
  const im = new THREE.InstancedMesh(geo, blobMat, L.length); const d = new THREE.Object3D();
  L.forEach((b, i) => { d.position.set(b[0], b[1], b[2]); d.scale.set(b[3], 1, b[4]); d.updateMatrix(); im.setMatrixAt(i, d.matrix); });
  im.renderOrder = 1; world.add(im);
  // floor/wall junctions + furniture feet: a dark gradient that fades out across the floor
  const strip = (x, z, len, ry, w = .45) => { const m = new THREE.Mesh(new THREE.PlaneGeometry(len, w), edgeMat); m.rotation.set(-Math.PI / 2, 0, ry); m.position.set(x, .003, z); world.add(m); };
  strip(X0 + .22, (ZF + ZB) / 2, ZF - ZB, -Math.PI / 2); strip(X1 - .22, (ZF + ZB) / 2, ZF - ZB, Math.PI / 2); strip(0, ZB + .72, W, 0);
  strip(-1.78 + .2, -.7, 5.6, -Math.PI / 2, .38); strip(1.95 - .2, 2.6, 3.4, Math.PI / 2, .38); strip(2.0 - .2, -1.6, 3.7, Math.PI / 2, .38); strip(2.0 - .06, -1.6, 3.7, Math.PI / 2, .16);
}

/* ================= build ================= */
const tick = () => new Promise(r => setTimeout(r, 0));
async function buildAll() {
const step = async f => { loadBar.style.transform = `scaleX(${.12 + .6 * f})`; await tick(); };
scene.background = new THREE.Color(0xbcd5ea);
scene.fog = new THREE.Fog(0xb9cfe2, 28, 90);
buildRoom();
[4.4, 1.9, -.6].forEach((z, i) => pendant(z, [1, 0, 2][i]));
{ // recessed ceiling spot over the pedestal (a hanging lamp there would hide the neon sign)
  add(world, new THREE.CylinderGeometry(.09, .09, .02, 32), mat.brass, 0, H - .01, -4.8, { cast: false });
  add(world, new THREE.CircleGeometry(.065, 32), mat.bulb, 0, H - .021, -4.8, { rx: Math.PI / 2, cast: false });
  const sp = new THREE.SpotLight(0xffe0b8, 26, 7, .55, .6, 2); sp.position.set(0, H - .03, -4.8); sp.target.position.set(0, 0, -4.95); world.add(sp, sp.target);
}
scene.add(new THREE.HemisphereLight(0xe8eef8, 0xd9c6bd, .55));
{ // the sun, shining in through the big window: real light patches with mullion shadows on the floor
  const sun = new THREE.DirectionalLight(0xfff0d8, 3.8); sun.target.position.set(-.3, 0, 4.4); sun.position.copy(sun.target.position).addScaledVector(SUN_DIR, 12);
  sun.castShadow = true; sun.shadow.mapSize.setScalar(2048); const c = sun.shadow.camera; c.left = -6; c.right = 6; c.top = 6; c.bottom = -6; c.near = 1; c.far = 26; sun.shadow.bias = -.0005; sun.shadow.normalBias = .03; sun.shadow.radius = 3;
  world.add(sun, sun.target);
}
vitrine();
await step(0.2);
const place = (g, fn, id, x, y, z) => { const o = fn(); o.position.set(x, y, z); o.rotation.y = -Math.PI / 2; o.scale.setScalar(1.22); g.add(o); register(o, id); return o; };
fridge(-2.85, (g, ys, xc, zc, floorY) => { // muffins & personal desserts (each product at most twice in the whole shop)
  place(g, () => cupsTray(12), "p10", xc, floorY, zc - .27); place(g, () => muffinBox(4, 5), "c1", xc, floorY, zc + .25);
  place(g, miniMuffins, "c2", xc, ys[0], zc - .26); place(g, malabiBox, "malabi", xc, ys[0], zc + .24);
  place(g, bruleeBox, "brulee", xc, ys[1], zc - .26); place(g, browniesBox, "brownies", xc, ys[1], zc + .26);
  place(g, donutsBox, "donuts16", xc, ys[2], zc);
  place(g, () => puffBox(3, 3, 0, 0), "puffs9", xc, ys[3], zc);
});
fridge(-1.62, (g, ys, xc, zc, floorY) => { // puffs, gan cakes, cheesecake bar
  place(g, () => puffBox(6, 4, 0, 0), "puffs24", xc, floorY, zc);
  const a4 = sheetCake(P("ganA4"), .3, .21); a4.position.set(xc, ys[0], zc - .25); a4.rotation.y = -Math.PI / 2; g.add(a4); register(a4, "ganA4");
  const a4b = sheetCake({ img: "images/gan-6.jpg" }, .3, .21, 0x8fc8ee, 0xffffff); a4b.position.set(xc, ys[0], zc + .25); a4b.rotation.y = -Math.PI / 2; g.add(a4b); register(a4b, "ganA4");
  place(g, () => puffBox(3, 3, 0, 0), "puffs9", xc, ys[1], zc - .24); place(g, cheeseBar, "p2", xc, ys[1], zc + .24);
  place(g, () => puffBox(6, 4, 0, 0), "puffs24", xc, ys[2], zc);
  place(g, () => numCake("choc"), "numcake", xc, ys[3], zc).scale.setScalar(1);
});
fridge(-.39, (g, ys, xc, zc, floorY) => { // big cakes
  const a3 = sheetCake(P("ganA3"), .42, .3, 0xffffff, 0xffffff); a3.position.set(xc, floorY, zc); a3.rotation.y = -Math.PI / 2; g.add(a3); register(a3, "ganA3");
  place(g, bakedCheeseCake, "bakedCheese", xc, ys[0], zc);
  place(g, vintageCake, "vintage22", xc, ys[1], zc).scale.setScalar(1);
  place(g, chocTray, "p1", xc, ys[2], zc);
  place(g, () => numCake("fruit"), "numcake", xc, ys[3], zc).scale.setScalar(1);
});
{ const fl = new THREE.RectAreaLight(0xfff4e6, 1.05, 3.6, 1.7); fl.position.set(X1 - .74, 1.1, -1.62); fl.lookAt(X1, 1.1, -1.62); world.add(fl); }
counter();
await step(0.45);
backWall();
await step(0.6);
frames();
await step(0.7);
facade();
pedestal();
[1.0, -1.6].forEach(z => sconce(X0, z, 1));
bigWindow();
await step(0.85);
world.traverse(o => { if (o.isMesh && o.material && (o.material.transparent)) { o.castShadow = !!o.userData.forceShadow; } });
}

/* environment: render the shop itself into a cube map so glass and brass reflect the real room */
const pmrem = new THREE.PMREMGenerator(renderer);
scene.environment = pmrem.fromScene(new RoomEnvironment(), .04).texture;
scene.environmentIntensity = .45;
function tuneMaterials() {
  const seen = new Set();
  world.traverse(o => { if (!o.isMesh) return; (Array.isArray(o.material) ? o.material : [o.material]).forEach(m => { if (seen.has(m)) return; seen.add(m); if ("envMapIntensity" in m) m.envMapIntensity = m.transparent ? .45 : (m.metalness > .5 ? .8 : .35); }); });
}
let pickables = [];
function optimize() {
  // identical (geometry, material) meshes → one InstancedMesh each: hundreds of draw calls → dozens
  world.updateMatrixWorld(true);
  clickables.forEach(c => { c.userData.proto = c.clone(true); });
  const groups = new Map();
  world.traverse(o => {
    if (!o.isMesh || o.isInstancedMesh || Array.isArray(o.material) || o.material.transparent) return;
    const k = o.geometry.uuid + "|" + o.material.uuid; if (!groups.has(k)) groups.set(k, []); groups.get(k).push(o);
  });
  const inv = new THREE.Matrix4().copy(world.matrixWorld).invert(), m4 = new THREE.Matrix4();
  for (const list of groups.values()) {
    if (list.length < 3) continue;
    const im = new THREE.InstancedMesh(list[0].geometry, list[0].material, list.length);
    im.castShadow = list[0].castShadow; im.receiveShadow = true; const pids = [], owners = [];
    list.forEach((o, i) => { m4.multiplyMatrices(inv, o.matrixWorld); im.setMatrixAt(i, m4); let a = o; while (a && !a.userData.pid) a = a.parent; pids.push(a ? a.userData.pid : null); owners.push(a || null); o.removeFromParent(); });
    im.computeBoundingSphere(); im.userData.pids = pids; im.userData.owners = owners; world.add(im);
    if (pids.some(Boolean)) pickables.push(im);
  }
  pickables.push(...clickables);
}
function bakeEnv() {
  const bg = scene.background; world.position.set(0, -1.5, 1.5);
  // keep scene.environment while baking: the bake then reuses the shaders compiled above instead of compiling a second set
  const hid = pickables.filter(o => o.visible); hid.forEach(o => o.visible = false); // products are tiny in the reflections: skip them, bake 3× faster
  const rt = pmrem.fromScene(scene, .02, .05, 30);
  hid.forEach(o => o.visible = true);
  world.position.set(0, 0, 0); scene.background = bg;
  scene.environment = rt.texture;
}

/* ================= post-processing ================= */
const rt = new THREE.WebGLRenderTarget(2, 2, { type: THREE.HalfFloatType, samples: mobile ? 2 : 3 });
const composer = new EffectComposer(renderer, rt);
composer.addPass(new RenderPass(scene, camera));
const bloom = new UnrealBloomPass(new THREE.Vector2(256, 256), .22, .5, .96);
/* bloom removed: it made white cream, plates and LEDs glow unnaturally */
composer.addPass(new OutputPass());
const smaa = new SMAAPass(2, 2); composer.addPass(smaa);
// subtle film grain + lens vignette: reads as a photo, not a game
const grain = new ShaderPass({
  uniforms: { tDiffuse: { value: null }, t: { value: 0 } },
  vertexShader: "varying vec2 vUv; void main(){ vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.0); }",
  fragmentShader: "uniform sampler2D tDiffuse; uniform float t; varying vec2 vUv; float h(vec2 p){ return fract(sin(dot(p, vec2(12.9898,78.233)) + t) * 43758.5453); } void main(){ vec4 c = texture2D(tDiffuse, vUv); float n = h(vUv * 913.0) - .5; c.rgb += n * .022; vec2 d = vUv - .5; c.rgb *= 1.0 - dot(d, d) * .42; gl_FragColor = c; }"
});
composer.addPass(grain);
if (mobile) { smaa.enabled = false; grain.enabled = false; } // phones: MSAA alone is enough; two fewer full-screen passes per frame

function resize() {
  const w = shop.clientWidth || innerWidth, h = shop.clientHeight || innerHeight;
  renderer.setSize(w, h, false); composer.setPixelRatio(PR); composer.setSize(w, h); bloom.resolution.set(w / 2, h / 2);
  camera.aspect = w / h; camera.fov = (w / h < .8 ? 66 : 52); camera.updateProjectionMatrix();
  focusR.setSize(w, h, false); fcam.aspect = w / h; fcam.updateProjectionMatrix();
}

/* ================= camera / walking ================= */
const cam = { x: 0, z: 8.6, yaw: 0, pitch: .02 };
const goal = { x: 0, z: 8.6, yaw: 0, pitch: .02 };
const BOUND = { x0: -1.25, x1: 1.25, z0: -4.25, z1: 5.9 };
let introT = -1, flight = null, intro = true;
const STATIONS = [ // walking order: in, left side front→back, back wall, right side back→front
  { id: "door", name: "כניסה", x: 0, z: mobile ? 3.4 : 5.3, yaw: mobile ? .18 : 0, pitch: mobile ? -.16 : -.04 },
  { id: "window", name: "החלון", x: .6, z: 3.6, yaw: Math.PI / 2 + .25, pitch: .02 },
  { id: "vitrine", name: "הוויטרינה", x: -.45, z: -.55, yaw: Math.PI / 2 - .12, pitch: -.36 },
  { id: "wall", name: "קיר האריזות", x: 0, z: innerWidth < 700 ? -2.75 : -3.55, yaw: 0, pitch: innerWidth < 700 ? .1 : .04 },
  { id: "fridges", name: "המקררים", x: .2, z: -1.65, yaw: -Math.PI / 2, pitch: -.12 },
  { id: "counter", name: "הדלפק", x: .35, z: 2.35, yaw: -Math.PI / 2 + .18, pitch: -.3 }
];
const ease = t => t < .5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2;
function flyTo(st, dur = 1.8) {
  const from = { ...goal };
  let dy = st.yaw - from.yaw; dy = Math.atan2(Math.sin(dy), Math.cos(dy));
  flight = { from, to: { x: st.x, z: st.z, yaw: from.yaw + dy, pitch: st.pitch }, t: 0, dur };
  stIdx = STATIONS.indexOf(st); updateNow();
  document.querySelectorAll("#shopStations button").forEach(b => { b.classList.toggle("on", b.dataset.st === st.id); if (b.dataset.st === st.id) b.scrollIntoView({ block: "nearest", inline: "center", behavior: "smooth" }); });
}
function clampGoal() { goal.x = Math.max(BOUND.x0, Math.min(BOUND.x1, goal.x)); goal.z = Math.max(BOUND.z0, Math.min(BOUND.z1, goal.z)); goal.pitch = Math.max(-.75, Math.min(.5, goal.pitch)); }
function walk(dist) { if (intro) return; flight = null; if (typeof markerPulse !== "undefined" && markerPulse) { markerPulse = 0; marker.visible = false; marker.material.opacity = .85; } goal.x -= Math.sin(goal.yaw) * dist; goal.z -= Math.cos(goal.yaw) * dist; clampGoal(); }

/* stations UI */
const stEl = document.getElementById("shopStations");
stEl.innerHTML = STATIONS.map(s => `<button type="button" data-st="${s.id}">${s.name}</button>`).join("");
function replayIntro() { // "כניסה" = watch the opening show again: back outside, doors close, then open and glide in
  flight = null; closeFocus(); intro = true; introT = 0; lastDk = 0; shop.classList.remove("ready");
  doorL.rotation.y = 0; doorR.rotation.y = 0; refreshShadows();
  Object.assign(goal, { x: 0, z: 8.6, yaw: 0, pitch: .02 }); Object.assign(cam, goal);
  document.querySelectorAll("#shopStations button").forEach(x => x.classList.toggle("on", x.dataset.st === "door")); stIdx = 0; updateNow();
}
stEl.addEventListener("click", e => { const b = e.target.closest("[data-st]"); if (!b || intro) return; closeFocus(); if (b.dataset.st === "door") { replayIntro(); return; } flyTo(STATIONS.find(s => s.id === b.dataset.st)); hideHint(); nextBtn.classList.remove("nudge"); });
let stIdx = 0;
const nowEl = document.getElementById("shopNow"), nextBtn = document.getElementById("shopNext");
function updateNow() { const st = STATIONS[stIdx]; nowEl.innerHTML = `<b>${st.name}</b><small>${stIdx + 1} מתוך ${STATIONS.length}</small>`; }
function goStation(i) { if (intro) return; closeFocus(); stIdx = (i + STATIONS.length) % STATIONS.length; flyTo(STATIONS[stIdx], 1.5); hideHint(); nextBtn.classList.remove("nudge"); }
nextBtn.onclick = () => goStation(stIdx + 1);
document.getElementById("shopPrev").onclick = () => goStation(stIdx - 1);

/* walk anywhere: tap the floor and glide there; a gold ring on the floor shows where you will go */
const floorPlane = new THREE.Plane(new THREE.Vector3(0, 1, 0), 0), floorHit = new THREE.Vector3();
const marker = new THREE.Mesh(new THREE.RingGeometry(.15, .19, 48), new THREE.MeshBasicMaterial({ color: 0xe3c389, transparent: true, opacity: .85, depthWrite: false }));
marker.rotation.x = -Math.PI / 2; marker.position.y = .006; marker.visible = false; marker.renderOrder = 5; scene.add(marker);
let markerPulse = 0;
function floorPoint() { if (!ray.ray.intersectPlane(floorPlane, floorHit)) return null; const d = Math.hypot(floorHit.x - camera.position.x, floorHit.z - camera.position.z); if (d > 9 || d < .25) return null; return { x: Math.max(BOUND.x0, Math.min(BOUND.x1, floorHit.x)), z: Math.max(BOUND.z0, Math.min(BOUND.z1, floorHit.z)) }; }
function walkTo(pt) {
  const from = { ...goal }; const d = Math.hypot(pt.x - from.x, pt.z - from.z); if (d < .1) return;
  flight = { from, to: { x: pt.x, z: pt.z, yaw: from.yaw, pitch: Math.max(from.pitch, -.2) }, t: 0, dur: Math.min(1.8, Math.max(.6, d * .42)) };
  marker.position.x = pt.x; marker.position.z = pt.z; marker.visible = true; markerPulse = 1; hideHint(); nextBtn.classList.remove("nudge");
}
/* pointer: drag to look, tap the floor to walk, tap a cake to see it */
const ray = new THREE.Raycaster(), ndc = new THREE.Vector2(); ray.params.Line.threshold = .001;
let down = null, moved = 0, hoverId = null, lastPick = 0;
const canvasEl = renderer.domElement;
canvasEl.addEventListener("pointerdown", e => { if (focusOn) return; down = { x: e.clientX, y: e.clientY, touch: e.pointerType === "touch" }; moved = 0; canvasEl.setPointerCapture(e.pointerId); flight = null; markerPulse = 0; marker.visible = false; marker.material.opacity = .85; });
canvasEl.addEventListener("pointermove", e => {
  if (down) {
    const dx = e.clientX - down.x, dy = e.clientY - down.y; down.x = e.clientX; down.y = e.clientY; moved += Math.abs(dx) + Math.abs(dy);
    if (!intro) {
      goal.yaw += dx * .0042;
      goal.pitch += dy * .003; // drag only looks around; moving is done with the arrows
      clampGoal(); hideHint();
    }
    tipEl.classList.remove("on");
  } else if (e.pointerType !== "touch") { const t = performance.now(); if (t - lastPick > 90) { lastPick = t; pick(e, false); } }
});
canvasEl.addEventListener("pointerup", e => { if (down && moved < 8) pick(e, true); down = null; });
canvasEl.addEventListener("pointercancel", () => down = null);
// mouse wheel = walk forward / back freely
canvasEl.addEventListener("wheel", e => { e.preventDefault(); if (intro || focusOn) return; walk(Math.max(-.35, Math.min(.35, -e.deltaY * .0025))); hideHint(); }, { passive: false });
canvasEl.addEventListener("pointerleave", () => { if (!markerPulse) marker.visible = false; });
addEventListener("keydown", e => {
  if (!shop.classList.contains("on") || focusOn) return;
  if (/input|textarea|select/i.test(document.activeElement?.tagName || "")) return;
  const k = e.key;
  if (k === "ArrowUp" || k === "w" || k === "W") { walk(.3); e.preventDefault(); }
  if (k === "ArrowDown" || k === "s" || k === "S") { walk(-.3); e.preventDefault(); }
  if (k === "ArrowLeft" || k === "a" || k === "A") { flight = null; goal.yaw += .14; e.preventDefault(); }
  if (k === "ArrowRight" || k === "d" || k === "D") { flight = null; goal.yaw -= .14; e.preventDefault(); }
});
function pick(e, click) {
  if (intro) return;
  const r = canvasEl.getBoundingClientRect(); ndc.set((e.clientX - r.left) / r.width * 2 - 1, -(e.clientY - r.top) / r.height * 2 + 1);
  ray.setFromCamera(ndc, camera);
  const hit = ray.intersectObjects(pickables, true).find(h => h.object.visible && !h.object.isLine && !(h.object.material && h.object.material.transparent && h.object.material.opacity < .3));
  let id = null, obj = null;
  if (hit && hit.distance < 6.5) {
    if (hit.object.isInstancedMesh && hit.object.userData.pids) { id = hit.object.userData.pids[hit.instanceId]; obj = hit.object.userData.owners[hit.instanceId]; }
    else { obj = hit.object; while (obj && !obj.userData.pid) obj = obj.parent; id = obj?.userData.pid || null; }
  }
  const fp = id ? null : floorPoint();
  if (click) { if (id) openFocus(obj, id); else if (fp) walkTo(fp); return; }
  if (!markerPulse) { marker.visible = !!fp; if (fp) { marker.position.x = fp.x; marker.position.z = fp.z; } }
  if (id !== hoverId) { hoverId = id; canvasEl.style.cursor = id ? "pointer" : "grab"; }
  if (id) { const p = P(id); tipEl.innerHTML = `<b>${p.name}</b><span>${PT(p, true)}</span><i>לחצו לפרטים</i>`; tipEl.style.transform = `translate(${e.clientX - r.left}px, ${e.clientY - r.top}px)`; tipEl.classList.add("on"); }
  else tipEl.classList.remove("on");
}
let hintHidden = false;
function hideHint() { if (hintHidden) return; hintHidden = true; document.getElementById("shopHint").classList.add("off"); }

/* ================= focus view: product floats out, room blurs ================= */
const focusR = new THREE.WebGLRenderer({ canvas: focusCanvas, antialias: true, alpha: true });
focusR.setPixelRatio(Math.min(devicePixelRatio, 2)); focusR.outputColorSpace = THREE.SRGBColorSpace; focusR.toneMapping = THREE.ACESFilmicToneMapping; focusR.toneMappingExposure = 1.0;
const fscene = new THREE.Scene(); const fpm = new THREE.PMREMGenerator(focusR);
fscene.environment = fpm.fromScene(new RoomEnvironment(), .04).texture;
fscene.add(new THREE.HemisphereLight(0xfff8f4, 0x8a7a78, 1.0));
{ const fill = new THREE.DirectionalLight(0xffffff, 1.3); fill.position.set(2.5, 1.2, 4); fscene.add(fill); }
const fkey = new THREE.DirectionalLight(0xfff1e0, 2.2); fkey.position.set(-2, 4, 5); fscene.add(fkey);
const frim = new THREE.DirectionalLight(0xffc8d8, 1.6); frim.position.set(3, 2, -4); fscene.add(frim);
const fcam = new THREE.PerspectiveCamera(28, 1, .01, 50); fcam.position.set(0, .35, 4.2); fcam.lookAt(0, 0, 0);
const pivot = new THREE.Group(); fscene.add(pivot);
const fBase = new THREE.Vector3(), fFrom = new THREE.Vector3(); let fDirty = false, fFromScale = .2, fFromYaw = 0;
let focusOn = false, fT = 0, fSpin = 0, fVel = 0, fDrag = null, fTilt = .35;
function openFocus(obj, id) {
  const p = P(id); if (!p) return;
  focusOn = true; fT = 0; fSpin = 0; fVel = 0; tipEl.classList.remove("on"); hoverId = null;
  pivot.clear();
  const c = (obj.userData.proto || obj).clone(true); c.position.set(0, 0, 0); c.rotation.set(0, 0, 0); c.scale.setScalar(1);
  c.traverse(o => { if (o.isLight) o.visible = false; });
  const box = new THREE.Box3().setFromObject(c), size = box.getSize(new THREE.Vector3()), ctr = box.getCenter(new THREE.Vector3());
  const s = 1.35 / Math.max(size.x, size.y * 1.1, size.z); c.scale.setScalar(s); c.position.set(-ctr.x * s, -ctr.y * s, -ctr.z * s);
  pivot.add(c);
  fTilt = size.y < Math.max(size.x, size.z) * .5 ? .55 : .18;
  const wide = innerWidth > 860; fBase.set(wide ? -.72 : 0, wide ? 0 : .36, 0);
  // where the product sits on screen right now → start the animation exactly there
  const wb = new THREE.Box3().setFromObject(obj);
  const wc = obj.getWorldPosition(new THREE.Vector3()); if (!wb.isEmpty()) wb.getCenter(wc);
  camera.updateMatrixWorld(); const ndcP = wc.clone().project(camera); const dist = Math.max(.3, camera.position.distanceTo(wc));
  const behind = !isFinite(ndcP.x) || !isFinite(ndcP.y) || ndcP.z > 1 || ndcP.z < -1; ndcP.x = behind ? 0 : Math.max(-1.3, Math.min(1.3, ndcP.x)); ndcP.y = behind ? -1.2 : Math.max(-1.3, Math.min(1.3, ndcP.y));
  const tanM = Math.tan(THREE.MathUtils.degToRad(camera.fov / 2)), tanF = Math.tan(THREE.MathUtils.degToRad(fcam.fov / 2));
  fFrom.set(ndcP.x * tanF * fcam.aspect * fcam.position.z, ndcP.y * tanF * fcam.position.z, 0);
  const objR = Math.max(size.x, size.y, size.z); fFromScale = Math.max(.06, Math.min(.7, (objR / (dist * tanM)) / (1.35 / (fcam.position.z * tanF)))); if (!isFinite(fFromScale) || behind) fFromScale = .2;
  const wq = new THREE.Quaternion(); obj.getWorldQuaternion(wq); fFromYaw = new THREE.Euler().setFromQuaternion(wq, "YXZ").y - cam.yaw; if (!isFinite(fFromYaw)) fFromYaw = 0;
  // card
  const gal = p.gallery || (p.img ? [p.img] : []);
  cardEl.innerHTML = `<button type="button" class="sc-x" aria-label="סגירה">✕</button><div class="sc-eyebrow">${(OSH.CATS || {})[p.cat] || "מתוקים של אושר"}</div><h3>${p.name}</h3><div class="sc-price">${PT(p)}<small>${p.price && p.unit ? " " + p.unit : ""}</small></div><p>${p.desc}</p>${p.meta ? `<div class="sc-meta">${p.meta}</div>` : ""}${gal.length ? `<div class="sc-photos">${gal.slice(0, 6).map((g, i) => `<button type="button" data-ph="${i}" aria-label="הגדלת תמונה"><img src="${thumb(g)}" alt=""></button>`).join("")}</div>` : ""}<div class="sc-btns"><button type="button" class="sc-order">להזמנה</button><button type="button" class="sc-back">חזרה לקונדיטוריה</button></div><div class="sc-hint">גררו כדי לסובב</div>`;
  cardEl.querySelector(".sc-order").onclick = () => { document.body.classList.add("shop-modal"); OSH.openModal?.(id); };
  cardEl.querySelector(".sc-back").onclick = closeFocus; cardEl.querySelector(".sc-x").onclick = closeFocus;
  cardEl.querySelectorAll("[data-ph]").forEach(b => b.onclick = () => window.openLB?.(gal.map(src => ({ src, cap: p.name, pid: id })), +b.dataset.ph));
  shop.classList.add("focus");
  cardEl.querySelector(".sc-order").focus({ preventScroll: true });
}
function closeFocus() { if (!focusOn) return; focusOn = false; shop.classList.remove("focus"); }
let fDown = null;
focusCanvas.addEventListener("pointerdown", e => { fDrag = e.clientX; fDown = { x: e.clientX, y: e.clientY }; focusCanvas.setPointerCapture(e.pointerId); });
focusCanvas.addEventListener("pointermove", e => { if (fDrag === null) return; fVel = (e.clientX - fDrag) * .01; fSpin += fVel; fDrag = e.clientX; });
focusCanvas.addEventListener("pointerup", e => {
  fDrag = null;
  if (fDown && Math.hypot(e.clientX - fDown.x, e.clientY - fDown.y) < 6) { // a tap, not a drag
    const r = focusCanvas.getBoundingClientRect(); ndc.set((e.clientX - r.left) / r.width * 2 - 1, -(e.clientY - r.top) / r.height * 2 + 1);
    ray.setFromCamera(ndc, fcam); if (!ray.intersectObject(pivot, true).length) closeFocus();
  }
  fDown = null;
});
focusCanvas.addEventListener("click", e => { if (Math.abs(fVel) < .002 && e.target === focusCanvas) { /* click on empty space closes */ } });
addEventListener("keydown", e => { if (e.key === "Escape" && focusOn && !document.querySelector("#modal.on")) closeFocus(); });

/* ================= loop ================= */
const ovEl = document.getElementById("overlay");
let running = false, last = 0, time = 0, prSteps = 0, lastDk = 0, kick = 30, idleT = 0, skipped = false, prPending = false; const lastCam = { x: NaN, z: 0, yaw: 0, pitch: 0 };
const wake = () => { kick = Math.max(kick, 8); };
["pointermove", "pointerdown", "pointerup", "wheel", "keydown", "resize"].forEach(ev => addEventListener(ev, wake, { passive: true })); const perf = { n: 0, sum: 0 };
function frame(now) {
  if (!running) return;
  requestAnimationFrame(frame);
  if (document.hidden || ovEl?.classList.contains("on")) { last = now; return; }
  const dt = Math.min(.05, (now - last) / 1000 || .016); last = now; time += dt;
  // intro: approach the storefront, doors swing open, glide inside
  if (intro) {
    if (introT < 0) introT = 0;
    introT += shop.classList.contains("poster") ? 0 : dt * (still() ? 10 : 1);
    const T = 2.0, k = ease(Math.min(1, introT / T));
    goal.x = 0; goal.z = 8.6 + (STATIONS[0].z - 8.6) * k; goal.yaw = Math.sin(k * Math.PI) * .06; goal.pitch = .02 - k * .06;
    const dk = ease(Math.min(1, Math.max(0, (introT - .1) / 1.1)));
    doorL.rotation.y = -dk * 1.45; doorR.rotation.y = dk * 1.45;
    if (dk > 0 && (dk >= 1 ? lastDk < 1 : dk - lastDk > .12)) { refreshShadows(); lastDk = dk; } // a few shadow refreshes while the doors swing, not one every frame
    Object.assign(cam, goal);
    if (introT >= T) { intro = false; shop.classList.add("ready"); flyTo(STATIONS[0], .01); nextBtn.classList.add("nudge"); setTimeout(hideHint, 6000); }
  } else if (flight) {
    flight.t += dt / flight.dur; const k = ease(Math.min(1, flight.t));
    for (const key of ["x", "z", "yaw", "pitch"]) goal[key] = flight.from[key] + (flight.to[key] - flight.from[key]) * k;
    if (flight.t >= 1) flight = null;
    if (markerPulse) { marker.material.opacity = .85 * Math.max(0, 1 - flight?.t || 0); if (!flight) { markerPulse = 0; marker.visible = false; marker.material.opacity = .85; } }
  }
  const f = intro ? 1 : 1 - Math.pow(.0009, dt);
  cam.x += (goal.x - cam.x) * f; cam.z += (goal.z - cam.z) * f; cam.yaw += (goal.yaw - cam.yaw) * f; cam.pitch += (goal.pitch - cam.pitch) * f;
  const breathe = 0;
  camera.position.set(cam.x + Math.sin(time * .5) * .006 * breathe, 1.6 + Math.sin(time * .9) * .005 * breathe, cam.z);
  camera.rotation.set(cam.pitch + Math.sin(time * .37) * .003 * breathe, cam.yaw + Math.sin(time * .29) * .004 * breathe, Math.sin(time * .41) * .0025 * breathe);
  // draw only when something on screen can have changed: a still shop costs nothing (no heat → the phone doesn't throttle → no stutters later)
  const moved = Math.abs(cam.x - lastCam.x) + Math.abs(cam.z - lastCam.z) + Math.abs(cam.yaw - lastCam.yaw) + Math.abs(cam.pitch - lastCam.pitch) > 1e-5;
  idleT += dt;
  if (!(moved || intro || flight || focusOn || fT > 0 || kick > 0 || renderer.shadowMap.needsUpdate || marker.visible || idleT > .5)) { skipped = true; return; }
  const wasSkipped = skipped; skipped = false;
  if (kick > 0) kick--; idleT = 0; lastCam.x = cam.x; lastCam.z = cam.z; lastCam.yaw = cam.yaw; lastCam.pitch = cam.pitch;
  // (the first frame after a pause looks slow: don't count it)
  // measure while walking too (that's when it matters), but only switch quality once standing still
  if (!wasSkipped && !intro && !focusOn && !down && prSteps < 2) { perf.n++; perf.sum += dt; if (perf.n === 60) { if (perf.sum / 60 > .022 && PR > 1.05) prPending = true; perf.n = 0; perf.sum = 0; } }
  if (prPending && !flight && !intro && !down) { prPending = false; PR = Math.max(1, PR * .82); prSteps++; renderer.setPixelRatio(PR); resize(); }
  composer.render(dt); // (quality changes happen above, before drawing, and never mid-move: no black frame)
  if (focusOn || fT > 0) {
    fT = Math.max(0, Math.min(1, fT + (focusOn ? dt / .62 : -dt / .36)));
    if (fDrag === null) { fVel *= .94; fSpin += fVel + (still() && false ? 0 : dt * .35 * fT); }
    const k = focusOn ? 1 - Math.pow(1 - fT, 3) : fT * fT * (3 - 2 * fT); // out: ease-out cubic · back: smoothstep
    const sc = innerWidth > 860 ? 1 : .56;
    pivot.rotation.set(fTilt * k, fFromYaw * (1 - k) + fSpin * k, 0);
    pivot.scale.setScalar(fFromScale + (sc - fFromScale) * k);
    const lift = Math.sin(k * Math.PI) * .18; // a gentle arc, not a jump
    pivot.position.set(fFrom.x + (fBase.x - fFrom.x) * k, fFrom.y + (fBase.y - fFrom.y) * k + lift + Math.sin(time * 1.3) * .02 * breathe * k, 0);
    focusR.render(fscene, fcam); fDirty = true;
    if (!focusOn && fT === 0) { focusR.clear(); fDirty = false; pivot.clear(); }
  } else if (fDirty) { focusR.clear(); fDirty = false; }
}

/* ================= open / close ================= */
let built = false;
async function start() {
  resize();
  const t0 = performance.now();
  try { await Promise.race([Promise.all(["700 40px 'Frank Ruhl Libre'", "italic 700 40px 'Frank Ruhl Libre'", "700 40px Assistant", "600 40px Assistant", "italic 400 40px 'Cormorant Garamond'"].map(f => document.fonts.load(f, "אבג abc"))), new Promise(r => setTimeout(r, 1500))]); } catch (e) { }
  loadBar.style.transform = "scaleX(.12)";
  const T = window.__T = {}; let tt = performance.now(); const lap = k => { const n = performance.now(); T[k] = Math.round(n - tt); tt = n; };
  lap("fonts"); await buildAll(); lap("build");
  contactShadows();
  loadBar.style.transform = "scaleX(.8)"; await tick();
  optimize(); tuneMaterials(); lap("optimize");
  renderer.setRenderTarget(rt); // the shop is always drawn through the composer: compile exactly those shader variants (not the on-screen ones)
  try { await Promise.race([renderer.compileAsync(scene, camera), new Promise(r => setTimeout(r, 4000))]); } catch (e) { renderer.compile(scene, camera); }
  renderer.setRenderTarget(null);
  lap("compile"); bakeEnv(); tuneMaterials(); refreshShadows(); lap("env");
  loadBar.style.transform = "scaleX(1)";
  built = true; window.__shopBuildMs = Math.round(performance.now() - t0);
  dispatchEvent(new Event("osh-shop-ready"));
  setTimeout(() => loadEl.classList.add("done"), 120);
}
let readyP = null; const ensure = () => readyP || (readyP = start());
const ready = { then: f => ensure().then(f) };
function open(skipIntro) {
  shop.classList.add("on"); document.documentElement.classList.add("in-shop"); document.body.classList.add("in-shop");
  resize();
  if (skipIntro) { intro = false; shop.classList.add("ready"); ready.then(() => { doorL.rotation.y = -1.45; doorR.rotation.y = 1.45; }); Object.assign(goal, STATIONS[0]); Object.assign(cam, STATIONS[0]); }
  else { intro = true; introT = -1; lastDk = 0; Object.assign(cam, { x: 0, z: 8.6, yaw: 0, pitch: .02 }); }
  ready.then(() => { kick = 30; if (!running) { running = true; last = performance.now(); requestAnimationFrame(frame); } });
  setTimeout(() => document.getElementById("shopExit").focus({ preventScroll: true }), 50);
}
function close() {
  closeFocus(); shop.classList.remove("on"); document.documentElement.classList.remove("in-shop"); document.body.classList.remove("in-shop", "shop-modal");
  running = false; window.scrollTo({ top: 0 }); dispatchEvent(new Event("osh-shop-closed"));
}
document.getElementById("shopExit").onclick = close;
document.getElementById("shopLoadSkip").onclick = close;
document.querySelectorAll("[data-shop]").forEach(b => b.addEventListener("click", e => { e.preventDefault(); open(true); }));
document.getElementById("shopSkipIntro").onclick = () => { if (intro) { introT = 99; } };
addEventListener("resize", () => { if (shop.classList.contains("on")) resize(); });
// modal closed while inside the shop → back to the shop
new MutationObserver(() => { if (!document.querySelector("#modal.on")) document.body.classList.remove("shop-modal"); }).observe(document.getElementById("modal"), { attributes: true, attributeFilter: ["class"] });

window.OSH_SHOP = { open, close, flyTo: id => flyTo(STATIONS.find(s => s.id === id)) };
const QS = new URLSearchParams(location.search);
if (QS.get("shopcam")) { // לבדיקות: ?shopcam=vitrine&shopfocus=frenoy
  open(true); const st = STATIONS.find(s => s.id === QS.get("shopcam")) || STATIONS[0]; Object.assign(goal, st); Object.assign(cam, st); stIdx = STATIONS.indexOf(st); updateNow();
  if (QS.get("yaw")) { goal.yaw = cam.yaw = +QS.get("yaw"); } if (QS.get("cz")) { goal.z = cam.z = +QS.get("cz"); } if (QS.get("cx")) { goal.x = cam.x = +QS.get("cx"); } if (QS.get("pitch")) { goal.pitch = cam.pitch = +QS.get("pitch"); }
  ready.then(() => { loadEl.classList.add("done"); const f = QS.get("shopfocus"); if (f) { const o = clickables.find(c => c.userData.pid === f); o && openFocus(o, f); } });
} else if (QS.get("poster")) { shop.classList.add("poster"); document.documentElement.classList.add("poster"); open(false); introT = 0; ready.then(() => { loadEl.classList.add("done"); intro = true; introT = 0; }); }
else if (QS.get("introt")) { open(false); introT = +QS.get("introt"); }
else if (!location.hash.startsWith("#p=") && !shop.dataset.noauto) open(false);
