// 3D modelling by voice: a model is a list of simple shapes with real sizes in millimetres (boxes, cylinders,
// spheres, cones, rings, wedges…), each added to the solid or cut out of it. The solid is rebuilt with real
// boolean geometry (three-bvh-csg), so a hollowed box or a hole through a plate is a true solid: its volume is
// measured, and it can be saved as an STL file for a 3D printer. Edits change the recipe, never start again.
import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';
import { STLExporter } from 'three/addons/exporters/STLExporter.js';
import { Brush, Evaluator, ADDITION, SUBTRACTION, computeMeshVolume } from '../vendor/csg/three-bvh-csg.js';
import { placement, placementXR, roundRectPath, text } from './glass.js';

const SAVE = 'bytestein.models';
export const KINDS = ['box', 'cylinder', 'sphere', 'cone', 'torus', 'wedge', 'pyramid', 'hexprism'];
export const COLOURS = { white: '#f2f4f6', silver: '#c9d1d8', grey: '#8d969e', gray: '#8d969e', black: '#202326', red: '#e0342e', orange: '#f28a1e', yellow: '#f2cf2a', gold: '#d6ae3c',
  green: '#3cbf5a', cyan: '#4fd8ef', blue: '#3a78e0', navy: '#23407a', purple: '#8a52d8', pink: '#f06aa8', brown: '#8a5a32', wood: '#b9894f', copper: '#c87a4a' };
const FACES = { top: [1, 1], bottom: [1, -1], front: [2, 1], back: [2, -1], right: [0, 1], left: [0, -1] }; // axis, side
export const DENSITY = { PLA: 1.24, PETG: 1.27, ABS: 1.04, aluminium: 2.70, steel: 7.85, wood: 0.6 }; // g/cm³

export const newModel = (name = 'Model 1') => ({ name, shapes: [], seq: 0 });
const num = (v, d) => (Number.isFinite(+v) ? +v : d);

