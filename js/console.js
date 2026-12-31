// The control console: one curved glass bar in front of you, low down, like in the picture. From left to right:
// the BYTESTEIN pill (tap to mute) with the live sound wave; the hologram tools (3D Spawn, Rotate, Scale, Wireframe,
// Specs, Edit) with Light/Dots/Layers sliders and a Zoom knob above them; the Turn slider; the name of the design on show
// (swipe it sideways for your other designs); Audio, Climate and True colour; the lock; and Apps, Browser, Files,
// Settings with the time and battery. It controls whichever hologram is active.
// Also here: the simple round mute button under the sphere, for when the console is put away.
import * as THREE from 'three';
import { roundRectPath, text, placement, placementXR } from './glass.js';
import { icon } from './icons.js';

const W = 1400, H = 220, S = 1.5; // design units; drawn at 1.5× for sharp text
const WARMC = '#9fe3f5', INK = '#f4f8fa', DIM = 'rgba(244,248,250,0.62)';

export class Console {
  constructor(hooks) {
    this.h = hooks;
    this.canvas = document.createElement('canvas');
    this.canvas.width = W * S; this.canvas.height = H * S;
    this.ctx = this.canvas.getContext('2d');
    this.texture = new THREE.CanvasTexture(this.canvas);
    this.texture.colorSpace = THREE.SRGBColorSpace;
    this.texture.anisotropy = 8;
    this.material = new THREE.MeshBasicMaterial({ map: this.texture, transparent: true, depthWrite: false, toneMapped: false, side: THREE.DoubleSide, opacity: 0 });
    this.mesh = new THREE.Mesh(new THREE.BufferGeometry(), this.material);
    this.mesh.userData.panel = this; this.mesh.renderOrder = 5; this.mesh.visible = false;
    this.regions = []; this.hover = null; this.dirty = true; this.key = '';
    this.v = 0; this.target = 0; this.waveT = 0; this.swipe = null;
    this.w = W; this.h2 = H;
  }

  /** Bring it out (true) or put it away (false). Returns whether anything changed. */
  show(on) { const t = on ? 1 : 0; if (t === this.target) return false; this.target = t; return true; }
  get out() { return this.target === 1; }

