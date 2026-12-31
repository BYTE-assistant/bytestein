// The electronics lab's simulator: a breadboard's hidden metal strips, real part figures, and a DC circuit solver
// (modified nodal analysis, with Newton's method for LEDs and diodes). Every number BYTESTEIN reports about a circuit
// comes from here: it never makes readings up. Limits: steady DC only (a capacitor is shown fully charged, a
// blinking pin is solved in its on and off states, PWM is an average), ideal breadboard contacts.

import { PARTS, normType, parseFarads, fmtF, legNamesOf } from './parts.js';
export { PARTS };

// ------------------------------------------------------------------ parts and their real figures
export const BOARDS = {
  full: { name: 'full-size breadboard (830 tie points)', cols: 63, size: [165.1, 8.5, 54.6] },
  half: { name: 'half-size breadboard (400 tie points)', cols: 30, size: [82.5, 8.5, 54.6] },
};
export const LED_COLOURS = { // forward voltage at 20 mA, typical 5 mm LEDs
  red: { vf: 2.0, hex: '#ff2a2a' }, orange: { vf: 2.05, hex: '#ff7a1a' }, yellow: { vf: 2.1, hex: '#ffd21a' }, green: { vf: 2.2, hex: '#2aff5a' },
  blue: { vf: 3.1, hex: '#2a7aff' }, white: { vf: 3.1, hex: '#f4f8ff' }, pink: { vf: 3.1, hex: '#ff6ad5' }, purple: { vf: 3.2, hex: '#a85aff' },
  infrared: { vf: 1.3, hex: '#6a1030' }, uv: { vf: 3.4, hex: '#8a40ff' },
};
export const BATTERIES = { 9: { name: '9 V battery', r: 1.7 }, 1.5: { name: 'AA cell (1.5 V)', r: 0.15 }, 3: { name: '2 × AA pack (3 V)', r: 0.3 }, 4.5: { name: '3 × AA pack (4.5 V)', r: 0.45 }, 6: { name: '4 × AA pack (6 V)', r: 0.6 }, 3.7: { name: '3.7 V Li-ion cell', r: 0.1 }, 12: { name: '12 V supply', r: 0.2 } };
export const BOARDS_MCU = {
  uno: { name: 'Arduino Uno R3', vcc: 5, digital: 14, analog: 6, size: [68.6, 1.6, 53.4], pinMax: 0.04, pinRec: 0.02, pwm: [3, 5, 6, 9, 10, 11] },
  nano: { name: 'Arduino Nano', vcc: 5, digital: 14, analog: 8, size: [43.2, 1.6, 18.5], pinMax: 0.04, pinRec: 0.02, pwm: [3, 5, 6, 9, 10, 11] },
  mega: { name: 'Arduino Mega 2560', vcc: 5, digital: 54, analog: 16, size: [101.6, 1.6, 53.3], pinMax: 0.04, pinRec: 0.02, pwm: [2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 44, 45, 46] },
  esp32: { name: 'ESP32 DevKit', vcc: 3.3, digital: 40, analog: 0, size: [51, 1.6, 28], pinMax: 0.04, pinRec: 0.02, pwm: [] },
  pi: { name: 'Raspberry Pi 4', vcc: 3.3, digital: 28, analog: 0, size: [85, 1.6, 56], pinMax: 0.016, pinRec: 0.008, pwm: [] },
};
export const TYPES = {
  resistor: { legs: 2, name: 'resistor' }, led: { legs: 2, name: 'LED' }, diode: { legs: 2, name: 'diode (1N4007)' }, button: { legs: 4, name: 'push button' },
  pot: { legs: 3, name: 'potentiometer' }, capacitor: { legs: 2, name: 'capacitor' }, buzzer: { legs: 2, name: 'active buzzer' }, wirelink: { legs: 2, name: 'jumper' },
};
const PREFIX = { resistor: 'R', led: 'LED', diode: 'D', button: 'SW', pot: 'POT', capacitor: 'C', buzzer: 'BZ', battery: 'BAT', uno: 'UNO', nano: 'NANO', mega: 'MEGA', esp32: 'ESP', pi: 'PI' };

/** "220", "4.7k", "1M", "10 kΩ" → ohms */
export function parseOhms(v) {
  if (typeof v === 'number') return v;
  const m = String(v).trim().toLowerCase().replace(/ohms?|Ω|\s/g, '').match(/^(\d+(?:\.\d+)?)([kmr]?)(\d*)$/);
  if (!m) return NaN;
  const mult = { '': 1, r: 1, k: 1e3, m: 1e6 }[m[2]];
  return parseFloat(m[1] + (m[3] ? '.' + m[3] : '')) * mult;
}
export const fmtOhms = (r) => (r >= 1e6 ? `${+(r / 1e6).toFixed(2)} MΩ` : r >= 1e3 ? `${+(r / 1e3).toFixed(2)} kΩ` : `${+r.toFixed(1)} Ω`);
export const fmtV = (v) => `${Math.abs(v) < 0.01 ? '0' : v.toFixed(2)} V`;
export const fmtA = (i) => { const a = Math.abs(i); return a >= 1 ? `${i.toFixed(2)} A` : a >= 1e-3 ? `${(i * 1e3).toFixed(1)} mA` : a >= 1e-6 ? `${(i * 1e6).toFixed(0)} µA` : '0 mA'; };
export const fmtW = (p) => { const a = Math.abs(p); return a >= 1 ? `${p.toFixed(2)} W` : `${(p * 1e3).toFixed(1)} mW`; };
/** The colour bands of a resistor value (4-band, 5 %). */
export function bands(ohms) {
  const C = ['black', 'brown', 'red', 'orange', 'yellow', 'green', 'blue', 'violet', 'grey', 'white'];
  if (!(ohms > 0)) return ['black', 'black', 'black', 'gold'];
  let e = Math.floor(Math.log10(ohms)) - 1, d = Math.round(ohms / 10 ** e);
  if (d >= 100) { d = Math.round(d / 10); e++; }
  if (e < -1) return ['black', 'black', 'black', 'gold'];
  return [C[Math.floor(d / 10)], C[d % 10], e === -1 ? 'gold' : C[e], 'gold'];
}

