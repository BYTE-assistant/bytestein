// Headset-only mode: BYTESTEIN without a computer. When no BYTESTEIN server answers, the headset itself does the
// server's work: it calls Groq (brain, hearing, eyes) and Fish Audio (voice) directly with keys the user typed into
// Settings, and keeps memory, reminders, the conversation and created files in this browser's storage.
// The keys are stored only in this headset's browser (localStorage). They are sent only to Groq and Fish Audio.
import BRAIN from './brain-data.js';
import { makeFile } from './office-local.js';

const GROQ = 'https://api.groq.com/openai/v1';
const FISH = 'https://api.fish.audio/v1/tts';
// Google's Gemini, through its OpenAI-compatible endpoint (the same request shape as Groq). Allows web pages (CORS).
const GEMINI = 'https://generativelanguage.googleapis.com/v1beta/openai';
const KEYS = 'bytestein.local.keys', MEM = 'bytestein.local.memory', REM = 'bytestein.local.reminders',
  CONV = 'bytestein.local.conversation', USAGE = 'bytestein.local.usage';
const DEFAULTS = { groq: '', gemini: '', brain: 'auto', geminiModel: 'gemini-flash-lite-latest', fish: '', voice: '', fishModel: 's2.1-pro-free', ttsProvider: 'fish',
  chatModel: 'openai/gpt-oss-120b', visionModel: 'qwen/qwen3.8-27b', sttModel: 'whisper-large-v3-turbo', title: 'Mahdi Sir' };

// ------------------------------------------------------------------ small storage helpers
const load = (k, d) => { try { return JSON.parse(localStorage.getItem(k)) ?? d; } catch { return d; } };
const save = (k, v) => { try { localStorage.setItem(k, JSON.stringify(v)); } catch { /* storage full or blocked */ } };
const uid = () => Math.random().toString(36).slice(2, 12);
const nowIso = () => new Date().toISOString();

export function keys() { return { ...DEFAULTS, ...load(KEYS, {}) }; }
export function saveKeys(k) { save(KEYS, { ...keys(), ...k }); }
export const ready = () => !!(keys().groq || keys().gemini);
/** Which AI thinks and hears: Gemini when there's a Gemini key (unless Groq was chosen), else Groq. Groq is the eyes. */
export const brainName = (k = keys()) => (k.gemini && k.brain !== 'groq' ? 'gemini' : 'groq');

