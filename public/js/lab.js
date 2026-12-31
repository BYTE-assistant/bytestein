// The electronics lab: a holographic bench with a breadboard, Arduino boards, parts and jumper wires, all at their
// real sizes (shown magnified; say "life size" for 1:1), wired exactly as the circuit in circuit.js says. Readings and
// warnings come from the simulator; LEDs glow with the current the simulator finds, and dots run along the wires at a
// speed that follows the current. Grab a part to move it to other holes; grab the board to move the whole bench.
import * as THREE from 'three';
import { placement, placementXR, roundRectPath, text } from './glass.js';
import * as C from './circuit.js';

const SAVE = 'bytestein.labs';
const ROWS_AE = 'abcde', ROWS_FJ = 'fghij';
const PITCH = 2.54, TOP = 8.5; // breadboard hole pitch and height, mm

/** Where a breadboard hole is, in the board's own millimetres (x along the columns, z towards you). */
function holeXZ(board, h) {
  const cols = C.BOARDS[board].cols, x = (h.col - (cols + 1) / 2) * PITCH;
  if (h.row.length > 1) return [x, { 'T-': -22.1, 'T+': -19.6, 'B+': 19.6, 'B-': 22.1 }[h.row]];
  const i = 'abcdefghij'.indexOf(h.row);
  return [x, i < 5 ? -3.81 - (4 - i) * PITCH : 3.81 + (i - 5) * PITCH];
}
/** Pins on a board, in the board's own millimetres: [x, z] for each pin name. The Uno follows the R3 header layout. */
function pinLayout(type) {
  const B = C.BOARDS_MCU[type], [W, , D] = B.size, out = {};
  if (type === 'uno') {
    const ix = (inch) => (inch - 1.35) * 25.4, zTop = -24.1, zBot = 24.1;
    for (let i = 0; i < 8; i++) out['D' + i] = [ix(2.6 - i * 0.1), zTop];
    for (let i = 8; i < 14; i++) out['D' + i] = [ix(1.74 - (i - 8) * 0.1), zTop];
    out.GND_T = [ix(1.14), zTop]; out.AREF = [ix(1.04), zTop];
    ['NC', 'IOREF', 'RESET', '3V3', '5V', 'GND', 'GND_B', 'VIN'].forEach((p, i) => { out[p] = [ix(1.04 + i * 0.1), zBot]; });
    for (let i = 0; i < 6; i++) out['A' + i] = [ix(1.94 + i * 0.1), zBot];
    return out;
  }
  const pins = C.mcuPins(type), top = pins.filter((p) => p[0] === 'D'), bot = pins.filter((p) => p[0] !== 'D');
  const row = (list, z) => { const n = list.length, step = Math.min(PITCH, (W - 6) / Math.max(1, n - 1)); list.forEach((p, i) => { out[p] = [(i - (n - 1) / 2) * step, z]; }); };
  row(top, -D / 2 + 2.6); row(bot, D / 2 - 2.6);
  return out;
}

function canvasTex(w, h, draw) {
  const cv = document.createElement('canvas'); cv.width = w; cv.height = h;
  draw(cv.getContext('2d'), w, h);
  const t = new THREE.CanvasTexture(cv); t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 4;
  return t;
}
const BAND_HEX = { black: '#111', brown: '#7a3d12', red: '#d81e1e', orange: '#f07d10', yellow: '#f2d21a', green: '#1d9b3a', blue: '#1f5fd8', violet: '#8a3cd8', grey: '#8c8c8c', white: '#f4f4f4', gold: '#c9a23a' };
const WIRE_HEX = { red: '#e8322e', black: '#1c1c1c', yellow: '#f2c81a', green: '#27b24a', blue: '#2a6fe0', orange: '#f07d10', white: '#eeeeee', purple: '#8e4fd8', grey: '#9a9a9a' };
const PALETTE = ['yellow', 'green', 'blue', 'orange', 'white', 'purple'];
const mat = (color, o = {}) => new THREE.MeshStandardMaterial({ color, roughness: 0.55, metalness: 0.1, ...o });

class Lab {
  constructor(mgr, ws) {
    this.mgr = mgr; this.ws = ws;
    this.root = new THREE.Group(); this.root.name = 'lab';
    this.tilt = new THREE.Group(); this.root.add(this.tilt);
    this.content = new THREE.Group(); this.tilt.add(this.content);
    this.tilt.rotation.x = 0.55; // the bench leans towards you, like a drafting table
    this.mag = 2.5; this.selected = null; this.flows = []; this.leds = []; this.picks = []; this.t = 0;
    this.status = new THREE.Mesh(new THREE.PlaneGeometry(1, 1), new THREE.MeshBasicMaterial({ transparent: true, depthWrite: false, toneMapped: false }));
    this.root.add(this.status);
    this.refresh();
  }
  get scale() { return this.mag * 0.001; }
  setMag(m) { this.mag = m; this.content.scale.setScalar(this.scale); this.placeStatus(); }

  refresh() { this.result = C.analyse(this.ws); this.build(); this.drawStatus(); this.mgr.save(); }

