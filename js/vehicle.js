// Cars, SUVs, vans and pickups as holograms that look like the real model. The AI gives the vehicle's real
// measurements and shape (length, height, wheelbase, overhangs, wheel size, bonnet and roof lines, windscreen and
// rear glass, beltline, how the sides curve in, the grille and lights, the colours); this builds the hologram parts
// from them: a smooth body traced from those lines, the glass, wheels with rims, lights, grille and badge, mirrors,
// plates, roof rails… So it is always car-shaped and in the real proportions, and the checking rounds only have to
// fine-tune numbers. Generated parts have ids starting with "v-"; anything else the AI adds is kept as it is.

const num = (v, d) => (Number.isFinite(+v) && +v > 0 ? +v : d);
const hex = (v, d) => (/^#[0-9a-f]{6}$/i.test(v || '') ? v : d);

/** The defaults for a body style, as a starting point for anything the AI leaves out. */
const STYLE = {
  suv: { length: 4.8, width: 1.95, height: 1.75, wheelbase: 2.9, gc: 0.2, wheel: 0.76, bonnetF: 0.95, bonnetR: 1.08, ws: 1.25, roofF: 2.05, roofR: 4.6, rwb: 4.72, tail: 1.08, belt: 1.08, tumble: 0.35, square: 4.5 },
  sedan: { length: 4.85, width: 1.85, height: 1.45, wheelbase: 2.85, gc: 0.13, wheel: 0.68, bonnetF: 0.72, bonnetR: 0.92, ws: 1.35, roofF: 2.2, roofR: 3.55, rwb: 4.05, tail: 1.0, belt: 0.95, tumble: 0.42, square: 4 },
  hatchback: { length: 4.25, width: 1.8, height: 1.46, wheelbase: 2.62, gc: 0.14, wheel: 0.64, bonnetF: 0.75, bonnetR: 0.95, ws: 1.15, roofF: 1.9, roofR: 3.75, rwb: 4.1, tail: 0.98, belt: 0.96, tumble: 0.4, square: 4 },
  wagon: { length: 4.9, width: 1.85, height: 1.48, wheelbase: 2.9, gc: 0.14, wheel: 0.68, bonnetF: 0.74, bonnetR: 0.94, ws: 1.35, roofF: 2.15, roofR: 4.55, rwb: 4.75, tail: 0.98, belt: 0.96, tumble: 0.4, square: 4 },
  coupe: { length: 4.6, width: 1.88, height: 1.33, wheelbase: 2.75, gc: 0.12, wheel: 0.68, bonnetF: 0.7, bonnetR: 0.88, ws: 1.5, roofF: 2.35, roofR: 3.3, rwb: 4.0, tail: 0.95, belt: 0.9, tumble: 0.45, square: 3.5 },
  sports: { length: 4.5, width: 1.95, height: 1.2, wheelbase: 2.6, gc: 0.1, wheel: 0.68, bonnetF: 0.62, bonnetR: 0.82, ws: 1.55, roofF: 2.3, roofR: 3.1, rwb: 3.9, tail: 0.95, belt: 0.85, tumble: 0.5, square: 3 },
  pickup: { length: 5.4, width: 2.0, height: 1.85, wheelbase: 3.4, gc: 0.23, wheel: 0.8, bonnetF: 1.1, bonnetR: 1.2, ws: 1.35, roofF: 2.1, roofR: 3.35, rwb: 3.4, tail: 1.2, belt: 1.2, tumble: 0.25, square: 6 },
  van: { length: 5.1, width: 1.95, height: 1.9, wheelbase: 3.1, gc: 0.17, wheel: 0.7, bonnetF: 0.95, bonnetR: 1.05, ws: 0.75, roofF: 1.6, roofR: 5.0, rwb: 5.05, tail: 1.15, belt: 1.1, tumble: 0.15, square: 6 },
};

/** Parts for a vehicle from its parameters. Returns { parts, dims }. */
export function vehicleParts(v = {}) {
  const st = STYLE[String(v.style || '').toLowerCase()] || STYLE.suv;
  const L = num(v.length, st.length), W = num(v.width, st.width), H = num(v.height, st.height);
  const WB = Math.min(L * 0.75, num(v.wheelbase, st.wheelbase)), D = num(v.wheel_diameter, st.wheel), TW = num(v.tyre_width, Math.max(0.2, W * 0.13));
  const FO = Math.min(L - WB - 0.3, num(v.front_overhang, (L - WB) * 0.47));
  const gc = num(v.ground_clearance, st.gc);
  const rails = !!v.roof_rails, roofTop = H - (rails ? 0.06 : 0);
  // heights and distances measured from the front bumper
  const k = H / st.height, kl = L / st.length;
  const bonnetF = Math.min(roofTop - 0.3, num(v.bonnet_front_height, st.bonnetF * k));
  const bonnetR = Math.min(roofTop - 0.25, num(v.bonnet_rear_height, st.bonnetR * k));
  const belt = Math.min(roofTop - 0.25, num(v.beltline, st.belt * k));
  const ws = num(v.windscreen_base, st.ws * kl), roofF = Math.max(ws + 0.3, num(v.roof_front, st.roofF * kl));
  // two-box bodies (SUV, estate, hatchback, van): the roof runs to the tail and the tailgate is nearly upright
  const twoBox = ['suv', 'wagon', 'hatchback', 'van'].includes(String(v.style || 'suv').toLowerCase());
  let roofR = Math.min(L - 0.05, Math.max(roofF + 0.3, num(v.roof_rear, st.roofR * kl)));
  if (twoBox) roofR = Math.max(roofR, L - (st.length - st.roofR) * kl * 1.15);
  let rwb = Math.min(L - 0.02, Math.max(roofR, num(v.rear_window_base, st.rwb * kl)));
  if (twoBox) rwb = Math.min(L - 0.02, Math.max(rwb, roofR + 0.06));
  const tail = Math.min(roofTop - 0.1, num(v.tail_top_height, st.tail * k));
  const noseSlope = Math.min(0.4, num(v.nose_slope, 0.12));
  const tumble = Math.min(0.6, Math.max(0, +v.tumblehome || st.tumble)), square = Math.min(8, Math.max(2, +v.roundness || st.square));
  const C = v.colors || v.colours || {};
  const col = { body: hex(C.body, '#1c1d20'), glass: hex(C.glass, '#16202a'), trim: hex(C.trim, '#2a2b2e'), tyres: hex(C.tyres, '#141414'), rims: hex(C.rims || C.wheels, '#8d9196'),
    head: hex(C.headlights, '#e8eef5'), tail: hex(C.taillights, '#b3121b'), grille: hex(C.grille, '#111214'), chrome: hex(C.chrome, '#c8ccd0') };

  // x from the rear (0) to the front (L); the side outline of the whole body, going round: underside with the
  // wheel arches, nose, bonnet, windscreen, roof, rear glass, tail
  const X = (fromFront) => L - fromFront;
  const xf = X(FO), xr = xf - WB, r = D / 2, ar = r + 0.06;
  const arch = (cx) => { const pts = []; for (let a = 180; a >= 0; a -= 20) { const t = (a * Math.PI) / 180; pts.push([cx + ar * Math.cos(t), Math.max(gc, r + ar * Math.sin(t) * 0.92)]); } return pts; };
  const side = [
    [0.05, gc + 0.1], [Math.max(0.1, xr - ar - 0.05), gc], ...arch(xr), [xf - ar, gc], ...arch(xf), [Math.min(L - 0.08, xf + ar + 0.05), gc], [L - 0.05, gc + 0.1],
    [L, gc + 0.3], [L - noseSlope * 0.4, bonnetF - 0.12], [L - noseSlope, bonnetF],
    [(L - noseSlope + X(ws)) / 2, (bonnetF + bonnetR) / 2 + 0.025], [X(ws), bonnetR],
    // along the window line (the cabin sits on top of it)
    [X(ws) - 0.08, belt], [Math.min(X(ws) - 0.1, X(rwb) + 0.06), belt],
    [X(rwb), tail], ...(X(rwb) > 0.12 ? [[0.06, tail]] : []), [0, tail - 0.1], [0, gc + 0.3],
  ];
  const norm = (pts, y0, y1) => pts.map(([x, y]) => [x / L, (y - y0) / (y1 - y0)]);
  const style = String(v.style || 'suv').toLowerCase();
  const plan = [[0, 0.86], [0.05, 0.95], [0.25, 0.99], [0.5, 1], [0.75, 0.99], [0.94, 0.95], [1, style === 'van' ? 0.9 : 0.8]];
  const parts = [];
  const add = (p) => parts.push({ info: '', ...p, id: 'v-' + p.id });
  add({ id: 'body', label: 'Body', shape: 'hull', size: [L, roofTop, W], pos: [0, roofTop / 2, 0], side: norm(side, 0, roofTop), plan, tumble, squareness: square, real: col.body,
    info: `${L.toFixed(2)} m long, ${W.toFixed(2)} m wide and ${H.toFixed(2)} m tall, on a ${WB.toFixed(2)} m wheelbase.` });
  // the cabin: glass all round, from the window line up to the roof (windscreen, side windows, rear glass)
  const cB = belt - 0.03, cBack = Math.max(0.04, X(rwb)), cFront = X(ws) + 0.01, cLen = cFront - cBack, cW = W * 0.92;
  const cabin = [[cFront, bonnetR - 0.02], [X(roofF), roofTop], [(X(roofF) + X(roofR)) / 2, roofTop + 0.005], [X(roofR), roofTop - 0.03], [cBack, Math.max(cB + 0.05, tail)], [cBack, cB], [cFront, cB]];
  const cyN = (y) => (y - cB) / (roofTop + 0.005 - cB), cxN = (x) => (x - cBack) / cLen;
  const cabinPart = (id, label, pts, wide, real) => add({ id, label, shape: 'hull', size: [cLen, roofTop + 0.005 - cB, wide], pos: [(cFront + cBack) / 2 - L / 2, (roofTop + 0.005 + cB) / 2, 0],
    side: pts.map(([x, y]) => [cxN(x), cyN(y)]), plan: [[0, 0.9], [0.15, 0.97], [0.5, 1], [0.85, 0.97], [1, 0.9]], tumble: Math.max(tumble, 0.42), squareness: Math.max(2.5, square - 1), real });
  cabinPart('glass', 'Windows', cabin, cW, col.glass);
  // pillars between the side windows and the roof, in the body's colour, just outside the glass
  const slice = (id, label, x0, x1) => {
    const pts = []; for (let i = 0; i <= 12; i++) { const x = x0 + (x1 - x0) * (i / 12), yTop = (() => { for (let k = 0; k < cabin.length - 1; k++) { const [ax, ay] = cabin[k], [bx, by] = cabin[k + 1]; if ((x <= ax && x >= bx) || (x >= ax && x <= bx)) return ay + (by - ay) * ((x - ax) / ((bx - ax) || 1)); } return roofTop; })(); pts.push([x, yTop]); }
    const full = [...pts, [x1, cB], [x0, cB]];
    add({ id, label, shape: 'hull', size: [cLen, roofTop + 0.005 - cB, cW * 1.03], pos: [(cFront + cBack) / 2 - L / 2, (roofTop + 0.005 + cB) / 2, 0],
      side: full.map(([x, y]) => [cxN(x), cyN(y)]), plan: [[0, 0.9], [0.15, 0.97], [0.5, 1], [0.85, 0.97], [1, 0.9]], tumble: Math.max(tumble, 0.42), squareness: Math.max(2.5, square - 1), real: col.body });
  };
  const span = roofR - roofF;
  slice('b-pillar', 'B-pillar', X(roofF + span * 0.47) - 0.05, X(roofF + span * 0.47) + 0.05);
  if (span > 2.1) slice('c-pillar', 'C-pillar', X(roofF + span * 0.8) - 0.07, X(roofF + span * 0.8) + 0.07);
  add({ id: 'roof', label: 'Roof', shape: 'box', size: [Math.max(0.3, span - 0.35), 0.03, cW * (1 - tumble) * 0.8], pos: [X((roofF + roofR) / 2) - L / 2, roofTop - 0.012, 0], real: hex(C.roof, col.body) });
  // wheels
  const zW = W / 2 - TW / 2 - 0.015;
  for (const [n, x] of [['front', xf], ['rear', xr]]) for (const [s, z] of [['left', -zW], ['right', zW]]) {
    add({ id: `tyre-${n}-${s}`, label: `${n[0].toUpperCase() + n.slice(1)} ${s} tyre`, shape: 'cylinder', size: [D, TW, D], pos: [x - L / 2, r, z], rot: [90, 0, 0], real: col.tyres });
    add({ id: `rim-${n}-${s}`, label: `${n[0].toUpperCase() + n.slice(1)} ${s} wheel`, shape: 'cylinder', size: [D * 0.7, TW + 0.02, D * 0.7], pos: [x - L / 2, r, z], rot: [90, 0, 0], real: col.rims, info: `${Math.round(D * 0.7 / 0.0254)}-inch wheel` });
  }
  // front: grille and badge, headlights, lower intake, plate
  const G = v.grille || {}, gwid = num(G.width, W * 0.42), ghei = num(G.height, 0.28), gy = bonnetF - 0.1 - ghei / 2, front = L / 2 - noseSlope * 0.35;
  const shape = String(G.shape || 'rect').toLowerCase();
  if (shape === 'kidney') for (const s of [-1, 1]) add({ id: `grille-${s < 0 ? 'left' : 'right'}`, label: 'Grille', shape: 'box', size: [0.05, ghei, gwid * 0.46], pos: [front, gy, s * gwid * 0.26], real: col.grille });
  else add({ id: 'grille', label: 'Grille', shape: shape === 'hex' ? 'hexprism' : 'box', size: shape === 'hex' ? [ghei * 1.15, 0.05, gwid] : [0.05, ghei, gwid], pos: [front, gy, 0], rot: shape === 'hex' ? [0, 0, 90] : undefined, real: col.grille });
  if (v.logo !== false) add({ id: 'badge', label: 'Badge', shape: 'cylinder', size: [Math.min(0.2, ghei * 0.6), 0.03, Math.min(0.2, ghei * 0.6)], pos: [front + 0.03, gy, 0], rot: [0, 0, 90], real: col.chrome });
  const HL = v.headlight || {}, hw = num(HL.width, W * 0.2), hh = num(HL.height, 0.1);
  const halfF = W / 2 * plan.at(-1)[1], halfR = W / 2 * plan[0][1]; // the body's half-width at the nose and the tail
  for (const s of [-1, 1]) add({ id: `headlight-${s < 0 ? 'left' : 'right'}`, label: 'Headlight', shape: 'box', size: [0.06, hh, hw], pos: [front - 0.02, bonnetF - 0.08 - hh / 2, s * Math.max(hw / 2, halfF - hw / 2 - 0.02)], real: col.head });
  add({ id: 'intake', label: 'Lower air intake', shape: 'box', size: [0.05, 0.12, W * 0.55], pos: [L / 2 - 0.02, gc + 0.22, 0], real: col.trim });
  add({ id: 'plate-front', label: 'Number plate', shape: 'box', size: [0.02, 0.11, 0.52], pos: [L / 2 + 0.005, gc + 0.38, 0], real: '#e9e9e6' });
  // rear: lights, plate, exhaust
  const TL = v.taillight || {}, tw2 = num(TL.width, W * 0.2), th = num(TL.height, 0.1), back = -L / 2 + 0.02, ty = Math.max(gc + 0.5, tail - 0.05 - th / 2);
  if (TL.full_width) add({ id: 'taillight-bar', label: 'Rear light bar', shape: 'box', size: [0.05, th * 0.6, halfR * 1.9], pos: [back, ty, 0], real: col.tail });
  for (const s of [-1, 1]) add({ id: `taillight-${s < 0 ? 'left' : 'right'}`, label: 'Rear light', shape: 'box', size: [0.05, th, tw2], pos: [back, ty, s * Math.max(tw2 / 2, halfR - tw2 / 2 - 0.02)], real: col.tail });
  add({ id: 'plate-rear', label: 'Number plate', shape: 'box', size: [0.02, 0.11, 0.52], pos: [-L / 2 - 0.005, ty - 0.25, 0], real: '#e9e9e6' });
  const tips = Math.round(+v.exhaust_tips || 0);
  for (let i = 0; i < tips; i++) { const s = tips === 1 ? 1 : i % 2 ? 1 : -1, off = tips > 2 ? (i < 2 ? 0.35 : 0.5) : 0.4;
    add({ id: `exhaust-${i + 1}`, label: 'Exhaust tip', shape: 'cylinder', size: [0.09, 0.12, 0.09], pos: [-L / 2 + 0.03, gc + 0.12, s * W * off / 1.1], rot: [0, 0, 90], real: col.chrome }); }
  // mirrors, handles, rails, boards, spoiler
  for (const s of [-1, 1]) add({ id: `mirror-${s < 0 ? 'left' : 'right'}`, label: 'Door mirror', shape: 'box', size: [0.14, 0.11, 0.2], pos: [X(ws) - 0.2 - L / 2, belt + 0.07, s * (W / 2 * (1 - tumble * 0.15) + 0.08)], real: hex(C.mirrors, col.body) });
  for (const s of [-1, 1]) for (const [n, f] of [['front', 0.36], ['rear', 0.7]]) add({ id: `handle-${n}-${s < 0 ? 'left' : 'right'}`, label: 'Door handle', shape: 'box', size: [0.16, 0.03, 0.02], pos: [X(roofF + (roofR - roofF) * f) - 0.3 - L / 2, belt - 0.1, s * (W / 2 * (1 - tumble * 0.05) + 0.005)], real: col.chrome });
  if (rails) for (const s of [-1, 1]) add({ id: `rail-${s < 0 ? 'left' : 'right'}`, label: 'Roof rail', shape: 'box', size: [(roofR - roofF) * 0.92, 0.04, 0.035], pos: [X((roofF + roofR) / 2) - L / 2, roofTop + 0.025, s * cW * (1 - tumble) * 0.42], real: hex(C.rails, col.chrome) });
  if (v.running_boards) for (const s of [-1, 1]) add({ id: `board-${s < 0 ? 'left' : 'right'}`, label: 'Running board', shape: 'box', size: [WB - 2 * ar - 0.05, 0.04, 0.13], pos: [(xf + xr) / 2 - L / 2, gc + 0.03, s * (W / 2 + 0.03)], real: col.trim });
  if (v.spoiler) add({ id: 'spoiler', label: 'Roof spoiler', shape: 'box', size: [0.2, 0.04, cW * (1 - tumble) * 0.9], pos: [X(roofR) - L / 2 - 0.05, roofTop - 0.01, 0], real: col.body });
  return { parts, dims: { length: +L.toFixed(3), width: +W.toFixed(3), height: +H.toFixed(3), wheelbase: +WB.toFixed(3), wheel_diameter: +D.toFixed(3) } };
}

/** What the AI fills in for a vehicle (shown to it in the design rules). */
export const VEHICLE_RULES = `For a car, SUV, van, pickup or truck, answer with "vehicle" instead of drawing the body yourself: BYTESTEIN builds the body, glass, wheels, lights, grille, badge, mirrors, handles, plates, rails and exhausts from it, in the real shape. Use the REAL figures of that exact model and generation:
"vehicle": {"style": suv | sedan | hatchback | wagon | coupe | sports | pickup | van, "length", "width" (without mirrors), "height", "wheelbase", "front_overhang", "wheel_diameter" (whole tyre), "tyre_width", "ground_clearance",
 "bonnet_front_height" (top of the nose), "bonnet_rear_height" (bonnet at the windscreen), "windscreen_base" (distance from the front bumper), "roof_front" (from the front bumper to the top of the windscreen), "roof_rear" (to where the roof ends: on an SUV or estate almost the full length, e.g. 4.62 of 4.92; on a saloon where the rear glass starts), "rear_window_base" (to the bottom of the rear glass: on an SUV just behind roof_rear, e.g. 4.8; on a saloon the start of the boot lid), "tail_top_height" (top of the boot/tailgate below the glass), "beltline" (height of the bottom of the side windows), "nose_slope" (how far the top of the nose sits back, m), "tumblehome" (0-0.6, how much the cabin narrows), "roundness" (2 round - 8 boxy),
 "grille": {"width", "height", "shape": rect | hex | kidney | trapezoid}, "logo": true, "headlight": {"width", "height"}, "taillight": {"width", "height", "full_width": true/false},
 "roof_rails", "running_boards", "spoiler": true/false, "exhaust_tips": 0-4,
 "colors": {"body", "glass", "trim", "tyres", "rims", "headlights", "taillights", "grille", "chrome", "mirrors"} as "#rrggbb"} (all lengths in metres).
"parts" then holds ONLY extra details the builder doesn't make (special badges, light bars, spare wheel, bull bar, a sunroof…), placed with x along the length (front = +x, the body is centred at x = 0), y up from the ground, z across.`;
