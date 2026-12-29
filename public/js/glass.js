// Glass panel engine. Panels are laid out in the reference image's own pixel space (1260 x 709)
// and projected onto a sphere around the user so every element keeps its exact position and
// angular size, in the headset and in the 2D preview alike.
import * as THREE from 'three';

export const DESIGN_W = 1260;
export const DESIGN_H = 709;
export const CENTER_X = 630;
export const CENTER_Y = 354.5;
export const FOCAL = 751; // design px; gives an 80° x 50.6° field, matching the reference framing
export const VFOV = (2 * Math.atan(CENTER_Y / FOCAL) * 180) / Math.PI;

export const THEMES = {
  dark: {
    name: 'dark',
    glassA: 'rgba(118,118,126,0.40)', glassB: 'rgba(52,52,58,0.46)', sheen: 'rgba(255,255,255,0.16)',
    stroke: 'rgba(255,255,255,0.62)', strokeDim: 'rgba(255,255,255,0.22)', inner: 'rgba(255,255,255,0.28)', neon: 0.7,
    text: '#ffffff', textDim: 'rgba(255,255,255,0.74)', textFaint: 'rgba(255,255,255,0.5)',
    track: 'rgba(255,255,255,0.22)', fill: 'rgba(255,255,255,0.94)', shadow: 'rgba(0,0,0,0.38)',
    hover: 'rgba(255,255,255,0.12)', active: 'rgba(255,255,255,0.22)', ok: '#5fe08f', warn: '#ffcc66', bad: '#ff8a80',
    bubbleFill: 'rgba(255,255,255,0.95)', bubbleDots: 'rgba(70,70,76,0.95)', toggleOn: 'rgba(255,255,255,0.92)', knob: '#ffffff',
  },
  // Main look (matches the reference photo): light frosted glass over the room, white text, white sphere.
  light: {
    name: 'light', objects: 'dark',
    glassA: 'rgba(238,236,233,0.24)', glassB: 'rgba(176,172,166,0.15)', sheen: 'rgba(255,255,255,0.34)',
    stroke: 'rgba(255,255,255,0.80)', strokeDim: 'rgba(255,255,255,0.30)', inner: 'rgba(255,255,255,0.45)', neon: 1,
    text: '#ffffff', textDim: 'rgba(255,255,255,0.88)', textFaint: 'rgba(255,255,255,0.66)',
    track: 'rgba(255,255,255,0.30)', fill: 'rgba(255,255,255,0.96)', shadow: 'rgba(0,0,0,0.30)',
    hover: 'rgba(255,255,255,0.16)', active: 'rgba(255,255,255,0.26)', ok: '#6ae69b', warn: '#ffd27a', bad: '#ff9a90',
    bubbleFill: 'rgba(255,255,255,0.96)', bubbleDots: 'rgba(90,88,86,0.95)', toggleOn: 'rgba(255,255,255,0.95)', knob: '#ffffff',
    textShadow: 'rgba(0,0,0,0.35)', backdrop: 'rgba(66,62,58,0.66)',
  },

};

// In the headset the same look, tuned to read clearly over a real (often bright) room without glare: the smoky glass
// is a little denser behind the text, the text slightly crisper. Same colours, shapes and layout.
THEMES.lightXR = { ...THEMES.light, glassA: 'rgba(118,114,110,0.50)', glassB: 'rgba(62,58,55,0.46)', sheen: 'rgba(255,255,255,0.20)',
  textDim: 'rgba(255,255,255,0.93)', textFaint: 'rgba(255,255,255,0.76)', textShadow: 'rgba(0,0,0,0.5)', stroke: 'rgba(255,255,255,0.66)' };
THEMES.darkXR = { ...THEMES.dark, glassA: 'rgba(96,96,104,0.50)', glassB: 'rgba(40,40,46,0.56)',
  textDim: 'rgba(255,255,255,0.84)', textFaint: 'rgba(255,255,255,0.62)' };

/** World-space placement for a design-space rectangle on a sphere of radius R around the eye. */
export function placement(cx, cy, R, uiScale = 1) {
  const F = FOCAL / uiScale; // larger scale = everything subtends a larger angle
  const dx = cx - CENTER_X, dy = CENTER_Y - cy;
  const len = Math.hypot(F, dx, dy);
  const dir = new THREE.Vector3(dx / len, dy / len, -F / len);
  const pxToM = R / len; // metres per design px at that spot (keeps angular size)
  return { position: dir.multiplyScalar(R), pxToM };
}

