import { wall } from './time.js';
// Shia (Ja'fari) prayer times, calculated on the headset from the live location and today's date.
// Method: Shia Ithna-Ashari, Leva Institute, Qom: Fajr at the sun 16° below the horizon, Maghrib at 4° below,
// Isha at 14° below; midnight is halfway between sunset and the next Fajr.
// Standard solar formulas (sun declination and equation of time from the day's Julian date).

const rad = (d) => (d * Math.PI) / 180, deg = (r) => (r * 180) / Math.PI;
const fix = (a, b) => { a = a - b * Math.floor(a / b); return a < 0 ? a + b : a; };

function sun(jd) {
  const D = jd - 2451545.0;
  const g = fix(357.529 + 0.98560028 * D, 360);
  const q = fix(280.459 + 0.98564736 * D, 360);
  const L = fix(q + 1.915 * Math.sin(rad(g)) + 0.02 * Math.sin(rad(2 * g)), 360);
  const e = 23.439 - 0.00000036 * D;
  const RA = fix(deg(Math.atan2(Math.cos(rad(e)) * Math.sin(rad(L)), Math.cos(rad(L)))) / 15, 24);
  return { decl: deg(Math.asin(Math.sin(rad(e)) * Math.sin(rad(L)))), eqt: q / 15 - RA };
}

/** Times as Date objects for the local calendar day containing `date`. */
export function prayerTimes(lat, lon, date = new Date(), { fajr = 16, maghrib = 4, isha = 14 } = {}) {
  const w = wall(date), y = w.getFullYear(), m = w.getMonth(), d = w.getDate(); // the calendar day where you are
  const utcMidnight = Date.UTC(y, m, d); // the calculation runs in UTC hours, then becomes real instants
  const jd0 = utcMidnight / 86400000 + 2440587.5;
  const at = (h) => new Date(utcMidnight + h * 3600000);

  // refine each time with the sun's position at (approximately) that moment
  const noonAt = (h) => 12 - sun(jd0 + h / 24).eqt - lon / 15;
  const hourAngle = (angle, h) => {
    const { decl } = sun(jd0 + h / 24);
    const v = (-Math.sin(rad(angle)) - Math.sin(rad(decl)) * Math.sin(rad(lat))) / (Math.cos(rad(decl)) * Math.cos(rad(lat)));
    return v < -1 || v > 1 ? NaN : deg(Math.acos(v)) / 15;
  };
  const asrAngle = (h) => {
    const { decl } = sun(jd0 + h / 24);
    return -deg(Math.atan(1 / (1 + Math.tan(rad(Math.abs(lat - decl)))))); // shadow = object length + noon shadow
  };
  const solve = (guess, fn) => { let t = guess; for (let i = 0; i < 3; i++) t = fn(t); return t; };

  const dhuhr = solve(12 - lon / 15, (t) => noonAt(t));
  const before = (angle, g) => solve(g, (t) => noonAt(t) - hourAngle(angle, t));
  const after = (angle, g) => solve(g, (t) => noonAt(t) + hourAngle(angle, t));
  const t = {
    fajr: before(fajr, dhuhr - 7),
    sunrise: before(0.833, dhuhr - 6),
    dhuhr,
    asr: solve(dhuhr + 3, (x) => noonAt(x) + hourAngle(asrAngle(x), x)),
    sunset: after(0.833, dhuhr + 6),
    maghrib: after(maghrib, dhuhr + 6),
    isha: after(isha, dhuhr + 7),
  };
  // next day's Fajr is within a minute of today's, so midnight = halfway from sunset to (today's Fajr + 24 h)
  t.midnight = (t.sunset + 24 + t.fajr) / 2;
  const out = {};
  for (const [k, h] of Object.entries(t)) out[k] = Number.isFinite(h) ? at(h) : null;
  return out;
}

export const PRAYER_ROWS = [
  ['fajr', 'Fajr'], ['sunrise', 'Sunrise'], ['dhuhr', 'Dhuhr'],
  ['sunset', 'Sunset'], ['maghrib', 'Maghrib'], ['midnight', 'Midnight'],
];

/** The next prayer time (or tomorrow's Fajr) from `now`. */
export function nextPrayer(lat, lon, now = new Date()) {
  const today = prayerTimes(lat, lon, now);
  for (const [k, name] of PRAYER_ROWS) if (k !== 'sunrise' && k !== 'sunset' && today[k] && today[k] > now) return { key: k, name, time: today[k] };
  const tomorrow = prayerTimes(lat, lon, new Date(now.getTime() + 86400000));
  return { key: 'fajr', name: 'Fajr', time: tomorrow.fajr, tomorrow: true };
}
