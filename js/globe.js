// Small rotating 3D globe inside the Location panel, clipped to the panel's rectangle like the reference.
// Day and night on it are real: the lit side faces the sun, and the sun and moon sit where they really are.
import * as THREE from 'three';

const ORBIT = 1.3; // where the sun and moon circle, in globe radii

export async function landTexture(light) {
  const rings = await (await fetch('vendor/geo/land.json')).json();
  const W = 2048, H = 1024;
  const c = document.createElement('canvas');
  c.width = W; c.height = H;
  const g = c.getContext('2d');
  const yOf = (lat) => ((90 - lat) / 180) * H;
  const band = (stops) => { const gr = g.createLinearGradient(0, 0, 0, H); for (const [lat, col] of stops) gr.addColorStop((90 - lat) / 180, col); return gr; };
  // oceans: deep blue towards the poles, brighter blue in the tropics
  g.fillStyle = band([[90, '#0b2a55'], [50, '#114a8f'], [0, '#1f78c8'], [-50, '#114a8f'], [-90, '#0b2a55']]);
  g.fillRect(0, 0, W, H);
  const path = (ring) => { g.beginPath(); ring.forEach(([lon, lat], i) => { const x = ((lon + 180) / 360) * W, y = yOf(lat); i ? g.lineTo(x, y) : g.moveTo(x, y); }); g.closePath(); };
  // shallow water glow along the coasts
  g.strokeStyle = 'rgba(90,200,235,0.55)'; g.lineWidth = 9; g.lineJoin = 'round';
  for (const ring of rings) { path(ring); g.stroke(); }
  // land, coloured by climate band: ice, forest, steppe, desert, rainforest
  g.fillStyle = band([[90, '#f4f7fa'], [72, '#e9eef2'], [64, '#6f8f5a'], [52, '#3f7a3a'], [40, '#5f8f3f'], [33, '#c9a96a'], [22, '#d9b878'], [14, '#8a9a48'],
    [5, '#2f7a32'], [-5, '#2f7a32'], [-15, '#7f9846'], [-24, '#d2ad6c'], [-32, '#b89a5e'], [-42, '#5f8f43'], [-55, '#7d9466'], [-62, '#eef2f5'], [-90, '#ffffff']]);
  for (const ring of rings) { path(ring); g.fill(); }
  g.strokeStyle = 'rgba(30,45,30,0.35)'; g.lineWidth = 1.2;
  for (const ring of rings) { path(ring); g.stroke(); }
  // faint grid
  g.strokeStyle = 'rgba(255,255,255,0.08)'; g.lineWidth = 1;
  for (let lon = -180; lon <= 180; lon += 30) { const x = ((lon + 180) / 360) * W; g.beginPath(); g.moveTo(x, 0); g.lineTo(x, H); g.stroke(); }
  for (let lat = -60; lat <= 60; lat += 30) { const y = yOf(lat); g.beginPath(); g.moveTo(0, y); g.lineTo(W, y); g.stroke(); }
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 8;
  return t;
}

