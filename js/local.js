// Headset-only mode: BYTESTEIN without a computer. When no BYTESTEIN server answers, the headset itself does the
// server's work: it calls Google's Gemini (brain, hearing, eyes, images) and Fish Audio (voice) directly with keys the
// user typed into Settings, and keeps memory, reminders, the conversation and created files in this browser's storage.
// The keys are stored only in this headset's browser (localStorage). They are sent only to Google and Fish Audio.
import BRAIN from './brain-data.js';
import * as calendar from './calendar.js';
import * as timers from './timers.js';
import { makeFile } from './office-local.js';
import { vehicleParts, VEHICLE_RULES } from './vehicle.js';

const FISH = 'https://api.fish.audio/v1/tts';
// Google's Gemini: chat, hearing and eyes through its OpenAI-compatible endpoint; images through its own endpoint.
const GEMINI = 'https://generativelanguage.googleapis.com/v1beta/openai', GEMINI_NATIVE = 'https://generativelanguage.googleapis.com/v1beta';
const WIKI = 'https://en.wikipedia.org';
const KEYS = 'bytestein.local.keys', MEM = 'bytestein.local.memory', REM = 'bytestein.local.reminders',
  CONV = 'bytestein.local.conversation', USAGE = 'bytestein.local.usage';
const DEFAULTS = { gemini: '', geminiModel: 'gemini-flash-lite-latest', imageModel: 'gemini-2.5-flash-image',
  fish: '', voice: '', windy: '', fishModel: 's2.1-pro-free', ttsProvider: 'fish', title: 'Mahdi Sir' };

// ------------------------------------------------------------------ small storage helpers
const load = (k, d) => { try { return JSON.parse(localStorage.getItem(k)) ?? d; } catch { return d; } };
const save = (k, v) => { try { localStorage.setItem(k, JSON.stringify(v)); } catch { /* storage full or blocked */ } };
const uid = () => Math.random().toString(36).slice(2, 12);
const nowIso = () => new Date().toISOString();

export function keys() { const { groq, brain, chatModel, visionModel, sttModel, ...k } = load(KEYS, {}); return { ...DEFAULTS, ...k }; } // old Groq settings are ignored
export function saveKeys(k) { save(KEYS, { ...keys(), ...k }); backupKeys(); } // rewriting drops any old Groq key

// The keys are kept in two places in this browser (plus a request that it never clears them), so they stay saved
// for good: if one place is wiped, they come back from the other.
function keyDb() {
  return new Promise((ok, no) => { const r = indexedDB.open('bytestein-keys', 1); r.onupgradeneeded = () => r.result.createObjectStore('k'); r.onsuccess = () => ok(r.result); r.onerror = () => no(r.error); });
}
async function backupKeys() {
  try { const db = await keyDb(); db.transaction('k', 'readwrite').objectStore('k').put(load(KEYS, {}), 'keys'); } catch { /* no IndexedDB */ }
  try { await navigator.storage?.persist?.(); } catch { /* not offered */ }
}
/** At start: bring the keys back if this browser lost one copy, and keep both copies in step. */
export async function restoreKeys() {
  try {
    const db = await keyDb();
    const saved = await new Promise((ok) => { const g = db.transaction('k').objectStore('k').get('keys'); g.onsuccess = () => ok(g.result); g.onerror = () => ok(null); });
    if (saved?.gemini && !keys().gemini) save(KEYS, { ...saved, ...load(KEYS, {}), gemini: saved.gemini, fish: load(KEYS, {}).fish || saved.fish, voice: load(KEYS, {}).voice || saved.voice });
  } catch { /* no IndexedDB */ }
  if (keys().gemini) backupKeys();
}
export const ready = () => !!keys().gemini;
/** Gemini is the whole brain: thinking, hearing, eyes and images. */
export const brainName = () => 'gemini';

