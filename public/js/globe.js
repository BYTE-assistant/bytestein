// Small rotating 3D globe inside the Location panel, clipped to the panel's rectangle like the reference.
import * as THREE from 'three';

async function landTexture(light) {
  const rings = await (await fetch('vendor/geo/land.json')).json();
  const W = 2048, H = 1024;
  const c = document.createElement('canvas');
  c.width = W; c.height = H;
  const g = c.getContext('2d');
  g.fillStyle = light ? 'rgba(120,128,140,0.55)' : 'rgba(22,24,28,0.62)';
  g.fillRect(0, 0, W, H);
  // graticule
  g.strokeStyle = light ? 'rgba(255,255,255,0.35)' : 'rgba(255,255,255,0.10)';
  g.lineWidth = 1.2;
  for (let lon = -180; lon <= 180; lon += 15) { const x = ((lon + 180) / 360) * W; g.beginPath(); g.moveTo(x, 0); g.lineTo(x, H); g.stroke(); }
  for (let lat = -75; lat <= 75; lat += 15) { const y = ((90 - lat) / 180) * H; g.beginPath(); g.moveTo(0, y); g.lineTo(W, y); g.stroke(); }
  g.fillStyle = light ? 'rgba(250,251,253,0.95)' : 'rgba(150,156,166,0.92)';
  g.strokeStyle = light ? 'rgba(90,96,108,0.6)' : 'rgba(255,255,255,0.55)';
  g.lineWidth = 1.5;
  for (const ring of rings) {
    g.beginPath();
    ring.forEach(([lon, lat], i) => { const x = ((lon + 180) / 360) * W, y = ((90 - lat) / 180) * H; i ? g.lineTo(x, y) : g.moveTo(x, y); });
    g.closePath();
    g.fill();
    g.stroke();
  }
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 8;
  return t;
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
    this.material = new THREE.MeshStandardMaterial({ toneMapped: false, color: 0xffffff, roughness: 0.75, metalness: 0.05, transparent: true, opacity: 0.95,
      clippingPlanes: this.clipPlanes, emissive: 0x15171b, emissiveIntensity: 0.5 });
    this.sphere = new THREE.Mesh(new THREE.SphereGeometry(1, 96, 64), this.material);
    this.earth.add(this.sphere);
    // rim glow
    this.rim = new THREE.Mesh(new THREE.SphereGeometry(1.02, 64, 48), new THREE.ShaderMaterial({
      uniforms: { uColor: { value: new THREE.Color('#ffffff') } }, transparent: true, depthWrite: false, clipping: true, clippingPlanes: this.clipPlanes,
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
    const ringGeo = new THREE.TorusGeometry(1.45, 0.006, 6, 160);
    this.ring = new THREE.Mesh(ringGeo, new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.6, clippingPlanes: this.clipPlanes }));
    this.ring.rotation.set(Math.PI / 2.25, 0.15, -0.25);
    this.group.add(this.ring);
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
    this.speed = (Math.PI * 2) / 80; // one revolution every 80 s
  }

  async setTheme(name) {
    const light = name === 'light';
    if (this.lightTheme === light) return;
    this.lightTheme = light;
    const t = await landTexture(light);
    this.material.map?.dispose();
    this.material.map = t;
    this.material.emissive.set(light ? 0x8a919c : 0x15171b);
    this.material.needsUpdate = true;
    this.rim.material.uniforms.uColor.value.set(light ? '#ffffff' : '#dfe6f0');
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

  update(dt, time) {
    this.earth.rotation.y += this.speed * dt;
    const s = 1 + ((time * 0.8) % 1) * 1.6;
    this.pulse.scale.setScalar(s);
    this.pulse.material.opacity = 1 - ((time * 0.8) % 1);
  }
}
