// Data for the "today" panel: AI usage left, local weather. Prayer times are calculated on the headset (prayer.js).
import { state, set, on } from './state.js';
import { get } from './api.js';

const WMO = {
  0: 'Clear', 1: 'Mainly clear', 2: 'Partly cloudy', 3: 'Overcast', 45: 'Fog', 48: 'Fog', 51: 'Light drizzle', 53: 'Drizzle',
  55: 'Heavy drizzle', 61: 'Light rain', 63: 'Rain', 65: 'Heavy rain', 66: 'Freezing rain', 67: 'Freezing rain', 71: 'Light snow',
  73: 'Snow', 75: 'Heavy snow', 77: 'Snow grains', 80: 'Rain showers', 81: 'Rain showers', 82: 'Violent showers', 85: 'Snow showers',
  86: 'Snow showers', 95: 'Thunderstorm', 96: 'Thunderstorm', 99: 'Thunderstorm',
};

export function weatherIcon(condition = '') {
  const c = condition.toLowerCase();
  if (c.includes('thunder')) return 'cloud-lightning';
  if (c.includes('snow')) return 'cloud-snow';
  if (c.includes('drizzle')) return 'cloud-drizzle';
  if (c.includes('rain') || c.includes('shower')) return 'cloud-rain';
  if (c.includes('fog')) return 'cloud-fog';
  if (c.includes('overcast')) return 'cloud';
  if (c.includes('partly') || c.includes('mainly')) return 'cloud-sun';
  if (c.includes('clear')) return 'sun';
  return 'cloud-sun';
}

// Straight from Open-Meteo (free, no key): now, the next 24 hours and 7 days.
async function direct(lat, lon) {
  const u = `https://api.open-meteo.com/v1/forecast?latitude=${lat.toFixed(3)}&longitude=${lon.toFixed(3)}`
    + '&current=temperature_2m,apparent_temperature,relative_humidity_2m,wind_speed_10m,weather_code,is_day'
    + '&hourly=temperature_2m,weather_code,precipitation_probability,is_day&forecast_hours=25'
    + '&daily=weather_code,temperature_2m_max,temperature_2m_min,precipitation_probability_max,sunrise,sunset&timezone=auto&forecast_days=7';
  const r = await fetch(u);
  if (!r.ok) throw new Error('weather ' + r.status);
  const j = await r.json();
  const c = j.current;
  return {
    source: 'Open-Meteo',
    current: { temperature: c.temperature_2m, feels: c.apparent_temperature, humidity: c.relative_humidity_2m, wind: c.wind_speed_10m,
      code: c.weather_code, isDay: c.is_day, condition: WMO[c.weather_code] || 'Unknown' },
    hourly: j.hourly.time.map((t, i) => ({ time: t, temp: j.hourly.temperature_2m[i], code: j.hourly.weather_code[i], rain: j.hourly.precipitation_probability?.[i], isDay: j.hourly.is_day[i] })).slice(1),
    daily: j.daily.time.map((t, i) => ({ date: t, max: j.daily.temperature_2m_max[i], min: j.daily.temperature_2m_min[i], code: j.daily.weather_code[i],
      condition: WMO[j.daily.weather_code[i]] || 'Unknown', rain: j.daily.precipitation_probability_max?.[i], sunrise: j.daily.sunrise[i], sunset: j.daily.sunset[i] })),
  };
}
export const conditionOf = (code) => WMO[code] || 'Unknown';

export function initToday() {
  const usage = async () => {
    if (state.sleep && state.usage) return;
    try { set({ usage: await get('/api/usage') }); } catch { set({ usage: { known: false, offline: true } }); }
  };
  usage();
  setInterval(usage, 20000);
  on('assistant', (a) => { if (a === 'speaking' || a === 'listening') usage(); }); // refresh right after each answer

  let key = '', at = 0, busy = false;
  const weather = async () => {
    const L = state.location;
    if (!L || L.error || busy) return;
    const k = `${L.lat.toFixed(1)},${L.lon.toFixed(1)}`;
    if (k === key && Date.now() - at < 10 * 60e3) return;
    key = k; at = Date.now(); busy = true;
    try {
      let w;
      try { w = await direct(L.lat, L.lon); } catch { w = await get(`/api/weather?lat=${L.lat.toFixed(3)}&lon=${L.lon.toFixed(3)}`); }
      set({ weather: w });
    } catch {
      if (!state.weather) set({ weather: { error: true } });
      at = Date.now() - 13 * 60e3; // try again in about 2 minutes
    } finally { busy = false; }
  };
  on('location', weather);
  setInterval(weather, 60000);
}