// ------------------------------------------------------------ where the sun and moon are right now
// Low-precision formulas (Astronomical Almanac): good to about a degree, plenty for a small globe.
const RAD = Math.PI / 180, wrap = (d) => ((d % 360) + 540) % 360 - 180;
function eqToSub(raDeg, decDeg, d) {
  const gmst = 280.46061837 + 360.98564736629 * d; // Greenwich sidereal time, degrees
  return { lat: decDeg, lon: wrap(raDeg - gmst) };
}
function eclToEq(lamDeg, betaDeg) {
  const e = 23.439 * RAD, l = lamDeg * RAD, b = betaDeg * RAD;
  const ra = Math.atan2(Math.sin(l) * Math.cos(e) - Math.tan(b) * Math.sin(e), Math.cos(l)) / RAD;
  const dec = Math.asin(Math.sin(b) * Math.cos(e) + Math.cos(b) * Math.sin(e) * Math.sin(l)) / RAD;
  return { ra, dec };
}
/** The points on Earth where the sun and the moon are straight overhead, and the moon's phase. */
export function skyNow(date = new Date()) {
  const d = date.getTime() / 864e5 + 2440587.5 - 2451545.0; // days since J2000
  const g = (357.529 + 0.98560028 * d) * RAD;
  const sunLam = 280.459 + 0.98564736 * d + 1.915 * Math.sin(g) + 0.02 * Math.sin(2 * g);
  const se = eclToEq(sunLam, 0);
  const L = 218.316 + 13.176396 * d, M = (134.963 + 13.064993 * d) * RAD, F = (93.272 + 13.22935 * d) * RAD;
  const moonLam = L + 6.289 * Math.sin(M), moonBeta = 5.128 * Math.sin(F);
  const me = eclToEq(moonLam, moonBeta);
  const elong = ((moonLam - sunLam) % 360 + 360) % 360; // 0 new, 180 full
  const lit = (1 - Math.cos(elong * RAD)) / 2;
  const phase = elong < 10 || elong > 350 ? 'New moon' : elong < 80 ? 'Waxing crescent' : elong < 100 ? 'First quarter' : elong < 170 ? 'Waxing gibbous'
    : elong < 190 ? 'Full moon' : elong < 260 ? 'Waning gibbous' : elong < 280 ? 'Last quarter' : 'Waning crescent';
  return { sun: eqToSub(se.ra, se.dec, d), moon: eqToSub(me.ra, me.dec, d), lit, phase };
}
/** The sun's height above the horizon at a place, in degrees (negative: below it). */
export function sunAltitude(lat, lon, date = new Date()) {
  const { sun } = skyNow(date);
  const H = (lon - sun.lon) * RAD, f = lat * RAD, dl = sun.lat * RAD;
  return Math.asin(Math.sin(f) * Math.sin(dl) + Math.cos(f) * Math.cos(dl) * Math.cos(H)) / RAD;
}

function glowTexture() {
  const c = document.createElement('canvas'); c.width = c.height = 128;
  const g = c.getContext('2d'), gr = g.createRadialGradient(64, 64, 0, 64, 64, 64);
  gr.addColorStop(0, 'rgba(255,240,190,1)'); gr.addColorStop(0.25, 'rgba(255,214,110,0.75)'); gr.addColorStop(0.6, 'rgba(255,170,60,0.18)'); gr.addColorStop(1, 'rgba(255,150,40,0)');
  g.fillStyle = gr; g.fillRect(0, 0, 128, 128);
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; return t;
}

export function latLonToVec(lat, lon, r = 1) {
  const phi = ((90 - lat) * Math.PI) / 180, theta = ((lon + 180) * Math.PI) / 180;
  return new THREE.Vector3(-r * Math.sin(phi) * Math.cos(theta), r * Math.cos(phi), r * Math.sin(phi) * Math.sin(theta));
}

