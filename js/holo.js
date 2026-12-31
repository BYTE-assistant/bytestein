// Holograms: 3D models made of thousands of glowing dots, in silver, white and soft cyan, floating over a small projector.
// A hologram is described by a "spec": a name and a list of simple parts (boxes, cylinders, cones, spheres, rings…), so
// the same thing can be a landmark (Burj Khalifa is built in), anything the AI designs, an idea of yours, or a saved
// project. Two special kinds: the Earth (a coloured globe with a red pin where you are) and a photo turned into dots
// (a person, an animal, anything in a picture). "True colour" shows every part in its real colour instead of silver.
// The console under it (console.js) and your hands (holostage.js) control it.
import * as THREE from 'three';
import { cutPerson } from './cutout.js';
import { prefs } from './state.js';
import { detectPose, bodyDots } from './body3d.js';
import { roundRectPath, text } from './glass.js';
import { landTexture, latLonToVec, skyNow } from './globe.js';
import { mapTexture, landDots, cloudTexture, geo } from './earth.js';

export const WARM = '#cfeaf4'; // silver with a touch of cyan
const WARM_RGB = new THREE.Color(WARM);
// the real-world colour of a part when the AI gave only a colour name
const REAL = { cyan: '#5fc4e0', blue: '#3c78d8', teal: '#2aa894', green: '#4f9a3c', gold: '#d6a93c', orange: '#e0782c', red: '#c63a30', pink: '#e07ab4',
  purple: '#8a5cc7', white: '#ececec', grey: '#9aa0a6', gray: '#9aa0a6', black: '#2a2a2a', brown: '#7a5232', glass: '#a9d4e6', concrete: '#b9b6b0', wood: '#9c6b3f' };
const realOf = (p) => new THREE.Color(/^#[0-9a-f]{6}$/i.test(p.real || '') ? p.real : REAL[String(p.real || p.color || '').toLowerCase()] || '#c4c2bd');

// ------------------------------------------------------------------ the holographic look
// every dot: warm orange (or its real colour), twinkling, built up from the projector, brighter where it is being built
const PT_VERT = /* glsl */ `
attribute vec3 aCol;
attribute vec2 aRand;
attribute vec3 aDir, aFrom;
uniform mat4 uHostInv, uHost;
uniform float uTime, uReveal, uTrue, uBright, uDot, uPixel, uSel, uHover, uOpacity, uDots, uPhoto, uGather, uMorph, uSpread, uGrad, uAlpha;
uniform vec3 uWarm, uWarm2;
varying vec3 vCol;
varying float vA;
void main(){
  vec4 w = modelMatrix * vec4(position, 1.0);
  float h = (uHostInv * w).y;
  // every dot flies into place: from a cloud around the model as it appears (or back out as it dissolves), or from
  // where it was in the old shape when the model changes
  float a = clamp(uGather * 1.7 - aRand.x * 0.7, 0.0, 1.0); a = a * a * (3.0 - 2.0 * a);
  vec3 swirl = vec3(-aDir.z, 0.0, aDir.x) * sin((1.0 - a) * 3.0 + aRand.y * 6.28) * 0.35;
  vec3 start = uMorph > 0.5 ? (uHost * vec4(aFrom, 1.0)).xyz : w.xyz + (aDir + swirl) * uSpread * (0.45 + aRand.y);
  w.xyz = mix(start, w.xyz, a);
  vec4 mv = viewMatrix * w;
  gl_Position = projectionMatrix * mv;
  float on = uMorph > 0.5 ? 1.0 : mix(1.0, 0.0, step(a, 0.001)) * mix(0.25, 1.0, a) * (1.0 + (1.0 - a) * step(0.001, a) * 1.2);
  float band = smoothstep(0.045, 0.0, abs(uReveal - h)) * step(uReveal, 1.02);
  float tw = 0.88 + 0.12 * sin(uTime * (1.3 + aRand.x * 2.7) + aRand.y * 40.0); // a gentle shimmer that doesn't blur the shape
  float lum = dot(aCol, vec3(0.3, 0.55, 0.15));
  vec3 warm = mix(uWarm, uWarm2, uGrad * clamp(h, 0.0, 1.0)) * mix(0.78, 1.18, aRand.y) * mix(1.0, 0.3 + 1.1 * lum, uPhoto); // a photo keeps its light and shade
  vec3 c = mix(warm, aCol * 1.05, uTrue);
  c = mix(c, vec3(1.0, 0.95, 0.82), band * 0.85 + uSel * 0.45);
  vCol = c * uBright;
  vA = on * tw * uOpacity * uAlpha * uDots * (0.85 + uHover * 0.5 + uSel * 0.5);
  gl_PointSize = max(1.5, uDot * (0.8 + aRand.x * 0.4) * (1.0 + band * 1.6 + uSel * 0.3) * uPixel / -mv.z);
}`;
const PT_FRAG = /* glsl */ `
varying vec3 vCol;
varying float vA;
void main(){
  float r = length(gl_PointCoord - 0.5);
  if (r > 0.5) discard;
  gl_FragColor = vec4(vCol * (1.0 + 0.15 * smoothstep(0.25, 0.0, r)), vA * 0.4 * smoothstep(0.5, 0.38, r)); // a crisp dot, not a soft blur; dimmer each, since there are more of them (so the light adds up the same and nothing burns out to white)
}`;
const LINE_VERT = /* glsl */ `
uniform mat4 uHostInv;
varying float vH;
void main(){
  vec4 w = modelMatrix * vec4(position, 1.0);
  vH = (uHostInv * w).y;
  gl_Position = projectionMatrix * viewMatrix * w;
}`;
const LINE_FRAG = /* glsl */ `
uniform vec3 uWarm, uWarm2, uReal;
uniform float uTime, uReveal, uSel, uOpacity, uLines, uTrue, uBright, uGather, uGrad, uAlpha;
varying float vH;
void main(){
  if (vH > uReveal || uGather < 0.6) discard;
  vec3 col = mix(mix(uWarm, uWarm2, uGrad * clamp(vH, 0.0, 1.0)), uReal, uTrue);
  col = mix(col, vec3(1.0, 0.95, 0.8), uSel * 0.6);
  gl_FragColor = vec4(col * uBright, (0.9 + 0.1 * sin(uTime * 3.0 + vH * 40.0)) * uOpacity * uLines * 1.15 * uAlpha * smoothstep(0.6, 1.0, uGather)); // edges a little stronger: a sharper outline
}`;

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
    case 'torus': case 'ring': { const g = new THREE.TorusGeometry(Math.max(0.01, sx / 2 - sy / 2), sy / 2, 12, seg); g.rotateX(Math.PI / 2); return g; }
    case 'plane': { const g = new THREE.BoxGeometry(sx, Math.max(0.002, sy), sz); return g; }
    case 'capsule': { const r = sx / 2, g = new THREE.CapsuleGeometry(r, Math.max(0.001, sy - sx), 6, seg); g.scale(1, 1, sz / sx || 1); return g; }
    case 'lathe': { // a round outline turned about the vertical axis (domes, minarets, vases, towers): profile [[radius 0-1, height 0-1], …]
      const prof = (part.profile || []).filter((q) => Array.isArray(q) && q.length >= 2).map(([r, y]) => new THREE.Vector2(Math.max(0, +r || 0) * sx / 2, (+y || 0) * sy - sy / 2));
      if (prof.length < 2) return new THREE.CylinderGeometry(sx / 2, sx / 2, sy, seg);
      const g = new THREE.LatheGeometry(prof, seg); g.scale(1, 1, sz / sx || 1); return g;
    }
    case 'tube': { // a hollow cylinder (pipes, rings of columns' bases, chimneys)
      const ro = sx / 2, ri = Math.max(0.001, ro - (part.wall || sx * 0.12)), h = sy / 2;
      const g = new THREE.LatheGeometry([new THREE.Vector2(ri, -h), new THREE.Vector2(ro, -h), new THREE.Vector2(ro, h), new THREE.Vector2(ri, h), new THREE.Vector2(ri, -h)], seg);
      g.scale(1, 1, sz / sx || 1); return g;
    }
    case 'extrude': { // a floor plan pushed up: footprint [[x, z], …] in metres around the part's centre, height = size[1]
      const pts = (part.footprint || []).filter((q) => Array.isArray(q) && q.length >= 2).map(([x, z]) => new THREE.Vector2(+x || 0, -(+z || 0)));
      if (pts.length < 3) return new THREE.BoxGeometry(sx, sy, sz);
      const g = new THREE.ExtrudeGeometry(new THREE.Shape(pts), { depth: sy, bevelEnabled: false, steps: 1 });
      g.rotateX(-Math.PI / 2); g.translate(0, -sy / 2, 0);
      if (part.taper != null && part.taper !== 1) { const P = g.attributes.position; for (let i = 0; i < P.count; i++) { const k = 1 + (part.taper - 1) * ((P.getY(i) + sy / 2) / sy); P.setX(i, P.getX(i) * k); P.setZ(i, P.getZ(i) * k); } P.needsUpdate = true; g.computeVertexNormals(); }
      return g;
    }
    case 'wedge': case 'roof': { // a gable roof / ramp: ridge along x at the top, sloping down to the front and back
      const x = sx / 2, y = sy / 2, z = sz / 2;
      const v = [[-x, -y, z], [x, -y, z], [x, -y, -z], [-x, -y, -z], [-x, y, 0], [x, y, 0]];
      const f = [[0, 1, 5], [0, 5, 4], [2, 3, 4], [2, 4, 5], [3, 0, 4], [1, 2, 5], [0, 3, 2], [0, 2, 1]];
      const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(f.flat().flatMap((i) => v[i]), 3)); g.computeVertexNormals(); return g;
    }
    case 'arch': { // an arch: span = size[0], rise = size[1], thickness = size[2]
      const t = Math.min(sz, sx / 3), g = new THREE.TorusGeometry(Math.max(0.01, sx / 2 - t / 2), t / 2, 8, seg, Math.PI);
      g.scale(1, (sy - t / 2) / Math.max(0.01, sx / 2 - t / 2), 1); g.translate(0, -sy / 2, 0); return g;
    }
    case 'hull': return hullGeometry(part, sx, sy, sz);
    default: return new THREE.BoxGeometry(sx, sy, sz);
  }
}

