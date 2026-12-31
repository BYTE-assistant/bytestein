// The performance monitor: a floating panel with only what the headset can really measure.
// Frame times come from the render loop; GPU time per frame comes from the GPU's own timer
// (EXT_disjoint_timer_query_webgl2) when the browser offers it; the chip's name from WebGL.
// Temperature, clock speed and battery drain per app are not readable in a browser: the panel says so.
import * as THREE from 'three';
import { placement, placementXR, roundRectPath, text } from './glass.js';

const W = 1024, H = 640;
export class PerfView {
  constructor(parent, renderer) {
    this.parent = parent; this.renderer = renderer; this.visible = false;
    this.frames = new Float32Array(600); this.fi = 0; this.fn = 0; // the last 600 frame times (ms)
    this.history = []; // one point a second: { fps, worst, gpu }
    this.gpuMs = []; this.pending = []; this.acc = 0; this.n = 0;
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
  show(on = true) { this.visible = on; this.mesh.visible = on; if (on) { this.place(); this.draw(); } else this.endQueries(); }
  layout(R, xr, near, s = 1) { this.R = R; this.xr = xr; this.near = near; this.s = s; if (this.visible) this.place(); }
  place() {
    const D = this.xr ? (this.near ? 0.65 : Math.min(this.R || 1, 0.9)) : (this.R || 1) * 0.62;
    const { position } = (this.xr ? placementXR : placement)(960, 250, D, this.s || 1);
    this.mesh.position.copy(position); this.mesh.rotation.set(0, Math.atan2(-position.x, -position.z), 0);
    this.mesh.scale.setScalar(D * 0.4);
  }
  hitTest(raycaster) { if (!this.visible) return null; const h = raycaster.intersectObject(this.mesh, false)[0]; return h ? { perf: true, distance: h.distance, point: h.point } : null; }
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
    if (this.acc >= 1) {
      const last = []; for (let i = 0; i < Math.min(this.n, this.fn); i++) last.push(this.frames[(this.fi - 1 - i + this.frames.length) % this.frames.length]);
      const gpu = this.gpuMs.length ? this.gpuMs.reduce((a, b) => a + b, 0) / this.gpuMs.length : null;
      this.history.push({ fps: this.n / this.acc, worst: Math.max(...last), gpu }); if (this.history.length > 60) this.history.shift();
      this.gpuMs = []; this.acc = 0; this.n = 0; this.sys = sys;
      if (this.visible) this.draw();
    }
  }
  endQueries() { if (this.q) { this.gl.endQuery(this.timer.TIME_ELAPSED_EXT); this.gl.deleteQuery(this.q); this.q = null; } }
  /** The numbers, for BYTESTEIN to speak. */
  now() {
    const h = this.history.slice(-5); if (!h.length) return null;
    const avg = (k) => { const v = h.map((x) => x[k]).filter((x) => x != null); return v.length ? v.reduce((a, b) => a + b, 0) / v.length : null; };
    const target = this.sys?.target || 72, gpu = avg('gpu');
    return { fps: avg('fps'), worst: Math.max(...h.map((x) => x.worst)), gpu, gpuLoad: gpu != null ? gpu / (1000 / target) : null, target, chip: this.chip, timer: !!this.timer };
  }
  draw() {
    const c = this.canvas.getContext('2d'), S = this.sys || {}, N = this.now(), target = S.target || 72, budget = 1000 / target;
    c.clearRect(0, 0, W, H);
    roundRectPath(c, 4, 4, W - 8, H - 8, 36); c.fillStyle = 'rgba(8,14,22,0.86)'; c.fill(); c.strokeStyle = 'rgba(143,228,247,0.85)'; c.lineWidth = 4; c.stroke();
    text(c, 'PERFORMANCE', 40, 64, { size: 34, weight: 700, color: '#eaf6fb' });
    text(c, this.chip ? `GPU: ${String(this.chip).slice(0, 48)}` : 'GPU name hidden by the browser', W - 40, 64, { size: 22, color: '#9fc6d4', align: 'right' });
    const tile = (x, label, value, sub, col = '#ffffff') => { text(c, label, x, 122, { size: 20, weight: 700, color: '#7fa9b8' }); text(c, value, x, 172, { size: 46, weight: 700, color: col }); text(c, sub, x, 204, { size: 19, color: '#9fc6d4' }); };
    const good = (v, ok, warn) => (v == null ? '#cfe6ef' : v >= ok ? '#7ff0a8' : v >= warn ? '#ffd36a' : '#ff7a6a');
    tile(40, 'FRAME RATE', N ? `${Math.round(N.fps)}` : '…', `of ${target} a second`, good(N?.fps, target * 0.92, target * 0.75));
    tile(270, 'SLOWEST FRAME', N ? `${N.worst.toFixed(0)} ms` : '…', `budget ${budget.toFixed(1)} ms`, N ? (N.worst <= budget * 1.5 ? '#7ff0a8' : N.worst <= budget * 3 ? '#ffd36a' : '#ff7a6a') : '#cfe6ef');
    tile(530, 'GPU TIME', N?.gpu != null ? `${N.gpu.toFixed(1)} ms` : '—', N?.gpu != null ? `≈ ${Math.round(N.gpuLoad * 100)}% of each frame` : this.timer ? 'measuring…' : 'no GPU timer in this browser', N?.gpu != null ? good(1 - N.gpuLoad, 0.3, 0.1) : '#cfe6ef');
    tile(800, 'MEMORY', S.memMB ? `${Math.round(S.memMB)} MB` : '—', S.memMB ? `JS heap of ${Math.round(S.memLimitMB)} MB` : 'not shown by the browser');
    // the last minute: frame rate (cyan) and GPU time (amber), one point a second
    const gx = 40, gy = 240, gw = W - 80, gh = 230;
    roundRectPath(c, gx, gy, gw, gh, 16); c.fillStyle = 'rgba(255,255,255,0.04)'; c.fill();
    c.strokeStyle = 'rgba(127,240,168,0.35)'; c.setLineDash([8, 8]); c.beginPath(); const ty = gy + gh - (target / (target * 1.25)) * gh; c.moveTo(gx, ty); c.lineTo(gx + gw, ty); c.stroke(); c.setLineDash([]);
    text(c, `${target} fps`, gx + gw - 8, ty - 8, { size: 17, color: '#7ff0a8', align: 'right' });
    const line = (k, max, col) => { const h = this.history; if (h.length < 2) return; c.strokeStyle = col; c.lineWidth = 4; c.beginPath(); h.forEach((p, i) => { const v = p[k]; if (v == null) return; const x = gx + gw - (h.length - 1 - i) * (gw / 59), y = gy + gh - Math.min(1, v / max) * gh; i && h[i - 1][k] != null ? c.lineTo(x, y) : c.moveTo(x, y); }); c.stroke(); };
    line('fps', target * 1.25, '#8fe4f7'); line('gpu', budget * 1.25, '#ffb84a');
    text(c, 'last 60 seconds', gx + 10, gy + gh - 10, { size: 17, color: '#6f8f9b' });
    text(c, '— frame rate', gx + 200, gy + gh - 10, { size: 17, color: '#8fe4f7' }); if (this.timer) text(c, '— GPU time', gx + 360, gy + gh - 10, { size: 17, color: '#ffb84a' });
    // what's drawing
    const dots = (S.holos || []).reduce((n, h) => n + h.dots, 0);
    text(c, `Draw calls ${S.calls ?? '—'} · Triangles ${S.tris != null ? Math.round(S.tris / 1000) + 'k' : '—'} · Hologram dots ${Math.round(dots / 1000)}k · Camera screens ${S.cams || 0}${S.net ? ` · Network ${S.net}` : ''}`, 40, 520, { size: 22, color: '#cfe6ef', maxWidth: W - 80 });
    text(c, 'Temperature and clock speeds aren\'t readable from the browser, so they aren\'t shown.', 40, 580, { size: 19, color: '#6f8f9b', maxWidth: W - 80 });
    this.tex.needsUpdate = true;
  }
}
