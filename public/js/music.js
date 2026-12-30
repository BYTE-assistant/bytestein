// Music: BYTESTEIN plays your own YouTube playlists (added by link), with no key and no account.
// YouTube's own embedded player plays them, hidden on the page: the sound plays in the headset, also inside mixed reality.
// Playlists are links kept in this headset's browser; BYTESTEIN reads each song's name from the player as it plays.
import { set, on, prefs, savePrefs } from './state.js';

const PL_KEY = 'bytestein.ytplaylists';
const DUCK = 0.15; // music volume while you speak and while BYTESTEIN answers

export class MusicError extends Error {}

let player = null, apiReady = null;
let current = null; // { name, list?, video? } what was asked for
let info = { title: '', channel: '', index: 0, count: 0 };
let mode = 'idle'; // idle | loading | playing | paused
let ducked = false, wantShuffle = false, errors = 0;
const volume = () => (typeof prefs.musicVolume === 'number' ? prefs.musicVolume : 70);

function publish() {
  set({ music: current ? { title: info.title || (mode === 'loading' ? 'Starting…' : current.name), channel: info.channel, mode, index: info.index, count: info.count,
    playlist: current.name, queue: [], volume: volume() } : null });
}
const applyVolume = () => player?.setVolume?.(Math.round(volume() * (ducked ? DUCK : 1)));

/** Quiet the music while you talk to BYTESTEIN and while it answers. */
on('assistant', (s) => { const d = ['hearing', 'thinking', 'speaking'].includes(s); if (d !== ducked) { ducked = d; applyVolume(); } });

