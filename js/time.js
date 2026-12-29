// The clock follows the time zone of where you are, not the headset's own setting (which can be wrong).
// The zone comes from your location (Open-Meteo looks it up from latitude and longitude) and is remembered.
const KEY = 'bytestein.tz';
let tz = null;
try { tz = localStorage.getItem(KEY) || null; } catch { /* storage blocked */ }
let fmt = null;

export const zone = () => tz || undefined;

export function setZone(z) {
  if (!z || z === tz) return false;
  try { new Intl.DateTimeFormat('en', { timeZone: z }); } catch { return false; } // not a zone this browser knows
  tz = z; fmt = null;
  try { localStorage.setItem(KEY, z); } catch { /* storage blocked */ }
  return true;
}

/** Minutes ahead of UTC at your location (falls back to the headset's own setting). */
export function offsetMin(d = new Date()) {
  if (!tz) return -d.getTimezoneOffset();
  fmt ??= new Intl.DateTimeFormat('en-US', { timeZone: tz, hourCycle: 'h23', year: 'numeric', month: 'numeric', day: 'numeric', hour: 'numeric', minute: 'numeric' });
  const p = Object.fromEntries(fmt.formatToParts(d).map((x) => [x.type, x.value]));
  const asUtc = Date.UTC(+p.year, +p.month - 1, +p.day, +p.hour % 24, +p.minute);
  return Math.round((asUtc - Math.floor(d.getTime() / 60000) * 60000) / 60000);
}

/** A Date whose getHours(), getDate() etc. read as the wall-clock time at your location. Only for reading fields. */
export function wall(d = new Date()) { return new Date(d.getTime() + (offsetMin(d) + d.getTimezoneOffset()) * 60000); }
