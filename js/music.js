// Music: BYTESTEIN plays any song you ask for, and makes and keeps playlists.
// Songs are found with YouTube's search (your own free YouTube key, Settings → Keys) and played by YouTube's own
// embedded player, hidden on the page: the sound plays in the headset, also inside mixed reality.
// Playlists are lists of "Artist - Title" kept in this headset's browser; each song is looked up when it comes up.
import { state, set, on, prefs, savePrefs } from './state.js';
import { keys } from './local.js';

const SEARCH = 'https://www.googleapis.com/youtube/v3/search';
const PL_KEY = 'bytestein.playlists';
const DUCK = 0.15; // music volume while you speak and while BYTESTEIN answers

export class MusicError extends Error {}

let player = null, apiReady = null;
let queue = [], index = -1, playlistName = '', mode = 'idle'; // idle | loading | playing | paused
let ducked = false, token = 0;
const volume = () => (typeof prefs.musicVolume === 'number' ? prefs.musicVolume : 70);

function publish() {
  const cur = queue[index];
  set({ music: cur ? { title: cur.title || cur.q, channel: cur.channel || '', mode, index, count: queue.length, playlist: playlistName,
    queue: queue.map((e) => e.title || e.q), volume: volume() } : null });
}
const applyVolume = () => player?.setVolume?.(Math.round(volume() * (ducked ? DUCK : 1)));

/** Quiet the music while you talk to BYTESTEIN and while it answers. */
on('assistant', (s) => { const d = ['hearing', 'thinking', 'speaking'].includes(s); if (d !== ducked) { ducked = d; applyVolume(); } });

function loadApi() {
  if (apiReady) return apiReady;
  apiReady = new Promise((resolve, reject) => {
    const host = document.createElement('div');
    // tiny and nearly invisible, but on screen: some browsers pause players that are hidden completely
    host.style.cssText = 'position:fixed;right:0;bottom:0;width:2px;height:2px;opacity:0.01;pointer-events:none;overflow:hidden;z-index:-1';
    const el = document.createElement('div');
    host.appendChild(el);
    document.body.appendChild(host);
    const make = () => {
      player = new window.YT.Player(el, {
        width: 200, height: 200,
        playerVars: { autoplay: 1, playsinline: 1, controls: 0, rel: 0, disablekb: 1, fs: 0 },
        events: { onReady: () => resolve(player), onStateChange, onError },
      });
    };
    if (window.YT?.Player) return make();
    window.onYouTubeIframeAPIReady = make;
    const s = document.createElement('script');
    s.src = 'https://www.youtube.com/iframe_api';
    s.onerror = () => { apiReady = null; reject(new MusicError('YouTube could not be reached')); };
    document.head.appendChild(s);
    setTimeout(() => { if (!player) { apiReady = null; reject(new MusicError('YouTube did not answer')); } }, 20000);
  });
  return apiReady;
}

function onStateChange(e) {
  const S = window.YT.PlayerState;
  if (e.data === S.PLAYING) { mode = 'playing'; applyVolume(); }
  else if (e.data === S.PAUSED) mode = 'paused';
  else if (e.data === S.BUFFERING) { if (mode !== 'paused') mode = 'loading'; }
  else if (e.data === S.ENDED) { next(); return; }
  publish();
}

function onError() {
  // 100: removed; 101/150: the owner doesn't allow it to play outside YouTube. Try the next search result, then the next song.
  const cur = queue[index];
  if (cur?.candidates && cur.pick + 1 < cur.candidates.length) { cur.pick++; return cue(cur); }
  if (index + 1 < queue.length) return next();
  stop();
  window.dispatchEvent(new CustomEvent('bytestein:music', { detail: 'That song can’t be played here: its owner doesn’t allow it outside YouTube.' }));
}

const decode = (s) => { const t = document.createElement('textarea'); t.innerHTML = s; return t.value; };

