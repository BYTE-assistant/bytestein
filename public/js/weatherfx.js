// Animated weather scene for the Weather app: real sky colours for day and night, a glowing sun with turning rays,
// drifting clouds, falling rain or snow, fog and lightning, all drawn on the GPU (one small plane, cheap at 90 Hz).
import * as THREE from 'three';

const VERT = /* glsl */`varying vec2 vUv; void main() { vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`;

const FRAG = /* glsl */`
precision highp float;
varying vec2 vUv;
uniform float uTime, uAspect, uOpacity, uDay, uSun, uCloud, uRain, uSnow, uStorm, uFog;
float hash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
float noise(vec2 p) { vec2 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f);
  return mix(mix(hash(i), hash(i + vec2(1, 0)), f.x), mix(hash(i + vec2(0, 1)), hash(i + vec2(1, 1)), f.x), f.y); }
float fbm(vec2 p) { float v = 0.0, a = 0.5; for (int i = 0; i < 5; i++) { v += a * noise(p); p = p * 2.03 + 1.7; a *= 0.5; } return v; }
float rbox(vec2 p, vec2 b, float r) { vec2 q = abs(p) - b + r; return length(max(q, 0.0)) + min(max(q.x, q.y), 0.0) - r; }

// falling streaks: one layer of rain
float rain(vec2 p, float scale, float speed, float seed) {
  vec2 q = p * vec2(scale, scale * 0.12);
  q.x += q.y * 0.9;                 // wind slant
  q.y += uTime * speed;
  vec2 c = floor(q), f = fract(q);
  float h = hash(c + seed);
  float on = step(0.72, h);
  float x = abs(f.x - 0.5 - (h - 0.86) * 2.0);
  return on * smoothstep(0.09, 0.0, x) * smoothstep(0.0, 0.35, f.y) * smoothstep(1.0, 0.55, f.y);
}
// drifting flakes: one layer of snow
float snow(vec2 p, float scale, float speed, float seed) {
  vec2 q = p * scale;
  q.y += uTime * speed;
  q.x += sin(q.y * 0.7 + uTime * 0.8 + seed) * 0.35;
  vec2 c = floor(q), f = fract(q);
  float h = hash(c + seed);
  vec2 o = vec2(hash(c + seed + 3.1), hash(c + seed + 7.7)) * 0.6 + 0.2;
  return step(0.55, h) * smoothstep(0.13, 0.0, length(f - o));
}

void main() {
  vec2 uv = vUv;
  vec2 p = vec2(uv.x * uAspect, uv.y);
  float t = uTime;

  // sky: blue by day, deep navy by night, grey under cloud
  vec3 dayTop = vec3(0.13, 0.42, 0.88), dayBot = vec3(0.56, 0.80, 0.98);
  vec3 nightTop = vec3(0.02, 0.04, 0.13), nightBot = vec3(0.10, 0.16, 0.33);
  vec3 greyTop = mix(vec3(0.33, 0.37, 0.43), vec3(0.10, 0.11, 0.14), 1.0 - uDay), greyBot = mix(vec3(0.62, 0.66, 0.71), vec3(0.20, 0.22, 0.27), 1.0 - uDay);
  vec3 top = mix(nightTop, dayTop, uDay), bot = mix(nightBot, dayBot, uDay);
  float grey = clamp(uCloud * 0.85 + uRain * 0.4 + uStorm * 0.5, 0.0, 1.0);
  vec3 col = mix(mix(bot, top, uv.y), mix(greyBot, greyTop, uv.y), grey);
  // warm horizon glow on sunny days
  col += vec3(1.0, 0.55, 0.2) * 0.12 * uSun * uDay * smoothstep(0.45, 0.0, uv.y);

  // stars on clear nights
  float st = step(0.996, hash(floor(p * 140.0))) * (0.6 + 0.4 * sin(t * 3.0 + hash(floor(p * 140.0)) * 40.0));
  col += vec3(st) * (1.0 - uDay) * (1.0 - grey) * smoothstep(0.2, 0.6, uv.y);

  // sun (day) or moon (night), top right
  vec2 sc = vec2(uAspect * 0.8, 0.68);
  vec2 d = p - sc;
  float r = length(d);
  float sunVis = uSun * (1.0 - uCloud * 0.6);
  if (uDay > 0.5) {
    float ang = atan(d.y, d.x);
    float rays = pow(max(0.0, sin(ang * 12.0 + t * 0.4)), 6.0) * smoothstep(0.42, 0.12, r) * smoothstep(0.1, 0.14, r);
    col += vec3(1.0, 0.82, 0.35) * (0.55 * exp(-r * 6.0) + 0.35 * rays) * sunVis;   // glow and turning rays
    col = mix(col, vec3(1.0, 0.93, 0.62), smoothstep(0.105, 0.095, r) * sunVis);      // disc
  } else {
    float moon = smoothstep(0.075, 0.068, r) * (1.0 - smoothstep(0.07, 0.062, length(d - vec2(0.03, 0.02))));
    col += vec3(0.9, 0.92, 1.0) * (moon * 0.9 + 0.18 * exp(-r * 9.0)) * uSun;
  }

  // clouds: two drifting layers
  float c1 = fbm(p * 2.2 + vec2(t * 0.035, 0.0));
  float c2 = fbm(p * 3.6 + vec2(t * 0.06, 4.0));
  float cover = mix(0.66, 0.36, uCloud);
  float cl = smoothstep(cover, cover + 0.22, c1) * 0.9 + smoothstep(cover + 0.05, cover + 0.25, c2) * 0.5;
  cl = clamp(cl * (0.4 + uCloud), 0.0, 1.0) * smoothstep(0.05, 0.45, uv.y + 0.15);
  vec3 cloudCol = mix(vec3(0.97, 0.98, 1.0), vec3(0.45, 0.48, 0.53), clamp(uRain + uStorm, 0.0, 1.0));
  cloudCol = mix(cloudCol * 0.35, cloudCol, uDay);
  col = mix(col, cloudCol, cl * 0.85);

  // lightning: a sudden flash now and then
  float fl = uStorm * step(0.93, hash(vec2(floor(t * 3.0), 1.3))) * (0.6 + 0.4 * sin(t * 60.0));
  col += vec3(0.75, 0.8, 1.0) * fl * 0.7;

  // rain: three layers, near ones bigger and faster
  float rn = rain(p, 26.0, 2.6, 0.0) * 0.45 + rain(p, 40.0, 2.0, 5.0) * 0.35 + rain(p, 60.0, 1.5, 9.0) * 0.25;
  col = mix(col, vec3(0.82, 0.88, 0.96), clamp(rn * uRain * 1.6, 0.0, 0.8));

  // snow: three layers
  float sn = snow(p, 9.0, 0.35, 0.0) + snow(p, 15.0, 0.25, 2.0) * 0.7 + snow(p, 24.0, 0.18, 4.0) * 0.5;
  col = mix(col, vec3(1.0), clamp(sn * uSnow, 0.0, 1.0));

  // fog: a soft veil, thicker low down
  col = mix(col, mix(vec3(0.78, 0.8, 0.83), vec3(0.3, 0.32, 0.36), 1.0 - uDay), uFog * (0.75 - uv.y * 0.35));

  // gentle darkening at the bottom so white text stays readable
  col *= mix(0.72, 1.0, smoothstep(0.0, 0.55, uv.y));

  float mask = 1.0 - smoothstep(0.0, 0.008, rbox((uv - 0.5) * vec2(uAspect, 1.0), vec2(uAspect * 0.5, 0.5), 0.1));
  gl_FragColor = vec4(col, mask * uOpacity);
}`;

