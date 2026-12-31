// The lab's wider parts bin. Every part here is simulated from its real behaviour (datasheet figures and the
// standard textbook models: Shockley diodes, Ebers–Moll transistors, square-law MOSFETs, regulators that hold their
// output until they drop out, op-amps with real output swing), not just drawn. Steady DC, like the rest of the lab:
// a 555 is solved in its high and low states with its timing worked out from the parts around it; a motor is its
// running load; a servo reads the angle its pin asks for. Each entry says how it's built for the solver (build),
// what it reports (read) and what a good instructor would point out (check).

export const VT = 0.02585;
const sexp = (x) => (x < 40 ? Math.exp(x) : Math.exp(40) * (1 + x - 40)); // exp that stays finite (linear past e^40)
const dI = (v, is, n) => is * (sexp(v / (n * VT)) - 1);
const isFit = (vf, n, iRef) => iRef / Math.exp(vf / (n * VT));
const softplus = (x, s) => (x / s > 30 ? x : s * Math.log1p(Math.exp(x / s)));
const pos = (x) => softplus(x, 1e-4);
export const diodeModel = (vf, n = 2, iRef = 0.02) => ({ n, is: iRef / Math.exp(vf / (n * VT)) });
const A = (i) => { const a = Math.abs(i); return a >= 1 ? `${i.toFixed(2)} A` : a >= 1e-3 ? `${(i * 1e3).toFixed(1)} mA` : a >= 1e-6 ? `${(i * 1e6).toFixed(0)} µA` : '0 mA'; };
const V = (v) => `${Math.abs(v) < 0.01 ? '0' : v.toFixed(2)} V`;
const W = (p) => (Math.abs(p) >= 1 ? `${p.toFixed(2)} W` : `${(p * 1e3).toFixed(0)} mW`);
const pct = (x) => `${Math.round(x * 100)}%`;

/** "100µF", "10uF", "100nF", "0.1u", "104" (ceramic code) → farads */
export function parseFarads(v) {
  if (typeof v === 'number') return v > 1 ? v * 1e-6 : v;
  const s = String(v).trim().toLowerCase().replace(/\s|farads?|f$/g, '').replace('µ', 'u');
  const code = s.match(/^(\d)(\d)(\d)$/); if (code) return (+code[1] * 10 + +code[2]) * 10 ** +code[3] * 1e-12;
  const m = s.match(/^(\d+(?:\.\d+)?)([pnum]?)$/); if (!m) return NaN;
  return +m[1] * { '': 1, p: 1e-12, n: 1e-9, u: 1e-6, m: 1e-3 }[m[2]];
}
export const fmtF = (f) => (f >= 1e-6 ? `${+(f * 1e6).toFixed(2)} µF` : f >= 1e-9 ? `${+(f * 1e9).toFixed(1)} nF` : `${+(f * 1e12).toFixed(0)} pF`);

// ------------------------------------------------------------------ models with real figures
const BJT = { // Ebers–Moll; hFE typical from the datasheets
  '2N2222': { pol: 1, legs: ['E', 'B', 'C'], is: 1e-14, bf: 150, br: 3, n: 1, icMax: 0.6, pMax: 0.5, name: '2N2222 NPN transistor' },
  BC547: { pol: 1, legs: ['C', 'B', 'E'], is: 1.8e-14, bf: 290, br: 5, n: 1, icMax: 0.1, pMax: 0.5, name: 'BC547 NPN transistor' },
  TIP120: { pol: 1, legs: ['B', 'C', 'E'], is: 1.2e-14, bf: 1000, br: 5, n: 2, icMax: 5, pMax: 2, name: 'TIP120 Darlington (NPN)' },
  '2N2907': { pol: -1, legs: ['E', 'B', 'C'], is: 1e-14, bf: 150, br: 3, n: 1, icMax: 0.6, pMax: 0.4, name: '2N2907 PNP transistor' },
  BC557: { pol: -1, legs: ['C', 'B', 'E'], is: 1.8e-14, bf: 290, br: 5, n: 1, icMax: 0.1, pMax: 0.5, name: 'BC557 PNP transistor' },
};
const FET = { // square law fitted to the datasheet's threshold and on-resistance; pMax without a heatsink
  '2N7000': { pol: 1, legs: ['S', 'G', 'D'], vth: 2.1, k: 0.1, idMax: 0.2, pMax: 0.4, logic: true, name: '2N7000 N-channel MOSFET' },
  IRLZ44N: { pol: 1, legs: ['G', 'D', 'S'], vth: 1.5, k: 13, idMax: 47, pMax: 2, logic: true, name: 'IRLZ44N logic-level N-channel MOSFET' },
  IRF520: { pol: 1, legs: ['G', 'D', 'S'], vth: 3, k: 0.53, idMax: 9.2, pMax: 2, logic: false, name: 'IRF520 N-channel MOSFET' },
  IRF9540: { pol: -1, legs: ['G', 'D', 'S'], vth: 3, k: 0.71, idMax: 19, pMax: 2, logic: false, name: 'IRF9540 P-channel MOSFET' },
};
const REG = {
  '7805': { legs: ['IN', 'GND', 'OUT'], vout: 5, drop: 2, imax: 1.5, iq: 0.005, name: 'L7805 5 V regulator' },
  '7809': { legs: ['IN', 'GND', 'OUT'], vout: 9, drop: 2, imax: 1.5, iq: 0.005, name: 'L7809 9 V regulator' },
  'AMS1117-3.3': { legs: ['GND', 'OUT', 'IN'], vout: 3.3, drop: 1.1, imax: 0.8, iq: 0.005, name: 'AMS1117 3.3 V regulator' },
  LM317: { legs: ['ADJ', 'OUT', 'IN'], vref: 1.25, drop: 2, imax: 1.5, iq: 0.00005, name: 'LM317 adjustable regulator' },
};
const BJT_DIODE = diodeModel(0.72, 1.8, 0.01);

