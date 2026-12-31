// BYTESTEIN client runtime: scene, WebXR mixed reality, input, render loop.
import * as THREE from 'three';
import { THEMES, VFOV, placement, placementXR } from './glass.js';
import { loadIcons } from './icons.js';
import { buildDashboard, LAYOUT } from './panels.js';
import { ParticleSphere } from './sphere.js';
import { Globe } from './globe.js';
import { MicWave } from './wave.js';
import { buildHeadset, PHOTO_ANGLE } from './headset.js';
import { WindowSet } from './windows.js';
import { Hair } from './hair.js';
import { Voice } from './voice.js';
import { Assistant } from './assistant.js';
import { state, set, prefs, savePrefs, on } from './state.js';
import { get, post, getKey, setKey, ApiError, setLocalMode } from './api.js';
import { keys as localKeys, saveKeys, ready as localReady, takeSetupFromHash, restoreKeys, setHoloContext, designHologram } from './local.js';
import { HoloStage } from './holostage.js';
import { builtIn, mergeSpecs, earthSpec, renderViews } from './holo.js';
import { Console, MuteButton } from './console.js';
import * as projects from './projects.js';
import { initBattery, initLocation, initCamera, readScene, screenTime } from './device.js';
import { initToday } from './today.js';
import { wall, zone } from './time.js';
import * as voiceLock from './voicelock.js';
import * as todos from './todos.js';
import * as music from './music.js';
import * as calendar from './calendar.js';
import * as calls from './calls.js';
import { PhotoSphere, findViews } from './travel.js';
import { CamWall, findCams, findLiveCams, camFavs, setFav, isFav, favsFor } from './cameras.js';
import { LabBench } from './lab.js';
import { ModelStage } from './modeller.js';
import { PerfView } from './perfview.js';
import * as circuit from './circuit.js';

const $ = (id) => document.getElementById(id);

// ------------------------------------------------------------------ boot: fonts, icons, pairing
async function boot() {
  await Promise.all(['400', '500', '600', '700'].map((w) => document.fonts.load(`${w} 20px Inter`)).concat(document.fonts.load('20px Michroma')));
  await loadIcons();
  await ensurePaired();
  start();
}

