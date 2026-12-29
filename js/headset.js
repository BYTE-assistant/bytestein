// Floating Quest 3-style headset beside the battery panel, seen in 3/4 view as in the reference.
// Built from code: off-white curved visor with an infinity mark, dark knit face cushion, white side arms with hinges,
// a grey knit halo strap and top strap, studio reflections and a soft shadow.
import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';

function roundedRect(w, h, r) {
  const s = new THREE.Shape();
  const x = -w / 2, y = -h / 2;
  s.moveTo(x + r, y);
  s.lineTo(x + w - r, y);
  s.quadraticCurveTo(x + w, y, x + w, y + r);
  s.lineTo(x + w, y + h - r);
  s.quadraticCurveTo(x + w, y + h, x + w - r, y + h);
  s.lineTo(x + r, y + h);
  s.quadraticCurveTo(x, y + h, x, y + h - r);
  s.lineTo(x, y + r);
  s.quadraticCurveTo(x, y, x + r, y);
  return s;
}

function pill(w, h) {
  const s = new THREE.Shape();
  const r = w / 2, y0 = -h / 2 + r, y1 = h / 2 - r;
  s.absarc(0, y1, r, 0, Math.PI, false);
  s.absarc(0, y0, r, Math.PI, Math.PI * 2, false);
  return s;
}

/** Bend a geometry so its sides sweep backwards like the Quest 3 visor. */
function curve(geo, k, ky = 0.18) {
  const p = geo.attributes.position;
  for (let i = 0; i < p.count; i++) p.setZ(i, p.getZ(i) - k * p.getX(i) * p.getX(i) - ky * p.getY(i) * p.getY(i));
  p.needsUpdate = true;
  return geo;
}

/** Studio reflections (three.js RoomEnvironment: soft boxes in a room) so plastic and fabric shade like a product photo. */
function studioEnv(renderer) {
  const pm = new THREE.PMREMGenerator(renderer);
  const tex = pm.fromScene(new RoomEnvironment(), 0.03).texture;
  pm.dispose();
  return tex;
}

/** Fine woven-fabric relief (procedural), used as a bump map on the face cushion and strap. */
function weave(size = 256) {
  const c = document.createElement('canvas');
  c.width = c.height = size;
  const x = c.getContext('2d');
  const img = x.createImageData(size, size);
  for (let yy = 0; yy < size; yy++) for (let xx = 0; xx < size; xx++) {
    const v = 128 + 38 * Math.sin(xx * 1.6) * Math.sin(yy * 1.6) + (Math.random() - 0.5) * 60;
    const o = (yy * size + xx) * 4;
    img.data[o] = img.data[o + 1] = img.data[o + 2] = v; img.data[o + 3] = 255;
  }
  x.putImageData(img, 0, 0);
  const t = new THREE.CanvasTexture(c);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.repeat.set(6, 3);
  return t;
}

/** Very faint surface grain so the plastic isn't perfectly smooth CG white. */
function grain(size = 128) {
  const c = document.createElement('canvas');
  c.width = c.height = size;
  const x = c.getContext('2d');
  const img = x.createImageData(size, size);
  for (let k = 0; k < size * size; k++) { const v = 128 + (Math.random() - 0.5) * 50; img.data[k * 4] = img.data[k * 4 + 1] = img.data[k * 4 + 2] = v; img.data[k * 4 + 3] = 255; }
  x.putImageData(img, 0, 0);
  const t = new THREE.CanvasTexture(c);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.repeat.set(4, 4);
  return t;
}

/** Soft round shadow texture (darkest in the middle). */
function shadowTex() {
  const c = document.createElement('canvas');
  c.width = c.height = 128;
  const x = c.getContext('2d');
  const g = x.createRadialGradient(64, 64, 0, 64, 64, 64);
  g.addColorStop(0, 'rgba(0,0,0,0.55)'); g.addColorStop(0.45, 'rgba(0,0,0,0.25)'); g.addColorStop(1, 'rgba(0,0,0,0)');
  x.fillStyle = g; x.fillRect(0, 0, 128, 128);
  return new THREE.CanvasTexture(c);
}

/**
 * The floating headset. From the front it is the user's own reference photo (cut out), so it looks exactly like it;
 * as it turns, the photo fades into a 3D model shaped and tinted to match, so it can spin a full 360 degrees.
 * Call setAngle(theta) every frame; theta = PHOTO_ANGLE is the photo's pose.
 */
