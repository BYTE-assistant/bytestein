// Public city cameras around the hologram Earth, from Windy Webcams (a free key from api.windy.com/keys).
// Each camera is a floating screen with its latest real picture, refreshed every minute, its place and what it can
// show: a live stream, or only today's timelapse. Inside mixed reality the headset can't play web video in the 3D
// scene, so a screen shows the camera's latest picture; tap it once to bring it forward, twice to open the live
// stream (or the timelapse) in the Quest Browser. Nothing recorded is ever called live.
import * as THREE from 'three';
import { keys } from './local.js';
import { roundRectPath, text } from './glass.js';

const API = 'https://api.windy.com/webcams/api/v3/webcams';

/** Cameras near a place, or across a country (two-letter code). Returns { cams } or { error }. */
export async function findCams({ lat, lon, radius = 40, country = null, limit = 6 } = {}) {
  const key = keys().windy;
  if (!key) return { error: 'nokey' };
  const q = new URLSearchParams({ limit: String(limit), offset: '0', lang: 'en', include: 'location,images,player,urls' });
  if (country) { q.set('countries', country); q.set('sortKey', 'popularity'); q.set('sortDirection', 'desc'); }
  else q.set('nearby', `${lat.toFixed(4)},${lon.toFixed(4)},${Math.round(radius)}`);
  let r;
  try { r = await fetch(`${API}?${q}`, { headers: { 'x-windy-api-key': key } }); } catch { return { error: 'network' }; }
  if (r.status === 401 || r.status === 403) return { error: 'badkey' };
  if (!r.ok) return { error: 'http ' + r.status };
  const j = await r.json();
  const cams = (j.webcams || []).filter((w) => w.status !== 'inactive' && (w.images?.current?.preview || w.images?.daylight?.preview)).map((w) => ({
    id: w.webcamId, title: w.title || 'Camera', city: w.location?.city || '', region: w.location?.region || '', country: w.location?.country || '',
    lat: w.location?.latitude, lon: w.location?.longitude,
    image: w.images?.current?.preview || w.images?.daylight?.preview, updated: w.lastUpdatedOn ? new Date(w.lastUpdatedOn) : null,
    live: typeof w.player?.live === 'string' && w.player.live ? w.player.live : null, // only when Windy says the camera streams live
    timelapse: w.player?.day || w.player?.month || null, page: w.urls?.detail || null }));
  return { cams };
}

/** Live video: 24/7 YouTube webcam streams of cities, checked to be live and allowed in other apps when the list was
 * made (livecams.json, refreshed by a weekly job). A stream can still end, so the screen says so if its preview
 * doesn't come. Returns cams near the place (by name, else within 300 km), or []. */
let liveList = null;
const ALIAS = { makkah: 'Mecca', 'mecca': 'Mecca', madinah: 'Medina', madina: 'Medina', medina: 'Medina', nyc: 'New York', 'new york city': 'New York', manhattan: 'New York',
  'times square': 'New York', la: 'Los Angeles', hollywood: 'Los Angeles', vegas: 'Las Vegas', rio: 'Rio de Janeiro', copacabana: 'Rio de Janeiro', 'al quds': 'Jerusalem',
  quds: 'Jerusalem', war: 'War', 'the war': 'War', 'middle east war': 'War', 'war cameras': 'War', 'war cams': 'War', kerbala: 'Karbala', karbalaa: 'Karbala', mashad: 'Mashhad', 'hong kong': 'Hong Kong', waikiki: 'Honolulu', hawaii: 'Honolulu', iceland: 'Reykjavik', niagara: 'Niagara Falls' };
// a country: its cities' cameras together
const COUNTRY = { israel: ['Jerusalem', 'Karmiel', 'Eilat'], iraq: ['Karbala', 'Najaf'], iran: ['Mashhad'], 'saudi arabia': ['Mecca', 'Medina'], saudi: ['Mecca', 'Medina'],
  japan: ['Tokyo'], 'united kingdom': ['London'], uk: ['London'], england: ['London'], france: ['Paris'], italy: ['Rome', 'Venice'], 'united states': ['New York', 'Las Vegas', 'Miami', 'San Francisco'],
  usa: ['New York', 'Las Vegas', 'Miami', 'San Francisco'], america: ['New York', 'Las Vegas', 'Miami', 'San Francisco'], canada: ['Toronto', 'Niagara Falls'], 'south korea': ['Seoul'], korea: ['Seoul'],
  turkey: ['Istanbul'], netherlands: ['Amsterdam'], germany: ['Berlin'], spain: ['Madrid'], switzerland: ['Zurich'], russia: ['Moscow'], thailand: ['Bangkok'], australia: ['Sydney'],
  brazil: ['Rio de Janeiro'], qatar: ['Doha'], egypt: ['Cairo'] };
