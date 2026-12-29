// Real device data. Anything the platform does not expose is reported as unavailable, never simulated.
import { state, set, prefs, on } from './state.js';
import { get } from './api.js';
import { wall, zone, setZone, offsetMin } from './time.js';

// ---------------------------------------------------------------- headset identity
export function deviceInfo() {
  const ua = navigator.userAgent;
  let model = 'Desktop browser';
  if (/Quest 3S/i.test(ua)) model = 'Meta Quest 3S';
  else if (/Quest 3/i.test(ua)) model = 'Meta Quest 3';
  else if (/Quest Pro/i.test(ua)) model = 'Meta Quest Pro';
  else if (/Quest 2/i.test(ua)) model = 'Meta Quest 2';
  else if (/OculusBrowser|Quest/i.test(ua)) model = 'Meta Quest';
  const browser = (ua.match(/OculusBrowser\/([\d.]+)/) || [])[1];
  return { model, browser: browser ? `Quest Browser ${browser}` : navigator.userAgentData?.brands?.[0]?.brand || 'Browser', isQuest: /OculusBrowser|Quest/i.test(ua) };
}

// ---------------------------------------------------------------- battery
export async function initBattery() {
  if (!navigator.getBattery) { set({ battery: { unsupported: true } }); return; }
  try {
    const b = await navigator.getBattery();
    const upd = () => set({ battery: { level: b.level, charging: b.charging, chargingTime: b.chargingTime, dischargingTime: b.dischargingTime } });
    ['levelchange', 'chargingchange', 'chargingtimechange', 'dischargingtimechange'].forEach((e) => b.addEventListener(e, upd));
    upd();
  } catch { set({ battery: { unsupported: true } }); }
}

// ---------------------------------------------------------------- location
let geoTimer = null, geoWatch = null, lastGeocode = 0;

function metres(lat1, lon1, lat2, lon2) {
  const R = 6371000, r = Math.PI / 180;
  const a = Math.sin(((lat2 - lat1) * r) / 2) ** 2 + Math.cos(lat1 * r) * Math.cos(lat2 * r) * Math.sin(((lon2 - lon1) * r) / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(a));
}

let nameTimer = null;
/** Looks up the place name for the latest position: at most every 15 s; a lookup that comes too soon runs when allowed. */
async function lookupName() {
  const wait = lastGeocode + 15000 - Date.now();
  if (wait > 0) { clearTimeout(nameTimer); nameTimer = setTimeout(lookupName, wait); return; }
  const L = state.location;
  if (!L || L.error) return;
  lastGeocode = Date.now();
  try {
    let label, address = null;
    try {
      // OpenStreetMap at street level: the building or compound you're in, the street, the neighbourhood
      const r = await fetch(`https://nominatim.openstreetmap.org/reverse?lat=${L.lat.toFixed(6)}&lon=${L.lon.toFixed(6)}&format=jsonv2&zoom=18&addressdetails=1&namedetails=1&accept-language=en`);
      if (!r.ok) throw new Error(r.status);
      const j = await r.json(), a = j.address || {};
      const city = a.city || a.town || a.village || a.municipality || a.county || a.state;
      label = [city, a.country].filter(Boolean).join(', ');
      const road = a.road || a.pedestrian || a.footway || a.path || a.street;
      const street = road ? (a.house_number ? `${road} ${a.house_number}` : road) : '';
      const place = j.name || a.amenity || a.building || a.residential || a.shop || a.office || a.tourism || a.leisure || '';
      const area = [...new Set([a.neighbourhood || a.quarter || a.residential || a.suburb, a.suburb || a.city_district, city].filter(Boolean))]
        .filter((x) => x !== place).slice(0, 2).join(', ');
      address = { place: place !== road ? place : '', street, area, country: a.country || '' };
      if (!label) throw new Error('no place name');
    } catch (e) {
      if (state.local) throw e;
      ({ label } = await get(`/api/location/reverse?lat=${L.lat}&lon=${L.lon}`)); // with a computer: its own lookup
    }
    if (state.location?.lat === L.lat && state.location?.lon === L.lon) set({ location: { ...state.location, label, address } });
  } catch { /* keep the coordinates and the last name */ }
}

// Your time zone, from your location (the headset's own time zone setting can be wrong).
let zoneChecked = false;
async function checkZone(lat, lon) {
  zoneChecked = true;
  try {
    const r = await fetch(`https://api.open-meteo.com/v1/forecast?latitude=${lat.toFixed(2)}&longitude=${lon.toFixed(2)}&timezone=auto&forecast_days=1&current=temperature_2m`);
    if (!r.ok) throw new Error(r.status);
    if (setZone((await r.json()).timezone)) set({ tz: zone() }); // redraws the clock and prayer times
  } catch { zoneChecked = false; } // try again on the next position
}

