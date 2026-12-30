// Holograms: a 3D holographic model floating over a small projector, like in the films.
// A hologram is described by a "spec" (name + a list of simple parts: boxes, cylinders, cones, spheres, rings…), so the
// same thing can be a landmark (Burj Khalifa is built in), an idea the AI turned into parts, or a saved project.
// You control it with the semicircle bar under it (slide to turn it; − and + to size it; buttons for info, layers,
// save and close), or with your hands: pinch and drag to turn, both hands to size, pinch a part to select it.
import * as THREE from 'three';
import { roundRectPath, text } from './glass.js';
import { icon } from './icons.js';

const CYAN = '#6fdcff';

// ------------------------------------------------------------------ the holographic look
// written without inverse() (WebGL1-safe): the model's own height comes in through a varying computed on the CPU side
const VERT2 = /* glsl */ `
uniform mat4 uHostInv;
varying vec3 vN, vV;
varying float vH;
void main(){
  vec4 w = modelMatrix * vec4(position, 1.0);
  vN = normalize(mat3(modelMatrix) * normal);
  vV = normalize(cameraPosition - w.xyz);
  vH = (uHostInv * w).y;
  gl_Position = projectionMatrix * viewMatrix * w;
}`;

const FRAG = /* glsl */ `
uniform vec3 uColor;
uniform float uTime, uReveal, uSel, uHover, uOpacity, uFill;
varying vec3 vN, vV;
varying float vH;
void main(){
  if (vH > uReveal) discard; // builds up from the projector
  float fres = pow(1.0 - abs(dot(normalize(vN), normalize(vV))), 2.2);
  float scan = 0.5 + 0.5 * sin(vH * 260.0 - uTime * 5.0);
  float band = smoothstep(0.035, 0.0, uReveal - vH) * step(uReveal, 1.02); // the bright line where it is being built
  float flick = 0.94 + 0.06 * sin(uTime * 37.0 + vH * 9.0);
  float a = (uFill + 0.55 * fres + 0.07 * scan + 1.2 * band) * flick;
  vec3 col = mix(uColor, vec3(1.0), 0.25 * fres + 0.6 * band);
  col = mix(col, vec3(1.0, 0.86, 0.45), uSel * 0.75);           // selected part: warm gold
  a += uSel * 0.18 + uHover * 0.12;
  gl_FragColor = vec4(col, a * uOpacity);
}`;

const LINE_FRAG = /* glsl */ `
uniform vec3 uColor;
uniform float uTime, uReveal, uSel, uOpacity;
varying float vH;
void main(){
  if (vH > uReveal) discard;
  vec3 col = mix(uColor, vec3(1.0, 0.86, 0.45), uSel * 0.8);
  gl_FragColor = vec4(mix(col, vec3(1.0), 0.35), (0.75 + 0.25 * sin(uTime * 3.0 + vH * 40.0)) * uOpacity);
}`;
const LINE_VERT = /* glsl */ `
uniform mat4 uHostInv;
varying float vH;
void main(){
  vec4 w = modelMatrix * vec4(position, 1.0);
  vH = (uHostInv * w).y;
  gl_Position = projectionMatrix * viewMatrix * w;
}`;

