// The control console: one curved glass bar in front of you, low down, like in the picture. From left to right:
// the BYTESTEIN pill (tap to mute) with the live sound wave; the hologram tools (3D Spawn, Rotate, Scale, Wireframe,
// Specs, Edit) with Light/Dots/Layers sliders and a Zoom knob above them; the Turn slider; the name of the design on show
// (swipe it sideways for your other designs); Audio, Climate and True colour; the lock; and Apps, Browser, Files,
// Settings with the time and battery. It controls whichever hologram is active.
// Also here: the simple round mute button under the sphere, for when the console is put away.
import * as THREE from 'three';
import { roundRectPath, text, placement, placementXR } from './glass.js';
import { icon } from './icons.js';

const W = 1400, H = 240, S = 1.5; // design units; drawn at 1.5× for sharp text
const GOLD = '#f6cf92', INK = '#fbf8f3', DIM = 'rgba(251,246,238,0.66)';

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
      m.muted, m.state, this.h.locked(), d.i, d.n, this.h.clock(), JSON.stringify(this.h.battery() || {}), this.swipe ? Math.round(this.swipe.dx / 8) : 0,
      this.h.theme?.(), (this.h.vol?.() ?? 0).toFixed(2), (this.h.voiceVol?.() ?? 1).toFixed(2), this.h.open()].join('#');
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

  // One thick slab of frosted glass, like the picture: a raised back deck (buttons, faders, two dials, the slider panel,
  // the design pad) and the front face (BYTESTEIN, the tools, Turn, Audio/Climate/Lighting, Apps…Settings, battery).
  redraw() {
    const c = this.ctx, H0 = this.h, h = H0.holo(), m = H0.mic(), off = !h;
    c.setTransform(S, 0, 0, S, 0, 0);
    c.clearRect(0, 0, W, H);
    this.regions = [];
    const glow = (on, a = 0.95) => { c.shadowColor = on ? `rgba(255,196,120,${a})` : 'transparent'; c.shadowBlur = on ? 14 : 0; };
    const slab = (x, y, w, hh, r, top, bottom) => {
      roundRectPath(c, x, y, w, hh, r);
      const g = c.createLinearGradient(0, y, 0, y + hh); g.addColorStop(0, top); g.addColorStop(1, bottom);
      c.fillStyle = g; c.fill();
      c.strokeStyle = 'rgba(255,252,246,0.85)'; c.lineWidth = 1.5; c.stroke();
    };
    const well = (x, y, w, hh, r, a = 1) => {
      roundRectPath(c, x, y, w, hh, r); c.fillStyle = `rgba(40,34,28,${0.22 * a})`; c.fill();
      c.strokeStyle = `rgba(255,250,240,${0.45 * a})`; c.lineWidth = 1.1; c.stroke();
      c.save(); roundRectPath(c, x, y, w, hh, r); c.clip(); c.fillStyle = 'rgba(0,0,0,0.10)'; c.fillRect(x, y, w, 5); c.restore(); // inner shadow along the top
    };
    // the slab: back deck, front face, and the front lip that shows its thickness
    slab(54, 4, W - 108, 108, 34, 'rgba(255,251,244,0.30)', 'rgba(214,206,196,0.26)');
    slab(4, 106, W - 8, 130, 46, 'rgba(255,251,244,0.34)', 'rgba(196,188,178,0.28)');
    c.save(); roundRectPath(c, 4, 106, W - 8, 130, 46); c.clip();
    const lip = c.createLinearGradient(0, 214, 0, 236); lip.addColorStop(0, 'rgba(255,255,255,0)'); lip.addColorStop(1, 'rgba(255,248,236,0.34)');
    c.fillStyle = lip; c.fillRect(0, 214, W, 22);
    c.fillStyle = 'rgba(255,255,255,0.08)'; c.fillRect(0, 106, W, 30); // sheen
    c.restore();
    c.strokeStyle = 'rgba(255,252,246,0.55)'; c.lineWidth = 1; c.beginPath(); c.moveTo(60, 110); c.lineTo(W - 60, 110); c.stroke(); // where deck meets face

    const small = (id, x, y, ic, on, fn, enabled = true, label = '') => { // a little round button
      const hv = this.region(id, x - 14, y - 13, 28, 26, enabled ? fn : null);
      const g = c.createRadialGradient(x - 3, y - 4, 1, x, y, 12); g.addColorStop(0, 'rgba(255,255,255,0.65)'); g.addColorStop(1, 'rgba(170,162,150,0.35)');
      glow((on || hv) && enabled); c.fillStyle = g; c.beginPath(); c.arc(x, y, 11, 0, Math.PI * 2); c.fill(); glow(false);
      c.strokeStyle = on ? GOLD : 'rgba(255,255,255,0.8)'; c.lineWidth = on ? 1.8 : 1; c.stroke();
      icon(c, ic, x - 7, y - 7, 14, !enabled ? 'rgba(255,255,255,0.3)' : on ? GOLD : INK, 2);
      if (label) text(c, label, x + 18, y + 3.5, { size: 7.5, weight: 700, color: DIM, spacing: 0.8 });
    };
    const knob = (id, x, cy, R, ic, ringCol, label, fn, onDrag) => { // a big glass dial
      const hv = this.region(id, x - R - 6, cy - R - 6, 2 * R + 12, 2 * R + 12, fn, onDrag ? { onDrag } : {});
      glow(hv, 0.9); c.fillStyle = 'rgba(255,240,215,0.10)'; c.beginPath(); c.ellipse(x, cy + 3, R + 10, R + 6, 0, 0, Math.PI * 2); c.fill(); glow(false);
      c.strokeStyle = ringCol; c.lineWidth = 3; c.shadowColor = ringCol; c.shadowBlur = 12; c.beginPath(); c.arc(x, cy, R + 4, 0, Math.PI * 2); c.stroke(); c.shadowBlur = 0;
      const g = c.createRadialGradient(x - R * 0.3, cy - R * 0.35, 2, x, cy, R); g.addColorStop(0, 'rgba(255,255,255,0.75)'); g.addColorStop(0.7, 'rgba(214,204,190,0.45)'); g.addColorStop(1, 'rgba(150,140,128,0.45)');
      c.fillStyle = g; c.beginPath(); c.arc(x, cy, R, 0, Math.PI * 2); c.fill(); c.strokeStyle = 'rgba(255,255,255,0.9)'; c.lineWidth = 1.2; c.stroke();
      c.strokeStyle = 'rgba(255,255,255,0.35)'; c.beginPath(); c.arc(x, cy, R * 0.62, 0, Math.PI * 2); c.stroke();
      icon(c, ic, x - 11, cy - 11, 22, INK, 1.9);
      text(c, label, x, cy + R + 15, { size: 8, weight: 700, color: DIM, align: 'center', spacing: 1.2 });
    };

    // ---- back deck, left: recentre / previous / next design
    well(76, 14, 30, 88, 15);
    small('b-recenter', 91, 31, 'rotate-ccw', false, () => H0.recenter?.());
    small('b-prev', 91, 58, 'chevron-left', false, () => H0.swipe(-1), H0.designs().n > 1);
    small('b-next', 91, 85, 'chevron-right', false, () => H0.swipe(1), H0.designs().n > 1);

    // three faders: Size, Music volume, Byte's voice volume
    const fader = (id, x, label, val, set, enabled = true) => {
      const y0 = 20, y1 = 74;
      const hv = this.region(id, x - 16, 10, 32, 86, null, { onDrag: (p) => { if (enabled) set(Math.max(0, Math.min(1, (y1 - p.y) / (y1 - y0)))); } });
      roundRectPath(c, x - 5, y0 - 4, 10, y1 - y0 + 8, 5); c.fillStyle = 'rgba(40,34,28,0.30)'; c.fill(); c.strokeStyle = 'rgba(255,255,255,0.4)'; c.lineWidth = 1; c.stroke();
      const ky = y1 - val * (y1 - y0);
      c.strokeStyle = enabled ? GOLD : 'rgba(255,255,255,0.25)'; c.lineWidth = 3; c.lineCap = 'round'; c.beginPath(); c.moveTo(x, y1); c.lineTo(x, ky); c.stroke();
      const g = c.createLinearGradient(0, ky - 6, 0, ky + 6); g.addColorStop(0, '#fffdf8'); g.addColorStop(1, '#cfc4b4');
      glow(hv && enabled); c.fillStyle = g; c.beginPath(); c.roundRect(x - 12, ky - 6, 24, 12, 4); c.fill(); glow(false);
      c.strokeStyle = 'rgba(120,108,92,0.6)'; c.lineWidth = 0.8; c.stroke(); c.fillStyle = 'rgba(120,108,92,0.7)'; c.fillRect(x - 7, ky - 0.5, 14, 1);
      text(c, label, x, 96, { size: 7.5, weight: 700, color: enabled ? DIM : 'rgba(255,255,255,0.3)', align: 'center', spacing: 0.8 });
    };
    fader('f-size', 146, 'SIZE', h ? (h.size - 0.4) / 2.2 : 0.27, (v) => { h.size = 0.4 + v * 2.2; }, !!h);
    fader('f-vol', 192, 'MUSIC', H0.vol?.() ?? 0.7, (v) => H0.setVol?.(v));
    fader('f-voice', 238, 'VOICE', H0.voiceVol?.() ?? 1, (v) => H0.setVoiceVol?.(v));

    // the left dial: follow me / lock in place
    const locked = H0.locked();
    knob('lock', 330, 47, 30, locked ? 'lock' : 'lock-open', locked ? GOLD : 'rgba(255,214,160,0.75)', locked ? 'LOCKED' : 'FOLLOW', () => H0.toggleLock());

    // ---- the slider panel: Light, Dots, Layers, and Spin
    well(400, 14, 590, 84, 20);
    const hslider = (id, y, label, val, set) => {
      const x0 = 470, x1 = 880;
      const hv = this.region(id, x0 - 12, y - 11, x1 - x0 + 24, 22, null, { onDrag: (p) => { if (h) set(Math.max(0, Math.min(1, (p.x - x0) / (x1 - x0)))); } });
      text(c, label, 418, y + 3.5, { size: 8, weight: 700, color: DIM, spacing: 1 });
      c.strokeStyle = 'rgba(255,255,255,0.28)'; c.lineWidth = 4; c.lineCap = 'round'; c.beginPath(); c.moveTo(x0, y); c.lineTo(x1, y); c.stroke();
      const kx = x0 + val * (x1 - x0);
      c.strokeStyle = off ? 'rgba(255,255,255,0.3)' : GOLD; c.shadowColor = off ? 'transparent' : 'rgba(255,196,120,0.8)'; c.shadowBlur = off ? 0 : 8;
      c.beginPath(); c.moveTo(x0, y); c.lineTo(kx, y); c.stroke(); c.shadowBlur = 0;
      glow(hv && !off); c.fillStyle = '#fffaf0'; c.beginPath(); c.arc(kx, y, hv ? 7 : 6, 0, Math.PI * 2); c.fill(); glow(false);
    };
    hslider('s-light', 34, 'LIGHT', h ? (h.bright - 0.4) / 1.4 : 0.43, (v) => { h.bright = 0.4 + v * 1.4; });
    hslider('s-dots', 56, 'DOTS', h ? (h.dot - 0.5) / 1.5 : 0.33, (v) => { h.dot = 0.5 + v * 1.5; });
    hslider('s-layers', 78, 'LAYERS', h ? h.explodeT : 0, (v) => { h.explode(v); });
    const spin = !!h?.autoSpin, hvS = this.region('spin', 906, 34, 70, 44, h ? () => { h.autoSpin = !h.autoSpin; } : null);
    roundRectPath(c, 916, 44, 50, 22, 11); c.fillStyle = spin ? 'rgba(255,196,120,0.45)' : 'rgba(40,34,28,0.35)'; c.fill(); c.strokeStyle = 'rgba(255,255,255,0.55)'; c.lineWidth = 1; c.stroke();
    glow(spin || hvS); c.fillStyle = '#fffaf0'; c.beginPath(); c.arc(spin ? 955 : 927, 55, 8, 0, Math.PI * 2); c.fill(); glow(false);
    text(c, 'SPIN', 941, 84, { size: 7.5, weight: 700, color: spin ? GOLD : DIM, align: 'center', spacing: 1 });

    // the right dial: microphone on / muted
    const micCol = m.muted ? '#ff7a66' : m.state === 'speaking' ? '#ffe2a8' : m.state === 'sleep' ? 'rgba(255,255,255,0.4)' : GOLD;
    knob('mic', 1058, 47, 30, m.muted ? 'mic-off' : 'mic', micCol, m.muted ? 'MUTED' : m.state === 'speaking' ? 'SPEAKING' : m.state === 'sleep' ? 'ASLEEP' : 'LISTENING', () => H0.toggleMic());

    // the design pad: push the little stick sideways (or swipe the name) for your other designs
    const d = H0.designs();
    roundRectPath(c, 1118, 14, 156, 44, 22); c.fillStyle = 'rgba(40,34,28,0.22)'; c.fill(); c.strokeStyle = 'rgba(255,255,255,0.5)'; c.lineWidth = 1; c.stroke();
    const sx = this.swipe ? Math.max(-40, Math.min(40, this.swipe.dx)) : 0;
    const drag = { onDrag: (p) => { if (!this.swipe) this.swipe = { x: p.x, dx: 0 }; this.swipe.dx = p.x - this.swipe.x; }, onEnd: () => {
      const sw = this.swipe; this.swipe = null; this.dirty = true;
      if (sw && Math.abs(sw.dx) > 25) H0.swipe(sw.dx < 0 ? 1 : -1);
    } };
    const hvJ = this.region('display', 1118, 14, 156, 82, null, drag);
    icon(c, 'chevron-left', 1126, 29, 14, DIM, 2); icon(c, 'chevron-right', 1252, 29, 14, DIM, 2);
    const jx = 1196 + sx * 0.6;
    const gj = c.createRadialGradient(jx - 4, 30, 1, jx, 36, 15); gj.addColorStop(0, '#ffffff'); gj.addColorStop(1, 'rgba(176,166,150,0.8)');
    glow(hvJ); c.fillStyle = gj; c.beginPath(); c.arc(jx, 36, 13, 0, Math.PI * 2); c.fill(); glow(false); c.strokeStyle = 'rgba(255,255,255,0.9)'; c.stroke();
    well(1110, 64, 172, 30, 15);
    if (h?.editing) text(c, 'EDITING · ' + (h.selectedPart()?.label || 'pinch a part'), 1196, 83, { size: 8.5, weight: 700, color: GOLD, align: 'center', maxWidth: 160 });
    else text(c, (h ? h.spec.name.toUpperCase() : 'NO HOLOGRAM') + (d.n > 1 ? `  ${d.i + 1}/${d.n}` : ''), 1196 + sx * 0.3, 83, { size: 9, weight: 700, color: off ? DIM : INK, align: 'center', spacing: 1.2, maxWidth: 160 });

    // ---- back deck, right: true colour / edit / close
    well(1294, 14, 30, 88, 15);
    small('b-true', 1309, 31, 'palette', !!h?.trueColor, () => { h.trueColor = h.trueColor ? 0 : 1; }, !!h && h.kind !== 'globe');
    small('t-edit', 1309, 58, 'pencil', !!h?.editing, () => H0.edit(h.editing ? 'done' : 'start'), !!h && h.kind !== 'globe' && h.kind !== 'photo');
    small('b-close', 1309, 85, 'x', false, () => H0.closeHolo?.(), !!h);

    // ---- front face: BYTESTEIN (tap to mute) and the live sound wave
    const hvP = this.region('pill', 26, 140, 186, 58, () => H0.toggleMic());
    roundRectPath(c, 28, 142, 182, 54, 27);
    c.fillStyle = hvP ? 'rgba(255,255,255,0.30)' : 'rgba(255,255,255,0.16)'; c.fill(); c.strokeStyle = 'rgba(255,252,246,0.95)'; c.lineWidth = 1.8; c.stroke();
    text(c, 'BYTESTEIN', 108, 176, { size: 16, weight: 600, color: INK, align: 'center', spacing: 2.2, font: 'Michroma' });
    const dot = m.muted ? '#ff5b4d' : m.state === 'sleep' ? 'rgba(255,255,255,0.4)' : GOLD;
    c.fillStyle = dot; c.shadowColor = dot; c.shadowBlur = 10; c.beginPath(); c.arc(193, 169, 5, 0, Math.PI * 2); c.fill(); c.shadowBlur = 0;
    const sp = m.spectrum || [];
    for (let i = 0; i < 24; i++) { // fades out at both ends, like the picture
      const edge = Math.sin((i + 0.5) / 24 * Math.PI);
      const v = m.muted ? 0.03 : Math.max(0.05, Math.min(1, sp[Math.floor(i / 24 * sp.length)] ?? m.level ?? 0));
      const hh = 2 + v * 38 * edge * (0.6 + 0.4 * Math.sin(i * 1.7 + 1));
      c.fillStyle = m.state === 'speaking' ? GOLD : `rgba(255,250,240,${0.45 + edge * 0.5})`;
      c.beginPath(); c.roundRect(224 + i * 3.9, 169 - hh / 2, 2.2, hh, 1.1); c.fill();
    }

    // the tools, then Turn, in one well
    well(328, 116, 520, 100, 26);
    const tool = (id, x, ic, label, on, fn, enabled = true) => {
      const hv = this.region(id, x - 31, 120, 62, 92, enabled ? fn : null);
      if (on) { roundRectPath(c, x - 29, 124, 58, 84, 18); c.fillStyle = 'rgba(255,196,120,0.24)'; c.fill(); }
      const col = !enabled ? 'rgba(255,255,255,0.3)' : on || hv ? GOLD : INK;
      glow((on || hv) && enabled); icon(c, ic, x - 13, 136, 26, col, 1.7); glow(false);
      text(c, label, x, 196, { size: 8.5, weight: 700, color: !enabled ? 'rgba(255,255,255,0.3)' : on ? GOLD : DIM, align: 'center', spacing: 0.8 });
    };
    tool('t-spawn', 366, 'box', '3D SPAWN', false, () => H0.spawn3D());
    tool('t-rotate', 428, 'rotate-3d', 'ROTATE', !!h?.autoSpin, () => { h.autoSpin = !h.autoSpin; }, !!h);
    tool('t-scale', 490, 'scale-3d', 'SCALE', false, () => { const steps = [0.6, 1, 1.5, 2.2]; const i = steps.findIndex((s) => s > h.size + 0.05); h.size = steps[i < 0 ? 0 : i]; }, !!h);
    tool('t-wire', 552, 'layers', 'WIREFRAME', !!h?.wire, () => { h.wire = h.wire ? 0 : 1; }, !!h && h.kind !== 'globe' && h.kind !== 'photo');
    tool('t-specs', 614, 'info', 'SPECS', !!h?.specsOn, () => { h.specsOn = !h.specsOn; }, !!h);
    c.strokeStyle = 'rgba(255,255,255,0.35)'; c.lineWidth = 1; c.beginPath(); c.moveTo(652, 130); c.lineTo(652, 202); c.stroke();
    const frac = h ? ((h.yaw / (Math.PI * 2)) % 1 + 1) % 1 : 0;
    const tx0 = 676, tx1 = 828, ty = 152;
    const hvT = this.region('turn', 664, 124, 176, 84, null, { onDrag: (p) => { if (!h) return; h.autoSpin = false; h.setYaw(Math.max(0, Math.min(1, (p.x - tx0) / (tx1 - tx0))) * Math.PI * 2); } });
    roundRectPath(c, tx0 - 8, ty - 9, tx1 - tx0 + 16, 18, 9); c.fillStyle = 'rgba(40,34,28,0.30)'; c.fill(); c.strokeStyle = 'rgba(255,255,255,0.45)'; c.lineWidth = 1; c.stroke();
    const tg = c.createLinearGradient(tx0, 0, tx1, 0); tg.addColorStop(0, 'rgba(255,240,215,0.25)'); tg.addColorStop(1, 'rgba(255,214,160,0.85)');
    c.fillStyle = off ? 'rgba(255,255,255,0.15)' : tg; roundRectPath(c, tx0 - 6, ty - 6, Math.max(12, frac * (tx1 - tx0) + 12), 12, 6); c.fill();
    for (let i = 0; i <= 16; i++) { const x = tx0 + i * (tx1 - tx0) / 16; c.fillStyle = 'rgba(255,255,255,0.4)'; c.fillRect(x - 0.5, ty + 16, 1, i % 4 === 0 ? 6 : 3); }
    c.fillStyle = GOLD; c.beginPath(); c.arc(tx0 + frac * (tx1 - tx0), ty + 19, 2, 0, Math.PI * 2); c.fill();
    const kg = c.createRadialGradient(tx0 + frac * (tx1 - tx0) - 3, ty - 4, 1, tx0 + frac * (tx1 - tx0), ty, 11); kg.addColorStop(0, '#ffffff'); kg.addColorStop(1, '#d6cab8');
    glow(hvT && !off); c.fillStyle = kg; c.beginPath(); c.arc(tx0 + frac * (tx1 - tx0), ty, hvT ? 11 : 10, 0, Math.PI * 2); c.fill(); glow(false);
    text(c, `TURN  ${Math.round(frac * 360)}°`, (tx0 + tx1) / 2, 196, { size: 8.5, weight: 700, color: DIM, align: 'center', spacing: 1 });

    // Audio, Climate, Lighting (light or dark look)
    well(860, 116, 206, 100, 26);
    tool('a-audio', 896, 'volume-2', 'AUDIO', H0.open() === 'music', () => H0.openWindow('music'));
    tool('a-climate', 962, 'thermometer', 'CLIMATE', H0.open() === 'weather', () => H0.openWindow('weather'));
    const lightOn = H0.theme?.() === 'light';
    tool('a-light', 1028, lightOn ? 'sun' : 'moon', 'LIGHTING', lightOn, () => H0.toggleTheme?.());

    // Apps, Browser, Files, Settings
    well(1078, 116, 262, 100, 26);
    [['apps', 'layout-grid', 'APPS'], ['browser', 'globe', 'BROWSER'], ['files', 'folder', 'FILES'], ['settings', 'settings', 'SETTINGS']].forEach(([v, ic, lab], i) =>
      tool('n-' + v, 1112 + i * 64, ic, lab, H0.open() === v, () => H0.openWindow(v)));

    // battery and time, at the end
    const b = H0.battery();
    if (b && b.level != null) {
      const bx = 1350, by = 140, pct = Math.round(b.level * 100);
      roundRectPath(c, bx, by, 24, 12, 3); c.strokeStyle = INK; c.lineWidth = 1.2; c.stroke();
      c.fillStyle = INK; c.fillRect(bx + 24, by + 4, 2, 4);
      c.fillStyle = pct <= 15 ? '#ff6b5b' : b.charging ? '#9be7a2' : INK; c.fillRect(bx + 2, by + 2, Math.max(1, 20 * b.level), 8);
      text(c, `${pct}%${b.charging ? '⚡' : ''}`, bx + 13, by + 28, { size: 8, weight: 600, color: DIM, align: 'center' });
    }
    text(c, H0.clock(), 1363, 192, { size: 9.5, weight: 600, color: INK, align: 'center' });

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
    c.strokeStyle = m.muted ? '#ff7a6b' : hv ? GOLD : 'rgba(255,255,255,0.85)'; c.lineWidth = hv ? 5 : 3; c.stroke();
    icon(this.ctx, m.muted ? 'mic-off' : 'mic', 70, 60, 80, m.muted ? '#ffb3a8' : INK, 1.9);
    text(c, m.muted ? 'MUTED' : 'MUTE', 110, 236, { size: 26, weight: 700, color: m.muted ? '#ff9c8f' : 'rgba(255,255,255,0.8)', align: 'center', spacing: 3 });
    this.texture.needsUpdate = true; this.dirty = false;
  }
}