function loadApi() {
  if (apiReady) return apiReady;
  apiReady = new Promise((resolve, reject) => {
    const host = document.createElement('div');
    // YouTube's minimum player size (200 x 200), on screen but invisible: YouTube refuses players that are smaller or hidden
    host.style.cssText = 'position:fixed;right:0;bottom:0;width:200px;height:200px;opacity:0.011;pointer-events:none;z-index:-1';
    const el = document.createElement('div');
    host.appendChild(el);
    document.body.appendChild(host);
    const make = () => {
      player = new window.YT.Player(el, {
        width: 200, height: 200,
        playerVars: { autoplay: 1, playsinline: 1, controls: 0, rel: 0, disablekb: 1, fs: 0, origin: location.origin },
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

function readInfo() {
  const d = player?.getVideoData?.() || {};
  const ids = player?.getPlaylist?.() || null;
  info = { title: d.title || info.title, channel: d.author || '', index: Math.max(0, player?.getPlaylistIndex?.() ?? 0), count: ids ? ids.length : 1 };
}

function onStateChange(e) {
  const S = window.YT.PlayerState;
  if (e.data === S.PLAYING) {
    errors = 0; mode = 'playing'; applyVolume(); readInfo();
    if (wantShuffle && info.count > 1) { wantShuffle = false; player.setShuffle(true); player.playVideoAt(Math.floor(Math.random() * info.count)); }
  } else if (e.data === S.PAUSED) mode = 'paused';
  else if (e.data === S.BUFFERING) { if (mode !== 'paused') mode = 'loading'; }
  else if (e.data === S.ENDED) {
    readInfo();
    if (info.index + 1 >= info.count) { stop(); return; } // the playlist is over
  }
  publish();
}

function onError(e) {
  // 100: removed or private; 101/150: its owner doesn't allow it outside YouTube. Skip it.
  errors++;
  // the playlist itself won't load here: play its songs one by one instead
  if (current?.list && current.fallback?.length && ((player?.getPlaylist?.()?.length || 0) <= 1 || errors >= 6)) {
    const { name, fallback } = current; playPlaylist({ name, videos: fallback }, { shuffle: wantShuffle }); return;
  }
  if (current?.list && errors < 6 && (player?.getPlaylist?.()?.length || 0) > 1) { player.nextVideo(); return; }
  const why = current?.list ? 'That playlist can’t be played here: it may be private, or its songs aren’t allowed outside YouTube.'
    : 'That video can’t be played here: its owner doesn’t allow it outside YouTube.';
  stop();
  window.dispatchEvent(new CustomEvent('bytestein:music', { detail: why + (e?.data === 100 ? ' Make sure the playlist is Public or Unlisted.' : '') }));
}

/** A YouTube or YouTube Music link (or a bare playlist id) → { list } or { video }; null if it isn't one. */
export function parseLink(text) {
  const s = String(text || '').trim();
  const list = s.match(/[?&]list=([A-Za-z0-9_-]{10,})/);
  if (list) return { list: list[1] };
  const vid = s.match(/(?:youtu\.be\/|[?&]v=|\/shorts\/|\/embed\/|\/live\/)([A-Za-z0-9_-]{11})/);
  if (vid) return { video: vid[1] };
  if (/^(PL|OLAK5uy_|RD|UU|FL|LL)[A-Za-z0-9_-]{8,}$/.test(s)) return { list: s };
  return null;
}

/** The playlist's own name from YouTube, to suggest when you add it (empty if YouTube won't say). */
export async function suggestName(ref) {
  const url = ref.list ? `https://www.youtube.com/playlist?list=${ref.list}` : `https://www.youtube.com/watch?v=${ref.video}`;
  try {
    const r = await fetch(`https://www.youtube.com/oembed?format=json&url=${encodeURIComponent(url)}`);
    if (r.ok) return ((await r.json()).title || '').slice(0, 40);
  } catch { /* YouTube didn't answer: you name it */ }
  return '';
}

/** A song that hasn't started after 6 s gets a second push; after 14 s you're told, and a tap on ▶ in Music starts it
 *  (a tap always counts as permission to play sound, a voice command doesn't in every browser). */
let watchT = [];
function watch() {
  watchT.forEach(clearTimeout);
  const mine = current;
  watchT = [
    setTimeout(() => { if (current === mine && mode === 'loading') { player?.playVideo?.(); } }, 6000),
    setTimeout(() => { if (current === mine && mode === 'loading' && mine.list && mine.fallback?.length) playPlaylist({ name: mine.name, videos: mine.fallback }, { shuffle: wantShuffle }); }, 10000),
    setTimeout(() => {
      if (current !== mine || mode !== 'loading') return;
      window.dispatchEvent(new CustomEvent('bytestein:music', { detail: 'The song hasn’t started. Tap the play button in Music to start it.', open: true }));
    }, 14000),
  ];
}
/** Called from a tap (button or panel), which browsers always allow to start sound. */
export function tapPlay() {
  if (!current) return false;
  try { player?.unMute?.(); player?.playVideo?.(); } catch { /* not ready */ }
  return true;
}

/** Play one of your playlists (or a single video you added). */
export async function playPlaylist(pl, { shuffle = false } = {}) {
  const p = await loadApi();
  current = { name: pl.name, list: pl.list, video: pl.video, videos: pl.videos, fallback: pl.fallback };
  info = { title: '', channel: '', index: 0, count: 0 };
  mode = 'loading'; errors = 0; wantShuffle = shuffle;
  publish();
  p.setShuffle?.(false);
  watch();
  if (pl.videos?.length) p.loadPlaylist(shuffle ? [...pl.videos].sort(() => Math.random() - 0.5) : pl.videos, 0); // a list of songs
  else if (pl.list) p.loadPlaylist({ list: pl.list, listType: 'playlist', index: 0 });
  else p.loadVideoById(pl.video);
  applyVolume();
  return current;
}

export function pause() { player?.pauseVideo?.(); mode = 'paused'; publish(); }
export function resume() { if (!current) return false; player?.playVideo?.(); mode = 'playing'; publish(); return true; }
export function toggle() { if (mode === 'playing' || mode === 'loading') pause(); else resume(); }
export async function next() {
  if (!current) return null;
  if ((current.list || current.videos) && info.index + 1 < info.count) { player.nextVideo(); return current; }
  stop(); return null;
}
export async function prev() { if (!current) return null; if ((current.list || current.videos) && info.index > 0) player.previousVideo(); else { player?.seekTo?.(0, true); player?.playVideo?.(); } return current; }
export function stop() { player?.stopVideo?.(); current = null; info = { title: '', channel: '', index: 0, count: 0 }; mode = 'idle'; publish(); }
export async function jump(i) { player?.playVideoAt?.(i); return current; }
export function changeVolume(d) { savePrefs({ musicVolume: Math.max(5, Math.min(100, volume() + d)) }); applyVolume(); publish(); return volume(); }
export const active = () => mode === 'playing' || mode === 'loading';
export const nowPlaying = () => (current ? { title: info.title || current.name, channel: info.channel, playlist: current.name } : null);

// ------------------------------------------------------------ your playlists (links, kept on this headset)
function loadPl() { try { return JSON.parse(localStorage.getItem(PL_KEY) || '{}'); } catch { return {}; } }
function savePl(all) { localStorage.setItem(PL_KEY, JSON.stringify(all)); set({ playlists: playlists() }); }
export function playlists() {
  const mine = Object.entries(loadPl()).map(([name, p]) => ({ name, list: p.list, video: p.video, videos: p.videos, created: p.created })).sort((a, b) => b.created - a.created);
  return [...mine, ...BUILT_IN.filter((b) => !mine.some((m) => m.name === b.name)).map((b) => ({ ...b, builtIn: true }))];
}
export function addPlaylist(name, ref) {
  const all = loadPl();
  all[name] = { ...ref, created: Date.now() };
  savePl(all);
}
export function removePlaylist(name) { const all = loadPl(); delete all[name]; savePl(all); }
export function findPlaylist(name) {
  const n = String(name || '').toLowerCase().replace(/\b(my|the|playlist|songs?|music|some|a|me|for|of|from|please)\b/g, ' ').replace(/\s+/g, ' ').trim();
  const all = playlists();
  if (!n) return all[0] || null;
  const words = (t) => (/[^\x00-\x7f]/.test(t) ? n.includes(t) : new RegExp(`(^|\\s)${t.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(\\s|$)`).test(n));
  return all.find((p) => p.name.toLowerCase() === n)
    || all.find((p) => (p.alias || []).includes(n))
    || all.map((p) => ({ p, hit: Math.max(0, ...(p.alias || []).filter(words).map((a) => a.length)) })).filter((x) => x.hit).sort((a, b) => b.hit - a.hit)[0]?.p
    || all.find((p) => p.name.toLowerCase().includes(n) || n.includes(p.name.toLowerCase())) || null;
}
try { localStorage.removeItem('bytestein.playlists'); } catch { /* old song-list playlists needed a YouTube key */ }

// Playlists ready on every headset. Each has the words you might say for it ("play latmiyas", "play demon slayer"…).
// Song lists were picked on YouTube by name; the others are public YouTube playlists.
const BUILT_IN = [
  // Mahdi's own YouTube Music playlist: played from YouTube, so songs he adds there come too (the list below is the backup)
  { name: 'Byte voice', alias: ['byte voice', 'bytevoice', 'my playlist', 'mine', 'my songs', 'my music', 'favourites', 'favorites', 'my youtube music'], list: 'PLFlGsmHefYv8',
    fallback: ['N_WZBudJ0PM', '_VojBDwe5W0', 'TYmsXSKkGPw', 'uMrbQxCH9Uc', '3wQiyOmAUOA', 'CmWOpmoQlow', 'N1l7T-Am-qc', 'uNQV2Un3BPE', 'oJI7234BWHI', 'OUOus9lBI98', 'A49m_JV4b_M', 'iQYxjOAAbu4', 'dY0Lwe385S4', 'I2T3shUBQXA', 'oPT5A6AVU0E', 'qNB2IRuOluU', 'LmTqGQ4QgvA', 'Uzz0RdMnbBc', 'kwtwd7L5-hg'] },
  { name: 'My first playlist', alias: ['first playlist', 'old playlist', 'four songs'], videos: ['iYZIUtDAFIw', 'CmWOpmoQlow', '3SqhXiimlrg', 'WBN3Vh_l03I'] },
  { name: 'Latmiyas', alias: ['latmiya', 'latmiyat', 'latmiyas', 'latmeya', 'latmia', 'lutmiya', 'لطميات', 'noha', 'nohas', 'nauha', 'muharram', 'husseini', 'hussaini', 'majlis'], list: 'PLWQysuFdHTO09fzL5OKfwcpWmEWZ6aa4m' },
  { name: 'Latmiyas Muharram 1448', alias: ['new latmiyas', 'latest latmiyas', 'muharram 2026', 'this year latmiyas', '1448'], list: 'PL1h40GIVm4MO1i5oWwRKZNJOfdvUrYe3L' },
  { name: 'Basim Karbalaei', alias: ['basim', 'basem', 'bassem', 'karbalaei', 'karbalai', 'باسم الكربلائي'], list: 'PLF_m-6AWZP46WHabfgwfGljzH6kjJmZKc' },
  { name: 'Anime mix', alias: ['anime', 'anime songs', 'anime music', 'anime openings', 'openings'], videos: ["_6KZI74zKfE", "Y27hMeRCYzA", "5C8yvJUVB-0", "aaZq6SXXNt4", "q-5JeRvotPE", "ROJx29cyQmg", "5zSx8QD-fkA", "iYZIUtDAFIw", "yu0HjPzFYnY", "9aJVr5tTTWk", "v1YojYU5nPQ", "XhIA35OAIw4", "jlwOlzVK5kY", "3SDBTVcBUVs", "Dbzlte_EaWQ", "JY9FLZDicLQ", "-t5--PiJsWo", "pmanD_s7G3U", "4DxL6IKmXx4", "tLQLa6lM3Us", "yGcm81aaTHg", "Jb6Zlg30rgk", "4o6wKKUB4z8", "1a3b7ZpUcn4", "MLfMrBfqCu8", "_JwYgd4zHvU", "4NXIYkwKdt8", "9vx69Pe7Ncs", "Bd9rnGXLNtM", "BXQLrkW33f0", "DXo_xX_Hqro", "8OkpRK2_gVs", "CID-sYQNCew", "r1XE8ON8fos", "goXKlOozyx8", "OBqw818mQ1E", "QV5ZBuNJMx0", "wQUH06QRCi4", "9lnh--ZOPyo", "PbWFpzi8C94"] },
  { name: 'Black Clover', alias: ['black clover', 'asta'], videos: ['_6KZI74zKfE',
    'Y27hMeRCYzA',
    '5C8yvJUVB-0',
    'aaZq6SXXNt4',
    'q-5JeRvotPE',
    'ROJx29cyQmg',
    '5zSx8QD-fkA'] },
  { name: 'My Hero Academia', alias: ['my hero academia', 'my hero', 'hero academia', 'mha', 'boku no hero', 'all might', 'deku'], videos: ['iYZIUtDAFIw',
    'yu0HjPzFYnY',
    '9aJVr5tTTWk',
    'v1YojYU5nPQ',
    'XhIA35OAIw4',
    'jlwOlzVK5kY',
    '3SDBTVcBUVs',
    'Dbzlte_EaWQ',
    'JY9FLZDicLQ',
    '-t5--PiJsWo'] },
  { name: 'Demon Slayer', alias: ['demon slayer', 'kimetsu', 'tanjiro'], videos: ['pmanD_s7G3U',
    '4DxL6IKmXx4',
    'tLQLa6lM3Us',
    'yGcm81aaTHg',
    'Jb6Zlg30rgk',
    '4o6wKKUB4z8',
    '1a3b7ZpUcn4'] },
  { name: 'Fullmetal Alchemist', alias: ['fullmetal', 'full metal', 'alchemist', 'elchemist', 'fma', 'brotherhood', 'edward elric'], videos: ['MLfMrBfqCu8',
    '_JwYgd4zHvU',
    '4NXIYkwKdt8',
    '9vx69Pe7Ncs',
    'Bd9rnGXLNtM',
    'BXQLrkW33f0',
    'DXo_xX_Hqro'] },
  { name: 'Attack on Titan', alias: ['attack on titan', 'aot', 'shingeki', 'titan', 'eren'], videos: ['8OkpRK2_gVs',
    'CID-sYQNCew',
    'r1XE8ON8fos',
    'goXKlOozyx8',
    'OBqw818mQ1E',
    'QV5ZBuNJMx0',
    'wQUH06QRCi4',
    '9lnh--ZOPyo',
    'PbWFpzi8C94'] },
  { name: 'Top anime openings', alias: ['top anime', 'best anime openings', 'more anime'], list: 'PL9nNaQ4CBr3ZlgiJVfRSC5QuoawT6aowR' },
  { name: 'Focus', alias: ['focus', 'focus music', 'study', 'study music', 'concentration', 'concentrate', 'deep focus'], list: 'PLOzlQzU-yr65nTKt7tEbHBnnd0AiGJoqZ' },
  { name: 'Lofi', alias: ['lofi', 'lo-fi', 'lo fi', 'chill', 'chill music', 'relax', 'relaxing'], list: 'PLaOySVN2yqz-vctQWFEm19t7TReq6gMYu' },
  { name: 'Building and working', alias: ['building', 'build', 'building songs', 'work', 'working', 'work music', 'productivity', 'coding', 'making'], list: 'PLfzxR9TEHkQfFPjC1wfveaO1r81gx-6eL' },
  { name: 'Workout', alias: ['workout', 'gym', 'training', 'exercise', 'motivation', 'pump'], list: 'PLTFCM8gfGxuGwVtLFlpSAaewAJ1BKTm6c' },
  { name: 'Nice songs', alias: ['nice songs', 'good songs', 'popular', 'hits', 'best songs', 'top songs', 'pop'], list: 'PLplXQ2cg9B_qrCVd1J_iId5SvP8Kf_BfS' },
  { name: 'Top hits 2026', alias: ['new songs', 'latest songs', 'charts', 'top hits', 'trending', '2026'], list: 'PL3-sRm8xAzY999ARkg8XztLMO-IikrsQw' },
];
try { const all = loadPl(); if (all['My playlist']?.v === 1) { delete all['My playlist']; localStorage.setItem(PL_KEY, JSON.stringify(all)); } } catch { /* storage blocked */ }

/** A playlist link opened as …/bytestein/#playlist=<link>&name=<name> is added (handy for links from a phone). */
export function addFromHash() {
  const m = location.hash.match(/^#playlist=([^&]+)(?:&name=(.+))?$/);
  if (!m) return null;
  const ref = parseLink(decodeURIComponent(m[1]));
  history.replaceState(null, '', location.pathname + location.search);
  if (!ref) return null;
  const name = decodeURIComponent(m[2] || '') || `Playlist ${playlists().length + 1}`;
  addPlaylist(name, ref);
  return name;
}

// ------------------------------------------------------------ what you say
const POLITE = /^(?:please\s+|can you\s+|could you\s+|would you\s+|will you\s+|i want to\s+|i wanna\s+|let'?s\s+)+/i;
const TAIL = /(?:\s+(?:for me|please|now|on youtube|right now))+[.!?]*$/i;

/** Music commands, recognised instantly (no AI round trip). Returns null when it isn't about music. */
export function parse(command) {
  const c = command.trim().replace(/[.!?]+$/, '').replace(POLITE, '').replace(TAIL, '').trim();
  const has = !!current;
  if (/\b(?:add|save|import|make|create|build|give|put together|generate|new)\b.*\bplaylist\b/i.test(c)) return { kind: 'add' };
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
  if (m) return { kind: 'playlist', name: m[1], shuffle: /^shuffle/i.test(c) };
  if (/^(?:shuffle|play|put on)\s+(?:some\s+|my\s+)?(?:music|songs|my playlists?)$/i.test(c)) return { kind: 'playlist', name: '', shuffle: /^shuffle/i.test(c) };
  m = c.match(/^(?:play|put on)\s+(?:me\s+)?(?:the\s+song\s+|the\s+track\s+|a\s+song\s+called\s+|the\s+song\s+called\s+)?(.+)$/i);
  if (m && !/^(?:a game|games?|with|along|it cool|dead)\b/i.test(m[1])) return { kind: 'play', q: m[1].replace(/^some\s+/i, '').replace(/\s+by\s+/i, ' ') || 'music' };
  return null;
}