async function ensurePaired() {
  for (;;) {
    try {
      set({ caps: await get('/api/capabilities') });
      return;
    } catch (e) {
      if (!(e instanceof ApiError) || e.status !== 401) {
        // No BYTESTEIN server (e.g. opened from GitHub Pages): the headset does the server's work itself.
        setLocalMode(true);
        takeSetupFromHash();
        await restoreKeys(); // keys saved earlier come back even if the browser cleared one copy
        set({ local: true });
        if (!localReady()) { $('boot').classList.add('gone'); await askKeys(); }
        set({ caps: await get('/api/capabilities') });
        return;
      }
      $('boot').classList.add('gone');
      $('pairing').hidden = false;
      $('pairError').textContent = getKey() ? 'That key was not accepted.' : e.body?.detail || '';
      await new Promise((resolve) => {
        $('pairForm').onsubmit = (ev) => { ev.preventDefault(); setKey($('pairKey').value.trim()); resolve(); };
      });
      $('pairing').hidden = true;
    }
  }
}
/** Headset-only mode: the keys form (2D view, where the Quest keyboard works). Resolves when saved or skipped. */
function askKeys() {
  const k = localKeys();
  $('kGemini').value = k.gemini; $('kFish').value = k.fish; $('kVoice').value = k.voice; $('kWindy').value = k.windy || '';
  $('keysError').textContent = '';
  $('keysSetup').hidden = false;
  return new Promise((resolve) => {
    const done = () => { $('keysSetup').hidden = true; resolve(); };
    $('keysLater').onclick = done;
    $('keysForm').onsubmit = async (ev) => {
      ev.preventDefault();
      const fish = $('kFish').value.trim(), voice = $('kVoice').value.trim().replace(/^.*fish\.audio\/(?:[a-z-]+\/)?m\//, '').replace(/[/?#].*$/, '');
      const gemini = $('kGemini').value.trim();
      if (!gemini) { $('keysError').textContent = 'Add your Gemini key (the brain).'; return; }
      if (gemini && !/^(AIza|AQ\.)/.test(gemini)) { $('keysError').textContent = 'A Gemini key starts with AIza or AQ.'; return; }
      saveKeys({ gemini, fish, voice, windy: $('kWindy').value.trim() });
      if (state.caps) set({ caps: await get('/api/capabilities') });
      done();
    };
  });
}

window.addEventListener('bytestein:unauthorized', () => { if ($('pairing').hidden) ensurePaired(); });

// ------------------------------------------------------------------ scene
let sysFrames = 0, sysTime = 0; const startedAt = Date.now();
// New design: BYTESTEIN starts as the sphere alone. The panels come out of it only when you ask (or say yes when it
// offers), and fold back into it when you say "hide the panels".
const spawn = { v: 0, target: 0, applied: -1, homes: new Map() };
const STAY = new Set(['caption', 'nowplaying', 'travel']); // always there: what BYTESTEIN says, the song, the 360° bar
const easeOutBack = (x) => { const c = 1.35; return 1 + (c + 1) * Math.pow(x - 1, 3) + c * Math.pow(x - 1, 2); };
// The old glass panels are gone from this design (spawn.target stays 0): "bring up the panels / console" brings out
// the curved control console instead.
function spawnPanels(on) { return consoleBar.show(on); }
function captureHomes() {
  for (const [id, p] of Object.entries(panels)) if (!STAY.has(id)) spawn.homes.set(id, { pos: p.mesh.position.clone(), scale: p.mesh.scale.clone() });
}
const _sp = new THREE.Vector3();
function applySpawn() {
  const v = spawn.v, ids = Object.keys(panels).filter((id) => !STAY.has(id));
  const from = sphere.group.position;
  ids.forEach((id, i) => {
    const p = panels[id], h = spawn.homes.get(id);
    if (!h) return;
    const delay = (i / ids.length) * 0.35; // one after another, like they're being pulled out of the sphere
    const x = Math.max(0, Math.min(1, (v - delay) / (1 - 0.35)));
    const e = x <= 0 ? 0 : x >= 1 ? 1 : easeOutBack(x);
    p.mesh.position.lerpVectors(from, h.pos, Math.min(1, e));
    p.mesh.scale.copy(h.scale).multiplyScalar(Math.max(0.001, e));
    p.spawnFade = Math.min(1, x * 1.6);
    p.setOpacity((p.baseOpacity ?? 1) * p.spawnFade);
  });
  const all = v >= 0.999;
  globe.group.visible = all && !state.sleep && !state.travel;
  headset.visible = all && !state.sleep && !state.travel;
}
let travelSphere;
let hair, renderer, scene, camera, dash, sphere, globe, headset, panels, windows, voice, assistant, bgDark, bgLight, micWave, holo, consoleBar, muteBtn, camWall, bench, modelStage, perfView;
let designCache = null, holoWasOpen = false;
const raycaster = new THREE.Raycaster();
const clock = new THREE.Timer();

function makeBackground(light) {
  // 2D preview only: a softly defocused evening living room like the reference photo.
  // In the headset the real room (passthrough) is shown instead and this is never drawn.
  const W = 1280, H = 720;
  const room = document.createElement('canvas');
  room.width = W; room.height = H;
  const g = room.getContext('2d');
  const lin = (y0, y1, stops) => { const gr = g.createLinearGradient(0, y0, 0, y1); stops.forEach(([o, c]) => gr.addColorStop(o, c)); return gr; };
  const glow = (x, y, r, c) => { const gr = g.createRadialGradient(x, y, 0, x, y, r); gr.addColorStop(0, c); gr.addColorStop(1, 'rgba(0,0,0,0)'); g.fillStyle = gr; g.fillRect(x - r, y - r, r * 2, r * 2); };
  // walls and ceiling
  g.fillStyle = lin(0, H, [[0, '#5d5146'], [0.18, '#85766a'], [0.62, '#75685c'], [1, '#4a4036']]);
  g.fillRect(0, 0, W, H);
  g.fillStyle = 'rgba(255,240,220,0.06)'; g.fillRect(0, 0, W, 140); // ceiling
  g.fillStyle = 'rgba(0,0,0,0.18)'; g.fillRect(0, 138, W, 6); // crown moulding shadow
  // night window with city lights, centre
  const wx = 560, wy = 175, ww = 270, wh = 265;
  g.fillStyle = lin(wy, wy + wh, [[0, '#1b2230'], [0.7, '#2a2c35'], [1, '#3b3530']]);
  g.fillRect(wx, wy, ww, wh);
  let seed = 7; const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
  for (let k = 0; k < 140; k++) {
    const x = wx + rnd() * ww, y = wy + wh * (0.45 + rnd() * 0.5);
    g.fillStyle = `rgba(255,${190 + rnd() * 50 | 0},${110 + rnd() * 60 | 0},${0.35 + rnd() * 0.6})`;
    g.fillRect(x, y, 1.5 + rnd() * 2.5, 1.5 + rnd() * 2.5);
  }
  for (let k = 0; k < 18; k++) { // dark tower silhouettes
    const x = wx + rnd() * ww, bw = 14 + rnd() * 26, top = wy + wh * (0.4 + rnd() * 0.3);
    g.fillStyle = 'rgba(14,16,22,0.55)'; g.fillRect(x, top, bw, wy + wh - top);
  }
  g.strokeStyle = '#d9d2c8'; g.lineWidth = 7; g.strokeRect(wx, wy, ww, wh);
  g.lineWidth = 5; g.beginPath(); g.moveTo(wx + ww / 3, wy); g.lineTo(wx + ww / 3, wy + wh); g.moveTo(wx + 2 * ww / 3, wy); g.lineTo(wx + 2 * ww / 3, wy + wh); g.stroke();
  // curtains either side of the window
  for (const [x0, x1] of [[455, 565], [825, 930]]) {
    g.fillStyle = lin(150, 500, [[0, '#a89c8e'], [1, '#7c7064']]);
    g.fillRect(x0, 150, x1 - x0, 350);
    for (let x = x0 + 8; x < x1; x += 16) { g.fillStyle = 'rgba(0,0,0,0.10)'; g.fillRect(x, 150, 6, 350); }
  }
  // floor and rug
  g.fillStyle = lin(495, H, [[0, '#4a3a2c'], [1, '#2a2019']]);
  g.fillRect(0, 495, W, H - 495);
  g.fillStyle = 'rgba(150,140,128,0.35)';
  g.beginPath(); g.ellipse(560, 640, 360, 70, 0, 0, Math.PI * 2); g.fill();
  // sofa (left), coffee table, bookshelf, floor lamp
  g.fillStyle = '#857d74'; g.fillRect(60, 410, 360, 120); g.fillStyle = '#958d84'; g.fillRect(40, 450, 400, 80);
  g.fillStyle = '#7a7269'; g.fillRect(90, 420, 90, 60); g.fillRect(200, 420, 90, 60); g.fillRect(310, 420, 90, 60);
  g.fillStyle = '#3e3026'; g.fillRect(430, 525, 170, 18); g.fillRect(440, 543, 8, 60); g.fillRect(582, 543, 8, 60);
  g.fillStyle = '#4a3a2e'; g.fillRect(340, 230, 85, 270);
  for (let y = 250; y < 490; y += 48) { g.fillStyle = 'rgba(0,0,0,0.3)'; g.fillRect(345, y, 75, 4); for (let b = 0; b < 6; b++) { g.fillStyle = ['#8c6f55', '#6d7a7d', '#a49076', '#5d4d40'][b % 4]; g.fillRect(350 + b * 11, y - 30, 8, 28); } }
  g.fillStyle = '#e9dcc6'; g.fillRect(428, 300, 50, 38); g.fillStyle = '#2b2520'; g.fillRect(450, 338, 4, 170);
  // desk, chair and monitor (right)
  g.fillStyle = '#6e5440'; g.fillRect(960, 420, 320, 16); g.fillRect(975, 436, 10, 140);
  g.fillStyle = '#26272b'; g.fillRect(1190, 320, 100, 70);
  g.fillStyle = '#3c3b3e'; g.fillRect(990, 440, 90, 90); g.fillRect(1030, 530, 10, 90);
  g.fillStyle = '#c9c3ba'; g.fillRect(1150, 400, 30, 22); // lamp on desk
  // plant beside the window
  g.fillStyle = '#3f4a3a'; g.beginPath(); g.ellipse(890, 430, 40, 55, 0, 0, Math.PI * 2); g.fill();
  g.fillStyle = '#c8c0b4'; g.fillRect(872, 470, 36, 32);
  // warm lamp light
  glow(452, 320, 220, 'rgba(255,214,160,0.55)');
  glow(20, 430, 200, 'rgba(255,214,160,0.45)');
  glow(1165, 410, 160, 'rgba(255,220,170,0.35)');
  glow(640, 300, 420, 'rgba(255,230,200,0.10)');
  // defocus like a camera feed behind glass
  const c = document.createElement('canvas');
  c.width = W; c.height = H;
  const o = c.getContext('2d');
  o.filter = 'blur(6px)';
  o.drawImage(room, 0, 0);
  o.filter = 'none';
  if (!light) { o.fillStyle = 'rgba(8,7,6,0.62)'; o.fillRect(0, 0, W, H); } // dark theme: lights dimmed
  const vig = o.createRadialGradient(W / 2, H / 2, H * 0.35, W / 2, H / 2, H * 0.95);
  vig.addColorStop(0, 'rgba(0,0,0,0)'); vig.addColorStop(1, 'rgba(0,0,0,0.35)');
  o.fillStyle = vig; o.fillRect(0, 0, W, H);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

function start() {
  renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true });
  renderer.setPixelRatio(Math.min(2, window.devicePixelRatio));
  renderer.setSize(innerWidth, innerHeight);
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  // camera-like highlight roll-off so the white headset keeps its shading instead of clipping to flat white
  renderer.toneMapping = THREE.NeutralToneMapping;
  renderer.toneMappingExposure = 0.95;
  renderer.localClippingEnabled = true;
  renderer.xr.enabled = true;
  renderer.xr.setReferenceSpaceType('local-floor');
  // Slightly sharper text in the headset (10% above native resolution) while leaving GPU headroom for 90 Hz.
  // Foveation stays low because most panels sit toward the edges of the view, where strong foveation blurs them.
  renderer.xr.setFramebufferScaleFactor(1.0); // the Quest's own resolution: smooth; text is drawn at 3× so it stays sharp
  renderer.xr.setFoveation(0.5); // render the edges of your view a little lighter (you don't look there)
  $('stage').appendChild(renderer.domElement);

  scene = new THREE.Scene();
  bgDark = makeBackground(false);
  bgLight = makeBackground(true);
  camera = new THREE.PerspectiveCamera(VFOV, innerWidth / innerHeight, 0.05, 60);
  scene.add(camera);
  scene.add(new THREE.HemisphereLight(0xffffff, 0x4a4540, 1.6));
  const sun = new THREE.DirectionalLight(0xffffff, 2.2);
  sun.position.set(-1, 2, 2);
  scene.add(sun);

  travelSphere = new PhotoSphere(renderer);
  scene.add(travelSphere.mesh);
  dash = new THREE.Group();
  dash.rotation.order = 'YXZ'; // yaw, then pitch: the dashboard tilts with your head without rolling
  scene.add(dash);

  const actions = {
    travel: (cmd, place) => travel(cmd, place),
    showMap: () => showMap(),
    toggleLock: () => { const on = setLocked(prefs.followMe); assistant.status(on ? 'LOCKED IN PLACE · TAP BYTESTEIN TO UNLOCK' : 'UNLOCKED · FOLLOWING YOU', 2500); },
    toggleMic: () => toggleMic(),
    togglePassthrough: () => (state.xr.active ? renderer.xr.getSession()?.end() : enterXR()),
    openWindow: (id, params) => openWindow(id, params),
    toggleTodo: (id) => todos.toggle(id),
    music: (cmd) => { if (cmd === 'toggle') music.toggle(); else if (cmd === 'next') music.next().catch(() => {}); },
    micSpectrum: () => voice?.micSpectrum(),
  };
  panels = buildDashboard(actions);
  Object.values(panels).forEach((p) => dash.add(p.mesh));
  micWave = new MicWave(panels.mic);

  sphere = new ParticleSphere();
  dash.add(sphere.group);
  globe = new Globe();
  dash.add(globe.group);
  headset = buildHeadset(renderer);
  dash.add(headset);

  voice = new Voice({ onUtterance: (t, e) => assistant.onUtterance(t, e), onBargeIn: () => assistant.onBargeIn() });
  windows = new WindowSet({
    get assistant() { return assistant; },
    stats: () => perfView,
    showMap: () => showMap(),
    voice,
    applyTheme,
    holoColour: (on) => holo.items.forEach((x) => { if (x.kind !== 'globe') x.trueColor = on ? 1 : 0; }),
    recenter: () => recenter(),
    relayout: () => layout(),
    resetLayout: () => resetLayout(),
    todos,
    music,
    calendar,
    promptText,
    dictate,
    upload,
    openExternal,
    connect,
    confirmLocal,
    setupCalls: () => setupCalls(),
    askKeys: () => (state.xr.active ? assistant.caption('To type your keys, exit mixed reality: press the Meta button, then open Settings → Keys on the page.') : askKeys().then(() => windows.refresh())),
  }, dash);
  holo = new HoloStage(dash, {
    onAction: (a, h) => assistant.holoAction(a, h),
    pulse: (id) => { const c = controllers.find((x) => x.uuid === id); if (c) pulse(c, 0.5, 40); },
  });
  camWall = new CamWall(dash); // public city cameras round the Earth
  bench = new LabBench(dash); // the electronics lab
  modelStage = new ModelStage(dash); // 3D modelling by voice
  hair = new Hair(scene, camera); // One For All
  hair.onTaken = () => assistant.hairTaken?.();
  perfView = new PerfView(dash, renderer); // System Stats
  perfView.onShow = () => windows.place();
  // the console and the mute button
  const youAre = () => { const L = state.location; return L && !L.error && L.lat != null ? { lat: L.lat, lon: L.lon, label: [L.address?.place, L.address?.street, L.label].filter(Boolean).join(', ') || L.label || '' } : null; };
  const designList = () => {
    if (!designCache) { const L = projects.list(); designCache = [...L, ...[builtIn('burj khalifa'), earthSpec()].filter((x) => !L.some((p) => p.name === x.name))]; }
    return designCache;
  };
  projects.onChange(() => { designCache = null; });
  const speakBars = new Array(24).fill(0);
  consoleBar = new Console({
    holo: () => holo.active,
    mic: () => {
      const speaking = state.assistant === 'speaking';
      let spectrum = null;
      if (speaking) { const l = voice.speakLevel(), t = performance.now() / 90; for (let i = 0; i < speakBars.length; i++) speakBars[i] = l * (0.55 + 0.45 * Math.sin(t + i * 1.3)); spectrum = speakBars; } else if (!prefs.micMuted && state.mic.active) spectrum = voice.micSpectrum();
      return { muted: !!prefs.micMuted, state: state.sleep ? 'sleep' : state.assistant, level: state.mic.level || 0, spectrum };
    },
    locked: () => !prefs.followMe,
    toggleLock: () => actions.toggleLock(),
    toggleMic: () => { ensureAudio(); if (!state.mic.active) return; savePrefs({ micMuted: !prefs.micMuted }); voice.applyMute(); },
    designs: () => { const L = designList(), h = holo.active; if (!h) return { i: 0, n: 0, list: L }; const i = L.findIndex((p) => (h.spec.id && p.id === h.spec.id) || p.name === h.spec.name); return { i: Math.max(0, i), cur: i, n: L.length, list: L }; },
    swipe: (dir) => assistant.swipeDesign(dir),
    edit: (a) => assistant.editAction(a),
    spawn3D: () => assistant.spawn3D(),
    open: () => windows.view,
    openWindow: (v) => openWindow(v),
    clock: () => wall().toLocaleTimeString([], { hour: 'numeric', minute: '2-digit', timeZone: zone() }),
    battery: () => (state.battery && !state.battery.unsupported ? state.battery : null),
    recenter: () => recenter(),
    closeHolo: () => { if (holo.active) holo.close(holo.active); },
    theme: () => state.effectiveTheme,
    toggleTheme: () => { savePrefs({ theme: state.effectiveTheme === 'light' ? 'dark' : 'light' }); applyTheme(); },
    vol: () => (typeof prefs.musicVolume === 'number' ? prefs.musicVolume : 70) / 100,
    setVol: (v) => { const now = typeof prefs.musicVolume === 'number' ? prefs.musicVolume : 70; music.changeVolume(Math.round(Math.max(0.05, v) * 100) - now); },
    voiceVol: () => (typeof prefs.voiceVolume === 'number' ? prefs.voiceVolume : 1),
    setVoiceVol: (v) => { savePrefs({ voiceVolume: Math.round(Math.max(0.1, v) * 100) / 100 }); },
  });
  dash.add(consoleBar.mesh);
  muteBtn = new MuteButton({ mic: () => ({ muted: !!prefs.micMuted }), toggleMic: () => consoleBar.h.toggleMic() });
  dash.add(muteBtn.mesh);
  on('location', () => { const L = youAre(); for (const h of holo.items) if (h.kind === 'globe') h.setLocation(L); });
  setHoloContext(() => {
    if (assistant.hero) return assistant.heroContext();
    const h = holo.active;
    if (!h) return '';
    const sel = h.selectedPart();
    return `On display right now: a hologram of “${h.spec.name}” (${h.spec.parts.length} parts: ${[...new Set(h.spec.parts.map((p) => p.label))].slice(0, 14).join(', ')}).` +
      (h.spec.facts?.length ? ` Notes: ${h.spec.facts.join(' ')}` : '') + (sel ? ` Mahdi is pointing at / has selected: “${sel.label}” — ${sel.info || ''}. “This” or “it” means this part.` : ' “It” means this hologram.') +
      (h.spec.notes ? ` His own description of the idea: ${h.spec.notes.slice(0, 1500)}` : '');
  });
  assistant = new Assistant({ voice, ui: {
    showCard: (c) => windows.showCard(c),
    travel: (cmd, place) => travel(cmd, place),
    showMap: (z) => showMap(z),
    lock: (on) => setLocked(on),
    mapOpen: () => windows.view === 'map',
    slideEditor: () => { const w = windows.get('slides'); return w && typeof w.data.editor === 'object' ? w.data.editor : null; },
    refreshWindow: () => windows.refresh(),
    mapZoom: (d) => windows.map.zoomBy(d),
    // by voice a window always opens (or stays open); only the nav buttons toggle
    openWindow: (id, params = {}) => (windows.showing(id) ? windows.open(id, { ...windows.get(id).params, ...params }) : openWindow(id, params)),
    closeWindow: () => windows.close(),
    closeAllWindows: () => windows.closeAll(),
    windowAt: () => (windows.anyOpen ? windows.at || 0 : 0),
    notifyFiles: (files) => windows.showCard({ title: 'Created in Files', items: files.map((f) => ({ title: f.title || f.path, subtitle: `${f.type.toUpperCase()} · Files/${f.path}`, path: f.path })) }),
    runAction: (a) => runAction(a),
    openExternal: (url) => openExternal(url),
    applyTheme: () => applyTheme(),
    spawnPanels: (on) => spawnPanels(on),
    panelsOut: () => spawn.target === 1,
    holo: {
      show: (spec, opts) => holo.show(spec, opts),
      active: () => holo.active,
      all: () => holo.items,
      close: (h) => holo.close(h),
      closeAll: () => holo.closeAll(),
      resetPlaces: () => holo.resetPlaces(),
      hair: () => hair,
      save: (h) => holo.save(h),
      replace: (h, spec) => holo.replaceSpec(h, spec),
      builtIn: (name) => builtIn(name),
      merge: (a, b) => mergeSpecs(a, b),
      design: (o) => designHologram(o),
      views: (spec) => renderViews(spec),
      projects,
      designs: () => consoleBar.h.designs(),
      earth: () => earthSpec(youAre()),
    setLifeSize: (h, m) => holo.setLifeSize(h, m),
      you: () => youAre(),
      console: consoleBar,
      setActive: (h) => holo.setActive(h),
      closedSpecs: () => holo.closed || [],
    },
    cams: { find: (o) => findCams(o), findLive: (o) => findLiveCams(o), wall: camWall, favs: camFavs, setFav, isFav, favsFor },
    lab: { bench: () => bench, circuit },
    model: () => modelStage,
    perf: () => perfView,
    quality: (low) => { renderer.xr.setFoveation(low ? 1 : 0.5); },
  } });
  calls.init(); // phone call reminders: keep GitHub up to date with your plans
  { const pend = sessionStorage.getItem('bytestein.calls.pending'); // from a setup link
    if (pend) { sessionStorage.removeItem('bytestein.calls.pending');
      const pc = JSON.parse(pend);
      if (!pc.gh) { if (calls.saveNumber(pc.to)) assistant.caption(`Saved your number, ${pc.to}. It's ready for phone calls.`); }
      else calls.setup(pc).then(() => assistant.caption('Phone call reminders are on. Say “test call” and I will ring you.')).catch((e) => assistant.caption('Phone calls: ' + e.message)); } }

  layout();
  applyTheme();
  setupInput();
  // test hook for automated checks (only with ?debug in the address)
  if (/[?&]debug\b/.test(location.search)) window.__bytestein = { handFns: { handYaw, fistOf, palmPos, holoCarryStart, releaseHand }, holo, camWall, get perfView() { return perfView; }, get bench() { return bench; }, get modelStage() { return modelStage; }, circuit, projects, consoleBar, muteBtn, spawn, spawnPanels, THREE, panels, windows, dash, camera, headset, sphere, globe, controllers, get assistant() { return assistant; }, voice, music, layout, applyTheme, followHead, poke, grabStart, grabEnd, placeGlobe, renderer, set, state, prefs };
  setupXR();
  if (voiceLock.active()) voiceLock.preload(); // the voice lock's model loads in the background
  initBattery();
  initLocation();
  initToday();
  initCamera();
  assistant.startBackground();
  voice.start().then((ok) => { if (ok) set({ assistant: state.sleep ? 'sleep' : 'listening' }); });

  // redraw triggers
  const dirty = (...ids) => ids.forEach((id) => panels[id] && (panels[id].dirty = true));
  on('battery', () => dirty('battery'));
  on('usage', () => dirty('screen'));
  on('weather', () => dirty('screen'));
  on('tz', () => { dirty('clock', 'screen'); applyTheme(); }); // the clock follows your location's time zone
  on('voiceLock', (v) => { if (windows.showing('settings')) windows.refresh(); if (v?.status === 'rejected' && !prefs.voiceOnly) assistant.caption('That didn’t sound like you, so I ignored it.'); });
  on('location', (L) => { dirty('location', 'screen'); globe.setLocation(L && !L.error ? L.lat : null, L?.lon);
    windows.list.forEach((w) => w.map.setMe(L && !L.error ? L.lat : null, L?.lon, L?.accuracy)); if (windows.showing('map')) windows.refresh(); });
  on('messages', () => dirty('messages'));
  on('todos', () => { dirty('messages'); if (windows.showing('todos')) windows.refresh(); });
  on('music', (m) => { panels.nowplaying.mesh.visible = !!m && !state.sleep; dirty('nowplaying'); if (windows.showing('music')) windows.refresh(); });
  on('playlists', () => { if (windows.showing('music')) windows.refresh(); });
  on('weather', () => { if (windows.showing('weather')) windows.refresh(); });
  on('travel', () => { dirty('travel'); applyTravel(); });
  // a playlist link opened as …/bytestein/#playlist=<link>&name=<name>
  const fromLink = (delay) => { const added = music.addFromHash(); if (added) setTimeout(() => { assistant.caption(`Playlist “${added}” added. Say “play my ${added} playlist”.`); if (windows.showing('music')) windows.refresh(); }, delay); };
  fromLink(1500);
  addEventListener('hashchange', () => fromLink(0));
  on('calendar', () => { if (windows.showing('calendar')) windows.refresh(); });
  projects.onChange(() => { if (windows.showing('projects')) windows.refresh(); });
  window.addEventListener('bytestein:music', (e) => { assistant.caption(e.detail); voice.speak(e.detail); if (/Tap the play/.test(e.detail)) windows.open('music'); });
  on('xr', () => dirty('passthrough'));
  on('camera', () => dirty('passthrough'));
  on('caption', () => dirty('caption'));
  on('status', () => dirty('caption'));
  on('assistant', (s) => { sphere.setState(state.sleep ? 'sleep' : s); dirty('mic'); });
  on('window', () => dirty('nav'));
  on('pending', () => windows.showing('confirm') && windows.refresh());
  on('prefs', () => { dirty('mic', 'location'); windows.refresh(); });
  on('sleep', () => sphere.setState(state.sleep ? 'sleep' : state.assistant));
  let lastMinute = -1;
  setInterval(() => {
    const m = new Date().getMinutes();
    if (m !== lastMinute) { lastMinute = m; dirty('clock'); if (prefs.theme === 'auto') applyTheme(); }
  }, 1000);
  setInterval(() => dirty('screen'), 30000);

  addEventListener('resize', onResize);
  onResize();
  renderer.setAnimationLoop(frame);
  $('boot').classList.add('gone');
}