/** One-time setup link: …/bytestein/#setup=<base64 JSON>. The part after # never leaves the headset. */
export function takeSetupFromHash() {
  const m = location.hash.match(/^#setup=([A-Za-z0-9+/=_-]+)$/);
  if (!m) return false;
  try {
    const k = JSON.parse(atob(m[1].replace(/-/g, '+').replace(/_/g, '/')));
    const pick = {};
    for (const f of ['gemini', 'fish', 'voice', 'windy']) if (typeof k[f] === 'string') pick[f] = k[f].trim();
    saveKeys(pick);
    // phone calls: { to, sid, token, from, gh } — set up once BYTESTEIN has started (see main.js)
    if (k.calls && typeof k.calls === 'object') sessionStorage.setItem('bytestein.calls.pending', JSON.stringify(k.calls));
  } catch { /* bad link: ignore */ }
  history.replaceState(null, '', location.pathname + location.search); // wipe the keys from the address bar
  return true;
}

class LocalError extends Error {
  constructor(status, detail) { super(detail); this.status = status; this.body = { detail }; }
}

// ------------------------------------------------------------------ AI usage
// Google doesn't show web pages how much of the free plan is left, so the headset counts the requests it sends each day.
const COUNT = 'bytestein.local.count';
const day = () => new Date().toLocaleDateString('en-CA');
function count(kind, status) {
  const c = load(COUNT, {});
  const today = c.day === day() ? c : { day: day(), gemini: 0, images: 0 };
  today.gemini = (today.gemini || 0) + 1;
  if (kind === 'image' && status === 200) today.images = (today.images || 0) + 1;
  if (status === 429) today.geminiLimitedAt = Date.now();
  save(COUNT, today);
}
function usageSnapshot() {
  const c = load(COUNT, {}), today = c.day === day();
  return { known: false, counted: true, provider: 'Gemini', model: keys().geminiModel, used: today ? c.gemini || 0 : 0, dailyLimit: null,
    note: `Counted on this headset${today && c.images ? ` · ${c.images} image${c.images > 1 ? 's' : ''} made` : ''}`,
    limitedRecently: today && c.geminiLimitedAt && Date.now() - c.geminiLimitedAt < 120_000 };
}

// ------------------------------------------------------------------ memory, reminders, conversation
const memory = {
  all: () => load(MEM, []),
  add(text, category = 'fact') { const it = { id: uid(), text: String(text).trim(), category, created: nowIso() }; save(MEM, [...this.all(), it]); return it; },
  forget(id = '', match = '') {
    const before = this.all(), m = match.toLowerCase();
    const keep = before.filter((i) => !((id && i.id === id) || (m && i.text.toLowerCase().includes(m))));
    save(MEM, keep); return before.length - keep.length;
  },
  block() { const it = this.all(); return it.length ? it.slice(-120).map((i) => `- [${i.category}] ${i.text} (id ${i.id})`).join('\n') : '(no saved memories yet)'; },
};
const reminders = {
  all: (all = false) => load(REM, []).filter((r) => all || !r.delivered),
  add(text, due) {
    const d = new Date(due);
    if (isNaN(d)) throw new Error('due must be an ISO-8601 date and time');
    const it = { id: uid(), text, due: d.toISOString(), delivered: false }; save(REM, [...load(REM, []), it]); return it;
  },
  del(id) { const b = load(REM, []); const k = b.filter((r) => r.id !== id); save(REM, k); return b.length - k.length; },
  due() {
    const all = load(REM, []), t = Date.now(), out = [];
    for (const r of all) if (!r.delivered && new Date(r.due).getTime() <= t) { r.delivered = true; out.push(r); }
    if (out.length) save(REM, all.filter((r) => !r.delivered || Date.now() - new Date(r.due).getTime() < 7 * 864e5));
    return out;
  },
};
const conv = {
  get: () => load(CONV, { messages: [], transcript: [] }),
  set: (c) => save(CONV, { messages: c.messages.slice(-60), transcript: c.transcript.slice(-100) }),
};

// ------------------------------------------------------------------ files (IndexedDB on the headset)
let dbp;
function db() {
  dbp ||= new Promise((res, rej) => {
    const r = indexedDB.open('bytestein-files', 1);
    r.onupgradeneeded = () => r.result.createObjectStore('files', { keyPath: 'path' });
    r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error);
  });
  return dbp;
}
async function store(mode, fn) {
  const d = await db();
  return new Promise((res, rej) => { const tx = d.transaction('files', mode); const q = fn(tx.objectStore('files')); tx.oncomplete = () => res(q?.result); tx.onerror = () => rej(tx.error); });
}
const MIME = { ino: 'text/plain', stl: 'model/stl', pptx: 'application/vnd.openxmlformats-officedocument.presentationml.presentation', docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', pdf: 'application/pdf', png: 'image/png', jpg: 'image/jpeg', txt: 'text/plain' };
const info = (f) => ({ path: f.path, name: f.path.split('/').pop(), dir: !!f.dir, size: f.size || 0, modified: f.modified, type: f.dir ? 'folder' : f.path.split('.').pop().toLowerCase(), mime: f.mime || '' });
export const FOLDERS = ['Photos', 'Presentations', 'Documents', 'Spreadsheets']; // where BYTESTEIN puts what it makes
let foldersReady = null;
/** Make sure the four folders exist, and move pictures from the old "Images" folder into "Photos" (once). */
function ensureFolders() {
  foldersReady ||= (async () => {
    const all = (await store('readonly', (s) => s.getAll())) || [];
    const have = new Set(all.map((f) => f.path));
    for (const f of all) if (f.path.startsWith('Images/')) {
      const np = 'Photos/' + f.path.slice(7);
      if (!have.has(np)) await store('readwrite', (s) => s.put({ ...f, path: np }));
      await store('readwrite', (s) => s.delete(f.path));
    }
    for (const d of FOLDERS) if (!have.has(d + '/.folder')) await store('readwrite', (s) => s.put({ path: d + '/.folder', blob: new Blob([]), size: 0, modified: nowIso() }));
  })();
  return foldersReady;
}
async function allFiles() { await ensureFolders(); return (await store('readonly', (s) => s.getAll())) || []; }
/** The newest file BYTESTEIN saved in a folder ("open the presentation you made"). */
/** The slide content a presentation was made from (null for one that wasn't made here). */
export async function presentationSpec(path) {
  try { const f = await getFile(path); return f.spec ? JSON.parse(JSON.stringify(f.spec)) : null; } catch { return null; }
}
/** Rebuild a presentation from edited slide content and save it over the same file. */
export async function savePresentation(path, spec) {
  const { blob, extra } = await makeFile('pptx', spec);
  await putFile(path, blob, { title: spec.title || 'Presentation', outline: extra?.outline || '', spec: JSON.parse(JSON.stringify(spec)) });
  return path;
}

export async function latestIn(folder) {
  const fs = (await allFiles()).filter((f) => f.path.startsWith(folder + '/') && !f.path.split('/').pop().startsWith('.'));
  fs.sort((a, b) => String(b.modified).localeCompare(String(a.modified)));
  return fs[0] ? info(fs[0]) : null;
}
async function listDir(folder = '') {
  const pre = folder ? folder.replace(/\/$/, '') + '/' : '';
  const items = new Map();
  for (const f of await allFiles()) {
    if (!f.path.startsWith(pre)) continue;
    const rest = f.path.slice(pre.length), slash = rest.indexOf('/');
    if (slash >= 0) { const dir = pre + rest.slice(0, slash); if (!items.has(dir)) items.set(dir, info({ path: dir, dir: true, modified: f.modified })); }
    else if (rest && !rest.startsWith('.')) items.set(f.path, info(f));
  }
  return [...items.values()].sort((a, b) => (a.dir === b.dir ? a.name.localeCompare(b.name) : a.dir ? -1 : 1));
}
async function putFile(path, blob, extra = {}) {
  const ext = path.split('.').pop().toLowerCase();
  const f = { path, blob, size: blob.size, modified: nowIso(), mime: MIME[ext] || blob.type || 'application/octet-stream', ...extra };
  await store('readwrite', (s) => s.put(f));
  return info(f);
}
async function uniquePath(folder, name, ext) {
  const base = (String(name || 'Untitled').replace(/[\\/:*?"<>|]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 80) || 'Untitled').replace(new RegExp(`\\.${ext}$`, 'i'), '');
  const taken = new Set((await allFiles()).map((f) => f.path));
  let p = `${folder}/${base}.${ext}`, i = 2;
  while (taken.has(p)) p = `${folder}/${base} (${i++}).${ext}`;
  return p;
}
async function getFile(path) { const f = await store('readonly', (s) => s.get(path)); if (!f) throw new LocalError(404, 'File not found'); return f; }
async function deletePath(path) {
  const all = await allFiles();
  for (const f of all) if (f.path === path || f.path.startsWith(path + '/')) await store('readwrite', (s) => s.delete(f.path));
  return { deleted: path };
}

// ------------------------------------------------------------------ the outside services
/** One Gemini request, with a time limit. */
const GEMINI_ERR = 'bytestein.local.geminiError';
const geminiWhy = (t) => { try { const j = JSON.parse(t); return (Array.isArray(j) ? j[0] : j).error?.message || t; } catch { return t; } };
/** Gemini, with a backup: if no answer comes within a few seconds (its servers sometimes stall), the same request
 *  is sent once more in parallel and whichever answers first is used. A busy answer (503) is retried at once. */
async function gemini(path, body, ms = 15000, opts = {}) {
  if (opts.kind === 'image' || opts.hedge === false) return geminiOnce(path, body, ms, opts);
  const first = geminiOnce(path, body, ms, opts);
  const backup = new Promise((ok) => setTimeout(ok, 5000)).then(() => 'late');
  const r = await Promise.race([first, backup]);
  if (r !== 'late') {
    if (r.status === 503 || r.status === 500) return geminiOnce(path, body, ms, opts); // busy: straight away again
    return r;
  }
  const second = geminiOnce(path, body, ms, opts);
  const firstOk = (x) => (x.ok ? x : Promise.reject(x));
  try { return await Promise.any([first.then(firstOk), second.then(firstOk)]); }
  catch { return second; }
}
async function geminiOnce(path, body, ms = 15000, { native = false, kind = 'chat' } = {}) {
  const k = keys(), ac = new AbortController(), t = setTimeout(() => ac.abort(), ms);
  if (!k.gemini) return { ok: false, status: 401, text: 'no Gemini key' };
  try {
    const r = await fetch((native ? GEMINI_NATIVE : GEMINI) + path, { method: 'POST', signal: ac.signal,
      headers: { ...(native ? { 'x-goog-api-key': k.gemini } : { Authorization: `Bearer ${k.gemini}` }), 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
    count(kind, r.status);
    if (!r.ok) {
      const t2 = await r.text();
      save(GEMINI_ERR, { at: Date.now(), status: r.status, message: String(geminiWhy(t2)).slice(0, 200) });
      return { ok: false, status: r.status, text: t2 };
    }
    save(GEMINI_ERR, null);
    return { ok: true, json: await r.json() };
  } catch (e) {
    save(GEMINI_ERR, { at: Date.now(), status: 0, message: ac.signal.aborted ? `no answer within ${ms / 1000} seconds` : 'could not connect' });
    return { ok: false, status: 0, text: String(e) };
  } finally { clearTimeout(t); }
}
export const geminiProblem = () => load(GEMINI_ERR, null);


/** Looking things up: Wikipedia's free search (Google Search isn't part of Gemini's free plan). */
async function webSearch(query, ctx) {
  // Wikipedia asks browser apps to name themselves in Api-User-Agent (allowed by its CORS rules)
  const api = (q) => wikiApi(q); // one request at a time, retried when Wikipedia is busy
  try {
    const hits = (await api(`action=query&list=search&srlimit=4&srsearch=${encodeURIComponent(query)}`)).query?.search || [];
    if (!hits.length) return { findings: `Wikipedia has no article matching "${query}".`, sources: [] };
    const pages = (await api(`action=query&prop=extracts&exintro=1&explaintext=1&exlimit=4&redirects=1&titles=${encodeURIComponent(hits.map((h) => h.title).join('|'))}`)).query?.pages || [];
    const order = hits.map((h) => h.title);
    const found = pages.filter((p) => p.extract).sort((a, b) => order.indexOf(a.title) - order.indexOf(b.title))
      .map((p) => ({ title: p.title + ' (Wikipedia)', url: `${WIKI}/wiki/${encodeURIComponent(p.title.replace(/ /g, '_'))}`, text: p.extract.slice(0, 1800) }));
    ctx.searched = true;
    ctx.webSources.push(...found.map(({ title, url }) => ({ title, url })));
    return { findings: found.map((f) => `## ${f.title}\n${f.text}`).join('\n\n'), sources: found.map(({ title, url }) => ({ title, url })),
      note: 'Wikipedia summaries; very recent news may not be in them yet. Say so if the answer depends on it.' };
  } catch (e) { return { error: `Lookup failed (${e.message}). Answer from what you know and say it may be out of date.` }; }
}
const WEB_TOOL = { type: 'function', function: { name: 'web_search', description: 'Look up facts on Wikipedia: people, places, events, sports seasons, science, history. Use it for anything you are unsure of or that may have changed. Returns article summaries with links.',
  parameters: { type: 'object', properties: { query: { type: 'string', description: 'A short search query, like an encyclopedia title (e.g. "2026 Formula One World Championship")' } }, required: ['query'] } } };
const IMAGE_TOOL = { type: 'function', function: { name: 'make_image', description: 'Create a picture (art, illustration, logo idea, wallpaper, photo-style image) from a description, with Gemini. The image is saved in Files and shown to the user.',
  parameters: { type: 'object', properties: { prompt: { type: 'string', description: 'A detailed description of the image: subject, style, colours, composition' }, title: { type: 'string', description: 'A short file name' } }, required: ['prompt'] } } };

// Immersive 360° views of real places (travel.js finds real photos on Wikimedia Commons).
const TRAVEL_TOOL = { type: 'function', function: { name: 'visit_place', description: 'Take Mahdi into an immersive 360° view of a real place: a city, district, landmark or natural site anywhere in the world. Use it whenever he wants to go to, see, visit or be somewhere. Afterwards reply with only one short welcoming sentence; the real photo and its credit are shown around him.',
  parameters: { type: 'object', properties: { place: { type: 'string', description: 'The place in English, as specific as he said it, e.g. "Eiffel Tower", "Shibuya Crossing", "Beirut"' } }, required: ['place'] } } };

// The headset's own calendar (calendar.js): Gemini turns "dentist next Tuesday at 4" into an event.
const TIMER_TOOLS = [
  { type: 'function', function: { name: 'set_timer', description: 'Start a countdown timer on the headset (it rings and speaks when done, even in sleep mode).', parameters: { type: 'object', properties: { seconds: { type: 'number' }, label: { type: 'string' } }, required: ['seconds'] } } },
  { type: 'function', function: { name: 'timers', description: 'List running timers with the time left, or cancel them.', parameters: { type: 'object', properties: { cancel: { type: 'boolean' }, label: { type: 'string', description: 'cancel only this one' } } } } },
];
const CAL_TOOLS = [
  { type: 'function', function: { name: 'add_event', description: "Add an event to the user's calendar on this headset. Work out the date from today's date in the device context; give start (and end, if known) as local ISO-8601 with the time-zone offset, e.g. 2026-12-30T16:00:00+02:00. If an appointment has no time, ask for it; birthdays and holidays are all_day. BYTESTEIN reminds the user before it (remind_minutes, default 15) and when it starts.",
    parameters: { type: 'object', properties: { title: { type: 'string' }, start: { type: 'string' }, end: { type: 'string' }, all_day: { type: 'boolean' }, location: { type: 'string' }, remind_minutes: { type: 'number' }, notes: { type: 'string' } }, required: ['title', 'start'] } } },
  { type: 'function', function: { name: 'list_events', description: "List events in the user's calendar between two ISO dates (e.g. today, this week).",
    parameters: { type: 'object', properties: { from: { type: 'string' }, to: { type: 'string' } }, required: ['from', 'to'] } } },
  { type: 'function', function: { name: 'update_event', description: 'Change an event (find its id with list_events first). Only the fields given change.',
    parameters: { type: 'object', properties: { id: { type: 'string' }, title: { type: 'string' }, start: { type: 'string' }, end: { type: 'string' }, location: { type: 'string' }, remind_minutes: { type: 'number' } }, required: ['id'] } } },
  { type: 'function', function: { name: 'delete_event', description: 'Delete an event (find its id with list_events first). Confirm with the user first unless they clearly asked to delete it.',
    parameters: { type: 'object', properties: { id: { type: 'string' } }, required: ['id'] } } },
];
const fmtEvent = (e) => ({ id: e.id, title: e.title, start: e.start, end: e.end, all_day: e.allDay, location: e.location || undefined, remind_minutes: e.remind,
  when: e.allDay ? new Date(e.start).toLocaleDateString('en-US', { weekday: 'long', month: 'long', day: 'numeric' }) : new Date(e.start).toLocaleString('en-US', { weekday: 'long', month: 'long', day: 'numeric', hour: 'numeric', minute: '2-digit' }) });

/** Gemini draws a picture; it is saved in Files/Photos. */
async function makeImage(a, ctx) {
  const k = keys();
  const g = await gemini(`/models/${k.imageModel}:generateContent`, { contents: [{ role: 'user', parts: [{ text: String(a.prompt || '') }] }],
    generationConfig: { responseModalities: ['IMAGE', 'TEXT'] } }, 90000, { native: true, kind: 'image' });
  let blob, ext, by = 'Gemini';
  const part = g.ok ? (g.json.candidates?.[0]?.content?.parts || []).find((p) => p.inlineData || p.inline_data) : null;
  if (part) {
    const d = part.inlineData || part.inline_data, mime = d.mimeType || d.mime_type || 'image/png';
    ext = mime.includes('jpeg') ? 'jpg' : 'png';
    blob = new Blob([Uint8Array.from(atob(d.data), (ch) => ch.charCodeAt(0))], { type: mime });
  } else {
    // Gemini's free plan doesn't make pictures: use Pollinations instead (free, no key; one picture every 45 s per connection)
    const r = await pollinations(String(a.prompt || ''));
    if (r.error) return { error: r.error };
    ({ blob } = r); ext = 'jpg'; by = 'Pollinations';
  }
  const title = String(a.title || a.prompt || 'Image').slice(0, 60);
  const path = await uniquePath('Photos', title, ext);
  await putFile(path, blob, { title, outline: String(a.prompt || '') });
  const res = { path, type: ext, title };
  ctx.files.push(res);
  ctx.actions.push({ type: 'open_file', path });
  memory.add(`Created image "${title}" at ${path}`, 'file');
  return { ...res, made_with: by, status: 'image created, saved in Files and shown to the user' };
}

/** A picture from Pollinations (free, no key). If the free limit is busy, waits the time it asks (once). */
async function pollinations(prompt, { width = 1280, height = 896 } = {}) {
  const url = `https://image.pollinations.ai/prompt/${encodeURIComponent(prompt.slice(0, 900))}?width=${width}&height=${height}&nologo=true&seed=${Math.floor(Math.random() * 1e6)}`;
  for (let attempt = 0; attempt < 3; attempt++) {
    let r;
    try { r = await fetch(url, { signal: AbortSignal.timeout(120000) }); } catch { return { error: 'The picture service did not answer. Tell the user to try again in a minute.' }; }
    const type = r.headers.get('content-type') || '';
    if (r.ok && type.startsWith('image/')) return { blob: await r.blob() };
    const j = await r.json().catch(() => ({}));
    const wait = +((j.error?.message || '').match(/Retry after (\d+)s/) || [])[1];
    if (attempt < 2 && wait && wait <= 60) { await new Promise((ok) => setTimeout(ok, (wait + 1) * 1000)); continue; }
    return { error: r.status === 402 ? 'The free picture service allows one picture every 45 seconds. Tell the user to ask again in a minute.' : `The picture service failed (${r.status}). Tell the user plainly; do not describe an image as if you made one.` };
  }
  return { error: 'The picture service is busy. Tell the user to try again in a minute.' };
}

const WMO = { 0: 'Clear', 1: 'Mainly clear', 2: 'Partly cloudy', 3: 'Overcast', 45: 'Fog', 48: 'Fog', 51: 'Light drizzle', 53: 'Drizzle', 55: 'Heavy drizzle',
  61: 'Light rain', 63: 'Rain', 65: 'Heavy rain', 66: 'Freezing rain', 67: 'Freezing rain', 71: 'Light snow', 73: 'Snow', 75: 'Heavy snow', 77: 'Snow grains',
  80: 'Rain showers', 81: 'Rain showers', 82: 'Violent showers', 85: 'Snow showers', 86: 'Snow showers', 95: 'Thunderstorm', 96: 'Thunderstorm', 99: 'Thunderstorm' };
const wxCache = new Map();
export async function weather(lat, lon) {
  const key = `${lat.toFixed(2)},${lon.toFixed(2)}`, hit = wxCache.get(key);
  if (hit && Date.now() - hit.t < 600_000) return hit.v;
  const u = `https://api.open-meteo.com/v1/forecast?latitude=${lat.toFixed(3)}&longitude=${lon.toFixed(3)}&timezone=auto&forecast_days=3`
    + '&current=temperature_2m,apparent_temperature,relative_humidity_2m,weather_code,wind_speed_10m,precipitation'
    + '&daily=weather_code,temperature_2m_max,temperature_2m_min,precipitation_probability_max,sunrise,sunset';
  let r;
  for (let i = 0; i < 3; i++) { r = await fetch(u); if (r.status !== 429) break; await new Promise((ok) => setTimeout(ok, 1500 * (i + 1))); }
  if (!r.ok) throw new Error('weather service ' + r.status);
  const j = await r.json(), c = j.current, d = j.daily;
  const v = { source: 'Open-Meteo', units: { temperature: '°C', wind: 'km/h' },
    current: { temperature: c.temperature_2m, feelsLike: c.apparent_temperature, humidity: c.relative_humidity_2m, condition: WMO[c.weather_code] || 'Unknown', wind: c.wind_speed_10m, precipitation: c.precipitation },
    daily: d.time.map((date, i) => ({ date, condition: WMO[d.weather_code[i]] || 'Unknown', max: d.temperature_2m_max[i], min: d.temperature_2m_min[i],
      precipProbability: d.precipitation_probability_max[i], sunrise: d.sunrise[i], sunset: d.sunset[i] })) };
  wxCache.set(key, { t: Date.now(), v });
  return v;
}
async function geocode(name) {
  const r = await fetch(`https://geocoding-api.open-meteo.com/v1/search?count=1&language=en&name=${encodeURIComponent(name)}`);
  const g = (await r.json()).results?.[0];
  return g ? { lat: g.latitude, lon: g.longitude, label: [g.name, g.admin1, g.country].filter(Boolean).join(', ') } : null;
}

// ------------------------------------------------------------------ the brain (same rules and tools as the server's)
// Everything on the headset that the AI can do for you, in one tool.
const CONTROLS = ['theme_dark', 'theme_light', 'theme_auto', 'sleep_mode', 'wake', 'lock', 'unlock', 'recenter', 'reset_layout',
  'open_apps', 'open_browser', 'open_files', 'open_settings', 'open_messages', 'open_calendar', 'open_weather', 'open_music', 'open_map', 'open_todos', 'open_places', 'open_timers',
  'open_photos', 'open_presentations', 'open_documents', 'open_spreadsheets', 'edit_presentation', 'close_window', 'back', 'scroll_down', 'scroll_up',
  'map_zoom_in', 'map_zoom_out', 'leave_place', 'next_place_view',
  'play_music', 'pause_music', 'resume_music', 'next_song', 'previous_song', 'stop_music', 'volume_up', 'volume_down',
  'next_slide', 'previous_slide', 'mic_mute', 'mic_unmute'];
{
  const ui = BRAIN.tools.find((t) => t.function.name === 'ui_action');
  if (ui) ui.function = { name: 'ui_action', description: 'Control anything on the BYTESTEIN headset: themes, sleep, lock mode (dashboard stays put / follows), open any app or window, folders, the map, leave or change a 360° place, music (playlist name optional), volume, slides in the presentation editor, scrolling, microphone. Use it whenever the user asks to do something with the interface, in any wording. Call it, then confirm in a few words.',
    parameters: { type: 'object', properties: { action: { type: 'string', enum: CONTROLS }, url: { type: 'string', description: 'for open_browser' }, playlist: { type: 'string', description: 'for play_music: playlist name, empty for the newest' } }, required: ['action'] } };
}

{
  // presentations: photos, cards and big moments, written like a person would present them
  const pr = BRAIN.tools.find((t) => t.function.name === 'create_presentation')?.function;
  if (pr) {
    pr.description = 'Create a real, editable .pptx: a designed cover, then the slides. It should look striking and feel human. ' +
      'DESIGN: mix layouts so the deck has rhythm: photo slides (image, image_left, image_right), cards (3-4 boxes), big_idea (one bold sentence), timeline, two_column, quote, table, and bullets for at most a third of the slides; stats and chart only with real figures. Give a photo to the cover (cover_image) and to at least a third of the slides: "image" is what to show, as a Wikipedia-style subject ("Burj Khalifa", "Lionel Messi", "Photosynthesis"), and real photos are fetched for it. ' +
      'WRITING: write like a thoughtful person presenting to friends or colleagues, not like an AI: plain, warm words, active voice, specific facts, names, places and examples, varied sentence length. Slide titles are short claims or questions ("Water built this city", "Why does it matter?"), never "Overview" or "Introduction". No buzzwords (leverage, delve, unlock, seamless, landscape, in today\'s world, game-changer), no emoji. Bullets: 3-5 per slide, 6-16 words, each a real point. ' +
      'Every slide gets speaker notes of 2-4 natural sentences, as he would say them. Never invent numbers, percentages or statistics: use only figures you are sure of or found with a search. Themes: midnight (dark), ivory (light, elegant), corporate (blue), sunset (warm), ocean (deep blue), forest (green). 8-14 slides unless asked.';
    const P = pr.parameters.properties;
    P.theme.enum = ['midnight', 'ivory', 'corporate', 'sunset', 'ocean', 'forest'];
    P.cover_image = { type: 'string', description: 'What the cover photo shows (a Wikipedia-style subject)' };
    const it = P.slides.items.properties;
    it.layout.enum = [...new Set([...it.layout.enum, 'image', 'image_left', 'image_right', 'cards', 'big_idea'])];
    it.image = { type: 'string', description: 'For image / image_left / image_right (optional on other layouts): what the photo shows, as a Wikipedia-style subject' };
    it.caption = { type: 'string', description: 'A short caption (image slides) or the line under a big_idea' };
    it.statement = { type: 'string', description: 'big_idea: the one bold sentence (6-14 words)' };
    it.cards = { type: 'array', description: 'cards: 3-4 boxes', items: { type: 'object', properties: { heading: { type: 'string' }, text: { type: 'string', description: '1-2 sentences' } } } };
  }
}

const HEADSET_NOTES = `
# Headset-only mode
- You are running entirely on the user's headset, with no BYTESTEIN server. The headset has its own calendar: use add_event, list_events, update_event and delete_event for appointments and schedules (not set_reminder, which is for simple reminders). Email, Google/Outlook calendars, Canva and PDF files are not available in this mode: if the user asks for them, say in one sentence that they need the BYTESTEIN server on a computer, then offer what you can do.
- Word, PowerPoint and Excel files are created on the headset and saved in Files.
- Your own knowledge stops around early 2025, and today's date is in the device context. Before answering anything about events, seasons, results, records, people's current roles, prices or anything that may have changed since then, call web_search (Wikipedia) first and answer from it. Never claim something hasn't happened yet just because you don't know about it. You cannot open a specific web page yourself here; for breaking news, say Wikipedia may not have it yet.
- You can make pictures with make_image; you can see through the headset camera when the user asks what is in front of them.\n- Prices: never state a price, cost or total from memory. BYTESTEIN checks real prices with its shopping list (Lebanese shops' live pages); tell Mahdi to ask "how much would this cost" or "make a shopping list for …".`;
const THINK = /<think>[\s\S]*?<\/think>/g;

/** Only real work (files, research, maths, plans) gets Gemini's thinking step; chat and commands answer straight away. */
const needsThought = (t) => /\b(presentation|power ?point|slides?|document|report|essay|spreadsheet|excel|budget|plan|research|compare|analy[sz]e|calculate|solve|equation|code|program|step by step|explain why|summari[sz]e)\b/i.test(t);

function pickTools(text, voiceOnly) {
  const g = new Set(['core', 'office', 'files']);
  for (const [k, rx] of Object.entries(BRAIN.routes)) if (new RegExp(rx, 'i').test(text)) g.add(k);
  if (!voiceOnly) g.add('cards');
  const names = new Set([...g].flatMap((k) => BRAIN.groups[k] || []));
  // office tools are large: only send them when the request is about a file
  if (!new RegExp(BRAIN.routes.office, 'i').test(text)) BRAIN.groups.office.forEach((n) => names.delete(n));
  return BRAIN.tools.filter((t) => names.has(t.function.name));
}
function contextBlock(device) {
  const d = Object.fromEntries(Object.entries(device || {}).filter(([, v]) => v != null && v !== '' && !(Array.isArray(v) && !v.length)));
  return `<device_context>\n${JSON.stringify(d)}\n</device_context>\n<integrations>${JSON.stringify({ 'gmail/google': 'not available in headset-only mode', 'outlook/microsoft': 'not available in headset-only mode', canva: 'not available in headset-only mode' })}</integrations>\n<memories>\n${memory.block()}\n</memories>`;
}
function windowOf(messages) {
  const starts = messages.map((m, i) => (m.role === 'user' ? i : -1)).filter((i) => i >= 0);
  const cut = starts.length > 4 ? starts.at(-4) : 0, cur = starts.at(-1) ?? 0;
  return messages.slice(cut).map((m, j) => {
    const i = cut + j;
    if (i < cur && m.role === 'tool' && m.content.length > 600) return { ...m, content: m.content.slice(0, 600) + ' …[shortened]' };
    if (i < cur && m.role === 'user' && m.content.includes('<device_context>')) return { ...m, content: m.content.split('</memories>').pop().trim() };
    return m;
  });
}

// Every number on chart and stats slides must be one the user said (a number like "5 slides" doesn't count) or come from a search.
const nums = (t) => new Set((String(t).match(/\d[\d,]*(?:\.\d+)?/g) || []).map((n) => +n.replace(/,/g, '')));
function figuresFromUser(slides, userText) {
  const said = nums(userText), shown = [];
  for (const s of slides) {
    if (s?.layout === 'chart') for (const se of s.chart?.series || []) shown.push(...(se.values || []).filter((v) => typeof v === 'number'));
    if (s?.layout === 'stats') for (const st of s.stats || []) shown.push(...nums(st.value));
  }
  return shown.length > 0 && shown.every((v) => said.has(v));
}

async function runTool(name, a, ctx) {
  switch (name) {
    case 'web_search': return webSearch(String(a.query || ''), ctx);
    case 'make_image': return makeImage(a, ctx);
    case 'visit_place': ctx.actions.push({ type: 'travel', place: a.place }); return { opening: a.place, note: 'The immersive view is opening now.' };
    case 'add_event': { const e = calendar.add({ title: a.title, start: a.start, end: a.end, allDay: a.all_day, location: a.location, remind: a.remind_minutes ?? 15, notes: a.notes }); ctx.actions.push({ type: 'open_view', view: 'calendar', day: e.start }); return { added: fmtEvent(e) }; }
    case 'list_events': return { events: calendar.between(a.from, a.to).map(fmtEvent) };
    case 'update_event': return { updated: fmtEvent(calendar.update(a.id, { ...a, remind: a.remind_minutes })) };
    case 'delete_event': return { deleted: calendar.remove(a.id) };
    case 'ui_action': ctx.actions.push(a); return { done: true };
    case 'set_timer': { const t = timers.add(Math.max(1, +a.seconds || 60), a.label); return { set: timers.spoken(t.seconds), label: t.label }; }
    case 'timers': if (a.cancel) return { cancelled: timers.cancel(a.label) }; return { running: timers.all().map((t) => ({ label: t.label, left: timers.spoken((t.end - Date.now()) / 1000) })) };
    case 'show_card': ctx.cards.push(a); return { shown: true };
    case 'remember': return memory.add(a.text, a.category);
    case 'forget': return { deleted: memory.forget(a.id, a.match) };
    case 'set_reminder': return reminders.add(a.text, a.due);
    case 'list_reminders': return { items: reminders.all() };
    case 'delete_reminder': return { deleted: reminders.del(a.id) };
    case 'list_files': return { items: await listDir(a.folder || '') };
    case 'get_weather': {
      let lat, lon, label;
      if (a.place) { const g = await geocode(a.place); if (!g) return { error: `Could not find ${a.place}.` }; ({ lat, lon, label } = g); }
      else {
        const L = ctx.device.location || {};
        if (L.lat == null) return { error: 'Location permission not granted on the headset. Ask the user for a city or to allow location.' };
        ({ lat, lon } = L); label = L.label || 'current location';
      }
      return { place: label, ...(await weather(lat, lon)) };
    }
    case 'create_presentation': {
      const figures = (a.slides || []).filter((s) => s && ['chart', 'stats'].includes(s.layout)).map((s) => s.title || '');
      if (figures.length && !ctx.searched && !figuresFromUser(a.slides || [], ctx.userText))
        return `Error: nothing was created. Chart and stats slides need real figures, but the user gave none and no web search ran this turn (slides: ${figures.join(', ')}). Never invent numbers. Search for the real figures first, or use other layouts (bullets, two_column, timeline, quote, table) and call create_presentation again.`;
    } // falls through
    case 'create_word_document': case 'create_spreadsheet': {
      const kind = { create_presentation: 'pptx', create_word_document: 'docx', create_spreadsheet: 'xlsx' }[name];
      const folder = { pptx: 'Presentations', docx: 'Documents', xlsx: 'Spreadsheets' }[kind];
      const title = a.title || a.sheets?.[0]?.title || a.sheets?.[0]?.name || 'Untitled';
      if (kind === 'pptx') await slidePhotos(a);
      const { blob, extra } = await makeFile(kind, a);
      const path = await uniquePath(folder, a.filename || title, kind);
      await putFile(path, blob, { title, outline: extra?.outline || '', ...(kind === 'pptx' ? { spec: JSON.parse(JSON.stringify(a)) } : {}) });
      const res = { path, type: kind, title, ...(extra?.count || {}) };
      ctx.files.push(res);
      memory.add(`Created ${kind.toUpperCase()} "${title}" at ${path}`, 'file');
      return { ...res, status: 'file created and saved in Files' };
    }
    default: return { error: `Unknown tool ${name}` };
  }
}

/** Real photos for a presentation: each "image" subject looked up on Wikipedia, ready to put in the slides. */
async function slidePhotos(spec) {
  const want = [];
  if (spec.cover_image) want.push([spec, 'cover_image', 'coverData']);
  (spec.slides || []).forEach((sd) => { if (sd?.image) want.push([sd, 'image', 'imageData']); });
  const { lookup, imageData } = await import('./media.js');
  const used = new Set();
  await Promise.all(want.slice(0, 16).map(async ([o, key, out]) => {
    try {
      const info = await Promise.race([lookup(String(o[key])), new Promise((ok) => setTimeout(() => ok(null), 8000))]);
      const pick = (info?.images || []).find((i) => !used.has(i.url) && !/\.svg/i.test(i.url));
      if (!pick) return;
      used.add(pick.url);
      const d = await Promise.race([imageData(pick.url, 1600), new Promise((ok) => setTimeout(() => ok(null), 10000))]);
      if (d) { o[out] = d; o[out + 'Credit'] = 'Photo: Wikimedia Commons'; }
    } catch { /* no photo: the slide is laid out without one */ }
  }));
}

const title = () => keys().title;
const turnResult = (reply, ctx, sources = []) => ({ reply, actions: ctx.actions, cards: ctx.cards, pending: [], files: ctx.files, sources });

// ------------------------------------------------------------ holograms
let holoContext = () => '';
/** main.js tells the AI what hologram is on display (and which part you picked), so “how tall is it?” just works. */
export function setHoloContext(fn) { holoContext = () => { try { const t = fn(); return t ? '\n' + t : ''; } catch { return ''; } }; }

const HOLO_RULES = `You design holograms for BYTESTEIN, a mixed-reality assistant. A hologram is an accurate 3D model built from parts, shown as glowing dots.
Answer with JSON only: {"dims": the real key measurements you build from, in metres (e.g. {"length": 4.92, "width": 2.02, "height": 1.77, "wheelbase": 2.995, "wheel_diameter": 0.78, "ground_clearance": 0.2} for a car, or height/width/depth/tiers for a building), "name": short title (2-4 words), "say": one or two spoken sentences to the user (address him as Mahdi Sir once, no lists), "parts": [...], "facts": [up to 5 short facts, each "Label: value" when it is a figure, e.g. "Height: 330 m"]}.

ACCURACY COMES FIRST. If it is a real thing (a building, landmark, vehicle, animal, object), reproduce the REAL one, not a generic version. A named product is that exact product: "a Mercedes GLE" must be recognisably a Mercedes-Benz GLE (its current generation, its proportions, roofline, grille, headlight and taillight shapes, wheel size), not a generic SUV; an iPhone 16 Pro is not a generic phone; a lion is not a generic cat.
- VEHICLES: body = one "hull" traced from the real side profile; the cabin/greenhouse = a second "hull" (with tumble) or merged into the body's outline; windows as thin dark hulls or planes following the glass shape; wheels as cylinders rotated 90° about x (correct diameter, track and wheelbase); plus the signature details (grille shape and logo, headlights, taillights, mirrors, roof rails, door lines, bumpers, exhaust).
- ANIMALS and CHARACTERS: hulls and capsules for body, head and limbs in the real proportions and pose.
- Recall its real dimensions (height, width, number of floors/sections, proportions) and use them in metres.
- Copy its real silhouette and structure: the exact number of towers, tiers, columns, arches, windows rows, wheels, legs; where they are; how they taper.
- If a reference photo is attached, match it closely: outline, proportions, every visible feature.
- Symmetric features must be placed symmetrically with exact repeated spacing (e.g. 8 columns 4 m apart).
- For your own ideas (a design the user describes), follow every detail the user gave.

Each part: {"id": short-kebab-id, "label": what it is (2-5 words), "info": one sentence about it, "shape": see below, "size": [width, height, depth] in metres, "pos": [x, y, z] centre in metres (y up, ground at y=0), "rot": [x, y, z] degrees (optional), "real": its true real-world colour "#rrggbb" (always)}.
Shapes:
- box | cylinder (optional "taper": top/bottom radius ratio) | hexprism | cone | pyramid | sphere | dome | torus | capsule | plane
- "lathe": anything round with a changing outline (domes, onion domes, minarets, spires, vases, towers, bottles, columns with capitals): "profile": [[radius 0-1, height 0-1], ...] from bottom (height 0) to top (height 1), radius as a fraction of size[0]/2. Use 6-20 points.
- "extrude": a footprint pushed straight up (buildings with a non-rectangular plan, Y-shaped or L-shaped towers, star forts): "footprint": [[x, z], ...] in metres around the part's centre (counter-clockwise), height = size[1]; optional "taper".
- "hull": THE shape for anything with flowing curves (car and truck bodies, cabins/greenhouses, planes, boats, animals, phones, bottles' bodies, characters' torsos). size = [length (x), height (y), width (z)]; "side": the outline seen from the side as [[x, y], ...] with x 0 = back to 1 = front and y 0 = bottom to 1 = top, traced point by point from the real thing (12-30 points, going round the outline: roofline, windscreen rake, bonnet, nose, bumper, underside); "plan": half-width along the length seen from above, [[x 0-1, width 0-1], ...]; "tumble": 0-0.8, how much narrower the top is (car cabins about 0.3-0.5); "squareness": 2 (round) to 8 (boxy), 4 for most cars.
- "wedge": a gable roof or ramp (ridge along x). "arch": an arch, span size[0], rise size[1], thickness size[2]. "tube": a hollow cylinder (optional "wall" thickness in metres).
Use 40 to 160 parts: enough that it is unmistakably the real thing. Break it into its real components (base/podium, each tier or setback, facades, columns, arches, windows bands, balconies, roof elements, spires, antennas; for vehicles body panels, wheels, windows, lights; for living things body segments).
Derive every part's size and position from "dims", so the whole thing has the real proportions. Every detail sits ON the surface it belongs to (lights in the bumpers, mirrors on the doors, windows in the body): nothing floats or sticks out by mistake. Rotations are rarely needed; use them only when the real part is tilted.
Everything stands on or above the ground and touches where it should. Colours: "real" is the true colour, used when the user asks for true colours.

${VEHICLE_RULES}
When the current hologram has "vehicle", change its figures to fix it (its body parts are made from them) and keep only the extra details in "parts".`;

/** Make a hologram from a description, or change the current one. Returns { name, say, parts, facts }. */
// models for hologram designs, strongest first (those the key can't use are skipped for a while)
const DESIGN_MODELS = ['gemini-3.8-flash', 'gemini-3.7-flash', 'gemini-3.6-flash', 'gemini-3-flash-preview', 'gemini-flash-latest', 'gemini-3.5-flash'];
const skipModel = new Map();

export async function designHologram({ request, current = null, selected = null, reference = null, views = null }) {
  if (!ready()) throw new LocalError(409, `My reasoning core isn't set up yet, ${title()}. Add your Gemini key in Settings, under Keys.`);
  const k = keys();
  const user = current
    ? `Current hologram (JSON):\n${JSON.stringify({ name: current.name, ...(current.vehicle ? { vehicle: current.vehicle } : {}), parts: current.parts.filter((q) => !String(q.id).startsWith('v-')).map(({ id, label, info, shape, size, pos, rot, taper, color, real, profile, footprint, wall, side, plan, tumble, squareness }) => ({ id, label, info, shape, size, pos, rot, taper, color, real, profile, footprint, wall, side, plan, tumble, squareness })), facts: current.facts })}\n` +
      (selected ? `The user is pointing at / has selected the part "${selected.id}" (${selected.label}). "this", "it" or "that part" means this part.\n` : '') +
      `Change it as asked and return the WHOLE updated hologram (keep ids of unchanged parts and their "real" colours, keep the name unless asked). Request: ${request}`
    : `Create a hologram of: ${request}` + (reference?.text ? `\n\nWhat is known about it (use these real figures):\n${reference.text.slice(0, 2500)}` : '');
  const photos = (reference?.images || (reference?.image ? [reference.image] : [])).filter(Boolean).slice(0, 3);
  let content = photos.length ? [{ type: 'text', text: user + `\n\nThe attached photo${photos.length > 1 ? 's show' : ' shows'} the real thing: match it.` }, ...photos.map((url) => ({ type: 'image_url', image_url: { url } }))] : user;
  if (current && views?.length) { // checking a design against the real thing, and fixing it
    content = [
      { type: 'text', text: `You are checking your own hologram design against the real ${request}.\n` +
        (photos.length ? `First come ${photos.length} photo(s) of the real thing, then` : 'Next come') + ` ${views.length} renders of your current model (${views.map((v) => v.label).join(', ')}), drawn as solid shapes in its "real" colours.\n` +
        `Compare them carefully, like an architect checking a scale model: overall proportions (height vs width), the silhouette and how it tapers, the number and placement of tiers, towers, columns, windows rows, arches, domes, spires; anything missing, extra, misplaced, the wrong size or the wrong colour.\n` +
        `Then return the WHOLE corrected hologram as JSON, in the same format: fix every difference, and add detail where the real thing has detail your model lacks (aim for 80-160 parts). Keep the ids of parts you keep. Put the most important fixes you made in "say" as one short spoken sentence.\n` +
        (reference?.text ? `What is known about it:\n${reference.text.slice(0, 2000)}\n` : '') +
        `Current hologram (JSON):\n${JSON.stringify({ name: current.name, ...(current.vehicle ? { vehicle: current.vehicle } : {}), parts: current.parts.filter((q) => !String(q.id).startsWith('v-')).map(({ id, label, info, shape, size, pos, rot, taper, real, profile, footprint, wall, side, plan, tumble, squareness }) => ({ id, label, info, shape, size, pos, rot, taper, real, profile, footprint, wall, side, plan, tumble, squareness })), facts: current.facts })}` },
      ...photos.map((url) => ({ type: 'image_url', image_url: { url } })),
      ...views.map((v) => ({ type: 'image_url', image_url: { url: v.url } })),
    ];
  }
  const body = (model, effort) => ({ model, reasoning_effort: effort, max_tokens: 32768, response_format: { type: 'json_object' }, messages: [{ role: 'system', content: HOLO_RULES }, { role: 'user', content }] });
  // a careful design: the stronger Flash model, thinking it through; the lighter model if that one isn't available
  // the strongest models the key can use, thinking hard. Busy (503) → wait and try again; out of allowance (429)
  // or not offered (404) → the next model. Accuracy matters more than speed here.
  const chain = [...new Set([k.designModel, ...DESIGN_MODELS].filter(Boolean))];
  let g = { ok: false, status: 0, text: 'no model answered' };
  for (const model of chain) {
    if (skipModel.get(model) > Date.now()) continue;
    for (const wait of [0, 6000, 15000, 30000]) {
      if (wait) await new Promise((ok) => setTimeout(ok, wait));
      g = await gemini('/chat/completions', body(model, views ? 'medium' : 'high'), 330000, { hedge: false });
      if (g.ok || ![0, 500, 503].includes(g.status)) break;
    }
    if (g.ok) break;
    if ([404, 429].includes(g.status)) skipModel.set(model, Date.now() + (g.status === 404 ? 7 * 86400000 : 3600000)); // remember for a while
    if (g.status === 401 || g.status === 400) break;
  }
  if (!g.ok && views) throw new LocalError(g.status || 502, 'The check could not run just now.'); // a check that can't run keeps the design as it is
  if (!g.ok && ![400, 401].includes(g.status)) g = await gemini('/chat/completions', body(k.geminiModel, 'high'), 120000, { hedge: false }); // the lighter model, as a last resort
  if (!g.ok) throw new LocalError(g.status || 502, `I couldn't design that hologram just now (${geminiWhy(g.text)}).`);
  const raw = g.json.choices?.[0]?.message?.content || '';
  let spec;
  try { spec = JSON.parse(raw.replace(/^```(?:json)?\s*|\s*```$/g, '')); } catch { throw new LocalError(502, 'The design came back garbled. Please ask again.'); }
  const num = (v, d) => (Number.isFinite(+v) ? +v : d);
  const pairs = (a, n, lo, hi) => (Array.isArray(a) ? a.filter((q) => Array.isArray(q) && q.length >= 2).slice(0, n).map((q) => [Math.max(lo, Math.min(hi, num(q[0], 0))), Math.max(lo, Math.min(hi, num(q[1], 0)))]) : undefined);
  spec.parts = (Array.isArray(spec.parts) ? spec.parts : []).slice(0, 180).map((p, i) => ({
    profile: pairs(p.profile, 32, 0, 2), footprint: pairs(p.footprint, 96, -2000, 2000), wall: p.wall != null ? Math.max(0.001, num(p.wall, 0.1)) : undefined,
    side: pairs(p.side, 48, 0, 1), plan: pairs(p.plan, 24, 0, 1), tumble: p.tumble != null ? num(p.tumble, 0) : undefined, squareness: p.squareness != null ? num(p.squareness, 4) : undefined,
    id: String(p.id || 'part-' + i).slice(0, 40), label: String(p.label || p.id || 'Part').slice(0, 60), info: String(p.info || '').slice(0, 240),
    shape: String(p.shape || 'box').toLowerCase(), size: [0, 1, 2].map((j) => Math.max(0.01, num(p.size?.[j], 1))), pos: [0, 1, 2].map((j) => num(p.pos?.[j], 0)),
    rot: p.rot ? [0, 1, 2].map((j) => num(p.rot[j], 0)) : undefined, taper: p.taper != null ? num(p.taper, 1) : undefined, color: p.color,
    real: /^#[0-9a-f]{6}$/i.test(p.real || '') ? p.real : undefined }));
  spec.parts = spec.parts.filter((q) => !q.id.startsWith('v-')); // generated vehicle parts are rebuilt below
  const veh = spec.vehicle && typeof spec.vehicle === 'object' ? spec.vehicle : (current?.vehicle && !Array.isArray(spec.parts) ? current.vehicle : null);
  if (veh) { // a car, SUV, van…: the body is built from its real figures
    try { const v = vehicleParts(veh); spec.vehicle = JSON.parse(JSON.stringify(veh)); spec.parts = [...v.parts, ...spec.parts.slice(0, 60)]; spec.dims = { ...(spec.dims || {}), ...v.dims }; }
    catch (e) { console.warn('vehicle', e); delete spec.vehicle; }
  } else delete spec.vehicle;
  if (!spec.parts.length) throw new LocalError(502, 'The design came back empty. Please describe it again.');
  spec.name = String(spec.name || current?.name || 'My idea').slice(0, 40);
  spec.facts = (Array.isArray(spec.facts) ? spec.facts : []).slice(0, 6).map(String);
  return spec;
}

/** Spec lines for a person or thing on show as a hologram (from its Wikipedia summary): "Born: …", "Height: …". */
/** How much of a person's height a picture shows (0.2–1): 1 = head to toe, about 0.55 = head to the knees. Null if unsure. */
export async function visibleFraction(dataUrl) {
  if (!ready()) return null;
  const k = keys();
  const g = await gemini('/chat/completions', { model: k.geminiModel, reasoning_effort: 'none', max_tokens: 100, response_format: { type: 'json_object' },
    messages: [{ role: 'system', content: 'Look at the person in the picture. Answer with JSON only: {"visible": the fraction of their full standing height that is in the picture, from the top of their head down to where the picture cuts them off, between 0.2 and 1 (head to toe = 1, head to mid-thigh ≈ 0.62, head to waist ≈ 0.45, head and shoulders ≈ 0.25)}.' },
      { role: 'user', content: [{ type: 'text', text: 'How much of this person is in the picture?' }, { type: 'image_url', image_url: { url: dataUrl } }] }] }, 15000);
  if (!g.ok) return null;
  try { const v = Number(JSON.parse((g.json.choices?.[0]?.message?.content || '').replace(/^```(?:json)?\s*|\s*```$/g, '')).visible); return v >= 0.15 && v <= 1 ? v : null; } catch { return null; }
}

export async function subjectSpecs(name, summary) {
  if (!ready()) return null;
  const k = keys();
  const g = await gemini('/chat/completions', { model: k.geminiModel, reasoning_effort: 'none', max_tokens: 600, response_format: { type: 'json_object' },
    messages: [{ role: 'system', content: 'Answer with JSON only: {"specs": [4 to 6 short lines, each "Label: value", e.g. "Born: 24 June 1987, Rosario", "Height: 1.70 m", "Known for: …", "Nationality: …"]}. Use only facts you are sure of; leave out anything uncertain.' },
      { role: 'user', content: `${name}\n\n${String(summary || '').slice(0, 1500)}` }] }, 15000);
  if (!g.ok) return null;
  try { const j = JSON.parse((g.json.choices?.[0]?.message?.content || '').replace(/^```(?:json)?\s*|\s*```$/g, '')); return (j.specs || []).slice(0, 6).map(String); } catch { return null; }
}

async function chat({ text, device = {}, image }, extra = '') {
  const ctx = { device, actions: [], cards: [], files: [], userText: text, searched: false, webSources: [] };
  if (!ready()) return { ...turnResult(`My reasoning core isn't set up yet, ${title()}. Add your Gemini key in Settings, under Keys.`, ctx), error: 'no_api_key' };
  const c = conv.get();
  if (image) return look(text, image, ctx, c);
  if (c.messages.length > 90) {
    const recap = c.transcript.slice(-12).map((t) => `${t.role}: ${t.text.slice(0, 400)}`).join('\n');
    c.messages = [{ role: 'user', content: 'Recap of our earlier conversation (for context only):\n' + recap }, { role: 'assistant', content: 'Understood.' }];
  }
  const base = c.messages.length;
  c.messages.push({ role: 'user', content: contextBlock(device) + holoContext() + (extra ? '\n' + extra : '') + '\n\n' + text });
  const tools = [WEB_TOOL, IMAGE_TOOL, TRAVEL_TOOL, ...TIMER_TOOLS, ...CAL_TOOLS, ...pickTools(text + ' ' + extra.slice(0, 200), !!device.voiceOnly)];
  const k = keys();
  let reply = '', tries = 0;
  const fail = (msg) => { c.messages.length = base; conv.set(c); return turnResult(msg, ctx); };
  for (let step = 0; step < 14; step++) {
    const g = await gemini('/chat/completions', { model: k.geminiModel, reasoning_effort: needsThought(text) ? 'low' : 'none', max_tokens: 8192, tool_choice: 'auto',
      messages: [{ role: 'system', content: BRAIN.systemPrompt + HEADSET_NOTES }, ...windowOf(c.messages)], tools }, 25000);
    const msg = g.ok ? g.json.choices?.[0]?.message : null;
    if (!msg) {
      console.warn('Gemini error', g.status, (g.text || '').slice(0, 200));
      // busy or slow: one quiet retry, then say what happened
      if ((g.status === 0 || g.status === 429 || g.status >= 500) && tries++ < 1) { await new Promise((ok) => setTimeout(ok, 1500)); step--; continue; }
      if (g.status === 401 || g.status === 403) return fail(`My Gemini key was rejected, ${title()}. Please check it in Settings, under Keys.`);
      if (g.status === 429) return fail(`Gemini's free limit is full for the moment, ${title()}. Ask me again in a minute.`);
      if (g.status === 0) return fail(`Gemini didn't answer in time, ${title()}. Please try again.`);
      if (g.status === 404) return fail(`The Gemini model I use isn't available on your key, ${title()}.`);
      if (g.ok || g.status === 400) return fail(`Gemini couldn't handle that one, ${title()}. Try asking it another way.`);
      return fail(`Gemini is busy right now, ${title()}. Please try again in a moment.`);
    }
    const calls = msg.tool_calls || [];
    const entry = { role: 'assistant', content: msg.content || '' };
    if (calls.length) entry.tool_calls = calls.map((x) => {
      x.id = x.id || 'call_' + uid();
      // Gemini signs its tool calls; the signature has to go back with them
      return { id: x.id, type: 'function', function: { name: x.function.name, arguments: x.function.arguments || '{}' }, ...(x.extra_content ? { extra_content: x.extra_content } : {}) };
    });
    c.messages.push(entry);
    reply = msg.content || '';
    if (!calls.length) break;
    const results = await Promise.all(calls.map(async (x) => {
      let args;
      try { args = JSON.parse(x.function.arguments || '{}'); if (typeof args !== 'object' || Array.isArray(args)) throw new Error('arguments must be an object'); }
      catch (e) { return `Error: invalid tool arguments (${e.message}). Send valid JSON matching the schema.`; }
      try { const res = await runTool(x.function.name, args, ctx); return typeof res === 'string' ? res : JSON.stringify(res); }
      catch (e) { console.warn('tool failed', x.function.name, e); return `Error: ${e.message}`; }
    }));
    calls.forEach((x, i) => c.messages.push({ role: 'tool', tool_call_id: x.id, content: results[i].slice(0, 120000) }));
    reply = '';
  }
  const sources = ctx.webSources.filter((s, i, all) => all.findIndex((x) => x.url === s.url) === i);
  if (sources.length) ctx.cards.push({ title: 'Sources', items: sources.slice(0, 12).map((s) => ({ title: s.title, url: s.url })) });
  reply = reply.replace(THINK, '').replace(/\s{2,}/g, ' ').trim() || 'Done.';
  c.transcript.push({ role: 'user', text, ts: nowIso() }, { role: 'assistant', text: reply, ts: nowIso() });
  conv.set(c);
  return turnResult(reply, ctx, sources);
}

/** "What's in front of me?": one camera photo to Gemini. The photo is sent once and never stored. */
async function look(text, image, ctx, c) {
  const k = keys();
  const system = BRAIN.personality + `\n\n# Your eyes\nThe image is a photo just taken by the user's headset camera, showing what is in front of them. Answer their question about it in 1 to 4 short spoken sentences: no lists, no markdown. Read any text they ask about exactly as written. Describe only what you can actually see; if something is unclear, say so. Address the user as ${k.title}.`;
  const url = image.startsWith('data:') ? image : 'data:image/jpeg;base64,' + image;
  const g = await gemini('/chat/completions', { model: k.geminiModel, max_tokens: 500, reasoning_effort: 'none',
    messages: [{ role: 'system', content: system }, { role: 'user', content: [{ type: 'text', text }, { type: 'image_url', image_url: { url } }] }] }, 25000);
  let reply;
  if (g.ok) reply = (g.json.choices?.[0]?.message?.content || '').replace(THINK, '').trim() || "I couldn't make out anything clearly.";
  else if (g.status === 429) reply = `My eyes need a moment, ${k.title}: Gemini's free limit is full. Ask me again in a minute.`;
  else if (g.status === 0) reply = `I couldn't reach Gemini to look just now, ${k.title}.`;
  else reply = `I couldn't look just now, ${k.title}: Gemini answered ${g.status}.`;
  c.messages.push({ role: 'user', content: '[Asked while looking through the headset camera] ' + text }, { role: 'assistant', content: reply });
  c.transcript.push({ role: 'user', text, ts: nowIso() }, { role: 'assistant', text: reply, ts: nowIso() });
  conv.set(c);
  return turnResult(reply, ctx);
}

async function morning({ device = {} }) {
  const L = device.location || {};
  const data = { localTime: device.localTime || new Date().toLocaleString(), timeZone: device.timeZone, notConnected: ['email', 'tasks'], unavailable: [] };
  const t0 = new Date(); t0.setHours(0, 0, 0, 0);
  data.events = calendar.between(t0, new Date(t0.getTime() + 864e5)).map(fmtEvent);
  if (L.lat != null) { try { data.weather = await Promise.race([weather(L.lat, L.lon), new Promise((_, no) => setTimeout(() => no(new Error('timeout')), 8000))]); } catch { data.unavailable.push('weather'); } } else data.notConnected.push('location (for weather)');
  data.reminders = reminders.all().filter((r) => new Date(r.due) < new Date(Date.now() + 864e5));
  data.battery = device.battery;
  // Nothing personal is connected on the headset, so the briefing is built from the data itself: every sentence is a fact.
  const parts = [];
  const wx = data.weather;
  if (wx) {
    parts.push(`Right now it's ${wx.current.condition.toLowerCase()} and ${Math.round(wx.current.temperature)} degrees.`);
    const d = wx.daily?.[0];
    if (d) parts.push(`Today will reach ${Math.round(d.max)}, with a ${d.precipProbability} percent chance of rain.`);
  } else parts.push("I couldn't reach the weather service just now.");
  if (data.events.length) {
    const at = (e) => (e.all_day ? '' : ` at ${new Date(e.start).toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' })}`);
    parts.push(`You have ${data.events.length === 1 ? 'one event' : data.events.length + ' events'} today: ${data.events.map((e) => e.title + at(e)).join(', ')}.`);
  } else parts.push('Your calendar is clear today.');
  for (const r of data.reminders) parts.push(`Reminder: ${r.text}.`);
  const b = data.battery || {};
  if (b.level != null && b.level < 0.2 && !b.charging) parts.push(`Your battery is low, at ${Math.round(b.level * 100)} percent.`);
  parts.push(`What shall we take on first, ${title()}?`);
  const reply = parts.join(' ');
  const c = conv.get();
  c.transcript.push({ role: 'user', text: 'Good morning, Byte.', ts: nowIso() }, { role: 'assistant', text: reply, ts: nowIso() });
  conv.set(c);
  return { data, reply, actions: [], cards: [], pending: [], files: [], sources: [] };
}

// ------------------------------------------------------------------ hearing and voice
const NOISE = new RegExp(BRAIN.noise, 'i');
const STT_HINT = 'Good morning, Bytestein. Goodnight, Bytestein.';
async function stt(form) {
  const k = keys();
  const data = await new Promise((ok, no) => { const fr = new FileReader(); fr.onload = () => ok(String(fr.result).split(',')[1]); fr.onerror = no; fr.readAsDataURL(form.get('audio')); });
  const body = { model: k.geminiModel, reasoning_effort: 'none', temperature: 0, max_tokens: 400, messages: [
    { role: 'system', content: `Transcribe the speech in the recording exactly, in the language spoken. Output only the words, with normal punctuation. The assistant's name is Bytestein (also "Byte"); common phrases: ${STT_HINT} If there is no clear speech, output exactly: [silence]` },
    { role: 'user', content: [{ type: 'input_audio', input_audio: { data, format: 'wav' } }] }] };
  let g = await gemini('/chat/completions', body, 12000);
  if (!g.ok && (g.status === 0 || g.status === 429 || g.status >= 500)) { await new Promise((ok) => setTimeout(ok, 800)); g = await gemini('/chat/completions', body, 12000); }
  if (!g.ok) throw new LocalError(g.status || 504, g.status === 401 || g.status === 403 ? 'Gemini key rejected' : `Speech recognition failed (${g.status || 'no answer'})`);
  const text = (g.json.choices?.[0]?.message?.content || '').replace(/^["“]|["”]$/g, '').replace(/\[silence\]/gi, '').trim();
  return { text, noise: !text || NOISE.test(text) || !/\p{L}{2}/u.test(text) };
}

function speakable(t) {
  return String(t).replace(/```[\s\S]*?```/g, ' ').replace(/\[([^\]]+)\]\([^)]+\)/g, '$1').replace(/https?:\/\/\S+/g, 'the link')
    .replace(/[*_#>`|]+/g, '').replace(/^\s*[-•]\s+/gm, '').replace(/\s+/g, ' ').trim();
}
/** Returns a URL an <audio> element can play while Fish Audio is still sending the sentence (MediaSource streaming). */
function ttsTicket({ text }) {
  const k = keys();
  if (k.ttsProvider === 'browser' || !k.fish) return { browser: true };
  const body = JSON.stringify({ text: speakable(text), format: 'mp3', mp3_bitrate: 128, normalize: true, latency: 'balanced', ...(k.voice ? { reference_id: k.voice } : {}) });
  const req = () => fetch(FISH, { method: 'POST', headers: { Authorization: `Bearer ${k.fish}`, 'Content-Type': 'application/json', model: k.fishModel }, body });
  if (!window.MediaSource?.isTypeSupported?.('audio/mpeg')) {
    // no streaming support: fetch the whole sentence, then play it
    const p = req().then((r) => { if (!r.ok) throw new Error('Fish Audio ' + r.status); return r.blob(); });
    return { url: p.then((b) => URL.createObjectURL(b)) };
  }
  const ms = new MediaSource(), url = URL.createObjectURL(ms);
  ms.addEventListener('sourceopen', async () => {
    let sb;
    const idle = () => (sb?.updating ? new Promise((ok) => sb.addEventListener('updateend', ok, { once: true })) : Promise.resolve());
    const end = async (err) => { try { await idle(); if (ms.readyState === 'open') err ? ms.endOfStream(err) : ms.endOfStream(); } catch { /* already closed */ } };
    try {
      sb = ms.addSourceBuffer('audio/mpeg');
      const r = await req();
      if (!r.ok) throw new Error('Fish Audio ' + r.status);
      const reader = r.body.getReader();
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        if (ms.readyState !== 'open') { reader.cancel(); return; } // stopped (interrupted)
        await idle();
        await new Promise((ok, fail) => { sb.addEventListener('updateend', ok, { once: true }); sb.addEventListener('error', fail, { once: true }); sb.appendBuffer(value); });
      }
      await end();
    } catch (e) {
      console.warn('Fish Audio failed', e);
      await end('network');
    }
  }, { once: true });
  return { url };
}

// ------------------------------------------------------------------ the router: same paths and replies as the server
const capabilities = () => {
  const k = keys();
  return { brain: 'gemini', local: true, ai: ready(), model: k.geminiModel, vision: ready(), images: ready(),
    stt: { provider: 'gemini', ready: ready() }, tts: { provider: k.fish ? k.ttsProvider : 'browser', voice: k.voice, ready: true },
    google: false, microsoft: false, canva: false, search: ready() ? 'wikipedia' : null, userTitle: k.title,
    integrations: integrations() };
};
const integrations = () => ({
  google: { configured: false, connected: false, label: 'Google (Gmail, Calendar, Tasks, Drive)' },
  microsoft: { configured: false, connected: false, label: 'Microsoft 365 (Outlook, Calendar, To Do, OneDrive)' },
  canva: { configured: false, connected: false, label: 'Canva' },
});

// ------------------------------------------------------------ Browser on the headset alone
/** Search: Wikipedia's free search, plus the full Google results in Quest Browser as the first row. */
async function browseSearch(q) {
  const results = [{ title: `Google results for “${q}”`, url: `https://www.google.com/search?q=${encodeURIComponent(q)}`, external: true }];
  try {
    const r = await fetch(`${WIKI}/w/api.php?action=query&list=search&srlimit=12&format=json&origin=*&srsearch=${encodeURIComponent(q)}`, { headers: { 'Api-User-Agent': 'BYTESTEIN/1.0 (personal headset assistant)' } });
    if (r.ok) for (const x of (await r.json()).query?.search || []) results.push({ title: x.title, url: `${WIKI}/wiki/${encodeURIComponent(x.title.replace(/ /g, '_'))}` });
  } catch { /* Wikipedia didn't answer: Google is still there */ }
  return { provider: 'wikipedia', results };
}

/** Read a page as clean text (reader view). Jina's free reader works for most sites; Wikipedia directly as a backup.
 *  If neither can, the page is shown with a button to open it in Quest Browser, never an error. */
async function browseRead(raw) {
  const url = /^https?:\/\//i.test(raw) ? raw : 'https://' + raw;
  const linksFrom = (md) => [...md.matchAll(/\[([^\]\n]{3,90})\]\((https?:\/\/[^)\s]+)\)/g)].map((m) => ({ text: m[1].replace(/[*_`]/g, ''), url: m[2] }))
    .filter((l, i, a) => !/\.(png|jpe?g|gif|svg|webp)(\?|$)/i.test(l.url) && a.findIndex((x) => x.url === l.url) === i);
  const clean = (md) => md.replace(/!\[[^\]]*\]\([^)]*\)/g, '').replace(/\[([^\]]*)\]\([^)]*\)/g, '$1').replace(/^#+\s*/gm, '').replace(/[*_`>|]/g, '').replace(/\n{3,}/g, '\n\n').trim();
  try {
    const ac = new AbortController(); const t = setTimeout(() => ac.abort(), 20000);
    const r = await fetch('https://r.jina.ai/' + url, { headers: { Accept: 'application/json', 'X-Return-Format': 'markdown' }, signal: ac.signal });
    clearTimeout(t);
    if (r.ok) {
      const d = (await r.json()).data || {};
      if (d.content) return { url: d.url || url, title: d.title || url, text: clean(d.content).slice(0, 20000), links: linksFrom(d.content).slice(0, 40) };
    }
  } catch { /* try the next way */ }
  const wiki = url.match(/^https?:\/\/(\w+)\.(?:m\.)?wikipedia\.org\/wiki\/([^#?]+)/);
  if (wiki) {
    try {
      const r = await fetch(`https://${wiki[1]}.wikipedia.org/w/api.php?action=query&prop=extracts&explaintext=1&format=json&origin=*&titles=${wiki[2]}`);
      const pg = Object.values((await r.json()).query?.pages || {})[0];
      if (pg?.extract) return { url, title: pg.title, text: pg.extract.slice(0, 20000), links: [] };
    } catch { /* fall through */ }
  }
  return { url, title: url.replace(/^https?:\/\/(www\.)?/, '').split('/')[0], text: 'This page can’t be shown in reader view here. Tap “Open full page” to see it in Quest Browser.', links: [], external: true };
}

export async function localApi(path, { method = 'GET', body, form, raw } = {}) {
  const u = new URL(path, 'https://local/'), q = (k) => u.searchParams.get(k) || '';
  const route = `${method} ${u.pathname}`;
  switch (route) {
    case 'GET /api/capabilities': return capabilities();
    case 'POST /api/chat': return chat(body);
    case 'POST /api/confirm': return { reply: 'There was nothing waiting for confirmation.', actions: [], cards: [], pending: [], files: [], sources: [] };
    case 'POST /api/briefing': return morning(body);
    case 'GET /api/conversation': return { transcript: conv.get().transcript };
    case 'DELETE /api/conversation': save(CONV, { messages: [], transcript: [] }); return { cleared: true };
    case 'POST /api/stt': return stt(form);
    case 'POST /api/tts/ticket': return ttsTicket(body);
    case 'GET /api/usage': return usageSnapshot();
    case 'GET /api/weather': return weather(+q('lat'), +q('lon'));
    case 'GET /api/reminders/due': return { due: reminders.due() };
    case 'GET /api/reminders': return { items: reminders.all() };
    case 'GET /api/messages/summary': return { connected: [], unread: 0, latest: null, errors: {} };
    case 'GET /api/messages/list': throw new LocalError(409, 'Gmail and Outlook need the BYTESTEIN server on a computer.');
    case 'GET /api/integrations': return integrations();
    case 'GET /api/memory': return { items: memory.all() };
    case 'DELETE /api/memory': save(MEM, []); return { cleared: true };
    case 'GET /api/settings': { const k = keys(); return { tts: { provider: k.fish ? k.ttsProvider : 'browser', voice: k.voice } }; }
    case 'POST /api/settings': {
      if (body.tts_voice_id != null) saveKeys({ voice: body.tts_voice_id.trim() });
      if (body.tts_provider != null) saveKeys({ ttsProvider: body.tts_provider === 'browser' ? 'browser' : 'fish' });
      return localApi('/api/settings');
    }
    case 'GET /api/files': return { path: q('path'), items: await listDir(q('path')) };
    case 'GET /api/files/preview': {
      const f = await getFile(q('path'));
      const im = /^image\//.test(f.mime || '');
      return { ...info(f), ...(im ? { image: URL.createObjectURL(f.blob) } : {}), preview: f.outline || `${f.title || info(f).name}\nOpen it to view the full file.` };
    }
    case 'GET /api/files/download': {
      const f = await getFile(q('path'));
      if (raw) return new Response(f.blob, { status: 200, headers: { 'Content-Type': f.mime } });
      return f.blob;
    }
    case 'POST /api/files/upload': {
      const file = form.get('file'), folder = (form.get('folder') || '').replace(/\/$/, '');
      return putFile((folder ? folder + '/' : '') + file.name, file);
    }
    case 'POST /api/files/mkdir': return putFile(body.path.replace(/\/$/, '') + '/.folder', new Blob([]));
    case 'POST /api/files/delete': return deletePath(body.path);
    case 'GET /api/web/search': return browseSearch(u.searchParams.get('q') || '');
    case 'GET /api/web/read': return browseRead(u.searchParams.get('url') || '');
    case 'GET /api/location/reverse': throw new LocalError(409, 'reverse geocoding runs in the browser');
    default:
      if (method === 'DELETE' && u.pathname.startsWith('/api/memory/')) return { deleted: memory.forget(decodeURIComponent(u.pathname.split('/').pop())) };
      throw new LocalError(409, 'This needs the BYTESTEIN server on a computer.');
  }
}

// ------------------------------------------------------------------ the electronics lab
const CIRCUIT_RULES = `You are BYTESTEIN's electronics instructor, building circuits on a holographic bench. You answer ONLY with JSON:
{"say": "one or two short spoken sentences, natural, no measured numbers (the simulator reports those)", "ops": [ ...changes in order... ]}
The bench (a breadboard plus boards and batteries) is described to you as it is now. Changes:
{"op":"add","type":"uno|nano|mega|esp32|pi|battery|resistor|led|button|pot|capacitor|buzzer|diode|zener|schottky|ldr|thermistor|inductor|fuse|bulb|motor|speaker|switch|rgbled|seg7|npn|pnp|nmos|pmos|reg|opamp|timer555|relay|servo|supply|solar","id":"optional","model":"for npn/pnp/nmos/pmos/reg","value":220,"color":"red","volts":9,"legs":["e10","e14"]}
{"op":"wire","from":"UNO1.D13","to":"a10","color":"optional: red|black|yellow|green|blue|orange|white|purple"}
{"op":"remove","id":"R1"}  {"op":"move","id":"LED1","legs":[...]}  {"op":"set","id":"R1","value":"1k"}  {"op":"press","id":"SW1","pressed":true}
{"op":"pin","pin":"D13","mode":"high|low|blink|pwm|input|input_pullup","period":1,"duty":0.5}  {"op":"clear"}  {"op":"board","board":"full|half"}
Breadboard (full: columns 1-63; half: 1-30): holes are row letter + column, like "e10". In each column, a-e are joined by one metal strip and f-j by another; the middle gap separates them. Rails run the whole length: "T+5", "T-5" (top) and "B+5", "B-5" (bottom); the number is just where along the rail.
Pins: UNO1.D0-D13, UNO1.A0-A5, UNO1.5V, UNO1.3V3, UNO1.GND, UNO1.VIN (same names on other boards, with their own ids); battery terminals BAT1.+ and BAT1.-. Boards and batteries sit beside the breadboard (no legs).
More parts (all really simulated): zener {"volts":5.1} [anode, cathode]; schottky [anode, cathode]; ldr {"light":0-1}; thermistor {"temp":°C}; inductor; fuse {"amps":0.5}; bulb {"volts":6,"watts":1}; motor [+, −]; speaker; switch {"on":true}; capacitor {"value":"10uF"} — all 2 legs.
rgbled 4 legs [red, common cathode, green, blue]. seg7 (common cathode, straddles the gap) 10 legs in pin order [e, d, COM, c, DP, b, a, COM, f, g] = pins 1-5 along row f left to right then pins 6-10 along row e right to left, e.g. ["f10","f11","f12","f13","f14","e14","e13","e12","e11","e10"].
Transistors, 3 legs in adjacent columns in their real pinout order: npn model 2N2222 [E,B,C], BC547 [C,B,E], TIP120 [B,C,E]; pnp 2N2907 [E,B,C], BC557 [C,B,E]; nmos 2N7000 [S,G,D], IRLZ44N (logic level, best from 5 V pins) [G,D,S], IRF520 [G,D,S]; pmos IRF9540 [G,D,S]. Always a base resistor (about 1 kΩ) for a BJT; a 10 kΩ gate-to-source pull-down for a MOSFET; a flyback diode across motor and relay coils.
reg model 7805 or 7809 [IN,GND,OUT], AMS1117-3.3 [GND,OUT,IN], LM317 [ADJ,OUT,IN] (Vout = 1.25 × (1 + R2/R1), R1 240 Ω from OUT to ADJ).
DIP-8 chips straddle the middle gap, legs in pin order 1-8 = 4 along row e left to right then 4 along row f right to left, e.g. ["e20","e21","e22","e23","f23","f22","f21","f20"]: opamp LM358 [OUT A, IN A−, IN A+, GND, IN B+, IN B−, OUT B, VCC]; timer555 [GND, TRIG, OUT, RESET, CTRL, THR, DIS, VCC] (astable: R1 VCC→DIS, R2 DIS→THR, THR joined to TRIG, capacitor TRIG→GND, RESET to VCC; f = 1.44/((R1+2R2)C)).
relay 5 legs [coil 1, coil 2, COM, NO, NC] (70 Ω coil, needs ~53 mA: drive it through a transistor). servo 3 legs [GND, V+, signal] — set its pin with {"op":"pin","pin":"D9","mode":"servo","angle":90}.
Beside the bench, like batteries: supply {"volts":12,"amps":1} (terminals PSU1.+ PSU1.-), solar {"light":0.8} (PV1.+ PV1.-). Change settings with "set", e.g. {"op":"set","id":"LDR1","light":0.2}, {"op":"set","id":"TH1","temp":60}, {"op":"set","id":"S1","on":true}, {"op":"set","id":"F1","replace":true}, {"op":"set","id":"PSU1","volts":9}.
Legs: resistor/diode/capacitor/buzzer/led 2 legs; LED legs are [anode (long leg, towards +), cathode]; diode [anode, cathode]; pot 3 legs [end, wiper, end]; button 4 legs [1,2,3,4]: 1-2 always joined, 3-4 always joined, 1-3 switched — place it across the middle gap, e.g. ["e20","f20","e22","f22"].
Rules: never put two legs of one part in the same strip (same column on the same side); one lead per hole; give every LED a series resistor (220-330 Ω on 5 V); wire ground to a - rail and power to a + rail when several parts share them; keep parts at least 2 columns apart; Arduino pins can give 20 mA (40 mA absolute maximum); use red wires for power and black for ground. Reuse parts already on the bench; only add what's needed; don't clear the bench unless asked. Set the pin modes the circuit needs (e.g. blink D13 for a blinking LED). Do what is asked even when it's a mistake (removing a needed resistor, a wrong polarity): it's a simulator, so the user learns from it. Mention the risk briefly in "say"; the simulator will show what happens. Only refuse what the bench can't hold (more parts than holes).`;

/** Turn a request into bench changes. fix: errors from the last try, to correct. */
export async function designCircuit({ request, bench, fix = null }) {
  if (!ready()) throw new LocalError(409, `My reasoning core isn't set up yet, ${title()}. Add your Gemini key in Settings, under Keys.`);
  const k = keys();
  const user = `The bench now:\n${bench}\n\nRequest: ${request}` + (fix ? `\n\nYour last changes failed: ${fix}\nReturn corrected JSON for the whole request (the bench above is unchanged). In \"say\", describe only the result, as if it went right the first time.` : '');
  const body = (model) => ({ model, reasoning_effort: 'low', max_tokens: 8000, response_format: { type: 'json_object' }, messages: [{ role: 'system', content: CIRCUIT_RULES }, { role: 'user', content: user }] });
  let g = { ok: false, status: 0, text: 'no model answered' };
  for (const model of [...new Set([...DESIGN_MODELS, k.geminiModel])]) {
    if (skipModel.get(model) > Date.now()) continue;
    g = await gemini('/chat/completions', body(model), 90000, { hedge: false });
    if (g.ok) break;
    if ([404, 429].includes(g.status)) skipModel.set(model, Date.now() + (g.status === 404 ? 7 * 86400000 : 3600000));
    if (g.status === 401 || g.status === 400) break;
  }
  if (!g.ok) throw new LocalError(g.status || 502, `I couldn't plan that circuit just now (${geminiWhy(g.text)}).`);
  const raw = g.json.choices?.[0]?.message?.content || '';
  try { const j = JSON.parse(raw.replace(/^```(?:json)?\s*|\s*```$/g, '')); return { say: String(j.say || '').slice(0, 400), ops: Array.isArray(j.ops) ? j.ops.slice(0, 80) : [] }; }
  catch { throw new LocalError(502, 'The circuit plan came back garbled. Please ask again.'); }
}

/** An Arduino sketch for the bench, saved in Documents. */
export async function writeSketch({ bench, request }) {
  if (!ready()) throw new LocalError(409, 'Add your Gemini key in Settings, under Keys.');
  const k = keys();
  const g = await gemini('/chat/completions', { model: DESIGN_MODELS.find((m) => !(skipModel.get(m) > Date.now())) || k.geminiModel, reasoning_effort: 'medium', max_tokens: 6000, response_format: { type: 'json_object' },
    messages: [{ role: 'system', content: 'Write a complete, correct Arduino sketch (C++) for the circuit described, with short comments. Use the exact pins wired on the bench. Answer as JSON: {"name": "short file name", "code": "the sketch", "say": "one spoken sentence about what it does"}.' },
      { role: 'user', content: `Bench:\n${bench}\n\nRequest: ${request}` }] }, 90000, { hedge: false });
  if (!g.ok) throw new LocalError(g.status || 502, `I couldn't write the sketch just now (${geminiWhy(g.text)}).`);
  let j; try { j = JSON.parse((g.json.choices?.[0]?.message?.content || '').replace(/^```(?:json)?\s*|\s*```$/g, '')); } catch { throw new LocalError(502, 'The sketch came back garbled. Please ask again.'); }
  const path = await uniquePath('Documents', j.name || 'sketch', 'ino');
  const file = await putFile(path, new Blob([String(j.code || '')], { type: 'text/plain' }), { title: j.name || 'Arduino sketch' });
  return { file, say: String(j.say || ''), code: String(j.code || '') };
}

// ------------------------------------------------------------------ 3D modelling
const MODEL_RULES = `You are BYTESTEIN's CAD assistant. A model is a list of simple shapes in millimetres, y up, the ground at y=0. Answer ONLY with JSON:
{"say": "one short spoken sentence", "ops": [ ...changes in order... ]}
Shapes: {"id":"S1","kind":"box|cylinder|sphere|cone|torus|wedge|pyramid|hexprism","size":[x,y,z],"pos":[x,y,z] (the shape's centre),"rot":[deg,deg,deg],"cut":false,"round":0,"wall":0,"open":[],"color":"white|silver|grey|black|red|orange|yellow|gold|green|cyan|blue|navy|purple|pink|brown|wood|copper","opacity":1,"label":"short name"}
size: box [width x, height y, depth z]; cylinder/cone/hexprism [diameter, height, -]; sphere [diameter]; torus [outer diameter, tube thickness, -], lying flat like a ring on a table (rot [90,0,0] stands it up facing front, [0,0,90] stands it up facing sideways — a mug handle on the right side is rot [90,0,0], half inside the wall); wedge: the slope rises along x. {"op":"scale","whole":true,"factor":2} scales everything.
cut:true subtracts the shape from the whole model (holes, slots, pockets). round: edge radius in mm (boxes). wall: makes the shape a hollow shell with that wall thickness; open: faces of the shell left open, from top, bottom, front, back, left, right ("remove the top face" = wall + open ["top"]).
Changes: {"op":"add","shape":{...}}  {"op":"set","id":"S1", ...any shape fields to change}  {"op":"remove","id":"S1"}  {"op":"scale","id":"S1 or omit for the whole model","factor":2}  {"op":"move","id":"S1","by":[x,y,z]}  {"op":"rename","name":"..."}
"this", "it" or "that" means the selected shape (given), or else the last one added. Edit the existing shapes rather than rebuilding; keep ids. Place new parts touching what they attach to ("on top" sits on the top surface, a hole "through" passes fully through). Use real, sensible dimensions when none are given, and say them.`;

/** One JSON answer from Gemini, trying the models in order. */
async function geminiJson(system, user, maxTokens = 6000) {
  if (!ready()) throw new LocalError(409, `Add your Gemini key in Settings, under Keys, ${title()}.`);
  const k = keys();
  let g = { ok: false, status: 0, text: 'no model answered' };
  for (const m of [...new Set([...DESIGN_MODELS, k.geminiModel])]) {
    if (skipModel.get(m) > Date.now()) continue;
    g = await gemini('/chat/completions', { model: m, reasoning_effort: 'low', max_tokens: maxTokens, response_format: { type: 'json_object' }, messages: [{ role: 'system', content: system }, { role: 'user', content: user }] }, 60000, { hedge: false });
    if (g.ok) break;
    if ([404, 429].includes(g.status)) skipModel.set(m, Date.now() + (g.status === 404 ? 7 * 86400000 : 3600000));
    if (g.status === 401 || g.status === 400) break;
  }
  if (!g.ok) throw new LocalError(g.status || 502, `I couldn't work that out just now (${geminiWhy(g.text)}).`);
  try { return JSON.parse((g.json.choices?.[0]?.message?.content || '').replace(/^```(?:json)?\s*|\s*```$/g, '')); }
  catch { throw new LocalError(502, 'That came back garbled. Please ask again.'); }
}
export async function designModel({ request, model, selected }) {
  const j = await geminiJson(MODEL_RULES, `Model now: ${JSON.stringify({ name: model.name, shapes: model.shapes })}\nSelected: ${selected || 'none'}\n\nRequest: ${request}`);
  return { say: String(j.say || '').slice(0, 300), ops: Array.isArray(j.ops) ? j.ops.slice(0, 60) : [] };
}

// ------------------------------------------------------------------ shopping lists
/** The parts a project needs, with what to search for in an electronics or maker shop. */
export async function shopParts({ request }) {
  const j = await geminiJson(`List the parts to buy for the project. Answer ONLY with JSON: {"name":"short project name","lines":[{"part":"clear part name","qty":1,"query":"2-5 words a shop's product title would contain, e.g. \"ultrasonic sensor hc-sr04\""}]}. Real, common parts; quantities as bought; at most 25 lines; no prices.`, request, 3000);
  return { name: String(j.name || 'Project').slice(0, 60), lines: (Array.isArray(j.lines) ? j.lines : []).slice(0, 25).map((l) => ({ part: String(l.part || '').slice(0, 80), qty: Math.max(1, Math.min(500, Math.round(+l.qty || 1))), query: String(l.query || l.part || '').slice(0, 80), note: '' })).filter((l) => l.part) };
}
/** For each part, which of the real shop products fit: a cheap one, a good-value one and a better one. */
export async function shopPick(lines) {
  const brief = lines.map((l, i) => `#${i} ${l.part}${l.note ? ` (${l.note})` : ''} ×${l.qty}\n${l.candidates.map((c, k) => `  [${k}] ${c.title} | ${c.shop} | $${(c.price / 100).toFixed(2)}${c.inStock ? '' : ' | out of stock'}`).join('\n') || '  (no products found)'}`).join('\n');
  const j = await geminiJson(`You match parts to real shop products. For each part # answer with indexes of products that really ARE that part (right type and value; a pack is fine if it contains it): "budget" = the cheapest suitable (compatible clones, e.g. a CH340 Uno, count for budget), "balanced" = best value and quality, "advanced" = the better or official version (may equal balanced). Products named by kind with the value picked on the shop page (e.g. \"Resistor Ohms 1/4 Watt\", \"Resistor KOhms 1/4 Watt\", \"Ceramic capacitor\") DO fit: the value is chosen there. Prefer in-stock. Use null when no product fits; never pick a wrong part. Only when none fit, give "estimate": [low, high] typical price in US dollars for one, as an estimate. Answer ONLY with JSON: {"picks":[{"i":0,"budget":2,"balanced":2,"advanced":5,"estimate":null}, ...]}`, brief, 4000);
  const out = []; for (const p of Array.isArray(j.picks) ? j.picks : []) if (Number.isInteger(p.i) && lines[p.i]) {
    const ok = (k) => (Number.isInteger(k) && lines[p.i].candidates[k] ? k : null);
    out[p.i] = { budget: ok(p.budget), balanced: ok(p.balanced), advanced: ok(p.advanced), estimate: Array.isArray(p.estimate) && p.estimate.every((x) => +x >= 0) ? p.estimate.map(Number) : null };
  }
  return out;
}
/** The list as a spreadsheet in Documents: one sheet per version, links to every product, and what is verified. */
export async function shopSheet({ name, list, budget }) {
  const when = (t) => new Date(t).toLocaleString('en-GB', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
  const sheets = ['balanced', 'budget', 'advanced'].map((t) => {
    const tot = list.totals[t];
    return { name: t[0].toUpperCase() + t.slice(1), title: `${name}: ${t} version`, subtitle: `Prices checked on the shops' own pages, ${when(list.at)}. Estimates are not shop prices.`,
      kpis: [{ label: 'VERIFIED TOTAL', value: tot.verified / 100, format: 'currency' }, ...(tot.estimate[1] ? [{ label: 'PLUS ESTIMATES', value: `$${(tot.estimate[0] / 100).toFixed(2)}–${(tot.estimate[1] / 100).toFixed(2)}` }] : []), ...(budget ? [{ label: 'YOUR BUDGET', value: budget, format: 'currency' }] : [])],
      columns: [{ header: 'Part', width: 30 }, { header: 'Qty', format: 'integer', width: 7 }, { header: 'Shop', width: 16 }, { header: 'Product', width: 46 }, { header: 'Unit price', format: 'currency', width: 12 }, { header: 'Line total', format: 'currency', width: 12 }, { header: 'Status', width: 30 }, { header: 'Note', width: 26 }, { header: 'Link', width: 50 }],
      rows: list.lines.map((l) => { const c = l.tiers[t] || l.tiers.balanced || l.tiers.budget || l.tiers.advanced;
        if (c) return [l.part, l.qty, c.shop, c.title, c.unit / 100, '=B{r}*E{r}', c.verified ? `Verified ${when(c.checked)}${c.inStock ? '' : ' · OUT OF STOCK'}` : `From shop list ${when(c.checked)} (page didn't answer)`, l.note ? (/^value /.test(l.note) ? `Choose ${l.note.slice(6)} on the page` : l.note) : '', c.url];
        return [l.part, l.qty, '', l.estimate ? 'Not found in the Lebanese shops' : 'Not found', null, null, l.estimate ? `ESTIMATE $${l.estimate[0]}–${l.estimate[1]} each (not a shop price)` : 'No price', l.note || '', ''];
      }), totals: { 'Line total': 'SUM' } };
  });
  const { blob, extra } = await makeFile('xlsx', { sheets });
  const file = await saveMade('Documents', `${name} shopping list`, 'xlsx', blob, extra);
  return file;
}
/** Save something BYTESTEIN made into one of the folders. */
export async function saveMade(folder, name, ext, blob, extra = {}) { const path = await uniquePath(folder, name, ext); return putFile(path, blob, { title: name, ...extra }); }

// ------------------------------------------------------------------ research reports, stories, conversation → slides
/** Wikipedia, politely: one request at a time, and a pause when it says it's busy (it limits fast callers). */
let wikiQueue = Promise.resolve();
const wikiApi = (q) => (wikiQueue = wikiQueue.catch(() => {}).then(async () => {
  for (let attempt = 0; attempt < 3; attempt++) {
    let r;
    try { r = await fetch(`${WIKI}/w/api.php?format=json&formatversion=2&origin=*&maxlag=5&${q}`, { headers: { 'Api-User-Agent': 'BYTESTEIN/1.0 (personal headset assistant)' } }); }
    catch { await new Promise((ok) => setTimeout(ok, 2500 * (attempt + 1))); continue; } // a "busy" answer often arrives as a network error in the browser
    if (r.ok) { const j = await r.json(); if (j.error?.code !== 'maxlag') return j; }
    if (r.status !== 429 && r.ok === false && r.status < 500) throw new Error('Wikipedia ' + r.status);
    await new Promise((ok) => setTimeout(ok, Math.min(8, +r.headers.get('retry-after') || 2 * (attempt + 1)) * 1000));
  }
  throw new Error('Wikipedia is busy');
}));
/** Whole Wikipedia articles for several searches: the sources a report may use, and nothing else. */
async function gatherSources(queries, { max = 8, chars = 7000 } = {}) {
  const titles = []; let failed = 0;
  for (const q of queries.slice(0, 4)) {
    try { for (const h of ((await wikiApi(`action=query&list=search&srlimit=3&srsearch=${encodeURIComponent(q)}`)).query?.search || []).slice(0, 2)) if (!titles.includes(h.title)) titles.push(h.title); }
    catch { failed++; if (!titles.length) break; /* Wikipedia refusing outright: don't keep the user waiting */ }
  }
  if (!titles.length && failed) throw new LocalError(503, `Wikipedia isn't answering just now, ${title()}, and I won't write it from memory. Try again in a minute.`);
  const out = [];
  await Promise.all(titles.slice(0, max).map(async (t, i) => {
    try {
      const p = (await wikiApi(`action=query&prop=extracts|info&inprop=url&explaintext=1&redirects=1&titles=${encodeURIComponent(t)}`)).query?.pages?.[0];
      if (p?.extract && p.extract.length > 400) out[i] = { title: p.title, url: p.fullurl || `${WIKI}/wiki/${encodeURIComponent(p.title.replace(/ /g, '_'))}`, text: p.extract.replace(/\n{2,}/g, '\n').slice(0, chars) };
    } catch { /* skip */ }
  }));
  return out.filter(Boolean);
}
/** Keep only citations that point at a real source; renumber nothing (numbers match the source list). */
const citeCheck = (s, n) => String(s || '').replace(/\[(\d+(?:\s*,\s*\d+)*)\]/g, (m, list) => { const ok = list.split(',').map((x) => +x.trim()).filter((x) => x >= 1 && x <= n); return ok.length ? `[${ok.join(', ')}]` : ''; });

/** A research report: searches planned by Gemini, whole articles read, every fact cited, saved as Word. */
export async function researchReport({ topic, progress }) {
  progress?.('Planning the searches…');
  const plan = await geminiJson('Plan encyclopedia searches for a research report. Answer ONLY with JSON: {"title":"report title","queries":["3 to 5 short Wikipedia search queries covering the topic from different sides"]}', topic, 800);
  const queries = (Array.isArray(plan.queries) ? plan.queries : [topic]).slice(0, 5).map(String);
  progress?.(`Reading sources for “${queries[0]}”…`);
  const src = await gatherSources([topic, ...queries]);
  if (!src.length) throw new LocalError(502, `I couldn't find sources on that, ${title()}.`);
  progress?.(`Writing from ${src.length} sources…`);
  const j = await geminiJson(`Write a research report using ONLY the numbered sources given. Every factual sentence ends with its citation like [2] or [1, 3]. Use nothing from memory. Where sources disagree or a source is thin, say so plainly. Answer ONLY with JSON:
{"title":"...","summary":"3 spoken sentences, no citations, no lists","sections":[{"heading":"...","paragraphs":["... [1]"],"bullets":["optional ... [2]"]}],"comparison":"one paragraph on how the sources agree or differ, cited","limits":"one sentence on what the sources don't cover or how current they are"}
4 to 7 sections. Clear, readable, no filler.`, `Topic: ${topic}\n\n${src.map((s, i) => `[${i + 1}] ${s.title} — ${s.url}\n${s.text}`).join('\n\n')}`, 9000);
  const n = src.length, fix = (x) => citeCheck(x, n);
  const sections = (Array.isArray(j.sections) ? j.sections : []).slice(0, 9).map((s) => ({ heading: String(s.heading || ''), paragraphs: (s.paragraphs || []).map(fix), bullets: (s.bullets || []).map(fix) }));
  if (j.comparison) sections.push({ heading: 'How the sources compare', paragraphs: [fix(j.comparison)] });
  sections.push({ heading: 'Sources', numbered: src.map((s) => `${s.title} (Wikipedia) — ${s.url}`), paragraphs: j.limits ? [String(j.limits)] : [] });
  const name = String(j.title || plan.title || topic).slice(0, 80);
  const { blob, extra } = await makeFile('docx', { title: name, subtitle: 'Research report', doc_type: 'report', sections });
  const file = await saveMade('Documents', name, 'docx', blob, { outline: extra?.outline || '' });
  memory.add(`Created research report "${name}" at ${file.path}`, 'file');
  return { file, title: name, summary: String(j.summary || ''), sources: src.map(({ title: t, url }) => ({ title: t, url })) };
}

/** A story to be told aloud. A true story is written only from Wikipedia sources and says so. */
export async function writeStory({ request }) {
  const real = /\b(?:true|real|history|historical|biography|life of|how .+ (?:began|started|happened|was (?:built|made|invented|discovered))|story of (?:the )?(?:battle|war|discovery|invention|revolution))\b/i.test(request);
  let src = [];
  if (real) {
    const subject = request.replace(/^(?:hey |ok )?byte(?:stein)?,?\s*/i, '').replace(/^(?:please )?(?:tell|read|give)(?: me| us)? (?:a |the )?(?:true |real )?story (?:of|about) /i, '').replace(/^how /i, '');
    src = await gatherSources([subject], { max: 3, chars: 6000 });
    if (!src.length) throw new LocalError(404, `I couldn't find sources for that true story, ${title()}, and I won't tell it from memory. Try naming it differently, or ask for a made-up story.`);
  }
  const j = await geminiJson(`You are BYTESTEIN telling a story aloud to Mahdi. Answer ONLY with JSON: {"title":"...","parts":["paragraph", ...],"scenes":["3 short visual descriptions of key moments, for illustrations"]}
5 to 9 paragraphs of 2 to 5 sentences, vivid, warm and easy to listen to; no markdown, no lists.${src.length ? ' This is a TRUE story: use ONLY facts from the sources given; invent no events, dates, names or quotes; where details are unknown, say so in the telling.' : ' It is fiction unless he asked otherwise.'}`, `${request}${src.length ? `\n\nSources:\n${src.map((s, i) => `[${i + 1}] ${s.title}\n${s.text}`).join('\n\n')}` : ''}`, 6000);
  const parts = (Array.isArray(j.parts) ? j.parts : []).map(String).filter(Boolean).slice(0, 12);
  if (!parts.length) throw new LocalError(502, `The story didn't come out, ${title()}. Ask me again.`);
  const name = String(j.title || 'A story').slice(0, 80);
  const sections = [{ paragraphs: parts }];
  if (src.length) sections.push({ heading: 'Based on', numbered: src.map((s) => `${s.title} (Wikipedia) — ${s.url}`) });
  const { blob } = await makeFile('docx', { title: name, subtitle: src.length ? 'A true story, told from the sources below' : 'A story by BYTESTEIN', doc_type: 'report', sections });
  const file = await saveMade('Documents', name, 'docx', blob, { outline: parts[0].slice(0, 200) });
  return { title: name, parts, scenes: (j.scenes || []).map(String).slice(0, 4), file, sources: src.map(({ title: t, url }) => ({ title: t, url })), real: !!src.length };
}
/** Pictures for a story, made one by one; each is labelled as an AI illustration. */
export async function illustrateStory(story, progress) {
  const made = [];
  for (const [i, scene] of story.scenes.entries()) {
    progress?.(`Illustration ${i + 1} of ${story.scenes.length}…`);
    const ctx = { files: [], actions: [] };
    const r = await makeImage({ prompt: `Storybook illustration, warm painterly style: ${scene}${story.real ? '. An artistic illustration, not a photograph.' : ''}`, title: `${story.title} ${i + 1}` }, ctx);
    if (r.error) { if (!made.length) throw new LocalError(503, r.error.replace(/Tell the user to /, 'Please ')); break; }
    made.push({ path: r.path, scene });
  }
  return made;
}

/** The conversation so far, made into a presentation (only what was said). */
export async function conversationSlides({ log, request }) {
  const tool = BRAIN.tools.find((t) => t.function.name === 'create_presentation')?.function;
  const talk = log.map((l) => `${l.role === 'user' ? 'Mahdi' : 'BYTESTEIN'}: ${l.text}`).join('\n').slice(-30000);
  const spec = await geminiJson(`Turn this conversation into a presentation. Use ONLY what was said in it: no new facts, and no figures that weren't said. Group it by topic, with a title slide, the main points, decisions and next steps. Answer ONLY with JSON for this function's arguments:\n${JSON.stringify(tool?.parameters || {})}`, `${request ? `What he asked for: ${request}\n\n` : ''}Conversation:\n${talk}`, 9000);
  if (!Array.isArray(spec.slides) || !spec.slides.length) throw new LocalError(502, `I couldn't shape that into slides, ${title()}.`);
  spec.slides = spec.slides.filter((s) => !['chart', 'stats'].includes(s?.layout) || figuresFromUser([s], talk)); // charts only from numbers actually said
  const ctx = { files: [], actions: [], searched: false, userText: talk };
  const r = await runTool('create_presentation', spec, ctx);
  if (r.error || typeof r === 'string') throw new LocalError(502, typeof r === 'string' ? r : r.error);
  return r;
}