// ------------------------------------------------------------------ the breadboard
const ROWS = 'abcdefghij';
/** A hole's name → { col, row } (row a–j, or a rail: T+ T- B+ B-). Null if it isn't a hole on this board. */
export function parseHole(name, board = 'full') {
  const cols = BOARDS[board]?.cols || 63;
  const s = String(name).trim().toLowerCase().replace(/\s+/g, '');
  const rail = s.match(/^(t|b|top|bottom)([+-]|plus|minus|pos|neg)(\d{1,2})?$/); // rails first: "b-3" is the bottom minus rail
  if (rail) { const col = rail[3] ? +rail[3] : 1; if (col < 1 || col > cols) return null; return { row: (rail[1][0] === 't' ? 'T' : 'B') + (/^[+p]/.test(rail[2]) ? '+' : '-'), col }; }
  let m = s.match(/^([a-j])(\d{1,2})$/);
  if (!m) { const r = s.match(/^(\d{1,2})-?([a-j])$/); if (r) m = [r[0], r[2], r[1]]; }
  if (m) { const col = +m[2]; return col >= 1 && col <= cols ? { row: m[1], col } : null; }
  return null;
}
export const holeName = (h) => (h.row.length > 1 ? `${h.row}${h.col}` : `${h.row}${h.col}`);
/** The metal strip a hole belongs to: a–e of one column, f–j of one column, or a whole rail. */
export const stripOf = (h) => (h.row.length > 1 ? h.row : `${h.col}${'abcde'.includes(h.row) ? 'a-e' : 'f-j'}`);

// ------------------------------------------------------------------ a workspace
export function newWorkspace(name = 'Workspace 1', board = 'full') { return { name, board, comps: [], wires: [], seq: {} }; }

const isMcu = (t) => t in BOARDS_MCU;
/** Every place a wire or a leg can go: a hole, or a pin like UNO1.D13 / BAT1.+ */
export function resolvePoint(ws, p) {
  const s = String(p).trim();
  const dot = s.match(/^([A-Za-z]+\d*)\.(.+)$/);
  if (dot) {
    const c = ws.comps.find((x) => x.id.toLowerCase() === dot[1].toLowerCase());
    if (!c) return { error: `there's no ${dot[1]} on the bench` };
    const pin = normPin(c, dot[2]);
    if (!pin) return { error: `${c.id} has no pin called ${dot[2]}` };
    return { pin: `${c.id}.${pin}`, comp: c };
  }
  const h = parseHole(s, ws.board);
  if (!h) return { error: `${s} isn't a hole on the ${BOARDS[ws.board].name}` };
  return { hole: holeName(h), h };
}
export function mcuPins(type) {
  const b = BOARDS_MCU[type];
  const pins = ['5V', '3V3', 'GND', 'VIN'];
  for (let i = 0; i < b.digital; i++) pins.push('D' + i);
  for (let i = 0; i < b.analog; i++) pins.push('A' + i);
  if (b.vcc === 3.3) pins.splice(0, 1);
  return pins;
}
function normPin(c, raw) {
  let p = String(raw).trim().toUpperCase().replace(/\s+/g, '');
  if (c.type === 'battery' || PARTS[c.type]?.offboard) return /^(\+|POS|PLUS|RED|V\+)$/.test(p) ? '+' : /^(-|NEG|MINUS|BLACK|V-|GND)$/.test(p) ? '-' : null;
  if (!isMcu(c.type)) return null;
  p = p.replace(/^PIN/, '').replace(/^GPIO/, 'D').replace(/^3\.3V$|^3V3$|^3\.3$/, '3V3').replace(/^\+5V$/, '5V').replace(/^GROUND$/, 'GND').replace(/^GND\d$/, 'GND');
  if (/^\d+$/.test(p)) p = 'D' + p;
  return mcuPins(c.type).includes(p) ? p : null;
}

/** Holes taken by component legs (wires may share a hole with nothing, like the real thing: one lead per hole). */
function occupied(ws, except = null) {
  const m = new Map();
  for (const c of ws.comps) if (c !== except) for (const l of c.legs || []) m.set(l, c.id);
  for (const w of ws.wires) if (w !== except) for (const e of [w.from, w.to]) if (!e.includes('.')) m.set(e, w.id);
  return m;
}