// Text commands (no on-screen typing; used by tests and the debug console)
function routeTyped(v) {
  // text bypasses the wake word but keeps the special routines
  if (/good\s*morning/i.test(v)) return assistant.goodMorning();
  if (/good\s*night/i.test(v)) return assistant.goodnight();
  if (state.sleep) assistant.wake(false);
  if (state.pending.length && /^(yes|confirm|cancel|no)\b/i.test(v)) return assistant.confirm(state.pending[0].id, /^(yes|confirm)/i.test(v));
  assistant.send(v, { look: /(in front of me|looking at|this room|written on|identify)/i.test(v) });
}

// ------------------------------------------------------------------ layout & theme
const XR_FIT = 0.8; // ~70° x 38°: all of it in view, text a size bigger than before
const BLACK = new THREE.Color(0x000000);
function layout() {
  // In the headset the whole dashboard is drawn a bit smaller (about 70° x 38°) so all of it fits in one view.
  // With bare hands (no controllers) the dashboard comes within reach so your fingertip can press it (~55 cm);
  // it looks the same size, because everything keeps its angle in your view.
  const xr = state.xr.active, near = xr && state.xr.hands > 0 && !state.xr.controllers;
  const R = near ? 0.55 : prefs.uiDistance, s = prefs.uiScale * (xr ? XR_FIT : 1);
  // In the headset: one curved, upright surface at a single distance (placementXR), so the layout stays neat as you
  // move your head. In the flat view panels keep the reference's gentle perspective.
  const tilt = xr ? 1 : 0.12;
  Object.values(panels).forEach((p) => p.layout(R, s, tilt));
  windows.layout(xr ? (near ? R - 0.05 : R - 0.2) : Math.max(1.0, R - 0.3), s, tilt);
  const place = xr ? placementXR : placement;
  const sp = LAYOUT.sphere, a = place(sp.cx, sp.cy, R, s);
  sphere.group.position.copy(a.position);
  sphere.group.scale.setScalar(sp.r * a.pxToM); // the same size as in the picture, in the headset and on a screen
  sphere.group.lookAt(0, 0, 0);
  const hs = LAYOUT.headset, b = place(hs.cx, hs.cy, R, s);
  headset.position.copy(b.position).multiplyScalar(0.95); // just in front of the battery glass it sits in
  headset.userData.base = b.position.clone();
  headset.scale.setScalar(hs.w * b.pxToM * 0.7);
  // panels you moved with a controller stay where you put them (headset only)
  if (xr && !near) for (const [id, m] of Object.entries(prefs.moved || {})) {
    const p = id === 'window' ? windows.primary.panel : panels[id];
    if (p && Array.isArray(m)) { p.mesh.position.set(m[0], m[1], m[2]); p.mesh.rotation.set(0, m[3], 0); }
  }
  placeGlobe();
  holo?.layout(R, xr, near, s);
  bench?.layout(R, xr, near, s);
  modelStage?.layout(R, xr, near, s);
  perfView?.layout(R, xr, near, s);
  consoleBar?.layout(R, xr, near, s);
  muteBtn?.layout(R, xr, s);
  panels.caption.mesh.userData.home = panels.caption.mesh.position.clone();
  captureHomes();
  sphereHome.pos.copy(sphere.group.position); sphereHome.scale = sphere.group.scale.x;
  spawn.applied = -1;
}
const sphereHome = { pos: new THREE.Vector3(), scale: 1 };
const holoOrb = () => holo?.orb() || bench?.orb() || modelStage?.orb();