  /** A curved strip around you at arm's length, tipped back like a desk. */
  layout(R, xr, near, s = 1) {
    const D = xr ? (near ? 0.5 : Math.min(R, 0.8)) : R * 0.55;
    const { position } = (xr ? placementXR : placement)(630, 608, D, s);
    const r0 = Math.hypot(position.x, position.z), y0 = position.y;
    const span = 0.96, arc = r0 * span, hgt = arc * H / W, cols = 64;
    const pos = [], uv = [], idx = [];
    for (let j = 0; j <= 1; j++) for (let i = 0; i <= cols; i++) {
      const u = i / cols, th = (u - 0.5) * span, v = j;
      const r = r0 + (v - 0.5) * hgt * 0.55, y = y0 + (v - 0.5) * hgt * 0.84; // the top edge leans away from you
      pos.push(Math.sin(th) * r, y, -Math.cos(th) * r); uv.push(u, v);
    }
    for (let i = 0; i < cols; i++) { const a = i, b = i + 1, c = i + cols + 1, d = i + cols + 2; idx.push(a, b, d, a, d, c); }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2)); g.setIndex(idx);
    g.computeBoundingSphere();
    this.mesh.geometry.dispose(); this.mesh.geometry = g;
    this.baseY = 0; this.D = D;
  }

  region(id, x, y, w, h, onClick, meta = {}) { this.regions.push({ id, x, y, w, h, onClick, ...meta }); return this.hover === id; }
  uvToLocal(uv) { return { x: uv.x * W, y: (1 - uv.y) * H }; }
  hit(uv) {
    const p = this.uvToLocal(uv);
    for (let i = this.regions.length - 1; i >= 0; i--) { const r = this.regions[i]; if (p.x >= r.x && p.x <= r.x + r.w && p.y >= r.y && p.y <= r.y + r.h) return { region: r, local: p }; }
    return null;
  }
  setHover(id) { if (this.hover !== id) { this.hover = id; this.dirty = true; } }
  setOpacity() {}

  stateKey() {
    const h = this.h.holo(), m = this.h.mic(), d = this.h.designs();
    return [h ? [h.spec.name, h.saved, h.selected, h.autoSpin, h.wire, h.trueColor, h.specsOn, h.editing, h.size.toFixed(2), Math.round(((h.yaw % 6.283) + 6.283) % 6.283 * 20), h.bright.toFixed(2), h.dot.toFixed(2), h.explodeT.toFixed(2), h.kind].join('|') : '-',
      m.muted, m.state, this.h.locked(), d.i, d.n, this.h.clock(), JSON.stringify(this.h.battery() || {}), this.swipe ? Math.round(this.swipe.dx / 8) : 0].join('#');
  }

  update(dt) {
    this.v += (this.target - this.v) * (1 - Math.exp(-dt * 6));
    if (Math.abs(this.target - this.v) < 0.002) this.v = this.target;
    this.material.opacity = this.v;
    this.mesh.visible = this.v > 0.01;
    this.mesh.position.y = -(1 - this.v) * 0.06;
    if (!this.mesh.visible) return;
    const k = this.stateKey();
    if (k !== this.key) { this.key = k; this.dirty = true; }
    this.waveT += dt;
    const m = this.h.mic();
    if (this.waveT > 0.1 && !m.muted && (m.state === 'speaking' || m.level > 0.01)) { this.waveT = 0; this.dirty = true; } // the wave moves ~10× a second
    if (this.dirty) this.redraw();
  }

  redraw() {
    const c = this.ctx, H0 = this.h, h = H0.holo(), m = H0.mic();
    c.setTransform(S, 0, 0, S, 0, 0);
    c.clearRect(0, 0, W, H);
    this.regions = [];
    const glass = (x, y, w, hh, r, a = 1) => {
      roundRectPath(c, x, y, w, hh, r);
      const g = c.createLinearGradient(0, y, 0, y + hh); g.addColorStop(0, `rgba(250,248,244,${0.30 * a})`); g.addColorStop(1, `rgba(190,186,180,${0.20 * a})`);
      c.fillStyle = g; c.fill();
      c.strokeStyle = `rgba(255,255,255,${0.7 * a})`; c.lineWidth = 1.4; c.stroke();
      c.save(); roundRectPath(c, x + 2, y + 2, w - 4, hh * 0.45, r); c.clip();
      c.fillStyle = `rgba(255,255,255,${0.07 * a})`; c.fillRect(x, y, w, hh * 0.45); c.restore();
    };
    const well = (x, y, w, hh, r) => { roundRectPath(c, x, y, w, hh, r); c.fillStyle = 'rgba(20,18,16,0.30)'; c.fill(); c.strokeStyle = 'rgba(255,255,255,0.35)'; c.lineWidth = 1; c.stroke(); };
    const glow = (on) => { c.shadowColor = on ? 'rgba(255,190,106,0.95)' : 'transparent'; c.shadowBlur = on ? 14 : 0; };
    // the two tiers of glass
    glass(46, 6, W - 92, 70, 26, 0.85);
    glass(4, 82, W - 8, 134, 44);
    const off = !h;

    // ---- top tier: Light / Dots / Layers sliders, Zoom knob
    const vslider = (id, x, label, val, set) => {
      const y0 = 14, y1 = 50, hv = this.region(id, x - 18, 8, 36, 64, null, { onDrag: (p) => { if (h) set(Math.max(0, Math.min(1, (y1 - p.y) / (y1 - y0)))); } });
      c.strokeStyle = 'rgba(255,255,255,0.35)'; c.lineWidth = 4; c.lineCap = 'round'; c.beginPath(); c.moveTo(x, y0); c.lineTo(x, y1); c.stroke();
      const ky = y1 - val * (y1 - y0);
      c.strokeStyle = off ? 'rgba(255,255,255,0.3)' : WARMC; c.beginPath(); c.moveTo(x, y1); c.lineTo(x, ky); c.stroke();
      glow(hv && !off); c.fillStyle = INK; c.beginPath(); c.roundRect(x - 9, ky - 4, 18, 8, 4); c.fill(); glow(false);
      text(c, label, x, 68, { size: 9, weight: 700, color: DIM, align: 'center', spacing: 1 });
    };
    vslider('s-light', 86, 'LIGHT', h ? (h.bright - 0.4) / 1.4 : 0.43, (v) => { h.bright = 0.4 + v * 1.4; });
    vslider('s-dots', 136, 'DOTS', h ? (h.dot - 0.5) / 1.5 : 0.33, (v) => { h.dot = 0.5 + v * 1.5; });
    vslider('s-layers', 186, 'LAYERS', h ? h.explodeT : 0, (v) => { h.explode(v); });
    const knob = (id, x, label, val, set) => {
      const cy = 38, R = 24;
      const hv = this.region(id, x - 34, 6, 68, 68, null, { onDrag: (p) => {
        if (!h) return; let a = Math.atan2(p.x - x, -(p.y - cy)); a = Math.max(-2.36, Math.min(2.36, a)); set((a + 2.36) / 4.72);
      } });
      const g = c.createRadialGradient(x - 6, cy - 8, 2, x, cy, R); g.addColorStop(0, 'rgba(255,255,255,0.55)'); g.addColorStop(1, 'rgba(150,146,140,0.35)');
      glow(hv && !off); c.fillStyle = g; c.beginPath(); c.arc(x, cy, R, 0, Math.PI * 2); c.fill(); glow(false);
      c.strokeStyle = 'rgba(255,255,255,0.8)'; c.lineWidth = 1.2; c.stroke();
      c.strokeStyle = off ? 'rgba(255,255,255,0.3)' : WARMC; c.lineWidth = 3; c.beginPath(); c.arc(x, cy, R + 5, -Math.PI / 2 - 2.36, -Math.PI / 2 - 2.36 + val * 4.72); c.stroke();
      const a = -2.36 + val * 4.72; c.fillStyle = INK; c.beginPath(); c.arc(x + Math.sin(a) * (R - 8), cy - Math.cos(a) * (R - 8), 3.5, 0, Math.PI * 2); c.fill();
      text(c, label, x + 44, cy + 4, { size: 10, weight: 700, color: DIM, spacing: 1 });
    };
    knob('k-zoom', 262, 'ZOOM', h ? (h.size - 0.4) / 2.2 : 0.27, (v) => { h.size = 0.4 + v * 2.2; });

    // ---- top tier middle: what's on show; swipe it sideways for your other designs
    const d = H0.designs();
    well(380, 12, 640, 58, 22);
    this.region('display', 380, 12, 640, 58, null, { onDrag: (p) => { if (!this.swipe) this.swipe = { x: p.x, dx: 0 }; this.swipe.dx = p.x - this.swipe.x; }, onEnd: () => {
      const s = this.swipe; this.swipe = null; this.dirty = true;
      if (s && Math.abs(s.dx) > 45) H0.swipe(s.dx < 0 ? 1 : -1);
    } });
    const sx = this.swipe ? Math.max(-60, Math.min(60, this.swipe.dx)) : 0;
    const chev = (id, x, ic, dir) => { const hv = this.region(id, x - 18, 16, 36, 50, () => H0.swipe(dir)); icon(c, ic, x - 10, 31, 20, hv ? WARMC : DIM, 2); };
    chev('prev', 404, 'chevron-left', -1); chev('next', 996, 'chevron-right', 1);
    if (h?.editing) {
      text(c, 'EDIT · ' + (h.selectedPart()?.label || 'pinch a part to move it'), 700, 34, { size: 13, weight: 700, color: WARMC, align: 'center', spacing: 1.5, maxWidth: 520 });
      [['Duplicate', 'dup'], ['Delete', 'del'], ['Undo', 'undo'], ['Done', 'done']].forEach(([lab, a], i) => {
        const x = 488 + i * 108, hv = this.region('e-' + a, x - 46, 42, 92, 24, () => H0.edit(a));
        roundRectPath(c, x - 46, 43, 92, 22, 11); c.fillStyle = hv ? 'rgba(255,190,106,0.45)' : 'rgba(255,255,255,0.14)'; c.fill();
        text(c, lab, x, 58, { size: 11, weight: 600, color: INK, align: 'center' });
      });
    } else {
      text(c, h ? h.spec.name.toUpperCase() : 'NO HOLOGRAM', 700 + sx, 38, { size: 18, weight: 600, color: off ? DIM : INK, align: 'center', spacing: 2.5, maxWidth: 520 });
      const sel = h?.selectedPart();
      const sub = !h ? 'Say “show me a hologram of…”, or tap 3D Spawn' : sel ? `Selected: ${sel.label}` : d.n > 1 ? `Design ${d.i + 1} of ${d.n} · swipe for more` : h.saved ? 'Saved in your projects' : 'Not saved yet';
      text(c, sub, 700 + sx, 58, { size: 11.5, color: sel ? WARMC : DIM, align: 'center', maxWidth: 520 });
      if (d.n > 1) for (let i = 0; i < Math.min(d.n, 12); i++) { c.fillStyle = i === d.i % 12 ? WARMC : 'rgba(255,255,255,0.3)'; c.beginPath(); c.arc(700 - (Math.min(d.n, 12) - 1) * 6 + i * 12, 66, 2, 0, Math.PI * 2); c.fill(); }
    }

    // ---- top tier right: lock, time, battery
    const locked = H0.locked();
    const hvL = this.region('lock', 1056, 8, 64, 64, () => H0.toggleLock());
    const g2 = c.createRadialGradient(1082, 30, 2, 1088, 38, 26); g2.addColorStop(0, 'rgba(255,255,255,0.55)'); g2.addColorStop(1, 'rgba(150,146,140,0.35)');
    glow(hvL || locked); c.fillStyle = g2; c.beginPath(); c.arc(1088, 38, 24, 0, Math.PI * 2); c.fill(); glow(false);
    c.strokeStyle = locked ? WARMC : 'rgba(255,255,255,0.8)'; c.lineWidth = locked ? 2.2 : 1.2; c.stroke();
    icon(c, locked ? 'lock' : 'lock-open', 1078, 28, 20, locked ? WARMC : INK, 2);
    text(c, locked ? 'LOCKED' : 'FOLLOW', 1124, 43, { size: 10, weight: 700, color: locked ? WARMC : DIM, spacing: 1 });
    text(c, H0.clock(), 1236, 46, { size: 20, weight: 600, color: INK, align: 'center' });
    const b = H0.battery();
    if (b && b.level != null) {
      const bx = 1290, by = 30, pct = Math.round(b.level * 100);
      roundRectPath(c, bx, by, 34, 16, 4); c.strokeStyle = INK; c.lineWidth = 1.5; c.stroke();
      c.fillStyle = INK; c.fillRect(bx + 34, by + 5, 3, 6);
      c.fillStyle = pct <= 15 ? '#ff6b5b' : b.charging ? '#7ee08a' : INK; c.fillRect(bx + 3, by + 3, Math.max(1, 28 * b.level), 10);
      text(c, `${pct}%${b.charging ? ' ⚡' : ''}`, bx + 17, by + 32, { size: 10, weight: 600, color: DIM, align: 'center' });
    }

    // ---- bottom tier: BYTESTEIN pill (tap to mute) and the live sound wave
    const hvP = this.region('pill', 22, 116, 186, 64, () => H0.toggleMic());
    roundRectPath(c, 24, 118, 182, 60, 30);
    c.fillStyle = hvP ? 'rgba(255,255,255,0.32)' : 'rgba(255,255,255,0.20)'; c.fill(); c.strokeStyle = 'rgba(255,255,255,0.9)'; c.lineWidth = 1.6; c.stroke();
    text(c, 'BYTESTEIN', 104, 155, { size: 17, weight: 600, color: INK, align: 'center', spacing: 2.2, font: 'Michroma' });
    const dot = m.muted ? '#ff5b4d' : m.state === 'speaking' ? WARMC : m.state === 'sleep' ? 'rgba(255,255,255,0.4)' : '#6fe08a';
    c.fillStyle = dot; c.shadowColor = dot; c.shadowBlur = 10; c.beginPath(); c.arc(190, 148, 5, 0, Math.PI * 2); c.fill(); c.shadowBlur = 0;
    text(c, m.muted ? 'MUTED · TAP TO TALK' : m.state === 'speaking' ? 'SPEAKING' : m.state === 'sleep' ? 'ASLEEP' : 'LISTENING', 115, 198, { size: 9, weight: 700, color: m.muted ? '#ff8a7a' : DIM, align: 'center', spacing: 1.5 });
    const sp = m.spectrum || [];
    for (let i = 0; i < 18; i++) {
      const v = m.muted ? 0.04 : Math.max(0.06, Math.min(1, sp[Math.floor(i / 18 * sp.length)] ?? m.level ?? 0));
      const hh = 4 + v * 40 * (0.6 + 0.4 * Math.sin(i * 1.7 + 1));
      c.fillStyle = m.state === 'speaking' ? WARMC : 'rgba(255,255,255,0.85)';
      c.beginPath(); c.roundRect(222 + i * 4.6, 148 - hh / 2, 2.6, hh, 1.3); c.fill();
    }

    // ---- hologram tools
    well(316, 98, 410, 104, 28);
    const tool = (id, x, ic, label, on, fn, enabled = true) => {
      const hv = this.region(id, x - 31, 102, 62, 96, enabled ? fn : null);
      if (on) { roundRectPath(c, x - 29, 106, 58, 88, 18); c.fillStyle = 'rgba(255,190,106,0.28)'; c.fill(); }
      const col = !enabled ? 'rgba(255,255,255,0.3)' : on || hv ? WARMC : INK;
      glow((on || hv) && enabled); icon(c, ic, x - 13, 118, 26, col, 1.8); glow(false);
      text(c, label, x, 178, { size: 9.5, weight: 700, color: !enabled ? 'rgba(255,255,255,0.3)' : on ? WARMC : DIM, align: 'center', spacing: 0.8 });
    };
    tool('t-spawn', 354, 'box', '3D SPAWN', false, () => H0.spawn3D());
    tool('t-rotate', 420, 'rotate-3d', 'ROTATE', !!h?.autoSpin, () => { h.autoSpin = !h.autoSpin; }, !!h);
    tool('t-scale', 486, 'scale-3d', 'SCALE', false, () => { const steps = [0.6, 1, 1.5, 2.2]; const i = steps.findIndex((s) => s > h.size + 0.05); h.size = steps[i < 0 ? 0 : i]; }, !!h);
    tool('t-wire', 552, 'layers', 'WIREFRAME', !!h?.wire, () => { h.wire = h.wire ? 0 : 1; }, !!h && h.kind !== 'globe' && h.kind !== 'photo');
    tool('t-specs', 618, 'info', 'SPECS', !!h?.specsOn, () => { h.specsOn = !h.specsOn; }, !!h);
    tool('t-edit', 684, 'pencil', 'EDIT', !!h?.editing, () => H0.edit(h.editing ? 'done' : 'start'), !!h && h.kind !== 'globe' && h.kind !== 'photo');

    // ---- the Turn slider
    well(738, 112, 176, 76, 24);
    const frac = h ? ((h.yaw / (Math.PI * 2)) % 1 + 1) % 1 : 0;
    const tx0 = 760, tx1 = 892, ty = 140;
    const hvT = this.region('turn', 744, 112, 164, 76, null, { onDrag: (p) => { if (!h) return; h.autoSpin = false; h.setYaw(Math.max(0, Math.min(1, (p.x - tx0) / (tx1 - tx0))) * Math.PI * 2); } });
    c.strokeStyle = 'rgba(255,255,255,0.3)'; c.lineWidth = 6; c.lineCap = 'round'; c.beginPath(); c.moveTo(tx0, ty); c.lineTo(tx1, ty); c.stroke();
    c.strokeStyle = off ? 'rgba(255,255,255,0.3)' : WARMC; c.beginPath(); c.moveTo(tx0, ty); c.lineTo(tx0 + frac * (tx1 - tx0), ty); c.stroke();
    for (let i = 0; i <= 8; i++) { c.fillStyle = 'rgba(255,255,255,0.35)'; c.fillRect(tx0 + i * (tx1 - tx0) / 8 - 0.5, ty + 9, 1, i % 4 === 0 ? 7 : 4); }
    glow(hvT && !off); c.fillStyle = INK; c.beginPath(); c.arc(tx0 + frac * (tx1 - tx0), ty, hvT ? 9 : 7.5, 0, Math.PI * 2); c.fill(); glow(false);
    text(c, `TURN  ${Math.round(frac * 360)}°`, 826, 178, { size: 9.5, weight: 700, color: DIM, align: 'center', spacing: 1 });

    // ---- Audio, Climate, True colour
    well(926, 98, 200, 104, 28);
    tool('a-audio', 962, 'volume-2', 'AUDIO', H0.open() === 'music', () => H0.openWindow('music'));
    tool('a-climate', 1026, 'thermometer', 'CLIMATE', H0.open() === 'weather', () => H0.openWindow('weather'));
    tool('a-true', 1090, 'palette', 'TRUE COLOR', !!h?.trueColor, () => { h.trueColor = h.trueColor ? 0 : 1; }, !!h && h.kind !== 'globe');

    // ---- Apps, Browser, Files, Settings
    well(1138, 98, 252, 104, 28);
    [['apps', 'layout-grid', 'APPS'], ['browser', 'globe', 'BROWSER'], ['files', 'folder', 'FILES'], ['settings', 'settings', 'SETTINGS']].forEach(([v, ic, lab], i) =>
      tool('n-' + v, 1170 + i * 62, ic, lab, H0.open() === v, () => H0.openWindow(v)));

    this.texture.needsUpdate = true;
    this.dirty = false;
  }
}

