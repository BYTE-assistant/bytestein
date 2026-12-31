// The hologram Earth's knowledge: countries (borders and names, Natural Earth, public domain), the world's big cities
// and every capital (GeoNames, CC BY 4.0), and the pictures wrapped round it: the holographic map with borders, names
// and a coordinate grid, and today's real satellite picture of the clouds (NASA GIBS, free and open).
import * as THREE from 'three';

let DATA = null;
/** { countries: [{ n, id, c:[lon,lat], b:[w,s,e,n], a, r:[[x,y,x,y…]…], cc, capital }], cities: [[name, cc, lon, lat, pop, capital]] } */
export async function geo() {
  if (DATA) return DATA;
  const [countries, cities] = await Promise.all([fetch('vendor/geo/countries.json').then((r) => r.json()), fetch('vendor/geo/cities.json').then((r) => r.json())]);
  // which country each capital is in, so every country knows its capital and its two-letter code
  for (const city of cities) if (city[5]) { const k = countryAtIn(countries, city[3], city[2]); if (k && !k.capital) { k.capital = city[0]; k.cc = city[1]; } }
  for (const k of countries) if (!k.cc) { const any = cities.find((c) => countryAtIn([k], c[3], c[2])); if (any) k.cc = any[1]; }
  DATA = { countries, cities };
  return DATA;
}