/** The globe sits in the location panel, clipped to its rectangle (also while that panel is being moved). */
function placeGlobe() {
  dash.updateMatrixWorld(true);
  const lp = panels.location, gl = LAYOUT.globe;
  const local = new THREE.Vector3((gl.cx - lp.x + lp.pad) / (lp.w + lp.pad * 2) - 0.5, 0.5 - (gl.cy - lp.y + lp.pad) / (lp.h + lp.pad * 2), -0.04).applyMatrix4(lp.mesh.matrixWorld);
  globe.group.position.copy(dash.worldToLocal(local));
  // world orientation of the panel (it may be in your hand), expressed in dashboard space
  globe.group.quaternion.copy(dash.getWorldQuaternion(new THREE.Quaternion()).invert().multiply(lp.mesh.getWorldQuaternion(new THREE.Quaternion())));
  globe.group.scale.setScalar(gl.r * lp.pxToM);
  dash.updateMatrixWorld(true);
}

function effectiveTheme() {
  if (state.sleep) return 'dark';
  if (prefs.theme !== 'auto') return prefs.theme;
  const toMin = (s) => { const [h, m] = s.split(':').map(Number); return h * 60 + m; };
  const now = wall(), cur = now.getHours() * 60 + now.getMinutes();
  const L = toMin(prefs.autoTheme.lightAt), D = toMin(prefs.autoTheme.darkAt);
  const light = L < D ? cur >= L && cur < D : cur >= L || cur < D;
  return light ? 'light' : 'dark';
}

function applyTheme() {
  const t = effectiveTheme();
  const changed = t !== state.effectiveTheme;
  set({ effectiveTheme: t });
  document.body.classList.toggle('light', t === 'light');
  if (!state.xr.active) scene.background = BLACK; // plain black outside mixed reality
  sphere.setTheme(THEMES[t].objects || t);
  globe.setTheme(THEMES[t].objects || t);
  Object.values(panels).forEach((p) => (p.dirty = true));
  windows.refresh();
  // Sleep Mode: minimal dark interface, unnecessary panels dimmed
  const dimmed = { screen: 0.18, location: 0.18, messages: 0.18, nav: 0.3, passthrough: 0.3, mic: 0.55 };
  Object.entries(panels).forEach(([id, p]) => { p.baseOpacity = state.sleep ? dimmed[id] ?? 1 : 1; p.setOpacity(p.baseOpacity * (STAY.has(id) ? 1 : p.spawnFade ?? 0)); });
  globe.group.visible = !state.sleep && spawn.v >= 0.999;
  headset.visible = !state.sleep && spawn.v >= 0.999;
  panels.nowplaying.mesh.visible = !!state.music && !state.sleep;
  applyTravel();
  if (changed) console.info('theme', t);
}

// ------------------------------------------------------------------ immersive places
/** While you're in a 360° place only the travel bar and BYTESTEIN's caption stay; everything comes back after. */
function applyTravel() {
  const t = !!state.travel;
  for (const [id, p] of Object.entries(panels)) {
    if (id === 'travel') p.mesh.visible = t;
    else if (id === 'caption') continue;
    else if (id === 'nowplaying') p.mesh.visible = !!state.music && !state.sleep && !t;
    else p.mesh.visible = !t && (p.spawnFade ?? 0) > 0.01; // panels still inside the sphere stay hidden
  }
  sphere.group.visible = !t;
  globe.group.visible = !t && !state.sleep && spawn.v >= 0.999;
  headset.visible = !t && !state.sleep && spawn.v >= 0.999;
}

/** The way you're facing, so a new place opens with its main view in front of you. */
function headYaw() {
  const cam = renderer.xr.isPresenting ? renderer.xr.getCamera() : camera;
  const d = cam.getWorldDirection(_fw);
  return Math.atan2(-d.x, -d.z);
}

async function showView(i) {
  const t = state.travel;
  set({ travel: { ...t, index: i, mode: 'loading' } });
  for (let k = 0; k < t.items.length; k++) {
    const j = (i + k) % t.items.length;
    try {
      const ok = await travelSphere.show(t.items[j].url, headYaw());
      if (!ok || !state.travel) return { ok: false, error: 'cancelled' };
      set({ travel: { ...state.travel, index: j, mode: 'here' } });
      return { ok: true, item: t.items[j], count: t.items.length };
    } catch { /* that photo didn't load: try the next one */ }
  }
  set({ travel: null }); travelSphere.hide();
  return { ok: false, error: 'load' };
}

async function travel(cmd, place) {
  if (cmd === 'home') { const was = !!state.travel; set({ travel: null }); travelSphere.hide(); return { ok: was }; }
  if (cmd === 'next') {
    const t = state.travel;
    if (!t?.items?.length) return { ok: false, error: 'none' };
    if (t.items.length < 2) return { ok: false, error: 'only' };
    return showView((t.index + 1) % t.items.length);
  }
  windows.close();
  set({ travel: { place, items: [], index: 0, mode: 'loading' } });
  let items;
  try { items = await findViews(place, { width: Math.min(4096, renderer.capabilities.maxTextureSize) }); }
  catch (e) { if (state.travel?.place === place) set({ travel: null }); return { ok: false, error: e.message }; }
  if (state.travel?.place !== place) return { ok: false, error: 'cancelled' };
  if (!items.length) { set({ travel: null }); return { ok: false, error: 'none' }; }
  set({ travel: { ...state.travel, items } });
  return showView(0);
}

/** Open the Map and fly from the whole world down to where you are. */
function showMap(zoom = 17) {
  const L = state.location;
  const w = windows.pick('map'); // the window that will show it
  if (L && !L.error) w.map.setMe(L.lat, L.lon, L.accuracy);
  w.map.zoom = 3; // start from the whole world every time
  if (w.view !== 'map') windows.open('map'); else w.refresh();
  w.map.flyToMe(zoom);
}

// ------------------------------------------------------------------ windows / actions
function openWindow(id, params = {}) {
  if (state.travel && id !== 'card') travel('home'); // a window brings you back to the dashboard first
  if (state.sleep && id !== 'briefing') assistant.wake(false);
  if (id === 'settings' && params.tab) windows.open('settings', { tab: params.tab });
  else if (windows.showing(id) && !Object.keys(params).length && id !== 'card') windows.closeView(id);
  else windows.open(id, params);
}

function runAction(a) {
  switch (a.action || a.type) {
    case 'travel': return assistant.travelTo(a.place, { speak: false });
    case 'show_map': return showMap();
    case 'open_view': return windows.open(a.view, a.day ? { day: a.day } : {});
    case 'theme_dark': savePrefs({ theme: 'dark' }); return applyTheme();
    case 'theme_light': savePrefs({ theme: 'light' }); return applyTheme();
    case 'theme_auto': savePrefs({ theme: 'auto' }); return applyTheme();
    case 'sleep_mode': return assistant.sleep();
    case 'wake': return assistant.wake(false);
    case 'open_apps': return windows.open('apps');
    case 'open_browser': return windows.open('browser', a.url ? { url: a.url } : {});
    case 'open_files': return windows.open('files');
    case 'open_file': return windows.open('filepreview', { path: a.path });
    case 'open_settings': return windows.open('settings');
    case 'open_messages': return windows.open('messages');
    case 'close_window': return windows.close();
    case 'recenter': return recenter();
    case 'reset_layout': resetLayout(); return recenter();
    case 'lock': return setLocked(true);
    case 'unlock': return setLocked(false);
    case 'open_calendar': return windows.open('calendar');
    case 'open_weather': return windows.open('weather');
    case 'open_music': return windows.open('music');
    case 'open_todos': return windows.open('todos');
    case 'open_places': return windows.open('places');
    case 'open_timers': return windows.open('timers');
    case 'open_map': return showMap();
    case 'open_photos': return windows.open('files', { path: 'Photos' });
    case 'open_presentations': return windows.open('files', { path: 'Presentations' });
    case 'open_documents': return windows.open('files', { path: 'Documents' });
    case 'open_spreadsheets': return windows.open('files', { path: 'Spreadsheets' });
    case 'edit_presentation': return assistant.slidesCommand('edit my presentation');
    case 'back': return windows.stack.length ? windows.back() : windows.close();
    case 'scroll_down': return windows.scrollBy(220);
    case 'scroll_up': return windows.scrollBy(-220);
    case 'map_zoom_in': return windows.map.zoomBy(2);
    case 'map_zoom_out': return windows.map.zoomBy(-2);
    case 'leave_place': return travel('home');
    case 'next_place_view': return travel('next');
    case 'play_music': { const pl = music.findPlaylist(a.playlist || '') || music.playlists()[0]; return pl && music.playPlaylist(pl); }
    case 'pause_music': return music.pause();
    case 'resume_music': return music.resume();
    case 'next_song': return music.next();
    case 'previous_song': return music.prev();
    case 'stop_music': return music.stop();
    case 'volume_up': return music.changeVolume(15);
    case 'volume_down': return music.changeVolume(-15);
    case 'next_slide': case 'previous_slide': { const ed = windows.view === 'slides' && typeof windows.data.editor === 'object' ? windows.data.editor : null; if (ed) { ed.go(a.action === 'next_slide' || a.type === 'next_slide' ? 1 : -1); windows.refresh(); } return; }
    case 'mic_mute': savePrefs({ micMuted: true }); voice.applyMute(); panels.mic.dirty = true; return;
    case 'mic_unmute': savePrefs({ micMuted: false }); voice.applyMute(); panels.mic.dirty = true; return;
  }
}

function ensureAudio() { keepAwake(); voice.start().then((ok) => ok && state.assistant === 'idle' && set({ assistant: state.sleep ? 'sleep' : 'listening' })); }

function toggleMic() {
  if (!state.mic.active) { ensureAudio(); return; }
  savePrefs({ micMuted: !prefs.micMuted });
  voice.applyMute();
  panels.mic.dirty = true;
}

function promptText(title, initial, cb) {
  if (state.xr.active) { dictate(title, cb); return; }
  $('textPromptTitle').textContent = title;
  $('textPromptInput').value = initial || '';
  $('textPrompt').hidden = false;
  $('textPromptInput').focus();
  $('textPromptForm').onsubmit = (e) => { e.preventDefault(); $('textPrompt').hidden = true; cb($('textPromptInput').value.trim()); };
  $('textPromptCancel').onclick = () => { $('textPrompt').hidden = true; cb(null); };
}