const COLORS = { cyan: CYAN, blue: '#5aa8ff', teal: '#4fffd8', green: '#7dffa8', gold: '#ffd36b', orange: '#ffad5a', red: '#ff6b6b', pink: '#ff8ad8', purple: '#b58cff', white: '#e8f6ff' };
const colorOf = (c) => new THREE.Color(COLORS[String(c || '').toLowerCase()] || (/^#[0-9a-f]{6}$/i.test(c || '') ? c : CYAN));

function geometryFor(part) {
  const [sx = 1, sy = 1, sz = 1] = part.size || [];
  const seg = Math.max(3, Math.min(48, part.segments || 32));
  switch (part.shape) {
    case 'cylinder': case 'hexprism': case 'prism': {
      const n = part.shape === 'hexprism' ? 6 : part.shape === 'prism' ? (part.segments || 3) : seg;
      const g = new THREE.CylinderGeometry(sx / 2 * (part.taper ?? 1), sx / 2, sy, n, 1, false);
      g.scale(1, 1, sz / sx || 1); return g;
    }
    case 'cone': { const g = new THREE.ConeGeometry(sx / 2, sy, seg); g.scale(1, 1, sz / sx || 1); return g; }
    case 'pyramid': { const g = new THREE.ConeGeometry(sx / Math.SQRT2, sy, 4); g.rotateY(Math.PI / 4); g.scale(1, 1, sz / sx || 1); return g; }
    case 'sphere': case 'dome': {
      const g = new THREE.SphereGeometry(0.5, seg, Math.max(8, seg / 2), 0, Math.PI * 2, 0, part.shape === 'dome' ? Math.PI / 2 : Math.PI);
      g.scale(sx, sy * (part.shape === 'dome' ? 2 : 1), sz); return g;
    }
    case 'torus': case 'ring': { const g = new THREE.TorusGeometry(sx / 2 - sy / 2, sy / 2, 12, seg); g.rotateX(Math.PI / 2); return g; }
    case 'plane': { const g = new THREE.BoxGeometry(sx, Math.max(0.002, sy), sz); return g; }
    default: return new THREE.BoxGeometry(sx, sy, sz);
  }
}

// ------------------------------------------------------------------ built-in landmarks
/** Burj Khalifa, Dubai: a Y-shaped tower of three wings around a hexagonal core, stepping back in a spiral, with the spire. */
export function burjKhalifa() {
  const parts = [];
  const zone = (top) => (top <= 160 ? ['Armani Hotel & residences', 'Floors 1–39: the Armani Hotel, the first designed by Giorgio Armani, and Armani Residences.']
    : top <= 390 ? ['Residences', 'Floors 44–108: about 900 private apartments, with sky lobbies on 43, 76 and 123.']
      : top <= 520 ? ['Offices & “At the Top”', 'Floors 111–154: corporate suites; the observation decks “At the Top” are on 124–125 and the SKY lounge on 148 (555 m).']
        : ['Upper floors', 'Floors 155–163: mechanical floors and communications, up to the last occupied floor at about 585 m.']);
  parts.push({ id: 'podium', label: 'Podium & entrance', shape: 'hexprism', size: [150, 18, 150], pos: [0, 9, 0], info: 'The podium holds the lobbies for the hotel, the residences and the offices.' });
  // three wings; each steps back tier by tier, and the three take turns, so the tower spirals as it rises
  const tiers = 9, wingLen = 64, wingW = 28;
  for (let w = 0; w < 3; w++) {
    const ang = (w * 120 + 90) * Math.PI / 180;
    for (let t = 0; t < tiers; t++) {
      const top = 160 + t * 48 + w * 16;
      const lo = t === 0 ? 18 : 160 + (t - 1) * 48 + w * 16;
      const len = wingLen * (1 - t / (tiers + 1.2)), h = top - lo;
      const [lbl, info] = zone(top);
      const r = 14 + len / 2;
      parts.push({ id: `w${w}t${t}`, label: lbl, info, shape: 'box', size: [len, h, wingW * (1 - t * 0.045)], pos: [Math.cos(ang) * r, lo + h / 2, -Math.sin(ang) * r], rot: [0, ang * 180 / Math.PI, 0], group: 'tower' });
    }
  }
  parts.push({ id: 'core', label: 'Central core', shape: 'hexprism', size: [34, 585, 34], pos: [0, 18 + 585 / 2 - 9, 0], info: 'A hexagonal concrete core runs up the middle and holds the lifts; the three wings buttress it, which is what lets the tower stand so tall.' });
  parts.push({ id: 'crown', label: 'Upper floors', shape: 'cylinder', taper: 0.6, size: [26, 50, 26], pos: [0, 610, 0], info: 'The last occupied floor is at about 585 m.' });
  parts.push({ id: 'spire', label: 'Spire', shape: 'cylinder', taper: 0.12, size: [10, 218, 10], pos: [0, 828 - 109, 0], info: 'The steel spire is over 200 m tall, built inside the tower and jacked into place; the tip reaches 828 m.' });
  return {
    name: 'Burj Khalifa', kind: 'landmark', unit: 'm', height: 828, parts,
    facts: ['The tallest building in the world: 828 metres, in Downtown Dubai.', 'Opened on 4 January 2010, after about six years of building.',
      'Designed by Adrian Smith at Skidmore, Owings & Merrill; its Y-shaped plan is inspired by the Hymenocallis desert flower.',
      '163 floors above ground, 57 lifts, and the highest observation deck at 555 metres on floor 148.'],
  };
}
const LANDMARKS = [{ re: /burj (?:al )?khalifa|tallest building/i, make: burjKhalifa }];
export const builtIn = (name) => LANDMARKS.find((l) => l.re.test(name))?.make() || null;

// ------------------------------------------------------------------ the semicircle bar
const BAR_W = 520, BAR_H = 300, CX = BAR_W / 2, CY = 236, RAD = 200;
class HoloBar {
  constructor(holo) {
    this.holo = holo;
    this.canvas = document.createElement('canvas');
    this.canvas.width = BAR_W * 2; this.canvas.height = BAR_H * 2;
    this.ctx = this.canvas.getContext('2d');
    this.texture = new THREE.CanvasTexture(this.canvas);
    this.texture.colorSpace = THREE.SRGBColorSpace;
    this.material = new THREE.MeshBasicMaterial({ map: this.texture, transparent: true, depthWrite: false, toneMapped: false, side: THREE.DoubleSide });
    this.mesh = new THREE.Mesh(new THREE.PlaneGeometry(1, BAR_H / BAR_W), this.material);
    this.mesh.userData.panel = this;
    this.mesh.renderOrder = 6;
    this.regions = []; this.hover = null; this.dirty = true; this.w = BAR_W; this.h = BAR_H; this.pad = 0;
  }
  region(id, x, y, w, h, onClick, meta = {}) { this.regions.push({ id, x, y, w, h, onClick, ...meta }); return this.hover === id; }
  uvToLocal(uv) { return { x: uv.x * BAR_W, y: (1 - uv.y) * BAR_H }; }
  hit(uv) {
    const p = this.uvToLocal(uv);
    for (let i = this.regions.length - 1; i >= 0; i--) {
      const r = this.regions[i];
      if (r.arc) { const d = Math.hypot(p.x - CX, p.y - CY); if (d > RAD - 34 && d < RAD + 34 && p.y < CY + 6) return { region: r, local: p }; continue; }
      if (p.x >= r.x && p.x <= r.x + r.w && p.y >= r.y && p.y <= r.y + r.h) return { region: r, local: p };
    }
    return null; // the empty middle of the arc lets your pointer through to the hologram
  }
  setHover(id) { if (this.hover !== id) { this.hover = id; this.dirty = true; } }
  setOpacity(a) { this.material.opacity = a; }
  redraw() {
    const c = this.ctx, H = this.holo;
    c.setTransform(2, 0, 0, 2, 0, 0);
    c.clearRect(0, 0, BAR_W, BAR_H);
    this.regions = [];
    const glow = (blur) => { c.shadowColor = 'rgba(111,220,255,0.9)'; c.shadowBlur = blur; };
    // the arc: a dim track with ticks, the bright part up to the knob, and the knob itself
    const frac = ((H.yaw / (Math.PI * 2)) % 1 + 1) % 1; // 0..1 around
    const kA = Math.PI + frac * Math.PI; // left end = 0°, right end = 360°
    c.lineCap = 'round';
    c.strokeStyle = 'rgba(111,220,255,0.22)'; c.lineWidth = 20; c.beginPath(); c.arc(CX, CY, RAD, Math.PI, 0); c.stroke();
    glow(14); c.strokeStyle = 'rgba(111,220,255,0.85)'; c.lineWidth = 4; c.beginPath(); c.arc(CX, CY, RAD, Math.PI, kA); c.stroke();
    c.shadowBlur = 0;
    for (let i = 0; i <= 24; i++) {
      const a = Math.PI + (i / 24) * Math.PI, r1 = RAD - 16, r2 = RAD - (i % 6 === 0 ? 28 : 22);
      c.strokeStyle = 'rgba(111,220,255,0.45)'; c.lineWidth = i % 6 === 0 ? 2 : 1;
      c.beginPath(); c.moveTo(CX + Math.cos(a) * r1, CY + Math.sin(a) * r1); c.lineTo(CX + Math.cos(a) * r2, CY + Math.sin(a) * r2); c.stroke();
    }
    const kx = CX + Math.cos(kA) * RAD, ky = CY + Math.sin(kA) * RAD;
    const track = this.region('track', 0, 0, 0, 0, null, { arc: true, onDrag: (p) => {
      let a = Math.atan2(p.y - CY, p.x - CX); if (a > 0) a = p.x < CX ? Math.PI : 0; // below the arc: clamp to an end
      const f = (a < 0 ? a + Math.PI * 2 : a) / Math.PI - 1; // 0..1 from left to right
      H.setYaw(Math.max(0, Math.min(1, f)) * Math.PI * 2); H.autoSpin = false;
    } });
    glow(18); c.fillStyle = '#e9fbff'; c.beginPath(); c.arc(kx, ky, track ? 15 : 12, 0, Math.PI * 2); c.fill(); c.shadowBlur = 0;
    c.fillStyle = 'rgba(10,40,55,0.9)'; c.beginPath(); c.arc(kx, ky, 4, 0, Math.PI * 2); c.fill();
    text(c, `${Math.round(frac * 360)}°`, kx, ky - 22, { size: 13, weight: 600, color: '#cff4ff', align: 'center' });
    // − and + at the two ends: size
    const endBtn = (id, x, label, fn) => {
      const hv = this.region(id, x - 24, CY - 4, 48, 48, fn);
      glow(hv ? 16 : 6); c.strokeStyle = hv ? '#e9fbff' : 'rgba(111,220,255,0.8)'; c.lineWidth = 2;
      c.beginPath(); c.arc(x, CY + 20, 19, 0, Math.PI * 2); c.stroke(); c.shadowBlur = 0;
      text(c, label, x, CY + 28, { size: 24, weight: 500, color: '#e9fbff', align: 'center' });
    };
    endBtn('zout', CX - RAD, '−', () => H.zoom(1 / 1.2));
    endBtn('zin', CX + RAD, '+', () => H.zoom(1.2));
    // inside the arc: the name, and four small buttons
    text(c, H.spec.name.toUpperCase(), CX, CY - 118, { size: 17, weight: 600, color: '#e9fbff', align: 'center', spacing: 2, maxWidth: 300 });
    const sel = H.selected ? H.parts.find((p) => p.userData.part.id === H.selected)?.userData.part : null;
    text(c, sel ? `Selected: ${sel.label || sel.id}` : (H.saved ? 'Saved in your projects' : 'Not saved yet'), CX, CY - 96, { size: 12, color: sel ? '#ffe2a0' : 'rgba(200,240,255,0.7)', align: 'center', maxWidth: 320 });
    const btns = [['info', 'info', 'Info', () => H.onAction?.('info')], ['layers', 'layers', H.explodeT > 0 ? 'Together' : 'Layers', () => H.explode(H.explodeT > 0 ? 0 : 1)],
      ['save', 'save', 'Save', () => H.onAction?.('save')], ['close', 'x', 'Close', () => H.onAction?.('close')]];
    btns.forEach(([id, ic, label, fn], i) => {
      const x = CX - 150 + i * 100, y = CY - 78;
      const hv = this.region('b-' + id, x - 34, y, 68, 66, fn);
      roundRectPath(c, x - 30, y, 60, 60, 18);
      c.fillStyle = hv ? 'rgba(111,220,255,0.28)' : 'rgba(111,220,255,0.10)'; c.fill();
      glow(hv ? 12 : 0); c.strokeStyle = hv ? '#e9fbff' : 'rgba(111,220,255,0.6)'; c.lineWidth = 1.5; c.stroke(); c.shadowBlur = 0;
      icon(c, ic, x - 11, y + 9, 22, '#e9fbff', 1.8);
      text(c, label, x, y + 50, { size: 11, weight: 600, color: '#cff4ff', align: 'center' });
    });
    this.texture.needsUpdate = true;
    this.dirty = false;
  }
}

// ------------------------------------------------------------------ the hologram
const _box = new THREE.Box3(), _v = new THREE.Vector3(), _c = new THREE.Vector3();

export class Hologram {
  constructor(spec, { height = 0.34 } = {}) {
    this.root = new THREE.Group();       // placed in front of you; the projector and the bar live here
    this.turn = new THREE.Group();       // turns (the slider / your hands)
    this.model = new THREE.Group();      // the parts, normalised to 1 unit tall
    this.root.add(this.turn); this.turn.add(this.model);
    this.height = height;
    this.shared = { uTime: { value: 0 }, uReveal: { value: 0 }, uHostInv: { value: new THREE.Matrix4() } };
    this.yaw = 0.6; this.yawShown = 0.6; this.size = 1; this.sizeShown = 0; this.explodeT = 0; this.explodeV = 0;
    this.autoSpin = true; this.selected = null; this.hovered = null; this.saved = false;
    this.buildProjector();
    this.bar = new HoloBar(this);
    this.root.add(this.bar.mesh);
    this.label = this.makeLabel();
    this.turn.add(this.label);
    this.setSpec(spec);
  }

  setSpec(spec, { rebuild = true } = {}) {
    this.spec = spec;
    if (!rebuild) return;
    for (const m of this.parts || []) { m.geometry.dispose(); m.material.dispose(); m.userData.edges?.geometry.dispose(); }
    this.model.clear();
    this.parts = [];
    for (const part of spec.parts || []) {
      const geo = geometryFor(part);
      const mat = new THREE.ShaderMaterial({ vertexShader: VERT2, fragmentShader: FRAG, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide,
        uniforms: { ...this.shared, uColor: { value: colorOf(part.color) }, uSel: { value: 0 }, uHover: { value: 0 }, uOpacity: { value: 1 }, uFill: { value: 0.05 } } });
      const mesh = new THREE.Mesh(geo, mat);
      const [x = 0, y = 0, z = 0] = part.pos || [], [rx = 0, ry = 0, rz = 0] = part.rot || [];
      mesh.position.set(x, y, z); mesh.rotation.set(rx * Math.PI / 180, ry * Math.PI / 180, rz * Math.PI / 180);
      mesh.userData.part = part; mesh.userData.home = mesh.position.clone();
      const edges = new THREE.LineSegments(new THREE.EdgesGeometry(geo, 25), new THREE.ShaderMaterial({ vertexShader: LINE_VERT, fragmentShader: LINE_FRAG, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending,
        uniforms: { ...this.shared, uColor: { value: colorOf(part.color) }, uSel: { value: 0 }, uOpacity: { value: 1 } } }));
      mesh.add(edges); mesh.userData.edges = edges;
      this.model.add(mesh); this.parts.push(mesh);
    }
    // fit to 1 unit tall, standing on the projector, centred
    this.model.scale.setScalar(1); this.model.position.set(0, 0, 0);
    this.turn.remove(this.model); // measured on its own, not as it stands in front of you
    this.model.updateMatrixWorld(true);
    _box.setFromObject(this.model);
    this.turn.add(this.model);
    const sz = _box.getSize(_v), k = 1 / Math.max(sz.y, sz.x, sz.z, 1e-6); // the biggest side is 1 unit
    _box.getCenter(_c);
    this.model.scale.setScalar(k);
    this.model.position.set(-_c.x * k, -_box.min.y * k + 0.04, -_c.z * k);
    this.center = new THREE.Vector3(_c.x, (_box.min.y + _box.max.y) / 2, _c.z);
    for (const m of this.parts) { // which way each part flies when the model is taken apart
      const d = m.userData.home.clone().sub(this.center); d.y *= 0.6;
      m.userData.out = d.lengthSq() > 1e-9 ? d.normalize().multiplyScalar(0.35 / k) : new THREE.Vector3(0, 0.2 / k, 0);
    }
    this.shared.uReveal.value = 0; // build it up again
    this.label.visible = false;
    this.bar.dirty = true;
  }

  buildProjector() {
    const g = new THREE.Group();
    const ringMat = new THREE.MeshBasicMaterial({ color: CYAN, transparent: true, opacity: 0.7, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide });
    for (const [r, w, o] of [[0.36, 0.012, 0.9], [0.30, 0.006, 0.5], [0.22, 0.004, 0.35]]) {
      const m = new THREE.Mesh(new THREE.RingGeometry(r - w, r, 72), ringMat.clone()); m.material.opacity = o; m.rotation.x = -Math.PI / 2; g.add(m);
    }
    // the light rising from the projector
    const cone = new THREE.Mesh(new THREE.CylinderGeometry(0.42, 0.34, 1.05, 48, 1, true), new THREE.ShaderMaterial({
      transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide,
      uniforms: { uColor: { value: new THREE.Color(CYAN) }, uTime: this.shared.uTime },
      vertexShader: 'varying vec2 vUv; void main(){ vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.0); }',
      fragmentShader: 'uniform vec3 uColor; uniform float uTime; varying vec2 vUv; void main(){ float a = pow(1.0 - vUv.y, 2.5) * 0.10 * (0.8 + 0.2 * sin(vUv.x * 60.0 + uTime * 2.0)); gl_FragColor = vec4(uColor, a); }',
    }));
    cone.position.y = 0.52; g.add(cone);
    // drifting motes
    const n = 160, pos = new Float32Array(n * 3);
    for (let i = 0; i < n; i++) { const a = Math.random() * Math.PI * 2, r = Math.sqrt(Math.random()) * 0.36; pos.set([Math.cos(a) * r, Math.random(), Math.sin(a) * r], i * 3); }
    const pg = new THREE.BufferGeometry(); pg.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    this.motes = new THREE.Points(pg, new THREE.PointsMaterial({ color: CYAN, size: 0.0035, transparent: true, opacity: 0.7, blending: THREE.AdditiveBlending, depthWrite: false }));
    g.add(this.motes);
    this.projector = g;
    this.root.add(g);
  }

  makeLabel() {
    const cv = document.createElement('canvas'); cv.width = 768; cv.height = 256;
    const tex = new THREE.CanvasTexture(cv); tex.colorSpace = THREE.SRGBColorSpace;
    const s = new THREE.Sprite(new THREE.SpriteMaterial({ map: tex, transparent: true, depthWrite: false, depthTest: false, toneMapped: false }));
    s.userData = { cv, tex, key: '' }; s.renderOrder = 8; s.visible = false;
    return s;
  }
  showLabel(part) {
    const L = this.label;
    if (!part) { L.visible = false; return; }
    const key = part.id + '|' + (part.label || '');
    if (L.userData.key !== key) {
      L.userData.key = key;
      const c = L.userData.cv.getContext('2d'); c.clearRect(0, 0, 768, 256);
      roundRectPath(c, 8, 8, 752, 160, 40); c.fillStyle = 'rgba(6,24,34,0.82)'; c.fill();
      c.strokeStyle = 'rgba(255,226,160,0.9)'; c.lineWidth = 4; c.stroke();
      text(c, part.label || part.id, 44, 78, { size: 44, weight: 600, color: '#ffe8b0', maxWidth: 680 });
      text(c, part.info ? part.info.slice(0, 60) + (part.info.length > 60 ? '…' : '') : 'Ask me about it', 44, 132, { size: 28, color: '#cfeffc', maxWidth: 690 });
      L.userData.tex.needsUpdate = true;
    }
    L.visible = true;
  }

  // ----- controls
  setYaw(a) { this.yaw = a; this.bar.dirty = true; }
  zoom(f) { this.size = Math.max(0.4, Math.min(2.6, this.size * f)); }
  explode(on) { this.explodeT = on; this.bar.dirty = true; }
  select(id) {
    this.selected = id === this.selected ? null : id;
    for (const m of this.parts) { const on = m.userData.part.id === this.selected ? 1 : 0; m.material.uniforms.uSel.value = on; m.userData.edges.material.uniforms.uSel.value = on; }
    this.bar.dirty = true;
    return this.selected ? this.parts.find((m) => m.userData.part.id === this.selected).userData.part : null;
  }
  selectedPart() { return this.selected ? this.spec.parts.find((p) => p.id === this.selected) : null; }
  setHovered(id) {
    if (id === this.hovered) return;
    this.hovered = id;
    for (const m of this.parts) m.material.uniforms.uHover.value = m.userData.part.id === id ? 1 : 0;
  }

  /** What a ray from your hand or the mouse touches: the bar (handled as a panel) or a part of the model. */
  hitTest(raycaster) {
    const hit = raycaster.intersectObjects(this.parts, false).find((h) => h.object.material.uniforms.uReveal.value > 0.2);
    return hit ? { holo: this, part: hit.object.userData.part, point: hit.point, distance: hit.distance } : null;
  }

  update(dt, time) {
    this.shared.uTime.value = time;
    if (this.shared.uReveal.value < 1.05) this.shared.uReveal.value = Math.min(1.05, this.shared.uReveal.value + dt * 0.62);
    if (this.autoSpin) this.yaw = (this.yaw + dt * 0.25) % (Math.PI * 2);
    let d = this.yaw - this.yawShown; d = Math.atan2(Math.sin(d), Math.cos(d));
    this.yawShown += d * (1 - Math.exp(-dt * 8));
    this.turn.rotation.y = this.yawShown;
    this.sizeShown += (this.size - this.sizeShown) * (1 - Math.exp(-dt * 6));
    this.turn.scale.setScalar(this.height * this.sizeShown);
    this.projector.scale.set(this.height * Math.max(0.6, this.sizeShown) * 0.9, this.height, this.height * Math.max(0.6, this.sizeShown) * 0.9);
    this.explodeV += (this.explodeT - this.explodeV) * (1 - Math.exp(-dt * 5));
    for (const m of this.parts) m.position.copy(m.userData.home).addScaledVector(m.userData.out, this.explodeV);
    const mp = this.motes.geometry.attributes.position;
    for (let i = 0; i < mp.count; i++) { let y = mp.getY(i) + dt * 0.12; if (y > 1) y = 0; mp.setY(i, y); }
    mp.needsUpdate = true;
    this.root.updateMatrixWorld(true);
    // the reveal runs over the model's height in "turn" space (0 at the projector, ~1.04 at the top)
    this.shared.uHostInv.value.copy(this.turn.matrixWorld).invert();
    const part = this.selectedPart() || (this.hovered && this.spec.parts.find((p) => p.id === this.hovered));
    if (part) {
      const m = this.parts.find((x) => x.userData.part.id === part.id);
      _box.setFromObject(m); _box.getCenter(_c); this.turn.worldToLocal(_c);
      this.label.position.set(_c.x + 0.32, Math.min(1.1, _c.y + 0.05), _c.z);
      this.label.scale.set(0.5, 0.5 / 3, 1);
      this.showLabel(part);
    } else this.label.visible = false;
    if (this.bar.dirty) this.bar.redraw();
  }

  dispose() {
    this.root.removeFromParent();
    this.root.traverse((o) => { o.geometry?.dispose(); if (o.material) { o.material.map?.dispose(); o.material.dispose(); } });
  }
}

/** Two holograms become one project: the second stands next to the first, at the same scale. */
export function mergeSpecs(a, b) {
  const box = (s) => { let x0 = Infinity, x1 = -Infinity, y1 = -Infinity; for (const p of s.parts) { const [x = 0, y = 0] = p.pos || [], [sx = 1, sy = 1] = p.size || []; x0 = Math.min(x0, x - sx / 2); x1 = Math.max(x1, x + sx / 2); y1 = Math.max(y1, y + sy / 2); } return { x0, x1, h: y1 }; };
  const A = box(a), B = box(b);
  const k = A.h / Math.max(B.h, 1e-6) * 0.6; // the newcomer at 60% of the first one's height, so both read well
  const shift = A.x1 - B.x0 * k + (A.x1 - A.x0) * 0.25;
  const parts = [...a.parts, ...b.parts.map((p) => ({ ...p, id: 'b-' + p.id, size: (p.size || [1, 1, 1]).map((v) => v * k), pos: [((p.pos || [])[0] || 0) * k + shift, ((p.pos || [])[1] || 0) * k, ((p.pos || [])[2] || 0) * k] }))];
  return { name: `${a.name} + ${b.name}`, kind: 'idea', parts, facts: [...(a.facts || []), ...(b.facts || [])], notes: [a.notes, b.notes].filter(Boolean).join('\n') };
}