/** Apply one change. Returns { ok, text } or { error }. */
export function apply(ws, op) {
  const kind = op.op;
  if (kind === 'clear') { ws.comps = []; ws.wires = []; ws.seq = {}; return { ok: true }; }
  if (kind === 'board') { if (!BOARDS[op.board]) return { error: 'unknown breadboard' }; ws.board = op.board; return { ok: true }; }
  if (kind === 'add') {
    let type = String(op.type || '').toLowerCase(); const nt = PARTS[type] ? { type } : normType(type);
    if (nt) type = nt.type;
    else if (/arduino ?uno|^uno$/.test(type)) type = 'uno'; else if (/nano/.test(type)) type = 'nano'; else if (/mega/.test(type)) type = 'mega'; else if (/esp/.test(type)) type = 'esp32'; else if (/raspberry|^pi$/.test(type)) type = 'pi';
    else if (/led/.test(type)) type = 'led'; else if (/resist/.test(type)) type = 'resistor'; else if (/button|switch/.test(type)) type = 'button'; else if (/pot/.test(type)) type = 'pot';
    else if (/batt|cell|supply/.test(type)) type = 'battery'; else if (/cap/.test(type)) type = 'capacitor'; else if (/buzz/.test(type)) type = 'buzzer'; else if (/diode/.test(type)) type = 'diode';
    if (!TYPES[type] && !isMcu(type) && type !== 'battery' && !PARTS[type]) return { error: `I don't have a ${op.type} in the lab yet` };
    const pre = PREFIX[type] || PARTS[type]?.prefix || 'X';
    let id = op.id && /^[A-Za-z]+\d+$/.test(op.id) && !ws.comps.some((c) => c.id.toLowerCase() === String(op.id).toLowerCase()) ? String(op.id).toUpperCase() : null;
    if (!id) { let n = 1; while (ws.comps.some((c) => c.id === pre + n)) n++; id = pre + n; }
    const c = { id, type };
    if (type === 'resistor') { c.value = parseOhms(op.value ?? 220); if (!(c.value > 0)) return { error: `${op.value} isn't a resistor value` }; c.watts = op.watts || 0.25; }
    if (type === 'pot') { c.value = parseOhms(op.value ?? 10000); c.pos = Math.max(0, Math.min(1, op.pos ?? 0.5)); }
    if (type === 'led') { c.color = LED_COLOURS[String(op.color || 'red').toLowerCase()] ? String(op.color || 'red').toLowerCase() : 'red'; }
    if (type === 'capacitor') c.value = op.value || '100µF';
    if (type === 'button') c.pressed = !!op.pressed;
    if (type === 'battery') { const v = +op.volts || 9; c.volts = BATTERIES[v] ? v : 9; }
    if (PARTS[type]) Object.assign(c, PARTS[type].init?.({ ...op, model: op.model || nt?.model }) || {});
    if (isMcu(type)) c.pins = {}; // D13: { mode: 'high' | 'low' | 'blink' | 'pwm' | 'input' | 'input_pullup', period, duty }
    const nLegs = TYPES[type]?.legs ?? (PARTS[type] && !PARTS[type].offboard ? PARTS[type].legs : 0);
    if (nLegs) {
      const legs = (op.legs || []).map((l) => resolvePoint(ws, l)), nm = TYPES[type]?.name || PARTS[type].name;
      if (legs.length !== nLegs) return { error: `a ${nm} needs ${nLegs} holes for its legs${PARTS[type] ? ` (${(legNamesOf(c) || []).join(', ')})` : ''}` };
      const bad = legs.find((l) => l.error || !l.hole); if (bad) return { error: bad.error || 'legs go into breadboard holes' };
      const occ = occupied(ws), taken = legs.find((l) => occ.has(l.hole)); if (taken) return { error: `hole ${taken.hole} already has ${occ.get(taken.hole)} in it` };
      if (new Set(legs.map((l) => l.hole)).size !== legs.length) return { error: 'two legs can’t share one hole' };
      c.legs = legs.map((l) => l.hole);
    }
    ws.comps.push(c);
    return { ok: true, id };
  }
  if (kind === 'wire') {
    const a = resolvePoint(ws, op.from), b = resolvePoint(ws, op.to);
    if (a.error) return { error: a.error }; if (b.error) return { error: b.error };
    const ka = a.hole || a.pin, kb = b.hole || b.pin;
    if (ka === kb) return { error: 'a wire needs two different ends' };
    const occ = occupied(ws), t = [a, b].find((x) => x.hole && occ.has(x.hole));
    if (t) return { error: `hole ${t.hole} already has ${occ.get(t.hole)} in it` };
    let n = 1; while (ws.wires.some((w) => w.id === 'W' + n)) n++;
    ws.wires.push({ id: 'W' + n, from: ka, to: kb, color: op.color || null });
    return { ok: true, id: 'W' + n };
  }
  if (kind === 'remove') {
    const id = String(op.id || '').toUpperCase();
    const c = ws.comps.find((x) => x.id === id), w = ws.wires.find((x) => x.id === id);
    if (!c && !w) return { error: `there's no ${op.id} on the bench` };
    if (c) { ws.comps = ws.comps.filter((x) => x !== c); ws.wires = ws.wires.filter((x) => !x.from.startsWith(c.id + '.') && !x.to.startsWith(c.id + '.')); }
    if (w) ws.wires = ws.wires.filter((x) => x !== w);
    return { ok: true };
  }
  if (kind === 'move') {
    const c = ws.comps.find((x) => x.id === String(op.id || '').toUpperCase());
    if (!c || !c.legs) return { error: `I can't move ${op.id}` };
    const legs = (op.legs || []).map((l) => resolvePoint(ws, l));
    if (legs.length !== c.legs.length || legs.some((l) => !l.hole)) return { error: `${c.id} needs ${c.legs.length} breadboard holes` };
    const occ = occupied(ws, c), taken = legs.find((l) => occ.has(l.hole)); if (taken) return { error: `hole ${taken.hole} already has ${occ.get(taken.hole)} in it` };
    c.legs = legs.map((l) => l.hole); return { ok: true };
  }
  if (kind === 'set') {
    const c = ws.comps.find((x) => x.id === String(op.id || '').toUpperCase());
    if (!c) return { error: `there's no ${op.id} on the bench` };
    if (op.value != null && (c.type === 'resistor' || c.type === 'pot')) { const v = parseOhms(op.value); if (!(v > 0)) return { error: `${op.value} isn't a value` }; c.value = v; }
    if (op.color && c.type === 'led') c.color = LED_COLOURS[op.color] ? op.color : c.color;
    if (op.pos != null && c.type === 'pot') c.pos = Math.max(0, Math.min(1, +op.pos));
    if (op.volts && c.type === 'battery') c.volts = BATTERIES[+op.volts] ? +op.volts : c.volts;
    if (op.pressed != null && c.type === 'button') c.pressed = !!op.pressed;
    if (op.value != null && c.type === 'capacitor') c.value = op.value;
    PARTS[c.type]?.set?.(c, op);
    return { ok: true };
  }
  if (kind === 'press') {
    const c = ws.comps.find((x) => x.type === 'button' && (!op.id || x.id === String(op.id).toUpperCase()));
    if (!c) return { error: 'there is no push button on the bench' };
    c.pressed = op.pressed !== false; return { ok: true, id: c.id };
  }
  if (kind === 'pin') {
    const mcu = ws.comps.find((x) => isMcu(x.type) && (!op.board || x.id === String(op.board).toUpperCase()));
    if (!mcu) return { error: 'there is no Arduino on the bench' };
    const p = normPin(mcu, op.pin);
    if (!p || !/^[DA]\d+$/.test(p)) return { error: `${mcu.id} has no pin ${op.pin} I can switch` };
    const mode = String(op.mode || 'high').toLowerCase();
    if (!['high', 'low', 'blink', 'pwm', 'input', 'input_pullup', 'servo'].includes(mode)) return { error: `${op.mode} isn't a pin mode` };
    if (mode === 'pwm' && !BOARDS_MCU[mcu.type].pwm.includes(+p.slice(1))) return { error: `pin ${p} on the ${BOARDS_MCU[mcu.type].name} can't do PWM (it has no ~ mark). PWM pins: ${BOARDS_MCU[mcu.type].pwm.join(', ')}` };
    mcu.pins[p] = { mode, period: Math.max(0.05, +op.period || 1), duty: Math.max(0, Math.min(1, op.duty ?? 0.5)) };
    if (mode === 'servo') mcu.pins[p].angle = Math.max(0, Math.min(180, Math.round(+op.angle || 90)));
    return { ok: true, pin: p };
  }
  return { error: `unknown change ${kind}` };
}

