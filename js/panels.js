// The dashboard panels, positioned exactly as in the reference image (coordinates in reference px).
import { Panel, text, roundRectPath, wrap } from './glass.js';
import { icon, messageBubble, batteryGlyph } from './icons.js';
import { state, prefs } from './state.js';
import { weatherIcon } from './today.js';
import { wall, zone, offsetMin } from './time.js';
import { skyNow, sunAltitude } from './globe.js';

export const LAYOUT = {
  header: { x: 475, y: 14, w: 310, h: 58, r: 29 },
  clock: { x: 470, y: 74, w: 320, h: 72 },
  mic: { x: 37, y: 25, w: 303, h: 128, r: 60 },
  passthrough: { x: 917, y: 30, w: 308, h: 112, r: 56 },
  screen: { x: 42, y: 178, w: 341, h: 302, r: 24 },
  location: { x: 872, y: 178, w: 346, h: 252, r: 24 }, // top lined up with the AI usage panel
  messages: { x: 35, y: 515, w: 320, h: 117, r: 30 },
  nav: { x: 409, y: 537, w: 442, h: 85, r: 42 }, // centred on x = 630, like the title, clock and sphere
  battery: { x: 872, y: 466, w: 356, h: 171, r: 24 }, // wide enough to hold the floating headset on its left
  caption: { x: 380, y: 452, w: 500, h: 78 },
  nowplaying: { x: 450, y: 632, w: 360, h: 50, r: 25 }, // under the nav bar, only while music is on
  travel: { x: 370, y: 556, w: 520, h: 86, r: 43 }, // only while you're in a 360° place
  sphere: { cx: 630, cy: 320, r: 122 },
  headset: { cx: 957, cy: 526, w: 132 },
  globe: { cx: 1140, cy: 254, r: 50 }, // top-right of the Location panel, with the sun and moon's circle (1.3 r) inside it
  window: { x: 360, y: 92, w: 540, h: 436, r: 28 },
};

const fmtK = (n) => (n == null ? '?' : n >= 1000 ? (n / 1000).toFixed(n >= 10000 ? 0 : 1) + 'k' : String(n));
const hm = (d) => d.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit', timeZone: zone() });

function fmtDur(sec) {
  const h = Math.floor(sec / 3600), m = Math.floor((sec % 3600) / 60);
  if (h) return `${h}h ${m}m`;
  if (m) return `${m}m`;
  return `${Math.floor(sec)}s`;
}

