import * as THREE from "three";
import { RoomEnvironment } from "three/addons/environments/RoomEnvironment.js";

/* ============ עוגת פרנוי של אושרת בתלת־ממד: שכבות שעולות לגובה ============ */
const host = document.getElementById("cake3d");
const stage = host.parentElement;
const labelsEl = document.getElementById("layerLabels");

let renderer;
try { renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true, powerPreference: "high-performance" }); }
catch (e) { stage.classList.add("no-webgl"); throw e; }
renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
const MAX_ANISO = renderer.capabilities.getMaxAnisotropy();
const isStill = () => matchMedia("(prefers-reduced-motion: reduce)").matches || document.documentElement.classList.contains("a11y-still");
renderer.outputColorSpace = THREE.SRGBColorSpace;
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = 0.95;
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFSoftShadowMap;
host.appendChild(renderer.domElement);

const scene = new THREE.Scene();
const pmrem = new THREE.PMREMGenerator(renderer);
scene.environment = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
const camera = new THREE.PerspectiveCamera(30, 1, 0.1, 100);

scene.add(new THREE.HemisphereLight(0xfff4ee, 0x8a6a6a, 0.35));
const key = new THREE.DirectionalLight(0xfff3e8, 2.3);
key.position.set(-4, 8, 6); key.castShadow = true;
key.shadow.mapSize.setScalar(innerWidth > 700 ? 4096 : 2048);
Object.assign(key.shadow.camera, { left: -4, right: 4, top: 5, bottom: -3, near: 1, far: 25 });
key.shadow.bias = -0.0004; key.shadow.normalBias = 0.02; key.shadow.radius = 5;
scene.add(key);
const rim = new THREE.DirectionalLight(0xffd2b8, 1.4); rim.position.set(5, 3, -6); scene.add(rim);
const fillL = new THREE.DirectionalLight(0xffe6ee, 0.55); fillL.position.set(4, 2, 6); scene.add(fillL);

/* ---------- procedural textures ---------- */
const rnd = (() => { let s = 11; return () => (s = (s * 16807) % 2147483647) / 2147483647; })();
function canvas(w, h, draw) { const c = document.createElement("canvas"); c.width = w; c.height = h; draw(c.getContext("2d"), w, h); return c; }
function tex(c, rx = 1, ry = 1, color = true) {
  const t = new THREE.CanvasTexture(c); t.wrapS = t.wrapT = THREE.RepeatWrapping; t.repeat.set(rx, ry);
  if (color) t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = MAX_ANISO; return t;
}

// white chocolate glaze marbled with dark chocolate (top of the cake)
const marble = tex(canvas(2048, 2048, (g) => { g.scale(2, 2); const w = 1024, h = 1024;
  const bg = g.createRadialGradient(w / 2, h / 2, 50, w / 2, h / 2, w / 2);
  bg.addColorStop(0, "#f6e9bd"); bg.addColorStop(1, "#ecd99c");
  g.fillStyle = bg; g.fillRect(0, 0, w, h);
  const swirl = (lw, color, alpha, n) => {
    g.strokeStyle = color; g.globalAlpha = alpha; g.lineCap = "round"; g.lineJoin = "round";
    for (let i = 0; i < n; i++) {
      let x = rnd() * w, y = rnd() * h, ang = rnd() * 7;
      g.lineWidth = lw * (.5 + rnd());
      g.beginPath(); g.moveTo(x, y);
      for (let k = 0; k < 7; k++) {
        ang += (rnd() - .5) * 2.4; const d = 40 + rnd() * 90;
        const cx = x + Math.cos(ang) * d * .6, cy = y + Math.sin(ang) * d * .6;
        x += Math.cos(ang) * d; y += Math.sin(ang) * d;
        g.quadraticCurveTo(cx, cy, x, y);
        if (lw > 6) g.lineWidth = Math.max(4, g.lineWidth * (.8 + rnd() * .35));
      }
      g.stroke();
    }
    g.globalAlpha = 1;
  };
  g.filter = "blur(2px)"; swirl(44, "#3b1c12", .95, 34);
  g.filter = "blur(1px)"; swirl(14, "#4a2416", .9, 50);
  swirl(10, "#f4e6b8", .7, 22);                 // feathering of the white chocolate through the dark
  g.filter = "none"; swirl(1.6, "#7a3d22", .7, 70); // thin veins
  for (let i = 0; i < 90; i++) { g.fillStyle = `rgba(214,90,130,${.4 + rnd() * .4})`; g.beginPath(); g.arc(rnd() * w, rnd() * h, 1 + rnd() * 2.2, 0, 7); g.fill(); }
}));