/**
 * A smooth body from two drawings, like a sculptor's: "side" is the outline seen from the side (x along the length,
 * 0 = back, 1 = front; y up, 0 = bottom, 1 = top), "plan" the half-width seen from above along the length
 * ([[x, width 0-1], …]), "tumble" how much narrower the top is than the bottom (a car's roof, an animal's back).
 * Cross-sections are rounded (superellipses), so cars, planes, boats, animals and products come out curved, not boxy.
 */
function hullGeometry(part, L, H, W) {
  const side = (part.side || []).filter((q) => Array.isArray(q) && q.length >= 2).map(([x, y]) => [Math.min(1, Math.max(0, +x || 0)), Math.min(1, Math.max(0, +y || 0))]);
  if (side.length < 3) return new THREE.CapsuleGeometry(Math.min(H, W) / 2, Math.max(0.001, L - Math.min(H, W)), 6, 24).rotateZ(Math.PI / 2);
  const plan = (part.plan || []).filter((q) => Array.isArray(q) && q.length >= 2).map(([x, w]) => [+x || 0, Math.max(0.02, Math.min(1, +w || 0))]).sort((a, b) => a[0] - b[0]);
  const halfW = (x) => {
    if (plan.length < 2) return 1 - 0.25 * Math.pow(Math.abs(x - 0.5) * 2, 4); // a gentle taper at the ends
    if (x <= plan[0][0]) return plan[0][1];
    for (let i = 1; i < plan.length; i++) if (x <= plan[i][0]) { const [x0, w0] = plan[i - 1], [x1, w1] = plan[i]; return w0 + (w1 - w0) * (x - x0) / Math.max(1e-6, x1 - x0); }
    return plan.at(-1)[1];
  };
  // where the side outline is at each point along the length: its lowest and highest y
  const spanAt = (x) => {
    let lo = Infinity, hi = -Infinity;
    for (let i = 0; i < side.length; i++) {
      const [ax, ay] = side[i], [bx, by] = side[(i + 1) % side.length];
      if ((x >= Math.min(ax, bx)) && (x <= Math.max(ax, bx)) && ax !== bx) { const y = ay + (by - ay) * (x - ax) / (bx - ax); lo = Math.min(lo, y); hi = Math.max(hi, y); }
      else if (ax === bx && Math.abs(ax - x) < 1e-6) { lo = Math.min(lo, ay, by); hi = Math.max(hi, ay, by); }
    }
    return hi > lo ? [lo, hi] : null;
  };
  const xs = side.map((q) => q[0]), x0 = Math.min(...xs), x1 = Math.max(...xs);
  const N = 64, M = 40, tumble = Math.min(0.85, Math.max(0, +part.tumble || 0)), e = 2 / Math.max(2, Math.min(8, +part.squareness || 4));
  const rings = [];
  for (let i = 0; i <= N; i++) {
    const x = x0 + (x1 - x0) * (0.002 + 0.996 * i / N), sp = spanAt(x);
    if (!sp) continue;
    const [lo, hi] = sp, w = halfW(x), ring = [];
    for (let j = 0; j < M; j++) {
      const th = (j / M) * Math.PI * 2, c = Math.cos(th), s = Math.sin(th);
      const yy = Math.sign(s) * Math.pow(Math.abs(s), e), zz = Math.sign(c) * Math.pow(Math.abs(c), e); // superellipse
      const t = (yy + 1) / 2; // 0 bottom .. 1 top of this section
      const y = lo + (hi - lo) * t, ww = w * (1 - tumble * Math.max(0, t - 0.45) / 0.55);
      ring.push([(x - 0.5) * L, (y - 0.5) * H, zz * ww * W / 2]);
    }
    rings.push(ring);
  }
  if (rings.length < 2) return new THREE.BoxGeometry(L, H, W);
  const pos = [], idx = [];
  rings.forEach((r) => r.forEach((v) => pos.push(...v)));
  for (let i = 0; i < rings.length - 1; i++) for (let j = 0; j < M; j++) {
    const a = i * M + j, b = i * M + (j + 1) % M, c2 = (i + 1) * M + j, d = (i + 1) * M + (j + 1) % M;
    idx.push(a, c2, b, b, c2, d);
  }
  for (const [ri, flip] of [[0, true], [rings.length - 1, false]]) { // close both ends
    const c = rings[ri].reduce((s, v) => [s[0] + v[0] / M, s[1] + v[1] / M, s[2] + v[2] / M], [0, 0, 0]), ci = pos.length / 3;
    pos.push(...c);
    for (let j = 0; j < M; j++) { const a = ri * M + j, b = ri * M + (j + 1) % M; if (flip) idx.push(ci, a, b); else idx.push(ci, b, a); }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setIndex(idx); g.computeVertexNormals();
  return g;
}

// ------------------------------------------------------------------ dots on surfaces and along edges
const _a = new THREE.Vector3(), _b = new THREE.Vector3(), _c2 = new THREE.Vector3(), _ab = new THREE.Vector3(), _ac = new THREE.Vector3();
function triStats(geo) {
  const g = geo.index ? geo.toNonIndexed() : geo;
  const p = g.attributes.position.array.slice(), n = p.length / 9, cum = new Float32Array(n);
  let A = 0;
  for (let t = 0; t < n; t++) {
    _a.fromArray(p, t * 9); _b.fromArray(p, t * 9 + 3); _c2.fromArray(p, t * 9 + 6);
    A += _ab.subVectors(_b, _a).cross(_ac.subVectors(_c2, _a)).length() / 2; cum[t] = A;
  }
  if (g !== geo) g.dispose();
  return { p, cum, total: A };
}
function segStats(edges) {
  const p = edges.attributes.position.array, n = p.length / 6, cum = new Float32Array(n);
  let L = 0;
  for (let s = 0; s < n; s++) { _a.fromArray(p, s * 6); _b.fromArray(p, s * 6 + 3); L += _a.distanceTo(_b); cum[s] = L; }
  return { p, cum, total: L };
}
const pick = (cum, r) => { let lo = 0, hi = cum.length - 1; while (lo < hi) { const m = (lo + hi) >> 1; if (cum[m] < r) lo = m + 1; else hi = m; } return lo; };
function sampleTris(st, n, out, o) {
  for (let i = 0; i < n; i++) {
    const t = pick(st.cum, Math.random() * st.total);
    let u = Math.random(), v = Math.random(); if (u + v > 1) { u = 1 - u; v = 1 - v; }
    for (let k = 0; k < 3; k++) out[(o + i) * 3 + k] = st.p[t * 9 + k] + u * (st.p[t * 9 + 3 + k] - st.p[t * 9 + k]) + v * (st.p[t * 9 + 6 + k] - st.p[t * 9 + k]);
  }
}
function sampleSegs(st, n, out, o) {
  for (let i = 0; i < n; i++) {
    const s = pick(st.cum, Math.random() * st.total), f = Math.random();
    for (let k = 0; k < 3; k++) out[(o + i) * 3 + k] = st.p[s * 6 + k] + f * (st.p[s * 6 + 3 + k] - st.p[s * 6 + k]);
  }
}
let morphFrom = null; // where the dots of the old shape were, while a hologram changes shape
function pointGeometry(pos, cols) {
  const n = pos.length / 3, rnd = new Float32Array(n * 2), dir = new Float32Array(n * 3);
  for (let i = 0; i < n * 2; i++) rnd[i] = Math.random();
  for (let i = 0; i < n; i++) { // a random direction for each dot to fly in from
    const u = Math.random() * 2 - 1, t = Math.random() * Math.PI * 2, r = Math.sqrt(1 - u * u);
    dir[i * 3] = r * Math.cos(t); dir[i * 3 + 1] = Math.abs(u) * 0.6 + 0.2; dir[i * 3 + 2] = r * Math.sin(t);
  }
  const from = new Float32Array(n * 3);
  if (morphFrom?.length) for (let i = 0; i < n; i++) { const j = ((Math.random() * morphFrom.length / 3) | 0) * 3; from[i * 3] = morphFrom[j]; from[i * 3 + 1] = morphFrom[j + 1]; from[i * 3 + 2] = morphFrom[j + 2]; }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  g.setAttribute('aCol', new THREE.BufferAttribute(cols, 3));
  g.setAttribute('aRand', new THREE.BufferAttribute(rnd, 2));
  g.setAttribute('aDir', new THREE.BufferAttribute(dir, 3));
  g.setAttribute('aFrom', new THREE.BufferAttribute(from, 3));
  return g;
}
const HIT_MAT = new THREE.MeshBasicMaterial({ visible: false }); // not drawn, but your pointer and fingers can touch it

// ------------------------------------------------------------------ built-in landmarks and the Earth
/** Burj Khalifa, Dubai: a Y-shaped tower of three wings around a hexagonal core, stepping back in a spiral, with the spire. */
export function burjKhalifa() {
  const parts = [];
  const zone = (top) => (top <= 160 ? ['Armani Hotel & residences', 'Floors 1–39: the Armani Hotel, the first designed by Giorgio Armani, and Armani Residences.']
    : top <= 390 ? ['Residences', 'Floors 44–108: about 900 private apartments, with sky lobbies on 43, 76 and 123.']
      : top <= 520 ? ['Offices & “At the Top”', 'Floors 111–154: corporate suites; the observation decks “At the Top” are on 124–125 and the SKY lounge on 148 (555 m).']
        : ['Upper floors', 'Floors 155–163: mechanical floors and communications, up to the last occupied floor at about 585 m.']);
  parts.push({ id: 'podium', label: 'Podium & entrance', shape: 'hexprism', size: [150, 18, 150], pos: [0, 9, 0], real: '#b9b6b0', info: 'The podium holds the lobbies for the hotel, the residences and the offices.' });
  const tiers = 9, wingLen = 64, wingW = 28;
  for (let w = 0; w < 3; w++) {
    const ang = (w * 120 + 90) * Math.PI / 180;
    for (let t = 0; t < tiers; t++) {
      const top = 160 + t * 48 + w * 16;
      const lo = t === 0 ? 18 : 160 + (t - 1) * 48 + w * 16;
      const len = wingLen * (1 - t / (tiers + 1.2)), h = top - lo;
      const [lbl, info] = zone(top);
      const r = 14 + len / 2;
      parts.push({ id: `w${w}t${t}`, label: lbl, info, shape: 'box', size: [len, h, wingW * (1 - t * 0.045)], pos: [Math.cos(ang) * r, lo + h / 2, -Math.sin(ang) * r], rot: [0, ang * 180 / Math.PI, 0], real: '#a9c3d4', group: 'tower' });
    }
  }
  parts.push({ id: 'core', label: 'Central core', shape: 'hexprism', size: [34, 585, 34], pos: [0, 18 + 585 / 2 - 9, 0], real: '#c9d6de', info: 'A hexagonal concrete core runs up the middle and holds the lifts; the three wings buttress it, which is what lets the tower stand so tall.' });
  parts.push({ id: 'crown', label: 'Upper floors', shape: 'cylinder', taper: 0.6, size: [26, 50, 26], pos: [0, 610, 0], real: '#c9d6de', info: 'The last occupied floor is at about 585 m.' });
  parts.push({ id: 'spire', label: 'Spire', shape: 'cylinder', taper: 0.12, size: [10, 218, 10], pos: [0, 828 - 109, 0], real: '#d9dde0', info: 'The steel spire is over 200 m tall, built inside the tower and jacked into place; the tip reaches 828 m.' });
  return {
    name: 'Burj Khalifa', kind: 'landmark', unit: 'm', height: 828, parts,
    facts: ['Height: 828 m, the tallest building in the world', 'Opened: 4 January 2010, in Downtown Dubai', 'Architect: Adrian Smith, Skidmore, Owings & Merrill',
      'Floors: 163 above ground, 57 lifts', 'Highest deck: 555 m, floor 148'],
  };
}
export function earthSpec(loc) {
  return { name: 'Earth', kind: 'globe', loc: loc || null,
    parts: [{ id: 'earth', label: 'Earth', info: 'Our planet, with the oceans, forests, deserts and ice in their colours.' }, { id: 'you', label: 'You are here', info: loc?.label || 'Your live location.' }],
    facts: ['Diameter: 12,742 km', 'Surface: 71% water', 'One turn: 23 h 56 min', loc?.label ? `You: ${loc.label}` : 'Your location: waiting for it'] };
}
const LANDMARKS = [{ re: /burj (?:al )?khalifa|tallest building/i, make: burjKhalifa }, { re: /^(?:the )?(?:earth|globe|world|planet earth|planet|whole world|world map)$/i, make: () => earthSpec() }];
export const builtIn = (name) => LANDMARKS.find((l) => l.re.test(String(name).trim()))?.make() || null;

// ------------------------------------------------------------------ the hologram
const _box = new THREE.Box3(), _v = new THREE.Vector3(), _c = new THREE.Vector3();
const BUDGET_MIN = 42000, BUDGET_MAX = 110000; // dots per hologram: more for detailed models, still light for the headset
const budgetFor = (n) => Math.min(BUDGET_MAX, BUDGET_MIN + n * 350);

/**
 * Pictures of a design as solid shapes in its real colours, from the front, the side and three-quarters, so the AI
 * can compare its model with photos of the real thing. Returns JPEG data addresses (null if WebGL isn't available).
 */
export function renderViews(spec, size = 512) {
  let r;
  try {
    r = new THREE.WebGLRenderer({ antialias: true, preserveDrawingBuffer: true, alpha: false, powerPreference: 'low-power' });
    r.setSize(size, size, false); r.setPixelRatio(1);
    const scene = new THREE.Scene(); scene.background = new THREE.Color('#dfe6ee');
    scene.add(new THREE.HemisphereLight(0xffffff, 0x8a8a8a, 1.6));
    const sun = new THREE.DirectionalLight(0xffffff, 1.6); sun.position.set(3, 5, 4); scene.add(sun);
    const root = new THREE.Group(); scene.add(root);
    for (const part of spec.parts || []) {
      const m = new THREE.Mesh(geometryFor(part), new THREE.MeshStandardMaterial({ color: realOf(part), roughness: 0.75, metalness: 0.05, flatShading: true, side: THREE.DoubleSide }));
      const [x = 0, y = 0, z = 0] = part.pos || [], [rx = 0, ry = 0, rz = 0] = part.rot || [];
      m.position.set(x, y, z); m.rotation.set(rx * Math.PI / 180, ry * Math.PI / 180, rz * Math.PI / 180);
      root.add(m);
    }
    root.updateMatrixWorld(true);
    const box = new THREE.Box3().setFromObject(root), c = box.getCenter(new THREE.Vector3()), sz = box.getSize(new THREE.Vector3());
    const R = Math.max(sz.x, sz.y, sz.z) * 0.62 || 1;
    const cam = new THREE.OrthographicCamera(-R, R, R, -R, 0.01, R * 20);
    const out = [];
    for (const [ax, label] of [[0, 'front'], [Math.PI / 2, 'right side'], [Math.PI / 4, 'three-quarter']]) {
      cam.position.set(c.x + Math.sin(ax) * R * 6, c.y + (label === 'three-quarter' ? R * 2 : 0), c.z + Math.cos(ax) * R * 6);
      cam.lookAt(c); cam.updateProjectionMatrix();
      r.render(scene, cam);
      out.push({ label, url: r.domElement.toDataURL('image/jpeg', 0.85) });
    }
    root.traverse((o) => { o.geometry?.dispose(); o.material?.dispose(); });
    return out;
  } catch (e) { console.warn('renderViews', e); return null; }
  finally { r?.dispose(); r?.forceContextLoss?.(); }
}

export class Hologram {
  constructor(spec, { height = 0.34 } = {}) {
    this.root = new THREE.Group();       // placed in front of you; the projector lives here
    this.turn = new THREE.Group();       // turns (the console's slider / your hands)
    this.tilt = new THREE.Group();       // the globe tips to show your latitude
    this.model = new THREE.Group();      // the parts, normalised to 1 unit
    this.root.add(this.turn); this.turn.add(this.tilt); this.tilt.add(this.model);
    this.height = height;
    this.shared = {
      uTime: { value: 0 }, uReveal: { value: 0 }, uHostInv: { value: new THREE.Matrix4() }, uTrue: { value: 0 }, uBright: { value: 1 },
      uDot: { value: 0.0033 }, uPixel: { value: 1000 }, uWarm: { value: WARM_RGB.clone() }, uDots: { value: 1 }, uLines: { value: 0.3 }, uPhoto: { value: 0 },
      uGather: { value: 0 }, uMorph: { value: 0 }, uSpread: { value: 0.25 }, uHost: { value: new THREE.Matrix4() },
      uWarm2: { value: WARM_RGB.clone() }, uGrad: { value: 0 }, uAlpha: { value: 1 },
    };
    this.gatherT = 1; // 1 = assembled, 0 = dissolved
    this.yaw = 0.6; this.yawShown = 0.6; this.tiltT = 0; this.size = 1; this.sizeShown = 0; this.explodeT = 0; this.explodeV = 0;
    this.autoSpin = true; this.selected = null; this.hovered = null; this.saved = false;
    this.trueColor = prefs.holoColour ? 1 : 0; this.density = prefs.lowDetail ? 0.5 : 1; this.wire = 0; this.bright = 1; this.dot = 1; this.specsOn = false; this.editing = false;
    this.buildProjector();
    this.label = this.makeLabel();
    this.turn.add(this.label);
    this.specsCard = this.makeSpecs();
    this.root.add(this.specsCard);
    this.setSpec(spec);
  }

  get kind() { return this.spec.kind; }
  revealed() { return this.shared.uReveal.value > 0.2; }

  setSpec(spec, { instant = false } = {}) {
    // changing shape: remember where the old dots were, so they move into the new shape
    morphFrom = !instant && this.parts?.length && this.shared.uGather.value > 0.9 ? this.dotPositions(24000) : null;
    this.spec = spec;
    this.build = (this.build || 0) + 1;
    for (const g of this.parts || []) g.traverse((o) => { if (o.geometry) o.geometry.dispose(); if (o.material && o.material !== HIT_MAT) { o.material.map?.dispose(); o.material.dispose(); } });
    this.model.clear(); this.parts = []; this.hits = []; this.globe = null; this.body = false; this.body3d = false; this.whole = 1; this.snapshot = null;
    this.tilt.rotation.set(0, 0, 0); this.tilt.position.set(0, 0, 0); this.tiltT = 0;
    this.shared.uPhoto.value = spec.kind === 'photo' ? 1 : 0;
    if (spec.kind === 'globe') this.buildGlobe(spec);
    else if (spec.kind === 'photo') this.buildPhoto(spec, this.build);
    else this.buildParts(spec);
    this.shared.uReveal.value = instant ? 1.05 : 0;
    this.shared.uMorph.value = morphFrom ? 1 : 0;
    this.shared.uGather.value = instant ? 1 : 0; this.gatherT = 1;
    morphFrom = null;
    this.label.visible = false; this.label.userData.key = '';
    if (this.selected && !spec.parts?.some((p) => p.id === this.selected)) this.selected = null;
    if (this.selected) this.select(this.selected, true);
    this.specsKey = '';
  }

  partMaterials(part, real) {
    const u = { uSel: { value: 0 }, uHover: { value: 0 }, uOpacity: { value: 1 } };
    const pts = new THREE.ShaderMaterial({ vertexShader: PT_VERT, fragmentShader: PT_FRAG, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, uniforms: { ...this.shared, ...u } });
    const lines = new THREE.ShaderMaterial({ vertexShader: LINE_VERT, fragmentShader: LINE_FRAG, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, uniforms: { ...this.shared, ...u, uReal: { value: real } } });
    return { pts, lines, u };
  }

  buildParts(spec) {
    const specs = spec.parts || [];
    const geos = specs.map((p) => geometryFor(p));
    // lay the solid parts out to measure the whole model, then sample dots in proportion to each part's size
    specs.forEach((part, i) => {
      const grp = new THREE.Group();
      const [x = 0, y = 0, z = 0] = part.pos || [], [rx = 0, ry = 0, rz = 0] = part.rot || [];
      grp.position.set(x, y, z); grp.rotation.set(rx * Math.PI / 180, ry * Math.PI / 180, rz * Math.PI / 180);
      const hit = new THREE.Mesh(geos[i], HIT_MAT); hit.userData.part = part; grp.add(hit); this.hits.push(hit);
      grp.userData = { part, home: grp.position.clone(), hit };
      this.model.add(grp); this.parts.push(grp);
    });
    this.normalise();
    const stats = geos.map((g) => { const e = new THREE.EdgesGeometry(g, 25); return { tri: triStats(g), seg: segStats(e), edges: e }; });
    const A = stats.reduce((s, x) => s + x.tri.total, 0) || 1, L = stats.reduce((s, x) => s + x.seg.total, 0) || 1;
    this.parts.forEach((grp, i) => {
      const part = specs[i], st = stats[i], real = realOf(part);
      const B = budgetFor(specs.length), nS = Math.max(40, Math.round(B * 0.6 * st.tri.total / A)), nE = st.seg.total > 0 ? Math.max(24, Math.round(B * 0.4 * st.seg.total / L)) : 0;
      const pos = new Float32Array((nS + nE) * 3), col = new Float32Array((nS + nE) * 3);
      sampleTris(st.tri, nS, pos, 0); if (nE) sampleSegs(st.seg, nE, pos, nS);
      for (let j = 0; j < nS + nE; j++) col.set([real.r, real.g, real.b], j * 3);
      const { pts, lines, u } = this.partMaterials(part, real);
      const points = new THREE.Points(pointGeometry(pos, col), pts); points.frustumCulled = false;
      grp.add(points, new THREE.LineSegments(st.edges, lines));
      grp.userData.u = u;
    });
  }

  /** Up to n of the dots on show, in the hologram's own space (for changing shape). */
  dotPositions(n) {
    this.root.updateMatrixWorld(true);
    const inv = this.root.matrixWorld.clone().invert(), m = new THREE.Matrix4(), v = new THREE.Vector3(), clouds = [];
    this.model.traverse((o) => { if (o.isPoints && o.geometry.attributes.position) clouds.push(o); });
    const total = clouds.reduce((s, o) => s + o.geometry.attributes.position.count, 0);
    if (!total) return null;
    const step = Math.max(1, total / n), out = [];
    for (const o of clouds) {
      m.multiplyMatrices(inv, o.matrixWorld);
      const a = o.geometry.attributes.position;
      for (let i = (Math.random() * step) | 0; i < a.count; i += step) { v.fromBufferAttribute(a, i | 0).applyMatrix4(m); out.push(v.x, v.y, v.z); }
    }
    return new Float32Array(out);
  }

  /** The hologram's colour: one colour, or two blended from bottom to top. Null goes back to silver. */
  setColour(c1, c2 = null) {
    this.colour = c1 ? [c1, c2] : null;
    this.shared.uWarm.value.set(c1 || WARM); this.shared.uWarm2.value.set(c2 || c1 || WARM); this.shared.uGrad.value = c2 ? 1 : 0;
    this.motes?.material.color.set(c1 || WARM); this.rings?.forEach((r) => r.material.color?.set(c1 || WARM));
    if (this.globe?.tint) this.globe.tint(c1, c2);
  }
  /** How many dots are drawn (0.25–1): fewer dots, less work for the headset. */
  setDensity(f) {
    this.density = Math.max(0.2, Math.min(1, f));
    this.model.traverse((o) => { if (o.isPoints) { const n = o.geometry.attributes.position.count; o.geometry.setDrawRange(0, Math.max(1, Math.floor(n * this.density))); } });
  }
  dotCount() { let n = 0; this.model.traverse((o) => { if (o.isPoints) n += Math.min(o.geometry.attributes.position.count, o.geometry.drawRange.count); }); return n; }
  setAlpha(a) { this.shared.uAlpha.value = Math.max(0.15, Math.min(1, a)); }

  /** Dissolve into particles, then call done. */
  dissolve(done) { this.gatherT = 0; this.shared.uMorph.value = 0; this.onGone = done; }
  get leaving() { return this.gatherT === 0; }

  /** Fit the model: the biggest side is 1 unit, standing on the projector, centred. */
  normalise() {
    this.model.scale.setScalar(1); this.model.position.set(0, 0, 0);
    this.tilt.remove(this.model);
    this.model.updateMatrixWorld(true);
    _box.setFromObject(this.model);
    this.tilt.add(this.model);
    const sz = _box.getSize(_v), k = 1 / Math.max(sz.y, sz.x, sz.z, 1e-6);
    _box.getCenter(_c);
    this.model.scale.setScalar(k);
    this.model.position.set(-_c.x * k, -_box.min.y * k + 0.04, -_c.z * k);
    this.center = new THREE.Vector3(_c.x, (_box.min.y + _box.max.y) / 2, _c.z);
    for (const g of this.parts) { // which way each part flies when the model is taken apart
      const d = g.userData.home.clone().sub(this.center); d.y *= 0.6;
      g.userData.out = d.lengthSq() > 1e-9 ? d.normalize().multiplyScalar(0.35 / k) : new THREE.Vector3(0, 0.2 / k, 0);
    }
  }

  /** The Earth in its colours, with a red pin and a pulsing ring where you are. */
  buildGlobe(spec) {
    const R = 0.45, build = this.build;
    const grp = new THREE.Group(), live = (t) => { if (build !== this.build) { t?.dispose(); return false; } return !!t; };
    // the surface: the holographic map (borders, names, grid) or the real colours, with day and night where they really are
    const mat = new THREE.ShaderMaterial({ transparent: true, toneMapped: false,
      uniforms: { uMap: { value: null }, uReal: { value: null }, uTrue: this.shared.uTrue, uSun: { value: new THREE.Vector3(1, 0, 0) }, uTint: { value: new THREE.Color(1, 1, 1) },
        uTint2: { value: new THREE.Color(1, 1, 1) }, uGrad: { value: 0 }, uFade: { value: 0 }, uBright: this.shared.uBright, uAlpha: this.shared.uAlpha },
      vertexShader: 'varying vec2 vUv; varying vec3 vN; void main(){ vUv = uv; vN = normalize(position); gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }',
      fragmentShader: `uniform sampler2D uMap, uReal; uniform float uTrue, uGrad, uFade, uBright, uAlpha; uniform vec3 uSun, uTint, uTint2; varying vec2 vUv; varying vec3 vN;
        void main(){
          vec3 holo = texture2D(uMap, vUv).rgb * mix(uTint, uTint2, uGrad * vUv.y) * 1.15;
          vec3 real = texture2D(uReal, vUv).rgb;
          vec3 c = mix(holo, real, uTrue);
          float d = dot(vN, uSun), lit = smoothstep(-0.1, 0.18, d);
          c *= mix(0.55, 1.0, lit);                                               // the night side
          c += vec3(0.35, 0.75, 0.95) * smoothstep(0.14, 0.0, abs(d)) * 0.22;     // the line between day and night
          gl_FragColor = vec4(c * uBright, uFade * uAlpha);
        }` });
    mapTexture({ W: 4096 }).then((t) => { if (live(t)) { mat.uniforms.uMap.value = t; this.globe.mapReady = true; } }).catch((e) => console.warn('earth map', e));
    landTexture(false).then((t) => { if (live(t)) mat.uniforms.uReal.value = t; });
    const earth = new THREE.Mesh(new THREE.SphereGeometry(R, 128, 64), mat);
    earth.userData.part = spec.parts[0]; earth.userData.earth = true; earth.visible = false;
    grp.add(earth); this.hits.push(earth);
    // today's clouds from the satellites, a little above the ground
    const cloudMat = new THREE.MeshBasicMaterial({ transparent: true, opacity: 0, depthWrite: false, toneMapped: false });
    const clouds = new THREE.Mesh(new THREE.SphereGeometry(R * 1.012, 96, 48), cloudMat); clouds.visible = false;
    grp.add(clouds);
    cloudTexture().then((t) => { if (live(t)) { cloudMat.map = t; cloudMat.needsUpdate = true; clouds.visible = true; this.cloudDate = t.userData.date; } });
    // the land as dots: they gather into the continents, then the map fades in under them
    landDots(20000).then((ll) => {
      if (build !== this.build) return;
      const n = ll.length / 2, pos = new Float32Array(n * 3), col = new Float32Array(n * 3).fill(1);
      for (let i = 0; i < n; i++) { const v = latLonToVec(ll[i * 2], ll[i * 2 + 1], R * 1.006); pos.set([v.x, v.y, v.z], i * 3); }
      const { pts } = this.partMaterials(spec.parts[0], new THREE.Color(1, 1, 1));
      const dots = new THREE.Points(pointGeometry(pos, col), pts); dots.frustumCulled = false;
      grp.add(dots); this.globe.dots = dots;
    }).catch((e) => console.warn('earth dots', e));
    // atmosphere: a soft cyan rim
    const rimMat = new THREE.ShaderMaterial({ transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.BackSide, uniforms: { uFade: { value: 0 } },
      vertexShader: 'varying vec3 vN, vV; void main(){ vec4 w = modelMatrix * vec4(position,1.0); vN = normalize(mat3(modelMatrix)*normal); vV = normalize(cameraPosition - w.xyz); gl_Position = projectionMatrix * viewMatrix * w; }',
      fragmentShader: 'uniform float uFade; varying vec3 vN, vV; void main(){ float f = pow(1.0 - abs(dot(vN, vV)), 2.0); gl_FragColor = vec4(0.5, 0.82, 1.0, f * 0.7 * uFade); }' });
    grp.add(new THREE.Mesh(new THREE.SphereGeometry(R * 1.05, 64, 32), rimMat));
    // the pin where you are
    const pin = new THREE.Group();
    const red = new THREE.MeshBasicMaterial({ color: 0xff2b2b });
    const head = new THREE.Mesh(new THREE.SphereGeometry(0.02, 20, 14), red); head.position.y = 0.07;
    const stem = new THREE.Mesh(new THREE.CylinderGeometry(0.004, 0.0015, 0.065, 8), red); stem.position.y = 0.033;
    const ring = new THREE.Mesh(new THREE.RingGeometry(0.016, 0.024, 40), new THREE.MeshBasicMaterial({ color: 0xff3b3b, transparent: true, side: THREE.DoubleSide, depthWrite: false }));
    ring.rotation.x = -Math.PI / 2; ring.position.y = 0.002;
    const glow = new THREE.Mesh(new THREE.SphereGeometry(0.032, 16, 12), new THREE.MeshBasicMaterial({ color: 0xff4040, transparent: true, opacity: 0.35, blending: THREE.AdditiveBlending, depthWrite: false }));
    glow.position.y = 0.07;
    const pinHit = new THREE.Mesh(new THREE.SphereGeometry(0.05, 10, 8), HIT_MAT); pinHit.position.y = 0.05; pinHit.userData.part = spec.parts[1];
    pin.add(head, stem, ring, glow, pinHit); this.hits.unshift(pinHit);
    grp.add(pin);
    // a chosen place: its country's outline and a marker
    const focus = new THREE.Group(); grp.add(focus);
    this.globe = { grp, earth, pin, ring, R, mat, rimMat, cloudMat, clouds, focus };
    this.tilt.position.y = 0.05 + R; // the Earth tips about its own centre
    this.model.add(grp); this.parts.push(grp);
    grp.userData = { part: spec.parts[0], home: new THREE.Vector3(), out: new THREE.Vector3() };
    this.model.scale.setScalar(1); this.model.position.set(0, 0, 0);
    this.globe.tint = (c1, c2) => { mat.uniforms.uTint.value.set(c1 || '#ffffff'); mat.uniforms.uTint2.value.set(c2 || c1 || '#ffffff'); mat.uniforms.uGrad.value = c2 ? 1 : 0; };
    this.setLocation(spec.loc);
    geo().catch(() => {});
  }
  /** Where on the Earth a point in the room is (from your hand or pointer). */
  latLonAt(point) {
    const g = this.globe; if (!g) return null;
    const v = g.grp.worldToLocal(point.clone()).normalize();
    const lat = Math.asin(Math.max(-1, Math.min(1, v.y))) * 180 / Math.PI;
    let lon = Math.atan2(v.z, -v.x) * 180 / Math.PI - 180; if (lon < -180) lon += 360;
    return { lat, lon };
  }
  /** Turn the Earth to a place and come closer: size 1 = the whole Earth, up to 2.4. */
  focusOn(lat, lon, size = 1.6) {
    const th = ((lon + 180) * Math.PI) / 180;
    this.autoSpin = false; this.yaw = Math.PI / 2 - th; this.tiltT = (lat * Math.PI) / 180;
    this.size = Math.max(0.4, Math.min(2.4, size));
  }
  /** Outline a country and mark a city on the Earth (either can be null). */
  showPlace(country, city) {
    const g = this.globe; if (!g) return;
    g.focus.traverse((o) => { o.geometry?.dispose(); o.material?.dispose(); }); g.focus.clear();
    if (country) {
      const pts = [];
      for (const r of country.r) for (let i = 2; i < r.length; i += 2) {
        if (Math.abs(r[i] - r[i - 2]) > 180) continue;
        const a = latLonToVec(r[i - 1], r[i - 2], g.R * 1.004), b = latLonToVec(r[i + 1], r[i], g.R * 1.004);
        pts.push(a.x, a.y, a.z, b.x, b.y, b.z);
      }
      const geo3 = new THREE.BufferGeometry(); geo3.setAttribute('position', new THREE.Float32BufferAttribute(pts, 3));
      g.focus.add(new THREE.LineSegments(geo3, new THREE.LineBasicMaterial({ color: 0x7fe6ff, transparent: true, opacity: 0.95, toneMapped: false })));
    }
    if (city) {
      const p = latLonToVec(city.lat, city.lon, g.R * 1.003), up = p.clone().normalize();
      const mk = new THREE.Group(); mk.position.copy(p); mk.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), up);
      const ringM = new THREE.Mesh(new THREE.RingGeometry(0.006, 0.0095, 40), new THREE.MeshBasicMaterial({ color: 0x9ff0ff, transparent: true, side: THREE.DoubleSide, depthWrite: false, toneMapped: false }));
      ringM.rotation.x = -Math.PI / 2;
      const beam = new THREE.Mesh(new THREE.CylinderGeometry(0.0012, 0.0012, 0.06, 6), new THREE.MeshBasicMaterial({ color: 0x9ff0ff, transparent: true, opacity: 0.8, blending: THREE.AdditiveBlending, depthWrite: false }));
      beam.position.y = 0.03; mk.add(ringM, beam); g.focus.add(mk);
    }
  }
  setLocation(loc) {
    if (!this.globe) return;
    this.spec.loc = loc || null;
    const g = this.globe;
    g.pin.visible = !!loc;
    if (!loc) return;
    const p = latLonToVec(loc.lat, loc.lon, g.R);
    g.pin.position.copy(p);
    g.pin.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), p.clone().normalize());
    const you = this.spec.parts.find((x) => x.id === 'you'); if (you) you.info = loc.label || you.info;
    this.spec.facts = earthSpec(loc).facts;
    this.label.userData.key = '';
  }
  /** Turn the Earth so your pin faces you, tipped to your latitude. */
  faceLocation() {
    const loc = this.spec.loc; if (!loc) return false;
    const th = ((loc.lon + 180) * Math.PI) / 180;
    this.autoSpin = false;
    this.yaw = Math.PI / 2 - th; this.tiltT = (loc.lat * Math.PI) / 180;
    return true;
  }

  /** A picture made into dots: the background is left out, brighter parts stand forward a little, so it reads in 3D. */
  async buildPhoto(spec, build) {
    const img = await new Promise((ok, no) => { const i = new Image(); i.crossOrigin = 'anonymous'; i.onload = () => ok(i); i.onerror = () => no(new Error('picture')); i.src = spec.image; }).catch(() => null);
    if (!img || build !== this.build) return;
    if (spec.person !== false) { // a person: only their body, cut out, made round so you can walk around them
      let cut = await cutPerson(img).catch((e) => { console.warn('cut-out', e); return null; });
      // cut off at the knees? try the other pictures for one that shows them from head to toe
      for (const url of (cut?.cutOff ? spec.alt || [] : []).slice(0, 3)) {
        const im2 = await new Promise((ok) => { const i = new Image(); i.crossOrigin = 'anonymous'; i.onload = () => ok(i); i.onerror = () => ok(null); i.src = url; });
        const c2 = im2 && await cutPerson(im2).catch(() => null);
        if (build !== this.build) return;
        if (c2 && !c2.cutOff) { cut = c2; spec.image = url; break; }
      }
      if (build !== this.build) return;
      if (cut) {
        // a real 3D body around their pose; the flat cut-out only if no pose can be found
        const pose = await detectPose(cut.canvas).catch((e) => { console.warn('pose', e); return null; });
        if (build !== this.build) return;
        if (pose) return this.buildBody3D(spec, cut, pose);
        return this.buildBody(spec, cut);
      }
    }
    const W = 170, H = Math.max(40, Math.min(240, Math.round(W * img.naturalHeight / img.naturalWidth)));
    const cv = document.createElement('canvas'); cv.width = W; cv.height = H;
    const ctx = cv.getContext('2d', { willReadFrequently: true }); ctx.drawImage(img, 0, 0, W, H);
    let d; try { d = ctx.getImageData(0, 0, W, H).data; } catch { return; } // a picture that won't let itself be read
    // background: the average colour of the border, if the border is fairly even
    let br = 0, bg = 0, bb = 0; const border = [];
    for (let x = 0; x < W; x++) for (const y of [0, 1, H - 2, H - 1]) border.push((y * W + x) * 4);
    for (let y = 0; y < H; y++) for (const x of [0, 1, W - 2, W - 1]) border.push((y * W + x) * 4);
    for (const i of border) { br += d[i]; bg += d[i + 1]; bb += d[i + 2]; }
    br /= border.length; bg /= border.length; bb /= border.length;
    let spread = 0; for (const i of border) spread += Math.hypot(d[i] - br, d[i + 1] - bg, d[i + 2] - bb); spread /= border.length;
    const cut = spread < 38 ? 52 : 0; // an even background is cut away by its colour; a busy one by an oval around the subject
    const pos = [], col = [], asp = W / H;
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
      const i = (y * W + x) * 4; if (d[i + 3] < 40) continue;
      if (cut && Math.hypot(d[i] - br, d[i + 1] - bg, d[i + 2] - bb) < cut) continue;
      if (!cut) { const ex = (x / W - 0.5) / 0.44, ey = (y / H - 0.47) / 0.56, e = ex * ex + ey * ey; if (e > 1 || (e > 0.7 && Math.random() < (e - 0.7) / 0.3)) continue; }
      const r = d[i] / 255, g = d[i + 1] / 255, b = d[i + 2] / 255, lum = 0.3 * r + 0.55 * g + 0.15 * b;
      for (let k = 0; k < 2; k++) {
        const xn = (x + Math.random()) / W - 0.5, yn = 1 - (y + Math.random()) / H;
        const z = (lum - 0.5) * 0.12 + 0.16 * Math.sqrt(Math.max(0, 1 - (xn * 2) ** 2)) + (Math.random() - 0.5) * 0.01;
        pos.push(xn * asp, yn, z); col.push(r, g, b);
      }
    }
    const part = spec.parts?.[0] || { id: 'figure', label: spec.name };
    const grp = new THREE.Group();
    const { pts, u } = this.partMaterials(part, new THREE.Color(1, 1, 1));
    const points = new THREE.Points(pointGeometry(new Float32Array(pos), new Float32Array(col)), pts); points.frustumCulled = false;
    const hit = new THREE.Mesh(new THREE.BoxGeometry(asp, 1, 0.25), HIT_MAT); hit.position.set(0, 0.5, 0.08); hit.userData.part = part;
    grp.add(points, hit); this.hits.push(hit);
    grp.userData = { part, home: new THREE.Vector3(), out: new THREE.Vector3(), u };
    this.model.add(grp); this.parts.push(grp);
    this.normalise();
    this.shared.uReveal.value = 0;
    this.autoSpin = false; this.yaw = 0; // a picture faces you
  }

  /** A person as a whole 3D body of dots, posed like in the picture, with its colours (see body3d.js). */
  buildBody3D(spec, cut, pose) {
    const { pos, col } = bodyDots(cut, pose);
    const part = spec.parts?.[0] || { id: 'figure', label: spec.name };
    const grp = new THREE.Group();
    const { pts, u } = this.partMaterials(part, new THREE.Color(1, 1, 1));
    const geo = pointGeometry(pos, col); geo.computeBoundingBox();
    const points = new THREE.Points(geo, pts); points.frustumCulled = false;
    const bb = geo.boundingBox, sz = bb.getSize(new THREE.Vector3()), c = bb.getCenter(new THREE.Vector3());
    const hit = new THREE.Mesh(new THREE.BoxGeometry(sz.x, sz.y, sz.z), HIT_MAT); hit.position.copy(c); hit.userData.part = part;
    grp.add(points, hit); this.hits.push(hit);
    grp.userData = { part, home: new THREE.Vector3(), out: new THREE.Vector3(), u };
    this.model.add(grp); this.parts.push(grp);
    this.normalise();
    this.shared.uReveal.value = 0;
    this.body = true; this.body3d = true; this.whole = 1; this.snapshot = null; // the whole body, head to toe
    this.autoSpin = false; this.yaw = 0;
  }

  /** A person from a picture, as a body of dots: the front from the picture, the back guessed from it (same outline, rounded). */
  buildBody(spec, { canvas, mask, W, box, whole = 1 }) {
    this.whole = whole; // how much of them is in the picture (1 = head to toe); a guess, until Gemini has looked
    if (whole < 1) { try { const c = document.createElement('canvas'), k = Math.min(1, 384 / Math.max(canvas.width, canvas.height)); c.width = canvas.width * k; c.height = canvas.height * k; c.getContext('2d').drawImage(canvas, 0, 0, c.width, c.height); this.snapshot = c.toDataURL('image/jpeg', 0.8); } catch { this.snapshot = null; } }
    const d = canvas.getContext('2d', { willReadFrequently: true }).getImageData(0, 0, canvas.width, canvas.height).data;
    const bw = box.x1 - box.x0 + 1, bh = box.y1 - box.y0 + 1;
    // a grid over the person, about 15000 cells inside them
    let area = 0; for (let i = 0; i < mask.length; i++) area += mask[i];
    const step = Math.max(1, Math.sqrt(area / 15000));
    const gw = Math.ceil(bw / step), gh = Math.ceil(bh / step);
    const inside = new Uint8Array(gw * gh), dist = new Float32Array(gw * gh);
    for (let gy = 0; gy < gh; gy++) for (let gx = 0; gx < gw; gx++) {
      const x = Math.min(box.x1, Math.floor(box.x0 + (gx + 0.5) * step)), y = Math.min(box.y1, Math.floor(box.y0 + (gy + 0.5) * step));
      inside[gy * gw + gx] = mask[y * W + x];
    }
    // keep the body, drop loose bits (a ball, a hand of someone else): only pieces at least a sixth the size of the biggest
    { const lab = new Int32Array(gw * gh), sizes = [0], stack = [];
      for (let i = 0; i < inside.length; i++) if (inside[i] && !lab[i]) {
        const id = sizes.length; let n = 0; stack.push(i); lab[i] = id;
        while (stack.length) { const j = stack.pop(); n++; const x = j % gw, y = (j / gw) | 0;
          for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) { const X = x + dx, Y = y + dy; if (X < 0 || Y < 0 || X >= gw || Y >= gh) continue; const k = Y * gw + X; if (inside[k] && !lab[k]) { lab[k] = id; stack.push(k); } } }
        sizes.push(n);
      }
      const big = Math.max(...sizes);
      for (let i = 0; i < inside.length; i++) if (inside[i] && sizes[lab[i]] < big / 6) inside[i] = 0; }
    // how far each cell is from the outline (two-pass chamfer): thick in the chest, thin in the arms
    const BIG = 1e6;
    for (let i = 0; i < inside.length; i++) dist[i] = inside[i] ? BIG : 0;
    const at = (x, y) => (x < 0 || y < 0 || x >= gw || y >= gh ? 0 : dist[y * gw + x]);
    for (let y = 0; y < gh; y++) for (let x = 0; x < gw; x++) { const i = y * gw + x; if (dist[i]) dist[i] = Math.min(dist[i], at(x - 1, y) + 1, at(x, y - 1) + 1, at(x - 1, y - 1) + 1.414, at(x + 1, y - 1) + 1.414); }
    for (let y = gh - 1; y >= 0; y--) for (let x = gw - 1; x >= 0; x--) { const i = y * gw + x; if (dist[i]) dist[i] = Math.min(dist[i], at(x + 1, y) + 1, at(x, y + 1) + 1, at(x + 1, y + 1) + 1.414, at(x - 1, y + 1) + 1.414); }
    let dmax = 1; for (let i = 0; i < dist.length; i++) if (dist[i] > dmax) dmax = dist[i];
    const pos = [], col = [], cx = gw / 2, depth = Math.min(0.2, 0.085 / Math.max(0.4, whole)); // half the chest's depth (a whole body 1 tall: 0.085)
    // the back: the picture's colours blurred, so it has the clothes' colours but no face
    const bc = document.createElement('canvas'); bc.width = Math.max(4, Math.round(canvas.width / 14)); bc.height = Math.max(4, Math.round(canvas.height / 14));
    const bx = bc.getContext('2d', { willReadFrequently: true }); bx.filter = 'blur(1px)'; bx.drawImage(canvas, 0, 0, bc.width, bc.height); const bd = bx.getImageData(0, 0, bc.width, bc.height).data;
    for (let gy = 0; gy < gh; gy++) for (let gx = 0; gx < gw; gx++) {
      const i = gy * gw + gx; if (!inside[i]) continue;
      const px = Math.min(box.x1, Math.floor(box.x0 + (gx + 0.5) * step)), py = Math.min(box.y1, Math.floor(box.y0 + (gy + 0.5) * step));
      const o = (py * W + px) * 4, r = d[o] / 255, g = d[o + 1] / 255, b = d[o + 2] / 255;
      const t = depth * Math.pow(dist[i] / dmax, 0.4), edge = dist[i] < 1.6;
      const q = (Math.min(bc.height - 1, Math.floor(py / 14)) * bc.width + Math.min(bc.width - 1, Math.floor(px / 14))) * 4, R = bd[q] / 255, G = bd[q + 1] / 255, Bb = bd[q + 2] / 255;
      const X = () => (gx + Math.random() - cx) / gh, Y = () => 1 - (gy + Math.random()) / gh;
      pos.push(X(), Y(), t); col.push(r, g, b); // front, from the picture
      pos.push(X(), Y(), t * (0.9 + Math.random() * 0.1)); col.push(r, g, b);
      pos.push(X(), Y(), -t); col.push(R * 0.75, G * 0.75, Bb * 0.75); // back: guessed from the front, plainer and a little darker
      if (edge || Math.random() < 0.15) { const z = (Math.random() * 2 - 1) * Math.max(t, depth * 0.35); pos.push(X(), Y(), z); col.push(r * 0.85, g * 0.85, b * 0.85); } // the sides
    }
    const part = spec.parts?.[0] || { id: 'figure', label: spec.name };
    const grp = new THREE.Group();
    const { pts, u } = this.partMaterials(part, new THREE.Color(1, 1, 1));
    const points = new THREE.Points(pointGeometry(new Float32Array(pos), new Float32Array(col)), pts); points.frustumCulled = false;
    const hit = new THREE.Mesh(new THREE.BoxGeometry(gw / gh, 1, depth * 2), HIT_MAT); hit.position.set(0, 0.5, 0); hit.userData.part = part;
    grp.add(points, hit); this.hits.push(hit);
    grp.userData = { part, home: new THREE.Vector3(), out: new THREE.Vector3(), u };
    this.model.add(grp); this.parts.push(grp);
    this.normalise();
    this.shared.uReveal.value = 0;
    this.body = true; this.autoSpin = false; this.yaw = 0; // facing you; turn them with your hands or "turn him around"
  }

  buildProjector() {
    const g = new THREE.Group();
    const ringMat = new THREE.MeshBasicMaterial({ color: WARM, transparent: true, opacity: 0.7, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide });
    for (const [r, w, o] of [[0.36, 0.012, 0.9], [0.30, 0.006, 0.5], [0.22, 0.004, 0.35]]) {
      const m = new THREE.Mesh(new THREE.RingGeometry(r - w, r, 72), ringMat.clone()); m.material.opacity = o; m.rotation.x = -Math.PI / 2; g.add(m);
    }
    const cone = new THREE.Mesh(new THREE.CylinderGeometry(0.42, 0.34, 1.05, 48, 1, true), new THREE.ShaderMaterial({
      transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide,
      uniforms: { uColor: { value: new THREE.Color(WARM) }, uTime: this.shared.uTime },
      vertexShader: 'varying vec2 vUv; void main(){ vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.0); }',
      fragmentShader: 'uniform vec3 uColor; uniform float uTime; varying vec2 vUv; void main(){ float a = pow(1.0 - vUv.y, 2.5) * 0.07 * (0.8 + 0.2 * sin(vUv.x * 60.0 + uTime * 2.0)); gl_FragColor = vec4(uColor, a); }',
    }));
    cone.position.y = 0.52; g.add(cone); this.cone = cone;
    const n = 160, pos = new Float32Array(n * 3);
    for (let i = 0; i < n; i++) { const a = Math.random() * Math.PI * 2, r = Math.sqrt(Math.random()) * 0.36; pos.set([Math.cos(a) * r, Math.random(), Math.sin(a) * r], i * 3); }
    const pg = new THREE.BufferGeometry(); pg.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    this.motes = new THREE.Points(pg, new THREE.PointsMaterial({ color: WARM, size: 0.0035, transparent: true, opacity: 0.6, blending: THREE.AdditiveBlending, depthWrite: false }));
    g.add(this.motes);
    this.projector = g; this.rings = g.children.slice(0, 3);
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
    const key = part.id + '|' + (part.label || '') + '|' + (part.info || '');
    if (L.userData.key !== key) {
      L.userData.key = key;
      const c = L.userData.cv.getContext('2d'); c.clearRect(0, 0, 768, 256);
      roundRectPath(c, 8, 8, 752, 160, 40); c.fillStyle = 'rgba(8,18,26,0.8)'; c.fill();
      c.strokeStyle = 'rgba(160,225,245,0.95)'; c.lineWidth = 4; c.stroke();
      text(c, part.label || part.id, 44, 78, { size: 44, weight: 600, color: '#eef8fc', maxWidth: 680 });
      text(c, part.info ? part.info.slice(0, 60) + (part.info.length > 60 ? '…' : '') : 'Ask me about it', 44, 132, { size: 28, color: '#cfe6ef', maxWidth: 690 });
      L.userData.tex.needsUpdate = true;
    }
    L.visible = true;
  }

  /** The specs card beside the hologram: its name and key numbers, like a data sheet. */
  makeSpecs() {
    const cv = document.createElement('canvas'); cv.width = 640; cv.height = 720;
    const tex = new THREE.CanvasTexture(cv); tex.colorSpace = THREE.SRGBColorSpace;
    const m = new THREE.Mesh(new THREE.PlaneGeometry(1, 720 / 640), new THREE.MeshBasicMaterial({ map: tex, transparent: true, depthWrite: false, toneMapped: false, opacity: 0 }));
    m.userData = { cv, tex }; m.renderOrder = 7; m.visible = false;
    return m;
  }
  drawSpecs() {
    const { cv, tex } = this.specsCard.userData, c = cv.getContext('2d');
    c.clearRect(0, 0, 640, 720);
    roundRectPath(c, 6, 6, 628, 708, 44);
    const g = c.createLinearGradient(0, 0, 0, 720); g.addColorStop(0, 'rgba(48,32,14,0.74)'); g.addColorStop(1, 'rgba(24,16,8,0.62)');
    c.fillStyle = g; c.fill(); c.strokeStyle = 'rgba(255,196,110,0.85)'; c.lineWidth = 3; c.stroke();
    text(c, 'SPECS', 48, 70, { size: 24, weight: 700, color: '#9fe0f2', spacing: 5 });
    text(c, this.spec.name, 48, 122, { size: 38, weight: 600, color: '#f2f7fa', maxWidth: 550 });
    c.strokeStyle = 'rgba(255,196,110,0.35)'; c.lineWidth = 2; c.beginPath(); c.moveTo(48, 150); c.lineTo(592, 150); c.stroke();
    const facts = (this.spec.facts || []).slice(0, 7);
    let y = 200;
    if (!facts.length) text(c, 'Ask me about it.', 48, y, { size: 24, color: '#f4dcc0', maxWidth: 550 });
    for (const f of facts) {
      const [k, ...rest] = String(f).split(/:\s+/);
      if (rest.length && k.length < 26) {
        text(c, k.toUpperCase(), 48, y, { size: 18, weight: 700, color: '#9fe0f2', spacing: 1.5 });
        y = wrap(c, rest.join(': '), 48, y + 32, 550, 26, '#fff1dc') + 24;
      } else y = wrap(c, '• ' + f, 48, y, 550, 25, '#fff1dc') + 22;
      if (y > 680) break;
    }
    tex.needsUpdate = true;
  }

  // ----- controls
  setYaw(a) { this.yaw = a; }
  zoom(f) { this.size = Math.max(0.4, Math.min(this.kind === 'globe' ? 2.4 : 2.6, this.size * f)); }
  explode(on) { this.explodeT = on; }
  select(id, keep = false) {
    if (!keep) this.selected = id === this.selected ? null : id;
    for (const g of this.parts) if (g.userData.u) g.userData.u.uSel.value = g.userData.part.id === this.selected ? 1 : 0;
    return this.selectedPart();
  }
  selectedPart() { return this.selected ? (this.spec.parts || []).find((p) => p.id === this.selected) || null : null; }
  setHovered(id) {
    if (id === this.hovered) return;
    this.hovered = id;
    for (const g of this.parts) if (g.userData.u) g.userData.u.uHover.value = g.userData.part.id === id ? 1 : 0;
  }
  groupOf(id) { return this.parts.find((g) => g.userData.part.id === id) || null; }

  /** What a ray from your hand or the mouse touches. */
  hitTest(raycaster) {
    if (!this.revealed() && this.kind !== 'globe') return null;
    const hit = raycaster.intersectObjects(this.hits, false)[0];
    if (hit?.object.userData.earth) this.lastHit = this.latLonAt(hit.point); // which country your hand is on
    return hit ? { holo: this, part: hit.object.userData.part, point: hit.point, distance: hit.distance } : null;
  }

  update(dt, time, pixel) {
    const S = this.shared, ease = (r) => 1 - Math.exp(-dt * r);
    S.uTime.value = time; if (pixel) S.uPixel.value = pixel;
    if (S.uReveal.value < 1.05) S.uReveal.value = Math.min(1.05, S.uReveal.value + dt * 0.55);
    if (this.density < 1 && time - (this.densityAt || 0) > 2) { this.densityAt = time; this.setDensity(this.density); } // dots that arrive later (photos, the Earth)
    // particles gather (about 2 s) or dissolve (about 1 s)
    const g = S.uGather.value;
    if (this.gatherT > g) S.uGather.value = Math.min(1, g + dt * (S.uMorph.value ? 0.75 : 0.55));
    else if (this.gatherT < g) { S.uGather.value = Math.max(0, g - dt * 1.1); if (!S.uGather.value && this.onGone) { const f = this.onGone; this.onGone = null; f(); } }
    this.root.updateMatrixWorld(); S.uHost.value.copy(this.root.matrixWorld);
    if (this.globe) { // the map, clouds and air fade in once the dots have gathered; the sun is where it really is
      const g = this.globe, f = Math.max(0, Math.min(1, (S.uGather.value - 0.55) / 0.45));
      g.mat.uniforms.uFade.value = f * 0.97; g.rimMat.uniforms.uFade.value = f; g.cloudMat.opacity = f * 0.42;
      g.earth.visible = !!g.mat.uniforms.uMap.value && f > 0;
      if (g.dots) g.dots.material.uniforms.uOpacity.value = 1 - 0.75 * f; // the dots step back once the map is in
      if (!g.sunAt || time - g.sunAt > 20) { g.sunAt = time; const sun = skyNow().sun; if (sun) g.mat.uniforms.uSun.value.copy(latLonToVec(sun.lat, sun.lon, 1)); }
    }
    S.uSpread.value = 0.35 / Math.max(0.2, this.height * this.sizeShown) * this.height; // the cloud is about a third of a metre around a desk-size model
    S.uTrue.value += (this.trueColor - S.uTrue.value) * ease(5);
    S.uDots.value += (1 - 0.88 * this.wire - S.uDots.value) * ease(6);
    S.uLines.value += (0.3 + 0.7 * this.wire - S.uLines.value) * ease(6);
    S.uBright.value += (this.bright - S.uBright.value) * ease(8);
    S.uDot.value = 0.0033 * this.dot * Math.max(1, (this.height * this.sizeShown) / 0.43); // bigger holograms (life size) get bigger dots, so they stay solid
    if (this.autoSpin) this.yaw = (this.yaw + dt * 0.25) % (Math.PI * 2);
    let d = this.yaw - this.yawShown; d = Math.atan2(Math.sin(d), Math.cos(d));
    this.yawShown += d * ease(6);
    // the Earth spins about its own axis (so your pin can face you, tipped to your latitude); anything else turns on its base
    if (this.globe) { this.turn.rotation.y = 0; this.globe.grp.rotation.y = this.yawShown; } else this.turn.rotation.y = this.yawShown;
    this.tilt.rotation.x += (this.tiltT - this.tilt.rotation.x) * ease(4);
    this.sizeShown += (this.size - this.sizeShown) * ease(6);
    this.turn.scale.setScalar(this.height * this.sizeShown);
    // the Earth grows about its own centre, so the place you zoomed to stays in front of you
    this.turn.position.y = this.globe ? -(0.05 + this.globe.R) * this.height * (this.sizeShown - 1) : 0;
    if (this.lifeSize) { const w = Math.min(this.height, 0.9) * 0.9; this.projector.scale.set(w, w, w); } // standing on the floor: just the rings at their feet
    else this.projector.scale.set(this.height * Math.max(0.6, this.sizeShown) * 0.9, this.height, this.height * Math.max(0.6, this.sizeShown) * 0.9);
    this.cone.visible = this.motes.visible = !this.lifeSize;
    this.projector.position.y = this.lifeSize ? -(this.lifeLift || 0) : 0; // the rings stay on the floor
    this.rings.forEach((r, i) => { r.material.opacity = (this.active ? [0.95, 0.6, 0.4] : [0.45, 0.25, 0.15])[i]; });
    this.explodeV += (this.explodeT - this.explodeV) * ease(5);
    for (const g of this.parts) if (!g.userData.dragging) g.position.copy(g.userData.home).addScaledVector(g.userData.out, this.explodeV);
    const mp = this.motes.geometry.attributes.position;
    for (let i = 0; i < mp.count; i++) { let y = mp.getY(i) + dt * 0.12; if (y > 1) y = 0; mp.setY(i, y); }
    mp.needsUpdate = true;
    if (this.globe) {
      const f = (time * 0.9) % 1; this.globe.ring.scale.setScalar(1 + f * 2.2); this.globe.ring.material.opacity = 1 - f;
    }
    this.root.updateMatrixWorld(true);
    S.uHostInv.value.copy(this.turn.matrixWorld).invert();
    // the name of the part you're pointing at or picked
    const part = this.selectedPart() || (this.hovered && (this.spec.parts || []).find((p) => p.id === this.hovered));
    const grp = part && (part.id === 'you' && this.globe ? this.globe.pin : part.id === 'place' && this.globe ? (this.globe.focus.children.at(-1) || this.globe.focus) : this.groupOf(part.id));
    if (grp) {
      _box.setFromObject(grp); _box.getCenter(_c); this.turn.worldToLocal(_c);
      this.label.position.set(_c.x + 0.32, Math.min(1.1, _c.y + 0.05), _c.z);
      this.label.scale.set(0.5, 0.5 / 3, 1);
      this.showLabel(part);
    } else this.label.visible = false;
    // the specs card, to the right of the hologram, facing you
    const sc = this.specsCard, want = this.specsOn ? 1 : 0;
    sc.material.opacity += (want - sc.material.opacity) * ease(8);
    sc.visible = sc.material.opacity > 0.02;
    if (sc.visible) {
      const key = this.spec.name + '|' + (this.spec.facts || []).join('|');
      if (key !== this.specsKey) { this.specsKey = key; this.drawSpecs(); }
      sc.scale.setScalar(this.height * 0.62);
      sc.position.set(this.height * (0.42 * Math.max(0.8, this.sizeShown) + 0.36), this.height * 0.6, 0.02);
    }
  }

  dispose() {
    this.root.removeFromParent();
    this.root.traverse((o) => { o.geometry?.dispose(); if (o.material && o.material !== HIT_MAT) { o.material.map?.dispose(); o.material.dispose(); } });
  }
}