export class Globe {
  constructor() {
    this.group = new THREE.Group();
    this.spinner = new THREE.Group();
    this.spinner.rotation.z = 0.41; // axial tilt
    this.group.add(this.spinner);
    this.earth = new THREE.Group();
    this.spinner.add(this.earth);
    this.clipPlanes = [];
    this.material = new THREE.MeshStandardMaterial({ toneMapped: false, color: 0xffffff, roughness: 0.6, metalness: 0.05, transparent: true, opacity: 1,
      clippingPlanes: this.clipPlanes, emissive: 0x0a1626, emissiveIntensity: 0.35 });
    // day and night: the side facing the real sun is lit, the other side dark (sun direction in Earth's own frame)
    this.sunDir = { value: new THREE.Vector3(1, 0, 0) };
    this.material.onBeforeCompile = (sh) => {
      sh.uniforms.uSunDir = this.sunDir;
      sh.vertexShader = sh.vertexShader.replace('#include <common>', '#include <common>\nvarying vec3 vEarthN;')
        .replace('#include <begin_vertex>', '#include <begin_vertex>\nvEarthN = normal;');
      sh.fragmentShader = sh.fragmentShader.replace('#include <common>', '#include <common>\nvarying vec3 vEarthN;\nuniform vec3 uSunDir;')
        .replace('#include <map_fragment>', `#include <map_fragment>
          float dayLight = smoothstep(-0.14, 0.14, dot(normalize(vEarthN), uSunDir));
          diffuseColor.rgb *= mix(vec3(0.05, 0.07, 0.15), vec3(1.0), dayLight);`);
    };
    this.sphere = new THREE.Mesh(new THREE.SphereGeometry(1, 96, 64), this.material);
    this.earth.add(this.sphere);
    // rim glow
    this.rim = new THREE.Mesh(new THREE.SphereGeometry(1.02, 64, 48), new THREE.ShaderMaterial({
      uniforms: { uColor: { value: new THREE.Color('#7cc4ff') } }, /* blue atmosphere */ transparent: true, depthWrite: false, clipping: true, clippingPlanes: this.clipPlanes,
      blending: THREE.AdditiveBlending, side: THREE.BackSide,
      vertexShader: `#include <clipping_planes_pars_vertex>
        varying vec3 vN; varying vec3 vV; void main(){ vec4 mvPosition = modelViewMatrix*vec4(position,1.); vN = normalize(normalMatrix*normal); vV = normalize(-mvPosition.xyz);
        #include <clipping_planes_vertex>
        gl_Position = projectionMatrix*mvPosition; }`,
      fragmentShader: `#include <clipping_planes_pars_fragment>
        uniform vec3 uColor; varying vec3 vN; varying vec3 vV; void main(){
        #include <clipping_planes_fragment>
        float f = pow(1. - abs(dot(vN, vV)), 2.5); gl_FragColor = vec4(uColor, f*0.55); }`,
    }));
    this.group.add(this.rim);
    // orbit ring
    const ringGeo = new THREE.TorusGeometry(ORBIT, 0.006, 6, 160);
    this.ring = new THREE.Mesh(ringGeo, new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.6, clippingPlanes: this.clipPlanes }));
    this.ring.rotation.set(Math.PI / 2, 0, 0); // Earth's equator plane: the sun and moon circle along it
    this.ring.material.opacity = 0.35;
    this.earth.add(this.ring);
    // the sun: a warm glowing ball where it really is
    this.sun = new THREE.Group();
    this.sun.add(new THREE.Mesh(new THREE.SphereGeometry(0.1, 24, 16), new THREE.MeshBasicMaterial({ color: 0xffd25a, toneMapped: false, clippingPlanes: this.clipPlanes })));
    const glow = new THREE.Sprite(new THREE.SpriteMaterial({ map: glowTexture(), transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, toneMapped: false, clippingPlanes: this.clipPlanes }));
    glow.scale.setScalar(0.55);
    this.sun.add(glow);
    this.earth.add(this.sun);
    // the moon: lit on the side facing the sun, so it shows its real phase
    this.moon = new THREE.Mesh(new THREE.SphereGeometry(0.075, 24, 16), new THREE.ShaderMaterial({
      uniforms: { uSunDir: this.sunDir }, clipping: true, clippingPlanes: this.clipPlanes,
      vertexShader: `#include <clipping_planes_pars_vertex>
        varying vec3 vN; void main(){ vN = normal; vec4 mvPosition = modelViewMatrix*vec4(position,1.);
        #include <clipping_planes_vertex>
        gl_Position = projectionMatrix*mvPosition; }`,
      fragmentShader: `#include <clipping_planes_pars_fragment>
        uniform vec3 uSunDir; varying vec3 vN; void main(){
        #include <clipping_planes_fragment>
        float l = smoothstep(-0.08, 0.12, dot(normalize(vN), uSunDir));
        gl_FragColor = vec4(mix(vec3(0.16, 0.17, 0.2), vec3(0.93, 0.93, 0.9), l), 1.); }`,
    }));
    this.earth.add(this.moon);
    this.skyAt = 0;
    // location marker
    this.marker = new THREE.Group();
    const pin = new THREE.Mesh(new THREE.SphereGeometry(0.045, 16, 12), new THREE.MeshBasicMaterial({ color: 0xffffff, clippingPlanes: this.clipPlanes }));
    const stem = new THREE.Mesh(new THREE.ConeGeometry(0.03, 0.12, 12), new THREE.MeshBasicMaterial({ color: 0xffffff, clippingPlanes: this.clipPlanes }));
    stem.position.y = -0.06; stem.rotation.x = Math.PI;
    pin.position.y = 0.02;
    const pulse = new THREE.Mesh(new THREE.RingGeometry(0.05, 0.07, 32), new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, side: THREE.DoubleSide, clippingPlanes: this.clipPlanes }));
    pulse.rotation.x = -Math.PI / 2;
    pulse.position.y = -0.12;
    this.pulse = pulse;
    const pinG = new THREE.Group(); pinG.add(pin, stem); pinG.position.y = 0.14;
    this.marker.add(pinG, pulse);
    this.marker.visible = false;
    this.earth.add(this.marker);
    this.lightTheme = null;
    this.speed = (Math.PI * 2) / 80; // one revolution every 80 s: the sun and moon go round with it, so day and night stay true
  }

  async setTheme(name) {
    const light = name === 'light';
    if (this.lightTheme === light) return;
    this.lightTheme = light;
    const t = await landTexture(light);
    this.material.map?.dispose();
    this.material.map = t;
    this.material.emissive.set(light ? 0x1a2a3a : 0x0a1626); // keep the colours rich in both themes
    this.material.needsUpdate = true;
    this.rim.material.uniforms.uColor.value.set('#7cc4ff'); // blue atmosphere
    this.ring.material.color.set(light ? 0x5a616e : 0xffffff);
  }

  setLocation(lat, lon) {
    if (lat == null) { this.marker.visible = false; return; }
    const p = latLonToVec(lat, lon, 1.0);
    this.marker.position.copy(p);
    this.marker.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), p.clone().normalize());
    this.marker.visible = true;
    if (this.earth.userData.lon == null) this.earth.rotation.y = -((lon + 90) * Math.PI) / 180; // start with marker facing the viewer
    this.earth.userData.lon = lon;
  }

  /** Clip to the panel rectangle as seen from `eye` (world space): four planes through the eye and each panel
   *  edge, so the globe's 3D bulge never spills past the panel outline on screen, whatever the viewing angle. */
  clipTo(panel, eye) {
    const m = panel.mesh.matrixWorld;
    const W = panel.w + panel.pad * 2, H = panel.h + panel.pad * 2;
    if (!this._corners) { // scratch objects, reused every frame
      this._corners = [new THREE.Vector3(), new THREE.Vector3(), new THREE.Vector3(), new THREE.Vector3()];
      this._center = new THREE.Vector3();
      this.clipPlanes.length = 0;
      for (let i = 0; i < 4; i++) this.clipPlanes.push(new THREE.Plane());
    }
    const inset = 3;
    const [tl, tr, br, bl] = this._corners;
    const toWorld = (v, lx, ly) => v.set((lx + panel.pad) / W - 0.5, 0.5 - (ly + panel.pad) / H, 0).applyMatrix4(m);
    toWorld(tl, inset, inset); toWorld(tr, panel.w - inset, inset); toWorld(br, panel.w - inset, panel.h - inset); toWorld(bl, inset, panel.h - inset);
    const center = this._center.copy(tl).add(br).multiplyScalar(0.5);
    [[tl, tr], [tr, br], [br, bl], [bl, tl]].forEach(([a, b], i) => {
      const p = this.clipPlanes[i].setFromCoplanarPoints(eye, a, b);
      if (p.distanceToPoint(center) < 0) p.negate();
    });
  }

  /** Put the sun and moon (and the lit half of the Earth) where they really are now. */
  placeSky(now = new Date()) {
    const sky = skyNow(now);
    this.sunDir.value.copy(latLonToVec(sky.sun.lat, sky.sun.lon, 1)).normalize();
    this.sun.position.copy(latLonToVec(sky.sun.lat, sky.sun.lon, ORBIT));
    this.moon.position.copy(latLonToVec(sky.moon.lat, sky.moon.lon, ORBIT));
    this.sky = sky;
  }

  update(dt, time) {
    if (time - this.skyAt > 20 || !this.sky) { this.skyAt = time; this.placeSky(); }
    this.earth.rotation.y += this.speed * dt;
    const s = 1 + ((time * 0.8) % 1) * 1.6;
    this.pulse.scale.setScalar(s);
    this.pulse.material.opacity = 1 - ((time * 0.8) % 1);
  }
}
