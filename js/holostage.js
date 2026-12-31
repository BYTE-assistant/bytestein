// Where holograms live in front of you, and how your hands work on them:
//  • pinch (or trigger) a part and let go       → select that part (it glows and shows its name)
//  • pinch and drag sideways                    → turn the model
//  • pinch with both hands and pull apart       → make it bigger / smaller
//  • pinch and hold still for a moment, then move → carry it; drop it onto another hologram to combine the two
//  • in Edit mode: pinch a part and move it      → the part moves; both hands on one part → resize that part
import * as THREE from 'three';
import { placement, placementXR } from './glass.js';
import { Hologram } from './holo.js';
import * as projects from './projects.js';

const _a = new THREE.Vector3(), _b = new THREE.Vector3();

export class HoloStage {
  constructor(parent, hooks) {
    this.parent = parent; this.hooks = hooks;
    this.items = []; this.active = null;
    this.grabs = new Map(); // hand id → grab
    this.R = 1.8; this.xr = false; this.near = false;
  }

  get open() { return this.items.length > 0; }
  setActive(h) { this.active = h; if (h) h.shownAt = performance.now(); for (const x of this.items) x.active = x === h; }

  /** A new hologram takes the place of the one on show, unless you asked for it next to it (keep). */
  show(spec, { saved = false, keep = false } = {}) {
    if (!keep) this.closeAll();
    if (this.items.length >= 4) this.close(this.items[0]); // four at once; the oldest makes way
    const h = new Hologram(spec);
    h.saved = saved;
    this.parent.add(h.root);
    this.items.push(h); this.setActive(h);
    this.place();
    return h;
  }

  replaceSpec(h, spec, opts) { h.setSpec({ ...spec, id: spec.id || h.spec.id }, opts); }

  close(h = this.active, { instant = false } = {}) {
    if (!h) return;
    (this.closed ||= []).push(h.spec); if (this.closed.length > 6) this.closed.shift(); // so you can bring it back
    this.items = this.items.filter((x) => x !== h);
    if (instant || !h.revealed()) h.dispose();
    else { (this.leaving ||= []).push(h); h.dissolve(() => { h.dispose(); this.leaving = this.leaving.filter((x) => x !== h); }); } // it dissolves into particles
    if (this.active === h) this.setActive(this.items.at(-1) || null);
    this.place();
  }
  closeAll() { [...this.items].forEach((h) => this.close(h)); }

  /** Distances: within reach of your hands in the headset, a comfortable size on a screen. */
  layout(R, xr, near, s = 1) { this.R = R; this.xr = xr; this.near = near; this.s = s; this.place(); }
  dist() { return this.xr ? (this.near ? 0.62 : Math.min(this.R, 1.0)) : this.R * 0.62; }
  place() {
    const D = this.dist();
    const place = this.xr ? placementXR : placement;
    this.items.forEach((h, i) => {
      if (h.moved || h.lifeSize) return; // you put it somewhere yourself, or it stands on the floor at life size
      const n = this.items.length, f = [1, 0.66, 0.52, 0.44][n - 1]; // smaller when sharing the space
      const cx = n === 1 ? 630 : n === 2 ? [450, 810][i] : n === 3 ? [360, 630, 900][i] : [300, 520, 740, 960][i];
      const { position } = place(cx, n === 1 ? 470 : 450, D, this.s || 1);
      h.root.position.copy(position);
      h.root.rotation.set(0, Math.atan2(-position.x, -position.z), 0);
      h.height = 0.4 * D / 0.75 * f * (this.s || 1);
    });
  }

  hitTest(raycaster) {
    let best = null;
    for (const h of this.items) { const r = h.hitTest(raycaster); if (r && (!best || r.distance < best.distance)) best = r; }
    return best;
  }
  hover(hit) { for (const h of this.items) h.setHovered(hit?.holo === h ? hit.part.id : null); }