// ------------------------------------------------------------------ the solver
const VT = 0.02585; // thermal voltage at room temperature
function diodeModel(vf, n = 2, iRef = 0.02) { return { n, is: iRef / Math.exp(vf / (n * VT)) }; } // Shockley, fitted to Vf at iRef

/** Solve the circuit. phase: 'on' (blinking pins high) or 'off'. Returns readings, and the issues an instructor would point out. */
export function solve(ws, { phase = 'on' } = {}) {
  const st = { relay: new Map() };
  let r;
  for (let pass = 0; pass < 10; pass++) { // parts that change state (a fuse blowing, a relay pulling in) are solved again
    r = solveOnce(ws, phase, st);
    let changed = false;
    for (const c of ws.comps) if (PARTS[c.type]?.after?.(c, r.X(c))) changed = true;
    if (!changed) break;
  }
  return r;
}
function solveOnce(ws, phase, st) {
  // 1. nodes: each breadboard strip, each pin, joined by ideal contacts
  const parent = new Map();
  const find = (x) => { if (!parent.has(x)) parent.set(x, x); let r = x; while (parent.get(r) !== r) r = parent.get(r); parent.set(x, r); return r; };
  const nodeOfPoint = (p) => (p.includes('.') ? p : stripOf(parseHole(p, ws.board)));
  const mcus = ws.comps.filter((c) => isMcu(c.type));
  const els = []; // { kind, a, b, g, i (Norton current a→b inside), comp, extra }
  const legNode = (c, k) => nodeOfPoint(c.legs[k]);
  const touch = new Map(); const mark = (n, who) => { (touch.get(n) || touch.set(n, new Set()).get(n)).add(who); };
  for (const w of ws.wires) { els.push({ kind: 'wire', a: nodeOfPoint(w.from), b: nodeOfPoint(w.to), g: 1 / 0.02, comp: w }); }
  for (const c of ws.comps) {
    if (c.legs) c.legs.forEach((l, k) => mark(nodeOfPoint(l), `${c.id}:${k}`));
    if (c.type === 'resistor') els.push({ kind: 'r', a: legNode(c, 0), b: legNode(c, 1), g: 1 / c.value, comp: c });
    if (c.type === 'buzzer') els.push({ kind: 'r', a: legNode(c, 0), b: legNode(c, 1), g: 1 / 160, comp: c }); // an active 5 V buzzer draws about 30 mA
    if (c.type === 'pot') { const r1 = Math.max(1, c.value * c.pos), r2 = Math.max(1, c.value * (1 - c.pos)); els.push({ kind: 'r', a: legNode(c, 0), b: legNode(c, 1), g: 1 / r1, comp: c, part: 'a' }, { kind: 'r', a: legNode(c, 1), b: legNode(c, 2), g: 1 / r2, comp: c, part: 'b' }); }
    if (c.type === 'capacitor') els.push({ kind: 'r', a: legNode(c, 0), b: legNode(c, 1), g: 1e-12, comp: c });
    if (c.type === 'led') els.push({ kind: 'd', a: legNode(c, 0), b: legNode(c, 1), comp: c, ...diodeModel(LED_COLOURS[c.color].vf - 10 * 0.02, 2), rs: 10 }); // Vf is quoted for the whole LED at 20 mA
    if (c.type === 'diode') els.push({ kind: 'd', a: legNode(c, 0), b: legNode(c, 1), comp: c, ...diodeModel(0.72, 1.8, 0.01), rs: 0.05 });
    if (c.type === 'button') { els.push({ kind: 'r', a: legNode(c, 0), b: legNode(c, 1), g: 1 / 0.05, comp: c, part: 'pair' }, { kind: 'r', a: legNode(c, 2), b: legNode(c, 3), g: 1 / 0.05, comp: c, part: 'pair' }); if (c.pressed) els.push({ kind: 'r', a: legNode(c, 0), b: legNode(c, 2), g: 1 / 0.05, comp: c, part: 'switch' }); }
    if (c.type === 'battery') els.push({ kind: 'src', a: `${c.id}.+`, b: `${c.id}.-`, v: c.volts, g: 1 / BATTERIES[c.volts].r, comp: c });
  }
  // wires join points into nets (for recognising how chips are wired)
  const wp = new Map(); const wf = (x) => { if (!wp.has(x)) wp.set(x, x); let q = x; while (wp.get(q) !== q) q = wp.get(q); wp.set(x, q); return q; };
  for (const w of ws.wires) wp.set(wf(nodeOfPoint(w.from)), wf(nodeOfPoint(w.to)));
  const nodeAt = (c, k) => (PARTS[c.type]?.offboard ? `${c.id}.${['+', '-'][k] ?? k}` : legNode(c, k));
  const ctx = { phase, timing: (c) => timing555(c, ws, (k) => wf(nodeAt(c, k)), wf, nodeOfPoint), state: (c, key = '') => st.relay.get(c.id + key) ?? false };
  for (const c of ws.comps) {
    const P = PARTS[c.type]; if (!P) continue;
    const E = { r: (a, b, g, part) => els.push({ kind: 'r', a, b, g, comp: c, part }), d: (a, b, m, rs, part) => els.push({ kind: 'd', a, b, comp: c, ...m, rs, part }),
      nl: (nodes, f, part) => els.push({ kind: 'nl', nodes, f, comp: c, part }), wire: (a, b) => els.push({ kind: 'r', a, b, g: 50, comp: c, part: 'internal' }) };
    P.build(c, (k) => nodeAt(c, k), E, ctx);
    if (P.offboard) { mark(`${c.id}.+`, `${c.id}:0`); mark(`${c.id}.-`, `${c.id}:1`); }
  }
  for (const m of mcus) {
    const B = BOARDS_MCU[m.type], gnd = `${m.id}.GND`;
    if (B.vcc === 5) els.push({ kind: 'src', a: `${m.id}.5V`, b: gnd, v: 5, g: 1 / 0.05, comp: m, pin: '5V' });
    els.push({ kind: 'src', a: `${m.id}.3V3`, b: gnd, v: 3.3, g: 1 / 0.5, comp: m, pin: '3V3' });
    for (const [p, s] of Object.entries(m.pins)) {
      if (s.mode === 'servo') { els.push({ kind: 'src', a: `${m.id}.${p}`, b: gnd, v: B.vcc * 0.075, g: 1 / 25, comp: m, pin: p, out: true }); continue; }
      const n = `${m.id}.${p}`, high = s.mode === 'high' || ((s.mode === 'blink' || s.mode === 'pwm') && phase === 'on');
      if (s.mode === 'input') els.push({ kind: 'r', a: n, b: gnd, g: 1e-8, comp: m, pin: p });
      else if (s.mode === 'input_pullup') els.push({ kind: 'src', a: n, b: gnd, v: B.vcc, g: 1 / 35000, comp: m, pin: p });
      else els.push({ kind: 'src', a: n, b: gnd, v: high ? B.vcc : 0, g: 1 / 25, comp: m, pin: p, out: true }); // an output pin: about 25 Ω inside
    }
  }
  // the ground everything is measured from
  const offSrc = ws.comps.find((c) => c.type === 'battery' || PARTS[c.type]?.offboard);
  const gndNode = mcus[0] ? `${mcus[0].id}.GND` : offSrc ? `${offSrc.id}.-` : null;
  const names = new Set(); els.forEach((e) => { names.add(e.a); names.add(e.b); }); touch.forEach((_, n) => names.add(n)); if (gndNode) names.add(gndNode);
  const list = [...names]; const ref = gndNode || list[0];
  const idx = new Map(); list.filter((n) => n !== ref).forEach((n, i) => idx.set(n, i));
  const N = idx.size, V = new Float64Array(N);
  const vOf = (n) => (n === ref || !idx.has(n) ? 0 : V[idx.get(n)]);
  // 2. Newton iterations
  const dState = new Map();
  let converged = false, iter = 0;
  const hasNl = els.some((e) => e.kind === 'nl');
  for (; iter < (hasNl ? 800 : 300) && N; iter++) {
    const G = Array.from({ length: N }, () => new Float64Array(N)), I = new Float64Array(N);
    const stamp = (a, b, g, i = 0) => { // conductance g between a and b, plus current i flowing from a to b inside the element
      const ia = idx.get(a), ib = idx.get(b);
      if (ia != null) { G[ia][ia] += g; I[ia] -= i; } if (ib != null) { G[ib][ib] += g; I[ib] += i; }
      if (ia != null && ib != null) { G[ia][ib] -= g; G[ib][ia] -= g; }
    };
    for (let k = 0; k < N; k++) G[k][k] += 1e-9; // a tiny leak to ground so floating parts still solve
    for (const e of els) {
      if (e.kind === 'r' || e.kind === 'wire') stamp(e.a, e.b, e.g);
      else if (e.kind === 'src') stamp(e.a, e.b, e.g, -e.v * e.g); // Norton: pushes current out of +
      else if (e.kind === 'nl') { // a curved part: linearised here with its own numerical Jacobian
        const v0 = e.nodes.map(vOf), i0 = e.f(v0), id = e.nodes.map((n) => idx.get(n));
        for (let j = 0; j < v0.length; j++) {
          const h = 1e-7 * Math.max(1, Math.abs(v0[j])), vh = v0.slice(), vl = v0.slice(); vh[j] += h; vl[j] -= h; const ih = e.f(vh), il = e.f(vl); // central difference: exact enough for an op-amp's huge gain
          for (let k = 0; k < v0.length; k++) { if (id[k] == null) continue; const J = (ih[k] - il[k]) / (2 * h); if (id[j] != null) G[id[k]][id[j]] += J; I[id[k]] += J * v0[j]; }
        }
        for (let k = 0; k < v0.length; k++) if (id[k] != null) I[id[k]] -= i0[k];
      }
      else if (e.kind === 'd') {
        let vd = dState.get(e) ?? 0.6; const nvt = e.n * VT;
        vd = Math.min(vd, 2 + 40 * nvt); // keep exp() sane
        const ex = Math.exp(vd / nvt), id = e.is * (ex - 1), gd = Math.max(e.is * ex / nvt, 1e-12);
        const gs = 1 / e.rs, geq = (gd * gs) / (gd + gs); // the diode in series with its own resistance, linearised
        const ieq = (id - gd * vd) * geq / gd;
        stamp(e.a, e.b, geq, ieq);
      }
    }
    // Gaussian elimination with partial pivoting
    const A = G, x = Float64Array.from(I);
    for (let c = 0; c < N; c++) {
      let p = c; for (let r = c + 1; r < N; r++) if (Math.abs(A[r][c]) > Math.abs(A[p][c])) p = r;
      if (p !== c) { [A[p], A[c]] = [A[c], A[p]]; [x[p], x[c]] = [x[c], x[p]]; }
      const d = A[c][c] || 1e-18;
      for (let r = c + 1; r < N; r++) { const f = A[r][c] / d; if (!f) continue; for (let k = c; k < N; k++) A[r][k] -= f * A[c][k]; x[r] -= f * x[c]; }
    }
    for (let r = N - 1; r >= 0; r--) { let s = x[r]; for (let k = r + 1; k < N; k++) s -= A[r][k] * x[k]; x[r] = s / (A[r][r] || 1e-18); }
    let dmax = 0; for (let k = 0; k < N; k++) dmax = Math.max(dmax, Math.abs(x[k] - V[k]));
    const sc = hasNl && dmax > 0.5 ? 0.5 / dmax : 1; // curved parts: shorten the whole step, keeping its direction
    for (let k = 0; k < N; k++) V[k] += (x[k] - V[k]) * sc;
    // the diode's own junction voltage, with a step limit (so Newton doesn't overshoot the exponential)
    let dd = 0;
    for (const e of els) if (e.kind === 'd') {
      const vab = vOf(e.a) - vOf(e.b), old = dState.get(e) ?? 0.6, nvt = e.n * VT;
      // split vab between the junction and rs: solve vj + rs*is*(exp(vj/nvt)-1) = vab by a few Newton steps
      let vj = old;
      for (let k = 0; k < 120; k++) { const ex = Math.exp(Math.min(vj / nvt, 80)), f = vj + e.rs * e.is * (ex - 1) - vab, df = 1 + e.rs * e.is * ex / nvt; const step = f / df; vj -= Math.max(-0.2, Math.min(0.2, step)); if (Math.abs(step) < 1e-9) break; }
      dd = Math.max(dd, Math.abs(vj - old)); dState.set(e, vj);
    }
    if (iter > 2 && dmax < 1e-7 && dd < 1e-7) { converged = true; break; }
  }
  // 3. readings
  const cur = (e) => { const vab = vOf(e.a) - vOf(e.b);
    if (e.kind === 'r' || e.kind === 'wire') return vab * e.g;
    if (e.kind === 'src') return (e.v - vab) * e.g; // out of + through the circuit
    if (e.kind === 'd') { const vj = dState.get(e) ?? 0; return e.is * (Math.exp(Math.min(vj / (e.n * VT), 80)) - 1); } return 0; };
  // the current flowing from node n into an element
  const into = (e, n) => {
    if (e.kind === 'nl') { const iv = e.f(e.nodes.map(vOf)); let t = 0; e.nodes.forEach((x, k) => { if (x === n) t += iv[k]; }); return t; }
    const i = cur(e), sgn = e.kind === 'src' ? -1 : 1; return (e.a === n ? sgn * i : 0) - (e.b === n ? sgn * i : 0);
  };
  const byComp = new Map(); for (const e of els) (byComp.get(e.comp) || byComp.set(e.comp, []).get(e.comp)).push(e);
  const netUse = new Map(); for (const e of els) for (const n of e.nodes || [e.a, e.b]) (netUse.get(wf(n)) || netUse.set(wf(n), new Set()).get(wf(n))).add(e.comp.id);
  for (const [n, who] of touch) for (const w of who) (netUse.get(wf(n)) || netUse.set(wf(n), new Set()).get(wf(n))).add(w.split(':')[0]);
  const X = (c) => { const mine = byComp.get(c) || [], node = (k) => nodeAt(c, k);
    return { els: mine, cur, phase, v: (k) => vOf(node(k)), pv: (t) => vOf(`${c.id}.${t}`), vGnd: () => 0, i: (k) => { const n = node(k); return mine.reduce((s, e) => s + into(e, n), 0); },
      timing: ctx.timing, state: ctx.state, setState: (x, on, key = '') => st.relay.set(x.id + key, on), sameNet: (a, b) => wf(node(a)) === wf(node(b)),
      touched: (k) => [...(netUse.get(wf(node(k))) || [])].some((id) => id !== c.id),
      hasFlyback: (x, a = 0, b = 1) => { const want = new Set([wf(node(a)), wf(node(b))]); return ws.comps.some((d) => (d.type === 'diode' || d.type === 'schottky') && d.legs && new Set(d.legs.map((l) => wf(nodeOfPoint(l)))).size === 2 && d.legs.every((l) => want.has(wf(nodeOfPoint(l))))); },
      servoPin: () => { const sig = wf(node(2)); for (const m of mcus) for (const [p, s] of Object.entries(m.pins)) if (s.mode === 'servo' && wf(`${m.id}.${p}`) === sig) return { pin: p, angle: s.angle }; return null; } }; };
  const comps = {};
  for (const c of ws.comps) {
    const mine = els.filter((e) => e.comp === c && !e.pin);
    if (c.type === 'battery') { const e = mine[0], i = cur(e); comps[c.id] = { v: vOf(e.a) - vOf(e.b), i, p: (vOf(e.a) - vOf(e.b)) * i }; continue; }
    if (PARTS[c.type]) { comps[c.id] = PARTS[c.type].read(c, X(c)); continue; }
    if (isMcu(c.type)) continue;
    if (c.type === 'pot') { const [a, b] = mine; comps[c.id] = { v: vOf(a.a) - vOf(b.b), wiper: vOf(a.b), i: cur(a), p: (vOf(a.a) - vOf(a.b)) * cur(a) + (vOf(b.a) - vOf(b.b)) * cur(b) }; continue; }
    if (c.type === 'button') { const sw = mine.find((e) => e.part === 'switch'); comps[c.id] = { v: vOf(legNode(c, 0)) - vOf(legNode(c, 2)), i: sw ? cur(sw) : 0, p: 0, pressed: c.pressed }; continue; }
    const e = mine[0]; if (!e) continue;
    const v = vOf(e.a) - vOf(e.b), i = cur(e);
    comps[c.id] = { v, i, p: v * i };
    if (c.type === 'led') comps[c.id].bright = Math.max(0, Math.min(1.4, i / 0.015));
    if (c.type === 'buzzer') comps[c.id].sound = i > 0.012;
  }
  const wires = {}; for (const e of els) if (e.kind === 'wire') wires[e.comp.id] = { i: cur(e) };
  const pins = {}; for (const e of els) if (e.pin) pins[`${e.comp.id}.${e.pin}`] = { v: vOf(e.a) - vOf(e.b), i: e.kind === 'src' ? cur(e) : vOf(e.a) * e.g, out: !!e.out };
  const nodes = {}; for (const n of list) nodes[n] = vOf(n);
  return { comps, wires, pins, nodes, ref, converged, iter, els, touch, nodeOfPoint, phase, X, net: wf };
}

