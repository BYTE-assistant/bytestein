// The microphone panel's live sound bars, drawn by the GPU.
// Updating 30 numbers per frame is almost free, whereas redrawing the panel's canvas and re-uploading it every
// frame (as before) cost several milliseconds and made the whole app stutter. The panel canvas now redraws only
// when its text changes; the bars sit on a small transparent plane just in front of it.
import * as THREE from 'three';

const N = 22; // like the reference: fewer, thinner bars shaped into a wave that peaks in the middle
// Bar geometry in the mic panel's design px (matches the reference image).
const X0 = 130, X1 = 280, BASE = 108, MAX_H = 38, MIN_H = 2.2, BW = 2.2;
// wave envelope: tall in the middle, short at the ends
const ENV = Array.from({ length: N }, (_, i) => 0.28 + 0.72 * Math.pow(Math.sin(Math.PI * (i + 0.5) / N), 1.3));
const BOX = { x0: 124, x1: 286, y0: BASE - MAX_H - 4, y1: BASE + 4 };

const VERT = /* glsl */ `
varying vec2 vUv;
void main(){ vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`;

const FRAG = /* glsl */ `
uniform float uBars[${N}];
uniform vec4 uColor;
uniform float uShadow, uOpacity;
varying vec2 vUv;
float sdRoundBox(vec2 p, vec2 b, float r){ vec2 q = abs(p) - b + r; return length(max(q, 0.0)) + min(max(q.x, q.y), 0.0) - r; }
float bar(vec2 px){
  float step = ${((X1 - X0) / (N - 1)).toFixed(6)};
  float i = clamp(floor((px.x - ${X0.toFixed(1)}) / step + 0.5), 0.0, ${(N - 1).toFixed(1)});
  float h = ${MIN_H.toFixed(1)};
  for (int k = 0; k < ${N}; k++) if (float(k) == i) h = max(${MIN_H.toFixed(1)}, uBars[k] * ${MAX_H.toFixed(1)});
  vec2 c = vec2(${X0.toFixed(1)} + i * step, ${BASE.toFixed(1)} - h * 0.5);
  return sdRoundBox(px - c, vec2(${(BW / 2).toFixed(2)}, h * 0.5), 1.3);
}
void main(){
  vec2 px = vec2(mix(${BOX.x0.toFixed(1)}, ${BOX.x1.toFixed(1)}, vUv.x), mix(${BOX.y1.toFixed(1)}, ${BOX.y0.toFixed(1)}, vUv.y));
  float d = bar(px);
  float aa = max(fwidth(d), 1e-4) * 0.8;
  float a = 1.0 - smoothstep(-aa, aa, d);
  float s = uShadow * (1.0 - smoothstep(-1.0, 3.0, bar(px - vec2(0.0, 1.0))));
  float alpha = a * uColor.a + s * (1.0 - a * uColor.a);
  if (alpha < 0.003) discard;
  vec3 col = mix(vec3(0.0), uColor.rgb, a * uColor.a / max(alpha, 1e-4));
  gl_FragColor = vec4(col, alpha * uOpacity);
}`;

function parseRgba(css) {
  const m = /rgba?\(([^)]+)\)/.exec(css || '');
  if (!m) { const c = new THREE.Color(css || '#fff'); return [c.r, c.g, c.b, 1]; }
  const [r, g, b, a = 1] = m[1].split(',').map(Number);
  return [r / 255, g / 255, b / 255, a];
}

export class MicWave {
  constructor(panel) {
    this.panel = panel;
    this.bars = new Float32Array(N);
    this.uniforms = { uBars: { value: this.bars }, uColor: { value: new THREE.Vector4(1, 1, 1, 0.95) }, uShadow: { value: 0 }, uOpacity: { value: 1 } };
    const W = panel.w + panel.pad * 2, H = panel.h + panel.pad * 2;
    // the plane lives in the panel mesh's 1x1 local space
    const lx = (x) => (x + panel.pad) / W - 0.5, ly = (y) => 0.5 - (y + panel.pad) / H;
    const geo = new THREE.PlaneGeometry(lx(BOX.x1) - lx(BOX.x0), ly(BOX.y0) - ly(BOX.y1));
    geo.translate((lx(BOX.x0) + lx(BOX.x1)) / 2, (ly(BOX.y0) + ly(BOX.y1)) / 2, 0.0005);
    this.mesh = new THREE.Mesh(geo, new THREE.ShaderMaterial({ vertexShader: VERT, fragmentShader: FRAG, uniforms: this.uniforms,
      transparent: true, depthWrite: false, toneMapped: false }));
    this.mesh.renderOrder = (panel.mesh.renderOrder || 1) + 1;
    this.mesh.frustumCulled = false;
    panel.mesh.add(this.mesh);
  }

  setTheme(T) {
    const [r, g, b, a] = parseRgba(T.fill);
    this.uniforms.uColor.value.set(r, g, b, a);
    this.uniforms.uShadow.value = T.textShadow ? 0.28 : 0;
  }

  /** live: 0..1 spectrum (or null when the mic is off/muted). Frame-rate independent smoothing: fast rise, softer fall. */
  update(dt, live) {
    const up = 1 - Math.exp(-dt * 32), down = 1 - Math.exp(-dt * 12);
    for (let i = 0; i < N; i++) {
      // voice (low frequencies) sits in the middle and spreads outwards, mirrored left and right
      const bin = Math.abs(i - (N - 1) / 2) * 1.25 | 0;
      const t = live ? ENV[i] * Math.min(1, 0.1 + live[bin]) : 0;
      this.bars[i] += (t - this.bars[i]) * (t > this.bars[i] ? up : down);
    }
    this.uniforms.uOpacity.value = this.panel.material.opacity;
    this.mesh.visible = this.panel.mesh.visible;
  }
}