function inRings(rings, lat, lon) {
  let inside = false;
  for (const r of rings) for (let i = 0, j = r.length - 2; i < r.length; j = i, i += 2) {
    const xi = r[i], yi = r[i + 1], xj = r[j], yj = r[j + 1];
    if ((yi > lat) !== (yj > lat) && lon < ((xj - xi) * (lat - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}
function countryAtIn(list, lat, lon) {
  for (const k of list) { const [w, s, e, n] = k.b; if (lat >= s - 0.1 && lat <= n + 0.1 && lon >= w - 0.1 && lon <= e + 0.1 && inRings(k.r, lat, lon)) return k; }
  for (const k of list) if (inRings(k.r, lat, lon)) return k; // islands outside the main part's box
  return null;
}
export const countryAt = (lat, lon) => (DATA ? countryAtIn(DATA.countries, lat, lon) : null);

const regionName = (() => { try { const d = new Intl.DisplayNames(['en'], { type: 'region' }); return (cc) => { try { return d.of(cc); } catch { return cc; } }; } catch { return (cc) => cc; } })();
export const countryName = (cc) => regionName(cc);

const norm = (s) => String(s || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/^the\s+/, '').replace(/[^a-z0-9 ]/g, ' ').replace(/\s+/g, ' ').trim();
const ALIAS = { usa: 'united states of america', us: 'united states of america', america: 'united states of america', 'united states': 'united states of america', uk: 'united kingdom', britain: 'united kingdom',
  england: 'united kingdom', 'great britain': 'united kingdom', uae: 'united arab emirates', emirates: 'united arab emirates', russia: 'russia', 'south korea': 'south korea', korea: 'south korea',
  'north korea': 'north korea', holland: 'netherlands', 'czech republic': 'czechia', 'ivory coast': "cote d ivoire", congo: 'dem rep congo', drc: 'dem rep congo', 'bosnia': 'bosnia and herz',
  'dominican republic': 'dominican rep', 'central african republic': 'central african rep', 'south sudan': 's sudan', 'western sahara': 'w sahara' };
const CITY_ALIAS = { nyc: 'new york city', 'new york': 'new york city', la: 'los angeles', 'mecca': 'mecca', makkah: 'mecca', 'najaf': 'najaf', karbala: 'karbala', 'sf': 'san francisco', 'bombay': 'mumbai', peking: 'beijing', 'saint petersburg': 'saint petersburg', 'st petersburg': 'saint petersburg' };

/** A country or city by name: { type: 'country', k } or { type: 'city', city, k }. */
export function findPlace(name) {
  if (!DATA) return null;
  let q = norm(name); if (!q) return null;
  const kq = ALIAS[q] || q;
  const k = DATA.countries.find((c) => norm(c.n) === kq) || DATA.countries.find((c) => c.cc && norm(countryName(c.cc)) === kq);
  if (k) return { type: 'country', k };
  q = CITY_ALIAS[q] || q;
  const city = DATA.cities.find((c) => norm(c[0]) === q) || (q.length > 3 && DATA.cities.find((c) => norm(c[0]).startsWith(q + ' ')));
  if (city) return { type: 'city', city, k: countryAt(city[3], city[2]) };
  const k2 = q.length > 3 && DATA.countries.find((c) => norm(c.n).startsWith(q));
  return k2 ? { type: 'country', k: k2 } : null;
}

/**
 * The holographic map of the Earth: a dark sea, silver land, every border, country names sized to the country,
 * capitals and big cities with their names, and a coordinate grid with its degrees. Two-tone (white on dark) so the
 * hologram's colour can tint it.
 */
export async function mapTexture({ W = 4096 } = {}) {
  const { countries, cities } = await geo();
  const H = W / 2, c = document.createElement('canvas'); c.width = W; c.height = H;
  const g = c.getContext('2d');
  const X = (lon) => ((lon + 180) / 360) * W, Y = (lat) => ((90 - lat) / 180) * H, s = W / 4096;
  g.fillStyle = '#06121c'; g.fillRect(0, 0, W, H);
  // grid with degrees
  g.strokeStyle = 'rgba(160,220,240,0.16)'; g.lineWidth = 1.2 * s; g.fillStyle = 'rgba(170,225,245,0.5)'; g.font = `${13 * s}px Inter, system-ui, sans-serif`;
  for (let lon = -180; lon < 180; lon += 15) { g.beginPath(); g.moveTo(X(lon), 0); g.lineTo(X(lon), H); g.stroke(); if (lon % 30 === 0) g.fillText(`${Math.abs(lon)}°${lon < 0 ? 'W' : lon > 0 ? 'E' : ''}`, X(lon) + 4 * s, Y(0) - 6 * s); }
  for (let lat = -75; lat <= 75; lat += 15) { g.beginPath(); g.moveTo(0, Y(lat)); g.lineTo(W, Y(lat)); g.stroke(); if (lat % 30 === 0 && lat) g.fillText(`${Math.abs(lat)}°${lat < 0 ? 'S' : 'N'}`, X(0) + 4 * s, Y(lat) - 4 * s); }
  g.strokeStyle = 'rgba(160,220,240,0.32)'; g.beginPath(); g.moveTo(0, Y(0)); g.lineTo(W, Y(0)); g.stroke(); // the equator
  const path = (r) => { g.moveTo(X(r[0]), Y(r[1])); for (let i = 2; i < r.length; i += 2) { if (Math.abs(r[i] - r[i - 2]) > 180) g.moveTo(X(r[i]), Y(r[i + 1])); else g.lineTo(X(r[i]), Y(r[i + 1])); } };
  // land: a soft glow along the coasts, then silver land with a fine dot screen
  g.strokeStyle = 'rgba(120,210,240,0.35)'; g.lineWidth = 7 * s; g.lineJoin = 'round';
  for (const k of countries) { g.beginPath(); k.r.forEach(path); g.stroke(); }
  g.fillStyle = '#9fb3bf';
  for (const k of countries) { g.beginPath(); k.r.forEach(path); g.fill('evenodd'); }
  // borders
  g.strokeStyle = 'rgba(245,252,255,0.9)'; g.lineWidth = 1.1 * s;
  for (const k of countries) { g.beginPath(); k.r.forEach(path); g.stroke(); }
  // country names, sized by the country
  g.textAlign = 'center'; g.textBaseline = 'middle';
  for (const k of countries) {
    if (k.a < 1.2) continue;
    const size = Math.max(9, Math.min(30, 4.2 * Math.sqrt(k.a))) * s;
    g.font = `500 ${size}px Inter, system-ui, sans-serif`;
    g.fillStyle = 'rgba(12,34,48,0.78)';
    const name = k.n.toUpperCase().replace(/\./g, '');
    g.fillText(name, X(k.c[0]), Y(k.c[1]));
  }
  // cities: capitals and the biggest ones, with names
  for (const [name, , lon, lat, pop, cap] of cities) {
    if (!cap && pop < 2500000) continue;
    const x = X(lon), y = Y(lat), r = (cap ? 3.2 : 2.4) * s;
    g.fillStyle = cap ? '#ffffff' : '#e6f6fc'; g.beginPath(); g.arc(x, y, r, 0, Math.PI * 2); g.fill();
    if (cap) { g.strokeStyle = '#06121c'; g.lineWidth = 1.2 * s; g.stroke(); }
    g.font = `${cap ? 600 : 500} ${(cap ? 11 : 10) * s}px Inter, system-ui, sans-serif`; g.textAlign = 'left';
    g.lineWidth = 3 * s; g.strokeStyle = 'rgba(6,18,28,0.85)'; g.strokeText(name, x + 5 * s, y); g.fillStyle = '#f2fbff'; g.fillText(name, x + 5 * s, y);
    g.textAlign = 'center';
  }
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 8;
  return t;
}

/** Points on land (lat, lon pairs) for the Earth's dots. */
export async function landDots(n = 22000) {
  const { countries } = await geo();
  const W = 1024, H = 512, c = document.createElement('canvas'); c.width = W; c.height = H;
  const g = c.getContext('2d', { willReadFrequently: true });
  g.fillStyle = '#fff';
  for (const k of countries) { g.beginPath(); for (const r of k.r) { g.moveTo((r[0] + 180) / 360 * W, (90 - r[1]) / 180 * H); for (let i = 2; i < r.length; i += 2) g.lineTo((r[i] + 180) / 360 * W, (90 - r[i + 1]) / 180 * H); } g.fill('evenodd'); }
  const px = g.getImageData(0, 0, W, H).data, out = [];
  for (let tries = 0; out.length < n * 2 && tries < n * 12; tries++) {
    const lat = Math.asin(Math.random() * 2 - 1) * 180 / Math.PI, lon = Math.random() * 360 - 180; // even over the sphere
    const x = Math.min(W - 1, ((lon + 180) / 360 * W) | 0), y = Math.min(H - 1, ((90 - lat) / 180 * H) | 0);
    if (px[(y * W + x) * 4] > 128) out.push(lat, lon);
  }
  return out;
}

/**
 * Today's clouds from NASA's satellites (the latest daily picture; a day can still be filling in, so it falls back a
 * day): the picture becomes a layer of white with the clouds solid and the clear sky see-through. Null if it can't load.
 */
export async function cloudTexture() {
  // yesterday's is complete; today's is still filling in. Satellites come and go, so try several.
  const tries = [1, 0, 2].flatMap((back) => ['VIIRS_NOAA20', 'VIIRS_NOAA21', 'VIIRS_SNPP', 'MODIS_Aqua'].map((sat) => [back, sat]));
  for (const [back, sat] of tries) {
    const d = new Date(Date.now() - back * 864e5).toISOString().slice(0, 10);
    const url = `https://gibs.earthdata.nasa.gov/wms/epsg4326/best/wms.cgi?SERVICE=WMS&REQUEST=GetMap&VERSION=1.3.0&LAYERS=${sat}_CorrectedReflectance_TrueColor&CRS=EPSG:4326&BBOX=-90,-180,90,180&WIDTH=2048&HEIGHT=1024&FORMAT=image/jpeg&TIME=${d}`;
    try {
      const img = await new Promise((ok, no) => { const i = new Image(); i.crossOrigin = 'anonymous'; i.onload = () => ok(i); i.onerror = no; i.src = url; setTimeout(no, 30000); });
      const c = document.createElement('canvas'); c.width = 2048; c.height = 1024;
      const g = c.getContext('2d', { willReadFrequently: true }); g.drawImage(img, 0, 0);
      const im = g.getImageData(0, 0, 2048, 1024), p = im.data;
      let black = 0;
      for (let i = 0; i < p.length; i += 4) {
        const r = p[i], gg = p[i + 1], b = p[i + 2], lum = 0.3 * r + 0.55 * gg + 0.15 * b, sat = Math.max(r, gg, b) - Math.min(r, gg, b);
        if (lum < 8) black++;
        const a = Math.max(0, Math.min(1, (lum - 175) / 55)) * Math.max(0, Math.min(1, 1 - (sat - 12) / 22)); // bright and grey = cloud (sand is bright but yellow)
        p[i] = p[i + 1] = p[i + 2] = 255; p[i + 3] = a * 235;
      }
      if (black > p.length / 4 * 0.45) continue; // too much missing (the polar night is always dark)
      g.putImageData(im, 0, 0);
      const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; t.userData = { date: d, sat };
      return t;
    } catch { /* try the day before */ }
  }
  return null;
}

/** Weather, local time and daylight at a place, from Open-Meteo (free, no key). */
export async function placeInfo(lat, lon) {
  const r = await fetch(`https://api.open-meteo.com/v1/forecast?latitude=${lat}&longitude=${lon}&current=temperature_2m,weather_code,cloud_cover,is_day,wind_speed_10m&timezone=auto`);
  if (!r.ok) throw new Error('weather ' + r.status);
  const j = await r.json(), cur = j.current || {};
  const local = new Date(Date.now() + (j.utc_offset_seconds || 0) * 1000);
  const hh = local.getUTCHours(), mm = String(local.getUTCMinutes()).padStart(2, '0');
  return { temp: cur.temperature_2m, code: cur.weather_code, cloud: cur.cloud_cover, day: !!cur.is_day, wind: cur.wind_speed_10m, tz: j.timezone_abbreviation || j.timezone,
    time: `${((hh + 11) % 12) + 1}:${mm} ${hh < 12 ? 'AM' : 'PM'}` };
}
export const WEATHER = { 0: 'Clear', 1: 'Mostly clear', 2: 'Partly cloudy', 3: 'Overcast', 45: 'Fog', 48: 'Fog', 51: 'Drizzle', 53: 'Drizzle', 55: 'Drizzle', 61: 'Rain', 63: 'Rain', 65: 'Heavy rain',
  71: 'Snow', 73: 'Snow', 75: 'Heavy snow', 80: 'Showers', 81: 'Showers', 82: 'Heavy showers', 95: 'Thunderstorm', 96: 'Thunderstorm', 99: 'Thunderstorm' };