export async function findLiveCams({ name = '', lat = null, lon = null, limit = 4 } = {}) {
  if (!liveList) { try { liveList = (await (await fetch(new URL('../livecams.json', import.meta.url))).json()).cities || {}; } catch { liveList = {}; } }
  const n = String(name).toLowerCase().replace(/^the /, '').trim();
  if (COUNTRY[n]) { // a few from each of its cities, the first of each up front
    const per = COUNTRY[n].map((k) => liveList[k] ? liveList[k].cams.map((x) => toCam(x, k, liveList[k])) : []), out = [];
    for (let i = 0; out.length < limit + 2 && per.some((l) => l[i]); i++) per.forEach((l) => { if (l[i] && out.length < limit + 2) out.push(l[i]); });
    return out;
  }
  let city = Object.keys(liveList).find((k) => k.toLowerCase() === n) || ALIAS[n] || Object.keys(liveList).find((k) => n && (n.includes(k.toLowerCase()) || k.toLowerCase().includes(n)));
  if (!city && lat != null) {
    let best = null, bd = 300;
    for (const [k, v] of Object.entries(liveList)) { if (v.lat == null) continue; const d = 6371 * Math.acos(Math.min(1, Math.sin(lat * Math.PI / 180) * Math.sin(v.lat * Math.PI / 180) + Math.cos(lat * Math.PI / 180) * Math.cos(v.lat * Math.PI / 180) * Math.cos((lon - v.lon) * Math.PI / 180))); if (d < bd) { bd = d; best = k; } }
    city = best;
  }
  const c = city && liveList[city]; if (!c) return [];
  return c.cams.slice(0, limit).map((x) => toCam(x, city, c));
}
const toCam = (x, city, c) => ({ id: 'yt:' + x.id, yt: x.id, title: x.title, city: city === 'War' ? 'War · Middle East' : city, country: '', lat: c.lat, lon: c.lon,
  image: `https://i.ytimg.com/vi/${x.id}/hqdefault_live.jpg`, live: `https://www.youtube.com/watch?v=${x.id}`, timelapse: null, page: null, updated: null });

/** Priority cameras: kept on this headset, always shown first for their place (and all together on request). */
const FAVS = 'bytestein.camFavs';
export const camFavs = () => { try { return JSON.parse(localStorage.getItem(FAVS) || '[]'); } catch { return []; } };
export const isFav = (cam) => camFavs().some((f) => f.id === cam.id);
export function setFav(cam, on) {
  const keep = ({ id, yt, title, city, country, lat, lon, image, live, timelapse, page }) => ({ id, yt, title, city, country, lat, lon, image, live, timelapse, page });
  const list = camFavs().filter((f) => f.id !== cam.id);
  if (on) list.unshift(keep(cam));
  localStorage.setItem(FAVS, JSON.stringify(list.slice(0, 24)));
}
/** Priority cameras for a place: same city or country name, or within 60 km. */
export function favsFor({ name = '', lat = null, lon = null } = {}) {
  const n = String(name).toLowerCase().trim(), cities = (COUNTRY[n] || []).map((x) => x.toLowerCase());
  const km = (a, b, c, d) => 6371 * Math.acos(Math.min(1, Math.sin(a * Math.PI / 180) * Math.sin(c * Math.PI / 180) + Math.cos(a * Math.PI / 180) * Math.cos(c * Math.PI / 180) * Math.cos((d - b) * Math.PI / 180)));
  return camFavs().filter((f) => (f.city && (f.city.toLowerCase() === n || cities.includes(f.city.toLowerCase()) || (f.country || '').toLowerCase() === n))
    || (lat != null && f.lat != null && km(lat, lon, f.lat, f.lon) < 60));
}

const W = 0.34, H = 0.19, BAR = 0.05; // a screen's size in metres (picture + name bar)

