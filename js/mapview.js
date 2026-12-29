// Live map of where you are: OpenStreetMap's colour map, drawn on its own surface inside the Map window.
// Opening it flies smoothly from the whole world down to your street; a pulsing dot follows you as you move.
// Tiles come straight from OpenStreetMap (no key), loaded only while the map is open, with the required credit.
import * as THREE from 'three';

const TILE = 256, MAXZ = 19, MINZ = 2;
const URL_T = (z, x, y) => `https://tile.openstreetmap.org/${z}/${x}/${y}.png`;
const clampLat = (lat) => Math.max(-85.0511, Math.min(85.0511, lat));
/** Web-Mercator world position (0..1) of a latitude/longitude. */
const project = (lat, lon) => {
  const s = Math.sin((clampLat(lat) * Math.PI) / 180);
  return { x: (lon + 180) / 360, y: 0.5 - Math.log((1 + s) / (1 - s)) / (4 * Math.PI) };
};
const ease = (t) => (t < 0.5 ? 4 * t * t * t : 1 - (-2 * t + 2) ** 3 / 2);

export class MapView {
  constructor({ width = 1024, height = 640 } = {}) {
    this.canvas = document.createElement('canvas');
    this.canvas.width = width; this.canvas.height = height;
    this.ctx = this.canvas.getContext('2d');
    this.texture = new THREE.CanvasTexture(this.canvas);
    this.texture.colorSpace = THREE.SRGBColorSpace;
    this.texture.generateMipmaps = false;
    this.texture.minFilter = THREE.LinearFilter;
    this.material = new THREE.MeshBasicMaterial({ map: this.texture, transparent: true, depthWrite: false, toneMapped: false });
    this.mesh = new THREE.Mesh(new THREE.PlaneGeometry(1, 1), this.material);
    this.mesh.renderOrder = 6; // just above its window
    this.mesh.visible = false;
    this.tiles = new Map();
    this.loading = 0;
    this.center = { x: 0.5, y: 0.5 }; // what the map is looking at (Mercator 0..1)
    this.zoom = 3;
    this.me = null; // { x, y, lat, acc }
    this.follow = true;
    this.fly = null;
    this.dirty = true;
    this.pulseT = 0; this.drawT = 0;
  }

  /** Fit the map into a rectangle of its window (design pixels), like the Weather app's sky. */
  place(panel, x, y, w, h) {
    const W = panel.w + panel.pad * 2, H = panel.h + panel.pad * 2;
    this.mesh.position.set((x + panel.pad + w / 2) / W - 0.5, 0.5 - (y + panel.pad + h / 2) / H, 0.0005);
    this.mesh.scale.set(w / W, h / H, 1);
    const cw = 1024, ch = Math.round((1024 * h) / w);
    if (this.canvas.width !== cw || this.canvas.height !== ch) { // a new size needs a new texture
      this.canvas.width = cw; this.canvas.height = ch;
      this.texture.dispose();
      this.texture = new THREE.CanvasTexture(this.canvas);
      this.texture.colorSpace = THREE.SRGBColorSpace; this.texture.generateMipmaps = false; this.texture.minFilter = THREE.LinearFilter;
      this.material.map = this.texture; this.material.needsUpdate = true;
      this.dirty = true;
    }
  }

  /** Your live position. While following, the map glides along with you. */
  setMe(lat, lon, acc) {
    if (lat == null) { this.me = null; this.dirty = true; return; }
    const p = project(lat, lon);
    this.me = { ...p, lat, lon, acc: acc || 0 };
    this.dirty = true;
  }

  /** Fly from the whole world down to you, smoothly (about 4 s). */
  flyToMe(toZoom = 17) {
    if (!this.me) return false;
    const fromZoom = Math.min(this.zoom, 3);
    this.center = { x: this.me.x, y: this.me.y };
    this.zoom = fromZoom;
    this.follow = true;
    this.fly = { t: 0, dur: 1.2 + (toZoom - fromZoom) * 0.2, from: fromZoom, to: toZoom };
    this.dirty = true;
    return true;
  }

  zoomBy(d) {
    const to = Math.max(MINZ, Math.min(MAXZ, Math.round((this.fly ? this.fly.to : this.zoom) + d)));
    this.fly = { t: 0, dur: 0.6, from: this.zoom, to };
    this.dirty = true;
    return to;
  }

  recenter() { this.follow = true; this.dirty = true; }

  tile(z, x, y) {
    const n = 2 ** z;
    x = ((x % n) + n) % n;
    if (y < 0 || y >= n) return null;
    const key = `${z}/${x}/${y}`;
    let t = this.tiles.get(key);
    if (!t) {
      if (this.loading >= 8) return null; // a few at a time, as OpenStreetMap asks
      t = { img: new Image(), ok: false, used: 0 };
      t.img.crossOrigin = 'anonymous';
      t.img.onload = () => { t.ok = true; this.loading--; this.dirty = true; };
      t.img.onerror = () => { this.loading--; setTimeout(() => this.tiles.delete(key), 15000); };
      this.loading++;
      t.img.src = URL_T(z, x, y);
      this.tiles.set(key, t);
      if (this.tiles.size > 400) { // forget the oldest tiles
        const old = [...this.tiles.entries()].filter(([, v]) => v.ok).sort((a, b) => a[1].used - b[1].used).slice(0, 120);
        for (const [k] of old) this.tiles.delete(k);
      }
    }
    t.used = performance.now();
    return t.ok ? t.img : null;
  }