  /** Where the sphere waits while holograms are up: small, up and to the left, out of the way. */
  orb() {
    if (!this.items.length) return null;
    const D = this.dist();
    const { position, pxToM } = (this.xr ? placementXR : placement)(230, 150, D * 1.4, this.s || 1);
    return { pos: position, scale: 64 * pxToM };
  }

  // ----- hands
  grabStart(id, worldPos, hit, carry = false, yaw = null) {
    const h = hit.holo;
    this.setActive(h);
    h.autoSpin = false;
    const editPart = h.editing && hit.part && h.kind !== 'globe' && h.kind !== 'photo' ? h.groupOf(hit.part.id) : null;
    const g = { h, part: hit.part, start: worldPos.clone(), last: worldPos.clone(), t: performance.now(), moved: 0, mode: editPart ? 'part' : 'turn', grp: editPart };
    if (carry && !editPart) { g.mode = 'carry'; g.offset = h.root.position.clone().sub(this.parent.worldToLocal(_a.copy(worldPos))); g.yaw0 = yaw; g.hy0 = h.yaw; h.moved = true; }
    this.grabs.set(id, g);
    const two = [...this.grabs.values()].filter((x) => x.h === h);
    if (two.length === 2) {
      const [g1, g2] = two;
      if (g1.grp && g1.grp === g2.grp) { g1.mode = g2.mode = 'partsize'; h.twoStart = { d: g1.last.distanceTo(g2.last), s: g1.grp.scale.x }; } // both hands on one part: resize it
      else { g1.mode = g2.mode = 'size'; h.twoStart = { d: g1.last.distanceTo(g2.last), size: h.size }; }
    }
  }
  grabMove(id, worldPos, yaw = null, push = 0) {
    const g = this.grabs.get(id);
    if (!g) return;
    const h = g.h;
    const local = this.parent.worldToLocal(_a.copy(worldPos)), prev = this.parent.worldToLocal(_b.copy(g.last));
    g.moved += local.distanceTo(prev);
    if (g.mode === 'turn' && g.moved < 0.012 && performance.now() - g.t > 400) { g.mode = 'carry'; g.offset = h.root.position.clone().sub(local); this.hooks.pulse?.(id); }
    if (g.mode === 'turn') h.setYaw(h.yaw + (local.x - prev.x) * 7);
    else if (g.mode === 'carry') {
      if (push) g.offset.add(_b.copy(g.offset).setY(0).normalize().multiplyScalar(push)); // thumbstick: push it away or pull it closer
      h.root.position.copy(local).add(g.offset); h.moved = true;
      if (yaw != null && g.yaw0 != null) { let d = yaw - g.yaw0; d = Math.atan2(Math.sin(d), Math.cos(d)); h.setYaw(g.hy0 + d * 1.5); } // twist your wrist to turn it
    }
    else if (g.mode === 'part') { // moving one part of your design
      const parent = g.grp.parent;
      const now = parent.worldToLocal(_a.copy(worldPos)), was = parent.worldToLocal(_b.copy(g.last));
      if (g.moved > 0.004) { g.grp.userData.home.add(now.sub(was)); g.edited = true; }
    } else if ((g.mode === 'size' || g.mode === 'partsize') && h.twoStart) {
      const other = [...this.grabs.values()].find((x) => x.h === h && x !== g);
      if (other) {
        const f = worldPos.distanceTo(other.last) / Math.max(0.02, h.twoStart.d);
        if (g.mode === 'size') h.size = Math.max(0.4, Math.min(2.6, h.twoStart.size * f));
        else { g.grp.scale.setScalar(Math.max(0.2, Math.min(5, h.twoStart.s * f))); g.edited = other.edited = true; }
      }
    }
    g.last.copy(worldPos);
  }
  /** Returns what happened: a tap on a part, a hologram dropped onto another, or an edit to save. */
  grabEnd(id) {
    const g = this.grabs.get(id);
    if (!g) return null;
    this.grabs.delete(id);
    const h = g.h;
    if (g.mode === 'size') { h.twoStart = null; return null; }
    if (g.mode === 'partsize') {
      h.twoStart = null;
      if (!g.edited || [...this.grabs.values()].some((x) => x.grp === g.grp)) return null;
      const s = g.grp.scale.x; g.grp.scale.setScalar(1);
      g.part.size = (g.part.size || [1, 1, 1]).map((v) => +(v * s).toFixed(3));
      return { edited: h, rebuild: true };
    }
    if (g.mode === 'part') {
      if (g.edited) { const p = g.grp.userData.home; g.part.pos = [p.x, p.y, p.z].map((v) => +v.toFixed(3)); return { edited: h }; }
      return performance.now() - g.t < 900 ? { tap: { holo: h, part: g.part } } : null;
    }
    if (g.mode === 'carry') {
      const other = this.items.find((x) => x !== h && x.root.position.distanceTo(h.root.position) < 0.16 * Math.max(1, this.R / 1.8));
      return other ? { drop: { moving: h, onto: other } } : null;
    }
    if (g.moved < 0.015 && performance.now() - g.t < 700) return { tap: { holo: h, part: g.part } };
    return null;
  }
  grabbing() { return this.grabs.size > 0; }
  /** The hologram your hand is inside or right next to, for grabbing with a fist. */
  nearest(worldPos) {
    let best = null, bd = Infinity;
    for (const h of this.items) {
      const box = (h._box ||= new THREE.Box3()).setFromObject(h.root, false), d = box.distanceToPoint(worldPos);
      if (d < 0.12 && d < bd) { bd = d; best = h; }
    }
    return best;
  }
  /** "Put the holograms back": everything you moved returns to its place in front of you. */
  resetPlaces() { for (const h of this.items) h.moved = false; this.place(); }