// pink raspberry mousse (side), with darker berry flecks
const mousseMap = tex(canvas(1024, 256, (g, w, h) => {
  const gr = g.createLinearGradient(0, 0, 0, h); gr.addColorStop(0, "#efb1c3"); gr.addColorStop(1, "#e494ac");
  g.fillStyle = gr; g.fillRect(0, 0, w, h);
  for (let i = 0; i < 900; i++) { g.fillStyle = `rgba(255,255,255,${rnd() * .18})`; g.beginPath(); g.arc(rnd() * w, rnd() * h, rnd() * 2.5 + .5, 0, 7); g.fill(); }
  for (let i = 0; i < 70; i++) { g.fillStyle = `rgba(${90 + rnd() * 60},20,45,${.4 + rnd() * .4})`; g.beginPath(); g.ellipse(rnd() * w, rnd() * h, 1.5 + rnd() * 3, 1 + rnd() * 2, rnd() * 3, 0, 7); g.fill(); }
}), 3, 1);
const mousseTop = tex(canvas(512, 512, (g, w, h) => {
  g.fillStyle = "#eaa3b8"; g.fillRect(0, 0, w, h);
  for (let i = 0; i < 700; i++) { g.fillStyle = `rgba(255,255,255,${rnd() * .15})`; g.beginPath(); g.arc(rnd() * w, rnd() * h, rnd() * 3 + .5, 0, 7); g.fill(); }
  for (let i = 0; i < 60; i++) { g.fillStyle = `rgba(110,20,45,${.35 + rnd() * .4})`; g.beginPath(); g.arc(rnd() * w, rnd() * h, 1 + rnd() * 3, 0, 7); g.fill(); }
}));
const softBump = tex(canvas(256, 256, (g, w, h) => {
  g.fillStyle = "#808080"; g.fillRect(0, 0, w, h);
  for (let i = 0; i < 1500; i++) { g.fillStyle = `rgba(${rnd() < .5 ? "0,0,0" : "255,255,255"},${rnd() * .12})`; g.beginPath(); g.arc(rnd() * w, rnd() * h, rnd() * 3 + .5, 0, 7); g.fill(); }
}), 3, 1, false);

// buttery biscuit crumb base
function crumbDraw(g, w, h, gray) {
  g.fillStyle = gray ? "#8a8a8a" : "#c89458"; g.fillRect(0, 0, w, h);
  for (let i = 0; i < 6500; i++) {
    const r = rnd() ** 2 * 4 + .5;
    g.fillStyle = gray ? `rgba(${rnd() < .55 ? "0,0,0" : "255,255,255"},${.25 + rnd() * .5})` : (rnd() < .5 ? `rgba(120,70,30,${.3 + rnd() * .5})` : `rgba(240,200,140,${.3 + rnd() * .5})`);
    g.beginPath(); g.ellipse(rnd() * w, rnd() * h, r, r * (.5 + rnd() * .7), rnd() * 3, 0, 7); g.fill();
  }
}
const crumbMap = tex(canvas(512, 512, (g, w, h) => crumbDraw(g, w, h, false)), 4, 1);
const crumbBump = tex(canvas(512, 512, (g, w, h) => crumbDraw(g, w, h, true)), 4, 1, false);
const crumbTopMap = tex(canvas(512, 512, (g, w, h) => crumbDraw(g, w, h, false)));