/** Live location: the headset reports every new position as you move (Quest has no GPS; it locates by Wi-Fi). */
export function initLocation() {
  clearInterval(geoTimer);
  clearTimeout(nameTimer);
  if (geoWatch != null) navigator.geolocation?.clearWatch(geoWatch);
  geoWatch = null;
  if (!prefs.locationEnabled) { set({ location: null }); return; }
  if (!navigator.geolocation) { set({ location: { error: 'unsupported' } }); return; }
  const opts = { enableHighAccuracy: true, maximumAge: 0, timeout: 30000 };
  const onPos = async (pos) => {
    const { latitude: lat, longitude: lon, accuracy } = pos.coords;
    const prev = state.location?.error ? null : state.location;
    const moved = prev?.lat != null ? metres(prev.lat, prev.lon, lat, lon) : Infinity;
    // keep the last place name for short moves; after a long one, show coordinates until the new name arrives
    set({ location: { lat, lon, accuracy, label: moved < 5000 ? prev?.label || '' : '', address: moved < 60 ? prev?.address || null : null, live: true, updated: Date.now() } });
    // look the address up again when you have moved 40 m or more (at most every 15 s, well within the map service's rules)
    const due = !prev?.label || moved >= 40 || Date.now() - lastGeocode > 10 * 60 * 1000;
    if (due) lookupName();
    if (moved >= 20000 || !zoneChecked) checkZone(lat, lon);
  };
  const onErr = (err) => {
    if (err.code === 1) set({ location: { error: 'denied' } });
    else if (!state.location || state.location.error) set({ location: { error: 'unavailable' } }); // a timeout keeps the last good fix
  };
  geoWatch = navigator.geolocation.watchPosition(onPos, onErr, opts);
  // Some browsers report only when the position changes; ask again every 30 s so the fix never goes stale.
  geoTimer = setInterval(() => navigator.geolocation.getCurrentPosition(onPos, onErr, { ...opts, maximumAge: 15000 }), 30000);
}

// ---------------------------------------------------------------- camera (environment AI)
// Quest 3/3S expose the passthrough cameras to the web through getUserMedia (Horizon OS "headset cameras"
// permission). This is separate from passthrough rendering, which never gives pages camera pixels.
export async function initCamera() {
  if (!navigator.mediaDevices?.getUserMedia) { set({ camera: { ...state.camera, supported: false, permission: 'unsupported' } }); return; }
  let permission = 'prompt';
  try { permission = (await navigator.permissions.query({ name: 'camera' })).state; } catch { /* not queryable */ }
  let supported = null;
  try {
    const devs = await navigator.mediaDevices.enumerateDevices();
    supported = devs.some((d) => d.kind === 'videoinput');
  } catch { /* ignore */ }
  set({ camera: { ...state.camera, supported, permission: supported === false ? 'unsupported' : permission } });
}

/** Captures exactly one JPEG frame, then releases the camera. Nothing is recorded or stored. */
export async function captureFrame() {
  if (!prefs.cameraAI) throw new Error('Camera AI is turned off in Settings.');
  set({ camera: { ...state.camera, busy: true } });
  let stream;
  try {
    stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: { ideal: 'environment' }, width: { ideal: 1280 }, height: { ideal: 960 } }, audio: false });
    const video = document.createElement('video');
    video.muted = true; video.playsInline = true; video.srcObject = stream;
    await video.play();
    await new Promise((r) => setTimeout(r, 350)); // let exposure settle
    const c = document.createElement('canvas');
    c.width = video.videoWidth; c.height = video.videoHeight;
    c.getContext('2d').drawImage(video, 0, 0);
    set({ camera: { ...state.camera, busy: false, permission: 'granted', supported: true } });
    return c.toDataURL('image/jpeg', 0.82);
  } catch (e) {
    set({ camera: { ...state.camera, busy: false, permission: e.name === 'NotAllowedError' ? 'denied' : state.camera.permission } });
    throw new Error(e.name === 'NotAllowedError' ? 'Camera permission was denied.' : e.name === 'NotFoundError' ? 'No camera is available to the browser on this device.' : e.message);
  } finally {
    stream?.getTracks().forEach((t) => t.stop());
  }
}