/** In the headset: the same composition on one gently curved, upright surface R metres away, like a wide glass screen.
 *  Every element is at the same distance, upright and facing you, so nothing slides against anything else when you
 *  move your head, and rows and columns stay lined up exactly as in the design. */
export function placementXR(cx, cy, R, uiScale = 1) {
  const F = FOCAL / uiScale, k = R / F; // metres per design px (same size at the centre as the flat view)
  const theta = (cx - CENTER_X) / F; // horizontal position becomes an angle around you
  return { position: new THREE.Vector3(R * Math.sin(theta), (CENTER_Y - cy) * k, -R * Math.cos(theta)), pxToM: k, yaw: -theta };
}

export function roundRectPath(ctx, x, y, w, h, r) {
  ctx.beginPath();
  ctx.roundRect(x, y, w, h, Math.min(r, h / 2, w / 2));
}

/** Smoky glass body exactly like the reference: translucent fill, top-left sheen, fine bright rim. */
export function drawGlass(ctx, x, y, w, h, r, T, { shadow = true, strength = 1 } = {}) {
  ctx.save();
  if (shadow) {
    ctx.save();
    ctx.shadowColor = T.shadow;
    ctx.shadowBlur = 26;
    ctx.shadowOffsetY = 10;
    roundRectPath(ctx, x, y, w, h, r);
    ctx.fillStyle = T.name === 'dark' ? 'rgba(30,30,34,0.25)' : 'rgba(255,255,255,0.2)';
    ctx.fill();
    ctx.restore();
  }
  ctx.globalAlpha = strength;
  const g = ctx.createLinearGradient(x, y, x + w * 0.35, y + h);
  g.addColorStop(0, T.glassA);
  g.addColorStop(1, T.glassB);
  roundRectPath(ctx, x, y, w, h, r);
  ctx.fillStyle = g;
  ctx.fill();
  // sheen
  ctx.save();
  roundRectPath(ctx, x, y, w, h, r);
  ctx.clip();
  const s = ctx.createRadialGradient(x + w * 0.12, y - h * 0.15, 0, x + w * 0.12, y - h * 0.15, Math.max(w, h) * 0.9);
  s.addColorStop(0, T.sheen);
  s.addColorStop(1, 'rgba(255,255,255,0)');
  ctx.fillStyle = s;
  ctx.fillRect(x, y, w, h);
  // diagonal reflection band
  const b = ctx.createLinearGradient(x, y, x + w, y + h);
  b.addColorStop(0.0, 'rgba(255,255,255,0)');
  b.addColorStop(0.42, 'rgba(255,255,255,0)');
  b.addColorStop(0.5, T.name === 'dark' ? 'rgba(255,255,255,0.05)' : 'rgba(255,255,255,0.18)');
  b.addColorStop(0.58, 'rgba(255,255,255,0)');
  ctx.fillStyle = b;
  ctx.fillRect(x, y, w, h);
  // soft white sheen across the top, like light on curved glass
  const top = ctx.createLinearGradient(0, y, 0, y + h * 0.45);
  top.addColorStop(0, T.name === 'dark' ? 'rgba(255,255,255,0.07)' : 'rgba(255,255,255,0.16)');
  top.addColorStop(1, 'rgba(255,255,255,0)');
  ctx.fillStyle = top;
  ctx.fillRect(x, y, w, h * 0.45);
  ctx.restore();
  // rim: brighter top-left, softer bottom-right
  const rim = ctx.createLinearGradient(x, y, x + w, y + h);
  rim.addColorStop(0, T.stroke);
  rim.addColorStop(0.55, T.strokeDim);
  rim.addColorStop(1, T.stroke);
  roundRectPath(ctx, x + 0.75, y + 0.75, w - 1.5, h - 1.5, r);
  ctx.strokeStyle = rim;
  ctx.lineWidth = 1.6;
  ctx.stroke();
  // neon corners: the rim glows bright white at the top-left and bottom-right corners and fades along the edges
  if (T.neon) {
    const reach = Math.min(Math.max(w, h) * 0.4, 200); // bright at the corners, a fine line along the edges
    const corner = (cx, cy, k) => {
      const gl = ctx.createRadialGradient(cx, cy, 0, cx, cy, reach * k);
      gl.addColorStop(0, `rgba(255,255,255,${T.neon})`);
      gl.addColorStop(0.4, `rgba(255,255,255,${0.7 * T.neon})`);
      gl.addColorStop(1, 'rgba(255,255,255,0)');
      roundRectPath(ctx, x + 0.9, y + 0.9, w - 1.8, h - 1.8, r);
      ctx.strokeStyle = gl;
      ctx.save();
      ctx.shadowColor = `rgba(255,255,255,${0.9 * T.neon})`;
      ctx.shadowBlur = 11; // the glow
      ctx.lineWidth = 2.6;
      ctx.stroke();
      ctx.shadowBlur = 6;
      ctx.stroke();
      ctx.restore();
      ctx.lineWidth = 1.8; // the crisp line on top
      ctx.stroke();
    };
    corner(x + r * 0.45, y + r * 0.45, 1);
    corner(x + w - r * 0.45, y + h - r * 0.45, 0.8);
  }
  // inner top highlight
  ctx.save();
  roundRectPath(ctx, x + 2.5, y + 2.5, w - 5, h - 5, Math.max(0, r - 2.5));
  ctx.strokeStyle = T.inner;
  ctx.lineWidth = 0.8;
  ctx.globalAlpha = 0.5 * strength;
  ctx.stroke();
  ctx.restore();
  ctx.restore();
}