// freeze-dried raspberry cross-section
const raspInner = tex(canvas(256, 256, (g, w, h) => {
  g.fillStyle = "#9e1734"; g.fillRect(0, 0, w, h);
  for (let ring = 0; ring < 4; ring++) {
    const n = 8 + ring * 7, rr = 18 + ring * 26;
    for (let i = 0; i < n; i++) {
      const a = i / n * Math.PI * 2 + ring, x = w / 2 + Math.cos(a) * rr, y = h / 2 + Math.sin(a) * rr;
      g.fillStyle = `rgba(${140 + rnd() * 45},${15 + rnd() * 20},${45 + rnd() * 20},.9)`; g.beginPath(); g.arc(x, y, 9 + rnd() * 5, 0, 7); g.fill();
      g.strokeStyle = "rgba(240,150,170,.35)"; g.lineWidth = 1.2; g.stroke();
    }
  }
  g.fillStyle = "#3a0612"; g.beginPath(); g.arc(w / 2, h / 2, 13, 0, 7); g.fill();
}));

const M = {
  glazeTop: new THREE.MeshPhysicalMaterial({ map: marble, roughness: .16, clearcoat: 1, clearcoatRoughness: .05 }),
  glazeSide: new THREE.MeshPhysicalMaterial({ color: 0xefdc9f, roughness: .2, clearcoat: 1, clearcoatRoughness: .08 }),
  mousseSide: new THREE.MeshPhysicalMaterial({ map: mousseMap, bumpMap: softBump, bumpScale: .5, roughness: .62, sheen: .6, sheenColor: 0xffd6e0 }),
  mousseTop: new THREE.MeshPhysicalMaterial({ map: mousseTop, roughness: .62, sheen: .6, sheenColor: 0xffd6e0 }),
  crumbSide: new THREE.MeshStandardMaterial({ map: crumbMap, bumpMap: crumbBump, bumpScale: 2.2, roughness: .95 }),
  crumbTop: new THREE.MeshStandardMaterial({ map: crumbTopMap, bumpMap: crumbBump, bumpScale: 2.2, roughness: .95 }),
  chocShell: new THREE.MeshPhysicalMaterial({ color: 0x2c140c, roughness: .35, clearcoat: .6 }),
  whiteChoc: new THREE.MeshStandardMaterial({ color: 0xfbf3e6, roughness: .5 }),
  raspInner: new THREE.MeshStandardMaterial({ map: raspInner, color: 0x9a5862, roughness: .85 }),
  acetate: new THREE.MeshPhysicalMaterial({ color: 0xffffff, roughness: .04, metalness: 0, clearcoat: 1, transparent: true, opacity: .14, side: THREE.DoubleSide, depthWrite: false }),
  ribbon: new THREE.MeshPhysicalMaterial({ color: 0xf6b9cb, roughness: .32, sheen: 1, sheenColor: 0xffffff, sheenRoughness: .3, side: THREE.DoubleSide, transparent: true }),
  porcelain: new THREE.MeshPhysicalMaterial({ color: 0xfbf7f3, roughness: .16, clearcoat: 1 }),
  gold: new THREE.MeshStandardMaterial({ color: 0xe0b768, metalness: 1, roughness: .22 }),
  board: new THREE.MeshStandardMaterial({ color: 0xd9b06a, metalness: .95, roughness: .28 })
};

/* ---------- scene graph ---------- */
const R = 1.55;
const mesh = (g, m) => { const o = new THREE.Mesh(g, m); o.castShadow = o.receiveShadow = true; return o; };
const polar = (r, a, y = 0) => new THREE.Vector3(r * Math.cos(a), y, -r * Math.sin(a));
const world = new THREE.Group(); scene.add(world);
const cake = new THREE.Group(); world.add(cake);

