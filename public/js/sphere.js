// The central particle sphere: thousands of luminous points rendered on the GPU.
// Behaviour blends between idle, listening, thinking, speaking and sleep, and reacts to
// voice level, hands (repulsion), controller rays and where the user is looking.
import * as THREE from 'three';

const VERT = /* glsl */ `
uniform float uTime, uLevel, uListen, uThink, uSpeak, uSleep, uHover, uGaze, uPixel, uSize, uWave, uWake;
uniform vec4 uHand0, uHand1, uPoint;
uniform vec3 uView;
attribute vec4 aRand;
attribute float aKind;
varying float vAlpha;
varying float vFacing;

// Ashima simplex noise (MIT)
vec3 mod289(vec3 x){return x-floor(x*(1./289.))*289.;}
vec4 mod289(vec4 x){return x-floor(x*(1./289.))*289.;}
vec4 permute(vec4 x){return mod289(((x*34.)+1.)*x);}
vec4 taylorInvSqrt(vec4 r){return 1.79284291400159-.85373472095314*r;}
float snoise(vec3 v){
  const vec2 C=vec2(1./6.,1./3.);const vec4 D=vec4(0.,.5,1.,2.);
  vec3 i=floor(v+dot(v,C.yyy));vec3 x0=v-i+dot(i,C.xxx);
  vec3 g=step(x0.yzx,x0.xyz);vec3 l=1.-g;vec3 i1=min(g.xyz,l.zxy);vec3 i2=max(g.xyz,l.zxy);
  vec3 x1=x0-i1+C.xxx;vec3 x2=x0-i2+C.yyy;vec3 x3=x0-D.yyy;i=mod289(i);
  vec4 p=permute(permute(permute(i.z+vec4(0.,i1.z,i2.z,1.))+i.y+vec4(0.,i1.y,i2.y,1.))+i.x+vec4(0.,i1.x,i2.x,1.));
  float n_=.142857142857;vec3 ns=n_*D.wyz-D.xzx;vec4 j=p-49.*floor(p*ns.z*ns.z);
  vec4 x_=floor(j*ns.z);vec4 y_=floor(j-7.*x_);vec4 x=x_*ns.x+ns.yyyy;vec4 y=y_*ns.x+ns.yyyy;vec4 h=1.-abs(x)-abs(y);
  vec4 b0=vec4(x.xy,y.xy);vec4 b1=vec4(x.zw,y.zw);vec4 s0=floor(b0)*2.+1.;vec4 s1=floor(b1)*2.+1.;vec4 sh=-step(h,vec4(0.));
  vec4 a0=b0.xzyw+s0.xzyw*sh.xxyy;vec4 a1=b1.xzyw+s1.xzyw*sh.zzww;
  vec3 p0=vec3(a0.xy,h.x);vec3 p1=vec3(a0.zw,h.y);vec3 p2=vec3(a1.xy,h.z);vec3 p3=vec3(a1.zw,h.w);
  vec4 norm=taylorInvSqrt(vec4(dot(p0,p0),dot(p1,p1),dot(p2,p2),dot(p3,p3)));p0*=norm.x;p1*=norm.y;p2*=norm.z;p3*=norm.w;
  vec4 m=max(.6-vec4(dot(x0,x0),dot(x1,x1),dot(x2,x2),dot(x3,x3)),0.);m=m*m;
  return 42.*dot(m*m,vec4(dot(p0,x0),dot(p1,x1),dot(p2,x2),dot(p3,x3)));
}
mat3 rotY(float a){float c=cos(a),s=sin(a);return mat3(c,0.,-s,0.,1.,0.,s,0.,c);}
mat3 rotX(float a){float c=cos(a),s=sin(a);return mat3(1.,0.,0.,0.,c,s,0.,-s,c);}
mat3 rotZ(float a){float c=cos(a),s=sin(a);return mat3(c,s,0.,-s,c,0.,0.,0.,1.);}
// asleep: a heartbeat every 3.2 s (lub-dub)
float beatAt(float x){ return exp(-pow((x - 0.05) * 22.0, 2.0)) + 0.6 * exp(-pow((x - 0.17) * 22.0, 2.0)); }

// Where each particle goes while BYTESTEIN sleeps: a small beating core, two spiral arms orbiting it, and two crossing rings.
// d.w: how brightly it glows there.
vec4 dormant(vec3 pos, vec4 rnd, float kind, float T){
  float x = fract(T / 3.2), beat = beatAt(x);
  float g = rnd.y;
  vec3 d; float glow;
  if (kind > 1.5 || g < 0.24) { // the core: a dense little star that beats
    float rc = 0.10 + 0.13 * pow(rnd.x, 0.7);
    d = normalize(pos + 1e-4) * rc * (1.0 + 0.32 * beat) + 0.012 * vec3(sin(T * 2.1 + rnd.z * 40.0), cos(T * 1.7 + rnd.w * 40.0), sin(T * 1.3 + rnd.x * 40.0));
    glow = 0.85 + 0.9 * beat;
  } else if (g < 0.86) { // two spiral arms, inner particles orbiting faster
    float rad = 0.34 + 1.12 * pow(fract(rnd.x * 3.7 + rnd.w), 0.85);
    float arm = step(0.5, fract(rnd.z * 5.3));
    float spread = (fract(rnd.z * 17.0) - 0.5) * (0.55 + 0.5 * rad) + (fract(rnd.w * 29.0) - 0.5) * 0.25;
    float ang = arm * 3.14159 + 2.6 * log(rad / 0.34) + spread + T * 0.32 / pow(rad, 1.5);
    float h = (fract(rnd.w * 13.0) - 0.5) * 0.06 * rad;
    d = rotZ(0.16) * rotX(0.52) * vec3(cos(ang) * rad, h, sin(ang) * rad);
    // each heartbeat sends a ring of light out through the arms
    float front = x * 2.4;
    glow = 0.32 + 0.5 * smoothstep(1.5, 0.3, rad) + 1.4 * exp(-pow((rad - front) * 6.0, 2.0)) * (1.0 - x);
  } else { // two thin rings, crossing, slowly turning opposite ways
    float w = step(0.93, g);
    float rad = mix(1.02, 1.24, w);
    float ang = rnd.w * 6.2831 + T * mix(0.16, -0.22, w);
    vec3 q = vec3(cos(ang) * rad, 0.0, sin(ang) * rad);
    d = w > 0.5 ? rotZ(0.85) * rotX(1.15) * q : rotZ(-0.55) * rotX(0.35) * q;
    glow = 0.42 + 0.35 * sin(ang * 3.0 - T * 1.5);
  }
  return vec4(d, glow);
}

void main(){
  vec3 p = position;
  float t = uTime * (1.0 - 0.75 * uSleep);
  // organic breathing surface
  float n = snoise(p * 1.6 + vec3(0., t * 0.22, t * 0.13));
  float r = 1.0 + 0.06 * n * (1.0 + 1.2 * uThink) + 0.015 * sin(t * 0.9);
  // listening: slight expansion + ripples driven by the live mic level
  r += uListen * (0.035 + uLevel * 0.22 * (0.5 + 0.5 * snoise(p * 3.2 + t * 2.3)));
  // speaking: the whole sphere swells with the voice, with travelling ripples on top
  r += uSpeak * (0.015 + uLevel * 0.16);
  r += uSpeak * uLevel * 0.13 * snoise(p * 2.4 + vec3(0.0, t * 2.6, t * 1.4));
  r += uSpeak * uLevel * 0.07 * sin(p.y * 9.0 - t * 8.0);
  // the waves of the picture: soft folds that roll over the surface, and fine ripples that run along them
  float fold = snoise(p * 1.25 + vec3(t * 0.18, t * 0.11, 0.0));
  r += uWave * (0.05 * fold + 0.02 * sin(p.y * 13.0 + fold * 4.0 + t * 0.9) + 0.012 * snoise(p * 5.0 + t * 0.6));
  // waking up: a shockwave of light rolls down over the sphere
  float wakeFront = 1.25 - 2.6 * (1.0 - uWake);
  float shock = uWake * exp(-pow((normalize(p).y - wakeFront) * 5.0, 2.0));
  r += shock * 0.16 + uWake * 0.05;
  p *= r * (aKind > 1.5 ? 0.55 + 0.4 * aRand.w : 1.0);
  // asleep: the sphere comes apart into the dormant galaxy, each particle in its own time
  vec4 dm = dormant(position, aRand, aKind, uTime);
  float lag = aRand.z * 0.45;
  float s = smoothstep(lag, lag + 0.55, uSleep);
  s = s * s * (3.0 - 2.0 * s);
  p = mix(p, dm.xyz, s);
  // thinking: latitude-dependent swirl
  p = rotY(uThink * (0.6 * sin(t * 1.3 + p.y * 3.0))) * p;
  // hands & pointer push particles away
  for (int k = 0; k < 3; k++) {
    vec4 h = k == 0 ? uHand0 : (k == 1 ? uHand1 : uPoint);
    if (h.w > 0.0) {
      vec3 d = p - h.xyz;
      float f = exp(-dot(d, d) * 6.0) * 0.35 * h.w;
      p += normalize(d + 1e-4) * f;
    }
  }
  vec4 mv = modelViewMatrix * vec4(p, 1.0);
  gl_Position = projectionMatrix * mv;
  float facing = dot(normalize(position), normalize(uView));
  vFacing = facing;
  float tw = 0.86 + 0.14 * sin(t * (1.0 + aRand.y * 2.0) + aRand.z * 6.2831);
  float energy = 0.55 + 0.22 * uWave + 0.25 * uListen + 0.6 * uSpeak * uLevel + 0.25 * uThink + 0.25 * uHover + 0.2 * uGaze;
  float awakeA = tw * energy * (0.16 + 0.84 * smoothstep(-0.35, 0.75, facing)) * (aKind > 1.5 ? 0.45 : 1.0);
  float asleepA = (0.8 + 0.2 * sin(uTime * (0.7 + aRand.y) + aRand.z * 6.2831)) * dm.w * 0.62;
  vAlpha = mix(awakeA, asleepA, s) + shock * 1.6;
  float size = uSize * (0.85 + aRand.x * 0.3) * (aKind > 1.5 ? 0.7 : 1.0) * (1.0 - 0.25 * s) * (1.0 + 0.6 * shock);
  gl_PointSize = size * uPixel / -mv.z;
}`;

