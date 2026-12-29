// BYTESTEIN's own calendar, kept in this headset's browser (no account needed).
// Events are added by voice through the AI ("dentist next Tuesday at 4"), shown in the Calendar app, and BYTESTEIN
// reminds you before each one (15 minutes by default) and when it starts, also in sleep mode.
import { set } from './state.js';

const KEY = 'bytestein.calendar';
const uid = () => Math.random().toString(36).slice(2, 10);

function load() { try { return JSON.parse(localStorage.getItem(KEY) || '[]').filter((e) => e && e.title && !isNaN(new Date(e.start))); } catch { return []; } }
let events = load();
function save() {
  const old = Date.now() - 60 * 864e5; // keep two months of history
  events = events.filter((e) => new Date(e.end || e.start).getTime() > old).sort((a, b) => new Date(a.start) - new Date(b.start));
  localStorage.setItem(KEY, JSON.stringify(events));
  set({ calendar: events.map((e) => ({ ...e })) });
}
set({ calendar: events.map((e) => ({ ...e })) });

/** Add an event. start/end: ISO date-times (or a date for all-day). remind: minutes before (0 = only when it starts). */
export function add({ title, start, end, allDay = false, location = '', remind = 15, notes = '' }) {
  const s = new Date(start);
  if (!title || isNaN(s)) throw new Error('An event needs a title and a valid start date and time.');
  const e = { id: uid(), title: String(title).trim(), start: s.toISOString(), end: end && !isNaN(new Date(end)) ? new Date(end).toISOString() : null,
    allDay: !!allDay, location: String(location || ''), notes: String(notes || ''), remind: Math.max(0, Number(remind ?? 15) || 0), notified: {} };
  // an event that's about to start isn't announced as "in 15 minutes"
  if (s.getTime() - Date.now() < e.remind * 60e3) e.notified.before = true;
  events.push(e);
  save();
  return { ...e };
}

export function update(id, patch) {
  const e = events.find((x) => x.id === id);
  if (!e) throw new Error('No event with that id.');
  for (const k of ['title', 'location', 'notes']) if (patch[k] != null) e[k] = String(patch[k]);
  if (patch.start && !isNaN(new Date(patch.start))) { e.start = new Date(patch.start).toISOString(); e.notified = {}; }
  if (patch.end !== undefined) e.end = patch.end && !isNaN(new Date(patch.end)) ? new Date(patch.end).toISOString() : null;
  if (patch.remind != null) { e.remind = Math.max(0, Number(patch.remind) || 0); e.notified = {}; }
  if (patch.allDay != null) e.allDay = !!patch.allDay;
  save();
  return { ...e };
}

export function remove(id) { const n = events.length; events = events.filter((e) => e.id !== id); save(); return n - events.length; }

/** Events overlapping [from, to). */
export function between(from, to) {
  const a = new Date(from).getTime(), b = new Date(to).getTime();
  return events.filter((e) => { const s = new Date(e.start).getTime(), en = e.end ? new Date(e.end).getTime() : s + (e.allDay ? 864e5 : 1); return s < b && en > a; }).map((e) => ({ ...e }));
}
export const all = () => events.map((e) => ({ ...e }));

/** Reminders that are due now: { event, kind: 'before' | 'start' }. Each is given once. */
export function due(now = Date.now()) {
  const out = [];
  for (const e of events) {
    const s = new Date(e.start).getTime();
    if (e.allDay) {
      // all-day events: one reminder at 8 AM (or at once if added later that day)
      const eight = new Date(e.start); eight.setHours(8, 0, 0, 0);
      if (!e.notified.start && now >= eight.getTime() && now < s + 864e5) { e.notified.start = true; out.push({ event: { ...e }, kind: 'start' }); }
      continue;
    }
    if (e.remind > 0 && !e.notified.before && now >= s - e.remind * 60e3 && now < s) { e.notified.before = true; out.push({ event: { ...e }, kind: 'before' }); }
    if (!e.notified.start && now >= s && now < s + 10 * 60e3) { e.notified.start = true; e.notified.before = true; out.push({ event: { ...e }, kind: 'start' }); }
    if (!e.notified.start && now >= s + 10 * 60e3) e.notified.start = e.notified.before = true; // missed while the headset was off
  }
  if (out.length) save();
  return out;
}

/** A soft two-note chime for reminders. */
export function chime() {
  try {
    const ac = new (window.AudioContext || window.webkitAudioContext)();
    [[880, 0], [1318.5, 0.18]].forEach(([f, t]) => {
      const o = ac.createOscillator(), g = ac.createGain();
      o.type = 'sine'; o.frequency.value = f;
      g.gain.setValueAtTime(0, ac.currentTime + t);
      g.gain.linearRampToValueAtTime(0.18, ac.currentTime + t + 0.02);
      g.gain.exponentialRampToValueAtTime(0.001, ac.currentTime + t + 0.9);
      o.connect(g).connect(ac.destination);
      o.start(ac.currentTime + t); o.stop(ac.currentTime + t + 1);
    });
    setTimeout(() => ac.close(), 1500);
  } catch { /* no audio */ }
}
