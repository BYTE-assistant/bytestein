// Timers, like on a phone: "set a timer for 10 minutes", "how long is left?", "cancel the timer".
// Kept in this browser, so a timer still rings after a reload.
const KEY = 'bytestein.timers';
const load = () => { try { return JSON.parse(localStorage.getItem(KEY) || '[]'); } catch { return []; } };
const save = (t) => { try { localStorage.setItem(KEY, JSON.stringify(t)); } catch { /* storage blocked */ } };

export function add(seconds, label = '') {
  const t = { id: Math.random().toString(36).slice(2, 8), end: Date.now() + seconds * 1000, seconds, label: String(label || '').slice(0, 40) };
  save([...load(), t]);
  return t;
}
export const all = () => load().sort((a, b) => a.end - b.end);
export function cancel(label) {
  const t = load();
  if (!t.length) return 0;
  const keep = label ? t.filter((x) => !x.label.toLowerCase().includes(String(label).toLowerCase())) : [];
  save(keep);
  return t.length - keep.length;
}
export function cancelId(id) { save(load().filter((x) => x.id !== id)); }
/** Timers that just finished (each is returned once). */
export function due(now = Date.now()) {
  const t = load(), done = t.filter((x) => x.end <= now);
  if (done.length) save(t.filter((x) => x.end > now));
  return done;
}
/** "5 minutes", "1 hour 20 minutes", "30 seconds" */
export function spoken(sec) {
  sec = Math.max(0, Math.round(sec));
  const h = Math.floor(sec / 3600), m = Math.floor((sec % 3600) / 60), s = sec % 60;
  const part = (n, w) => (n ? `${n} ${w}${n === 1 ? '' : 's'}` : '');
  return [part(h, 'hour'), part(m, 'minute'), h ? '' : part(s, 'second')].filter(Boolean).join(' ') || '0 seconds';
}
const NUM = { a: 1, an: 1, one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10, eleven: 11, twelve: 12, fifteen: 15, twenty: 20, thirty: 30, forty: 40, 'forty five': 45, fifty: 50, sixty: 60, ninety: 90, half: 0.5 };
/** "set a timer for 10 minutes for the pasta" → { seconds: 600, label: 'pasta' } */
export function parse(text) {
  const c = text.toLowerCase().replace(/[.!?]+$/, '');
  if (/\b(cancel|stop|delete|remove|clear)\b.*\btimers?\b/.test(c)) return { kind: 'cancel', label: ((c.match(/\bfor (?:the )?(.+)$/) || c.match(/\b(?:the|my) (.+?) timer\b/) || [])[1] || '').replace(/^(all|every|all the|all my|timers?)$/, '') };
  if (/\b(how (long|much time)|time left|remaining)\b/.test(c) && /\btimer|left|remaining\b/.test(c)) return { kind: 'left' };
  if (!/\b(timer|countdown|count down|remind me in|wake me in|alarm in)\b/.test(c)) return null;
  let sec = 0, hit = false;
  const re = /(\d+(?:\.\d+)?|an?|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|fifteen|twenty|thirty|forty five|forty|fifty|sixty|ninety|half)\s*(?:an?\s+)?(hours?|hrs?|minutes?|mins?|seconds?|secs?)\b/g;
  for (const m of c.matchAll(re)) {
    const n = NUM[m[1]] ?? parseFloat(m[1]); hit = true;
    sec += n * (/^h/.test(m[2]) ? 3600 : /^m/.test(m[2]) ? 60 : 1);
  }
  if (/\band a half\b/.test(c) && hit) sec += /hour/.test(c) ? 1800 : /minute/.test(c) ? 30 : 0;
  if (!hit || sec <= 0) return { kind: 'ask' };
  const label = ((c.match(/\b(?:for|called|named)\s+(?:the\s+|my\s+)?([a-z][a-z ]{1,30})$/) || [])[1] || '').replace(/^\d.*$/, '');
  return { kind: 'set', seconds: Math.round(sec), label: /^(an?|one|two|\d)/.test(label) ? '' : label };
}