/** Phone calls: asks for each detail in turn (typed: in the headset's immersive view there's no keyboard). */
function setupCalls() {
  if (state.xr.active) { assistant.caption('To type the phone call details, exit mixed reality: press the Meta button, then open Settings → Calls on the page.'); return; }
  const old = calls.config() || {}, v = {};
  const steps = [
    ['to', 'Your phone number, with the country code (e.g. +961 70 123 456)', old.to || ''],
    ['sid', 'Twilio Account SID (starts with AC)', ''],
    ['token', 'Twilio Auth Token', ''],
    ['from', 'Your Twilio phone number, with the country code', ''],
    ['gh', 'GitHub token for this repository (Secrets and Actions: read and write)', ''],
  ];
  const next = (i) => {
    if (i === steps.length) {
      assistant.caption('Setting up phone calls…');
      calls.setup(v).then(() => { assistant.caption('Phone call reminders are on. Say “test call” and I will ring you.'); windows.refresh(); })
        .catch((e) => { assistant.caption('Phone calls: ' + e.message); windows.refresh(); });
      return;
    }
    const [k, title, init] = steps[i];
    promptText(title, init, (val) => { if (val == null) return; v[k] = val; next(i + 1); });
  };
  next(0);
}

function dictate(title, cb) {
  assistant.dictation = cb;
  assistant.status(`${title.toUpperCase()} · SPEAK NOW`, 8000);
  voice.speak(title);
}

function upload(folder, done) {
  if (state.xr.active) { assistant.caption('Uploading files works from the 2D view. Exit mixed reality and open Files.'); return; }
  const input = $('uploadInput');
  input.onchange = async () => {
    for (const f of input.files) {
      const form = new FormData();
      form.append('file', f);
      form.append('folder', folder);
      try { await post('/api/files/upload', undefined, { form }); } catch (e) { assistant.caption(`Upload failed: ${e.message}`); }
    }
    input.value = '';
    done?.();
  };
  input.click();
}

/** Opens a site in a new Quest Browser tab. Returns false when the browser blocked it (no tap = no pop-up). */
function openExternal(url) {
  const w = window.open(url, '_blank');
  if (!w) return false;
  try { w.opener = null; } catch { /* cross-origin already */ }
  return true;
}

async function connect(provider, connected) {
  if (connected) {
    if (!(await confirmPromise(`Disconnect ${provider}? Its tokens will be deleted from the server.`))) return;
    await post(`/api/integrations/${provider}/disconnect`);
  } else {
    try {
      const { url } = await get(`/api/oauth/${provider}/url`);
      window.open(url, '_blank');
    } catch (e) { assistant.caption(e.message); }
  }
  windows.load('settings', windows.params);
}

function confirmPromise(msg) {
  return new Promise((resolve) => confirmLocal(msg, () => resolve(true), () => resolve(false)));
}

function confirmLocal(msg, yes, no) {
  if (!state.xr.active) { (window.confirm(msg) ? yes : no || (() => {}))(); return; }
  const id = 'local-' + Math.random().toString(36).slice(2);
  set({ pending: [{ id, summary: msg, local: { yes, no } }, ...state.pending] });
  windows.open('confirm');
}

// local confirmations reuse the confirm window
const _origConfirm = Assistant.prototype.confirm;
Assistant.prototype.confirm = async function (id, approve) {
  const p = state.pending.find((x) => x.id === id);
  if (p?.local) {
    set({ pending: state.pending.filter((x) => x.id !== id) });
    windows.close();
    return approve ? p.local.yes?.() : p.local.no?.();
  }
  return _origConfirm.call(this, id, approve);
};
const _origUtter = Assistant.prototype.onUtterance;
Assistant.prototype.onUtterance = function (text, err) {
  if (this.dictation && text) { const cb = this.dictation; this.dictation = null; set({ status: '' }); return cb(text.replace(/[.!?]+$/, '')); }
  return _origUtter.call(this, text, err);
};

// ------------------------------------------------------------------ input (mouse in 2D, controllers & hands in the headset)
const pointer = new THREE.Vector2();
let hoverTarget = null, desktopRay = false;
let yaw = 0, pitch = 0, drag = null, mouseHolo = null, mouseDrag = null, mouseEdit = null;
const _plane = new THREE.Plane();

function hitTest(ray) {
  raycaster.ray.copy(ray);
  const meshes = [...windows.list.map((w) => w.panel.mesh), consoleBar.mesh, muteBtn.mesh, ...Object.values(panels).map((p) => p.mesh)].filter((m) => m.visible && m.material.opacity > 0.15);
  const hits = raycaster.intersectObjects(meshes, false);
  for (const h of hits) {
    const p = h.object.userData.panel;
    const r = p.hit(h.uv);
    if (r) return { panel: p, region: r.region, local: r.local, uv: h.uv, point: h.point, distance: h.distance };
  }
  const hh = holo.hitTest(raycaster);
  const mh = modelStage.hitTest(raycaster);
  if (mh && (!hh || mh.distance < hh.distance)) return mh;
  const ch = camWall.hitTest(raycaster), lh = bench.hitTest(raycaster);
  if (lh && (!hh || lh.distance < hh.distance) && (!ch || lh.distance < ch.distance)) return lh;
  if (ch && (!hh || ch.distance < hh.distance)) return ch;
  if (hh) return hh;
  const sh = raycaster.intersectObject(sphere.hitSphere, false)[0];
  if (sh) return { sphere: true, point: sh.point, distance: sh.distance };
  return null;
}

function applyHover(hit) {
  const newPanel = hit?.panel || null;
  if (hoverTarget && hoverTarget !== newPanel) hoverTarget.setHover(null);
  if (newPanel) newPanel.setHover(hit.region?.id || null);
  hoverTarget = newPanel;
  sphere.targets.hover = hit?.sphere ? 1 : 0;
  holo.hover(hit?.holo ? hit : null);
}

/** One press per hand or controller, whichever way it came (trigger, pinch event, our own pinch check, fingertip). */
function press(c, hit) {
  const now = performance.now();
  if (now - (c.userData.lastPress || 0) < 350) return;
  c.userData.lastPress = now;
  if (hit?.holo) { ensureAudio(); holo.grabStart(c.uuid, handPos(c, _hp), hit); c.userData.holoGrab = true; return; }
  if (hit?.lab) { ensureAudio(); bench.grabStart(c.uuid, handPos(c, _hp), hit); c.userData.labGrab = true; return; }
  if (hit?.model) { ensureAudio(); modelStage.grabStart(c.uuid, handPos(c, _hp), hit); c.userData.modelGrab = true; return; }
  if (hit?.region?.onDrag) { c.userData.drag = { panel: hit.panel, region: hit.region }; hit.region.onDrag(hit.local || hit.panel.uvToLocal(hit.uv)); return; }
  activate(hit);
}
const _hp = new THREE.Vector3();
/** The point your hand works from: between index finger and thumb, or the controller's tip. */
function handPos(c, out) {
  const tip = c.userData.hand?.joints?.['index-finger-tip'], th = c.userData.hand?.joints?.['thumb-tip'];
  if (c.userData.source?.hand && tip && th) return out.setFromMatrixPosition(tip.matrixWorld).add(_v.setFromMatrixPosition(th.matrixWorld)).multiplyScalar(0.5);
  return out.setFromMatrixPosition(c.matrixWorld);
}
const _hq = new THREE.Quaternion(), _hx = new THREE.Vector3();
/** Which way your hand faces, around the vertical: turning it turns a hologram you're holding. */
function handYaw(c) {
  const w = c.userData.source?.hand ? c.userData.hand?.joints?.wrist : c;
  if (!w) return null;
  w.getWorldQuaternion(_hq); _hx.set(1, 0, 0).applyQuaternion(_hq);
  return Math.atan2(-_hx.z, _hx.x);
}
/** The middle of your palm, for holding things in your fist. */
function palmPos(c, out) {
  const j = c.userData.hand?.joints, w = j?.wrist, m = j?.['middle-finger-metacarpal'];
  if (!w || !m) return handPos(c, out);
  return out.setFromMatrixPosition(w.matrixWorld).add(_v.setFromMatrixPosition(m.matrixWorld)).multiplyScalar(0.5);
}
/** A closed fist: the middle and ring fingertips curled in to the wrist. */
function fistOf(c, was) {
  const j = c.userData.hand?.joints, w = j?.wrist, a = j?.['middle-finger-tip'], b = j?.['ring-finger-tip'];
  if (!w || !a || !b || w.visible === false) return false;
  const wp = _hp2.setFromMatrixPosition(w.matrixWorld), d = Math.max(wp.distanceTo(_v.setFromMatrixPosition(a.matrixWorld)), wp.distanceTo(_v.setFromMatrixPosition(b.matrixWorld)));
  return d < (was ? 0.12 : 0.095); // a little slack once closed, so it doesn't drop while you walk with it
}
const _hp2 = new THREE.Vector3();
/** Pick up the hologram near your fist or controller grip: it follows your hand and turns as you turn it. */
function holoCarryStart(c, pos, target) {
  const h = target || holo.nearest(pos);
  if (!h || c.userData.holoGrab) return false;
  ensureAudio();
  holo.grabStart(c.uuid, pos, { holo: h, part: null }, true, handYaw(c));
  c.userData.holoGrab = true; c.userData.holoCarry = true;
  pulse(c, 0.4, 40);
  return true;
}

/** Letting go (pinch opened, trigger released). */
function releaseHand(c) {
  const dr = c.userData.drag; c.userData.drag = null; dr?.region.onEnd?.();
  if (c.userData.labGrab) { c.userData.labGrab = false; labResult(bench.grabEnd(c.uuid)); return; }
  if (c.userData.modelGrab) { c.userData.modelGrab = false; const r = modelStage.grabEnd(c.uuid); if (r?.tap !== undefined && r) assistant.modelTap(r.tap); return; }
  if (!c.userData.holoGrab) return;
  c.userData.holoGrab = false; c.userData.holoCarry = false; c.userData.fist = false;
  holoResult(holo.grabEnd(c.uuid));
}
function labResult(r) {
  if (r?.tap) assistant.labTap(r.tap.lab, r.tap.id);
  if (r?.move) assistant.labMove(r.move.lab, r.move.id, r.move.legs);
}
function holoResult(r) {
  if (r?.edited) assistant.holoEdited(r.edited, r.rebuild);
  if (r?.tap) assistant.holoTap(r.tap.holo, r.tap.part);
  if (r?.drop) assistant.holoDrop(r.drop.moving, r.drop.onto);
}