export const PHOTO_ANGLE = -0.8;
export function buildHeadset(renderer) {
  const root = new THREE.Group();
  const spin = new THREE.Group();
  const model = buildHeadsetModel(renderer);
  model.rotation.y = 0; // the turn is set by setAngle
  spin.add(model);
  root.add(spin);
  const W = 1.38, H = W * 575 / 807; // the photo's proportions, sized to sit on the 3D model
  const tex = new THREE.TextureLoader().load(new URL('../assets/headset.png', import.meta.url).href);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 4;
  const photoMat = new THREE.MeshBasicMaterial({ map: tex, color: 0xf0f0f0, transparent: true, depthTest: false, depthWrite: false, toneMapped: false });
  const photo = new THREE.Mesh(new THREE.PlaneGeometry(W, H), photoMat);
  photo.position.set(PHOTO_OFFSET.x, PHOTO_OFFSET.y, 0.6);
  photo.renderOrder = 5;
  root.add(photo);
  const smooth = (a, b, x) => { const t = Math.min(1, Math.max(0, (x - a) / (b - a))); return t * t * (3 - 2 * t); };
  root.userData.photoMat = photoMat; root.userData.spin = spin; root.userData.photo = photo;
  root.userData.setAngle = (theta) => {
    spin.rotation.y = theta;
    let d = (theta - PHOTO_ANGLE) % (Math.PI * 2);
    if (d > Math.PI) d -= Math.PI * 2; if (d < -Math.PI) d += Math.PI * 2;
    const a = 1 - smooth(0.12, 0.42, Math.abs(d)); // the photo near its own angle, the model everywhere else
    photoMat.opacity = a;
    photo.visible = a > 0.01;
    spin.visible = a < 0.98;
  };
  root.userData.setAngle(PHOTO_ANGLE);
  return root;
}
const PHOTO_OFFSET = { x: -0.2, y: 0.12 };

