// Tiny reactive store + persisted preferences.
const PREF_KEY = 'bytestein.prefs.v1';

const defaults = {
  theme: 'light', // light (main look) | dark | auto
  autoTheme: { lightAt: '07:00', darkAt: '19:00' },
  bargeIn: true,
  voiceLock: false, // only the voice set up in Settings → Voice is obeyed (voicelock.js)
  voiceLockThreshold: 0.85,
  voiceOnly: true, // answers are spoken only; no reply text on screen
  micMuted: false,
  locationEnabled: true,
  followMe: true, // in the headset the dashboard glides back in front of you when you turn or walk
  moved: {}, // panels you moved with a controller: id -> [x, y, z, yaw] in dashboard space
  cameraAI: true,
  holoColour: false, // holograms start in their true colours instead of hologram orange
  uiDistance: 1.8, // metres, in the headset
  uiScale: 1.0,
};

function loadPrefs() {
  let p;
  try { p = { ...defaults, ...JSON.parse(localStorage.getItem(PREF_KEY) || '{}') }; } catch { p = { ...defaults }; }
  if ((p.layoutV || 0) < 4) { p.followMe = true; p.moved = {}; p.layoutV = 4; } // follows you; panels moved by accident go back
  if (p.layoutV < 5) { p.moved = {}; p.layoutV = 5; } // panels picked up by a resting hand go back to the picture's layout
  return p;
}

export const prefs = loadPrefs();
export function savePrefs(patch) {
  Object.assign(prefs, patch);
  localStorage.setItem(PREF_KEY, JSON.stringify(prefs));
  emit('prefs', prefs);
}

// Live, non-persisted state. Every value shown on the dashboard comes from a real source or stays null.
export const state = {
  effectiveTheme: 'light',
  assistant: 'sleep', // idle | listening | hearing | thinking | speaking | sleep | error
  sleep: true, // BYTESTEIN starts asleep and wakes only to "Good morning, Bytestein"
  caption: '', captionRole: '', status: 'SLEEP MODE · SAY “GOOD MORNING, BYTESTEIN”',
  mic: { available: null, active: false, error: '', level: 0 },
  speakLevel: 0,
  battery: null, // {level, charging, dischargingTime, chargingTime} or {unsupported:true}
  location: null, // {lat, lon, label, accuracy} | {error}
  xr: { arSupported: null, vrSupported: null, active: false, mode: '', blend: '', hands: 0, controllers: 0, tracking: '' },
  camera: { supported: null, permission: 'unknown', busy: false },
  scene: null, // room labels from Space Setup (plane/mesh detection)
  messages: null, // {connected, unread, latest}
  todos: [], // today's to-do list (todos.js)
  music: null, // what's playing (music.js)
  travel: null, // the 360° place you're in (travel.js): { place, items, index, mode }
  playlists: [],
  usage: null, // AI limits left, as the provider reports them
  weather: null,
  caps: null,
  local: false, // headset-only mode: no BYTESTEIN server, the headset calls Gemini and Fish Audio itself (local.js)
  window: null, // currently open window id
  pending: [],
  conversationOpenUntil: 0,
};

const listeners = new Map();
export function on(key, fn) { (listeners.get(key) || listeners.set(key, new Set()).get(key)).add(fn); return () => listeners.get(key).delete(fn); }
export function emit(key, value) { (listeners.get(key) || []).forEach((fn) => { try { fn(value); } catch (e) { console.error(e); } }); }
export function set(patch) {
  Object.assign(state, patch);
  for (const k of Object.keys(patch)) emit(k, state[k]);
  emit('*', patch);
}

export const USER_TITLE_DEFAULT = 'Mahdi Sir';