  draw() {
    const { ctx, canvas } = this, W = canvas.width, H = canvas.height;
    const z = this.zoom, L = Math.max(MINZ - 1, Math.min(MAXZ, Math.floor(z)));
    const world = TILE * 2 ** z; // map pixels across the whole world at this zoom
    const cx = this.center.x * world, cy = this.center.y * world;
    ctx.fillStyle = '#aad3df'; // OpenStreetMap's sea colour while tiles arrive
    ctx.fillRect(0, 0, W, H);
    // a coarser level underneath, so there's never a hole while sharper tiles load
    for (const lvl of [Math.max(MINZ - 1, L - 2), L]) {
      const size = TILE * 2 ** (z - lvl);
      const x0 = Math.floor((cx - W / 2) / size), x1 = Math.floor((cx + W / 2) / size);
      const y0 = Math.floor((cy - H / 2) / size), y1 = Math.floor((cy + H / 2) / size);
      for (let ty = y0; ty <= y1; ty++) for (let tx = x0; tx <= x1; tx++) {
        const img = this.tile(lvl, tx, ty);
        if (img) ctx.drawImage(img, Math.round(tx * size - cx + W / 2), Math.round(ty * size - cy + H / 2), Math.ceil(size) + 1, Math.ceil(size) + 1);
      }
    }
    // you: accuracy circle and a pulsing blue dot
    if (this.me) {
      const mx = this.me.x * world - cx + W / 2, my = this.me.y * world - cy + H / 2;
      const mPerPx = (156543.03 * Math.cos((this.me.lat * Math.PI) / 180)) / 2 ** z;
      const accPx = this.me.acc / mPerPx;
      if (accPx > 14) { ctx.beginPath(); ctx.arc(mx, my, accPx, 0, Math.PI * 2); ctx.fillStyle = 'rgba(40,130,255,0.14)'; ctx.fill(); ctx.lineWidth = 2; ctx.strokeStyle = 'rgba(40,130,255,0.45)'; ctx.stroke(); }
      const ph = (this.pulseT % 2) / 2;
      ctx.beginPath(); ctx.arc(mx, my, 14 + ph * 34, 0, Math.PI * 2); ctx.fillStyle = `rgba(40,130,255,${0.35 * (1 - ph)})`; ctx.fill();
      ctx.beginPath(); ctx.arc(mx, my, 15, 0, Math.PI * 2); ctx.fillStyle = '#ffffff'; ctx.shadowColor = 'rgba(0,0,0,0.35)'; ctx.shadowBlur = 8; ctx.fill(); ctx.shadowBlur = 0;
      ctx.beginPath(); ctx.arc(mx, my, 11, 0, Math.PI * 2); ctx.fillStyle = '#1f7bff'; ctx.fill();
    }
    // OpenStreetMap's licence asks for this credit on the map
    ctx.font = '500 17px Inter, sans-serif';
    const credit = '© OpenStreetMap contributors', tw = ctx.measureText(credit).width;
    ctx.fillStyle = 'rgba(255,255,255,0.8)'; ctx.fillRect(W - tw - 16, H - 28, tw + 16, 28);
    ctx.fillStyle = '#333'; ctx.fillText(credit, W - tw - 8, H - 8);
    // rounded corners, to sit neatly in the window
    ctx.save(); ctx.globalCompositeOperation = 'destination-in';
    const r = 36; ctx.beginPath(); ctx.moveTo(r, 0); ctx.arcTo(W, 0, W, H, r); ctx.arcTo(W, H, 0, H, r); ctx.arcTo(0, H, 0, 0, r); ctx.arcTo(0, 0, W, 0, r); ctx.closePath(); ctx.fillStyle = '#000'; ctx.fill();
    ctx.restore();
    this.texture.needsUpdate = true;
  }

  update(dt, opacity = 1) {
    this.material.opacity = opacity;
    this.pulseT += dt;
    if (this.fly) {
      this.fly.t += dt;
      const k = Math.min(1, this.fly.t / this.fly.dur);
      this.zoom = this.fly.from + (this.fly.to - this.fly.from) * ease(k);
      if (k >= 1) this.fly = null;
      this.dirty = true;
    }
    if (this.follow && this.me) { // glide after you as you move
      const k = 1 - Math.exp(-dt * 3);
      const dx = this.me.x - this.center.x, dy = this.me.y - this.center.y;
      if (Math.abs(dx) + Math.abs(dy) > 1e-12) { this.center.x += dx * k; this.center.y += dy * k; this.dirty = true; }
    }
    this.drawT += dt;
    // the dot pulses at ~24 fps; moving or loading redraws every frame
    if (this.dirty || (this.me && this.drawT > 1 / 24)) { this.dirty = false; this.drawT = 0; this.draw(); }
  }
}