const plate = mesh(new THREE.CylinderGeometry(2.25, 2.17, .08, 96), M.porcelain); plate.position.y = -.07; world.add(plate);
const rimG = mesh(new THREE.TorusGeometry(2.23, .028, 12, 128), M.gold); rimG.rotation.x = Math.PI / 2; rimG.position.y = -.03; world.add(rimG);
const stem = mesh(new THREE.LatheGeometry([[.95, -1.25], [1, -1.2], [.4, -1.08], [.22, -.62], [.3, -.16], [.55, -.11]].map(([x, y]) => new THREE.Vector2(x, y)), 64), M.porcelain); world.add(stem);
const baseRim = mesh(new THREE.TorusGeometry(.98, .022, 10, 96), M.gold); baseRim.rotation.x = Math.PI / 2; baseRim.position.y = -1.22; world.add(baseRim);
const board = mesh(new THREE.CylinderGeometry(R + .2, R + .2, .03, 96), M.board); board.position.y = -.015; world.add(board);

// layers (bottom -> top): crumb base, raspberry mousse, marbled glaze, chocolate raspberries
const cyl = (h, side, top, r = R) => mesh(new THREE.CylinderGeometry(r, r, h, 160, 1), [side, top, top]);
// crumbly, slightly irregular biscuit edge (same noise for side + cap rim, so no seams)
function crumbBase() {
  const h = .2, g = new THREE.CylinderGeometry(R, R, h, 220, 8), pos = g.attributes.position, v = new THREE.Vector3();
  for (let i = 0; i < pos.count; i++) {
    v.fromBufferAttribute(pos, i); const r = Math.hypot(v.x, v.z); if (r < R - .001) continue;
    const a = Math.atan2(v.z, v.x), yy = v.y;
    const n = Math.sin(a * 53) * .45 + Math.sin(a * 131 + yy * 30) * .35 + Math.sin(a * 17 + yy * 11) * .2;
    const k = 1 + n * .007 - (yy > h / 2 - .01 ? .006 : 0);
    pos.setXYZ(i, v.x * k, v.y + (yy > h / 2 - .01 ? n * .006 : 0), v.z * k);
  }
  g.computeVertexNormals();
  return mesh(g, [M.crumbSide, M.crumbTop, M.crumbTop]);
}
const LAYERS = [
  { h: .2, make: crumbBase, label: "בסיס עוגיות פריך וחמאתי" },
  { h: .62, make: () => cyl(.62, M.mousseSide, M.mousseTop, R - .005), label: "מוס פטל ורוד ואוורירי" },
  { h: .07, make: () => cyl(.07, M.glazeSide, M.glazeTop, R - .004), label: "ציפוי שוקולד לבן משויש במריר" },
  { h: .14, make: () => new THREE.Group(), label: "פטל מיובש מצופה שוקולד" }
];
const groups = []; let y = 0;
LAYERS.forEach(L => {
  const g = new THREE.Group(); g.userData = { base: y, h: L.h, label: L.label };
  const m = L.make(); m.position.y = L.h / 2; g.add(m);
  g.position.y = y; cake.add(g); groups.push(g);
  if (L.h > .1 || groups.length < 4) y += L.h;
});
const TOPY = groups[2].userData.base + .07;
groups[3].userData.base = TOPY; groups[3].position.y = TOPY;