  // ------------------------------------------------------------ building the bench
  build() {
    const g = this.content;
    g.traverse((o) => { if (o !== g) { o.geometry?.dispose(); if (o.material) (Array.isArray(o.material) ? o.material : [o.material]).forEach((m) => { m.map?.dispose(); m.dispose(); }); } });
    g.clear(); this.flows = []; this.leds = []; this.picks = []; this.groups = {}; this.spins = [];
    g.scale.setScalar(this.scale);
    const ws = this.ws, B = C.BOARDS[ws.board], [BW, BH, BD] = B.size;
    // the breadboard: white plastic with its holes, rails and numbers printed on a texture
    const px = 12.4, tex = canvasTex(Math.round(BW * px), Math.round(BD * px), (c, w, h) => {
      c.fillStyle = '#eef1f3'; c.fillRect(0, 0, w, h);
      const P = (x, z) => [(x + BW / 2) * px, (z + BD / 2) * px];
      c.fillStyle = '#d5dbdf'; const [, ty] = P(0, -1.2); c.fillRect(0, ty, w, 2.4 * px); // the middle gap
      for (const [row, col] of [['T+', '#d8262b'], ['B+', '#d8262b'], ['T-', '#2550c8'], ['B-', '#2550c8']]) {
        const [, z] = holeXZ(ws.board, { row, col: 1 }), off = row.endsWith('+') === row.startsWith('T') ? 1.9 : -1.9;
        const [, y] = P(0, z + (row.startsWith('T') ? -1.9 : 1.9) * (row.endsWith('-') ? 1 : -1) * (row.startsWith('T') ? 1 : -1));
        c.fillStyle = col; c.fillRect(px * 3, y - 1.2, w - px * 6, 2.4); void off;
        c.font = `700 ${px * 2.2}px Inter, sans-serif`; c.textAlign = 'center'; c.textBaseline = 'middle';
        const [, yy] = P(0, z); c.fillText(row.endsWith('+') ? '+' : '−', px * 2, yy); c.fillText(row.endsWith('+') ? '+' : '−', w - px * 2, yy);
      }
      c.fillStyle = '#2b2f33';
      const hole = (x, z) => { const [a, b] = P(x, z); c.fillRect(a - 0.55 * px, b - 0.55 * px, 1.1 * px, 1.1 * px); };
      for (let col = 1; col <= B.cols; col++) {
        for (const r of 'abcdefghij') { const [x, z] = holeXZ(ws.board, { row: r, col }); hole(x, z); }
        if (col % 6) for (const r of ['T+', 'T-', 'B+', 'B-']) { const [x, z] = holeXZ(ws.board, { row: r, col }); hole(x, z); }
      }
      c.fillStyle = '#6b7378'; c.font = `500 ${px * 1.55}px Inter, sans-serif`; c.textAlign = 'center'; c.textBaseline = 'middle';
      for (let col = 1; col <= B.cols; col++) if (col === 1 || col % 5 === 0) {
        const [x] = holeXZ(ws.board, { row: 'a', col }); const [a] = P(x, 0);
        c.fillText(String(col), a, P(0, -16.3)[1]); c.fillText(String(col), a, P(0, 16.3)[1]);
      }
      for (const r of 'abcdefghij') { const [, z] = holeXZ(ws.board, { row: r, col: 1 }); const [, b] = P(0, z); c.fillText(r, px * 1.3, b); c.fillText(r, w - px * 1.3, b); }
    });
    const boardMats = [mat('#e4e8ea'), mat('#e4e8ea'), mat('#ffffff', { map: tex, roughness: 0.7 }), mat('#d0d5d8'), mat('#e4e8ea'), mat('#e4e8ea')];
    const board = new THREE.Mesh(new THREE.BoxGeometry(BW, BH, BD), boardMats); board.position.y = BH / 2;
    board.userData.lab = { lab: this, board: true }; g.add(board); this.picks.push(board);
    this.boardMesh = board;
    const edge = new THREE.LineSegments(new THREE.EdgesGeometry(board.geometry), new THREE.LineBasicMaterial({ color: 0x8fe4f7, transparent: true, opacity: 0.55 }));
    edge.position.copy(board.position); g.add(edge);

    // boards, batteries and parts
    let leftX = -BW / 2 - 12, rightX = BW / 2 + 12;
    this.pinPos = {};
    for (const c of ws.comps) {
      if (c.type in C.BOARDS_MCU) { const w = C.BOARDS_MCU[c.type].size[0]; this.addMcu(c, leftX - w / 2, 0); leftX -= w + 12; }
      else if (c.type === 'battery') { const w = c.volts === 9 ? 26.5 : (c.volts / 1.5) * 15 + 3; this.addBattery(c, rightX + w / 2, 0); rightX += w + 12; }
      else if (c.type === 'supply') { this.addSupply(c, rightX + 36, 0); rightX += 84; }
      else if (c.type === 'solar') { this.addSolar(c, rightX + 33, 0); rightX += 78; }
    }
    for (const c of ws.comps) if (c.legs) this.addPart(c);
    // wires
    ws.wires.forEach((w, i) => this.addWire(w, i));
    this.highlight();
  }
  pointXYZ(p) {
    if (p.includes('.')) return this.pinPos[p] ? this.pinPos[p].clone() : new THREE.Vector3();
    const [x, z] = holeXZ(this.ws.board, C.parseHole(p, this.ws.board));
    return new THREE.Vector3(x, TOP, z);
  }
  group(c) { const grp = new THREE.Group(); grp.userData.lab = { lab: this, id: c.id }; this.content.add(grp); this.groups[c.id] = grp; return grp; }
  pick(m, id) { m.userData.lab = { lab: this, id }; this.picks.push(m); return m; }
  label(grp, str, pos, w = 14) {
    const t = canvasTex(256, 72, (c) => { roundRectPath(c, 2, 2, 252, 68, 22); c.fillStyle = 'rgba(8,18,26,0.78)'; c.fill(); c.strokeStyle = 'rgba(143,228,247,0.85)'; c.lineWidth = 3; c.stroke(); text(c, str, 128, 48, { size: 34, weight: 600, color: '#eaf6fb', align: 'center', maxWidth: 236 }); });
    const s = new THREE.Sprite(new THREE.SpriteMaterial({ map: t, depthTest: false, transparent: true })); s.scale.set(w, w * 72 / 256, 1); s.position.copy(pos); s.renderOrder = 5; grp.add(s);
  }
  leg(grp, a, b, r = 0.3, colour = '#c8ccd0') {
    const d = b.clone().sub(a), len = d.length(); if (len < 0.01) return;
    const m = new THREE.Mesh(new THREE.CylinderGeometry(r, r, len, 6), mat(colour, { metalness: 0.8, roughness: 0.3 }));
    m.position.copy(a).add(b).multiplyScalar(0.5); m.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), d.normalize()); grp.add(m);
  }

  addMcu(c, x, z) {
    const B = C.BOARDS_MCU[c.type], [W, H, D] = B.size, grp = this.group(c); grp.position.set(x, 0, z);
    const pins = pinLayout(c.type), pcbCol = c.type === 'pi' ? '#1c7a3a' : c.type === 'esp32' ? '#1d1d22' : '#0f6e78';
    const top = canvasTex(1024, Math.round(1024 * D / W), (g, w, h) => {
      g.fillStyle = pcbCol; g.fillRect(0, 0, w, h);
      const k = w / W, P = ([px, pz]) => [(px + W / 2) * k, (pz + D / 2) * k];
      g.strokeStyle = 'rgba(255,255,255,0.18)'; g.lineWidth = 2; for (let i = 0; i < 26; i++) { g.beginPath(); g.moveTo(w * 0.25 + i * 14, h * 0.3); g.lineTo(w * 0.45 + i * 10, h * 0.7); g.stroke(); }
      g.fillStyle = '#f2f6f7'; g.textAlign = 'center'; g.font = `700 ${k * 4.2}px Inter, sans-serif`;
      g.fillText(B.name.toUpperCase(), w * 0.56, h * 0.55);
      g.font = `600 ${k * 1.25}px Inter, sans-serif`;
      for (const [p, xy] of Object.entries(pins)) { if (p === 'NC') continue; const [a, b] = P(xy); g.fillText(p.replace(/_[TB]$/, ''), a, b + (xy[1] < 0 ? k * 3.8 : -k * 2.6)); }
      if (pins.D0 && c.type === 'uno') { g.font = `600 ${k * 1.8}px Inter, sans-serif`; g.fillText('DIGITAL (PWM ~)', P([10, -18])[0], P([0, -18])[1]); g.fillText('POWER', P([-8, 18])[0], P([0, 19])[1]); g.fillText('ANALOG IN', P([22, 18])[0], P([0, 19])[1]); }
    });
    const pcb = this.pick(new THREE.Mesh(new THREE.BoxGeometry(W, H, D), [mat(pcbCol), mat(pcbCol), mat('#fff', { map: top }), mat(pcbCol), mat(pcbCol), mat(pcbCol)]), c.id);
    pcb.position.y = H / 2; grp.add(pcb);
    // headers: black strips with a pin in each
    const hdr = mat('#17191c'), pinM = mat('#d9b44a', { metalness: 0.9, roughness: 0.3 });
    for (const [p, [px, pz]] of Object.entries(pins)) {
      const h = new THREE.Mesh(new THREE.BoxGeometry(2.54, 8.5, 2.54), hdr); h.position.set(px, H + 4.25, pz); grp.add(h);
      const hole = new THREE.Mesh(new THREE.BoxGeometry(1, 0.2, 1), pinM); hole.position.set(px, H + 8.55, pz); grp.add(hole);
      const name = p.replace(/_[TB]$/, '');
      if (!this.pinPos[`${c.id}.${name}`]) this.pinPos[`${c.id}.${name}`] = new THREE.Vector3(x + px, H + 8.5, z + pz);
    }
    if (c.type === 'uno') {
      const usb = new THREE.Mesh(new THREE.BoxGeometry(16, 11, 12), mat('#c7ccd1', { metalness: 0.85, roughness: 0.25 })); usb.position.set(-W / 2 + 6, H + 5.5, -D / 2 + 15); grp.add(usb);
      const dc = new THREE.Mesh(new THREE.BoxGeometry(14, 11, 9), mat('#141414')); dc.position.set(-W / 2 + 5, H + 5.5, D / 2 - 9); grp.add(dc);
      const chip = new THREE.Mesh(new THREE.BoxGeometry(35.6, 3.5, 7.6), mat('#1b1b1e')); chip.position.set(9, H + 3.2, 13); grp.add(chip);
      const sock = new THREE.Mesh(new THREE.BoxGeometry(37, 1.4, 10), mat('#2a2a2a')); sock.position.set(9, H + 0.8, 13); grp.add(sock);
    }
    // power LED, and the "L" LED wired to D13 on the Uno
    const on = new THREE.Mesh(new THREE.BoxGeometry(1.6, 0.8, 0.8), new THREE.MeshBasicMaterial({ color: 0x3aff6a })); on.position.set(W / 2 - 18, H + 0.4, -D / 2 + 30); grp.add(on);
    if (c.type === 'uno') { const l = new THREE.Mesh(new THREE.BoxGeometry(1.6, 0.8, 0.8), new THREE.MeshBasicMaterial({ color: 0x331100 })); l.position.set(-4, H + 0.4, -D / 2 + 10); grp.add(l); this.leds.push({ builtin: true, mesh: l, mcu: c, pin: 'D13' }); }
    this.label(grp, c.id, new THREE.Vector3(0, 22, 0), 18);
  }
  addBattery(c, x, z) {
    const grp = this.group(c); grp.position.set(x, 0, z);
    if (c.volts === 9) {
      const body = this.pick(new THREE.Mesh(new THREE.BoxGeometry(26.5, 17.5, 48.5), [mat('#1e1f22'), mat('#1e1f22'), mat('#26282c'), mat('#1e1f22'), mat('#d8a51e'), mat('#1e1f22')]), c.id); body.position.y = 8.75; grp.add(body);
      const plus = new THREE.Mesh(new THREE.CylinderGeometry(2.8, 2.8, 3, 16), mat('#cfd3d6', { metalness: 0.9, roughness: 0.25 })); plus.position.set(-6.35, 18.5, -18); grp.add(plus);
      const minus = new THREE.Mesh(new THREE.CylinderGeometry(4, 4, 3, 6), mat('#cfd3d6', { metalness: 0.9, roughness: 0.25 })); minus.position.set(6.35, 18.5, -18); grp.add(minus);
      this.pinPos[`${c.id}.+`] = new THREE.Vector3(x - 6.35, 20, z - 18); this.pinPos[`${c.id}.-`] = new THREE.Vector3(x + 6.35, 20, z - 18);
    } else {
      const n = Math.round(c.volts / 1.5), w = n * 15 + 3;
      const box = this.pick(new THREE.Mesh(new THREE.BoxGeometry(w, 16, 57), mat('#1b1b1d')), c.id); box.position.y = 8; grp.add(box);
      for (let i = 0; i < n; i++) { const cell = new THREE.Mesh(new THREE.CylinderGeometry(7.25, 7.25, 50.5, 20), mat(i % 2 ? '#d3a31a' : '#2a2a2a', { metalness: 0.4 })); cell.rotation.x = Math.PI / 2; cell.position.set(-w / 2 + 9 + i * 15, 15, 0); grp.add(cell); }
      this.pinPos[`${c.id}.+`] = new THREE.Vector3(x - 3, 16, z - 28.5); this.pinPos[`${c.id}.-`] = new THREE.Vector3(x + 3, 16, z - 28.5);
    }
    this.label(grp, `${c.id} ${c.volts} V`, new THREE.Vector3(0, 30, 0), 20);
  }
  addPart(c) {
    const grp = this.group(c), H = c.legs.map((l) => this.pointXYZ(l)), R = this.result.on.comps[c.id] || {};
    const mid = H.reduce((a, b) => a.add(b), new THREE.Vector3()).multiplyScalar(1 / H.length);
    const along = H.length > 1 ? H[H.length - 1].clone().sub(H[0]) : new THREE.Vector3(1, 0, 0); along.y = 0;
    const span = along.length(); along.normalize();
    const ins = (p) => p.clone().setY(TOP - 1.5); // the leg goes into the hole
    const lying = (len, dia, y, material, extra) => { // a body lying between the legs (resistors, diodes)
      const lay = span >= len + 1.5, body = new THREE.Mesh(new THREE.CylinderGeometry(dia / 2, dia / 2, len, 20), material);
      if (lay) {
        body.position.copy(mid).setY(TOP + y); body.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), along);
        const e0 = mid.clone().addScaledVector(along, -len / 2).setY(TOP + y), e1 = mid.clone().addScaledVector(along, len / 2).setY(TOP + y);
        this.leg(grp, ins(H[0]), H[0].clone().setY(TOP + y)); this.leg(grp, H[0].clone().setY(TOP + y), e0);
        this.leg(grp, ins(H[1]), H[1].clone().setY(TOP + y)); this.leg(grp, H[1].clone().setY(TOP + y), e1);
      } else { // standing up, the second leg bent over the top
        body.position.copy(H[0]).setY(TOP + 1.5 + len / 2);
        this.leg(grp, ins(H[0]), H[0].clone().setY(TOP + 1.5));
        const topY = TOP + 3 + len; this.leg(grp, ins(H[1]), H[1].clone().setY(topY)); this.leg(grp, H[1].clone().setY(topY), H[0].clone().setY(topY)); this.leg(grp, H[0].clone().setY(topY), H[0].clone().setY(TOP + 1.5 + len));
      }
      grp.add(this.pick(body, c.id)); extra?.(body); return body;
    };
    let labelY = 12, txt = c.id;
    if (c.type === 'resistor') {
      const bands = C.bands(c.value), map = canvasTex(64, 256, (g, w, h) => { g.fillStyle = '#d6c39a'; g.fillRect(0, 0, w, h); [0.22, 0.34, 0.46, 0.76].forEach((v, i) => { g.fillStyle = BAND_HEX[bands[i]]; g.fillRect(0, v * h - 12, w, 24); }); });
      lying(6.3, 2.5, 3.5, mat('#ffffff', { map, roughness: 0.6 })); txt = `${c.id} ${C.fmtOhms(c.value)}`;
    } else if (c.type === 'diode') {
      const map = canvasTex(64, 256, (g, w, h) => { g.fillStyle = '#151515'; g.fillRect(0, 0, w, h); g.fillStyle = '#c9c9c9'; g.fillRect(0, h * 0.04, w, 26); });
      lying(5.2, 2.7, 3, mat('#ffffff', { map }));
    } else if (c.type === 'led') {
      const col = C.LED_COLOURS[c.color].hex, base = mid.clone().setY(TOP + 3);
      const m = new THREE.MeshStandardMaterial({ color: new THREE.Color(col).multiplyScalar(0.42), transparent: true, opacity: 0.8, roughness: 0.15, emissive: col, emissiveIntensity: 0 }); // dark until current flows
      const body = new THREE.Mesh(new THREE.CylinderGeometry(2.5, 2.5, 5.2, 24), m); body.position.copy(base).setY(TOP + 3 + 1 + 2.6);
      const dome = new THREE.Mesh(new THREE.SphereGeometry(2.5, 24, 12, 0, Math.PI * 2, 0, Math.PI / 2), m); dome.position.copy(base).setY(TOP + 3 + 1 + 5.2);
      const rim = new THREE.Mesh(new THREE.CylinderGeometry(2.9, 2.9, 1, 24), m); rim.position.copy(base).setY(TOP + 3 + 0.5);
      [body, dome, rim].forEach((x) => grp.add(this.pick(x, c.id)));
      const side = new THREE.Vector3(-along.z, 0, along.x);
      const a = base.clone().addScaledVector(along, -1.27), k = base.clone().addScaledVector(along, 1.27);
      this.leg(grp, ins(H[0]), H[0].clone().setY(TOP + 1.5)); this.leg(grp, H[0].clone().setY(TOP + 1.5), a); // anode: the long leg
      this.leg(grp, ins(H[1]), H[1].clone().setY(TOP + 1)); this.leg(grp, H[1].clone().setY(TOP + 1), k); void side;
      const glow = new THREE.Sprite(new THREE.SpriteMaterial({ map: this.mgr.glowTex(), color: col, transparent: true, opacity: 0, blending: THREE.AdditiveBlending, depthWrite: false }));
      glow.position.copy(dome.position).setY(dome.position.y - 1); glow.scale.setScalar(16); grp.add(glow);
      this.leds.push({ comp: c, mat: m, glow, on: R.bright || 0, off: this.result.off?.comps[c.id]?.bright ?? R.bright ?? 0 });
      labelY = 17; txt = `${c.id} ${c.color}`;
    } else if (c.type === 'button') {
      const base = new THREE.Mesh(new THREE.BoxGeometry(6, 3.5, 6), mat('#1a1a1c')); base.position.copy(mid).setY(TOP + 1.75 + 0.5); grp.add(this.pick(base, c.id));
      const cap = new THREE.Mesh(new THREE.CylinderGeometry(1.75, 1.75, 1.6, 20), mat(c.pressed ? '#5a5a5a' : '#8a8f94')); cap.position.copy(mid).setY(TOP + 4.6 + (c.pressed ? -0.6 : 0)); grp.add(this.pick(cap, c.id));
      H.forEach((h) => this.leg(grp, ins(h), h.clone().lerp(mid, 0.25).setY(TOP + 0.6)));
      txt = `${c.id}${c.pressed ? ' pressed' : ''}`;
    } else if (c.type === 'pot') {
      const body = new THREE.Mesh(new THREE.BoxGeometry(9.5, 5, 10), mat('#2a5fb8')); body.position.copy(mid).setY(TOP + 3); grp.add(this.pick(body, c.id));
      const knob = new THREE.Mesh(new THREE.CylinderGeometry(3, 3, 1.4, 20), mat('#f0f0f0')); knob.position.copy(mid).setY(TOP + 6.2); knob.rotation.y = (c.pos - 0.5) * 4.7; grp.add(knob);
      const slot = new THREE.Mesh(new THREE.BoxGeometry(5, 0.4, 0.8), mat('#333')); slot.position.copy(knob.position).setY(TOP + 6.95); slot.rotation.y = knob.rotation.y; grp.add(slot);
      H.forEach((h) => this.leg(grp, ins(h), h.clone().lerp(mid, 0.3).setY(TOP + 0.6)));
      txt = `${c.id} ${C.fmtOhms(c.value)}`;
    } else if (c.type === 'capacitor') {
      const body = new THREE.Mesh(new THREE.CylinderGeometry(2.5, 2.5, 11, 24), mat('#1d2f6e')); body.position.copy(mid).setY(TOP + 2 + 5.5); grp.add(this.pick(body, c.id));
      H.forEach((h, i) => this.leg(grp, ins(h), mid.clone().addScaledVector(along, i ? 1.25 : -1.25).setY(TOP + 2)));
      labelY = 20;
    } else if (c.type === 'buzzer') {
      const body = new THREE.Mesh(new THREE.CylinderGeometry(6, 6, 9.5, 28), mat('#141416')); body.position.copy(mid).setY(TOP + 1 + 4.75); grp.add(this.pick(body, c.id));
      H.forEach((h) => this.leg(grp, ins(h), h.clone().setY(TOP + 1)));
      labelY = 20; if (R.sound) txt = `${c.id} ♪ sounding`;
    } else if (C.PARTS[c.type]) { const r = this.addCatalogue(c, grp, H, mid, along, ins, lying, R); labelY = r.labelY; txt = r.txt; }
    this.label(grp, txt, mid.clone().setY(TOP + labelY), Math.max(12, txt.length * 1.7));
  }
  addWire(w, i) {
    const a = this.pointXYZ(w.from), b = this.pointXYZ(w.to);
    const isPlus = (p) => /\.(5V|3V3|VIN|\+)$/.test(p) || /^[tb]\+/i.test(p), isGnd = (p) => /\.(GND|-)$/.test(p) || /^[tb]-/i.test(p);
    const colour = WIRE_HEX[w.color] ? w.color : isPlus(w.from) || isPlus(w.to) ? 'red' : isGnd(w.from) || isGnd(w.to) ? 'black' : PALETTE[i % PALETTE.length];
    const d = a.distanceTo(b), lift = 6 + Math.min(30, d * 0.22);
    const pts = [a.clone().setY(a.y - 1), a.clone().setY(a.y + 3), a.clone().lerp(b, 0.5).setY(Math.max(a.y, b.y) + lift), b.clone().setY(b.y + 3), b.clone().setY(b.y - 1)];
    const curve = new THREE.CatmullRomCurve3(pts, false, 'centripetal');
    const tube = new THREE.Mesh(new THREE.TubeGeometry(curve, 48, 0.8, 8, false), mat(WIRE_HEX[colour], { roughness: 0.45 }));
    tube.userData.lab = { lab: this, id: w.id }; this.picks.push(tube); this.content.add(tube);
    const tips = [a, b].map((p) => { const t = new THREE.Mesh(new THREE.CylinderGeometry(1, 1, 4, 10), mat('#2a2a2a')); t.position.copy(p).setY(p.y + 2.2); this.content.add(t); return t; });
    void tips;
    // current: dots running along the wire, in the direction conventional current flows
    const I = this.result.on.wires[w.id]?.i || 0, Ioff = this.result.off?.wires[w.id]?.i ?? I;
    const n = 7, geo = new THREE.BufferGeometry(); geo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(n * 3), 3));
    const dots = new THREE.Points(geo, new THREE.PointsMaterial({ color: 0x9ff0ff, size: 0.0045, transparent: true, opacity: 0.95, blending: THREE.AdditiveBlending, depthWrite: false, toneMapped: false }));
    dots.frustumCulled = false; this.content.add(dots);
    this.flows.push({ curve, dots, n, on: I, off: Ioff, u: Math.random() });
  }

  // ------------------------------------------------------------ the status board: what's on the bench, readings, problems
  addSupply(c, x, z) { // a bench power supply: grey case, two lit readouts, red and black terminals
    const grp = this.group(c), R = this.result.on.comps[c.id] || { v: 0, i: 0 }; grp.position.set(x, 0, z);
    const face = canvasTex(512, 320, (g) => { g.fillStyle = '#2b2f34'; g.fillRect(0, 0, 512, 320);
      [[R.v.toFixed(2) + ' V', 30, '#ff5040'], [Math.abs(R.i).toFixed(3) + ' A', 140, R.cc ? '#ffd040' : '#40ff80']].forEach(([t, y, col]) => { g.fillStyle = '#0a0c0e'; g.fillRect(28, y, 300, 92); g.fillStyle = col; g.font = '700 70px "Courier New", monospace'; g.textAlign = 'right'; g.textBaseline = 'middle'; g.fillText(t, 318, y + 48); });
      g.fillStyle = '#c8ccd0'; g.font = '600 26px Inter, sans-serif'; g.textAlign = 'left'; g.fillText(R.cc ? 'CC' : 'CV', 360, 76); g.fillText(`${c.volts} V`, 360, 190); g.fillText(`${c.amps} A max`, 360, 230);
      g.fillStyle = '#e8322e'; g.beginPath(); g.arc(380, 290, 16, 0, 7); g.fill(); g.fillStyle = '#151515'; g.beginPath(); g.arc(460, 290, 16, 0, 7); g.fill(); });
    const M = mat('#3b4046', { metalness: 0.3 }), body = this.pick(new THREE.Mesh(new THREE.BoxGeometry(72, 45, 60), [M, M, M, M, mat('#ffffff', { map: face, roughness: 0.4 }), M]), c.id); body.position.y = 22.5; grp.add(body);
    [['+', '#e8322e', 12], ['-', '#151515', 27]].forEach(([t, col, dx]) => { const post = new THREE.Mesh(new THREE.CylinderGeometry(2.2, 2.2, 6, 16), mat(col)); post.rotation.x = Math.PI / 2; post.position.set(dx, 4, 32); grp.add(post); this.pinPos[`${c.id}.${t}`] = new THREE.Vector3(x + dx, 4, z + 35); });
    this.label(grp, `${c.id} supply`, new THREE.Vector3(0, 54, 0), 24);
  }
  addSolar(c, x, z) { // a small 6 V panel, tilted to the light
    const grp = this.group(c); grp.position.set(x, 0, z);
    const cells = canvasTex(256, 384, (g) => { g.fillStyle = '#0d1a3a'; g.fillRect(0, 0, 256, 384); g.strokeStyle = '#8fa6c8'; g.lineWidth = 2; for (let i = 0; i <= 4; i++) { g.beginPath(); g.moveTo(i * 64, 0); g.lineTo(i * 64, 384); g.stroke(); } for (let j = 0; j <= 3; j++) { g.beginPath(); g.moveTo(0, j * 128); g.lineTo(256, j * 128); g.stroke(); } g.strokeStyle = 'rgba(200,215,240,0.35)'; g.lineWidth = 1; for (let y = 8; y < 384; y += 16) { g.beginPath(); g.moveTo(0, y); g.lineTo(256, y); g.stroke(); } });
    const panel = this.pick(new THREE.Mesh(new THREE.BoxGeometry(66, 2.5, 90), [mat('#c0c4c8'), mat('#c0c4c8'), mat('#ffffff', { map: cells, roughness: 0.25, metalness: 0.3 }), mat('#c0c4c8'), mat('#c0c4c8'), mat('#c0c4c8')]), c.id);
    panel.position.y = 22; panel.rotation.x = -0.45; grp.add(panel);
    const leg = new THREE.Mesh(new THREE.BoxGeometry(4, 30, 4), mat('#888')); leg.position.set(0, 12, -24); grp.add(leg);
    [['+', '#e8322e', -6], ['-', '#151515', 6]].forEach(([t, col, dx]) => { const b = new THREE.Mesh(new THREE.BoxGeometry(4, 4, 4), mat(col)); b.position.set(dx, 3, 44); grp.add(b); this.pinPos[`${c.id}.${t}`] = new THREE.Vector3(x + dx, 5, z + 44); });
    this.label(grp, `${c.id} solar ${Math.round(c.light * 100)}% sun`, new THREE.Vector3(0, 52, 0), 30);
  }
  drawStatus() {
    const W = 1024, H = 720, res = this.result, ws = this.ws;
    const t = canvasTex(W, H, (c) => {
      roundRectPath(c, 4, 4, W - 8, H - 8, 34); c.fillStyle = 'rgba(8,16,24,0.86)'; c.fill(); c.strokeStyle = 'rgba(143,228,247,0.9)'; c.lineWidth = 4; c.stroke();
      text(c, ws.name.toUpperCase(), 40, 70, { size: 44, weight: 700, color: '#eaf6fb', spacing: 2 });
      text(c, C.BOARDS[ws.board].name + ' · simulated, steady DC', 40, 112, { size: 26, color: '#9fc6d4' });
      let y = 170;
      const sel = this.selected && ws.comps.find((x) => x.id === this.selected), R = sel && res.on.comps[sel.id];
      if (sel && R) {
        text(c, `${sel.id}`, 40, y, { size: 38, weight: 700, color: '#9fe6f7' });
        if (R.text) { y = wrap(c, R.text, 170, y, W - 210, 32, '#ffffff') + 10; }
        else { text(c, `${fmtV2(R.v)}   ·   ${C.fmtA(R.i)}   ·   ${C.fmtW(Math.abs(R.p || 0))}`, 170, y, { size: 38, weight: 600, color: '#ffffff' }); y += 56; }
        if (res.off && res.off.comps[sel.id]) { text(c, `when the pin is off: ${fmtV2(res.off.comps[sel.id].v)} · ${C.fmtA(res.off.comps[sel.id].i)}`, 170, y, { size: 28, color: '#9fc6d4' }); y += 46; }
      } else {
        const mcus = ws.comps.filter((x) => x.type in C.BOARDS_MCU);
        for (const m of mcus) { const p = Object.entries(m.pins).map(([k, s]) => `${k} ${s.mode === 'blink' ? `blinks ${s.period}s` : s.mode === 'pwm' ? `PWM ${Math.round(s.duty * 100)}%` : s.mode}`).join(' · ') || 'no pins driven yet'; text(c, `${m.id}: ${p}`, 40, y, { size: 30, color: '#dceef4', maxWidth: W - 80 }); y += 46; }
        const leds = ws.comps.filter((x) => x.type === 'led');
        if (leds.length) { text(c, leds.map((l) => `${l.id} ${res.on.comps[l.id]?.i > 0.0005 ? 'lit, ' + C.fmtA(res.on.comps[l.id].i) : 'dark'}`).join(' · '), 40, y, { size: 30, color: '#dceef4', maxWidth: W - 80 }); y += 46; }
        for (const x of ws.comps.filter((q) => C.PARTS[q.type] && res.on.comps[q.id]?.text).slice(0, 3)) { y = wrap(c, `${x.id}: ${res.on.comps[x.id].text}`, 40, y, W - 80, 28, '#dceef4') + 6; }
        if (!ws.comps.length) { text(c, 'Empty bench. Say “add an Arduino Uno”, or “build a blinking LED circuit”.', 40, y, { size: 30, color: '#dceef4', maxWidth: W - 80 }); y += 46; }
      }
      y += 10;
      const col = { danger: '#ff5a5a', error: '#ff8a3a', warn: '#ffd24a', info: '#8fd8f0' };
      if (!res.issues.length && ws.comps.length) { text(c, '✓ No problems found', 40, y + 14, { size: 32, weight: 600, color: '#6af59a' }); }
      for (const is of res.issues.slice(0, 3)) {
        c.fillStyle = col[is.level]; c.beginPath(); c.arc(54, y + 4, 11, 0, 7); c.fill();
        y = wrap(c, is.text, 80, y + 14, W - 120, 30, '#e8f2f6') + 14;
        if (y > H - 40) break;
      }
    });
    this.status.material.map?.dispose(); this.status.material.map = t; this.status.material.needsUpdate = true;
    this.placeStatus();
  }
  placeStatus() {
    const [BW] = C.BOARDS[this.ws.board].size, w = Math.max(0.2, BW * this.scale * 0.85);
    this.status.scale.set(w, w * 720 / 1024, 1);
    const tall = (this.ws.comps.some((c) => ['supply', 'solar', 'servo', 'motor', 'relay', 'bulb'].includes(c.type)) ? 0.075 : 0.035) * this.mag / 2.5;
    this.status.position.set(0, tall + w * 0.36, -0.06 * this.mag / 2.5 - 0.03); // standing behind the breadboard, above the tallest parts
    this.status.rotation.x = -0.1;
  }
  highlight() {
    this.box?.removeFromParent(); this.box = null;
    const grp = this.selected && this.groups?.[this.selected];
    if (grp) { this.box = new THREE.BoxHelper(grp, 0x8fe4f7); this.content.add(this.box); }
  }
  select(id) { this.selected = id && this.selected !== id ? id : null; this.highlight(); this.drawStatus(); }

  // ------------------------------------------------------------ the wider parts bin
  addCatalogue(c, grp, H, mid, along, ins, lying, R) {
    const Roff = this.result.off?.comps[c.id], id = c.id, add = (m) => { grp.add(this.pick(m, id)); return m; };
    const yaw = Math.atan2(-along.z, along.x), box = (w, h, d, colour, y, o = {}) => { const m = add(new THREE.Mesh(new THREE.BoxGeometry(w, h, d), Array.isArray(colour) ? colour : mat(colour, o))); m.position.copy(mid).setY(TOP + y); m.rotation.y = yaw; return m; };
    const up = (h) => H.forEach((p) => this.leg(grp, ins(p), p.clone().setY(TOP + h)));
    const printed = (str, w, d, bg = '#151517', fg = '#d8dde2') => canvasTex(Math.round(w * 24), Math.round(d * 24), (g, W2, H2) => { g.fillStyle = bg; g.fillRect(0, 0, W2, H2); g.fillStyle = fg; g.font = `600 ${Math.round(Math.min(H2 * 0.32, W2 / str.length * 1.5))}px Inter, sans-serif`; g.textAlign = 'center'; g.textBaseline = 'middle'; g.fillText(str, W2 / 2, H2 / 2); });
    const topPrinted = (w, h, d, str, bg, y) => { const M = mat(bg), T = mat('#ffffff', { map: printed(str, w, d, bg) }); return box(w, h, d, [M, M, T, M, M, M], y); };
    const glowAt = (pos, col, scale = 14) => { const gl = new THREE.Sprite(new THREE.SpriteMaterial({ map: this.mgr.glowTex(), color: col, transparent: true, opacity: 0, blending: THREE.AdditiveBlending, depthWrite: false })); gl.position.copy(pos); gl.scale.setScalar(scale); grp.add(gl); return gl; };
    let labelY = 13, txt = id;
    switch (c.type) {
      case 'zener': { const map = canvasTex(64, 256, (g, w, h) => { g.fillStyle = '#e0702a'; g.fillRect(0, 0, w, h); g.fillStyle = '#111'; g.fillRect(0, h * 0.04, w, 30); }); lying(3.8, 1.9, 2.6, mat('#ffffff', { map, transparent: true, opacity: 0.92, roughness: 0.1 })); txt = `${id} ${c.volts} V zener`; break; }
      case 'schottky': { const map = canvasTex(64, 256, (g, w, h) => { g.fillStyle = '#151515'; g.fillRect(0, 0, w, h); g.fillStyle = '#c9c9c9'; g.fillRect(0, h * 0.04, w, 26); }); lying(5.2, 2.7, 3, mat('#ffffff', { map })); txt = `${id} 1N5819`; break; }
      case 'inductor': { lying(9, 4.2, 3.5, mat('#2e7d4f', { roughness: 0.4 })); txt = `${id} ${c.value}`; break; }
      case 'fuse': { lying(14, 5, 4.5, mat(c.blown ? '#3a3026' : '#dfe9ee', { transparent: true, opacity: c.blown ? 0.9 : 0.45, roughness: 0.05 }), (b) => { [-1, 1].forEach((s2) => { const cap = new THREE.Mesh(new THREE.CylinderGeometry(2.6, 2.6, 3, 16), mat('#c8ccd0', { metalness: 0.9, roughness: 0.25 })); cap.position.y = s2 * 5.5; b.add(cap); }); }); txt = `${id} ${c.amps} A${c.blown ? ' BLOWN' : ''}`; break; }
      case 'ldr': { up(2); const map = canvasTex(128, 128, (g) => { g.fillStyle = '#d8a060'; g.fillRect(0, 0, 128, 128); g.strokeStyle = '#7a2a10'; g.lineWidth = 7; g.beginPath(); for (let i = 0; i < 6; i++) { g.lineTo(24, 18 + i * 18); g.lineTo(104, 27 + i * 18); } g.stroke(); });
        const d = add(new THREE.Mesh(new THREE.CylinderGeometry(2.6, 2.6, 1.6, 24), [mat('#c9a070'), mat('#ffffff', { map }), mat('#c9a070')])); d.position.copy(mid).setY(TOP + 3); txt = `${id} light ${Math.round(c.light * 100)}%`; break; }
      case 'thermistor': { up(2); const b = add(new THREE.Mesh(new THREE.SphereGeometry(1.9, 18, 12), mat('#202a3a', { roughness: 0.3 }))); b.position.copy(mid).setY(TOP + 3.6); b.scale.y = 1.3; txt = `${id} ${c.temp} °C`; break; }
      case 'bulb': { up(2); const base = add(new THREE.Mesh(new THREE.CylinderGeometry(3.2, 3.2, 6, 20), mat('#c8ccd0', { metalness: 0.9, roughness: 0.3 }))); base.position.copy(mid).setY(TOP + 5);
        const m = new THREE.MeshStandardMaterial({ color: '#fff6dc', transparent: true, opacity: 0.55, roughness: 0.05, emissive: '#ffb040', emissiveIntensity: 0 });
        const glass = add(new THREE.Mesh(new THREE.SphereGeometry(6, 24, 16), m)); glass.position.copy(mid).setY(TOP + 13.5);
        this.leds.push({ comp: c, mat: m, glow: glowAt(glass.position, '#ffc060'), on: R.bright || 0, off: Roff?.bright ?? R.bright ?? 0 }); labelY = 24; txt = `${id} ${c.volts} V bulb`; break; }
      case 'motor': { up(3); const can = add(new THREE.Mesh(new THREE.CylinderGeometry(10, 10, 25, 28), mat('#c9ced3', { metalness: 0.85, roughness: 0.3 }))); can.position.copy(mid).setY(TOP + 14); can.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), along);
        const hub = new THREE.Group(); hub.position.copy(mid).setY(TOP + 14).addScaledVector(along, 15); hub.rotation.y = yaw; grp.add(hub);
        const shaft = new THREE.Mesh(new THREE.CylinderGeometry(1, 1, 6, 10), mat('#e0e4e8', { metalness: 1 })); shaft.rotation.z = Math.PI / 2; hub.add(shaft);
        const fan = new THREE.Group(); fan.position.x = 3; hub.add(fan); [0, 1].forEach((k) => { const blade = new THREE.Mesh(new THREE.BoxGeometry(1.2, 22, 4), mat('#ff7a1a')); blade.rotation.x = k * Math.PI / 2; fan.add(blade); });
        this.spins.push({ obj: fan, on: R.rpm || 0, off: Roff?.rpm ?? R.rpm ?? 0 }); labelY = 30; txt = `${id} motor`; break; }
      case 'speaker': { up(2); const b = add(new THREE.Mesh(new THREE.CylinderGeometry(14, 12, 5, 32), mat('#1c1c1e'))); b.position.copy(mid).setY(TOP + 5); const cone = add(new THREE.Mesh(new THREE.CylinderGeometry(11, 4, 2, 32, 1, true), mat('#3a3a3e', { side: THREE.DoubleSide }))); cone.position.copy(mid).setY(TOP + 8.4); labelY = 16; txt = `${id} speaker`; break; }
      case 'switch': { up(1); box(8.6, 4, 3.6, '#1a1a1c', 3); const lever = box(1.6, 3, 1.6, '#e8e8ea', 6.3); lever.position.addScaledVector(along, c.on ? 1.6 : -1.6); txt = `${id} ${c.on ? 'ON' : 'off'}`; break; }
      case 'rgbled': { const rgb = R.rgb || [0, 0, 0], off = Roff?.rgb || rgb, on = Math.max(...rgb), offB = Math.max(...off);
        const col = on > 0.02 ? new THREE.Color(rgb[0] / on, (rgb[1] / on) * 0.9, rgb[2] / on) : new THREE.Color('#ffffff'), m = new THREE.MeshStandardMaterial({ color: '#e8eef2', transparent: true, opacity: 0.75, roughness: 0.3, emissive: col, emissiveIntensity: 0 });
        up(3); const body = add(new THREE.Mesh(new THREE.CylinderGeometry(2.5, 2.5, 5.2, 24), m)); body.position.copy(mid).setY(TOP + 6.6); const dome = add(new THREE.Mesh(new THREE.SphereGeometry(2.5, 24, 12, 0, Math.PI * 2, 0, Math.PI / 2), m)); dome.position.copy(mid).setY(TOP + 9.2);
        this.leds.push({ comp: c, mat: m, glow: glowAt(dome.position, col), on, off: offB }); labelY = 17; txt = `${id} RGB`; break; }
      case 'seg7': { const T = mat('#1a1a1c'), body = box(12.6, 7, 19, [T, T, T, T, T, T], 3.5);
        const segs = { a: [0, 6.6, 5.4, 1], b: [3, 3.3, 1, 5.4], c: [3, -3.3, 1, 5.4], d: [0, -6.6, 5.4, 1], e: [-3, -3.3, 1, 5.4], f: [-3, 3.3, 1, 5.4], g: [0, 0, 5.4, 1], DP: [5, -6.6, 1, 1] };
        for (const [k, [sx, sz, w, d]] of Object.entries(segs)) { const m = new THREE.MeshStandardMaterial({ color: '#3a0c0c', emissive: '#ff2a1a', emissiveIntensity: 0 }); const sg = new THREE.Mesh(new THREE.BoxGeometry(w, 0.4, d), m); sg.position.set(sx + sz * 0.09, 3.7, -sz); body.add(sg);
          this.leds.push({ comp: c, mat: m, glow: null, on: R.seg?.[k] || 0, off: Roff?.seg?.[k] ?? R.seg?.[k] ?? 0 }); }
        H.forEach((p) => this.leg(grp, ins(p), p.clone().lerp(mid, 0.15).setY(TOP + 0.4))); labelY = 13; txt = `${id}${/“(.)”/.test(R.text || '') ? ' “' + R.text.match(/“(.)”/)[1] + '”' : ''}`; break; }
      case 'npn': case 'pnp': case 'nmos': case 'pmos': case 'reg': {
        const model = c.model, to220 = /TIP120|IRLZ|IRF|78|317/.test(model);
        if (/1117/.test(model)) { up(1.5); topPrinted(6.5, 1.8, 3.5, '1117', '#18181a', 2.4); labelY = 9; }
        else if (to220) { up(4); topPrinted(10, 9, 4.5, model, '#18181a', 8.5); const tab = box(10, 6.5, 1.3, '#c8ccd0', 16, { metalness: 0.9, roughness: 0.25 }); tab.position.addScaledVector(new THREE.Vector3(along.z, 0, -along.x), -1.6); labelY = 25; }
        else { up(3); const b = add(new THREE.Mesh(new THREE.CylinderGeometry(2.4, 2.4, 4.8, 20, 1, false, 0, Math.PI), mat('#18181a'))); b.position.copy(mid).setY(TOP + 5.4); b.rotation.y = yaw + Math.PI / 2; labelY = 13; }
        txt = `${id} ${model}`; break; }
      case 'opamp': case 'timer555': { const n = c.legs.length / 2, len = n * PITCH + 0.6, span2 = H[n - 1].clone().sub(H[0]).setY(0).normalize(), yaw2 = Math.atan2(-span2.z, span2.x), M = mat('#18181a');
        const T = mat('#ffffff', { map: printed(c.type === 'opamp' ? 'LM358' : 'NE555', len, 6.4) }), body = add(new THREE.Mesh(new THREE.BoxGeometry(len, 3.3, 6.4), [M, M, T, M, M, M])); body.position.copy(mid).setY(TOP + 2.2); body.rotation.y = yaw2;
        const dot = new THREE.Mesh(new THREE.CylinderGeometry(0.6, 0.6, 0.2, 12), mat('#555')); dot.position.copy(H[0]).lerp(mid, 0.55).setY(TOP + 3.9); grp.add(dot);
        H.forEach((p) => { this.leg(grp, ins(p), p.clone().setY(TOP + 1.6), 0.35); this.leg(grp, p.clone().setY(TOP + 1.6), p.clone().lerp(mid, 0.32).setY(TOP + 1.6), 0.35); });
        labelY = 9; txt = `${id} ${c.type === 'opamp' ? 'LM358' : '555' + (R.timing ? ` ${R.timing.f >= 1 ? R.timing.f.toFixed(1) + ' Hz' : (1 / R.timing.f).toFixed(1) + ' s'}` : '')}`; break; }
      case 'relay': { up(1); topPrinted(19, 15.5, 15, R.on ? 'SRD-05VDC · ON' : 'SRD-05VDC', '#1f4fb8', 8.5); labelY = 22; txt = `${id} relay ${R.on ? 'ON' : 'off'}`; break; }
      case 'servo': { up(2); const b = box(23, 22, 12.2, '#2a5fc8', 13); const horn = new THREE.Mesh(new THREE.BoxGeometry(18, 1.6, 4.5), mat('#f2f2f2')); horn.position.set(-5, 12.2, 0); horn.rotation.y = ((R.angle ?? 90) - 90) * Math.PI / 180; b.add(horn);
        const cap = new THREE.Mesh(new THREE.CylinderGeometry(3, 3, 2, 16), mat('#f2f2f2')); cap.position.set(-5, 11.5, 0); b.add(cap); labelY = 31; txt = `${id} ${R.angle != null ? R.angle + '°' : 'servo'}`; break; }
      default: up(2); box(6, 4, 4, '#555', 3);
    }
    return { labelY, txt };
  }
  update(dt, time) {
    this.t += dt;
    const phase = (s) => (s?.mode === 'blink' ? (this.t % s.period) < s.period / 2 : true);
    const pinState = (mcu, pin) => mcu.pins[pin];
    // anything blinking follows its pin; the solver gave both the on and the off readings
    const per = this.result.period, show = per && Math.max(0.12, per.period); // very fast blinking is shown slowed down
    const blinkOn = per ? (this.t % show) < show * per.duty : true;
    for (const L of this.leds) {
      if (L.builtin) { const s = pinState(L.mcu, L.pin), lit = s && (s.mode === 'high' || (s.mode === 'blink' && phase(s)) || s.mode === 'pwm'); L.mesh.material.color.set(lit ? 0xffa030 : 0x331100); continue; }
      const b = blinkOn ? L.on : L.off, pwm = this.ws.comps.some((c) => c.type in C.BOARDS_MCU && Object.values(c.pins).some((p) => p.mode === 'pwm'));
      const shown = pwm ? b * (Object.values(this.ws.comps.find((c) => c.type in C.BOARDS_MCU)?.pins || {}).find((p) => p.mode === 'pwm')?.duty ?? 1) : b;
      L.mat.emissiveIntensity = Math.min(2.2, shown * 1.8); if (L.glow) { L.glow.material.opacity = Math.min(0.95, shown * 0.8); L.glow.scale.setScalar(10 + shown * 12); }
    }
    for (const S of this.spins || []) { const rpm = blinkOn ? S.on : S.off; S.obj.rotation.x += dt * Math.min(5, Math.abs(rpm) / 60) * Math.PI * 2 * Math.sign(rpm); } // shown slowed: a real motor spins too fast to see
    for (const f of this.flows) {
      const I = blinkOn ? f.on : f.off, a = Math.abs(I);
      f.dots.visible = a > 2e-4;
      if (!f.dots.visible) continue;
      const speed = Math.min(0.9, 0.12 + Math.log10(a / 2e-4) * 0.18) * Math.sign(I);
      f.u = (f.u + dt * speed + 1) % 1;
      const p = f.dots.geometry.attributes.position;
      for (let k = 0; k < f.n; k++) { const v = f.curve.getPointAt((f.u + k / f.n) % 1); p.setXYZ(k, v.x, v.y, v.z); }
      p.needsUpdate = true;
    }
    void time;
  }
  dispose() { this.root.removeFromParent(); this.root.traverse((o) => { o.geometry?.dispose(); if (o.material) { (Array.isArray(o.material) ? o.material : [o.material]).forEach((m) => { m.map?.dispose(); m.dispose(); }); } }); }
}
const fmtV2 = (v) => C.fmtV(v);
function wrap(c, str, x, y, maxW, size, color) {
  c.font = `500 ${size}px Inter, sans-serif`; const words = str.split(' '); let line = '';
  for (const w of words) { const t = line ? line + ' ' + w : w; if (c.measureText(t).width > maxW && line) { text(c, line, x, y, { size, color }); y += size * 1.3; line = w; } else line = t; }
  if (line) { text(c, line, x, y, { size, color }); y += size * 1.3; }
  return y;
}