  /**
   * Life size: the hologram stands on the floor in front of you, at its real height (metres), upright whichever way you look.
   * 0 puts it back on its projector.
   */
  setLifeSize(h, metres) {
    // only part of them in the picture (head to waist): show that part at its real size, at the height it really is
    const whole = h.whole || 1;
    h.lifeSize = metres ? metres * whole : 0; h.lifeLift = metres ? metres * (1 - whole) : 0; h.moved = false; h.size = 1;
    if (!metres) { this.place(); return; }
    this.parent.updateMatrixWorld(true);
    // 1.6 m in front of you, level, on the floor (in the headset the floor is at 0; on a screen, 1.6 m below your eyes)
    const head = new THREE.Vector3(), fwd = new THREE.Vector3();
    this.parent.getWorldPosition(head);
    fwd.set(0, 0, -1).applyQuaternion(this.parent.getWorldQuaternion(new THREE.Quaternion())); fwd.y = 0;
    if (fwd.lengthSq() < 1e-6) fwd.set(0, 0, -1); fwd.normalize();
    h.lifeAt = head.clone().addScaledVector(fwd, 1.6 + metres * 0.15); h.lifeAt.y = this.xr ? 0 : head.y - 1.6;
    h.lifeYaw = Math.atan2(-fwd.x, -fwd.z);
  }

  update(dt, time, pixel) {
    for (const h of this.items) {
      if (h.lifeSize && h.lifeAt) { // keep it standing where it was put, even as the console follows your head
        this.parent.updateMatrixWorld(true);
        h.root.position.copy(this.parent.worldToLocal(h.lifeAt.clone().setY(h.lifeAt.y + (h.lifeLift || 0))));
        const pq = this.parent.getWorldQuaternion(new THREE.Quaternion()).invert();
        h.root.quaternion.copy(pq.multiply(new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), h.lifeYaw)));
        h.height += (h.lifeSize - h.height) * Math.min(1, dt * 3);
      }
      h.update(dt, time, pixel);
    }
    for (const h of this.leaving || []) h.update(dt, time, pixel);
  }

  // ----- projects
  save(h = this.active) {
    if (!h) return null;
    h.spec.id = projects.save(h.spec);
    h.saved = true;
    return h.spec.id;
  }
}