/** One camera screen. */
class Screen {
  constructor(cam) {
    this.cam = cam;
    this.root = new THREE.Group();
    this.pic = new THREE.Mesh(new THREE.PlaneGeometry(W, H), new THREE.MeshBasicMaterial({ color: 0x0a1820, transparent: true, opacity: 0, toneMapped: false }));
    this.pic.userData.screen = this;
    this.cv = document.createElement('canvas'); this.cv.width = 1024; this.cv.height = 150;
    this.tex = new THREE.CanvasTexture(this.cv); this.tex.colorSpace = THREE.SRGBColorSpace;
    this.bar = new THREE.Mesh(new THREE.PlaneGeometry(W, BAR), new THREE.MeshBasicMaterial({ map: this.tex, transparent: true, opacity: 0, toneMapped: false, depthWrite: false }));
    this.bar.position.y = -(H + BAR) / 2 - 0.004; this.bar.userData.screen = this;
    const edge = new THREE.LineSegments(new THREE.EdgesGeometry(new THREE.PlaneGeometry(W + 0.006, H + 0.006)), new THREE.LineBasicMaterial({ color: 0x8fe4f7, transparent: true, opacity: 0 }));
    this.edge = edge;
    this.root.add(this.pic, this.bar, edge);
    this.fade = 0; this.big = 0; this.bigT = 0; this.home = new THREE.Vector3(); this.homeQ = new THREE.Quaternion();
    this.drawBar(); this.load();
  }
  load() {
    // a live stream's preview is redrawn by YouTube every few minutes; YouTube's picture server doesn't allow its pictures
    // in 3D on other sites, so it comes through wsrv.nl, a free public image service that does (it only sees the picture's address)
    const url = this.cam.yt ? `https://wsrv.nl/?url=${encodeURIComponent(`i.ytimg.com/vi/${this.cam.yt}/hqdefault_live.jpg?t=${Math.floor(Date.now() / 120000)}`)}&w=640&output=jpg` : this.cam.image;
    new THREE.TextureLoader().setCrossOrigin('anonymous').load(url, (t) => {
      t.colorSpace = THREE.SRGBColorSpace; const old = this.pic.material.map;
      this.pic.material.map = t; this.pic.material.color.set(0xffffff); this.pic.material.needsUpdate = true; old?.dispose();
      this.loadedAt = new Date(); this.drawBar();
    }, undefined, () => { this.failed = true; this.drawBar(); if (this.cam.yt && !this.pic.material.map) this.placeholder(); });
  }
  /** No preview (the stream may have ended, or the picture was blocked): a plain card, still tappable. */
  placeholder() {
    const c = document.createElement('canvas'); c.width = 640; c.height = 360; const g = c.getContext('2d');
    g.fillStyle = '#0b1b24'; g.fillRect(0, 0, 640, 360);
    text(g, '● LIVE', 320, 160, { size: 54, weight: 700, color: '#ff6b6b', align: 'center' });
    text(g, 'tap twice to watch', 320, 225, { size: 30, color: '#a9c9d6', align: 'center' });
    const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; this.pic.material.map = t; this.pic.material.color.set(0xffffff); this.pic.material.needsUpdate = true;
  }
  drawBar() {
    const c = this.cv.getContext('2d'), cam = this.cam;
    c.clearRect(0, 0, 1024, 150);
    roundRectPath(c, 4, 4, 1016, 142, 26); c.fillStyle = 'rgba(8,18,26,0.86)'; c.fill(); c.strokeStyle = 'rgba(143,228,247,0.8)'; c.lineWidth = 3; c.stroke();
    text(c, cam.title.slice(0, cam.yt ? 40 : 48), 30, 58, { size: cam.yt ? 34 : 38, weight: 600, color: '#f2f8fb', maxWidth: cam.yt ? 560 : 700 });
    text(c, [cam.city, cam.country].filter(Boolean).join(', ').slice(0, 52), 30, 112, { size: 28, color: '#a9c9d6', maxWidth: 640 });
    const tag = (isFav(cam) ? '★ PRIORITY · ' : '') + (cam.yt ? (isFav(cam) ? '● LIVE' : '● LIVE VIDEO · TAP TWICE') : cam.live ? 'LIVE STREAM · TAP TWICE' : cam.timelapse ? "TODAY'S TIMELAPSE" : 'PICTURE ONLY');
    text(c, tag, 994, 58, { size: 26, weight: 700, color: isFav(cam) ? '#ffd45e' : cam.live ? '#ff6b6b' : '#9fe0f2', align: 'right', spacing: 1.5 });
    const when = cam.yt ? (this.failed ? 'preview unavailable' : 'preview, updates every few min') : this.failed ? "picture didn't load" : cam.updated ? `picture from ${cam.updated.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })}` : this.loadedAt ? 'latest picture' : 'loading…';
    text(c, when, 994, 112, { size: 26, color: '#a9c9d6', align: 'right' });
    this.tex.needsUpdate = true;
  }
  dispose() { this.root.removeFromParent(); this.root.traverse((o) => { o.geometry?.dispose(); o.material?.map?.dispose(); o.material?.dispose(); }); }
}

/** The screens around the Earth (or in front of you when it isn't up). */
export class CamWall {
  constructor(parent) { this.parent = parent; this.screens = []; this.leaving = []; this.small = false; this.t = 0; }
  get open() { return this.screens.length > 0; }