function activate(hit) {
  ensureAudio();
  if (!hit) return;
  if (hit.sphere) { assistant.tap(); return; }
  if (hit.cam) { assistant.camTap(hit.cam); return; }
  windows.focusOn(hit.panel); // the window you touch is the one "close it" and "scroll down" mean
  if (hit.region?.onClick) { hit.region.onClick(); hit.panel.dirty = true; }
}

function setupInput() {
  const el = renderer.domElement;
  const toRay = (e) => {
    pointer.set((e.clientX / innerWidth) * 2 - 1, -(e.clientY / innerHeight) * 2 + 1);
    raycaster.setFromCamera(pointer, camera);
    return raycaster.ray.clone();
  };
  el.addEventListener('pointermove', (e) => {
    if (mouseEdit) { raycaster.ray.copy(toRay(e)); const pt = raycaster.ray.intersectPlane(_plane, new THREE.Vector3()); if (pt) (mouseEdit === 'lab' ? bench : mouseEdit === 'model' ? modelStage : holo).grabMove('mouse', pt); return; }
    if (mouseHolo) { // turning a hologram with the mouse
      const dx = e.clientX - mouseHolo.x; mouseHolo.moved += Math.abs(e.movementX || 0);
      mouseHolo.h.setYaw(mouseHolo.yaw + dx * 0.012); return;
    }
    if (mouseDrag) { raycaster.ray.copy(toRay(e)); const dh = raycaster.intersectObject(mouseDrag.panel.mesh, false)[0]; if (dh) mouseDrag.region.onDrag(mouseDrag.panel.uvToLocal(dh.uv)); return; }
    if (drag) {
      yaw = drag.yaw - (e.clientX - drag.x) * 0.003;
      pitch = Math.max(-0.5, Math.min(0.5, drag.pitch - (e.clientY - drag.y) * 0.003));
      return;
    }
    const hit = hitTest(toRay(e));
    applyHover(hit);
    desktopRay = hit?.sphere ? hit.point : null;
    el.style.cursor = hit?.region || hit?.sphere ? 'pointer' : 'default';
  });
  el.addEventListener('pointerdown', (e) => {
    const hit = hitTest(toRay(e));
    if (hit?.model) { // the model: drag sideways to turn it, tap a shape to select it
      ensureAudio(); modelStage.grabStart('mouse', hit.point, hit);
      _plane.setFromNormalAndCoplanarPoint(camera.getWorldDirection(new THREE.Vector3()).negate(), hit.point); mouseEdit = 'model'; return;
    }
    if (hit?.lab) { // the bench: drag a part to other holes, or the board to move the bench
      ensureAudio(); bench.grabStart('mouse', hit.point, hit);
      _plane.setFromNormalAndCoplanarPoint(camera.getWorldDirection(new THREE.Vector3()).negate(), hit.point); mouseEdit = 'lab'; return;
    }
    if (hit?.holo && hit.holo.editing) { // edit mode: drag a part to move it
      ensureAudio(); holo.grabStart('mouse', hit.point, hit);
      _plane.setFromNormalAndCoplanarPoint(camera.getWorldDirection(new THREE.Vector3()).negate(), hit.point); mouseEdit = true; return;
    }
    if (hit?.holo) { ensureAudio(); hit.holo.autoSpin = false; holo.setActive(hit.holo); mouseHolo = { h: hit.holo, part: hit.part, x: e.clientX, yaw: hit.holo.yaw, moved: 0 }; return; }
    if (hit?.region?.onDrag) { mouseDrag = { panel: hit.panel, region: hit.region }; hit.region.onDrag(hit.local); return; }
    if (!hit || (!hit.region && !hit.sphere)) drag = { x: e.clientX, y: e.clientY, yaw, pitch, moved: false };
    else activate(hit);
  });
  addEventListener('pointerup', () => {
    drag = null; mouseDrag?.region.onEnd?.(); mouseDrag = null;
    if (mouseEdit === 'lab') { mouseEdit = null; labResult(bench.grabEnd('mouse')); return; }
    if (mouseEdit === 'model') { mouseEdit = null; const r = modelStage.grabEnd('mouse'); if (r) assistant.modelTap(r.tap); return; }
    if (mouseEdit) { const r = holo.grabEnd('mouse'); mouseEdit = null; holoResult(r); return; }
    if (mouseHolo) { const m = mouseHolo; mouseHolo = null; if (m.moved < 4) holoResult({ tap: { holo: m.h, part: m.part } }); }
  });
  el.addEventListener('wheel', (e) => { if (windows.view) windows.scrollBy(e.deltaY * 0.6); }, { passive: true });
  addEventListener('keydown', (e) => {
    if (e.target.tagName === 'INPUT') return;
    if (e.key === 'Escape') windows.close();
    if (e.key === ' ') { e.preventDefault(); assistant.tap(); }
  });
}

// ------------------------------------------------------------------ WebXR
const controllers = [];
async function setupXR() {
  const xr = navigator.xr;
  if (!xr) { set({ xr: { ...state.xr, arSupported: false, vrSupported: false } }); return; }
  const [ar, vr] = await Promise.all([xr.isSessionSupported('immersive-ar').catch(() => false), xr.isSessionSupported('immersive-vr').catch(() => false)]);
  set({ xr: { ...state.xr, arSupported: ar, vrSupported: vr } });
  if (ar || vr) {
    $('enterXR').hidden = false;
    $('enterXR').textContent = ar ? 'Enter Mixed Reality' : 'Enter VR';
    $('enterXR').onclick = () => enterXR();
  }
  for (let i = 0; i < 2; i++) {
    const c = renderer.xr.getController(i);
    const line = new THREE.Line(new THREE.BufferGeometry().setFromPoints([new THREE.Vector3(), new THREE.Vector3(0, 0, -1)]),
      new THREE.LineBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.55 }));
    line.scale.z = 3;
    c.add(line);
    const dot = new THREE.Mesh(new THREE.SphereGeometry(0.006, 12, 8), new THREE.MeshBasicMaterial({ color: 0xffffff }));
    dot.visible = false;
    scene.add(dot);
    c.userData = { line, dot, hit: null };
    c.addEventListener('selectstart', () => { if (!c.userData.grab) press(c, c.userData.hit); });
    c.addEventListener('selectend', () => releaseHand(c));
    // Grip: squeeze while pointing at a panel to pick it up and move it; squeeze anywhere else to bring the dashboard in front of you.
    c.addEventListener('squeezestart', () => {
      // controller grip on a hologram (pointing at it, or holding the controller inside it): pick it up and carry it
      if (!c.userData.source?.hand && (c.userData.hit?.holo ? holoCarryStart(c, handPos(c, _hp), c.userData.hit.holo) : holoCarryStart(c, handPos(c, _hp)))) return;
      c.userData.squeeze = { t: performance.now(), panel: c.userData.hit?.panel || null };
    });
    c.addEventListener('squeezeend', () => {
      if (c.userData.holoCarry && !c.userData.source?.hand) return releaseHand(c);
      const sq = c.userData.squeeze; c.userData.squeeze = null;
      if (c.userData.grab) return grabEnd(c);
      if (sq && !sq.panel && performance.now() - sq.t < 600 && !(c.userData.source?.hand && !prefs.followMe)) grabStart(c); // quick squeeze on empty space: recenter (a hand making a fist never moves a locked dashboard)
    });
    c.addEventListener('connected', (e) => { c.userData.source = e.data; });
    c.addEventListener('disconnected', () => { c.userData.source = null; });
    scene.add(c);
    controllers.push(c);
    const hand = renderer.xr.getHand(i);
    scene.add(hand);
    c.userData.hand = hand;
  }
  renderer.xr.addEventListener('sessionstart', onSessionStart);
  renderer.xr.addEventListener('sessionend', onSessionEnd);
}

async function enterXR() {
  ensureAudio();
  const mode = state.xr.arSupported ? 'immersive-ar' : 'immersive-vr';
  try {
    const session = await navigator.xr.requestSession(mode, {
      requiredFeatures: ['local-floor'],
      optionalFeatures: ['hand-tracking', 'plane-detection', 'mesh-detection', 'anchors', 'hit-test'],
    });
    await renderer.xr.setSession(session);
  } catch (e) {
    assistant.caption(`Couldn't start ${mode}: ${e.message}`);
  }
}

let needsRecenter = false;
function onSessionStart() {
  const s = renderer.xr.getSession();
  // Quest Browser runs WebXR at 72 Hz by default; Quest 3 and 3S can do 90 Hz, which looks much smoother.
  // (120 Hz is possible too, but costs a lot more battery and GPU headroom.)
  const rates = s.supportedFrameRates ? [...s.supportedFrameRates] : [];
  const best = rates.filter((r) => r <= 72).sort((x, y) => y - x)[0] || rates[0]; // 72 Hz: steady, with headroom, instead of dropping frames at 90
  if (best && s.updateTargetFrameRate) s.updateTargetFrameRate(best).catch(() => {});
  document.body.classList.add('in-xr');
  scene.background = null;
  renderer.setClearColor(0x000000, 0);
  set({ xr: { ...state.xr, active: true, mode: state.xr.arSupported ? 'immersive-ar' : 'immersive-vr', blend: s.environmentBlendMode || 'unknown' } });
  if (s.environmentBlendMode === 'opaque') scene.background = state.effectiveTheme === 'light' ? bgLight : bgDark;
  needsRecenter = true;
  // Walking past the boundary (or opening the Quest menu) pauses the view: Quest blurs or hides the app.
  // BYTESTEIN keeps listening and talking meanwhile (voice runs on audio, not on frames), and when the view
  // comes back the dashboard reappears in front of you, wherever you are.
  s.addEventListener('visibilitychange', () => {
    set({ xr: { ...state.xr, visibility: s.visibilityState } });
    reviveAudio();
    if (s.visibilityState === 'visible' && prefs.followMe) needsRecenter = true; // locked: it stays exactly where you left it
  });
  // Quest resets the tracking origin after a recenter or a new boundary; follow it instead of leaving the dashboard behind.
  renderer.xr.getReferenceSpace()?.addEventListener?.('reset', () => { needsRecenter = true; });
}

// Keep BYTESTEIN listening and speaking when the window is minimised or in the background.
// The voice loop runs on audio events, not on screen frames, so it carries on while drawing stops;
// this only revives the audio engine if the browser paused it, and keeps the screen awake while visible.
let wakeLock = null;
async function keepAwake() {
  try { if (document.visibilityState === 'visible' && navigator.wakeLock && !wakeLock) { wakeLock = await navigator.wakeLock.request('screen'); wakeLock.addEventListener('release', () => { wakeLock = null; }); } } catch { /* not allowed */ }
}
function reviveAudio() {
  if (voice?.ctx && voice.ctx.state !== 'running' && voice.ctx.state !== 'closed') voice.ctx.resume().catch(() => {});
}
document.addEventListener('visibilitychange', () => { reviveAudio(); keepAwake(); });
window.addEventListener('focus', reviveAudio);
window.addEventListener('pageshow', reviveAudio);

