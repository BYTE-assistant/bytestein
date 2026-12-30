// Where holograms live in front of you, and how your hands work on them:
//  • pinch (or trigger) a part and let go       → select that part (it turns gold and shows its name)
//  • pinch and drag sideways                    → turn the model
//  • pinch with both hands and pull apart       → make it bigger / smaller
//  • pinch and hold still for a moment, then move → carry it; drop it onto another hologram to combine the two
import * as THREE from 'three';
import { placement, placementXR } from './glass.js';
import { Hologram } from './holo.js';
import * as projects from './projects.js';

const SLOTS = [630, 410, 850]; // up to three side by side (design px across the view) // up to three side by side (design px across the view)
const _a = new THREE.Vector3(), _b = new THREE.Vector3();

export class HoloStage {
  constructor(parent, hooks) {
    this.parent = parent; this.hooks = hooks;
    this.items = []; this.active = null;
    this.grabs = new Map(); // hand id → grab
    this.R = 1.8; this.xr = false; this.near = false;
  }

  get open() { return this.items.length > 0; }

  show(spec, { saved = false } = {}) {
    if (this.items.length >= 3) this.close(this.items[0]);
    const h = new Hologram(spec);
    h.saved = saved;
    h.onAction = (a) => this.hooks.onAction(a, h);
    this.parent.add(h.root);
    this.items.push(h); this.active = h;
    this.place();
    return h;
  }

  replaceSpec(h, spec) { h.setSpec({ ...spec, id: h.spec.id }); }

  close(h = this.active) {
    if (!h) return;
    h.dispose();
    this.items = this.items.filter((x) => x !== h);
    if (this.active === h) this.active = this.items.at(-1) || null;
    this.place();
  }
  closeAll() { [...this.items].forEach((h) => this.close(h)); }

  /** Distances: within reach of your hands in the headset, a comfortable size on a screen. */
  layout(R, xr, near) { this.R = R; this.xr = xr; this.near = near; this.place(); }
  place() {
    const D = this.xr ? (this.near ? 0.62 : Math.min(this.R, 1.0)) : this.R * 0.62;
    const place = this.xr ? placementXR : placement;
    this.items.forEach((h, i) => {
      if (h.moved) return; // you put it somewhere yourself
      const n = this.items.length, f = n === 1 ? 1 : n === 2 ? 0.62 : 0.5; // smaller when sharing the space
      const cx = n === 1 ? 630 : n === 2 ? [440, 820][i] : SLOTS[i];
      const { position } = place(cx, n === 1 ? 470 : 440, D);
      h.root.position.copy(position);
      h.root.rotation.set(0, Math.atan2(-position.x, -position.z), 0);
      h.height = 0.36 * D / 0.75 * f;
      h.bar.mesh.scale.setScalar(0.27 * D / 0.75 * Math.max(0.75, f));
      h.bar.mesh.position.set(0, -0.045 * D / 0.75 * f, 0.10 * D / 0.75 * f);
      h.bar.mesh.rotation.set(-0.55, 0, 0);
    });
  }

  /** The bars behave like the other panels (buttons, hover, the slider). */
  barMeshes() { return this.items.map((h) => h.bar.mesh); }

  hitTest(raycaster) {
    let best = null;
    for (const h of this.items) { const r = h.hitTest(raycaster); if (r && (!best || r.distance < best.distance)) best = r; }
    return best;
  }
  hover(hit) { for (const h of this.items) h.setHovered(hit?.holo === h ? hit.part.id : null); }

  /** Where the sphere waits while holograms are up: small, up and to the left, out of the way. */
  orb() {
    if (!this.items.length) return null;
    const D = this.xr ? (this.near ? 0.62 : Math.min(this.R, 1.0)) : this.R * 0.62;
    const { position, pxToM } = (this.xr ? placementXR : placement)(250, 190, D * 1.4);
    return { pos: position, scale: 70 * pxToM };
  }

  // ----- hands
  grabStart(id, worldPos, hit) {
    const h = hit.holo;
    this.active = h;
    h.autoSpin = false;
    this.grabs.set(id, { h, part: hit.part, start: worldPos.clone(), last: worldPos.clone(), t: performance.now(), moved: 0, mode: 'turn' });
    const two = [...this.grabs.values()].filter((g) => g.h === h);
    if (two.length === 2) { // both hands on it: size
      const [g1, g2] = two;
      g1.mode = g2.mode = 'size';
      h.twoStart = { d: g1.last.distanceTo(g2.last), size: h.size };
    }
  }
  grabMove(id, worldPos) {
    const g = this.grabs.get(id);
    if (!g) return;
    const h = g.h;
    const local = this.parent.worldToLocal(_a.copy(worldPos)), prev = this.parent.worldToLocal(_b.copy(g.last));
    g.moved += local.distanceTo(prev);
    if (g.mode === 'turn' && g.moved < 0.012 && performance.now() - g.t > 700) { g.mode = 'carry'; g.offset = h.root.position.clone().sub(local); this.hooks.pulse?.(id); }
    if (g.mode === 'turn') h.setYaw(h.yaw + (local.x - prev.x) * 7);
    else if (g.mode === 'carry') { h.root.position.copy(local).add(g.offset); h.moved = true; }
    else if (g.mode === 'size' && h.twoStart) {
      const others = [...this.grabs.values()].filter((x) => x.h === h && x !== g);
      if (others[0]) h.size = Math.max(0.4, Math.min(2.6, h.twoStart.size * worldPos.distanceTo(others[0].last) / Math.max(0.02, h.twoStart.d)));
    }
    g.last.copy(worldPos);
  }
  /** Returns what happened: a tap on a part, or a hologram dropped onto another. */
  grabEnd(id) {
    const g = this.grabs.get(id);
    if (!g) return null;
    this.grabs.delete(id);
    const h = g.h;
    if (g.mode === 'size') { h.twoStart = null; return null; }
    if (g.mode === 'carry') {
      const other = this.items.find((x) => x !== h && x.root.position.distanceTo(h.root.position) < 0.16 * Math.max(1, this.R / 1.8));
      return other ? { drop: { moving: h, onto: other } } : null;
    }
    if (g.moved < 0.015 && performance.now() - g.t < 700) return { tap: { holo: h, part: g.part } };
    return null;
  }
  grabbing() { return this.grabs.size > 0; }

  update(dt, time) { for (const h of this.items) h.update(dt, time); }

  // ----- projects
  save(h = this.active) {
    if (!h) return null;
    h.spec.id = projects.save(h.spec);
    h.saved = true; h.bar.dirty = true;
    return h.spec.id;
  }
}
