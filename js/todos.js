// Today's to-do list. Kept in this headset's browser (no account, no server), shown in the bottom-left panel.
// Ticked items stay visible (crossed out) for the rest of the day, then drop off on their own.
import { set } from './state.js';

const KEY = 'bytestein.todos';
const dayKey = (t = Date.now()) => new Date(t).toDateString();

function load() {
  try { return JSON.parse(localStorage.getItem(KEY) || '[]').filter((t) => t && typeof t.text === 'string'); } catch { return []; }
}
let items = load();

function save() {
  // ticked yesterday or earlier: gone
  items = items.filter((t) => !t.done || dayKey(t.doneAt) === dayKey());
  localStorage.setItem(KEY, JSON.stringify(items));
  set({ todos: list() });
}

/** Open items first (oldest first), then today's ticked ones. */
export function list() {
  const open = items.filter((t) => !t.done);
  const done = items.filter((t) => t.done && dayKey(t.doneAt) === dayKey());
  return [...open, ...done].map((t) => ({ ...t }));
}

export function add(text) {
  const clean = String(text || '').trim().replace(/[.!?]+$/, '').replace(/^to\s+/i, '');
  if (!clean) return null;
  const t = { id: Math.random().toString(36).slice(2, 10), text: clean[0].toUpperCase() + clean.slice(1), done: false, created: Date.now() };
  items.push(t);
  save();
  return t;
}

export function toggle(id) {
  const t = items.find((x) => x.id === id);
  if (!t) return;
  t.done = !t.done;
  t.doneAt = t.done ? Date.now() : undefined;
  save();
}

export function remove(id) { items = items.filter((x) => x.id !== id); save(); }
export function clearDone() { items = items.filter((x) => !x.done); save(); }

/** Best match for something said ("the milk one", "buy milk") among the items. */
export function find(said, { open = true } = {}) {
  const words = (s) => s.toLowerCase().replace(/[^\p{L}\p{N}\s]/gu, ' ').split(/\s+/).filter((w) => w.length > 1 && !/^(the|one|my|a|an|to|item|task)$/.test(w));
  const want = words(said);
  if (!want.length) return null;
  let best = null, score = 0;
  for (const t of items) {
    if (open && t.done) continue;
    const have = words(t.text);
    const s = want.filter((w) => have.some((h) => h.startsWith(w) || w.startsWith(h))).length / want.length;
    if (s > score) { score = s; best = t; }
  }
  return score >= 0.5 ? best : null;
}

const LIST = String.raw`(?:my\s+)?(?:to[\s-]?do(?:'?s)?(?:\s+list)?|list|tasks?(?:\s+list)?)`;
const RE = {
  add: new RegExp(String.raw`^(?:please\s+)?(?:add|put|write(?:\s+down)?)\s+(.+?)\s+(?:to|on|in|onto)\s+${LIST}\W*$`, 'i'),
  add2: /^(?:new\s+(?:task|to[\s-]?do)|to[\s-]?do)\s*[:,-]?\s+(.+)$/i,
  done: /^(?:mark|tick(?:\s+off)?|cross(?:\s+off)?|check(?:\s+off)?|i(?:'ve| have)?\s+(?:did|done|finished|completed)|finished|completed)\s+(.+?)(?:\s+(?:as\s+)?(?:done|complete|completed|off))?(?:\s+(?:on|from)\s+(?:my\s+)?(?:to[\s-]?do(?:\s+list)?|list|tasks?))?\W*$/i,
  remove: new RegExp(String.raw`^(?:please\s+)?(?:remove|delete|take)\s+(.+?)\s+(?:off|from)\s+${LIST}\W*$`, 'i'),
  read: new RegExp(String.raw`(?:what(?:'s| is| do i have)|read(?:\s+me)?|show(?:\s+me)?|tell me|open)\s+(?:on\s+)?${LIST}|^${LIST}\W*$`, 'i'),
  clear: new RegExp(String.raw`^(?:please\s+)?clear\s+(?:the\s+)?(?:done|ticked|finished|completed)?\s*(?:items?\s+)?(?:(?:on|from)\s+)?${LIST}?\W*$`, 'i'),
};

/** Recognises to-do commands, so they work instantly without the AI. Returns null for anything else. */
export function parse(said) {
  const s = said.trim();
  let m;
  if ((m = s.match(RE.add)) || (m = s.match(RE.add2))) return { kind: 'add', text: m[1] };
  if ((m = s.match(RE.remove))) return { kind: 'remove', text: m[1] };
  if (/^clear\b/i.test(s) && RE.clear.test(s)) return { kind: 'clear' };
  if (RE.read.test(s)) return { kind: 'read' };
  if ((m = s.match(RE.done))) return { kind: 'done', text: m[1] };
  return null;
}

// keep the panel right after midnight, when yesterday's ticked items drop off
setInterval(() => { const before = items.length; save(); if (items.length !== before) set({ todos: list() }); }, 60000);
set({ todos: list() });