/** YouTube search: songs that are allowed to play outside YouTube, best match first. */
export async function search(q) {
  const key = keys().youtube;
  if (!key) throw new MusicError('I need a YouTube key to find songs. Add one in Settings, Keys');
  const u = `${SEARCH}?part=snippet&type=video&videoEmbeddable=true&videoSyndicated=true&maxResults=5&q=${encodeURIComponent(q)}`;
  let r;
  try { r = await fetch(u, { headers: { 'x-goog-api-key': key } }); } catch { throw new MusicError('YouTube could not be reached'); }
  if (!r.ok) {
    let why = '';
    try { why = (await r.json()).error?.errors?.[0]?.reason || ''; } catch {}
    if (r.status === 403 && /quota/i.test(why)) throw new MusicError('YouTube’s free daily limit for searches is used up. It resets at midnight, Pacific time');
    if (r.status === 403 && /accessNotConfigured|forbidden/i.test(why)) throw new MusicError('Your YouTube key isn’t switched on for YouTube yet. Turn on “YouTube Data API v3” for it in Google Cloud');
    if (r.status === 400 || r.status === 401 || r.status === 403) throw new MusicError('YouTube didn’t accept the YouTube key. Check it in Settings, Keys');
    throw new MusicError('YouTube search isn’t working right now');
  }
  const j = await r.json();
  return (j.items || []).filter((i) => i.id?.videoId).map((i) => ({ id: i.id.videoId, title: decode(i.snippet.title), channel: decode(i.snippet.channelTitle) }));
}

async function cue(entry) {
  const p = await loadApi();
  const c = entry.candidates[entry.pick];
  entry.title = c.title; entry.channel = c.channel;
  mode = 'loading';
  publish();
  p.loadVideoById(c.id);
  applyVolume();
}

async function start(i) {
  const my = ++token;
  index = i;
  const entry = queue[i];
  if (!entry) { stop(); return null; }
  mode = 'loading';
  publish();
  if (!entry.candidates) {
    const found = await search(entry.q);
    if (my !== token) return null; // something else was asked for meanwhile
    if (!found.length) {
      if (i + 1 < queue.length) return start(i + 1);
      stop();
      throw new MusicError(`I couldn’t find “${entry.q}” on YouTube`);
    }
    entry.candidates = found; entry.pick = 0;
  }
  await cue(entry);
  return entry;
}

/** Play one song (or anything YouTube finds: "relaxing piano", "Fairuz"). Resolves to what is playing. */
export async function play(q) {
  queue = [{ q }]; playlistName = '';
  return start(0);
}

/** Play a list of songs ("Artist - Title"). */
export async function playSongs(songs, name = '') {
  queue = songs.map((q) => ({ q })); playlistName = name;
  return start(0);
}

export function pause() { player?.pauseVideo?.(); mode = 'paused'; publish(); }
export function resume() { if (!queue[index]) return false; player?.playVideo?.(); mode = 'playing'; publish(); return true; }
export function toggle() { if (mode === 'playing' || mode === 'loading') pause(); else resume(); }
export function next() { if (index + 1 < queue.length) return start(index + 1); stop(); return Promise.resolve(null); }
export function prev() { if (index > 0) return start(index - 1); if (queue[index]) { player?.seekTo?.(0, true); player?.playVideo?.(); } return Promise.resolve(queue[index] || null); }
export function stop() { token++; player?.stopVideo?.(); queue = []; index = -1; playlistName = ''; mode = 'idle'; publish(); }
export function jump(i) { return start(i); }
export function changeVolume(d) { savePrefs({ musicVolume: Math.max(5, Math.min(100, volume() + d)) }); applyVolume(); publish(); return volume(); }
export const active = () => mode === 'playing' || mode === 'loading';
export const current = () => queue[index] || null;