/** What the sky looks like for a WMO weather code (Open-Meteo). */
export function look(code = 0, isDay = 1) {
  const L = { uDay: isDay ? 1 : 0, uSun: 1, uCloud: 0, uRain: 0, uSnow: 0, uStorm: 0, uFog: 0 };
  if (code === 1) Object.assign(L, { uCloud: 0.2 });
  else if (code === 2) Object.assign(L, { uCloud: 0.5 });
  else if (code === 3) Object.assign(L, { uCloud: 1, uSun: 0.2 });
  else if (code === 45 || code === 48) Object.assign(L, { uCloud: 0.6, uSun: 0.3, uFog: 1 });
  else if (code >= 51 && code <= 57) Object.assign(L, { uCloud: 0.85, uSun: 0.1, uRain: 0.35 });
  else if ((code >= 61 && code <= 67) || (code >= 80 && code <= 82)) Object.assign(L, { uCloud: 0.95, uSun: 0, uRain: code === 65 || code === 82 ? 1 : code === 61 || code === 80 ? 0.6 : 0.8 });
  else if ((code >= 71 && code <= 77) || code === 85 || code === 86) Object.assign(L, { uCloud: 0.9, uSun: 0.1, uSnow: code === 75 || code === 86 ? 1 : 0.7 });
  else if (code >= 95) Object.assign(L, { uCloud: 1, uSun: 0, uRain: 0.9, uStorm: 1 });
  return L;
}

export class WeatherScene {
  constructor() {
    this.uniforms = { uTime: { value: 0 }, uAspect: { value: 3 }, uOpacity: { value: 1 } };
    for (const [k, v] of Object.entries(look(0, 1))) this.uniforms[k] = { value: v };
    this.target = look(0, 1);
    this.mesh = new THREE.Mesh(new THREE.PlaneGeometry(1, 1),
      new THREE.ShaderMaterial({ vertexShader: VERT, fragmentShader: FRAG, uniforms: this.uniforms, transparent: true, depthWrite: false, depthTest: false }));
    this.mesh.renderOrder = 4; // just before the window, which has a see-through hole for it
    this.mesh.visible = false;
  }
  /** Place it over a rectangle of a panel, in the panel's design px. */
  place(panel, x, y, w, h) {
    const W = panel.w + panel.pad * 2, H = panel.h + panel.pad * 2;
    this.mesh.position.set((x + panel.pad + w / 2) / W - 0.5, 0.5 - (y + panel.pad + h / 2) / H, -0.0005);
    this.mesh.scale.set(w / W, h / H, 1);
    this.uniforms.uAspect.value = w / h;
  }
  set(code, isDay) { this.target = look(code, isDay); }
  update(dt, opacity = 1) {
    this.uniforms.uTime.value += dt;
    this.uniforms.uOpacity.value = opacity;
    const k = 1 - Math.exp(-dt * 2); // ease between looks
    for (const [n, v] of Object.entries(this.target)) this.uniforms[n].value += (v - this.uniforms[n].value) * k;
  }
}