// ---------------------------------------------------------------- room scene (Space Setup labels via WebXR plane/mesh detection)
export function readScene(frame) {
  const planes = frame.detectedPlanes, meshes = frame.detectedMeshes;
  if (!planes && !meshes) return;
  const counts = {};
  const add = (label) => { if (label) counts[label] = (counts[label] || 0) + 1; };
  planes?.forEach((p) => add(p.semanticLabel || p.orientation));
  meshes?.forEach((m) => add(m.semanticLabel));
  const key = JSON.stringify(counts);
  if (key !== JSON.stringify(state.scene?.counts || {})) set({ scene: { counts, source: 'Quest Space Setup (plane/mesh detection)' } });
}

// ---------------------------------------------------------------- screen time (inside BYTESTEIN)
const ST_KEY = 'bytestein.screentime.v1';
const SECTION_ICONS = { Assistant: 'sparkles', Dashboard: 'layout-dashboard', Browser: 'globe', Files: 'folder', Apps: 'layout-grid', Settings: 'settings', Messages: 'mail', Briefing: 'sun' };

export const screenTime = {
  data: (() => { try { return JSON.parse(localStorage.getItem(ST_KEY) || '{}'); } catch { return {}; } })(),
  dayKey() { const d = wall(); return `${d.getFullYear()}-${d.getMonth() + 1}-${d.getDate()}`; },
  section() {
    if (['listening', 'hearing', 'thinking', 'speaking'].includes(state.assistant) && state.assistant !== 'listening') return 'Assistant';
    const w = state.window;
    if (w === 'browser') return 'Browser';
    if (w === 'files') return 'Files';
    if (w === 'apps') return 'Apps';
    if (w === 'settings') return 'Settings';
    if (w === 'messages') return 'Messages';
    if (w === 'briefing') return 'Briefing';
    if (w) return 'Assistant';
    return 'Dashboard';
  },
  tick(dt) {
    if (document.visibilityState !== 'visible' || state.sleep) return;
    const k = this.dayKey();
    const day = (this.data[k] ||= { total: 0, sections: {} });
    day.total += dt;
    const s = this.section();
    day.sections[s] = (day.sections[s] || 0) + dt;
  },
  persist() {
    const keep = Object.keys(this.data).sort().slice(-14);
    this.data = Object.fromEntries(keep.map((k) => [k, this.data[k]]));
    localStorage.setItem(ST_KEY, JSON.stringify(this.data));
  },
  today() {
    const day = this.data[this.dayKey()] || { total: 0, sections: {} };
    const sections = Object.entries(day.sections).map(([name, seconds]) => ({ name, seconds, icon: SECTION_ICONS[name] || 'sparkles' }))
      .sort((a, b) => b.seconds - a.seconds);
    return { total: day.total, sections };
  },
};

let last = performance.now();
setInterval(() => { const n = performance.now(); screenTime.tick((n - last) / 1000); last = n; }, 1000);
setInterval(() => screenTime.persist(), 10000);
window.addEventListener('pagehide', () => screenTime.persist());

// ---------------------------------------------------------------- context sent to the AI with every request
export function deviceContext() {
  const now = new Date();
  const info = deviceInfo();
  const B = state.battery;
  return {
    voiceOnly: !!prefs.voiceOnly,
    localTime: now.toLocaleString('en-US', { timeZone: zone(), dateStyle: 'full', timeStyle: 'long' }),
    isoTime: new Date(now.getTime() + offsetMin(now) * 60000).toISOString().slice(0, 19),
    timeZone: zone() || Intl.DateTimeFormat().resolvedOptions().timeZone,
    tzOffsetMinutes: offsetMin(now),
    headset: info.model,
    browser: info.browser,
    battery: B && !B.unsupported ? { percent: Math.round(B.level * 100), charging: B.charging,
      minutesRemaining: Number.isFinite(B.dischargingTime) ? Math.round(B.dischargingTime / 60) : null } : 'not exposed by browser',
    location: state.location && !state.location.error ? { lat: +state.location.lat.toFixed(5), lon: +state.location.lon.toFixed(5), label: state.location.label, address: state.location.address || undefined, accuracyMetres: state.location.accuracy ? Math.round(state.location.accuracy) : undefined } : null,
    passthrough: state.xr.active ? (state.xr.blend === 'opaque' ? 'immersive VR' : 'mixed reality passthrough active') : 'not in immersive mode',
    tracking: state.xr.active ? { hands: state.xr.hands, controllers: state.xr.controllers, mode: state.xr.tracking } : null,
    roomScene: state.scene,
    theme: state.effectiveTheme,
    sleepMode: state.sleep,
    microphone: prefs.micMuted ? 'muted' : state.mic.active ? 'active' : 'off',
    openWindow: state.window,
  };
}

on('prefs', () => {});