function bjtCurrents(vc, vb, ve, m) { // currents into C, B, E
  const s = m.pol, vbe = s * (vb - ve), vbc = s * (vb - vc), nvt = m.n * VT;
  const ef = sexp(vbe / nvt) - 1, er = sexp(vbc / nvt) - 1;
  const ic = m.is * (ef - er) - (m.is / m.br) * er, ib = (m.is / m.bf) * ef + (m.is / m.br) * er;
  return [s * ic, s * ib, -s * (ic + ib)];
}
const BODY = isFit(0.9, 1.5, 1);
function fetCurrents(vd, vg, vs, m) { // currents into D, G, S (with the body diode)
  const s = m.pol; vd *= s; vg *= s; vs *= s;
  const rev = vd < vs, hi = rev ? vs : vd, lo = rev ? vd : vs;
  const vov = softplus(vg - lo - m.vth, 0.03), vds = hi - lo;
  let id = vds < vov ? m.k * (vov * vds - (vds * vds) / 2) : (m.k / 2) * vov * vov;
  id *= 1 + 0.01 * vds; if (rev) id = -id;
  const ibd = dI(vs - vd, BODY, 1.5); // source → drain, through the body diode
  return [s * (id - ibd), 0, s * (-id + ibd)];
}
const smin = (a, b, k = 0.05) => (a + b - Math.sqrt((a - b) ** 2 + k * k)) / 2;

// a helper for LED-like checks (single LEDs live in circuit.js; these are the ones inside displays and RGB LEDs)
function ledCheck(add, id, what, i) {
  if (i > 0.03) add('danger', id, `${what} would burn out: ${A(i)} through it (about 20 mA is the most). Add a resistor in series (220–330 Ω on 5 V).`);
  else if (i > 0.022) add('warn', id, `${what} is driven hard, at ${A(i)}. Around 10–15 mA is kinder to it.`);
}