// chocolate-coated freeze-dried raspberry halves on top
function raspHalf() {
  const g = new THREE.Group();
  const shell = mesh(new THREE.SphereGeometry(.13, 28, 16, 0, Math.PI * 2, 0, Math.PI / 2), M.chocShell); shell.rotation.x = Math.PI; g.add(shell);
  const ring = mesh(new THREE.CircleGeometry(.129, 40), M.chocShell); ring.rotation.x = -Math.PI / 2; ring.position.y = .001; g.add(ring);
  const white = mesh(new THREE.CircleGeometry(.112, 40), M.whiteChoc); white.rotation.x = -Math.PI / 2; white.position.y = .003; g.add(white);
  const red = mesh(new THREE.CircleGeometry(.094, 40), M.raspInner); red.rotation.x = -Math.PI / 2; red.position.y = .005; red.rotation.z = rnd() * 6; g.add(red);
  return g;
}
const tops = groups[3];
const spots = [];
for (let i = 0; i < 15; i++) {
  let p, ok = false, tries = 0;
  while (!ok && tries++ < 60) { const r = Math.sqrt(rnd()) * 1.28, a = rnd() * Math.PI * 2; p = polar(r, a); ok = spots.every(q => q.distanceTo(p) > .33); }
  spots.push(p);
  const h = raspHalf(); h.position.set(p.x, .085, p.z);
  h.rotation.set((rnd() - .5) * 1.3, rnd() * 6, (rnd() - .5) * 1.3); h.scale.setScalar(.95 + rnd() * .25);
  tops.add(h);
}

// clear acetate collar + pink satin ribbon with a bow (fades away while the cake opens)
const wrap = new THREE.Group(); cake.add(wrap);
const CAKE_H = TOPY;
const collar = new THREE.Mesh(new THREE.CylinderGeometry(R + .02, R + .02, CAKE_H + .1, 128, 1, true), M.acetate); collar.position.y = (CAKE_H + .1) / 2; wrap.add(collar);
const band = mesh(new THREE.CylinderGeometry(R + .03, R + .03, .12, 128, 1, true), M.ribbon); band.position.y = .48; wrap.add(band);
const bow = new THREE.Group();
const loopG = new THREE.TorusGeometry(.17, .045, 12, 40); loopG.scale(1, .55, .35);
[-1, 1].forEach(s => { const l = mesh(loopG, M.ribbon); l.position.set(s * .17, .02, 0); l.rotation.z = s * .25; bow.add(l); });
const knot = mesh(new THREE.SphereGeometry(.06, 16, 12), M.ribbon); knot.scale.set(1, .9, .6); bow.add(knot);
[-1, 1].forEach(s => { const t = mesh(new THREE.PlaneGeometry(.085, .42), M.ribbon); t.position.set(s * .1, -.2, .01); t.rotation.z = s * .35; bow.add(t); });
bow.position.copy(polar(R + .06, -Math.PI / 2 + .35, .48)); bow.lookAt(polar(4, -Math.PI / 2 + .35, .48)); wrap.add(bow);

// soft contact shadow where the cake meets the board
const ao = new THREE.Mesh(new THREE.PlaneGeometry(R * 2.7, R * 2.7), new THREE.MeshBasicMaterial({
  map: new THREE.CanvasTexture(canvas(256, 256, g => { const gr = g.createRadialGradient(128, 128, 70, 128, 128, 128); gr.addColorStop(0, "rgba(40,10,15,.55)"); gr.addColorStop(.75, "rgba(40,10,15,.18)"); gr.addColorStop(1, "rgba(40,10,15,0)"); g.fillStyle = gr; g.fillRect(0, 0, 256, 256); })),
  transparent: true, depthWrite: false }));
ao.rotation.x = -Math.PI / 2; ao.position.y = .002; world.add(ao);

/* shadow catcher + sugar sparkles */
const sh = new THREE.Mesh(new THREE.PlaneGeometry(14, 14), new THREE.ShadowMaterial({ opacity: .16 }));
sh.rotation.x = -Math.PI / 2; sh.position.y = -1.26; sh.receiveShadow = true; world.add(sh);
const SP = 70, spPos = new Float32Array(SP * 3), spSpd = new Float32Array(SP);
for (let i = 0; i < SP; i++) { const a = rnd() * 7, r = 2.2 + rnd() * 2.2; spPos.set([Math.cos(a) * r, -1 + rnd() * 5, Math.sin(a) * r], i * 3); spSpd[i] = .12 + rnd() * .3; }
const spGeo = new THREE.BufferGeometry(); spGeo.setAttribute("position", new THREE.BufferAttribute(spPos, 3));
const dot = canvas(64, 64, (g) => { const gr = g.createRadialGradient(32, 32, 0, 32, 32, 32); gr.addColorStop(0, "rgba(255,244,220,1)"); gr.addColorStop(.35, "rgba(216,184,128,.7)"); gr.addColorStop(1, "rgba(216,184,128,0)"); g.fillStyle = gr; g.fillRect(0, 0, 64, 64); });
const sparks = new THREE.Points(spGeo, new THREE.PointsMaterial({ size: .08, map: new THREE.CanvasTexture(dot), transparent: true, depthWrite: false, blending: THREE.AdditiveBlending }));
scene.add(sparks);