function wrap(c, s, x, y, w, size, color) {
  c.font = `400 ${size}px Inter, system-ui, sans-serif`;
  const words = String(s).split(/\s+/); let line = '';
  for (const wd of words) {
    const t = line ? line + ' ' + wd : wd;
    if (c.measureText(t).width > w && line) { text(c, line, x, y, { size, color }); y += size * 1.35; line = wd; } else line = t;
  }
  if (line) { text(c, line, x, y, { size, color }); y += size * 1.35; }
  return y - size * 1.35 + size;
}

/** Two holograms become one project: the second stands next to the first, at the same scale. */
export function mergeSpecs(a, b) {
  const box = (s) => { let x0 = Infinity, x1 = -Infinity, y1 = -Infinity; for (const p of s.parts) { const [x = 0, y = 0] = p.pos || [], [sx = 1, sy = 1] = p.size || []; x0 = Math.min(x0, x - sx / 2); x1 = Math.max(x1, x + sx / 2); y1 = Math.max(y1, y + sy / 2); } return { x0, x1, h: y1 }; };
  const A = box(a), B = box(b);
  const k = A.h / Math.max(B.h, 1e-6) * 0.6;
  const shift = A.x1 - B.x0 * k + (A.x1 - A.x0) * 0.25;
  const parts = [...a.parts, ...b.parts.map((p) => ({ ...p, id: 'b-' + p.id, size: (p.size || [1, 1, 1]).map((v) => v * k), pos: [((p.pos || [])[0] || 0) * k + shift, ((p.pos || [])[1] || 0) * k, ((p.pos || [])[2] || 0) * k] }))];
  return { name: `${a.name} + ${b.name}`, kind: 'idea', parts, facts: [...(a.facts || []), ...(b.facts || [])].slice(0, 7), notes: [a.notes, b.notes].filter(Boolean).join('\n') };
}