/** A 555 wired as the classic astable oscillator: its frequency and duty from R1, R2 and C (the datasheet formulas). */
function timing555(c, ws, net, wf, nodeOfPoint) {
  const g = (k) => net(k), legsNet = (x) => x.legs.map((l) => wf(nodeOfPoint(l)));
  const between = (type, a, b) => ws.comps.find((x) => x.type === type && x.legs && (() => { const n = legsNet(x); return (n[0] === a && n[1] === b) || (n[0] === b && n[1] === a); })());
  const r1 = between('resistor', g(7), g(6)), r2 = between('resistor', g(6), g(5)), cap = between('capacitor', g(5), g(0));
  if (!r1 || !r2 || !cap || g(5) !== g(1)) return null;
  const C = parseFarads(cap.value); if (!(C > 0)) return null;
  const tHigh = 0.693 * (r1.value + r2.value) * C, tLow = 0.693 * r2.value * C, period = tHigh + tLow;
  return { f: 1 / period, period, duty: tHigh / period, r1: r1.id, r2: r2.id, c: cap.id, cText: fmtF(C) };
}

/** Readings plus what a good instructor would point out, for both phases of anything blinking. */
export function analyse(ws) {
  const on = solve(ws, { phase: 'on' });
  const timer = ws.comps.find((c) => c.type === 'timer555' && on.comps[c.id]?.timing)?.id;
  const blinkPin = ws.comps.filter((c) => isMcu(c.type)).flatMap((c) => Object.values(c.pins)).find((p) => p.mode === 'blink');
  const blinking = !!timer || ws.comps.some((c) => isMcu(c.type) && Object.values(c.pins).some((p) => p.mode === 'blink' || p.mode === 'pwm'));
  const off = blinking ? solve(ws, { phase: 'off' }) : null;
  const period = blinkPin ? { period: blinkPin.period, duty: 0.5 } : timer ? { period: on.comps[timer].timing.period, duty: on.comps[timer].timing.duty } : null;
  const issues = [], add = (level, comp, text) => issues.push({ level, comp, text });
  const r = on;
  if (!ws.comps.length) return { on, off, issues, powered: false };
  if (!r.converged) add('warn', null, 'The simulation did not settle; the readings may be rough.');
  // which nodes have any part touching them (for "nothing else connects there")
  const nodeUse = new Map(); const use = (n, who) => (nodeUse.get(n) || nodeUse.set(n, new Set()).get(n)).add(who);
  for (const e of r.els) { use(e.a, e.comp.id); use(e.b, e.comp.id); }
  const sources = ws.comps.filter((c) => c.type === 'battery' || isMcu(c.type) || PARTS[c.type]?.offboard);
  if (!sources.length) add('info', null, 'Nothing powers this circuit yet: add an Arduino or a battery and wire it to the rails.');
  for (const c of ws.comps) {
    const R = r.comps[c.id];
    if (c.legs) {
      const strips = c.legs.map((l) => r.nodeOfPoint(l));
      const same = c.type !== 'button' && c.type !== 'pot' && !PARTS[c.type] && strips[0] === strips[1];
      if (same) add('error', c.id, `Both legs of ${c.id} are in the same strip (${strips[0].replace('a-e', ', rows a to e').replace('f-j', ', rows f to j')}), so the breadboard shorts it out. Put its legs in different columns.`);
      if (PARTS[c.type]) { const names = legNamesOf(c) || []; for (let a = 0; a < strips.length; a++) for (let b = a + 1; b < strips.length; b++) if (strips[a] === strips[b] && !(c.type === 'seg7' && a === 2 && b === 7)) add('error', c.id, `${c.id}'s ${names[a] || 'leg ' + (a + 1)} and ${names[b] || 'leg ' + (b + 1)} are in the same strip (${strips[a].replace('a-e', ', rows a to e').replace('f-j', ', rows f to j')}), so they're shorted together.${c.legs.length >= 8 ? ' Chips go across the middle gap.' : ''}`); }
      if (c.type === 'button' && strips[0] === strips[2]) add('error', c.id, `${c.id}'s switched legs share one strip, so it acts as if always pressed. Turn it a quarter turn, or put it across the middle gap.`);
      if (!same && c.type !== 'button' && c.legs.length <= 3) c.legs.forEach((l, k) => { // (a push button normally uses two of its four legs)
        const n = r.nodeOfPoint(l), others = [...(nodeUse.get(n) || [])].filter((x) => x !== c.id), legsHere = [...(r.touch.get(n) || [])].filter((x) => !x.startsWith(c.id + ':'));
        if (!others.length && !legsHere.length) add('warn', c.id, `${c.id}'s ${legName(c, k)} in ${l} isn't connected to anything: nothing else is in that strip.`);
      });
    }
    if (!R) continue;
    if (c.type === 'led') {
      if (R.i > 0.03) add('danger', c.id, `${c.id} would burn out: ${fmtA(R.i)} through it, and a 5 mm LED takes about 20 mA at most. Add a resistor in series (about ${ledResistorFor(c, ws)} on this supply).`);
      else if (R.i > 0.022) add('warn', c.id, `${c.id} is driven hard, at ${fmtA(R.i)}. Around 10–15 mA is kinder to it.`);
      if (R.v < -0.5 && R.i < 1e-5) add(R.v < -5 ? 'danger' : 'warn', c.id, `${c.id} is the wrong way round: ${fmtV(-R.v)} across it backwards, so it stays dark. The long leg (anode) goes towards +.` + (R.v < -5 ? ' Over 5 V backwards can damage it.' : ''));
    }
    if (c.type === 'resistor' && Math.abs(R.p) > (c.watts || 0.25)) add('danger', c.id, `${c.id} is overheating: ${fmtW(Math.abs(R.p))} in a ${c.watts || 0.25} W resistor.`);
    if (c.type === 'resistor' && Math.abs(R.p) > (c.watts || 0.25) * 0.6 && Math.abs(R.p) <= (c.watts || 0.25)) add('warn', c.id, `${c.id} runs warm: ${fmtW(Math.abs(R.p))} of its ${c.watts || 0.25} W rating.`);
    if (c.type === 'battery' && R.i > 0.8) add('danger', c.id, `Short circuit on ${c.id}: ${R.i > 5 ? 'several amps' : fmtA(R.i)} are flowing straight out of the battery. Disconnect it.`);
    if (c.type === 'diode' && R.i > 1) add('danger', c.id, `${c.id} carries ${fmtA(R.i)}, above its 1 A rating.`);
    PARTS[c.type]?.check?.(c, R, add, r.X(c));
  }
  for (const m of ws.comps.filter((c) => isMcu(c.type))) {
    const B = BOARDS_MCU[m.type];
    for (const [k, p] of Object.entries(r.pins)) {
      if (!k.startsWith(m.id + '.')) continue;
      const pin = k.slice(m.id.length + 1);
      if (pin === '5V' && p.i > 0.45) add('danger', m.id, `Short circuit: ${p.i > 5 ? 'several amps' : fmtA(p.i)} from ${m.id}'s 5V pin. A USB port gives about 500 mA before its fuse trips. Check for a wire from 5V straight to GND.`);
      if (pin === '3V3' && p.i > 0.15) add('danger', m.id, `${m.id}'s 3.3 V pin is overloaded (${fmtA(p.i)}; it gives about 150 mA).`);
      if (p.out && Math.abs(p.i) > B.pinMax) add('danger', m.id, `Pin ${pin} would be damaged: ${fmtA(Math.abs(p.i))}, and the absolute maximum is ${B.pinMax * 1000} mA per pin. Add a resistor (220 Ω or more).`);
      else if (p.out && Math.abs(p.i) > B.pinRec) add('warn', m.id, `Pin ${pin} gives ${fmtA(Math.abs(p.i))}, above the recommended ${B.pinRec * 1000} mA.`);
    }
    const used = Object.keys(m.pins);
    for (const w of ws.wires) for (const end of [w.from, w.to]) {
      if (!end.startsWith(m.id + '.D') && !end.startsWith(m.id + '.A')) continue;
      const pin = end.split('.')[1];
      if (!used.includes(pin)) add('info', m.id, `Pin ${pin} is wired but its sketch doesn't drive it yet. Say “turn pin ${pin.replace(/^D/, '')} on” or “blink pin ${pin.replace(/^D/, '')}”.`);
    }
  }
  const order = { danger: 0, error: 1, warn: 2, info: 3 };
  issues.sort((a, b) => order[a.level] - order[b.level]);
  return { on, off, issues, blinking, period };
}
const legName = (c, k) => (PARTS[c.type] ? (legNamesOf(c) || [])[k] || `leg ${k + 1}` : c.type === 'led' || c.type === 'diode' ? (k === 0 ? 'anode (long leg)' : 'cathode (short leg)') : c.type === 'pot' ? ['left leg', 'wiper', 'right leg'][k] : `leg ${k + 1}`);
function ledResistorFor(c, ws) {
  const vs = ws.comps.find((x) => x.type === 'battery')?.volts || 5, vf = LED_COLOURS[c.color].vf;
  const r = Math.max(10, (vs - vf) / 0.015), e12 = [100, 120, 150, 180, 220, 270, 330, 390, 470, 560, 680, 820];
  const dec = 10 ** Math.floor(Math.log10(r) - 2); const pick = e12.map((x) => x * dec).find((x) => x >= r) || 1000 * dec;
  return fmtOhms(pick);
}