/* ---------- labels ---------- */
const labels = groups.map(g => {
  const el = document.createElement("div"); el.className = "ll";
  el.innerHTML = `<i class="ll-dot"></i><i class="ll-line"></i><span class="ll-txt" dir="rtl">${g.userData.label}</span>`;
  labelsEl.appendChild(el); return el;
});

/* ---------- layout ---------- */
let W = 1, H = 1, mobile = false;
function fit() {
  W = host.clientWidth; H = host.clientHeight; if (!W || !H) return;
  renderer.setSize(W, H, false); camera.aspect = W / H; mobile = W < 600;
  camera.updateProjectionMatrix();
}
new ResizeObserver(fit).observe(host); fit();

/* ---------- interaction: drag to orbit the camera ---------- */
let drag = null, dragVel = 0, dragAz = 0;
host.addEventListener("pointerdown", e => { drag = e.clientX; host.setPointerCapture(e.pointerId); renderer.domElement.style.cursor = "grabbing"; });
host.addEventListener("pointermove", e => { if (drag !== null) { const dx = e.clientX - drag; drag = e.clientX; dragVel = -dx * .006; dragAz += dragVel; } });
const endDrag = () => { drag = null; renderer.domElement.style.cursor = "grab"; };
host.addEventListener("pointerup", endDrag); host.addEventListener("pointercancel", endDrag);

/* ---------- cinematic timeline ----------
   0–4.6   slow orbit + push-in at a low, dramatic angle (assembled)
   4.6–6.6 layers rise while the camera cranes up and pulls back
   6.6–10.4 hold: slow lateral drift past the labelled layers
   10.4–12 layers settle while the camera moves to a high "top" shot
   12–13.6 ease back to the opening framing                         */
const KF = [ // t, elevation, distance, target y, fov
  [0, .34, 10.4, .42, 30],
  [4.6, .2, 7.9, .4, 25],
  [6.6, .2, 12.8, 1.3, 30],
  [10.4, .3, 12.3, 1.3, 30],
  [12.0, .72, 8.6, .42, 27],
  [13.6, .34, 10.4, .42, 30]
];
const CYCLE = 13.6, OUT0 = 4.6, OUT1 = 6.6, BACK0 = 10.4, BACK1 = 12.0;
const smooth = t => t * t * (3 - 2 * t);
const ease = t => t < .5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2;
const clamp = (v, a = 0, b = 1) => Math.max(a, Math.min(b, v));
function explodeAt(p) {
  if (p < OUT0) return 0; if (p < OUT1) return (p - OUT0) / (OUT1 - OUT0);
  if (p < BACK0) return 1; if (p < BACK1) return 1 - (p - BACK0) / (BACK1 - BACK0); return 0;
}
const shotOut = [0, 0, 0, 0];
function shot(p) {
  let i = 0; while (i < KF.length - 2 && p > KF[i + 1][0]) i++;
  const A = KF[i], B = KF[i + 1], k = ease(clamp((p - A[0]) / (B[0] - A[0])));
  for (let j = 0; j < 4; j++) shotOut[j] = A[j + 1] + (B[j + 1] - A[j + 1]) * k;
  return shotOut;
}
let clock = 0, last = performance.now(), visible = true;
document.getElementById("peekBtn").onclick = () => {
  const p = clock % CYCLE;
  if (p < OUT0 || p > BACK0) clock += ((OUT0 - p) + CYCLE) % CYCLE; else clock += BACK0 - p;
};
new IntersectionObserver(([e]) => { visible = e.isIntersecting; last = performance.now(); }).observe(host);