// ------------------------------------------------------------------ the catalogue
// build(c, L, E): L(k) is the node of leg k (or of pin '+'/'-' for things beside the bench). E.r(a, b, g), E.d(a, b, model, rs),
// E.nl(nodes, f) where f(voltages) gives the current flowing INTO the part at each node, E.wire(a, b).
export const PARTS = {
  zener: {
    name: 'Zener diode', prefix: 'ZD', legs: 2, legNames: ['anode', 'cathode (band)'],
    init: (op) => ({ volts: [3.3, 4.7, 5.1, 6.2, 9.1, 12].includes(+op.volts) ? +op.volts : 5.1 }),
    set: (c, op) => { if (op.volts) c.volts = +op.volts || c.volts; },
    build: (c, L, E) => { const isf = isFit(0.75, 1.8, 0.05), vz = c.volts; E.nl([L(0), L(1)], ([a, k]) => { const i = dI(a - k, isf, 1.8) - 0.01 * sexp((k - a - vz) / (5 * VT)); return [i, -i]; }); },
    read: (c, X) => { const v = X.v(0) - X.v(1), i = X.i(0); return { v, i, p: v * i, text: i < -1e-4 ? `holding ${V(-v)} (reverse) · ${A(-i)} · ${W(Math.abs(v * i))}` : `${V(v)} · ${A(i)}` }; },
    check: (c, R, add) => { if (Math.abs(R.p) > 1) add('danger', c.id, `${c.id} is overheating: ${W(Math.abs(R.p))} in a 1 W Zener. Use a bigger series resistor.`); else if (Math.abs(R.p) > 0.6) add('warn', c.id, `${c.id} runs hot: ${W(Math.abs(R.p))} of its 1 W.`); },
    describe: (c) => `${c.volts} V Zener diode, 1 W (anode, cathode); it holds ${c.volts} V when reverse-biased through a resistor`,
    shop: (c) => `zener diode ${c.volts}V`,
  },
  schottky: {
    name: 'Schottky diode (1N5819)', prefix: 'D', legs: 2, legNames: ['anode', 'cathode (band)'],
    build: (c, L, E) => E.d(L(0), L(1), diodeModel(0.45, 1.3, 1), 0.05),
    read: (c, X) => { const v = X.v(0) - X.v(1), i = X.i(0); return { v, i, p: v * i }; },
    check: (c, R, add) => { if (R.i > 1) add('danger', c.id, `${c.id} carries ${A(R.i)}, above its 1 A rating.`); },
    describe: () => '1N5819 Schottky diode, 1 A, about 0.45 V drop (anode, cathode)', shop: () => '1N5819 schottky diode',
  },
  ldr: {
    name: 'photoresistor (LDR)', prefix: 'LDR', legs: 2, legNames: ['leg 1', 'leg 2'],
    init: (op) => ({ light: Math.max(0, Math.min(1, op.light ?? 0.5)) }),
    set: (c, op) => { if (op.light != null) c.light = Math.max(0, Math.min(1, +op.light)); },
    ohms: (c) => 1e6 * (300 / 1e6) ** c.light, // GL5528: about 1 MΩ dark, a few hundred ohms in bright light
    build(c, L, E) { E.r(L(0), L(1), 1 / this.ohms(c)); },
    read(c, X) { const v = X.v(0) - X.v(1), i = X.i(0); return { v, i, p: v * i, text: `light ${pct(c.light)} → ${fmtR(this.ohms(c))} · ${V(v)} · ${A(i)}` }; },
    describe(c) { return `photoresistor (GL5528), light level ${pct(c.light)} so ${fmtR(this.ohms(c))}`; }, shop: () => 'LDR photoresistor GL5528',
  },
  thermistor: {
    name: 'NTC thermistor (10 kΩ)', prefix: 'TH', legs: 2, legNames: ['leg 1', 'leg 2'],
    init: (op) => ({ temp: Number.isFinite(+op.temp) ? +op.temp : 25 }),
    set: (c, op) => { if (op.temp != null && Number.isFinite(+op.temp)) c.temp = Math.max(-40, Math.min(150, +op.temp)); },
    ohms: (c) => 10000 * Math.exp(3950 * (1 / (c.temp + 273.15) - 1 / 298.15)), // B = 3950
    build(c, L, E) { E.r(L(0), L(1), 1 / this.ohms(c)); },
    read(c, X) { const v = X.v(0) - X.v(1), i = X.i(0); return { v, i, p: v * i, text: `${c.temp} °C → ${fmtR(this.ohms(c))} · ${V(v)} · ${A(i)}` }; },
    describe(c) { return `10 kΩ NTC thermistor (B 3950) at ${c.temp} °C, so ${fmtR(this.ohms(c))}`; }, shop: () => 'NTC thermistor 10k',
  },
  inductor: {
    name: 'inductor', prefix: 'L', legs: 2, legNames: ['leg 1', 'leg 2'],
    init: (op) => ({ value: op.value || '100µH' }),
    build: (c, L, E) => E.r(L(0), L(1), 1 / 0.5), // steady DC: just its winding resistance
    read: (c, X) => { const v = X.v(0) - X.v(1), i = X.i(0); return { v, i, p: v * i }; },
    describe: (c) => `${c.value} inductor (steady DC: just its 0.5 Ω winding)`, shop: (c) => `inductor ${c.value}`,
  },
  fuse: {
    name: 'fuse', prefix: 'F', legs: 2, legNames: ['leg 1', 'leg 2'],
    init: (op) => ({ amps: +op.amps || 0.5, blown: false }),
    set: (c, op) => { if (op.amps) c.amps = +op.amps; if (op.blown === false || op.replace) c.blown = false; },
    build: (c, L, E) => E.r(L(0), L(1), c.blown ? 1e-12 : 1 / 0.15),
    after: (c, X) => { if (!c.blown && Math.abs(X.i(0)) > c.amps) { c.blown = true; return true; } return false; },
    read: (c, X) => { const v = X.v(0) - X.v(1), i = X.i(0); return { v, i, p: v * i, text: c.blown ? `BLOWN · ${V(v)} across it` : `${A(i)} of its ${c.amps} A` }; },
    check: (c, R, add) => { if (c.blown) add('danger', c.id, `${c.id} has blown: more than ${c.amps} A tried to flow, so it cut the circuit. Find the short or the overload, then say “replace the fuse”.`); },
    describe: (c) => `${c.amps} A fuse${c.blown ? ' (BLOWN)' : ''}`, shop: (c) => `fuse ${c.amps}A 5x20mm with holder`,
  },
  bulb: {
    name: 'incandescent bulb', prefix: 'LAMP', legs: 2, legNames: ['leg 1', 'leg 2'],
    init: (op) => ({ volts: +op.volts || 6, watts: +op.watts || 1 }),
    build: (c, L, E) => { // a filament: its resistance rises as it heats (I ∝ V^0.55)
      const ir = c.watts / c.volts, f = (v) => Math.sign(v) * ir * (((v * v + 1e-4) ** 0.275 - 1e-4 ** 0.275) / c.volts ** 0.55);
      E.nl([L(0), L(1)], ([a, b]) => { const i = f(a - b); return [i, -i]; });
    },
    read: (c, X) => { const v = X.v(0) - X.v(1), i = X.i(0), p = v * i; return { v, i, p, bright: Math.min(1.5, Math.abs(p) / c.watts), text: `${V(v)} · ${A(i)} · ${W(Math.abs(p))} (${pct(Math.min(1.5, Math.abs(p) / c.watts))} of full brightness)` }; },
    check: (c, R, add) => { if (Math.abs(R.v) > c.volts * 1.3) add('danger', c.id, `${c.id} is a ${c.volts} V bulb on ${V(Math.abs(R.v))}: its filament will burn out.`); },
    describe: (c) => `${c.volts} V ${c.watts} W filament bulb`, shop: (c) => `${c.volts}V bulb with holder`,
  },
  motor: {
    name: 'DC motor (130 size)', prefix: 'M', legs: 2, legNames: ['terminal +', 'terminal −'],
    build: (c, L, E) => { // running, unloaded: ~0.15 A once it spins; starting it briefly draws V / 2.5 Ω
      E.nl([L(0), L(1)], ([a, b]) => { const v = a - b, i = 0.15 * Math.tanh(v / 0.375) + v * 0.004; return [i, -i]; });
    },
    read: (c, X) => { const v = X.v(0) - X.v(1), i = X.i(0), rpm = Math.max(0, (Math.abs(v) - 0.375) / 2.625 * 9000) * Math.sign(v);
      return { v, i, p: v * i, rpm, text: `${V(v)} · ${A(i)} running · about ${Math.round(Math.abs(rpm))} rpm${rpm < 0 ? ' (reversed)' : ''}` }; },
    check: (c, R, add, X) => {
      if (Math.abs(R.v) > 6.5) add('warn', c.id, `${c.id} is a 3–6 V motor on ${V(Math.abs(R.v))}: it will run hot and wear out fast.`);
      if (Math.abs(R.v) > 0.5 && !X.hasFlyback(c)) add('warn', c.id, `${c.id} has no flyback diode. When it's switched off it kicks back a voltage spike: put a 1N4007 across it (band towards +).`);
      if (Math.abs(R.v) > 0.5) add('info', c.id, `At start-up ${c.id} briefly draws up to about ${A(Math.abs(R.v) / 2.5)} before it gets going.`);
    },
    describe: () => 'small DC motor, 3–6 V (modelled as its running load; it draws much more for a moment at start-up)', shop: () => 'DC motor 3-6V',
  },
  speaker: {
    name: '8 Ω speaker', prefix: 'SPK', legs: 2, legNames: ['+', '−'],
    build: (c, L, E) => E.r(L(0), L(1), 1 / 8),
    read: (c, X) => { const v = X.v(0) - X.v(1), i = X.i(0); return { v, i, p: v * i }; },
    check: (c, R, add) => { if (Math.abs(R.p) > 0.5) add('danger', c.id, `${c.id} gets ${W(Math.abs(R.p))} of steady DC: speakers only want AC, and this will cook its coil. Drive it through a capacitor or an amplifier.`); },
    describe: () => '8 Ω 0.5 W speaker', shop: () => 'speaker 8 ohm 0.5W',
  },
  switch: {
    name: 'slide switch', prefix: 'S', legs: 2, legNames: ['leg 1', 'leg 2'],
    init: (op) => ({ on: !!op.on }), set: (c, op) => { if (op.on != null) c.on = !!op.on; },
    build: (c, L, E) => E.r(L(0), L(1), c.on ? 1 / 0.05 : 1e-12),
    read: (c, X) => ({ v: X.v(0) - X.v(1), i: X.i(0), p: 0, text: c.on ? `on · ${A(X.i(0))}` : `off · ${V(X.v(0) - X.v(1))} across it` }),
    describe: (c) => `on/off switch (${c.on ? 'on' : 'off'})`, shop: () => 'slide switch SPDT',
  },
  rgbled: {
    name: 'RGB LED (common cathode)', prefix: 'RGB', legs: 4, legNames: ['red', 'common cathode (longest)', 'green', 'blue'],
    build: (c, L, E) => { [[0, 2.0], [2, 3.0], [3, 3.1]].forEach(([k, vf]) => E.d(L(k), L(1), diodeModel(vf - 0.2, 2), 10, ['red', '', 'green', 'blue'][k])); },
    read: (c, X) => { const [r, g, b] = X.els.map((e) => X.cur(e)); return { v: 0, i: r + g + b, p: 0, rgb: [r, g, b].map((i) => Math.max(0, Math.min(1.4, i / 0.015))), text: `red ${A(r)} · green ${A(g)} · blue ${A(b)}` }; },
    check: (c, R, add, X) => X.els.forEach((e) => ledCheck(add, c.id, `${c.id}'s ${e.part} chip`, X.cur(e))),
    describe: () => 'RGB LED, common cathode, legs [red, common −, green, blue]', shop: () => 'RGB LED common cathode 5mm',
  },
  seg7: {
    name: '7-segment display (common cathode)', prefix: 'DISP', legs: 10, legNames: ['e', 'd', 'COM', 'c', 'DP', 'b', 'a', 'COM', 'f', 'g'],
    build: (c, L, E) => { E.wire(L(2), L(7)); [6, 5, 3, 1, 0, 8, 9, 4].forEach((k) => E.d(L(k), L(2), diodeModel(1.8, 2), 10, PARTS.seg7.legNames[k])); },
    read: (c, X) => { const seg = {}; X.els.filter((e) => e.kind === 'd').forEach((e) => { seg[e.part] = Math.max(0, Math.min(1.4, X.cur(e) / 0.012)); });
      const lit = Object.entries(seg).filter(([, b]) => b > 0.04).map(([k]) => k); return { v: 0, i: X.els.filter((e) => e.kind === 'd').reduce((s, e) => s + X.cur(e), 0), p: 0, seg, text: lit.length ? `segments lit: ${lit.join(' ')}${digitOf(lit) != null ? ` → shows “${digitOf(lit)}”` : ''}` : 'dark' }; },
    check: (c, R, add, X) => X.els.filter((e) => e.kind === 'd').forEach((e) => ledCheck(add, c.id, `${c.id} segment ${e.part}`, X.cur(e))),
    describe: () => '7-segment display 5161AS, common cathode; legs in pin order 1-10 = [e, d, COM, c, DP, b, a, COM, f, g]', shop: () => '7 segment display common cathode 0.56',
  },
  npn: {
    name: 'NPN transistor', prefix: 'Q', legs: 3,
    init: (op) => ({ model: BJT[String(op.model || '').toUpperCase()]?.pol === 1 ? String(op.model).toUpperCase() : '2N2222' }),
    legNames: (c) => BJT[c.model].legs.map((l) => ({ E: 'emitter', B: 'base', C: 'collector' }[l])),
    build: (c, L, E) => { const m = BJT[c.model], k = (n) => L(m.legs.indexOf(n)); E.nl([k('C'), k('B'), k('E')], ([vc, vb, ve]) => bjtCurrents(vc, vb, ve, m), 'bjt'); },
    read: (c, X) => bjtRead(c, X), check: (c, R, add, X) => bjtCheck(c, R, add, X),
    describe: (c) => `${BJT[c.model].name}, legs [${BJT[c.model].legs.join(', ')}]`, shop: (c) => `${c.model} transistor`,
  },
  pnp: {
    name: 'PNP transistor', prefix: 'Q', legs: 3,
    init: (op) => ({ model: BJT[String(op.model || '').toUpperCase()]?.pol === -1 ? String(op.model).toUpperCase() : '2N2907' }),
    legNames: (c) => BJT[c.model].legs.map((l) => ({ E: 'emitter', B: 'base', C: 'collector' }[l])),
    build: (c, L, E) => { const m = BJT[c.model], k = (n) => L(m.legs.indexOf(n)); E.nl([k('C'), k('B'), k('E')], ([vc, vb, ve]) => bjtCurrents(vc, vb, ve, m), 'bjt'); },
    read: (c, X) => bjtRead(c, X), check: (c, R, add, X) => bjtCheck(c, R, add, X),
    describe: (c) => `${BJT[c.model].name}, legs [${BJT[c.model].legs.join(', ')}]`, shop: (c) => `${c.model} transistor`,
  },
  nmos: {
    name: 'N-channel MOSFET', prefix: 'Q', legs: 3,
    init: (op) => ({ model: FET[String(op.model || '').toUpperCase()]?.pol === 1 ? String(op.model).toUpperCase() : 'IRLZ44N' }),
    legNames: (c) => FET[c.model].legs.map((l) => ({ G: 'gate', D: 'drain', S: 'source' }[l])),
    build: (c, L, E) => { const m = FET[c.model], k = (n) => L(m.legs.indexOf(n)); E.nl([k('D'), k('G'), k('S')], ([d, g, s]) => fetCurrents(d, g, s, m), 'fet'); },
    read: (c, X) => fetRead(c, X), check: (c, R, add, X) => fetCheck(c, R, add, X),
    describe: (c) => `${FET[c.model].name}, legs [${FET[c.model].legs.join(', ')}], gate threshold about ${FET[c.model].vth} V`, shop: (c) => `${c.model} mosfet`,
  },
  pmos: {
    name: 'P-channel MOSFET', prefix: 'Q', legs: 3,
    init: () => ({ model: 'IRF9540' }),
    legNames: (c) => FET[c.model].legs.map((l) => ({ G: 'gate', D: 'drain', S: 'source' }[l])),
    build: (c, L, E) => { const m = FET[c.model], k = (n) => L(m.legs.indexOf(n)); E.nl([k('D'), k('G'), k('S')], ([d, g, s]) => fetCurrents(d, g, s, m), 'fet'); },
    read: (c, X) => fetRead(c, X), check: (c, R, add, X) => fetCheck(c, R, add, X),
    describe: (c) => `${FET[c.model].name}, legs [${FET[c.model].legs.join(', ')}]; on when the gate is ${FET[c.model].vth} V or more below the source`, shop: () => 'IRF9540 mosfet',
  },
  reg: {
    name: 'voltage regulator', prefix: 'U', legs: 3,
    init: (op) => { const m = String(op.model || '').toUpperCase().replace(/^L(?=78)/, ''); return { model: REG[m] ? m : /3\.?3|1117/.test(m) ? 'AMS1117-3.3' : /317/.test(m) ? 'LM317' : /9/.test(m) ? '7809' : '7805' }; },
    legNames: (c) => REG[c.model].legs.map((l) => ({ IN: 'input', GND: 'ground', OUT: 'output', ADJ: 'adjust' }[l])),
    build: (c, L, E, ctx) => {
      const m = REG[c.model], k = (n) => L(m.legs.indexOf(n)), cc = ctx.state(c, 'cc');
      E.nl([k('IN'), k(m.vref ? 'ADJ' : 'GND'), k('OUT')], ([vin, vg, vo]) => {
        const want = m.vref ? vg + m.vref : vg + m.vout, can = vin - m.drop, target = smin(want, can);
        const isrc = cc ? m.imax : (target - vo) / 0.02; // holds its voltage; past its current limit it gives just that current
        const iq = m.iq * Math.tanh(Math.max(0, vin - vg) / 0.5);
        if (m.vref) return [isrc + iq, -iq, -isrc]; // LM317: ~50 µA flows out of ADJ
        return [pos(isrc) + iq, -(pos(isrc) + iq - isrc), -isrc];
      }, 'reg');
    },
    after: (c, X) => { const m = REG[c.model], cc = X.state(c, 'cc'), io = -X.i(m.legs.indexOf('OUT')), want = m.vref ? X.v(m.legs.indexOf('ADJ')) + m.vref : X.v(m.legs.indexOf('GND')) + m.vout;
      const next = cc ? X.v(m.legs.indexOf('OUT')) >= want - 0.01 ? false : true : io > m.imax; if (next !== cc) { X.setState(c, next, 'cc'); return true; } return false; },
    read: (c, X) => { const m = REG[c.model], k = (n) => m.legs.indexOf(n), vin = X.v(k('IN')), vo = X.v(k('OUT')), vg = m.vref ? X.vGnd() : X.v(k('GND')), io = -X.i(k('OUT')), p = (vin - vo) * io;
      return { v: vo - vg, i: io, p, vin: vin - vg, text: `in ${V(vin - vg)} → out ${V(vo - vg)} · ${A(io)} · ${W(p)} of heat` }; },
    check: (c, R, add) => {
      const m = REG[c.model];
      if (R.vin < 0.5) return;
      if (!m.vref && R.vin < m.vout + m.drop - 0.05) add('warn', c.id, `${c.id} is dropping out: it needs at least ${V(m.vout + m.drop)} in to give a steady ${m.vout} V, and gets ${V(R.vin)}.`);
      if (R.p > 2) add('danger', c.id, `${c.id} is burning ${W(R.p)} as heat: without a heatsink it will hit its thermal shutdown. Lower the input voltage or add a heatsink.`);
      else if (R.p > 1) add('warn', c.id, `${c.id} turns ${W(R.p)} into heat: it'll be too hot to touch. A small heatsink helps.`);
      if (R.i > m.imax * 0.95) add('danger', c.id, `${c.id} is at its ${m.imax} A current limit.`);
    },
    describe: (c) => `${REG[c.model].name}, legs [${REG[c.model].legs.join(', ')}]${c.model === 'LM317' ? '; output = 1.25 V × (1 + R2/R1), R1 from OUT to ADJ, R2 from ADJ to ground' : ''}`,
    shop: (c) => (c.model === 'AMS1117-3.3' ? 'AMS1117 3.3V regulator' : `${c.model} voltage regulator`),
  },
  opamp: {
    name: 'LM358 dual op-amp', prefix: 'U', legs: 8, legNames: ['OUT A', 'IN A −', 'IN A +', 'GND', 'IN B +', 'IN B −', 'OUT B', 'VCC'],
    // linear while it amplifies (gain 100 000), pinned to its output limit once it saturates (decided between passes)
    build: (c, L, E, ctx) => { [[0, 2, 1], [6, 4, 5]].forEach(([o, p, n], h) => { const mode = ctx.state(c, h ? 'B' : 'A') || 'lin';
      E.nl([L(o), L(p), L(n), L(7), L(3)], ([vo, vp, vn, vcc, gnd]) => {
        const hi = vcc - 1.5, lo = gnd + 0.02, target = hi <= lo ? gnd : mode === 'hi' ? hi : mode === 'lo' ? lo : (hi + lo) / 2 + 1e5 * (vp - vn);
        const isrc = (target - vo) / 100, iq = 0.00035 * Math.tanh(Math.max(0, vcc - gnd)), iv = iq + pos(isrc);
        return [-isrc, 0, 0, iv, -(iv - isrc)];
      }, h ? 'B' : 'A'); }); },
    after: (c, X) => { let changed = false;
      [[2, 1, 'A'], [4, 5, 'B']].forEach(([p, n, h]) => { const hi = X.v(7) - 1.5, lo = X.v(3) + 0.02, want = (hi + lo) / 2 + 1e5 * (X.v(p) - X.v(n)), mode = X.state(c, h) || 'lin';
        const next = hi <= lo ? 'lin' : mode === 'hi' ? (want < hi ? 'lin' : 'hi') : mode === 'lo' ? (want > lo ? 'lin' : 'lo') : want > hi ? 'hi' : want < lo ? 'lo' : 'lin'; if (next !== mode) { X.setState(c, next, h); changed = true; } });
      return changed; },
    read: (c, X) => { const g = X.v(3); return { v: X.v(7) - g, i: X.i(7), p: (X.v(7) - g) * X.i(7), text: `A: + ${V(X.v(2) - g)} − ${V(X.v(1) - g)} → out ${V(X.v(0) - g)} · B: out ${V(X.v(6) - g)}` }; },
    check: (c, R, add, X) => {
      if (R.v < 3) add('info', c.id, `${c.id} needs power: VCC (pin 8) to + and GND (pin 4) to −. It works from 3 to 32 V.`);
      else { const g = X.v(3); if (X.v(0) - g > R.v - 1.6 || X.v(6) - g > R.v - 1.6) add('info', c.id, `${c.id}'s output can only swing up to about 1.5 V below its supply (${V(R.v - 1.5)} here), so it's saturated.`); }
      [[2, 1, 'A'], [4, 5, 'B']].forEach(([p, n, h]) => { if (!X.touched(p) && !X.touched(n)) return; if (!X.touched(p) || !X.touched(n)) add('warn', c.id, `${c.id} half ${h} has an input left floating; tie unused inputs to a fixed voltage.`); });
    },
    describe: () => 'LM358 dual op-amp (DIP-8, straddles the middle gap); legs in pin order 1-8 = [OUT A, IN A−, IN A+, GND, IN B+, IN B−, OUT B, VCC]', shop: () => 'LM358 op amp',
  },
  timer555: {
    name: '555 timer', prefix: 'U', legs: 8, legNames: ['GND', 'TRIG', 'OUT', 'RESET', 'CTRL', 'THR', 'DIS', 'VCC'],
    build: (c, L, E, ctx) => {
      const t = ctx.timing(c), high = !!t && ctx.phase === 'on';
      E.r(L(7), L(4), 1 / 5000); E.r(L(4), L(0), 1 / 10000); // the internal divider sets CTRL at 2/3 VCC
      if (t && !high) E.r(L(6), L(0), 1 / 10); // discharge transistor on while the output is low
      E.nl([L(2), L(7), L(0)], ([vo, vcc, g]) => {
        const target = high ? vcc - 1.7 : g + 0.1, isrc = (target - vo) / 10, iq = 0.0012 * Math.max(0, vcc - g);
        const iv = iq + pos(isrc); return [-isrc, iv, -(iv - isrc)];
      }, 'out');
    },
    read: (c, X) => { const t = X.timing(c), g = X.v(0); return { v: X.v(7) - g, i: X.i(7), p: 0, timing: t, text: t ? `astable · ${t.f >= 1 ? t.f.toFixed(2) + ' Hz' : (1 / t.f).toFixed(2) + ' s a cycle'} · high ${pct(t.duty)} of the time · out now ${V(X.v(2) - g)}` : `not wired as an oscillator · out ${V(X.v(2) - g)}` }; },
    check: (c, R, add, X) => {
      if (Math.abs(X.i(2)) > 0.2) add('danger', c.id, `${c.id}'s output gives ${A(Math.abs(X.i(2)))}, over the 200 mA a 555 can drive.`);
      if (R.v < 4.4) add('info', c.id, `${c.id} needs 4.5–16 V: VCC (pin 8) to +, GND (pin 1) to −.`);
      if (!R.timing && R.v > 4) add('info', c.id, `I simulate the 555 as an astable oscillator: R1 from VCC (8) to DIS (7), R2 from DIS to THR (6), THR joined to TRIG (2), and a capacitor from there to ground. Wire it that way and I'll work out its timing.`);
      if (R.v > 4 && !X.sameNet(3, 7)) add('warn', c.id, `${c.id}'s RESET (pin 4) isn't tied to VCC: left floating it can stop the timer at random.`);
    },
    describe: () => 'NE555 timer (DIP-8, straddles the middle gap); legs in pin order 1-8 = [GND, TRIG, OUT, RESET, CTRL, THR, DIS, VCC]', shop: () => 'NE555 timer',
  },
  relay: {
    name: '5 V relay (SRD-05VDC)', prefix: 'K', legs: 5, legNames: ['coil 1', 'coil 2', 'COM', 'NO', 'NC'],
    build: (c, L, E, ctx) => { E.r(L(0), L(1), 1 / 70, 'coil'); const on = ctx.state(c); E.r(L(2), L(on ? 3 : 4), 1 / 0.05, 'contact'); },
    after: (c, X) => { const i = Math.abs(X.cur(X.els.find((e) => e.part === 'coil'))), on = X.state(c), want = i > 0.053 ? true : i < 0.007 ? false : on; if (want !== on) { X.setState(c, want); return true; } return false; },
    read: (c, X) => { const coil = X.els.find((e) => e.part === 'coil'), con = X.els.find((e) => e.part === 'contact'), on = X.state(c); return { v: X.v(0) - X.v(1), i: X.cur(coil), p: 0, on, contactI: X.cur(con), text: `coil ${A(Math.abs(X.cur(coil)))} → ${on ? 'clicked ON: COM joined to NO' : 'off: COM joined to NC'} · contacts carry ${A(Math.abs(X.cur(con)))}` }; },
    check: (c, R, add, X) => {
      const ic = Math.abs(R.i);
      if (ic > 0.001 && ic < 0.053 && !R.on) add('warn', c.id, `${c.id}'s coil only gets ${A(ic)}; it needs about 53 mA (3.75 V) to pull in.`);
      if (ic > 0.005 && !X.hasFlyback(c, 0, 1)) add('warn', c.id, `${c.id}'s coil has no flyback diode. Put a 1N4007 across the coil (band towards +), or the spike when it switches off can kill the transistor or pin driving it.`);
      if (Math.abs(R.contactI) > 10) add('danger', c.id, `${c.id}'s contacts carry ${A(Math.abs(R.contactI))}, over their 10 A rating.`);
    },
    describe: () => '5 V relay SRD-05VDC: coil 70 Ω, needs ~53 mA to pull in; legs [coil 1, coil 2, COM, NO, NC]', shop: () => 'relay 5V SRD-05VDC',
  },
  servo: {
    name: 'SG90 micro servo', prefix: 'SERVO', legs: 3, legNames: ['GND (brown)', 'V+ (red)', 'signal (orange)'],
    build: (c, L, E) => E.r(L(1), L(0), 1 / 500, 'power'), // holding still it draws ~10 mA
    read: (c, X) => { const v = X.v(1) - X.v(0), sig = X.servoPin(c); return { v, i: X.i(1), p: 0, angle: sig?.angle ?? null, text: `${V(v)} supply · ${sig ? `holding ${sig.angle}° (from ${sig.pin})` : 'no servo signal'}` }; },
    check: (c, R, add, X) => {
      if (R.v > 0.5 && R.v < 4.5) add('warn', c.id, `${c.id} gets ${V(R.v)}; an SG90 wants 4.8–6 V.`);
      if (R.v > 6.5) add('danger', c.id, `${c.id} gets ${V(R.v)}; above 6 V an SG90 can burn out.`);
      if (R.v > 4 && R.angle == null && X.touched(2)) add('info', c.id, `${c.id}'s signal wire isn't on a pin set up as a servo. Say “set pin 9 to servo at 90 degrees”.`);
      if (R.v > 4) add('info', c.id, `Holding still ${c.id} draws ~10 mA, but moving it can take 250 mA or more; for more than one servo use a separate 5 V supply.`);
    },
    describe: () => 'SG90 micro servo, legs [GND, V+, signal]; drive the signal from a pin set to servo mode with an angle', shop: () => 'SG90 servo',
  },
  // beside the bench, with + and − terminals like a battery
  supply: {
    name: 'bench power supply', prefix: 'PSU', offboard: true,
    init: (op) => ({ volts: Math.max(0, Math.min(30, +op.volts || 5)), amps: Math.max(0.01, Math.min(5, +op.amps || 1)) }),
    set: (c, op) => { if (op.volts != null) c.volts = Math.max(0, Math.min(30, +op.volts)); if (op.amps != null) c.amps = Math.max(0.01, Math.min(5, +op.amps)); },
    build: (c, L, E, ctx) => { const cc = ctx.state(c, 'cc'); E.nl([`${c.id}.+`, `${c.id}.-`], ([p, m]) => { const isrc = cc ? c.amps : (c.volts - (p - m)) / 0.005; return [-isrc, isrc]; }, 'out'); },
    after: (c, X) => { const cc = X.state(c, 'cc'), i = -X.i(0), v = X.pv('+') - X.pv('-'), next = cc ? v < c.volts - 0.001 : i > c.amps; if (next !== cc) { X.setState(c, next, 'cc'); return true; } return false; },
    read: (c, X) => { const v = X.pv('+') - X.pv('-'), i = -X.i(0); return { v, i, p: v * i, cc: i > c.amps * 0.97, text: `${V(v)} · ${A(i)} ${i > c.amps * 0.97 ? '· CURRENT LIMIT (CC)' : '(CV)'} · set ${c.volts} V, limit ${c.amps} A` }; },
    check: (c, R, add) => { if (R.cc) add('warn', c.id, `${c.id} has hit its ${c.amps} A current limit, so its voltage has dropped to ${V(R.v)}. Something is drawing too much, or there's a short.`); },
    describe: (c) => `bench power supply set to ${c.volts} V with a ${c.amps} A current limit; terminals ${c.id}.+ and ${c.id}.-`, shop: () => 'adjustable DC power supply 30V 5A',
  },
  solar: {
    name: 'solar panel (6 V 1 W)', prefix: 'PV', offboard: true,
    init: (op) => ({ light: Math.max(0, Math.min(1, op.light ?? 0.8)) }),
    set: (c, op) => { if (op.light != null) c.light = Math.max(0, Math.min(1, +op.light)); },
    build: (c, L, E) => { const i0 = 0.17 / Math.exp(6.4 / (12 * 1.3 * VT)); E.nl([`${c.id}.+`, `${c.id}.-`], ([p, m]) => { const ig = 0.17 * c.light - dI(p - m, i0, 12 * 1.3); return [-ig, ig]; }, 'out'); },
    read: (c, X) => { const v = X.pv('+') - X.pv('-'), i = -X.i(0); return { v, i, p: v * i, text: `sunlight ${pct(c.light)} · ${V(v)} · ${A(i)} · ${W(v * i)}` }; },
    describe: (c) => `6 V 1 W solar panel in ${pct(c.light)} sunlight; terminals ${c.id}.+ and ${c.id}.-`, shop: () => 'solar panel 6V 1W',
  },
};
function fmtR(r) { return r >= 1e6 ? `${+(r / 1e6).toFixed(2)} MΩ` : r >= 1e3 ? `${+(r / 1e3).toFixed(1)} kΩ` : `${+r.toFixed(0)} Ω`; }
const DIGITS = { abcdef: 0, bc: 1, abdeg: 2, abcdg: 3, bcfg: 4, acdfg: 5, acdefg: 6, abc: 7, abcdefg: 8, abcdfg: 9 };
function digitOf(lit) { const k = lit.filter((x) => x !== 'DP').sort().join(''); return k in DIGITS ? DIGITS[k] : null; }