/** The earlier 3D model built from shapes (kept for reference, no longer shown). */
export function buildHeadsetModel(renderer) {
  const root = new THREE.Group();
  const g = new THREE.Group();
  root.add(g);
  const envMap = renderer ? studioEnv(renderer) : null;

  const isDom = typeof document !== 'undefined';
  const grainMap = isDom ? grain() : null, weaveMap = isDom ? weave() : null;
  // off-white matte plastic with a light clearcoat, like the real shell (pure white looks like a cartoon)
  const white = new THREE.MeshPhysicalMaterial({ color: 0x9c9ea1, roughness: 0.55, metalness: 0, clearcoat: 0.35, clearcoatRoughness: 0.35,
    bumpMap: grainMap, bumpScale: 0.12, envMap, envMapIntensity: 0.85 });
  // dark knit face cushion and light-grey knit strap, with a soft fabric sheen
  const fabric = new THREE.MeshPhysicalMaterial({ color: 0x6a6d72, roughness: 0.95, sheen: 0.6, sheenColor: new THREE.Color(0x9a9da3), sheenRoughness: 0.8,
    bumpMap: weaveMap, bumpScale: 0.6, envMap, envMapIntensity: 0.45 });
  // light-grey front plate inside the white rim (as in the photo)
  const plateMat = new THREE.MeshPhysicalMaterial({ color: 0x8a8c90, roughness: 0.4, metalness: 0, clearcoat: 0.4, clearcoatRoughness: 0.3,
    bumpMap: grainMap, bumpScale: 0.08, envMap, envMapIntensity: 1.0 });
  // wide white straps (top strap and side straps), soft matte
  const bandMat = new THREE.MeshPhysicalMaterial({ color: 0x96989b, roughness: 0.62, clearcoat: 0.2, side: THREE.DoubleSide, envMap, envMapIntensity: 0.9 });
  const strapMat = new THREE.MeshPhysicalMaterial({ color: 0x86898d, roughness: 0.9, sheen: 0.5, sheenColor: new THREE.Color(0xffffff), sheenRoughness: 0.7,
    bumpMap: weaveMap, bumpScale: 0.5, side: THREE.DoubleSide, envMap, envMapIntensity: 0.5 });
  const gap = new THREE.MeshStandardMaterial({ color: 0x141517, roughness: 0.7, envMap, envMapIntensity: 0.3 });

  // --- visor shell: wide rounded rectangle, deep bevel, sides bent backwards
  const W = 1.0, H = 0.5, D = 0.34, BT = 0.05, BEND = 0.2;
  const shellGeo = new THREE.ExtrudeGeometry(roundedRect(W, H, 0.21), { depth: D, bevelEnabled: true, bevelThickness: BT + 0.02, bevelSize: 0.05, bevelSegments: 14, curveSegments: 40 });
  shellGeo.translate(0, 0, -D / 2);
  curve(shellGeo, BEND);
  g.add(new THREE.Mesh(shellGeo, white));
  const frontZ = (x) => D / 2 + BT + 0.02 - BEND * x * x;

  // --- infinity logo on the smooth front, as in the reference
  const lem = new THREE.Curve();
  lem.getPoint = (t, out = new THREE.Vector3()) => {
    const a = t * Math.PI * 2, d = 1 + Math.sin(a) ** 2;
    return out.set((0.11 * Math.cos(a)) / d, (0.11 * Math.sin(a) * Math.cos(a)) / d * 1.25, 0);
  };
  // the front plate: a slightly darker grey panel set inside the white rim
  const plateGeo = new THREE.ExtrudeGeometry(roundedRect(W - 0.07, H - 0.075, 0.18), { depth: 0.012, bevelEnabled: true, bevelThickness: 0.008, bevelSize: 0.012, bevelSegments: 6, curveSegments: 36 });
  curve(plateGeo, BEND, 0.18);
  const plate = new THREE.Mesh(plateGeo, plateMat);
  plate.position.set(0, -0.005, frontZ(0) - 0.012);
  g.add(plate);
  const plateZ = frontZ(0) + 0.008;
  // white infinity logo, softly lit like the photo
  const logoMat = new THREE.MeshStandardMaterial({ color: 0xffffff, emissive: 0xffffff, emissiveIntensity: 0.55, roughness: 0.35, envMap, envMapIntensity: 0.6 });
  const logoMesh = new THREE.Mesh(new THREE.TubeGeometry(lem, 160, 0.015, 12, true), logoMat);
  logoMesh.scale.setScalar(1.12);
  logoMesh.position.set(0, -0.005, plateZ + 0.004);
  g.add(logoMesh);
  // the small slot at the bottom of the front, as in the photo
  const slot = new THREE.Mesh(new RoundedBoxGeometry(0.34, 0.022, 0.02, 3, 0.009), new THREE.MeshStandardMaterial({ color: 0x8d8f93, roughness: 0.5, envMap, envMapIntensity: 0.5 }));
  slot.position.set(0, -H / 2 + 0.03, frontZ(0) + 0.0);
  g.add(slot);
  // two small sensors near the top of the front
  const dotMat = new THREE.MeshStandardMaterial({ color: 0x55585e, roughness: 0.4, envMap, envMapIntensity: 0.4 });
  for (const x of [-0.035, 0.035]) {
    const d = new THREE.Mesh(new THREE.CircleGeometry(0.011, 20), dotMat);
    d.position.set(x, H / 2 - 0.035, frontZ(x) + 0.012);
    g.add(d);
  }

  // --- face cushion (light grey fabric) behind the shell
  const faceGeo = new THREE.ExtrudeGeometry(roundedRect(0.9, 0.46, 0.19), { depth: 0.1, bevelEnabled: true, bevelThickness: 0.03, bevelSize: 0.025, bevelSegments: 6, curveSegments: 24 });
  faceGeo.translate(0, -0.01, -0.05);
  curve(faceGeo, BEND * 1.1);
  const face = new THREE.Mesh(faceGeo, fabric);
  face.position.z = -D / 2 - BT - 0.06;
  g.add(face);

  // --- dark seam between the shell and the cushion (the shadowed gap you see on the real headset)
  const seamShape = roundedRect(W + 0.07, H + 0.07, 0.2);
  seamShape.holes.push(roundedRect(W - 0.06, H - 0.06, 0.15));
  const seamGeo = new THREE.ExtrudeGeometry(seamShape, { depth: 0.03, bevelEnabled: false, curveSegments: 32 });
  curve(seamGeo, BEND);
  const seam = new THREE.Mesh(seamGeo, gap);
  seam.position.z = -D / 2 - BT - 0.02;
  g.add(seam);

  // --- white side arms running back from the visor
  for (const s of [-1, 1]) {
    const arm = new THREE.Mesh(new RoundedBoxGeometry(0.045, 0.17, 0.6, 4, 0.022), bandMat); // wide flat side strap
    arm.position.set(s * 0.5, 0.0, -0.52);
    arm.rotation.y = s * 0.06;
    g.add(arm);
    const block = new THREE.Mesh(new RoundedBoxGeometry(0.095, 0.24, 0.46, 6, 0.06), white); // the strap block on the side
    block.position.set(s * 0.525, 0.0, -0.42);
    block.rotation.y = s * 0.06;
    g.add(block);
    const mark = new THREE.Mesh(new RoundedBoxGeometry(0.01, 0.06, 0.05, 2, 0.004), plateMat); // small button on the block
    mark.position.set(s * 0.575, 0.0, -0.32);
    g.add(mark);
  }

  // --- white halo strap around the back of the head
  const strap = new THREE.Mesh(new THREE.CylinderGeometry(1, 1, 0.16, 96, 1, true), strapMat);
  strap.scale.set(0.5, 1, 0.42); // a head-sized loop behind the visor
  strap.position.set(0, 0.0, -0.84);
  g.add(strap);
  // --- top strap arching from the visor over the head to the halo
  const top = new THREE.Mesh(new THREE.CylinderGeometry(1, 1, 0.24, 72, 1, true, 0, Math.PI), bandMat);
  top.rotation.z = Math.PI / 2; // axis along x: the band arches in the y-z plane
  top.scale.set(0.58, 1, 0.5);
  top.position.set(0, 0.1, -0.5);
  g.add(top);

  // soft white neon glow around the edges, like the glow on the panels and in the reference (seen from every side)
  const glowMat = new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.22, side: THREE.BackSide, depthWrite: false, toneMapped: false });
  const glowShell = new THREE.Mesh(shellGeo, glowMat);
  glowShell.scale.set(1.035, 1.07, 1.06);
  g.add(glowShell);
  const glowTop = new THREE.Mesh(top.geometry, new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.16, side: THREE.DoubleSide, depthWrite: false, toneMapped: false }));
  glowTop.rotation.copy(top.rotation); glowTop.position.copy(top.position); glowTop.scale.set(top.scale.x * 1.03, 1.15, top.scale.z * 1.03);
  g.add(glowTop);
  // a faint halo of light behind it
  if (isDom) {
    const hc = document.createElement('canvas'); hc.width = hc.height = 128;
    const hx = hc.getContext('2d'), hg = hx.createRadialGradient(64, 64, 0, 64, 64, 64);
    hg.addColorStop(0, 'rgba(255,255,255,0.16)'); hg.addColorStop(0.5, 'rgba(255,255,255,0.06)'); hg.addColorStop(1, 'rgba(255,255,255,0)');
    hx.fillStyle = hg; hx.fillRect(0, 0, 128, 128);
    const halo = new THREE.Sprite(new THREE.SpriteMaterial({ map: new THREE.CanvasTexture(hc), transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, toneMapped: false }));
    halo.scale.set(1.9, 1.5, 1); halo.position.set(0, 0.05, -0.3); halo.renderOrder = -2;
    g.add(halo);
  }

  g.position.z = 0.45; // pivot near the visor so it floats nicely
  g.scale.setScalar(0.92);
  const body = new THREE.Group();
  root.remove(g); body.add(g); root.add(body);
  body.rotation.set(0.12, 0, 0.03);
  root.rotation.set(0, -0.75, 0);

  // soft shadow on an imaginary surface below, so it sits in the room instead of looking pasted on
  if (isDom) {
    const sh = new THREE.Mesh(new THREE.PlaneGeometry(1.7, 1.25), new THREE.MeshBasicMaterial({ map: shadowTex(), transparent: true, depthWrite: false, opacity: 0.55, toneMapped: false }));
    sh.rotation.x = -Math.PI / 2;
    sh.position.set(0, -0.55, -0.15);
    sh.renderOrder = -1;
    root.add(sh);
  }
  return root;
}