const ovEl = document.getElementById("overlay");
const tmp = new THREE.Vector3(), right = new THREE.Vector3(), lookAt = new THREE.Vector3();
const GAP = .55;
function frame(now) {
  requestAnimationFrame(frame);
  if (!visible || document.hidden || document.body.classList.contains("in-shop") || ovEl?.classList.contains("on")) { last = now; return; }
  const dt = Math.min(.05, (now - last) / 1000); last = now;
  const still = isStill();
  clock += still ? 0 : dt;
  const p = clock % CYCLE, E = still ? 0 : explodeAt(p), ke = smooth(E);
  world.position.y = still ? 0 : Math.sin(now / 1000 * 1.1) * .05;

  // layers rise one after the other
  groups.forEach((g, i) => {
    const k = smooth(clamp(E * 1.4 - i * .1));
    g.position.y = g.userData.base + k * GAP * i + (i === 3 ? k * .25 : 0);
  });
  // collar + ribbon fade out while open
  const kw = smooth(clamp(E * 2.2));
  M.acetate.opacity = .14 * (1 - kw); M.ribbon.opacity = 1 - kw;
  wrap.visible = kw < .99; wrap.position.y = -kw * .15;
  tops.children.forEach((c, i) => { c.position.y = .085 + smooth(clamp(E * 1.4 - .4)) * (.05 + (i % 3) * .06); });

  // cinematic camera
  if (drag === null) { dragAz += dragVel; dragVel *= .93; }
  const [el, dist0, ty, fov] = still ? [.34, 10.4, .42, 30] : shot(p);
  const az = -.35 + clock * .13 + dragAz;
  const dist = dist0 * (mobile ? 1.2 : 1);
  const t = now / 1000, hand = still ? 0 : 1;
  lookAt.set(Math.sin(t * .37) * .03 * hand, ty + Math.sin(t * .53) * .02 * hand, 0);
  camera.position.set(
    lookAt.x + dist * Math.cos(el) * Math.sin(az) + Math.sin(t * .71) * .05 * hand,
    lookAt.y + dist * Math.sin(el) + Math.sin(t * .9 + 1) * .035 * hand,
    dist * Math.cos(el) * Math.cos(az));
  camera.lookAt(lookAt);
  camera.rotateZ(Math.sin(t * .45) * .006 * hand);
  const f = fov + (mobile ? 5 : 0);
  if (Math.abs(camera.fov - f) > .01) { camera.fov = f; camera.updateProjectionMatrix(); }

  // labels next to each layer
  camera.updateMatrixWorld(); world.updateMatrixWorld();
  right.set(1, 0, 0).applyQuaternion(camera.quaternion);
  groups.forEach((g, i) => {
    const el = labels[i], show = clamp((E * 1.4 - i * .1 - .55) / .3);
    el.style.opacity = show;
    if (show <= 0) return;
    tmp.set(0, g.userData.h / 2, 0); g.localToWorld(tmp);
    tmp.addScaledVector(right, R + .15).project(camera);
    let x = (tmp.x * .5 + .5) * W; const yy = (-tmp.y * .5 + .5) * H;
    const w = el.offsetWidth || 160; if (x + w > W - 6) x = W - 6 - w;
    el.style.transform = `translate(${x}px,${yy}px) translateY(-50%)`;
  });

  const pos = spGeo.attributes.position;
  for (let i = 0; i < SP; i++) { let v = pos.getY(i) + spSpd[i] * dt; if (v > 4) v = -1; pos.setY(i, v); }
  pos.needsUpdate = true; sparks.rotation.y = clock * .04;

  renderer.render(scene, camera);
}
requestAnimationFrame(frame);