function bjtRead(c, X) {
  const m = BJT[c.model], at = (n) => m.legs.indexOf(n), ic = X.i(at('C')), ib = X.i(at('B')), vce = X.v(at('C')) - X.v(at('E')), vbe = X.v(at('B')) - X.v(at('E'));
  const p = vce * ic + vbe * ib, s = m.pol, sat = s * ic > 1e-4 && s * vce < 0.3, off = Math.abs(ic) < 1e-5;
  return { v: vce, i: ic, ib, vbe, p, region: off ? 'off' : sat ? 'saturated (fully on)' : 'active (amplifying)', text: `${off ? 'off' : sat ? 'fully on' : 'amplifying'} · Ic ${A(Math.abs(ic))} · Ib ${A(Math.abs(ib))} · Vce ${V(s * vce)} · ${W(Math.abs(p))}` };
}
function bjtCheck(c, R, add, X) {
  const m = BJT[c.model];
  if (Math.abs(R.ib) > 0.03) add('danger', c.id, `${c.id}'s base takes ${A(Math.abs(R.ib))}: the base needs a resistor (about 1 kΩ from an Arduino pin), or the transistor and the pin will be damaged.`);
  if (Math.abs(R.i) > m.icMax) add('danger', c.id, `${c.id} carries ${A(Math.abs(R.i))}, above the ${m.icMax} A a ${c.model} can take.`);
  if (Math.abs(R.p) > m.pMax) add('danger', c.id, `${c.id} is overheating: ${W(Math.abs(R.p))}, more than its ${m.pMax} W.`);
  else if (Math.abs(R.p) > m.pMax * 0.6) add('warn', c.id, `${c.id} runs hot: ${W(Math.abs(R.p))} of its ${m.pMax} W.`);
  if (R.region.startsWith('active') && Math.abs(R.i) > 0.02 && Math.abs(R.p) > 0.1) add('info', c.id, `${c.id} isn't fully on, so it's wasting power as heat. For switching, give the base more current (a smaller base resistor).`);
  void X;
}
function fetRead(c, X) {
  const m = FET[c.model], at = (n) => m.legs.indexOf(n), id = X.i(at('D')), vds = X.v(at('D')) - X.v(at('S')), vgs = X.v(at('G')) - X.v(at('S')), p = vds * id, s = m.pol;
  const on = s * vgs > m.vth + 0.3;
  return { v: vds, i: id, vgs, p, on, text: `gate ${V(vgs)} (threshold ${s < 0 ? '−' : ''}${m.vth} V) → ${on ? 'on' : 'off'} · ${A(Math.abs(id))} · Vds ${V(vds)} · ${W(Math.abs(p))}` };
}
function fetCheck(c, R, add, X) {
  const m = FET[c.model], g = m.legs.indexOf('G');
  if (!X.touched(g)) add('warn', c.id, `${c.id}'s gate is floating: it can turn on by itself. Add a 10 kΩ resistor from gate to source.`);
  if (Math.abs(R.i) > m.idMax) add('danger', c.id, `${c.id} carries ${A(Math.abs(R.i))}, over its ${m.idMax} A rating.`);
  if (Math.abs(R.p) > m.pMax) add('danger', c.id, `${c.id} is overheating: ${W(Math.abs(R.p))} without a heatsink (about ${m.pMax} W is the limit).${!m.logic && Math.abs(R.vgs) < 7 ? ` A ${c.model} needs about 10 V on its gate to switch fully on; from a 5 V pin use a logic-level MOSFET like the IRLZ44N.` : ''}`);
  else if (Math.abs(R.p) > m.pMax * 0.5) add('warn', c.id, `${c.id} runs hot: ${W(Math.abs(R.p))}.${!m.logic && Math.abs(R.vgs) < 7 ? ` It isn't fully on with ${V(Math.abs(R.vgs))} on the gate: it's not a logic-level part.` : ''}`);
  if (!m.logic && R.on && Math.abs(R.vgs) < 7 && Math.abs(R.v) > 0.3 && Math.abs(R.i) > 0.05) add('warn', c.id, `${c.id} isn't fully on: a ${c.model} needs about 10 V on its gate, and gets ${V(Math.abs(R.vgs))}, so ${V(Math.abs(R.v))} is lost across it. From a 5 V pin use a logic-level MOSFET like the IRLZ44N.`);
  if (Math.abs(R.vgs) > 20) add('danger', c.id, `${c.id}'s gate gets ${V(Math.abs(R.vgs))}: over ±20 V breaks the gate.`);
}