/** Clean up a shape from the AI or a command: known kind, sizes in mm, sensible limits. */
export function cleanShape(s, model) {
  const kind = KINDS.includes(String(s.kind).toLowerCase()) ? String(s.kind).toLowerCase() : /cube|block|plate|slab/.test(s.kind) ? 'box' : /ball/.test(s.kind) ? 'sphere' : /ring|donut/.test(s.kind) ? 'torus' : /tube|pipe|rod|disc|disk|cylinder/.test(s.kind) ? 'cylinder' : 'box';
  const size = [0, 1, 2].map((i) => Math.max(0.2, Math.min(5000, num(s.size?.[i], 40))));
  if (kind === 'sphere') size[1] = size[2] = size[0];
  if (kind === 'cylinder' || kind === 'cone' || kind === 'hexprism') size[2] = size[0];
  const out = { id: s.id || `S${++model.seq}`, kind, size, pos: [0, 1, 2].map((i) => num(s.pos?.[i], i === 1 ? size[1] / 2 : 0)), rot: [0, 1, 2].map((i) => num(s.rot?.[i], 0)),
    cut: !!s.cut, round: Math.max(0, num(s.round, 0)), wall: Math.max(0, num(s.wall, 0)), open: (Array.isArray(s.open) ? s.open : []).filter((f) => f in FACES),
    color: COLOURS[s.color] || (/^#[0-9a-f]{6}$/i.test(s.color || '') ? s.color : '#c9d1d8'), opacity: Math.max(0.15, Math.min(1, num(s.opacity, 1))), label: String(s.label || '').slice(0, 40) };
  if (kind === 'torus') out.size[1] = Math.min(out.size[1], out.size[0] / 2); // size: [outer diameter, tube thickness, -]
  return out;
}

function geometryOf(s, shrink = 0) {
  const [x, y, z] = s.size.map((v) => Math.max(0.1, v - shrink * 2));
  switch (s.kind) {
    case 'box': { const r = Math.min(s.round, Math.min(x, y, z) / 2 - 0.01); return r > 0.05 ? new RoundedBoxGeometry(x, y, z, 4, r) : new THREE.BoxGeometry(x, y, z); }
    case 'cylinder': return new THREE.CylinderGeometry(x / 2, x / 2, y, 64);
    case 'hexprism': return new THREE.CylinderGeometry(x / 2, x / 2, y, 6);
    case 'cone': return new THREE.ConeGeometry(x / 2, y, 64);
    case 'pyramid': { const g = new THREE.ConeGeometry(x / Math.SQRT2, y, 4); g.rotateY(Math.PI / 4); g.scale(1, 1, z / x); return g; }
    case 'sphere': return new THREE.SphereGeometry(x / 2, 48, 32);
    case 'torus': { const g = new THREE.TorusGeometry(Math.max(0.1, (x - s.size[1]) / 2), Math.max(0.05, (s.size[1] - shrink * 2) / 2), 24, 64); g.rotateX(Math.PI / 2); return g; }
    case 'wedge': { const sh = new THREE.Shape([new THREE.Vector2(-x / 2, -y / 2), new THREE.Vector2(x / 2, -y / 2), new THREE.Vector2(-x / 2, y / 2)]); const g = new THREE.ExtrudeGeometry(sh, { depth: z, bevelEnabled: false }); g.translate(0, 0, -z / 2); return g; }
    default: return new THREE.BoxGeometry(x, y, z);
  }
}
const deg = (v) => v * Math.PI / 180;
function brushOf(s, material, { shrink = 0, extendFaces = [] } = {}) {
  const g = geometryOf(s, shrink);
  if (extendFaces.length) { // the inside of an open shell runs out through the open faces
    g.computeBoundingBox(); const b = g.boundingBox, sc = [1, 1, 1], off = [0, 0, 0], size = [b.max.x - b.min.x, b.max.y - b.min.y, b.max.z - b.min.z];
    for (const f of extendFaces) { const [ax, side] = FACES[f]; const grow = shrink * 2 + 2; sc[ax] = (size[ax] + grow) / size[ax]; off[ax] += side * grow / 2; }
    g.scale(...sc); g.translate(...off);
  }
  const br = new Brush(g, material);
  br.position.set(...s.pos); br.rotation.set(deg(s.rot[0]), deg(s.rot[1]), deg(s.rot[2]));
  br.updateMatrixWorld(true);
  return br;
}

/** Build the solid. Returns { mesh, volume (mm³), bounds (Box3), byMaterial: Map(material → shape id) }. */
export function buildSolid(model) {
  const ev = new Evaluator(); ev.useGroups = true; ev.consolidateGroups = true;
  const mats = new Map(), byMaterial = new Map();
  const matFor = (s) => { if (!mats.has(s.id)) { const m = new THREE.MeshStandardMaterial({ color: s.color, roughness: 0.42, metalness: 0.25, transparent: s.opacity < 1, opacity: s.opacity, side: THREE.DoubleSide }); mats.set(s.id, m); byMaterial.set(m, s.id); } return mats.get(s.id); };
  let solid = null;
  const parts = model.shapes.filter((s) => !s.cut), cuts = model.shapes.filter((s) => s.cut);
  for (const s of parts) {
    let b = brushOf(s, matFor(s));
    if (s.wall > 0 || s.open.length) { // a shell: the shape minus a smaller copy of itself, open where asked
      const wall = s.wall > 0 ? s.wall : Math.max(1, Math.min(...s.size) * 0.06);
      const inner = brushOf(s, matFor(s), { shrink: wall, extendFaces: s.open });
      b = ev.evaluate(b, inner, SUBTRACTION);
    }
    solid = solid ? ev.evaluate(solid, b, ADDITION) : b;
  }
  if (solid) for (const s of cuts) solid = ev.evaluate(solid, brushOf(s, matFor(s)), SUBTRACTION);
  if (!solid) return null;
  const mesh = new THREE.Mesh(solid.geometry, solid.material);
  mesh.geometry.computeBoundingBox();
  let volume = 0; try { volume = Math.abs(computeMeshVolume(mesh)); } catch { volume = 0; }
  return { mesh, volume, bounds: mesh.geometry.boundingBox.clone(), byMaterial };
}

const fmt = (v) => (Math.abs(v) >= 100 ? Math.round(v) : +v.toFixed(1));
export const dimsText = (b) => `${fmt(b.max.x - b.min.x)} × ${fmt(b.max.z - b.min.z)} × ${fmt(b.max.y - b.min.y)} mm`;

function canvasTex(w, h, draw) { const cv = document.createElement('canvas'); cv.width = w; cv.height = h; draw(cv.getContext('2d'), w, h); const t = new THREE.CanvasTexture(cv); t.colorSpace = THREE.SRGBColorSpace; return t; }

/** The model on show: on a holographic turntable, with its size, volume and a grid in centimetres. */
export class ModelStage {
  constructor(parent) { this.parent = parent; this.model = null; this.root = null; this.undo = []; this.selected = null; this.grabs = new Map(); this.R = 1; this.yaw = 0.5; this.spin = 0; }
  get open() { return !!this.model; }
  saved() { try { return JSON.parse(localStorage.getItem(SAVE)) || []; } catch { return []; } }
  save() {
    if (!this.model) return;
    const list = this.saved().filter((m) => m.name !== this.model.name); list.unshift(this.model);
    try { localStorage.setItem(SAVE, JSON.stringify(list.slice(0, 20))); } catch { /* full */ }
  }
  start(model) {
    this.close(false);
    this.model = model; this.undo = []; this.selected = null; this.root = new THREE.Group(); this.root.name = 'model';
    this.tilt = new THREE.Group(); this.tilt.rotation.x = 0.32; this.root.add(this.tilt); // seen a little from above
    this.turn = new THREE.Group(); this.tilt.add(this.turn);
    this.base = this.makeBase(); this.tilt.add(this.base);
    this.card = new THREE.Mesh(new THREE.PlaneGeometry(1, 1), new THREE.MeshBasicMaterial({ transparent: true, depthWrite: false, toneMapped: false })); this.root.add(this.card);
    this.parent.add(this.root); this.place(); this.rebuild();
  }
  close(keep = true) { if (keep) this.save(); if (this.root) { this.root.removeFromParent(); this.root.traverse((o) => { o.geometry?.dispose(); (Array.isArray(o.material) ? o.material : o.material ? [o.material] : []).forEach((m) => { m.map?.dispose(); m.dispose(); }); }); } this.root = null; this.model = null; }
  /** Change the recipe (with undo), then rebuild. */
  change(fn) {
    const before = JSON.stringify(this.model);
    try { fn(this.model); } catch (e) { this.model = JSON.parse(before); throw e; }
    this.undo.push(before); if (this.undo.length > 30) this.undo.shift();
    this.rebuild(); this.save();
  }
  undoLast() { const b = this.undo.pop(); if (!b) return false; this.model = JSON.parse(b); if (!this.model.shapes.some((s) => s.id === this.selected)) this.selected = null; this.rebuild(); this.save(); return true; }
  makeBase() {
    const g = new THREE.Group();
    const ring = new THREE.Mesh(new THREE.RingGeometry(0.15, 0.156, 96), new THREE.MeshBasicMaterial({ color: 0x8fe4f7, transparent: true, opacity: 0.7, side: THREE.DoubleSide, depthWrite: false, toneMapped: false }));
    ring.rotation.x = -Math.PI / 2; g.add(ring);
    const grid = new THREE.GridHelper(0.3, 12, 0x5fb8cc, 0x2a5866); grid.material.transparent = true; grid.material.opacity = 0.35; g.add(grid);
    return g;
  }
  rebuild() {
    if (!this.root) return;
    this.turn.traverse((o) => { if (o !== this.turn) { o.geometry?.dispose(); } }); this.turn.clear();
    this.built = buildSolid(this.model);
    if (this.built) {
      const { mesh, bounds } = this.built, size = bounds.getSize(new THREE.Vector3()), big = Math.max(size.x, size.y, size.z, 1);
      this.k = 0.24 / big; // shown about 24 cm across, whatever its real size
      mesh.scale.setScalar(this.k); mesh.position.set(-(bounds.min.x + bounds.max.x) / 2 * this.k, -bounds.min.y * this.k, -(bounds.min.z + bounds.max.z) / 2 * this.k);
      mesh.userData.model = true; this.turn.add(mesh); this.mesh = mesh;
      const edges = new THREE.LineSegments(featureEdges(mesh.geometry, 40), new THREE.LineBasicMaterial({ color: 0x9fefff, transparent: true, opacity: 0.4, toneMapped: false }));
      edges.scale.copy(mesh.scale); edges.position.copy(mesh.position); this.turn.add(edges);
      // the grid's squares are 1 cm of the real object, 5 cm or 10 cm on big things
      const cell = big > 600 ? 100 : big > 150 ? 50 : 10;
      this.base.remove(this.base.children[1]); const n = Math.max(2, Math.min(40, Math.round(0.3 / (cell * this.k))));
      const grid = new THREE.GridHelper(n * cell * this.k, n, 0x5fb8cc, 0x2a5866); grid.material.transparent = true; grid.material.opacity = 0.3; this.base.add(grid); this.cell = cell;
    } else this.mesh = null;
    this.highlight(); this.drawCard();
  }
  highlight() {
    this.selBox?.removeFromParent(); this.selBox = null;
    const s = this.selected && this.model.shapes.find((x) => x.id === this.selected);
    if (!s || !this.mesh) return;
    const g = geometryOf(s); const m = new THREE.Mesh(g); m.position.set(...s.pos); m.rotation.set(deg(s.rot[0]), deg(s.rot[1]), deg(s.rot[2]));
    const box = new THREE.LineSegments(new THREE.EdgesGeometry(g, 25), new THREE.LineBasicMaterial({ color: 0xffd36a, transparent: true, opacity: 0.95, depthTest: false, toneMapped: false }));
    box.position.copy(m.position); box.rotation.copy(m.rotation); box.renderOrder = 6;
    const wrap = new THREE.Group(); wrap.add(box); wrap.scale.copy(this.mesh.scale); wrap.position.copy(this.mesh.position); this.turn.add(wrap); this.selBox = wrap;
  }
  stats(material = 'PLA') {
    if (!this.built) return null;
    const v = this.built.volume / 1000; // cm³
    return { dims: dimsText(this.built.bounds), volume: v, mass: v * DENSITY[material], material };
  }
  drawCard() {
    const st = this.stats(), m = this.model, sel = this.selected && m.shapes.find((x) => x.id === this.selected);
    const t = canvasTex(900, 300, (c) => {
      roundRectPath(c, 4, 4, 892, 292, 30); c.fillStyle = 'rgba(8,16,24,0.84)'; c.fill(); c.strokeStyle = 'rgba(143,228,247,0.9)'; c.lineWidth = 4; c.stroke();
      text(c, m.name, 36, 62, { size: 40, weight: 700, color: '#eaf6fb', maxWidth: 820 });
      if (st) {
        text(c, st.dims, 36, 116, { size: 32, weight: 600, color: '#ffffff' });
        text(c, `Volume ${st.volume < 10 ? st.volume.toFixed(2) : Math.round(st.volume)} cm³ · about ${st.mass < 10 ? st.mass.toFixed(1) : Math.round(st.mass)} g printed solid in PLA · grid ${this.cell / 10} cm`, 36, 162, { size: 24, color: '#9fc6d4', maxWidth: 830 });
      } else text(c, 'Empty. Say “make a cube”, “a 60 mm cylinder”…', 36, 116, { size: 28, color: '#cfe6ef' });
      text(c, sel ? `Selected: ${sel.label || sel.kind} ${sel.id} · ${sel.size.slice(0, sel.kind === 'sphere' ? 1 : 3).map(fmt).join(' × ')} mm${sel.cut ? ' (a cut)' : ''}` : `${m.shapes.length} shape${m.shapes.length === 1 ? '' : 's'} · tap one to select it`, 36, 226, { size: 26, color: sel ? '#ffd36a' : '#cfe6ef', maxWidth: 830 });
    });
    this.card.material.map?.dispose(); this.card.material.map = t; this.card.material.needsUpdate = true;
    this.card.scale.set(0.24, 0.08, 1); this.card.position.set(0.31, 0.1, 0.02); this.card.rotation.set(0, -0.35, 0); // beside the model
  }
  orb() {
    if (!this.model) return null;
    const D = this.dist(), { position, pxToM } = (this.xr ? placementXR : placement)(230, 150, D * 1.4, this.s || 1);
    return { pos: position, scale: 64 * pxToM };
  }
  dist() { return this.xr ? (this.near ? 0.6 : Math.min(this.R, 0.85)) : this.R * 0.6; }
  layout(R, xr, near, s = 1) { this.R = R; this.xr = xr; this.near = near; this.s = s; this.place(); }
  place() {
    if (!this.root || this.moved) return;
    const { position } = (this.xr ? placementXR : placement)(600, 385, this.dist(), this.s || 1); // clear of the mute button below
    this.root.position.copy(position).add(new THREE.Vector3(0, -0.1, 0)); this.root.rotation.set(0, Math.atan2(-position.x, -position.z), 0);
  }
  hitTest(raycaster) {
    if (!this.mesh) return null;
    const hit = raycaster.intersectObject(this.mesh, false)[0];
    if (!hit) return null;
    const mats = Array.isArray(this.mesh.material) ? this.mesh.material : [this.mesh.material];
    const m = mats[hit.face?.materialIndex ?? 0];
    return { model: this, shapeId: this.built.byMaterial.get(m) || null, point: hit.point, distance: hit.distance };
  }
  select(id) { this.selected = id && this.selected !== id ? id : null; this.highlight(); this.drawCard(); }
  /** One hand turns the model (sideways) or carries it (held still a moment); two hands resize the view. */
  grabStart(id, worldPos, hit) { this.grabs.set(id, { last: worldPos.clone(), start: worldPos.clone(), t: performance.now(), moved: 0, shapeId: hit.shapeId, mode: 'turn' }); }
  grabMove(id, worldPos) {
    const g = this.grabs.get(id); if (!g) return;
    if (this.grabs.size === 2) { // two hands: the distance between them sets the size it's shown at
      const [a, b] = [...this.grabs.values()]; g.last.copy(worldPos);
      const d = a.last.distanceTo(b.last); if (!this.d0) { this.d0 = d; this.s0 = this.root.scale.x; }
      this.root.scale.setScalar(Math.max(0.3, Math.min(4, this.s0 * d / Math.max(0.02, this.d0)))); g.moved += 1; return;
    }
    const local = this.parent.worldToLocal(worldPos.clone()), prev = this.parent.worldToLocal(g.last.clone());
    g.moved += local.distanceTo(prev);
    if (g.mode === 'turn' && g.moved < 0.012 && performance.now() - g.t > 700) { g.mode = 'carry'; g.offset = this.root.position.clone().sub(local); }
    if (g.mode === 'turn') this.yaw += (local.x - prev.x) * 9;
    else { this.root.position.copy(local).add(g.offset); this.moved = true; }
    g.last.copy(worldPos);
  }
  grabEnd(id) { const g = this.grabs.get(id); this.grabs.delete(id); if (this.grabs.size < 2) this.d0 = null; if (!g) return null; return g.moved < 0.01 && g.mode === 'turn' ? { tap: g.shapeId } : null; }
  grabbing() { return this.grabs.size > 0; }
  update(dt) { if (!this.root) return; if (this.spin) this.yaw += dt * this.spin; this.turn.rotation.y += (this.yaw - this.turn.rotation.y) * (1 - Math.exp(-dt * 8)); }
  /** STL for a 3D printer, in millimetres. */
  stl() {
    if (!this.built) return null;
    const m = new THREE.Mesh(this.built.mesh.geometry.clone()); // the real size: no display scaling
    return new STLExporter().parse(m, { binary: true });
  }
}

/** Apply changes to the recipe. Returns the errors (an empty list when all went in). */
export function applyOps(model, ops, selected) {
  const errs = [];
  const target = (id) => model.shapes.find((s) => s.id === id) || model.shapes.find((s) => s.id === selected) || model.shapes.at(-1);
  for (const op of ops) {
    try {
      if (op.op === 'add' && op.shape) model.shapes.push(cleanShape(op.shape, model));
      else if (op.op === 'set') { const s = target(op.id); if (!s) throw new Error('no shape to change'); const { op: _o, id: _i, ...rest } = op; Object.assign(s, cleanShape({ ...s, ...rest, id: s.id }, model)); }
      else if (op.op === 'remove') { const s = target(op.id); if (!s) throw new Error('nothing to remove'); model.shapes = model.shapes.filter((x) => x !== s); }
      else if (op.op === 'scale') {
        const f = Math.max(0.05, Math.min(20, num(op.factor, 1)));
        const list = op.whole || (!op.id && !selected) ? model.shapes : [target(op.id)].filter(Boolean);
        for (const s of list) { s.size = s.size.map((v) => v * f); s.round *= f; s.wall *= f; if (list.length > 1) s.pos = s.pos.map((v) => v * f); else s.pos[1] = s.pos[1] - s.size[1] / f / 2 + s.size[1] / 2; }
      } else if (op.op === 'move') { const s = target(op.id); if (!s) throw new Error('nothing to move'); s.pos = s.pos.map((v, i) => v + num(op.by?.[i], 0)); }
      else if (op.op === 'rename' && op.name) model.name = String(op.name).slice(0, 60);
      else throw new Error(`unknown change ${op.op}`);
    } catch (e) { errs.push(e.message); }
  }
  return errs;
}

/** The model's real edges only. Joining solids leaves seams inside flat faces (one long triangle edge meeting two short
 * ones); a plain edge finder draws those as lines. Here an edge is drawn only where the surface actually folds. */
function featureEdges(geom, deg) {
  const pos = geom.attributes.position, idx = geom.index, n = idx ? idx.count : pos.count, cos = Math.cos((deg * Math.PI) / 180);
  const P = (i) => new THREE.Vector3().fromBufferAttribute(pos, idx ? idx.getX(i) : i), q = (v) => `${Math.round(v.x * 1e3)},${Math.round(v.y * 1e3)},${Math.round(v.z * 1e3)}`;
  const open = new Map(), out = [], loose = [];
  for (let t = 0; t < n; t += 3) {
    const a = P(t), b = P(t + 1), c = P(t + 2), nrm = new THREE.Vector3().subVectors(b, a).cross(new THREE.Vector3().subVectors(c, a));
    if (nrm.lengthSq() < 1e-14) continue; nrm.normalize();
    for (const [u, v] of [[a, b], [b, c], [c, a]]) {
      const ku = q(u), kv = q(v); if (ku === kv) continue; const k = ku < kv ? ku + '|' + kv : kv + '|' + ku, other = open.get(k);
      if (other) { open.delete(k); if (other.n.dot(nrm) < cos) out.push(u, v); } else open.set(k, { u, v, n: nrm });
    }
  }
  // edges with no exact partner: a seam (another face on the same line, same plane) is dropped; a real fold or rim is kept
  for (const e of open.values()) loose.push(e);
  if (loose.length < 4000) for (const e of loose) {
    const d = new THREE.Vector3().subVectors(e.v, e.u), len = d.length(); d.normalize(); let partner = null;
    for (const f of loose) {
      if (f === e) continue; const fd = new THREE.Vector3().subVectors(f.v, f.u).normalize();
      if (Math.abs(fd.dot(d)) < 0.9999) continue;
      const w = new THREE.Vector3().subVectors(f.u, e.u), off = w.clone().sub(d.clone().multiplyScalar(w.dot(d))).length(); if (off > 1e-3 * Math.max(1, len)) continue;
      const s0 = w.dot(d), s1 = new THREE.Vector3().subVectors(f.v, e.u).dot(d), lo = Math.min(s0, s1), hi = Math.max(s0, s1);
      if (Math.min(hi, len) - Math.max(lo, 0) > 1e-4) { partner = f; break; }
    }
    if (!partner || partner.n.dot(e.n) < cos) out.push(e.u, e.v);
  }
  return new THREE.BufferGeometry().setFromPoints(out);
}
