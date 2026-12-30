// A real 3D body from one photo, on the headset: MediaPipe finds the person's pose (33 joints, in metres, in 3D),
// a body is built around that skeleton (head, neck, torso, arms, hands, legs, feet: rounded shapes with human
// proportions), and its surface is covered in dots coloured from the photo: the front from the picture itself
// (face, clothes), the back and sides from the same colours, blurred (hair for the back of the head).
// Joints the photo doesn't show (legs cut off at the knee, a hidden hand) are filled in standing naturally.
import * as THREE from 'three';

let pose = null;
async function landmarker() {
  if (!pose) pose = (async () => {
    const base = new URL('../vendor/mediapipe/', import.meta.url).href;
    const { FilesetResolver, PoseLandmarker } = await import(base + 'vision_bundle.mjs');
    const files = await FilesetResolver.forVisionTasks(base + 'wasm');
    return PoseLandmarker.createFromOptions(files, { baseOptions: { modelAssetPath: base + 'pose_landmarker_lite.task', delegate: 'CPU' }, runningMode: 'IMAGE', numPoses: 1 });
  })().catch((e) => { pose = null; throw e; });
  return pose;
}

/** The pose in a picture: { img: [{x, y, v}] (0-1 picture coordinates), world: [Vector3] (metres, y up, +z towards the camera) } or null. */
export async function detectPose(canvas) {
  const lm = await landmarker();
  const r = lm.detect(canvas);
  const a = r.landmarks?.[0], w = r.worldLandmarks?.[0];
  r.close?.();
  if (!a || !w) return null;
  return { img: a.map((p) => ({ x: p.x, y: p.y, v: p.visibility ?? 1 })), world: w.map((p) => new THREE.Vector3(p.x, -p.y, -p.z)) };
}

// joint numbers (MediaPipe Pose)
const J = { nose: 0, lEye: 2, rEye: 5, lEar: 7, rEar: 8, lSh: 11, rSh: 12, lEl: 13, rEl: 14, lWr: 15, rWr: 16, lIdx: 19, rIdx: 20, lHip: 23, rHip: 24, lKn: 25, rKn: 26, lAn: 27, rAn: 28, lToe: 31, rToe: 32 };

/**
 * Dots over a whole 3D body. cut: { canvas, mask, W, H } from the cut-out; p: detectPose's answer.
 * Returns { pos, col } (Float32Arrays), standing on y = 0, facing +z, in metres.
 */
