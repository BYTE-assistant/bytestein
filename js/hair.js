// A strand of golden light, handed to you by Paragon: it floats from his hand to just in front of you,
// hangs there shimmering, and bursts into sparks when you lean in and take it (or say “I took it”).
import * as THREE from 'three';

export class Hair {
  constructor(scene, camera) {
    this.scene = scene; this.camera = camera; this.t = 0; this.state = 'off';
    const curve = new THREE.CatmullRomCurve3([[0, -0.035, 0], [0.008, -0.015, 0.004], [-0.006, 0.005, -0.003], [0.007, 0.022, 0.002], [0.002, 0.038, 0]].map((p) => new THREE.Vector3(...p)));
    this.mat = new THREE.MeshBasicMaterial({ color: 0xffd889, transparent: true, opacity: 0, blending: THREE.AdditiveBlending, depthWrite: false, toneMapped: false });
    this.group = new THREE.Group(); this.group.visible = false; this.group.renderOrder = 8;
    this.group.add(new THREE.Mesh(new THREE.TubeGeometry(curve, 48, 0.0009, 6), this.mat));
    this.glow = new THREE.Mesh(new THREE.TubeGeometry(curve, 48, 0.0035, 8), new THREE.MeshBasicMaterial({ color: 0xffb54a, transparent: true, opacity: 0, blending: THREE.AdditiveBlending, depthWrite: false, toneMapped: false }));
    this.group.add(this.glow);
    // sparks around it, and for the burst
    const n = 160, pos = new Float32Array(n * 3); this.seed = new Float32Array(n * 3);
    for (let i = 0; i < n * 3; i++) this.seed[i] = Math.random() * 2 - 1;
    this.sparkGeo = new THREE.BufferGeometry(); this.sparkGeo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    this.sparks = new THREE.Points(this.sparkGeo, new THREE.PointsMaterial({ color: 0xffe2a0, size: 0.004, transparent: true, opacity: 0, blending: THREE.AdditiveBlending, depthWrite: false, toneMapped: false }));
    this.group.add(this.sparks);
    scene.add(this.group);
  }
  /** Float it from `from` (world) to just in front of your face. */
  give(from) {
    this.from = from.clone(); this.t = 0; this.state = 'coming'; this.group.visible = true; this.burstT = 0;
    this.group.position.copy(from);
  }
  hide() { this.state = 'off'; this.group.visible = false; }
  /** The burst when it's taken: returns true the first time. */
  take() { if (this.state !== 'here' && this.state !== 'coming') return false; this.state = 'taken'; this.burstT = 0; return true; }
  restSpot(out) { // 40 cm in front of your eyes, a little below them
    this.camera.getWorldPosition(out); const f = new THREE.Vector3(); this.camera.getWorldDirection(f); f.y = 0; f.normalize();
    return out.addScaledVector(f, 0.4).add(new THREE.Vector3(0, -0.12, 0));
  }
  update(dt) {
    if (this.state === 'off') return;
    this.t += dt;
    const spot = this.restSpot(new THREE.Vector3()), P = this.sparkGeo.attributes.position, s = this.seed;
    if (this.state === 'coming') {
      const k = Math.min(1, this.t / 2.4), e = k * k * (3 - 2 * k);
      this.group.position.lerpVectors(this.from, spot, e).y += Math.sin(e * Math.PI) * 0.15; // a gentle arc
      this.mat.opacity = Math.min(1, this.t * 2); if (k >= 1) this.state = 'here';
    } else if (this.state === 'here') {
      this.group.position.lerp(spot, 1 - Math.exp(-dt * 3)); this.group.position.y += Math.sin(this.t * 2) * 0.0015; // it waits for you, bobbing
      const head = this.camera.getWorldPosition(new THREE.Vector3());
      if (this.group.position.distanceTo(head) < 0.17) { this.take(); this.onTaken?.(); } // you leaned in and took it
    }
    this.group.rotation.y += dt * 0.8;
    if (this.state === 'taken') {
      this.burstT += dt; const b = this.burstT;
      for (let i = 0; i < P.count; i++) P.setXYZ(i, s[i * 3] * b * 0.6, s[i * 3 + 1] * b * 0.6, s[i * 3 + 2] * b * 0.6);
      this.mat.opacity = Math.max(0, 1 - b * 3); this.glow.material.opacity = this.mat.opacity * 0.5; this.sparks.material.opacity = Math.max(0, 1 - b / 1.6);
      if (b > 1.6) this.hide();
    } else {
      for (let i = 0; i < P.count; i++) { const a = this.t * (0.6 + Math.abs(s[i * 3]) * 0.8) + i; P.setXYZ(i, Math.cos(a) * 0.02 * Math.abs(s[i * 3 + 1]), s[i * 3 + 2] * 0.045, Math.sin(a) * 0.02 * Math.abs(s[i * 3 + 1])); }
      this.glow.material.opacity = (0.35 + 0.15 * Math.sin(this.t * 4)) * this.mat.opacity; this.sparks.material.opacity = 0.8 * this.mat.opacity;
    }
    P.needsUpdate = true;
  }
}
