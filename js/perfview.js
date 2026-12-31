// The performance monitor: a floating panel with only what the headset can really measure.
// Frame times come from the render loop; GPU time per frame comes from the GPU's own timer
// (EXT_disjoint_timer_query_webgl2) when the browser offers it; the chip's name from WebGL.
// CPU time is the app's own work per frame on the main thread; heat comes from the browser's Compute Pressure
// signal (nominal → critical, which includes the chip's temperature) when the headset offers it.
// Exact degrees and clock speeds are not readable in a browser: the panel says so.
import * as THREE from 'three';
import { placement, placementXR, roundRectPath, text } from './glass.js';
import { state } from './state.js';

const W = 1024, H = 640;
export class PerfView {
  constructor(parent, renderer) {
    this.parent = parent; this.renderer = renderer; this.visible = false;
    this.frames = new Float32Array(600); this.fi = 0; this.fn = 0; // the last 600 frame times (ms)
    this.history = []; // one point a second: { fps, worst, gpu }
    this.gpuMs = []; this.pending = []; this.acc = 0; this.n = 0; this.cpuMs = [];
    this.pressure = null; // nominal | fair | serious | critical, from the headset itself
    try {
      if ('PressureObserver' in window) new window.PressureObserver((recs) => { this.pressure = recs.at(-1)?.state || this.pressure; }).observe('cpu', { sampleInterval: 2000 }).catch(() => {});
    } catch { /* not offered here */ }
    const ua = navigator.userAgent;
    this.device = /Quest 3S/i.test(ua) ? 'Meta Quest 3S' : /Quest 3/i.test(ua) ? 'Meta Quest 3' : /Quest Pro/i.test(ua) ? 'Meta Quest Pro' : /Quest 2/i.test(ua) ? 'Meta Quest 2' : /OculusBrowser/i.test(ua) ? 'Meta Quest' : 'This computer';
    this.cores = navigator.hardwareConcurrency || null; this.ramGB = navigator.deviceMemory || null;
    const gl = renderer.getContext();
    this.gl = gl;
    this.timer = gl.getExtension('EXT_disjoint_timer_query_webgl2');
    const dbg = gl.getExtension('WEBGL_debug_renderer_info');
    this.chip = dbg ? gl.getParameter(dbg.UNMASKED_RENDERER_WEBGL) : gl.getParameter(gl.RENDERER);
    this.canvas = document.createElement('canvas'); this.canvas.width = W; this.canvas.height = H;
    this.tex = new THREE.CanvasTexture(this.canvas); this.tex.colorSpace = THREE.SRGBColorSpace;
    this.mesh = new THREE.Mesh(new THREE.PlaneGeometry(1, H / W), new THREE.MeshBasicMaterial({ map: this.tex, transparent: true, depthWrite: false, toneMapped: false }));
    this.mesh.name = 'perfview'; this.mesh.visible = false; this.mesh.renderOrder = 5;
    parent.add(this.mesh);
  }
  show(on = true) { this.visible = on; this.mesh.visible = on; if (on) { this.place(); this.draw(); } else this.endQueries(); this.onShow?.(on); }
  layout(R, xr, near, s = 1) { this.R = R; this.xr = xr; this.near = near; this.s = s; if (this.visible) this.place(); }
  /** A place in the row of windows, the same width as a window. */
  slot(cx, cy, R, s, xr) {
    const { position, pxToM } = (xr ? placementXR : placement)(cx, cy, R, s);
    this.mesh.position.copy(position); this.mesh.rotation.set(0, Math.atan2(-position.x, -position.z), 0);
    this.mesh.scale.setScalar(500 * pxToM); this.slotted = true;
  }
  place() {
    if (this.slotted) return this.onShow?.(this.visible);
    const D = this.xr ? (this.near ? 0.65 : Math.min(this.R || 1, 0.9)) : (this.R || 1) * 0.62;
    const { position } = (this.xr ? placementXR : placement)(960, 250, D, this.s || 1);
    this.mesh.position.copy(position); this.mesh.rotation.set(0, Math.atan2(-position.x, -position.z), 0);
    this.mesh.scale.setScalar(D * 0.4);
  }
  hitTest(raycaster) { if (!this.visible) return null; const h = raycaster.intersectObject(this.mesh, false)[0]; return h ? { perf: true, distance: h.distance, point: h.point } : null; }
  /** Called at the very start of each frame: the app's CPU work is timed from here. */
  frameStart() { this.t0 = performance.now(); }
  /** Called each frame before rendering. */
  beginFrame() {
    const now = performance.now(), dt = this.last ? Math.min(1, (now - this.last) / 1000) : 1 / 60; this.last = now; // the real interval, not the animation's capped step
    this.frames[this.fi] = dt * 1000; this.fi = (this.fi + 1) % this.frames.length; this.fn = Math.min(this.fn + 1, this.frames.length);
    this.acc += dt; this.n++;
    if (!this.visible || !this.timer) return;
    const gl = this.gl;
    // collect finished GPU timings (they arrive a few frames late)
    while (this.pending.length && gl.getQueryParameter(this.pending[0], gl.QUERY_RESULT_AVAILABLE)) {
      const q = this.pending.shift(), ns = gl.getQueryParameter(q, gl.QUERY_RESULT); gl.deleteQuery(q);
      if (!gl.getParameter(this.timer.GPU_DISJOINT_EXT)) { this.gpuMs.push(ns / 1e6); if (this.gpuMs.length > 120) this.gpuMs.shift(); }
    }
    if (this.pending.length < 4) { this.q = gl.createQuery(); gl.beginQuery(this.timer.TIME_ELAPSED_EXT, this.q); }
  }
  /** Called each frame after rendering. */
  endFrame(sys) {
    if (this.q) { this.gl.endQuery(this.timer.TIME_ELAPSED_EXT); this.pending.push(this.q); this.q = null; }
    if (this.t0) { this.cpuMs.push(performance.now() - this.t0); this.t0 = 0; }
    if (this.acc >= 1) {
      const last = []; for (let i = 0; i < Math.min(this.n, this.fn); i++) last.push(this.frames[(this.fi - 1 - i + this.frames.length) % this.frames.length]);
      const gpu = this.gpuMs.length ? this.gpuMs.reduce((a, b) => a + b, 0) / this.gpuMs.length : null;
      const cpu = this.cpuMs.length ? this.cpuMs.reduce((a, b) => a + b, 0) / this.cpuMs.length : null;
      this.history.push({ fps: this.n / this.acc, worst: Math.max(...last), gpu, cpu }); if (this.history.length > 60) this.history.shift();
      this.gpuMs = []; this.cpuMs = []; this.acc = 0; this.n = 0; this.sys = sys;
      if (this.visible) this.draw();
    }
  }
  endQueries() { if (this.q) { this.gl.endQuery(this.timer.TIME_ELAPSED_EXT); this.gl.deleteQuery(this.q); this.q = null; } }
  /** The numbers, for BYTESTEIN to speak. */
  now() {
    const h = this.history.slice(-5); if (!h.length) return null;
    const avg = (k) => { const v = h.map((x) => x[k]).filter((x) => x != null); return v.length ? v.reduce((a, b) => a + b, 0) / v.length : null; };
    const target = this.sys?.target || 72, gpu = avg('gpu'), cpu = avg('cpu'), b = state.battery && !state.battery.unsupported ? state.battery : null;
    return { fps: avg('fps'), worst: Math.max(...h.map((x) => x.worst)), gpu, gpuLoad: gpu != null ? gpu / (1000 / target) : null, cpu, cpuLoad: cpu != null ? cpu / (1000 / target) : null,
      target, chip: this.chip, timer: !!this.timer, heat: this.pressure, device: this.device, cores: this.cores, ramGB: this.ramGB,
      battery: b && b.level != null ? Math.round(b.level * 100) : null, charging: !!b?.charging };
  }
  draw() {
    const c = this.canvas.getContext('2d'), S = this.sys || {}, N = this.now(), target = S.target || 72, budget = 1000 / target;
    c.clearRect(0, 0, W, H);
    roundRectPath(c, 4, 4, W - 8, H - 8, 36); c.fillStyle = 'rgba(10,12,16,0.86)'; c.fill(); c.strokeStyle = 'rgba(246,207,146,0.85)'; c.lineWidth = 4; c.stroke();
    text(c, 'SYSTEM STATS', 40, 62, { size: 34, weight: 700, color: '#fbf6ee' });
    text(c, `${this.device}${this.cores ? ` · ${this.cores} cores` : ''}${this.ramGB ? ` · ${this.ramGB}+ GB RAM` : ''}`, W - 40, 50, { size: 20, color: '#d8c7ab', align: 'right' });
    text(c, this.chip ? `GPU: ${String(this.chip).slice(0, 44)}` : 'GPU name hidden by the browser', W - 40, 76, { size: 18, color: '#a8988a', align: 'right' });
    const OK = '#7ff0a8', MID = '#ffd36a', BAD = '#ff7a6a', PLAIN = '#f1e7d8';
    const tile = (x, y, label, value, sub, col = '#ffffff', frac = null) => {
      roundRectPath(c, x, y, 225, 118, 18); c.fillStyle = 'rgba(255,255,255,0.05)'; c.fill(); c.strokeStyle = 'rgba(255,240,215,0.18)'; c.lineWidth = 2; c.stroke();
      text(c, label, x + 18, y + 32, { size: 18, weight: 700, color: '#c9b79c', spacing: 1 });
      text(c, value, x + 18, y + 76, { size: 38, weight: 700, color: col, maxWidth: 195 });
      text(c, sub, x + 18, y + 102, { size: 16, color: '#a39484', maxWidth: 195 });
      if (frac != null) { c.fillStyle = 'rgba(255,255,255,0.10)'; c.fillRect(x + 18, y + 108, 189, 4); c.fillStyle = col; c.fillRect(x + 18, y + 108, 189 * Math.max(0, Math.min(1, frac)), 4); }
    };
    const load = (v) => (v == null ? PLAIN : v < 0.6 ? OK : v < 0.9 ? MID : BAD);
    // row 1: frame rate, CPU, GPU, heat
    tile(40, 100, 'FRAME RATE', N ? `${Math.round(N.fps)}` : '…', `of ${target} a second`, N ? (N.fps >= target * 0.92 ? OK : N.fps >= target * 0.75 ? MID : BAD) : PLAIN, N ? N.fps / target : null);
    tile(280, 100, 'CPU', N?.cpu != null ? (N.cpuLoad > 1 ? 'MAXED' : `${Math.round(N.cpuLoad * 100)}%`) : '…', N?.cpu != null ? `${N.cpu.toFixed(1)} ms a frame` : 'measuring…', load(N?.cpuLoad), N?.cpuLoad);
    tile(520, 100, 'GPU', N?.gpu != null ? (N.gpuLoad > 1 ? 'MAXED' : `${Math.round(N.gpuLoad * 100)}%`) : '—', N?.gpu != null ? `${N.gpu.toFixed(1)} ms a frame` : this.timer ? 'measuring…' : 'no timer offered', load(N?.gpuLoad), N?.gpuLoad);
    const HEAT = { nominal: ['COOL', OK, 0.15], fair: ['NORMAL', OK, 0.4], serious: ['HOT', MID, 0.75], critical: ['TOO HOT', BAD, 1] }[this.pressure];
    tile(760, 100, 'TEMPERATURE', HEAT ? HEAT[0] : '—', HEAT ? (this.pressure === 'critical' ? 'slowing down to cool' : 'headset\'s own sensor') : 'not offered here', HEAT ? HEAT[1] : PLAIN, HEAT ? HEAT[2] : null);
    // row 2: battery, memory, what's drawing, uptime
    const bat = N?.battery;
    tile(40, 236, 'BATTERY', bat != null ? `${bat}%` : '—', bat != null ? (N.charging ? 'charging' : 'on battery') : 'not offered here', bat == null ? PLAIN : bat <= 15 ? BAD : bat <= 30 ? MID : OK, bat != null ? bat / 100 : null);
    tile(280, 236, 'MEMORY', S.memMB ? `${Math.round(S.memMB)} MB` : '—', S.memMB ? `of ${Math.round(S.memLimitMB)} MB` : 'not offered here', S.memMB ? load(S.memMB / S.memLimitMB) : PLAIN, S.memMB ? S.memMB / S.memLimitMB : null);
    const dots = (S.holos || []).reduce((n, h) => n + h.dots, 0);
    tile(520, 236, 'DRAWING', `${Math.round(dots / 1000)}k dots`, `${(S.holos || []).length} hologram${(S.holos || []).length === 1 ? '' : 's'}`, PLAIN);
    tile(760, 236, 'UP FOR', S.upMin != null ? (S.upMin >= 60 ? `${Math.floor(S.upMin / 60)} h ${S.upMin % 60} m` : `${S.upMin} min`) : '—', S.net || 'since BYTESTEIN started', PLAIN);
    // the last minute: frame rate (white), CPU (gold), GPU (amber)
    const gx = 40, gy = 372, gw = W - 80, gh = 196;
    roundRectPath(c, gx, gy, gw, gh, 16); c.fillStyle = 'rgba(255,255,255,0.04)'; c.fill();
    const line = (k, max, col) => { const h = this.history; if (h.length < 2) return; c.strokeStyle = col; c.lineWidth = 3.5; c.beginPath(); let on = false;
      h.forEach((pt, i) => { const v = pt[k]; if (v == null) return; const x = gx + 10 + (i / 59) * (gw - 20), y = gy + gh - 12 - Math.min(1, v / max) * (gh - 30); on ? c.lineTo(x, y) : c.moveTo(x, y); on = true; }); c.stroke(); };
    line('fps', target * 1.25, '#f4efe6'); line('cpu', budget * 1.25, '#f6cf92'); line('gpu', budget * 1.25, '#ff9f4a');
    text(c, 'last 60 seconds', gx + 12, gy + 26, { size: 16, color: '#8f8173' });
    text(c, '— frame rate', gx + 170, gy + 26, { size: 16, color: '#f4efe6' }); text(c, '— CPU', gx + 300, gy + 26, { size: 16, color: '#f6cf92' }); if (this.timer) text(c, '— GPU', gx + 380, gy + 26, { size: 16, color: '#ff9f4a' });
    text(c, 'CPU and GPU are the share of each frame BYTESTEIN uses. Exact °C and clock speeds aren\'t readable in a browser.', 40, 604, { size: 17, color: '#8f8173', maxWidth: W - 80 });
    this.tex.needsUpdate = true;
  }
}