const FRAG = /* glsl */ `
uniform vec3 uColor, uCore;
uniform float uLight, uOpacity;
varying float vAlpha;
varying float vFacing;
void main(){
  vec2 c = gl_PointCoord - 0.5;
  float d = length(c);
  if (d > 0.5) discard;
  float core = smoothstep(0.5, 0.0, d);
  float glow = core * core;
  vec3 col = mix(uColor, uCore, glow);
  gl_FragColor = vec4(col, (uLight > 0.5 ? core * 1.1 : core * 1.15) * vAlpha * uOpacity);
}`;

// scratch objects reused every frame (no garbage, no collection pauses)
const _inv = new THREE.Matrix4(), _a = new THREE.Vector3(), _b = new THREE.Vector3(), _c = new THREE.Vector3();

export class ParticleSphere {
  constructor({ count = 5200 } = {}) {
    const pos = new Float32Array(count * 3), rnd = new Float32Array(count * 4), kind = new Float32Array(count);
    const surface = Math.floor(count * 0.93), rings = 0; // an even dot grid over the surface, like the reference
    const golden = Math.PI * (3 - Math.sqrt(5));
    for (let i = 0; i < count; i++) {
      let x, y, z, k = 0;
      if (i < surface) { // Fibonacci lattice: the dense dot grid of the reference
        y = 1 - (i / (surface - 1)) * 2;
        const rr = Math.sqrt(1 - y * y), th = golden * i;
        x = Math.cos(th) * rr; z = Math.sin(th) * rr;
      } else if (i < surface + rings) { // latitude bands give the sphere its fine banded detail
        k = 1;
        const band = Math.floor(Math.random() * 14), lat = ((band + 0.5) / 14) * Math.PI - Math.PI / 2;
        const lon = Math.random() * Math.PI * 2;
        x = Math.cos(lat) * Math.cos(lon); y = Math.sin(lat); z = Math.cos(lat) * Math.sin(lon);
      } else { // faint inner volume
        k = 2;
        const u = Math.random() * 2 - 1, th = Math.random() * Math.PI * 2, rr = Math.sqrt(1 - u * u);
        x = rr * Math.cos(th); y = u; z = rr * Math.sin(th);
      }
      pos.set([x, y, z], i * 3);
      rnd.set([Math.random(), Math.random(), Math.random(), Math.random()], i * 4);
      kind[i] = k;
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    geo.setAttribute('aRand', new THREE.BufferAttribute(rnd, 4));
    geo.setAttribute('aKind', new THREE.BufferAttribute(kind, 1));
    geo.boundingSphere = new THREE.Sphere(new THREE.Vector3(), 1.6);
    this.uniforms = {
      uTime: { value: 0 }, uLevel: { value: 0 }, uListen: { value: 0 }, uThink: { value: 0 }, uSpeak: { value: 0 }, uSleep: { value: 0 },
      uHover: { value: 0 }, uGaze: { value: 0 }, uPixel: { value: 1 }, uSize: { value: 0.015 }, uWave: { value: 1 }, uWake: { value: 0 },
      uHand0: { value: new THREE.Vector4() }, uHand1: { value: new THREE.Vector4() }, uPoint: { value: new THREE.Vector4() },
      uView: { value: new THREE.Vector3(0, 0, 1) },
      uColor: { value: new THREE.Color('#cfd6e0') }, uCore: { value: new THREE.Color('#ffffff') }, uLight: { value: 0 }, uOpacity: { value: 1 },
    };
    this.material = new THREE.ShaderMaterial({ vertexShader: VERT, fragmentShader: FRAG, uniforms: this.uniforms, transparent: true,
      depthWrite: false, blending: THREE.AdditiveBlending });
    this.points = new THREE.Points(geo, this.material);
    this.points.renderOrder = 2;
    this.group = new THREE.Group();
    this.group.add(this.points);
    // soft halo behind the sphere
    const halo = document.createElement('canvas');
    halo.width = halo.height = 256;
    const hc = halo.getContext('2d');
    const g = hc.createRadialGradient(128, 128, 30, 128, 128, 128);
    g.addColorStop(0, 'rgba(255,255,255,0.10)'); g.addColorStop(0.5, 'rgba(255,255,255,0.035)'); g.addColorStop(1, 'rgba(255,255,255,0)');
    hc.fillStyle = g; hc.fillRect(0, 0, 256, 256);
    this.halo = new THREE.Sprite(new THREE.SpriteMaterial({ map: new THREE.CanvasTexture(halo), transparent: true, depthWrite: false, blending: THREE.AdditiveBlending }));
    this.halo.scale.setScalar(3.1);
    this.halo.renderOrder = 1;
    this.group.add(this.halo);
    // A soft shadow behind the sphere, used in the headset so the white particles stand out against a bright room.
    const sh = document.createElement('canvas'); sh.width = sh.height = 128;
    const sg = sh.getContext('2d'), rg = sg.createRadialGradient(64, 64, 0, 64, 64, 64);
    rg.addColorStop(0, 'rgba(20,20,24,0.85)'); rg.addColorStop(0.55, 'rgba(20,20,24,0.55)'); rg.addColorStop(1, 'rgba(20,20,24,0)');
    sg.fillStyle = rg; sg.fillRect(0, 0, 128, 128);
    this.backing = new THREE.Sprite(new THREE.SpriteMaterial({ map: new THREE.CanvasTexture(sh), transparent: true, depthWrite: false, opacity: 0 }));
    this.backing.scale.setScalar(2.9);
    this.backing.renderOrder = 0;
    this.backing.visible = false;
    this.group.add(this.backing);
    this.targets = { listen: 0, think: 0, speak: 0, sleep: 0, hover: 0, gaze: 0, wave: 1 };
    this.spin = 0;
    this.hitSphere = new THREE.Mesh(new THREE.SphereGeometry(1.05, 16, 12), new THREE.MeshBasicMaterial({ visible: false }));
    this.hitSphere.userData.sphere = true;
    this.group.add(this.hitSphere);
  }

  setTheme(name) {
    const light = name === 'light';
    this.uniforms.uLight.value = light ? 1 : 0;
    this.material.blending = light ? THREE.NormalBlending : THREE.AdditiveBlending;
    this.uniforms.uColor.value.set(light ? '#4d5563' : '#cfd6e0');
    this.uniforms.uCore.value.set(light ? '#262b33' : '#ffffff');
    this.halo.material.opacity = light ? 0.25 : 1;
    this.material.needsUpdate = true;
  }

  /** Headset only: the soft shadow behind the sphere (0 = off). */
  setBacking(v) { this.backing.material.opacity = v; this.backing.visible = v > 0; }

  setState(s) {
    const T = this.targets;
    T.listen = s === 'listening' || s === 'hearing' ? 1 : 0;
    T.think = s === 'thinking' ? 1 : 0;
    T.speak = s === 'speaking' ? 1 : 0;
    const sleep = s === 'sleep' ? 1 : 0;
    if (T.sleep && !sleep) this.waking = true; // "Good morning": the shockwave
    T.sleep = sleep;
  }

  /** level: 0..1 audio level, camera: THREE.Camera, hands: [{pos: Vector3 world, strength}] */
  update(dt, time, { level = 0, camera, hands = [], pointer = null, pixelRatio = 1, viewportHeight = 800 }) {
    const U = this.uniforms, T = this.targets;
    const k = 1 - Math.exp(-dt * 4);
    U.uListen.value += (T.listen - U.uListen.value) * k;
    U.uThink.value += (T.think - U.uThink.value) * k;
    U.uSpeak.value += (T.speak - U.uSpeak.value) * k;
    // falling asleep takes a slow 3 s; waking is quicker, with a flash
    U.uSleep.value += (T.sleep - U.uSleep.value) * (1 - Math.exp(-dt * (T.sleep ? 0.9 : 1.8)));
    if (this.waking) { U.uWake.value = 1; this.waking = false; }
    U.uWake.value = Math.max(0, U.uWake.value - dt / 1.6);
    // the halo beats with the core while asleep
    const x = (time / 3.2) % 1, beat = Math.exp(-(((x - 0.05) * 22) ** 2)) + 0.6 * Math.exp(-(((x - 0.17) * 22) ** 2));
    this.halo.scale.setScalar(3.1 - 0.9 * U.uSleep.value + 0.35 * U.uSleep.value * beat + 0.6 * U.uWake.value);
    U.uHover.value += (T.hover - U.uHover.value) * k;
    U.uGaze.value += (T.gaze - U.uGaze.value) * k;
    U.uWave.value += (T.wave - U.uWave.value) * k * 0.5;
    U.uLevel.value += (level - U.uLevel.value) * (1 - Math.exp(-dt * 18));
    U.uTime.value = time;
    // rotation speed follows activity
    this.spin += dt * (0.12 + 0.5 * U.uThink.value + 0.15 * U.uSpeak.value) * (1 - 0.8 * U.uSleep.value);
    this.points.rotation.y = this.spin;
    this.points.rotation.x = Math.sin(time * 0.15) * 0.12;
    // size in px scales with viewport so it matches across desktop and headset
    U.uPixel.value = viewportHeight * pixelRatio * 0.9;
    const inv = _inv.copy(this.points.matrixWorld).invert();
    if (camera) {
      const camPos = _a.setFromMatrixPosition(camera.matrixWorld);
      U.uView.value.copy(camPos).applyMatrix4(inv).normalize();
      // gaze: is the head pointing at the sphere?
      const fwd = _b.set(0, 0, -1).transformDirection(camera.matrixWorld);
      const toS = _c.setFromMatrixPosition(this.group.matrixWorld).sub(camPos).normalize();
      T.gaze = fwd.dot(toS) > 0.985 ? 1 : 0;
    }
    const setHand = (u, h) => {
      if (!h) { u.value.w = 0; return; }
      const lp = _a.copy(h.pos).applyMatrix4(inv);
      u.value.set(lp.x, lp.y, lp.z, lp.length() < 2.2 ? h.strength ?? 1 : 0);
    };
    setHand(U.uHand0, hands[0]);
    setHand(U.uHand1, hands[1]);
    setHand(U.uPoint, pointer);
  }
}