/** A plain description, for the AI to know the bench, and to read out. */
export function describe(ws, res) {
  const lines = [`Bench "${ws.name}" on a ${BOARDS[ws.board].name}.`];
  for (const c of ws.comps) {
    const R = res?.on?.comps[c.id];
    const what = c.type === 'resistor' ? `${fmtOhms(c.value)} resistor` : c.type === 'led' ? `${c.color} LED (anode, cathode)` : c.type === 'battery' ? BATTERIES[c.volts].name
      : isMcu(c.type) ? BOARDS_MCU[c.type].name + (Object.keys(c.pins).length ? `; pins: ${Object.entries(c.pins).map(([p, s]) => `${p} ${s.mode}${s.mode === 'blink' ? ` ${s.period}s` : s.mode === 'pwm' ? ` ${Math.round(s.duty * 100)}%` : ''}`).join(', ')}` : '')
        : PARTS[c.type] ? PARTS[c.type].describe(c)
        : c.type === 'pot' ? `${fmtOhms(c.value)} potentiometer at ${Math.round(c.pos * 100)}%` : c.type === 'button' ? `push button (${c.pressed ? 'pressed' : 'not pressed'}; legs 1-2 always joined, 3-4 always joined, 1-3 switched)` : TYPES[c.type]?.name || c.type;
    lines.push(`${c.id}: ${what}${c.legs ? ` legs in ${c.legs.join(', ')}` : ''}${R ? ` — ${R.text || `${fmtV(R.v)}, ${fmtA(R.i)}`}` : ''}`);
  }
  for (const w of ws.wires) lines.push(`${w.id}: wire ${w.from} → ${w.to}`);
  if (res?.issues?.length) lines.push('Problems found by the simulator: ' + res.issues.map((i) => i.text).join(' '));
  return lines.join('\n');
}