export function bodyDots(cut, p, budget = 24000) {
  const { canvas, mask, W, H } = cut;
  const px = canvas.getContext('2d', { willReadFrequently: true }).getImageData(0, 0, W, H).data;
  // a blurred copy: colours without detail, for the back and the sides
  const bw = Math.max(8, Math.round(W / 12)), bh = Math.max(8, Math.round(H / 12));
  const bc = document.createElement('canvas'); bc.width = bw; bc.height = bh;
  const bx = bc.getContext('2d', { willReadFrequently: true }); bx.filter = 'blur(1.5px)'; bx.drawImage(canvas, 0, 0, bw, bh);
  const blur = bx.getImageData(0, 0, bw, bh).data;

  const seen = (i) => p.img[i].v > 0.5 && p.img[i].y < 0.98 && p.img[i].y > 0.01 && p.img[i].x > 0.01 && p.img[i].x < 0.99;
  const w = p.world.map((v) => v.clone());
  // fill in what the picture doesn't show, standing straight
  const down = (from, len, side = 0) => from.clone().add(new THREE.Vector3(side, -len, 0));
  for (const [hip, kn, an, toe] of [[J.lHip, J.lKn, J.lAn, J.lToe], [J.rHip, J.rKn, J.rAn, J.rToe]]) {
    if (!seen(kn)) w[kn] = down(w[hip], 0.44);
    if (!seen(an)) w[an] = down(w[kn], 0.42);
    if (!seen(toe)) w[toe] = w[an].clone().add(new THREE.Vector3(0, -0.06, 0.17));
  }
  for (const [sh, el, wr, idx, s] of [[J.lSh, J.lEl, J.lWr, J.lIdx, 1], [J.rSh, J.rEl, J.rWr, J.rIdx, -1]]) {
    if (!seen(el)) w[el] = down(w[sh], 0.29, s * 0.04);
    if (!seen(wr)) w[wr] = down(w[el], 0.26, s * 0.01);
    if (!seen(idx)) w[idx] = down(w[wr], 0.16);
  }

  // picture ↔ body: a flat (affine) camera fitted on the joints the picture shows well
  const fit = (() => {
    const rows = [];
    for (let i = 0; i < 33; i++) if (seen(i)) rows.push([w[i].x, w[i].y, p.img[i].x * W, p.img[i].y * H]);
    if (rows.length < 4) return null;
    const solve = (k) => { // least squares: [X Y 1]·abc = target
      let A = [[0, 0, 0], [0, 0, 0], [0, 0, 0]], b = [0, 0, 0];
      for (const r of rows) { const v = [r[0], r[1], 1]; for (let i = 0; i < 3; i++) { b[i] += v[i] * r[k]; for (let j = 0; j < 3; j++) A[i][j] += v[i] * v[j]; } }
      const m = new THREE.Matrix3().set(...A[0], ...A[1], ...A[2]).invert(), e = m.elements; // column-major
      return [0, 1, 2].map((i) => e[i] * b[0] + e[i + 3] * b[1] + e[i + 6] * b[2]);
    };
    return { u: solve(2), v: solve(3) };
  })();

  // colours: where the picture shows the person (the face, clothes), else nearby/blurred, else a sensible default
  const inMask = (x, y) => x >= 0 && y >= 0 && x < W && y < H && mask[y * W + x];
  const lowRow = (() => { let r = 0; for (let y = H - 1; y >= 0 && !r; y--) for (let x = 0; x < W; x += 2) if (mask[y * W + x]) { r = y; break; } return r; })();
  const sample = (X, Y, front, part) => {
    if (!fit) return [0.8, 0.75, 0.7];
    let u = Math.round(fit.u[0] * X + fit.u[1] * Y + fit.u[2]), v = Math.round(fit.v[0] * X + fit.v[1] * Y + fit.v[2]);
    if (part === 'headBack') { v = Math.max(0, v - Math.round(H * 0.04)); } // the back of the head: the hair's colour
    if (v > lowRow) { // below what the picture shows (cut off): the clothes at the bottom of the picture, darker towards the feet
      if (part === 'foot') return [0.12, 0.12, 0.13];
      v = Math.max(0, lowRow - 3);
    }
    u = Math.max(0, Math.min(W - 1, u)); v = Math.max(0, Math.min(H - 1, v));
    if (front && inMask(u, v)) { const o = (v * W + u) * 4; return [px[o] / 255, px[o + 1] / 255, px[o + 2] / 255]; }
    const o = ((Math.min(bh - 1, Math.floor(v / H * bh)) * bw) + Math.min(bw - 1, Math.floor(u / W * bw))) * 4;
    const k = front ? 1 : 0.8;
    return [blur[o] / 255 * k, blur[o + 1] / 255 * k, blur[o + 2] / 255 * k];
  };

  const pos = [], col = [];
  const _n = new THREE.Vector3(), _q = new THREE.Vector3(), up = new THREE.Vector3(0, 1, 0);
  const put = (pt, normal, part) => { pos.push(pt.x, pt.y, pt.z); col.push(...sample(pt.x, pt.y, normal.z > -0.05, normal.z < 0 && part === 'head' ? 'headBack' : part)); };
  // a tapered limb (capsule) from a to b, radius ra → rb
  const limb = (a, b, ra, rb, n, part) => {
    const axis = _q.copy(b).sub(a), L = axis.length(); if (L < 1e-4) return;
    const d = axis.clone().normalize(), e1 = new THREE.Vector3().crossVectors(d, Math.abs(d.y) > 0.9 ? new THREE.Vector3(1, 0, 0) : up).normalize(), e2 = new THREE.Vector3().crossVectors(d, e1);
    for (let i = 0; i < n; i++) {
      const t = Math.random() * 1.16 - 0.08, th = Math.random() * Math.PI * 2;
      const tc = Math.max(0, Math.min(1, t)), r0 = ra + (rb - ra) * tc, end = t < 0 ? -t / 0.08 : t > 1 ? (t - 1) / 0.08 : 0; // rounded ends
      const r = r0 * Math.sqrt(Math.max(0, 1 - end * end));
      _n.copy(e1).multiplyScalar(Math.cos(th)).addScaledVector(e2, Math.sin(th));
      const pt = a.clone().addScaledVector(d, t * L).addScaledVector(_n, r);
      put(pt, _n.clone().addScaledVector(d, t < 0 ? -end : t > 1 ? end : 0).normalize(), part);
    }
  };
  const ellipsoid = (c, rx, ry, rz, n, part, frame = null) => {
    for (let i = 0; i < n; i++) {
      const z = Math.random() * 2 - 1, th = Math.random() * Math.PI * 2, s = Math.sqrt(1 - z * z);
      let nl = new THREE.Vector3(s * Math.cos(th), z, s * Math.sin(th));
      let off = new THREE.Vector3(nl.x * rx, nl.y * ry, nl.z * rz);
      if (frame) { off.applyMatrix3(frame); nl.applyMatrix3(frame); }
      put(c.clone().add(off), nl.normalize(), part);
    }
  };

  // the body's own frame: right, up and forward
  const mid = (i, j) => w[i].clone().add(w[j]).multiplyScalar(0.5);
  const shM = mid(J.lSh, J.rSh), hipM = mid(J.lHip, J.rHip);
  const upT = shM.clone().sub(hipM).normalize();
  const right = w[J.rSh].clone().sub(w[J.lSh]).add(w[J.rHip].clone().sub(w[J.lHip])).normalize();
  const fwd = new THREE.Vector3().crossVectors(upT, right).normalize().multiplyScalar(Math.sign(new THREE.Vector3().crossVectors(upT, right).z || 1)); // towards the camera
  const rightT = new THREE.Vector3().crossVectors(fwd, upT).normalize();
  const shW = w[J.lSh].distanceTo(w[J.rSh]), hipW = w[J.lHip].distanceTo(w[J.rHip]);
  const torsoL = shM.distanceTo(hipM);

  // how many dots each piece gets: by its surface area
  const area = { torso: 0.62, head: 0.15, neck: 0.03, upperArm: 0.06, foreArm: 0.045, hand: 0.02, thigh: 0.13, calf: 0.08, foot: 0.03 };
  const total = Object.entries(area).reduce((s, [k, a]) => s + a * (['upperArm', 'foreArm', 'hand', 'thigh', 'calf', 'foot'].includes(k) ? 2 : 1), 0);
  const N = (k) => Math.round(budget * area[k] / total);

  // torso: elliptical slices from the hips to the shoulders
  const slices = [[-0.06, hipW * 1.55, 0.21], [0.0, hipW * 1.6, 0.22], [0.25, hipW * 1.42, 0.2], [0.45, hipW * 1.3, 0.19], [0.7, shW * 1.0, 0.23], [0.88, shW * 1.08, 0.22], [1.0, shW * 1.12, 0.17], [1.06, shW * 0.55, 0.12]];
  for (let i = 0; i < N('torso'); i++) {
    const t = slices[0][0] + Math.random() * (slices.at(-1)[0] - slices[0][0]);
    let k = 0; while (k < slices.length - 2 && slices[k + 1][0] < t) k++;
    const [t0, w0, d0] = slices[k], [t1, w1, d1] = slices[k + 1], f = (t - t0) / (t1 - t0);
    const sw = (w0 + (w1 - w0) * f) / 2, sd = (d0 + (d1 - d0) * f) / 2, th = Math.random() * Math.PI * 2;
    const c = hipM.clone().addScaledVector(upT, t * torsoL);
    const nl = rightT.clone().multiplyScalar(Math.cos(th) / sw).addScaledVector(fwd, Math.sin(th) / sd).normalize();
    put(c.addScaledVector(rightT, Math.cos(th) * sw).addScaledVector(fwd, Math.sin(th) * sd), nl, 'torso');
  }
  // neck and head
  const earM = mid(J.lEar, J.rEar), headW = Math.max(0.13, w[J.lEar].distanceTo(w[J.rEar]) * 1.05);
  const headC = earM.clone().addScaledVector(upT, 0.03).addScaledVector(fwd, 0.01);
  limb(shM.clone().addScaledVector(upT, 0.02), headC.clone().addScaledVector(upT, -0.09), 0.055, 0.05, N('neck'), 'neck');
  const frame = new THREE.Matrix3().set(rightT.x, upT.x, fwd.x, rightT.y, upT.y, fwd.y, rightT.z, upT.z, fwd.z);
  ellipsoid(headC, headW / 2, 0.118, 0.1, N('head'), 'head', frame);
  // arms, hands, legs, feet
  for (const [sh, el, wr, idx] of [[J.lSh, J.lEl, J.lWr, J.lIdx], [J.rSh, J.rEl, J.rWr, J.rIdx]]) {
    const s0 = w[sh].clone().addScaledVector(upT, -0.03);
    limb(s0, w[el], 0.052, 0.042, N('upperArm'), 'arm');
    limb(w[el], w[wr], 0.042, 0.03, N('foreArm'), 'arm');
    limb(w[wr], w[idx].clone().sub(w[wr]).multiplyScalar(1.1).add(w[wr]), 0.035, 0.025, N('hand'), 'hand');
  }
  for (const [hip, kn, an, toe] of [[J.lHip, J.lKn, J.lAn, J.lToe], [J.rHip, J.rKn, J.rAn, J.rToe]]) {
    limb(w[hip].clone().addScaledVector(upT, 0.03), w[kn], 0.085, 0.058, N('thigh'), 'leg');
    limb(w[kn], w[an], 0.055, 0.04, N('calf'), 'leg');
    limb(w[an].clone().addScaledVector(upT, -0.03), w[toe], 0.045, 0.035, N('foot'), 'foot');
  }
  // stand it on the floor
  let minY = Infinity; for (let i = 1; i < pos.length; i += 3) minY = Math.min(minY, pos[i]);
  for (let i = 1; i < pos.length; i += 3) pos[i] -= minY;
  return { pos: new Float32Array(pos), col: new Float32Array(col) };
}