function onSessionEnd() {
  document.body.classList.remove('in-xr');
  dash.position.set(0, 0, 0);
  dash.rotation.set(0, 0, 0);
  set({ xr: { ...state.xr, active: false, blend: '', hands: 0, controllers: 0 } });
  applyTheme();
  layout();
}

// ------------------------------------------------------------------ moving panels with the controllers
const _pinchV = new THREE.Vector3();
const MOVABLE = () => [...Object.entries(panels), ['window', windows.primary.panel]];
function grabStart(c) {
  const hit = c.userData.hit;
  if (!state.xr.active) return;
  if (!hit?.panel) { recenter(); pulse(c, 0.5, 40); assistant.status('DASHBOARD MOVED IN FRONT OF YOU', 1800); return; }
  const entry = MOVABLE().find(([, p]) => p === hit.panel);
  if (!entry) return;
  c.attach(hit.panel.mesh); // keeps its place in the world; now it moves with the controller
  c.userData.grab = { id: entry[0], panel: hit.panel };
  pulse(c, 0.35, 30);
}
function grabEnd(c) {
  const g = c.userData.grab;
  if (!g) return;
  c.userData.grab = null;
  dash.attach(g.panel.mesh);
  faceViewer(g.panel.mesh);
  const m = g.panel.mesh;
  savePrefs({ moved: { ...prefs.moved, [g.id]: [+m.position.x.toFixed(3), +m.position.y.toFixed(3), +m.position.z.toFixed(3), +m.rotation.y.toFixed(3)] } });
  if (g.panel === panels.location) placeGlobe();
  pulse(c, 0.25, 20);
}
/** Keep a moved panel upright and turned towards you (no tilt or roll), so it stays readable and tidy. */
const _v = new THREE.Vector3(), _w = new THREE.Vector3();
function faceViewer(mesh) {
  const head = renderer.xr.getCamera().getWorldPosition(_v);
  dash.worldToLocal(head);
  const pos = mesh.parent === dash ? mesh.position : dash.worldToLocal(mesh.getWorldPosition(_w));
  const yaw = Math.atan2(head.x - pos.x, head.z - pos.z);
  if (mesh.parent === dash) mesh.rotation.set(0, yaw, 0);
  else { const q = new THREE.Quaternion().setFromEuler(new THREE.Euler(0, yaw, 0)); dash.getWorldQuaternion(_q).multiply(q); mesh.parent.getWorldQuaternion(_q2).invert(); mesh.quaternion.copy(_q2.multiply(_q)); }
}
const _q = new THREE.Quaternion(), _q2 = new THREE.Quaternion();
function pulse(c, strength, ms) {
  try { c.userData.source?.gamepad?.hapticActuators?.[0]?.pulse(strength, ms); } catch { /* no haptics */ }
}
function resetLayout() { savePrefs({ moved: {} }); layout(); }

/** Lock mode: the dashboard stays exactly where it is in your room, so you can walk up to it and touch it.
 *  Unlocked, it glides back in front of you when you turn or walk. */
function setLocked(on) {
  savePrefs({ followMe: !on });
  following = false;
  panels.header.dirty = true;
  return on;
}

/** Touch: the controller tip or your index fingertip touching a panel presses what's under it, like a touchscreen. */
const _tip = new THREE.Vector3(), _local = new THREE.Vector3(), _fw = new THREE.Vector3();
function poke(c, tipWorld) {
  let best = null;
  for (const [, p] of MOVABLE()) {
    const m = p.mesh;
    if (!m.visible || m.material.opacity <= 0.15 || c.userData.grab?.panel === p) continue;
    _local.copy(tipWorld);
    m.worldToLocal(_local); // panel space: x, y in -0.5..0.5 across the panel; z is in metres (the panel isn't scaled in depth)
    if (Math.abs(_local.x) > 0.5 || Math.abs(_local.y) > 0.5 || _local.z > 0.06 || _local.z < -0.05) continue;
    if (!best || Math.abs(_local.z) < Math.abs(best.z)) best = { panel: p, z: _local.z, uv: { x: _local.x + 0.5, y: _local.y + 0.5 } };
  }
  const was = c.userData.touching;
  if (!best) { c.userData.touching = null; return null; }
  const h = best.panel.hit(best.uv);
  const hit = h ? { panel: best.panel, region: h.region, point: tipWorld.clone(), distance: 0 } : null;
  const touchingNow = best.z < 0.012;
  if (touchingNow && !was && hit) { // pressed: fires once until the tip pulls back
    c.userData.touching = best.panel;
    pulse(c, 0.6, 25);
    press(c, hit);
  } else if (!touchingNow && best.z > 0.025) c.userData.touching = null;
  return hit;
}

function recenter() {
  if (!state.xr.active) { yaw = 0; pitch = 0; return; }
  const cam = renderer.xr.getCamera();
  const pos = new THREE.Vector3().setFromMatrixPosition(cam.matrixWorld);
  const dir = new THREE.Vector3(0, 0, -1).transformDirection(cam.matrixWorld);
  dash.position.copy(pos);
  dash.rotation.set(prefs.followMe ? Math.max(-0.7, Math.min(0.5, Math.asin(dir.y))) : 0, Math.atan2(-dir.x, -dir.z), 0);
  layout();
}

// ------------------------------------------------------------------ frame loop
const _eye = new THREE.Vector3();
const _size = new THREE.Vector2();
const _head = new THREE.Vector3(), _fwd = new THREE.Vector3();
let following = false;
/** Follow: the whole dashboard comes with your head, smoothly, left/right and up/down, and keeps its layout.
 *  A tiny head movement (under ~7°) doesn't move it, so it doesn't wobble while you read; anything more and it
 *  glides back to the centre of your view. It slows right down while you point at a panel and stops while you
 *  touch or hold one, so buttons don't slide away mid-press. */