// ------------------------------------------------------------ playlists (kept on this headset)
function loadPl() { try { return JSON.parse(localStorage.getItem(PL_KEY) || '{}'); } catch { return {}; } }
export function playlists() { return Object.entries(loadPl()).map(([name, p]) => ({ name, songs: p.songs, created: p.created })).sort((a, b) => b.created - a.created); }
export function savePlaylist(name, songs) {
  const all = loadPl();
  all[name] = { songs, created: Date.now() };
  localStorage.setItem(PL_KEY, JSON.stringify(all));
  set({ playlists: playlists() });
}
export function removePlaylist(name) { const all = loadPl(); delete all[name]; localStorage.setItem(PL_KEY, JSON.stringify(all)); set({ playlists: playlists() }); }
export function findPlaylist(name) {
  const n = String(name || '').toLowerCase().replace(/\b(my|the|playlist|songs?|music)\b/g, '').replace(/\s+/g, ' ').trim();
  const all = playlists();
  if (!n) return all[0] || null;
  return all.find((p) => p.name.toLowerCase() === n) || all.find((p) => p.name.toLowerCase().includes(n) || n.includes(p.name.toLowerCase())) || null;
}

// ------------------------------------------------------------ what you say
const POLITE = /^(?:please\s+|can you\s+|could you\s+|would you\s+|will you\s+|i want to\s+|i wanna\s+|let'?s\s+)+/i;
const TAIL = /(?:\s+(?:for me|please|now|on youtube|right now))+[.!?]*$/i;

/** Music commands, recognised instantly (no AI round trip). Returns null when it isn't about music. */
export function parse(command) {
  const c = command.trim().replace(/[.!?]+$/, '').replace(POLITE, '').replace(TAIL, '').trim();
  const has = !!queue[index];
  if (/\b(?:make|create|build|give|put together|generate)\b.*\bplaylist\b/i.test(c)) return { kind: 'make', about: c };
  if (/^(?:show|open)\s+(?:me\s+)?(?:my\s+)?(?:playlists?|music|the music player)$/i.test(c) || /^(?:what are )?my playlists$/i.test(c)) return { kind: 'show' };
  if (/^(?:what(?:'s| is)\s+(?:this\s+song|playing|the\s+song|this)|what song is (?:this|playing)|who sings (?:this|it)|what(?:'s| is) the name of this song)$/i.test(c)) return { kind: 'now' };
  if (/^(?:volume up|louder|turn (?:it|the music|the volume) up|increase (?:the )?volume|make it louder)$/i.test(c)) return { kind: 'vol', d: 15 };
  if (/^(?:volume down|quieter|softer|turn (?:it|the music|the volume) down|lower (?:the )?(?:music|volume)|decrease (?:the )?volume|make it quieter)$/i.test(c)) return { kind: 'vol', d: -15 };
  if (/^(?:pause|pause (?:the )?(?:music|song|it)|hold (?:the )?music)$/i.test(c)) return has ? { kind: 'pause' } : null;
  if (/^(?:stop (?:the )?(?:music|song|playing)|turn off (?:the )?music|music off)$/i.test(c)) return { kind: 'stop' };
  if (/^(?:stop)$/i.test(c)) return has && active() ? { kind: 'stop' } : null;
  if (/^(?:resume|continue|unpause|keep playing|resume (?:the )?(?:music|song)|play (?:the )?music again|play it again|carry on)$/i.test(c)) return has ? { kind: 'resume' } : null;
  if (/^(?:play)$/i.test(c)) return has ? { kind: 'resume' } : null;
  if (/^(?:next|skip|next (?:song|track|one)|skip (?:this|it|this song|the song|this one)|play the next (?:song|one))$/i.test(c)) return has ? { kind: 'next' } : null;
  if (/^(?:previous|go back|back|previous (?:song|track|one)|last song|play the (?:previous|last) (?:song|one))$/i.test(c)) return has ? { kind: 'prev' } : null;
  let m = c.match(/^(?:play|put on|start|shuffle)\s+(?:my\s+)?(?:the\s+)?(.+?)\s+playlist$/i);
  if (m) return { kind: 'playlist', name: m[1] };
  m = c.match(/^(?:play|put on)\s+(?:me\s+)?(?:the\s+song\s+|the\s+track\s+|a\s+song\s+called\s+|the\s+song\s+called\s+)?(.+)$/i);
  if (m && !/^(?:a game|games?|with|along|it cool|dead)\b/i.test(m[1])) return { kind: 'play', q: m[1].replace(/^some\s+/i, '').replace(/\s+by\s+/i, ' ') || 'music' };
  return null;
}