export function text(ctx, str, x, y, { size = 15, weight = 500, color = '#fff', align = 'left', font = 'Inter', spacing = 0, baseline = 'alphabetic', maxWidth } = {}) {
  ctx.font = `${weight} ${size}px ${font}, Inter, system-ui, sans-serif`;
  ctx.fillStyle = color;
  ctx.textAlign = align;
  ctx.textBaseline = baseline;
  ctx.letterSpacing = `${spacing}px`;
  if (maxWidth && ctx.measureText(str).width > maxWidth) {
    let s = str;
    while (s.length > 1 && ctx.measureText(s + '…').width > maxWidth) s = s.slice(0, -1);
    str = s + '…';
  }
  ctx.fillText(str, x, y);
  ctx.letterSpacing = '0px';
  return ctx.measureText(str).width;
}

export function wrap(ctx, str, maxWidth, { size = 15, weight = 400, font = 'Inter' } = {}) {
  ctx.font = `${weight} ${size}px ${font}, Inter, system-ui, sans-serif`;
  const out = [];
  for (const para of String(str ?? '').split('\n')) {
    const words = para.split(/\s+/);
    let line = '';
    for (const w of words) {
      const t = line ? line + ' ' + w : w;
      if (ctx.measureText(t).width > maxWidth && line) { out.push(line); line = w; } else line = t;
    }
    out.push(line);
  }
  return out;
}

const PAD = 28; // design px of margin around each panel for its soft shadow

/**
 * A canvas-textured surface positioned in design space.
 * draw(ctx, T, panel) paints in local design px (0..w, 0..h). Regions registered during draw are clickable.
 */
export class Panel {
  constructor({ id, x, y, w, h, r = 22, R = 1.8, scale = 3, draw, glass = true, renderOrder = 1, pad = PAD, backdrop = false }) {
    Object.assign(this, { id, x, y, w, h, r, R, scale, drawFn: draw, glass, pad, backdrop });
    this.canvas = document.createElement('canvas');
    this.canvas.width = Math.ceil((w + pad * 2) * scale);
    this.canvas.height = Math.ceil((h + pad * 2) * scale);
    this.ctx = this.canvas.getContext('2d');
    this.texture = new THREE.CanvasTexture(this.canvas);
    this.texture.colorSpace = THREE.SRGBColorSpace;
    this.texture.anisotropy = 8;
    this.texture.generateMipmaps = true;
    this.texture.minFilter = THREE.LinearMipmapLinearFilter;
    this.material = new THREE.MeshBasicMaterial({ map: this.texture, transparent: true, depthWrite: false, toneMapped: false, premultipliedAlpha: false });
    this.mesh = new THREE.Mesh(new THREE.PlaneGeometry(1, 1), this.material);
    this.mesh.renderOrder = renderOrder;
    this.mesh.userData.panel = this;
    this.regions = [];
    this.hover = null;
    this.opacity = 1;
    this.dirty = true;
    this.visible = true;
    this.layout();
  }