  /** Put these cameras up (adds to what's there, up to 8). anchor: the Earth hologram's root, if it's up. */
  add(cams, anchor = null) {
    for (const cam of cams) {
      if (this.screens.some((s) => s.cam.id === cam.id)) continue;
      const s = new Screen(cam); this.parent.add(s.root); this.screens.push(s);
    }
    while (this.screens.length > 8) this.close(this.screens[0]);
    this.anchor = anchor; this.arrange();
  }
  /** Round the Earth in an arc, half on each side, slightly above and below its middle. */
  arrange() {
    const n = this.screens.length, a = this.anchor;
    const centre = new THREE.Vector3(), yaw = new THREE.Quaternion();
    if (a) { a.updateMatrixWorld(true); this.parent.updateMatrixWorld(true); centre.copy(this.parent.worldToLocal(a.getWorldPosition(new THREE.Vector3()))); centre.y += 0.2; yaw.copy(a.quaternion); }
    else { centre.set(0, 0, -0.9); }
    const R = 0.62 + (this.anchorSize || 0), k = this.small ? 0.55 : 1;
    this.screens.forEach((s, i) => {
      const side = i % 2 ? 1 : -1, row = Math.floor(i / 2), ang = side * (0.85 + Math.floor(row / 2) * 0.42), dy = (row % 2 ? -1 : 1) * (row ? 0.13 : 0.06) * (row > 1 ? 1 : 1);
      const local = new THREE.Vector3(Math.sin(ang) * R, dy + (row > 1 ? -0.02 : 0), -Math.cos(ang) * R + R).applyQuaternion(yaw);
      s.home.copy(centre).add(local);
      s.homeQ.copy(yaw).multiply(new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), -ang * 0.85));
      s.scaleHome = k;
    });
  }
  /** First tap: bring it forward and bigger. Second tap: open its live stream (or timelapse) in the browser. */
  tap(s) {
    if (!s.bigT) { this.screens.forEach((x) => { x.bigT = 0; }); s.bigT = 1; return 'big'; }
    const url = s.cam.live || s.cam.timelapse || s.cam.page;
    if (url) window.open(url, '_blank', 'noopener');
    return url ? (s.cam.live ? 'live' : 'timelapse') : 'none';
  }
  selected() { return this.screens.find((s) => s.bigT) || null; }
  close(s) { if (!s) return; this.screens = this.screens.filter((x) => x !== s); s.fadeOut = true; this.leaving.push(s); }
  closeAll() { [...this.screens].forEach((s) => this.close(s)); }
  setSmall(v) { this.small = v; this.arrange(); }
  hitTest(raycaster) {
    const hit = raycaster.intersectObjects(this.screens.flatMap((s) => [s.pic, s.bar]), false)[0];
    return hit ? { cam: hit.object.userData.screen, point: hit.point, distance: hit.distance } : null;
  }
  update(dt, camera) {
    this.t += dt;
    const e = (r) => 1 - Math.exp(-dt * r);
    for (const s of [...this.screens, ...this.leaving]) {
      s.fade += ((s.fadeOut ? 0 : 1) - s.fade) * e(5);
      s.big += (s.bigT - s.big) * e(6);
      s.pic.material.opacity = s.fade; s.bar.material.opacity = s.fade; s.edge.material.opacity = s.fade * (0.5 + s.big * 0.5);
      // a big screen comes forward, between you and the Earth
      // 0.55 m in front of your eyes, a little low
      const eye = camera.getWorldPosition(new THREE.Vector3()), fwd = camera.getWorldDirection(new THREE.Vector3()); fwd.y = 0; fwd.normalize();
      const front = this.parent.worldToLocal(eye.clone().addScaledVector(fwd, 0.6).add(new THREE.Vector3(0, -0.06, 0)));
      s.root.position.lerpVectors(s.home, front, s.big);
      s.root.quaternion.copy(s.homeQ);
      if (s.big > 0.01) { const camPos = this.parent.worldToLocal(camera.getWorldPosition(new THREE.Vector3())); const q = new THREE.Quaternion().setFromRotationMatrix(new THREE.Matrix4().lookAt(camPos, s.root.position, new THREE.Vector3(0, 1, 0))); s.root.quaternion.slerp(q, s.big); }
      s.root.scale.setScalar((s.scaleHome || 1) * (1 + s.big * 0.45) * (0.6 + 0.4 * s.fade));
    }
    this.leaving = this.leaving.filter((s) => { if (s.fade < 0.02) { s.dispose(); return false; } return true; });
    // fresh pictures every minute; fresh links every 9 minutes (Windy's picture links expire)
    if (this.screens.length && this.requery && this.t - (this.lastQuery || 0) > 540) { // new links for the pictures
      this.lastQuery = this.t;
      this.requery().then((cams) => { for (const c of cams || []) { if (c.yt) continue; const s = this.screens.find((x) => x.cam.id === c.id); if (s) { s.cam.image = c.image; s.cam.updated = c.updated; } } }).catch(() => {});
    }
    if (this.screens.length && this.t - (this.lastPic || 0) > 60) { this.lastPic = this.t; this.screens.forEach((s) => s.load()); }
  }
}