/** The words people use → a part type (and model). */
export function normType(t) {
  const s = String(t || '').toLowerCase();
  const m = s.match(/2n2222|bc547|tip120|2n2907|bc557|2n7000|irlz44n?|irf520|irf9540|7805|7809|1117|lm317/);
  const model = m ? m[0].toUpperCase().replace(/^IRLZ44$/, 'IRLZ44N') : null;
  if (/zener/.test(s)) return { type: 'zener' };
  if (/schottky|1n5819/.test(s)) return { type: 'schottky' };
  if (/rgb/.test(s)) return { type: 'rgbled' };
  if (/seg|digit display|7 ?seg/.test(s)) return { type: 'seg7' };
  if (/ldr|photo ?res|light sensor|light.dependent/.test(s)) return { type: 'ldr' };
  if (/thermistor|ntc|temperature sensor/.test(s)) return { type: 'thermistor' };
  if (/inductor|choke|coil(?! relay)/.test(s) && !/relay/.test(s)) return { type: 'inductor' };
  if (/fuse/.test(s)) return { type: 'fuse' };
  if (/bulb|lamp|incandescent/.test(s)) return { type: 'bulb' };
  if (/servo|sg90/.test(s)) return { type: 'servo' };
  if (/motor/.test(s)) return { type: 'motor' };
  if (/speaker/.test(s)) return { type: 'speaker' };
  if (/relay/.test(s)) return { type: 'relay' };
  if (/555|timer/.test(s)) return { type: 'timer555' };
  if (/op.?amp|lm358|comparator/.test(s)) return { type: 'opamp' };
  if (/regulat|7805|7809|1117|lm317/.test(s)) return { type: 'reg', model };
  if (/p.?channel|pmos|irf9540/.test(s)) return { type: 'pmos', model };
  if (/mosfet|n.?channel|nmos|2n7000|irlz|irf520/.test(s)) return { type: 'nmos', model };
  if (/pnp|2n2907|bc557/.test(s)) return { type: 'pnp', model };
  if (/transistor|npn|bjt|2n2222|bc547|tip120|darlington/.test(s)) return { type: 'npn', model };
  if (/bench|power supply|psu|lab supply/.test(s)) return { type: 'supply' };
  if (/solar|photovoltaic/.test(s)) return { type: 'solar' };
  if (/slide switch|toggle|on.?off switch|^switch$/.test(s)) return { type: 'switch' };
  return null;
}
export const legNamesOf = (c) => { const p = PARTS[c.type]; return typeof p?.legNames === 'function' ? p.legNames(c) : p?.legNames; };
export const legCount = (c) => PARTS[c.type]?.legs;