export function buildDashboard(actions) {
  const P = {};
  const mk = (id, opts) => (P[id] = new Panel({ id, ...LAYOUT[id], ...opts }));

  // ---------------- A. header capsule + live clock ----------------
  mk('header', {
    draw(ctx, T, p) {
      const showLock = state.xr.active || !prefs.followMe;
      // with the lock showing, the name moves a little left so the two never touch
      text(ctx, 'BYTESTEIN', showLock ? 143 : 155, 41, { size: showLock ? 27 : 30, font: 'Michroma', weight: 400, spacing: showLock ? 2.8 : 3.2, color: T.text, align: 'center' });
      // tap BYTESTEIN to lock the dashboard in place (or unlock it); the lock shows which
      p.region('lock', 0, 0, p.w, p.h, () => actions.toggleLock());
      if (showLock) icon(ctx, prefs.followMe ? 'lock-open' : 'lock', 277, 21, 16, prefs.followMe ? T.textFaint : T.text, 2);
    },
  });
  mk('clock', {
    glass: false,
    draw(ctx, T) {
      const now = wall(); // your location's time, whatever zone the headset is set to
      let h = now.getHours();
      const ampm = h >= 12 ? 'PM' : 'AM';
      h = h % 12 || 12;
      const time = `${h}:${String(now.getMinutes()).padStart(2, '0')}`;
      ctx.save();
      ctx.shadowColor = T.name === 'dark' ? 'rgba(0,0,0,0.45)' : 'rgba(255,255,255,0.6)';
      ctx.shadowBlur = 8;
      ctx.font = '600 35px Inter';
      const tw = ctx.measureText(time).width;
      ctx.font = '600 21px Inter';
      const aw = ctx.measureText(ampm).width;
      const x0 = 160 - (tw + 7 + aw) / 2;
      text(ctx, time, x0, 40, { size: 35, weight: 600, color: T.text });
      text(ctx, ampm, x0 + tw + 7, 40, { size: 21, weight: 600, color: T.text });
      const days = ['SUN', 'MON', 'TUE', 'WED', 'THU', 'FRI', 'SAT'];
      const months = ['JAN', 'FEB', 'MAR', 'APR', 'MAY', 'JUN', 'JUL', 'AUG', 'SEP', 'OCT', 'NOV', 'DEC'];
      text(ctx, `${days[now.getDay()]}, ${months[now.getMonth()]} ${now.getDate()}, ${now.getFullYear()}`, 160, 64,
        { size: 16, weight: 500, color: T.textDim, align: 'center', spacing: 0.6 });
      ctx.restore();
    },
  });

  // ---------------- B. microphone ----------------
  mk('mic', {
    draw(ctx, T, p) {
      p.region('mic', 0, 0, p.w, p.h, () => actions.toggleMic());
      ctx.beginPath();
      ctx.arc(63, 64, 37, 0, Math.PI * 2);
      ctx.strokeStyle = T.stroke;
      ctx.lineWidth = 1.4;
      ctx.stroke();
      if (p.hover === 'mic') { ctx.fillStyle = T.hover; ctx.fill(); }
      icon(ctx, 'mic', 46, 46, 34, T.text, 1.9);

      const m = state.mic;
      let label = 'MIC ACTIVE', dot = T.ok;
      if (m.available === false) { label = m.error === 'denied' ? 'MIC BLOCKED' : 'NO MICROPHONE'; dot = T.bad; }
      else if (!m.active) { label = 'TAP TO ENABLE MIC'; dot = T.textFaint; }
      else if (prefs.micMuted) { label = 'MIC MUTED'; dot = T.bad; }
      ctx.beginPath();
      ctx.arc(141, 50, 5.5, 0, Math.PI * 2);
      ctx.fillStyle = dot;
      ctx.shadowColor = dot;
      ctx.shadowBlur = 8;
      ctx.fill();
      ctx.shadowBlur = 0;
      text(ctx, label, 153, 56, { size: 15, weight: 600, color: T.text, spacing: 0.3, maxWidth: 160 });

      // the live sound bars are drawn by the GPU on top of this panel (wave.js), so this canvas only
      // redraws when the label changes
    },
  });

  // ---------------- C. passthrough ----------------
  mk('passthrough', {
    draw(ctx, T, p) {
      const xr = state.xr;
      const on = xr.active && xr.blend !== 'opaque';
      p.region('pt', 0, 0, p.w, p.h, () => actions.togglePassthrough());
      ctx.beginPath();
      ctx.arc(41, 70, 30, 0, Math.PI * 2);
      ctx.strokeStyle = T.stroke;
      ctx.lineWidth = 1.4;
      ctx.stroke();
      if (p.hover === 'pt') { ctx.fillStyle = T.hover; ctx.fill(); }
      icon(ctx, 'eye', 26, 55, 30, T.text, 2);
      text(ctx, 'PASSTHROUGH VIEW', 83, 46, { size: 14.5, weight: 600, color: T.text, maxWidth: 160 });
      // two live status lines, as in the reference (taken from the real XR session)
      let l1, l2;
      if (on) { l1 = 'Real-world camera feed active'; l2 = 'Pass-Through Mode'; }
      else if (xr.active) { l1 = 'Immersive VR (no passthrough)'; l2 = 'Device reports opaque display'; }
      else if (xr.arSupported) { l1 = 'Passthrough available'; l2 = 'Tap to enter Mixed Reality'; }
      else if (xr.arSupported === false) { l1 = 'Passthrough not available'; l2 = ''; }
      else { l1 = 'Checking headset…'; l2 = ''; }
      text(ctx, l1, 83, 68, { size: 13, weight: 500, color: T.textDim, maxWidth: 210 });
      text(ctx, l2, 83, 86, { size: 13, weight: 500, color: T.textDim, maxWidth: 210 });
      const tx = 248, ty = 30, tw = 40, th = 21;
      roundRectPath(ctx, tx, ty, tw, th, th / 2);
      ctx.fillStyle = on ? T.toggleOn : T.track;
      ctx.fill();
      ctx.strokeStyle = T.strokeDim;
      ctx.lineWidth = 1;
      ctx.stroke();
      ctx.beginPath();
      ctx.arc(on ? tx + tw - th / 2 : tx + th / 2, ty + th / 2, th / 2 - 2.5, 0, Math.PI * 2);
      ctx.fillStyle = on ? (T.name === 'dark' ? '#5b5d63' : '#ffffff') : T.knob;
      ctx.fill();
    },
  });

  // ---------------- D. AI usage · temperature · system (frame rate, memory, network) ----------------
  mk('screen', {
    draw(ctx, T, p) {
      const R = 316; // right edge for right-aligned text
      const bar = (y, ratio) => {
        roundRectPath(ctx, 33, y, 283, 5, 2.5); ctx.fillStyle = T.track; ctx.fill();
        roundRectPath(ctx, 33, y, Math.max(5, 283 * Math.max(0, Math.min(1, ratio))), 5, 2.5);
        ctx.fillStyle = ratio < 0.15 ? T.warn : T.fill; ctx.fill();
      };
      // AI usage, as the AI provider reports it
      text(ctx, 'AI USAGE', 33, 50, { size: 15.5, weight: 600, color: T.text, spacing: 0.4 });
      const U = state.usage;
      if (U?.known) {
        text(ctx, U.provider, R, 50, { size: 11.5, weight: 500, color: T.textFaint, align: 'right' });
        let x = 33;
        x += text(ctx, String(U.requestsLeft), x, 75, { size: 17, weight: 700, color: T.text });
        text(ctx, ` of ${U.requestsLimit} requests left today`, x, 75, { size: 13.5, weight: 500, color: T.text });
        bar(84, U.requestsLeft / Math.max(1, U.requestsLimit));
        const reset = U.requestsResetIn ? ` · full again in ${fmtDur(U.requestsResetIn)}` : '';
        text(ctx, `This minute: ${fmtK(U.tokensLeft)} of ${fmtK(U.tokensLimit)} tokens${reset}`, 33, 104, { size: 10.5, color: T.textDim, maxWidth: 283 });
      } else if (U?.counted) {
        // headset-only mode: Gemini doesn't show web pages its own count, so this is what this headset sent today
        text(ctx, U.provider, R, 50, { size: 11.5, weight: 500, color: T.textFaint, align: 'right' });
        let x = 33;
        x += text(ctx, String(U.used), x, 75, { size: 17, weight: 700, color: T.text });
        text(ctx, U.dailyLimit ? ` of ${U.dailyLimit} requests used today` : ' requests today', x, 75, { size: 13.5, weight: 500, color: T.text });
        if (U.dailyLimit) bar(84, Math.max(0, 1 - U.used / U.dailyLimit));
        text(ctx, U.limitedRecently ? 'Limit reached · try again in a minute' : U.note || 'Counted on this headset · free plan limit', 33, 104,
          { size: 10.5, color: U.limitedRecently ? T.warn : T.textDim, maxWidth: 283 });
      } else {
        text(ctx, U?.offline ? 'Server not connected' : 'Shows after the first answer', 33, 76, { size: 13.5, color: T.textDim });
      }

      // temperature where you are (the full forecast is in the Weather app)
      const W = state.weather;
      const wh = p.region('wx-open', 20, 112, p.w - 40, 44, () => actions.openWindow('weather'));
      if (wh) { roundRectPath(ctx, 20, 112, p.w - 40, 44, 12); ctx.fillStyle = T.hover; ctx.fill(); }
      if (W?.current) {
        icon(ctx, weatherIcon(W.current.condition), 31, 121, 26, T.text, 1.8);
        let x = 66;
        x += text(ctx, `${Math.round(W.current.temperature)}°`, x, 143, { size: 21, weight: 600, color: T.text });
        text(ctx, '  ' + W.current.condition, x, 143, { size: 13.5, weight: 500, color: T.text, maxWidth: 140 });
        const d = W.daily?.[0];
        if (d) text(ctx, `H ${Math.round(d.max)}°  L ${Math.round(d.min)}°`, R, 143, { size: 12, color: T.textDim, align: 'right' });
      } else {
        icon(ctx, 'cloud-sun', 31, 121, 26, T.textFaint, 1.8);
        const L = state.location;
        text(ctx, W?.error ? 'Temperature unavailable' : !L || L.error ? 'Temperature needs your location' : 'Loading temperature…', 66, 141, { size: 13.5, color: T.textDim });
      }

      // system: how BYTESTEIN is running on the headset
      text(ctx, 'SYSTEM', 33, 188, { size: 15.5, weight: 600, color: T.text, spacing: 0.4 });
      const S = state.sys || {};
      const row = (y, label, value, ratio, warn) => {
        text(ctx, label, 33, y, { size: 12.5, color: T.textDim });
        text(ctx, value, R, y, { size: 13, weight: 600, color: warn ? T.warn : T.text, align: 'right', maxWidth: 190 });
        if (ratio != null) {
          roundRectPath(ctx, 33, y + 8, 283, 4, 2); ctx.fillStyle = T.track; ctx.fill();
          roundRectPath(ctx, 33, y + 8, Math.max(4, 283 * Math.max(0, Math.min(1, ratio))), 4, 2); ctx.fillStyle = warn ? T.warn : T.fill; ctx.fill();
        }
      };
      const target = S.target || 72;
      row(210, 'Frame rate', S.fps ? `${Math.round(S.fps)} fps` : '…', S.fps ? S.fps / target : 0, S.fps && S.fps < target * 0.8);
      row(240, 'App memory', S.memMB ? `${Math.round(S.memMB)} MB` : 'Not shown by this browser', S.memMB && S.memLimitMB ? S.memMB / S.memLimitMB : null, S.memMB && S.memLimitMB && S.memMB / S.memLimitMB > 0.8);
      const net = !navigator.onLine ? 'Offline' : ['Online', S.net].filter(Boolean).join(' · ');
      row(266, 'Network', net, null, !navigator.onLine);
      row(290, 'Running for', S.upMin != null ? (S.upMin >= 60 ? `${Math.floor(S.upMin / 60)}h ${S.upMin % 60}m` : `${S.upMin} min`) : '…');
    },
  });

  // ---------------- E. location (globe is a real 3D mesh layered on top) ----------------
  mk('location', {
    draw(ctx, T, p) {
      p.region('loc', 0, 0, p.w, p.h, () => actions.showMap()); // tap: the live map zooms in on you
      const L = state.location, ok = L && !L.error, W = 158; // the left column stops before the globe
      text(ctx, 'LOCATION', 20, 34, { size: 16, weight: 600, color: T.text, spacing: 0.3 });
      icon(ctx, 'map-pin', 18, 44, 18, T.text, 2);
      if (!ok) {
        const msg = !prefs.locationEnabled ? 'Location off' : !L ? 'Locating…' : L.error === 'denied' ? 'Permission denied' : 'Location unavailable';
        text(ctx, msg, 42, 58, { size: 14.5, weight: 600, color: T.text, maxWidth: W });
        return;
      }
      // where you are: building or compound, street, neighbourhood and city
      const A = L.address || {};
      const lines = [A.place, A.street, A.area || L.label].filter(Boolean);
      if (!lines.length) lines.push(L.label || 'Finding the address…');
      // a long building or compound name wraps onto a second line instead of being cut off
      ctx.font = '600 14.5px Inter';
      let y = 58;
      if (ctx.measureText(lines[0]).width > W) {
        const two = wrap(ctx, lines[0], W, { size: 13.5, weight: 600 });
        two.slice(0, 2).forEach((l, k) => text(ctx, k === 1 && two.length > 2 ? l + '…' : l, 42, 56 + k * 16, { size: 13.5, weight: 600, color: T.text, maxWidth: W }));
        y = 72;
      } else text(ctx, lines[0], 42, y, { size: 14.5, weight: 600, color: T.text, maxWidth: W });
      lines.slice(1, 3).forEach((l, k) => text(ctx, l, 42, y + 18 + k * 16, { size: 12, color: T.textDim, maxWidth: W }));
      // exact coordinates and how sure the headset is (Quest locates by Wi-Fi)
      const ns = `${Math.abs(L.lat).toFixed(5)}° ${L.lat >= 0 ? 'N' : 'S'}`, ew = `${Math.abs(L.lon).toFixed(5)}° ${L.lon >= 0 ? 'E' : 'W'}`;
      text(ctx, `${ns}, ${ew}`, 20, 128, { size: 11, weight: 500, color: T.text, maxWidth: 180 });
      if (L.accuracy) text(ctx, `LIVE · accurate to ±${L.accuracy < 1000 ? Math.round(L.accuracy) + ' m' : (L.accuracy / 1000).toFixed(0) + ' km'}`, 20, 144, { size: 10, weight: 600, color: T.textFaint, spacing: 0.3 });
      // morning, afternoon, evening or night, with sunrise, sunset and the moon
      ctx.fillStyle = T.strokeDim; ctx.fillRect(18, 162, p.w - 36, 1);
      const now = new Date(), d = dayPart(L, now);
      icon(ctx, d.night ? 'moon' : 'sun', 18, 178, 22, d.night ? T.text : '#f5b83d', 2);
      text(ctx, d.label, 48, 195, { size: 15, weight: 600, color: T.text });
      if (d.rise) text(ctx, `Sunrise ${d.rise}`, p.w - 20, 193, { size: 12, color: T.textDim, align: 'right' });
      text(ctx, `${skyNow(now).phase} tonight`, 48, 220, { size: 11.5, color: T.textFaint, maxWidth: 160 });
      if (d.set) text(ctx, `Sunset ${d.set}`, p.w - 20, 220, { size: 12, color: T.textDim, align: 'right' });
    },
  });

/** "Morning" / "Afternoon" / "Evening" / "Night" where you are, from the sun's height, plus the sunrise and sunset
 *  times from the forecast (wall-clock times at your location, turned into real instants with its offset). */
function dayPart(L, now) {
  const alt = sunAltitude(L.lat, L.lon, now);
  const day0 = state.weather?.daily?.[0], day1 = state.weather?.daily?.[1];
  const t = (s) => { if (!s) return null; const w = new Date(s + 'Z'); return new Date(w.getTime() - offsetMin(w) * 60000); };
  const fmt = (x) => x.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit', timeZone: zone() });
  const rise = t(day0?.sunrise), set = t(day0?.sunset), rise1 = t(day1?.sunrise);
  const today = rise && wall(rise).toDateString() === wall(now).toDateString();
  // after today's sunset, the next sunrise is tomorrow's
  const times = { rise: rise ? fmt(today && set && now > set && rise1 ? rise1 : rise) : '', set: set ? fmt(set) : '' };
  if (alt < -6) return { ...times, night: true, label: 'Night' };
  const noon = rise && set ? new Date((rise.getTime() + set.getTime()) / 2) : null;
  const pm = noon ? now > noon : wall(now).getHours() >= 12;
  if (alt < 0) return { ...times, night: true, label: pm ? 'Evening' : 'Dawn' };
  const label = !pm ? 'Morning' : set && set - now < 75 * 60e3 ? 'Evening' : 'Afternoon';
  return { ...times, night: false, label };
}

  // ---------------- F. today's to-do list (in place of messages) ----------------
  mk('messages', {
    draw(ctx, T, p) {
      const all = state.todos || [], open = all.filter((t) => !t.done);
      // header row opens the full list
      const hh = p.region('todo-open', 0, 0, p.w, 44, () => actions.openWindow('todos'));
      if (hh) { roundRectPath(ctx, 6, 6, p.w - 12, 38, 18); ctx.fillStyle = T.hover; ctx.fill(); }
      icon(ctx, 'list-todo', 24, 13, 24, T.text, 1.9);
      text(ctx, 'TO-DO TODAY', 58, 32, { size: 15, weight: 600, color: T.text, spacing: 0.4 });
      text(ctx, all.length ? (open.length ? `${open.length} left` : 'All done') : '', p.w - 52, 32, { size: 12.5, weight: 500, color: open.length ? T.textDim : T.ok, align: 'right' });
      icon(ctx, 'chevron-right', p.w - 46, 15, 20, T.text, 2);
      if (!all.length) {
        text(ctx, 'Nothing yet. Say:', 24, 70, { size: 13, color: T.textDim });
        text(ctx, '“Byte, add buy milk to my list”', 24, 92, { size: 13, weight: 500, color: T.text, maxWidth: p.w - 40 });
        return;
      }
      // two items; touch one to tick it
      all.slice(0, 2).forEach((t, i) => {
        const y = 50 + i * 30;
        const hov = p.region('todo-' + t.id, 12, y, p.w - 24, 28, () => actions.toggleTodo(t.id));
        if (hov) { roundRectPath(ctx, 12, y, p.w - 24, 28, 14); ctx.fillStyle = T.hover; ctx.fill(); }
        ctx.beginPath(); ctx.arc(32, y + 14, 8, 0, Math.PI * 2);
        ctx.lineWidth = 1.6; ctx.strokeStyle = t.done ? T.ok : T.text; ctx.stroke();
        if (t.done) { ctx.fillStyle = T.ok; ctx.fill(); icon(ctx, 'check', 26, y + 8, 12, '#ffffff', 3); }
        text(ctx, t.text, 50, y + 19, { size: 13.5, weight: 500, color: t.done ? T.textFaint : T.text, maxWidth: p.w - 72 });
        if (t.done) { ctx.fillStyle = T.textFaint; ctx.font = '500 13.5px Inter'; ctx.fillRect(50, y + 14, Math.min(ctx.measureText(t.text).width, p.w - 72), 1.2); }
      });
      if (all.length > 2) text(ctx, `+${all.length - 2} more`, p.w - 24, 108, { size: 10.5, color: T.textFaint, align: 'right' });
    },
  });

  // ---------------- G. navigation ----------------
  const NAV = [
    { id: 'apps', label: 'Apps', icon: 'layout-grid', cx: 71 },
    { id: 'browser', label: 'Browser', icon: 'globe', cx: 171 },
    { id: 'files', label: 'Files', icon: 'folder', cx: 271 },
    { id: 'settings', label: 'Settings', icon: 'settings', cx: 371 },
  ];
  mk('nav', {
    draw(ctx, T, p) {
      for (const n of NAV) {
        const hov = p.region(n.id, n.cx - 46, 6, 92, 73, () => actions.openWindow(n.id));
        const act = state.window === n.id;
        if (hov || act) {
          roundRectPath(ctx, n.cx - 44, 8, 88, 69, 30);
          ctx.fillStyle = act ? T.active : T.hover;
          ctx.fill();
        }
        icon(ctx, n.icon, n.cx - 17, 13, 34, T.text, 1.7); // icon + label centred top to bottom in the 85 px bar
        text(ctx, n.label, n.cx, 70, { size: 14, weight: 500, color: T.text, align: 'center' });
      }
    },
  });

  // ---------------- H. battery ----------------
  mk('battery', {
    draw(ctx, T, p) {
      ctx.translate(p.w - 160, 18); // the battery details sit on the right; the headset floats on the left
      text(ctx, 'BATTERY', 22, 28, { size: 14, weight: 600, color: T.text, spacing: 0.4 });
      const B = state.battery;
      if (!B) { text(ctx, '…', 67, 74, { size: 26, weight: 600, color: T.text }); return; }
      if (B.unsupported) {
        batteryGlyph(ctx, 22, 44, 27, 48, null, T.text, T.fill, false);
        text(ctx, 'N/A', 64, 74, { size: 24, weight: 600, color: T.text });
        text(ctx, 'Not exposed by', 64, 92, { size: 10.5, color: T.textDim });
        text(ctx, 'this browser', 64, 105, { size: 10.5, color: T.textDim });
        return;
      }
      const pct = Math.round(B.level * 100);
      batteryGlyph(ctx, 22, 44, 27, 48, B.level, T.text, pct <= 15 ? T.bad : T.fill, B.charging);
      text(ctx, `${pct}%`, 64, 75, { size: 27, weight: 600, color: T.text });
      // charging, or the time left when the headset reports it (as in the reference), else "Not charging"
      const left = !B.charging && Number.isFinite(B.dischargingTime) && B.dischargingTime > 0 ? `≈ ${fmtDur(B.dischargingTime)}` : '';
      text(ctx, B.charging ? 'Charging' : left || 'Not charging', 64, 96, { size: 13, weight: 600, color: B.charging ? T.ok : T.textDim, maxWidth: 86 });
      roundRectPath(ctx, 22, 110, 96, 5, 2.5);
      ctx.fillStyle = T.track;
      ctx.fill();
      roundRectPath(ctx, 22, 110, Math.max(5, 96 * B.level), 5, 2.5);
      ctx.fillStyle = T.fill;
      ctx.fill();
    },
  });

  // ---------------- now playing (only while music is on) ----------------
  mk('nowplaying', {
    draw(ctx, T, p) {
      const m = state.music;
      if (!m) return;
      p.region('np-open', 0, 0, p.w - 100, p.h, () => actions.openWindow('music'));
      icon(ctx, 'music', 18, 14, 22, T.text, 1.8);
      const sub = m.mode === 'loading' ? 'Finding it…' : m.mode === 'paused' ? 'Paused' : (m.channel || 'Playing');
      text(ctx, m.title, 50, 22, { size: 13.5, weight: 600, color: T.text, maxWidth: p.w - 160 });
      text(ctx, sub, 50, 39, { size: 11, color: T.textDim, maxWidth: p.w - 160 });
      const btn = (id, x, name, fn) => {
        const hov = p.region(id, x, 7, 36, 36, fn);
        if (hov) { ctx.beginPath(); ctx.arc(x + 18, 25, 18, 0, Math.PI * 2); ctx.fillStyle = T.hover; ctx.fill(); }
        icon(ctx, name, x + 8, 15, 20, T.text, 1.9);
      };
      btn('np-play', p.w - 92, m.mode === 'paused' ? 'play' : 'pause', () => actions.music('toggle'));
      btn('np-next', p.w - 52, 'skip-forward', () => actions.music('next'));
    },
  });

  // ---------------- immersive place: where you are, the photo's credit, next view, back home ----------------
  mk('travel', {
    draw(ctx, T, p) {
      const t = state.travel;
      if (!t) return;
      const it = t.items?.[t.index];
      icon(ctx, 'map-pin', 26, 18, 22, T.text, 1.8);
      if (t.mode === 'loading') {
        text(ctx, `Taking you to ${t.place}…`, 58, 36, { size: 16, weight: 600, color: T.text, maxWidth: p.w - 230 });
        text(ctx, 'Finding a real 360° photo', 58, 58, { size: 11.5, color: T.textDim });
      } else if (it) {
        text(ctx, it.name, 58, 34, { size: 16, weight: 600, color: T.text, maxWidth: p.w - 230 });
        text(ctx, `${t.place} · view ${t.index + 1} of ${t.items.length}`, 58, 54, { size: 11.5, color: T.textDim, maxWidth: p.w - 230 });
        text(ctx, `Photo: ${it.artist} · ${it.license} · Wikimedia Commons`, 58, 72, { size: 10, color: T.textFaint, maxWidth: p.w - 230 });
      }
      const btn = (id, x, w, name, label, fn) => {
        const hov = p.region(id, x, 16, w, 54, fn);
        roundRectPath(ctx, x, 16, w, 54, 27); ctx.fillStyle = hov ? T.active : T.hover; ctx.fill();
        icon(ctx, name, x + w / 2 - 10, 22, 20, T.text, 1.9);
        text(ctx, label, x + w / 2, 60, { size: 10.5, weight: 600, color: T.text, align: 'center' });
      };
      if (t.items?.length > 1) btn('tr-next', p.w - 162, 70, 'skip-forward', 'Next view', () => actions.travel('next'));
      btn('tr-home', p.w - 84, 70, 'house', 'Home', () => actions.travel('home'));
    },
  });

  // ---------------- caption under the sphere (no panel; it's the assistant's voice) ----------------
  mk('caption', {
    glass: false,
    draw(ctx, T, p) {
      const msg = state.caption, status = state.status;
      ctx.save();
      ctx.shadowColor = T.name === 'dark' ? 'rgba(0,0,0,0.7)' : 'rgba(255,255,255,0.8)';
      ctx.shadowBlur = 6;
      if (status) text(ctx, status, p.w / 2, 14, { size: 11.5, weight: 600, color: T.textDim, align: 'center', spacing: 1.2 });
      if (msg) {
        ctx.font = '500 15px Inter';
        const lines = [];
        const words = msg.split(/\s+/);
        let line = '';
        for (const w of words) {
          const t = line ? line + ' ' + w : w;
          if (ctx.measureText(t).width > p.w - 20 && line) { lines.push(line); line = w; } else line = t;
        }
        lines.push(line);
        const show = lines.length > 3 ? ['…' + lines.slice(-3)[0], ...lines.slice(-2)] : lines;
        show.forEach((l, i) => text(ctx, l, p.w / 2, 36 + i * 19, { size: 15, weight: state.captionRole === 'user' ? 400 : 500,
          color: state.captionRole === 'user' ? T.textDim : T.text, align: 'center' }));
      }
      ctx.restore();
    },
  });

  return P;
}