/** One-time setup link: …/bytestein/#setup=<base64 JSON>. The part after # never leaves the headset. */
export function takeSetupFromHash() {
  const m = location.hash.match(/^#setup=([A-Za-z0-9+/=_-]+)$/);
  if (!m) return false;
  try {
    const k = JSON.parse(atob(m[1].replace(/-/g, '+').replace(/_/g, '/')));
    const pick = {};
    for (const f of ['groq', 'gemini', 'fish', 'voice']) if (typeof k[f] === 'string') pick[f] = k[f].trim();
    saveKeys(pick);
  } catch { /* bad link: ignore */ }
  history.replaceState(null, '', location.pathname + location.search); // wipe the keys from the address bar
  return true;
}

class LocalError extends Error {
  constructor(status, detail) { super(detail); this.status = status; this.body = { detail }; }
}

// ------------------------------------------------------------------ AI usage (from Groq's own response headers)
function seconds(v) {
  if (!v) return null;
  let s = 0;
  for (const [, n, u] of String(v).matchAll(/([\d.]+)(ms|h|m|s)/g)) s += +n * { ms: 0.001, h: 3600, m: 60, s: 1 }[u];
  return s;
}
// Browsers can't read Groq's usage headers (Groq doesn't expose them to web pages), so the headset also counts the
// requests it sends each day itself. That count is exact for this headset; other devices using the same key aren't in it.
const COUNT = 'bytestein.local.count', FREE_DAILY = { 'openai/gpt-oss-120b': 100 };
const day = () => new Date().toLocaleDateString('en-CA');
function count(model, status) {
  const c = load(COUNT, {});
  const today = c.day === day() ? c : { day: day(), n: 0, vision: 0, gemini: 0 };
  if (model === 'gemini') today.gemini = (today.gemini || 0) + 1;
  else if (model === keys().chatModel) today.n++; else today.vision++;
  if (status === 429 && model === 'gemini') { today.geminiLimitedAt = Date.now(); save(COUNT, today); return; }
  if (status === 429) today.limitedAt = Date.now();
  save(COUNT, today);
}
function record(model, h, status) {
  if (model !== keys().sttModel) count(model, status);
  const n = (k) => (h.get(k) == null ? null : +h.get(k));
  if (n('x-ratelimit-limit-requests') == null) return;
  const t = Date.now();
  save(USAGE, { provider: 'Groq', model, requestsLimit: n('x-ratelimit-limit-requests'), requestsLeft: n('x-ratelimit-remaining-requests'),
    tokensLimit: n('x-ratelimit-limit-tokens'), tokensLeft: n('x-ratelimit-remaining-tokens'),
    requestsResetAt: t + (seconds(h.get('x-ratelimit-reset-requests')) || 0) * 1000,
    tokensResetAt: t + (seconds(h.get('x-ratelimit-reset-tokens')) || 0) * 1000, updated: new Date(t).toISOString() });
}
function usageSnapshot() {
  const u = load(USAGE, null);
  const kk = keys();
  if (brainName(kk) === 'gemini') { // Gemini thinks; Groq still hears and searches
    const c = load(COUNT, {}), today = c.day === day();
    return { known: false, counted: true, provider: 'Gemini', model: kk.geminiModel, used: today ? c.gemini || 0 : 0, dailyLimit: null,
      note: `Counted on this headset · Groq (eyes, web search): ${today ? (c.n || 0) + (c.vision || 0) : 0}`,
      limitedRecently: today && c.geminiLimitedAt && Date.now() - c.geminiLimitedAt < 120_000 };
  }
  if (!u) {
    const c = load(COUNT, {}), m = keys().chatModel;
    const n = c.day === day() ? c.n : 0;
    return { known: false, counted: true, provider: 'Groq', model: m, used: n, dailyLimit: FREE_DAILY[m] || null,
      limitedRecently: c.day === day() && c.limitedAt && Date.now() - c.limitedAt < 120_000 };
  }
  const t = Date.now(), out = { ...u, known: true };
  if (t >= u.requestsResetAt) out.requestsLeft = u.requestsLimit;
  if (t >= u.tokensResetAt) out.tokensLeft = u.tokensLimit;
  out.requestsResetIn = Math.max(0, Math.round((u.requestsResetAt - t) / 1000));
  return out;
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
const MIME = { pptx: 'application/vnd.openxmlformats-officedocument.presentationml.presentation', docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', pdf: 'application/pdf', png: 'image/png', jpg: 'image/jpeg', txt: 'text/plain' };
const info = (f) => ({ path: f.path, name: f.path.split('/').pop(), dir: !!f.dir, size: f.size || 0, modified: f.modified, type: f.dir ? 'folder' : f.path.split('.').pop().toLowerCase(), mime: f.mime || '' });
async function allFiles() { return (await store('readonly', (s) => s.getAll())) || []; }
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
async function groq(path, init, model) {
  const k = keys();
  if (!k.groq) throw new LocalError(503, 'No Groq key yet. Add it in Settings → Keys.');
  const r = await fetch(GROQ + path, { ...init, headers: { Authorization: `Bearer ${k.groq}`, ...(init.headers || {}) } });
  record(model, r.headers, r.status);
  return r;
}
/** One Gemini request, with a time limit: if Gemini is slow or busy, BYTESTEIN answers with Groq instead. */
const GEMINI_ERR = 'bytestein.local.geminiError';
async function gemini(path, body, ms = 15000) {
  const k = keys(), ac = new AbortController(), t = setTimeout(() => ac.abort(), ms);
  try {
    const r = await fetch(GEMINI + path, { method: 'POST', signal: ac.signal,
      headers: { Authorization: `Bearer ${k.gemini}`, 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
    count('gemini', r.status);
    if (!r.ok) {
      const t2 = await r.text();
      let why = t2.slice(0, 200);
      try { const j = JSON.parse(t2); why = (Array.isArray(j) ? j[0] : j).error?.message || why; } catch { /* keep text */ }
      save(GEMINI_ERR, { at: Date.now(), status: r.status, message: why.slice(0, 200) });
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

/** Web search for Gemini: Groq looks it up (its built-in browser search) and returns what it found, with sources. */
async function webSearch(query, ctx) {
  const k = keys();
  const r = await groq('/chat/completions', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({
    model: k.chatModel, reasoning_effort: 'low', max_completion_tokens: 2048, tools: [{ type: 'browser_search' }], tool_choice: 'required',
    messages: [{ role: 'system', content: `Search the web for the query and report the relevant, current facts in a few short paragraphs. Today is ${new Date().toDateString()}. Only state what the sources say.` },
      { role: 'user', content: query }] }) }, k.chatModel);
  if (!r.ok) return { error: `web search unavailable (${r.status})` };
  const msg = (await r.json()).choices[0].message;
  ctx.searched = true;
  const found = sourcesFrom(msg.executed_tools);
  ctx.webSources.push(...found);
  return { findings: (msg.content || '').replace(CITE, '').replace(THINK, '').trim().slice(0, 6000), sources: found.slice(0, 8) };
}
const WEB_TOOL = { type: 'function', function: { name: 'web_search', description: 'Search the web for current or factual information (news, prices, scores, weather elsewhere, facts you are unsure of). Returns findings and source links.',
  parameters: { type: 'object', properties: { query: { type: 'string', description: 'What to search for' } }, required: ['query'] } } };
// Groq rejects fields it doesn't know, such as Gemini's thought signatures on tool calls.
const forGroq = (ms) => ms.map((m) => (m.tool_calls ? { ...m, tool_calls: m.tool_calls.map(({ extra_content, ...x }) => x) } : m));

// How long Groq asks us to wait. Browsers can't read its retry headers, but the error message says it too: "try again in 7.66s".
const waitFor = (r, body = '') => {
  const ra = +r.headers.get('retry-after');
  if (ra) return ra;
  const m = String(body).match(/try again in ((?:\d+h)?(?:\d+m)?[\d.]+(?:ms|s))/i);
  return seconds(m?.[1]) ?? seconds(r.headers.get('x-ratelimit-reset-tokens')) ?? 60;
};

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
const HEADSET_NOTES = `
# Headset-only mode
- You are running entirely on the user's headset, with no BYTESTEIN server. Email, calendars, tasks, Canva and PDF files are not available in this mode: if the user asks for them, say in one sentence that they need the BYTESTEIN server on a computer, then offer what you can do.
- Word, PowerPoint and Excel files are created on the headset and saved in Files.
- You cannot open a specific web page yourself here; use your web search (browser_search or web_search) to look things up.`;
const CITE = /【[^】]*】/g, URL_LINE = /URL:\s*(?:\n?L\d+:\s*)?(https?:\/\/\S+)/g, THINK = /<think>[\s\S]*?<\/think>/g;

function pickTools(text, voiceOnly) {
  const g = new Set(['core', 'office', 'files']);
  for (const [k, rx] of Object.entries(BRAIN.routes)) if (new RegExp(rx, 'i').test(text)) g.add(k);
  if (!voiceOnly) g.add('cards');
  const names = new Set([...g].flatMap((k) => BRAIN.groups[k] || []));
  // office tools are large: only send them when the request is about a file
  if (!new RegExp(BRAIN.routes.office, 'i').test(text)) BRAIN.groups.office.forEach((n) => names.delete(n));
  return BRAIN.tools.filter((t) => names.has(t.function.name));
}
function sourcesFrom(executed) {
  const found = [];
  for (const t of executed || []) {
    const out = t.output || '';
    for (const m of out.matchAll(URL_LINE)) {
      const url = m[1].replace(/[).,\]]+$/, '');
      if (url.includes('exa.ai/search') || found.some((s) => s.url === url)) continue;
      const after = out.slice(m.index + m[0].length).split('\n').map((l) => l.replace(/^L\d+:\s*/, '').trim()).find(Boolean);
      found.push({ title: (after || url).slice(0, 140), url });
    }
  }
  return found;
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
    case 'ui_action': ctx.actions.push(a); return { done: true };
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
      const { blob, extra } = await makeFile(kind, a);
      const path = await uniquePath(folder, a.filename || title, kind);
      await putFile(path, blob, { title, outline: extra?.outline || '' });
      const res = { path, type: kind, title, ...(extra?.count || {}) };
      ctx.files.push(res);
      memory.add(`Created ${kind.toUpperCase()} "${title}" at ${path}`, 'file');
      return { ...res, status: 'file created and saved in Files' };
    }
    default: return { error: `Unknown tool ${name}` };
  }
}

const title = () => keys().title;
const turnResult = (reply, ctx, sources = []) => ({ reply, actions: ctx.actions, cards: ctx.cards, pending: [], files: ctx.files, sources });

async function chat({ text, device = {}, image }, extra = '') {
  const ctx = { device, actions: [], cards: [], files: [], userText: text, searched: false };
  if (!ready()) return { ...turnResult(`My reasoning core isn't set up yet, ${title()}. Add your Gemini key in Settings, under Keys.`, ctx), error: 'no_api_key' };
  const c = conv.get();
  if (image) return look(text, image, ctx, c);
  if (c.messages.length > 90) {
    const recap = c.transcript.slice(-12).map((t) => `${t.role}: ${t.text.slice(0, 400)}`).join('\n');
    c.messages = [{ role: 'user', content: 'Recap of our earlier conversation (for context only):\n' + recap }, { role: 'assistant', content: 'Understood.' }];
  }
  let base = c.messages.length;
  c.messages.push({ role: 'user', content: contextBlock(device) + (extra ? '\n' + extra : '') + '\n\n' + text });
  const tools = pickTools(text + ' ' + extra.slice(0, 200), !!device.voiceOnly);
  const k = keys(), sources = [];
  let reply = '', search = true, waited = 0, bad = 0, trimmed = false;
  const useG = brainName(k) === 'gemini'; // Gemini is the only brain: no other AI answers for it
  let gTries = 0;
  ctx.webSources = [];
  const fail = (msg) => { c.messages.length = base; conv.set(c); return turnResult(msg, ctx); };
  for (let step = 0; step < 14; step++) {
    let msg;
    if (useG) {
      const g = await gemini('/chat/completions', { model: k.geminiModel, reasoning_effort: 'low', max_tokens: 8192, tool_choice: 'auto',
        messages: [{ role: 'system', content: BRAIN.systemPrompt + HEADSET_NOTES }, ...windowOf(c.messages)], tools: [...(k.groq ? [WEB_TOOL] : []), ...tools] }, 25000);
      msg = g.ok ? g.json.choices?.[0]?.message : null;
      if (!msg) {
        console.warn('Gemini error', g.status, (g.text || '').slice(0, 200));
        // busy or slow: one quiet retry, then say what happened
        if ((g.status === 0 || g.status === 429 || g.status >= 500) && gTries++ < 1) { await new Promise((ok) => setTimeout(ok, 1500)); step--; continue; }
        if (g.status === 401 || g.status === 403) return fail(`My Gemini key was rejected, ${title()}. Please check it in Settings, under Keys.`);
        if (g.status === 429) return fail(`Gemini's free limit is full for the moment, ${title()}. Ask me again in a minute.`);
        if (g.status === 0) return fail(`Gemini didn't answer in time, ${title()}. Please try again.`);
        if (g.status === 404) return fail(`The Gemini model I use isn't available on your key, ${title()}.`);
        if (g.ok || g.status === 400) return fail(`Gemini couldn't handle that one, ${title()}. Try asking it another way.`);
        return fail(`Gemini is busy right now, ${title()}. Please try again in a moment.`);
      }
    } else {
    const body = { model: k.chatModel, messages: [{ role: 'system', content: BRAIN.systemPrompt + HEADSET_NOTES }, ...forGroq(windowOf(c.messages))],
      tools: [...(search ? [{ type: 'browser_search' }] : []), ...tools], tool_choice: 'auto', max_completion_tokens: 8192 };
    if (k.chatModel.startsWith('openai/gpt-oss')) body.reasoning_effort = 'low';
    let r;
    try { r = await groq('/chat/completions', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }, k.chatModel); }
    catch (e) { if (e instanceof LocalError) throw e; return fail("I can't reach my reasoning service right now. Please check the headset's internet connection."); }
    if (!r.ok) {
      const t = await r.text();
      if (r.status === 413 && !trimmed) {
        // too big for the free plan's per-minute token limit: send only this question and the tools it needs
        trimmed = true;
        c.messages.splice(0, base);
        base = 0;
        for (let i = tools.length - 1; i >= 0; i--) if (BRAIN.groups.office.includes(tools[i].function.name) && !/presentation|slides?|deck|power ?point|word|document|spreadsheet|excel|xlsx|docx|pptx/i.test(text)) tools.splice(i, 1);
        continue;
      }
      if (r.status === 413) return fail(`That request is too large for Groq's free plan, ${title()}. Try asking for something a bit shorter.`);
      if (r.status === 400 && search && t.includes('browser_search')) { search = false; continue; }
      if (r.status === 401) return fail(`My Groq key was rejected, ${title()}. Please check it in Settings, under Keys.`);
      if (r.status === 429) {
        const w = waitFor(r, t);
        if (w <= 25 && waited < 50) { waited += w + 0.5; await new Promise((ok) => setTimeout(ok, (w + 0.5) * 1000)); continue; }
        return fail(`Groq's usage limit is full for the moment, ${title()}. Ask me again in about ${Math.max(5, Math.round(w))} seconds.`);
      }
      if (r.status === 400 && t.includes('tool_use_failed') && bad < 2) {
        bad++;
        let why = 'the arguments did not match the tool\'s schema';
        try { why = JSON.parse(t).error.message.slice(0, 600); } catch { /* keep default */ }
        c.messages.push({ role: 'user', content: `[System note: your last tool call was rejected: ${why}. Call the tool again with arguments that exactly match its schema.]` });
        continue;
      }
      console.warn('Groq error', r.status, t.slice(0, 300));
      return fail(`Something went wrong on my side (${r.status}). Please try again.`);
    }
    msg = (await r.json()).choices[0].message;
    }
    if (msg.executed_tools?.length) ctx.searched = true;
    for (const s of sourcesFrom(msg.executed_tools)) if (!sources.some((x) => x.url === s.url)) sources.push(s);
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
  for (const s of ctx.webSources) if (!sources.some((x) => x.url === s.url)) sources.push(s);
  if (sources.length) ctx.cards.push({ title: 'Sources', items: sources.slice(0, 12).map((s) => ({ title: s.title, url: s.url })) });
  reply = reply.replace(THINK, '').replace(CITE, '').replace(/\s{2,}/g, ' ').trim() || 'Done.';
  c.transcript.push({ role: 'user', text, ts: nowIso() }, { role: 'assistant', text: reply, ts: nowIso() });
  conv.set(c);
  return turnResult(reply, ctx, sources);
}

/** "What's in front of me?": one camera photo to Groq's vision model. The photo is sent once and never stored. */
async function look(text, image, ctx, c) {
  const k = keys();
  const system = BRAIN.personality + `\n\n# Your eyes\nThe image is a photo just taken by the user's headset camera, showing what is in front of them. Answer their question about it in 1 to 4 short spoken sentences: no lists, no markdown. Read any text they ask about exactly as written. Describe only what you can actually see; if something is unclear, say so. Address the user as ${k.title}.`;
  const url = image.startsWith('data:') ? image : 'data:image/jpeg;base64,' + image;
  let reply;
  const ask = [{ role: 'system', content: system }, { role: 'user', content: [{ type: 'text', text }, { type: 'image_url', image_url: { url } }] }];
  if (!k.groq) reply = `I need a Groq key to see, ${k.title}. Add it in Settings, under Keys.`;
  else try { // Groq is the eyes
    const r = await groq('/chat/completions', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ model: k.visionModel, max_completion_tokens: 500, temperature: 0.4,
      messages: [{ role: 'system', content: system }, { role: 'user', content: [{ type: 'text', text }, { type: 'image_url', image_url: { url } }] }] }) }, k.visionModel);
    if (r.status === 429) reply = `My eyes need a moment, ${k.title}: Groq's usage limit is full. Ask me again in about ${Math.max(1, Math.round(waitFor(r, await r.text())))} seconds.`;
    else if (!r.ok) reply = `I couldn't look just now, ${k.title}: the vision service answered ${r.status}.`;
    else reply = ((await r.json()).choices[0].message.content || '').replace(THINK, '').split('</think>').pop().trim() || "I couldn't make out anything clearly.";
  } catch (e) { if (e instanceof LocalError) throw e; reply = `I couldn't reach the vision service, ${k.title}.`; }
  c.messages.push({ role: 'user', content: '[Asked while looking through the headset camera] ' + text }, { role: 'assistant', content: reply });
  c.transcript.push({ role: 'user', text, ts: nowIso() }, { role: 'assistant', text: reply, ts: nowIso() });
  conv.set(c);
  return turnResult(reply, ctx);
}

async function morning({ device = {} }) {
  const L = device.location || {};
  const data = { localTime: device.localTime || new Date().toLocaleString(), timeZone: device.timeZone, notConnected: ['calendar', 'email', 'tasks'], unavailable: [] };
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
  if (brainName(k) === 'gemini') {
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
  const f = new FormData();
  f.append('file', form.get('audio'), 'speech.wav');
  f.append('model', k.sttModel); f.append('response_format', 'json'); f.append('temperature', '0');
  f.append('prompt', STT_HINT); // the recogniser spells the assistant's name right when it knows it
  const r = await groq('/audio/transcriptions', { method: 'POST', body: f }, k.sttModel);
  if (!r.ok) throw new LocalError(r.status, r.status === 401 ? 'Groq key rejected' : `Speech recognition failed (${r.status})`);
  const text = ((await r.json()).text || '').trim();
  return { text, noise: !text || NOISE.test(text) || text.replace(/\W/g, '').length < 2 };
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
  return { brain: brainName(k), local: true, ai: ready(), model: brainName(k) === 'gemini' ? k.geminiModel : k.chatModel, vision: !!k.groq,
    stt: { provider: brainName(k) === 'gemini' ? 'gemini' : 'groq', ready: ready() }, tts: { provider: k.fish ? k.ttsProvider : 'browser', voice: k.voice, ready: true },
    google: false, microsoft: false, canva: false, search: k.groq ? 'groq' : null, userTitle: k.title,
    integrations: integrations() };
};
const integrations = () => ({
  google: { configured: false, connected: false, label: 'Google (Gmail, Calendar, Tasks, Drive)' },
  microsoft: { configured: false, connected: false, label: 'Microsoft 365 (Outlook, Calendar, To Do, OneDrive)' },
  canva: { configured: false, connected: false, label: 'Canva' },
});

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
      return { ...info(f), preview: f.outline || `${f.title || info(f).name}\nOpen it to view the full file.` };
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
    case 'GET /api/web/search': throw new LocalError(409, 'Ask BYTESTEIN by voice to search the web.');
    case 'GET /api/web/read': throw new LocalError(409, 'Reading pages here needs the BYTESTEIN server. Open the link in Quest Browser instead.');
    case 'GET /api/location/reverse': throw new LocalError(409, 'reverse geocoding runs in the browser');
    default:
      if (method === 'DELETE' && u.pathname.startsWith('/api/memory/')) return { deleted: memory.forget(decodeURIComponent(u.pathname.split('/').pop())) };
      throw new LocalError(409, 'This needs the BYTESTEIN server on a computer.');
  }
}