/** All the workspaces: several benches at once, side by side. They're kept on the headset between sessions. */
export class LabBench {
  constructor(parent) { this.parent = parent; this.labs = []; this.active = null; this.grabs = new Map(); this.R = 1; this.xr = false; }
  get open() { return this.labs.length > 0; }
  glowTex() {
    return (this._glow ||= canvasTex(64, 64, (c) => { const g = c.createRadialGradient(32, 32, 0, 32, 32, 32); g.addColorStop(0, 'rgba(255,255,255,1)'); g.addColorStop(0.35, 'rgba(255,255,255,0.45)'); g.addColorStop(1, 'rgba(255,255,255,0)'); c.fillStyle = g; c.fillRect(0, 0, 64, 64); }));
  }
  saved() { try { return JSON.parse(localStorage.getItem(SAVE)) || []; } catch { return []; } }
  save() {
    const open = this.labs.map((l) => l.ws), rest = this.saved().filter((w) => !open.some((o) => o.name === w.name));
    if (this.active) this.active.ws.used = Date.now();
    const all = [...open, ...rest].sort((a, b) => (b.comps.length > 0) - (a.comps.length > 0) || (b.used || 0) - (a.used || 0)).slice(0, 12);
    try { localStorage.setItem(SAVE, JSON.stringify(all)); } catch { /* full */ }
  }
  /** Open a bench: the saved ones come back first; name → that one, or a new one. */
  openLab({ name = null, fresh = false, board = 'full' } = {}) {
    if (!fresh && !name && this.labs.length) { this.setActive(this.labs[0]); return this.active; }
    const saved = this.saved();
    let ws = !fresh && (name ? saved.find((w) => w.name.toLowerCase() === name.toLowerCase()) : saved[0]);
    if (ws && this.labs.some((l) => l.ws.name === ws.name)) ws = null;
    if (!ws) { let n = 1; while (this.labs.some((l) => l.ws.name === `Workspace ${n}`) || saved.some((w) => w.name === `Workspace ${n}`)) n++; ws = C.newWorkspace(name || `Workspace ${n}`, board); }
    const lab = new Lab(this, ws); this.parent.add(lab.root); this.labs.push(lab);
    this.setActive(lab); this.place(); return lab;
  }
  setActive(lab) { this.active = lab; }
  close(lab = this.active) { if (!lab) return; this.save(); this.labs = this.labs.filter((l) => l !== lab); lab.dispose(); this.active = this.labs.at(-1) || null; this.place(); }
  closeAll() { [...this.labs].forEach((l) => this.close(l)); }
  find(name) { const n = String(name).toLowerCase().trim(); return this.labs.find((l) => l.ws.name.toLowerCase() === n || l.ws.name.toLowerCase().endsWith(' ' + n)); }
  /** While a bench is open, the sphere waits small in the corner. */
  orb() {
    if (!this.labs.length) return null;
    const D = this.xr ? (this.near ? 0.55 : Math.min(this.R, 0.75)) : this.R * 0.55;
    const { position, pxToM } = (this.xr ? placementXR : placement)(230, 150, D * 1.4, this.s || 1);
    return { pos: position, scale: 64 * pxToM };
  }
  layout(R, xr, near, s = 1) { this.R = R; this.xr = xr; this.near = near; this.s = s; this.place(); }
  place() {
    const D = this.xr ? (this.near ? 0.55 : Math.min(this.R, 0.75)) : this.R * 0.55, n = this.labs.length;
    const place = this.xr ? placementXR : placement;
    this.labs.forEach((l, i) => {
      if (l.moved) return;
      const cx = n === 1 ? 630 : n === 2 ? [440, 820][i] : 630 + (i - (n - 1) / 2) * 300;
      const { position } = place(cx, 495, D, this.s || 1); // clear of the mute button below
      l.root.position.copy(position); l.root.rotation.set(0, Math.atan2(-position.x, -position.z), 0);
      l.setMag(n > 1 ? 1.8 : this.xr ? 2.5 : 3);
    });
  }
  hitTest(raycaster) {
    const picks = this.labs.flatMap((l) => l.picks);
    const hit = raycaster.intersectObjects(picks, false)[0];
    if (!hit) return null;
    const u = hit.object.userData.lab;
    return { lab: u.lab, labPart: u.id || null, board: !!u.board, point: hit.point, distance: hit.distance };
  }
  /** Grabbing: a part moves to other holes (it snaps when you let go); the board moves the whole bench. */
  grabStart(id, worldPos, hit) {
    const lab = hit.lab; this.setActive(lab);
    const c = hit.labPart && lab.ws.comps.find((x) => x.id === hit.labPart);
    if (c?.legs) { const local = lab.content.worldToLocal(worldPos.clone()); this.grabs.set(id, { lab, c, start: local, legs: [...c.legs], t: performance.now() }); return; }
    this.grabs.set(id, { lab, bench: true, offset: lab.root.position.clone().sub(this.parent.worldToLocal(worldPos.clone())), t: performance.now(), tapId: hit.labPart });
  }
  grabMove(id, worldPos) {
    const g = this.grabs.get(id); if (!g) return;
    if (g.bench) { const p = this.parent.worldToLocal(worldPos.clone()).add(g.offset); if (p.distanceTo(g.lab.root.position) > 0.004 || g.moved) { g.lab.root.position.copy(p); g.lab.moved = g.moved = true; } return; }
    const local = g.lab.content.worldToLocal(worldPos.clone()), d = local.sub(g.start);
    g.dc = Math.round(d.x / PITCH); g.dz = d.z;
    const grp = g.lab.groups[g.c.id]; if (grp) { grp.position.set(g.dc * PITCH, 3, snapRowShift(g.legs, g.dz, g.lab.ws.board).dz); g.moved = g.moved || Math.abs(d.x) > 1.5 || Math.abs(d.z) > 1.5; }
  }
  /** Returns { tap: {lab, id} } for a short press, or { move: {lab, id, legs} } after dragging a part. */
  grabEnd(id) {
    const g = this.grabs.get(id); this.grabs.delete(id); if (!g) return null;
    if (g.bench) return g.moved ? null : { tap: { lab: g.lab, id: g.tapId } };
    const grp = g.lab.groups[g.c.id]; if (grp) grp.position.set(0, 0, 0);
    if (!g.moved) return { tap: { lab: g.lab, id: g.c.id } };
    const legs = shiftLegs(g.legs, g.dc || 0, g.dz || 0, g.lab.ws.board);
    return { move: { lab: g.lab, id: g.c.id, legs } };
  }
  grabbing() { return this.grabs.size > 0; }
  update(dt, time) { for (const l of this.labs) l.update(dt, time); }
}

/** Moving a part by dc columns and about dz millimetres: rows a–j only (legs on a rail stay on their rail). */
function rowShift(dz) { return Math.round(dz / PITCH); }
function snapRowShift(legs, dz) { return { dz: rowShift(dz) * PITCH }; }
function shiftLegs(legs, dc, dz, board) {
  const dr = rowShift(dz), order = 'abcdefghij';
  return legs.map((l) => {
    const h = C.parseHole(l, board); if (!h) return l;
    if (h.row.length > 1) return `${h.row}${h.col + dc}`;
    const r = order.indexOf(h.row) + dr;
    return r < 0 || r > 9 ? 'x0' : `${order[r]}${h.col + dc}`;
  });
}