function followHead(dt, pointing, holding) {
  if (holding) { following = false; return; }
  const cam = renderer.xr.getCamera();
  _head.setFromMatrixPosition(cam.matrixWorld);
  _fwd.set(0, 0, -1).transformDirection(cam.matrixWorld);
  if (Math.abs(_fwd.y) > 0.95) return; // looking straight up or down: no reliable heading
  let dYaw = Math.atan2(-_fwd.x, -_fwd.z) - dash.rotation.y;
  dYaw = Math.atan2(Math.sin(dYaw), Math.cos(dYaw));
  const pitch = Math.max(-0.7, Math.min(0.5, Math.asin(_fwd.y))); // up to ~40° down, ~29° up
  const dPitch = pitch - dash.rotation.x;
  const dist = _head.distanceTo(dash.position);
  if (!following && (Math.abs(dYaw) > 0.12 || Math.abs(dPitch) > 0.14 || dist > 0.12)) following = true;
  if (!following) return;
  const k = 1 - Math.exp(-dt * (pointing ? 3 : 7)); // quick and smooth; a bit gentler while you're pressing something
  dash.position.lerp(_head, k);
  dash.rotation.y += dYaw * k;
  dash.rotation.x += dPitch * k;
  if (Math.abs(dYaw) < 0.01 && Math.abs(dPitch) < 0.01 && dist < 0.01) following = false;
}
let lastMicKey = '', lastTheme = null;
function frame(t, xrFrame) {
  perfView?.frameStart();
  clock.update(t);
  const dt = Math.min(0.05, clock.getDelta());
  const time = clock.getElapsed();
  const inXR = renderer.xr.isPresenting;
  if (!inXR) {
    camera.rotation.set(pitch, yaw, 0, 'YXZ');
  }
  if (inXR && needsRecenter && xrFrame) {
    const pose = xrFrame.getViewerPose(renderer.xr.getReferenceSpace());
    if (pose) { needsRecenter = false; recenter(); set({ xr: { ...state.xr, tracking: pose.emulatedPosition ? '3DoF' : '6DoF' } }); }
  }

  // XR input: hover rays, hand joints, thumbstick scrolling, scene labels
  const hands = [];
  if (inXR) {
    let nh = 0, nc = 0;
    for (const c of controllers) {
      const src = c.userData.source;
      if (!src) { c.userData.line.visible = false; c.userData.dot.visible = false; continue; }
      src.hand ? nh++ : nc++;
      const ray = new THREE.Ray(new THREE.Vector3().setFromMatrixPosition(c.matrixWorld), new THREE.Vector3(0, 0, -1).transformDirection(c.matrixWorld));
      // touch first (controller tip or index fingertip on a panel), then the pointing ray
      const fingertip = src.hand && c.userData.hand?.joints?.['index-finger-tip'];
      if (fingertip) _tip.setFromMatrixPosition(fingertip.matrixWorld);
      else _tip.copy(ray.origin).addScaledVector(ray.direction, 0.03);
      const touched = poke(c, _tip);
      const hit = touched || hitTest(ray);
      // holding the grip ~0.4 s on the same panel picks it up (a quick squeeze never moves anything)
      const sq = c.userData.squeeze;
      if (sq && sq.panel && !c.userData.grab && performance.now() - sq.t > 400) {
        if (hit?.panel === sq.panel) grabStart(c); else c.userData.squeeze = null;
      }
      const g = c.userData.grab;
      if (g) { // holding a panel: thumbstick pushes it away or pulls it closer; it stays upright and facing you
        const ax = src.gamepad?.axes?.[3] || 0;
        if (Math.abs(ax) > 0.2) g.panel.mesh.position.z += ax * dt * 0.8;
        faceViewer(g.panel.mesh);
        if (g.panel === panels.location) placeGlobe();
      }
      if (src.hand && c.userData.hand?.joints?.wrist) { // make a fist around a hologram to pick it up; open your hand to let go
        const fist = fistOf(c, c.userData.fist);
        if (fist && !c.userData.fist) { c.userData.fist = true; if (!c.userData.holoGrab && !c.userData.grab) holoCarryStart(c, palmPos(c, _hp)); }
        else if (!fist && c.userData.fist) { c.userData.fist = false; if (c.userData.holoCarry) releaseHand(c); }
      }
      if (c.userData.holoGrab) holo.grabMove(c.uuid, c.userData.holoCarry && src.hand ? palmPos(c, _hp) : handPos(c, _hp), c.userData.holoCarry ? handYaw(c) : null,
        c.userData.holoCarry && !src.hand ? -(src.gamepad?.axes?.[3] || 0) * (Math.abs(src.gamepad?.axes?.[3] || 0) > 0.2 ? dt * 0.8 : 0) : 0);
      if (c.userData.labGrab) bench.grabMove(c.uuid, handPos(c, _hp));
      if (c.userData.modelGrab) modelStage.grabMove(c.uuid, handPos(c, _hp));
      if (c.userData.drag) { // sliding along the hologram bar
        raycaster.ray.copy(ray);
        const dh = raycaster.intersectObject(c.userData.drag.panel.mesh, false)[0];
        if (dh) c.userData.drag.region.onDrag(c.userData.drag.panel.uvToLocal(dh.uv));
      }
      c.userData.hit = hit;
      c.userData.line.visible = true;
      c.userData.line.scale.z = hit ? hit.distance : 3;
      c.userData.dot.visible = !!hit;
      if (hit) c.userData.dot.position.copy(hit.point);
      if (hit) applyHover(hit);
      const tip = c.userData.hand?.joints?.['index-finger-tip'];
      const thumb = c.userData.hand?.joints?.['thumb-tip'];
      if (src.hand && tip && thumb && tip.visible !== false) {
        const d = tip.position.distanceTo(thumb.position);
        if (!c.userData.pinched && d > 0 && d < 0.015) {
          c.userData.pinched = true;
          if (!touched) press(c, hit);
          // pinching the glass of a panel (not a button) and holding it picks the panel up
          c.userData.pinchHold = hit?.panel && !hit.region ? { t: performance.now(), panel: hit.panel } : null;
          c.userData.pinchY = tip.getWorldPosition(_pinchV).y; c.userData.pinchWin = windows.owner(hit?.panel); c.userData.pinchScroll = c.userData.pinchWin ? 0 : null;
        } else if (c.userData.pinched && d > 0.03) {
          c.userData.pinched = false; c.userData.pinchHold = null;
          releaseHand(c);
          if (c.userData.grab) grabEnd(c); // open your fingers: the panel stays where you put it
        }
        // pinch and drag up or down on a window to scroll it, like a phone
        if (c.userData.pinched && c.userData.pinchScroll != null && !c.userData.grab) {
          const yNow = tip.getWorldPosition(_pinchV).y, dy = yNow - c.userData.pinchY;
          c.userData.pinchY = yNow;
          c.userData.pinchScroll += Math.abs(dy);
          if (c.userData.pinchScroll > 0.015) { c.userData.pinchHold = null; c.userData.pinchWin.scrollBy(dy * 1800); }
        }
        const ph = c.userData.pinchHold;
        if (c.userData.pinched && ph && !c.userData.grab && performance.now() - ph.t > 1000) { c.userData.pinchHold = null; if (hit?.panel === ph.panel) grabStart(c); }
        c.userData.dot.scale.setScalar(c.userData.pinched ? 0.6 : 1); // the dot shrinks while you pinch
      }
      if (src.hand && tip) hands.push({ pos: new THREE.Vector3().setFromMatrixPosition(tip.matrixWorld), strength: 1 });
      const gp = src.gamepad;
      if (gp && !g && windows.view && Math.abs(gp.axes[3] || 0) > 0.2) (windows.owner(c.userData.hit?.panel) || windows.focus).scrollBy((gp.axes[3] || 0) * 14);
    }
    if (nh !== state.xr.hands || nc !== state.xr.controllers) {
      const wasNear = state.xr.hands > 0 && !state.xr.controllers;
      set({ xr: { ...state.xr, hands: nh, controllers: nc } });
      if (wasNear !== (nh > 0 && !nc)) layout(); // hands ↔ controllers: move the dashboard within reach or back
    }
    if (xrFrame) readScene(xrFrame);
  }

  if (inXR && prefs.followMe && !needsRecenter) followHead(dt, controllers.some((c) => c.userData.pinched || c.userData.touching) || holo.grabbing() || bench.grabbing() || modelStage.grabbing(), controllers.some((c) => c.userData.grab || c.userData.touching || c.userData.holoGrab || c.userData.labGrab || c.userData.modelGrab || c.userData.drag));
  holo.update(dt, time, sphere.uniforms.uPixel.value);
  camWall.update(dt, camera);
  if (bench.open) bench.update(dt, time);
  if (modelStage.open) modelStage.update(dt);
  if (holo.open && !holoWasOpen) consoleBar.show(true); // a hologram brings its controls with it
  holoWasOpen = holo.open;
  consoleBar.update(dt);
  muteBtn.update(dt, !consoleBar.out && !state.travel);

  // headset float
  if (headset.visible && headset.userData.base) {
    headset.position.y = headset.userData.base.y + Math.sin(time * 0.9) * 0.008;
    headset.userData.setAngle(PHOTO_ANGLE); // the photo, facing you
    headset.rotation.z = Math.sin(time * 0.6) * 0.02; // gentle sway
  }

  // panels out of / back into the sphere
  if (spawn.v !== spawn.target) {
    const sp = spawn.target > spawn.v ? 0.85 : 1.4; // out gently, back quickly
    spawn.v = spawn.target > spawn.v ? Math.min(1, spawn.v + dt * sp) : Math.max(0, spawn.v - dt * sp);
  }
  if (spawn.applied !== spawn.v) { spawn.applied = spawn.v; applySpawn(); }
  // the sphere alone is bigger and centred, as in the picture; with the panels out it takes its place among them
  {
    const k = 1 - Math.exp(-dt * 3), alone = 1 - spawn.v, orb = holoOrb();
    const want = orb ? orb.scale : sphereHome.scale * (1 + 0.55 * alone);
    sphere.group.scale.setScalar(sphere.group.scale.x + (want - sphere.group.scale.x) * k);
    _sp.copy(orb ? orb.pos : sphereHome.pos);
    if (!orb) _sp.y += 0.04 * alone * prefs.uiDistance;
    sphere.group.position.lerp(_sp, k);
    sphere.targets.wave = 1 - 0.65 * spawn.v;
    // the dots grow and shrink with the sphere (the small one in the corner stays crisp)
    sphere.uniforms.uSize.value = 0.015 * Math.pow(Math.max(0.2, sphere.group.scale.x / Math.max(1e-6, sphereHome.scale)), 0.85);
    // what BYTESTEIN says moves above a hologram so it never covers it
    const cap = panels.caption.mesh;
    if (!cap.userData.home) cap.userData.home = cap.position.clone();
    const capAt = (cy) => (state.xr.active ? placementXR : placement)(630, cy, panels.caption.R, prefs.uiScale * (state.xr.active ? 0.8 : 1)).position;
    // above a hologram; under the big sphere when it is alone; in its place among the panels
    const capTo = holo.open ? capAt(92) : consoleBar.out ? capAt(548) : capAt(575);
    cap.position.lerp(capTo, k);
  }

  // window open: sphere recedes
  const op = windows.anyOpen && spawn.v > 0.5 ? 0.25 : 1;
  sphere.uniforms.uOpacity.value += (op - sphere.uniforms.uOpacity.value) * 0.1;

  const level = state.assistant === 'speaking' ? voice.speakLevel() : state.mic.level;
  const viewCam = inXR ? renderer.xr.getCamera() : camera;
  const size = renderer.getDrawingBufferSize(_size);
  sphere.update(dt, time, { level, camera: viewCam, hands, pointer: desktopRay ? { pos: desktopRay, strength: 0.6 } : null, pixelRatio: 1,
    viewportHeight: inXR ? size.y : size.y });
  if (globe.group.visible) { globe.clipTo(panels.location, viewCam.getWorldPosition(_eye)); globe.update(dt, time); }

  // sound bars: GPU only; the mic panel's canvas redraws only when its label would change
  if (travelSphere.mesh.visible) travelSphere.update(dt, viewCam.getWorldPosition(_eye));
  if (panels.mic.mesh.visible) micWave.update(dt, state.mic.active && !prefs.micMuted ? voice.micSpectrum() : null);
  // system panel: frame rate, memory and network, refreshed once a second
  sysFrames++; sysTime += dt;
  if (sysTime >= 5) { // every 5 s: redrawing a panel costs a frame's worth of work on the Quest
    const mem = performance.memory, conn = navigator.connection;
    const xs = renderer.xr.getSession?.();
    set({ sys: { fps: sysFrames / sysTime, target: xs?.frameRate || (state.xr.active ? 72 : 60),
      memMB: mem ? mem.usedJSHeapSize / 1048576 : null, memLimitMB: mem ? mem.jsHeapSizeLimit / 1048576 : null,
      net: conn ? [conn.effectiveType?.toUpperCase(), conn.downlink ? `~${conn.downlink} Mbps` : ''].filter(Boolean).join(' · ') : '',
      upMin: Math.floor((Date.now() - startedAt) / 60000),
      // what's drawing: each hologram's dots, the camera screens, and the renderer's own count of draw calls
      holos: holo.items.map((h) => ({ name: h.spec.name, dots: h.dotCount() })), cams: camWall.screens.length, calls: renderer.info.render.calls, tris: renderer.info.render.triangles } });
    assistant.perfCheck?.(state.sys);
    sysFrames = 0; sysTime = 0;
    panels.screen.dirty = true;
  }
  const micKey = `${state.mic.available}|${state.mic.active}|${state.mic.error}|${prefs.micMuted}|${state.sleep}`;
  if (micKey !== lastMicKey) { lastMicKey = micKey; panels.mic.dirty = true; }
  const T = (state.xr.active && THEMES[state.effectiveTheme + 'XR']) || THEMES[state.effectiveTheme];
  if (T !== lastTheme) { lastTheme = T; micWave.setTheme(T); Object.values(panels).forEach((p) => { p.dirty = true; }); windows.list.forEach((w) => { w.panel.dirty = true; }); sphere.setBacking(T.name === 'light' && state.xr.active ? 0.9 : 0); }
  for (const p of Object.values(panels)) if (p.dirty && p.mesh.visible) p.redraw(T);
  for (const w of windows.list) {
    if (w.panel.dirty && w.view) w.panel.redraw(T);
    if (w.wx.mesh.visible) w.wx.update(dt, w.panel.material.opacity);
    if (w.map.mesh.visible) w.map.update(dt, w.panel.material.opacity);
  }
  hair.update(dt);
  const hero = assistant.hero?.h; // the live hologram glows with every word he says
  if (hero && holo.items.includes(hero)) hero.bright = 1.15 + (state.assistant === 'speaking' ? voice.speakLevel() * 1.1 : 0.08 * Math.sin(time * 1.4));
  perfView.beginFrame();
  renderer.render(scene, camera);
  perfView.endFrame(state.sys);
}

function onResize() {
  camera.aspect = innerWidth / innerHeight;
  // keep the full reference framing visible on narrow screens
  const designAspect = 1260 / 709;
  camera.fov = camera.aspect < designAspect ? (2 * Math.atan(Math.tan((VFOV * Math.PI) / 360) * (designAspect / camera.aspect)) * 180) / Math.PI : VFOV;
  camera.updateProjectionMatrix();
  renderer.setSize(innerWidth, innerHeight);
}

if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js', { updateViaCache: 'none' }).then((r) => r.update()).catch(() => {});
window.BYTESTEIN = { state, prefs, get panels() { return panels; }, get windows() { return windows; }, get assistant() { return assistant; }, screenTime, say: (v) => { ensureAudio(); routeTyped(v); } };
boot();