  layout(R = this.R, uiScale = this.uiScale || 1, tilt = this.tilt ?? 1) {
    this.tilt = tilt;
    this.R = R;
    const cx = this.x + this.w / 2, cy = this.y + this.h / 2;
    const xr = tilt >= 1; // in the headset: the curved, upright surface
    const { position, pxToM, yaw } = xr ? placementXR(cx, cy, R, uiScale) : placement(cx, cy, R, uiScale);
    this.uiScale = uiScale;
    this.pxToM = pxToM;
    this.mesh.position.copy(position);
    this.mesh.scale.set((this.w + this.pad * 2) * this.pxToM, (this.h + this.pad * 2) * this.pxToM, 1);
    if (xr) { this.mesh.rotation.set(0, yaw, 0); return; }
    this.mesh.lookAt(0, 0, 0);
    if (tilt < 1) this.mesh.quaternion.slerp(new THREE.Quaternion(), 1 - tilt);
  }

  region(id, x, y, w, h, onClick, meta = {}) {
    this.regions.push({ id, x, y, w, h, onClick, ...meta });
    return this.hover === id;
  }

  redraw(T) {
    const { ctx, scale, pad } = this;
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, this.canvas.width, this.canvas.height);
    ctx.setTransform(scale, 0, 0, scale, pad * scale, pad * scale);
    this.regions = [];
    if (this.backdrop) { // denser frosted layer so long text stays readable over the room
      roundRectPath(ctx, 0, 0, this.w, this.h, this.r);
      ctx.fillStyle = T.backdrop || 'rgba(28,29,33,0.72)';
      ctx.fill();
    }
    if (this.glass) drawGlass(ctx, 0, 0, this.w, this.h, this.r, T);
    if (T.textShadow) { ctx.shadowColor = T.textShadow; ctx.shadowBlur = 5; ctx.shadowOffsetY = 1; } // white text stays crisp over bright rooms
    this.drawFn?.(ctx, T, this);
    ctx.shadowColor = 'transparent'; ctx.shadowBlur = 0; ctx.shadowOffsetY = 0;
    this.texture.needsUpdate = true;
    this.dirty = false;
  }

  /** Converts a raycast UV into local design px. */
  uvToLocal(uv) {
    const W = this.w + this.pad * 2, H = this.h + this.pad * 2;
    return { x: uv.x * W - this.pad, y: (1 - uv.y) * H - this.pad };
  }

  hit(uv) {
    const p = this.uvToLocal(uv);
    for (let i = this.regions.length - 1; i >= 0; i--) {
      const r = this.regions[i];
      if (p.x >= r.x && p.x <= r.x + r.w && p.y >= r.y && p.y <= r.y + r.h) return { region: r, local: p };
    }
    const inside = p.x >= 0 && p.y >= 0 && p.x <= this.w && p.y <= this.h;
    return inside ? { region: null, local: p } : null;
  }

  setHover(id) {
    if (this.hover !== id) { this.hover = id; this.dirty = true; }
  }

  setOpacity(a) {
    this.opacity = a;
    this.material.opacity = a;
    this.mesh.visible = this.visible && a > 0.01;
  }

  setVisible(v) {
    this.visible = v;
    this.mesh.visible = v && this.opacity > 0.01;
  }
}

export function pillButton(ctx, T, panel, id, x, y, w, h, label, onClick, { iconFn, active = false, danger = false, size = 14 } = {}) {
  const hov = panel.region(id, x, y, w, h, onClick);
  roundRectPath(ctx, x, y, w, h, h / 2);
  ctx.fillStyle = active ? T.active : hov ? T.hover : 'rgba(0,0,0,0)';
  ctx.fill();
  ctx.strokeStyle = danger ? T.bad : active ? T.stroke : T.strokeDim;
  ctx.lineWidth = 1.2;
  ctx.stroke();
  let tx = x + w / 2;
  if (iconFn) { iconFn(x + 12, y + (h - 18) / 2, 18); tx += 10; }
  text(ctx, label, tx, y + h / 2 + 0.5, { size, weight: 600, color: danger ? T.bad : T.text, align: 'center', baseline: 'middle', maxWidth: w - 16 });
}