/** A simple round mute button under the sphere. */
export class MuteButton {
  constructor(hooks) {
    this.h = hooks;
    this.canvas = document.createElement('canvas'); this.canvas.width = 220; this.canvas.height = 260;
    this.ctx = this.canvas.getContext('2d');
    this.texture = new THREE.CanvasTexture(this.canvas); this.texture.colorSpace = THREE.SRGBColorSpace;
    this.material = new THREE.MeshBasicMaterial({ map: this.texture, transparent: true, depthWrite: false, toneMapped: false, opacity: 1 });
    this.mesh = new THREE.Mesh(new THREE.PlaneGeometry(1, 260 / 220), this.material);
    this.mesh.userData.panel = this; this.mesh.renderOrder = 5;
    this.regions = []; this.hover = null; this.dirty = true; this.key = ''; this.v = 1;
  }
  layout(R, xr, s = 1) {
    const { position, pxToM } = (xr ? placementXR : placement)(630, 640, R, s);
    this.mesh.position.copy(position); this.mesh.lookAt(0, 0, 0);
    this.mesh.scale.setScalar(78 * pxToM);
  }
  uvToLocal(uv) { return { x: uv.x * 220, y: (1 - uv.y) * 260 }; }
  hit(uv) { const p = this.uvToLocal(uv); return Math.hypot(p.x - 110, p.y - 100) < 92 ? { region: { id: 'mute', onClick: () => this.h.toggleMic() }, local: p } : null; }
  setHover(id) { if (this.hover !== id) { this.hover = id; this.dirty = true; } }
  setOpacity() {}
  update(dt, visible) {
    this.v += ((visible ? 1 : 0) - this.v) * (1 - Math.exp(-dt * 6));
    this.material.opacity = this.v; this.mesh.visible = this.v > 0.02;
    const m = this.h.mic(), k = `${m.muted}|${this.hover}`;
    if (k !== this.key) { this.key = k; this.dirty = true; }
    if (this.dirty) this.redraw(m);
  }
  redraw(m) {
    const c = this.ctx; c.clearRect(0, 0, 220, 260);
    const hv = this.hover === 'mute';
    c.beginPath(); c.arc(110, 100, 86, 0, Math.PI * 2);
    const g = c.createLinearGradient(0, 14, 0, 186); g.addColorStop(0, 'rgba(255,255,255,0.34)'); g.addColorStop(1, 'rgba(180,176,170,0.20)');
    c.fillStyle = m.muted ? 'rgba(255,80,64,0.30)' : g; c.fill();
    c.strokeStyle = m.muted ? '#ff7a6b' : hv ? WARMC : 'rgba(255,255,255,0.85)'; c.lineWidth = hv ? 5 : 3; c.stroke();
    icon(this.ctx, m.muted ? 'mic-off' : 'mic', 70, 60, 80, m.muted ? '#ffb3a8' : INK, 1.9);
    text(c, m.muted ? 'MUTED' : 'MUTE', 110, 236, { size: 26, weight: 700, color: m.muted ? '#ff9c8f' : 'rgba(255,255,255,0.8)', align: 'center', spacing: 3 });
    this.texture.needsUpdate = true; this.dirty = false;
  }
}
