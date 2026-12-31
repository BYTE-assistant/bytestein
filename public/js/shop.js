// Shopping lists with real prices. Lebanese shops first: their own online catalogues are read straight from
// the headset (Shopify shops publish their catalogue to browsers), a compact index is kept for a week, and
// every item that goes on a list is checked again on its live product page, so a "verified" price is the
// price on the shop's page right now, with its link. When no shop has a part, BYTESTEIN can give an estimate,
// but it is always labelled as an estimate and never mixed into the verified total.
import { BOARDS_MCU, BATTERIES, fmtOhms, PARTS } from './circuit.js';

export const SHOPS = [
  { host: 'robotpishop.com', name: 'Robot Pi Shop' },
  { host: 'electroslab.com', name: 'ElectroSlab' },
];
const DB = 'bytestein-shop', WEEK = 7 * 86400000;

function idb(mode, fn) {
  return new Promise((res, rej) => {
    const rq = indexedDB.open(DB, 1);
    rq.onupgradeneeded = () => rq.result.createObjectStore('kv');
    rq.onerror = () => rej(rq.error);
    rq.onsuccess = () => { const tx = rq.result.transaction('kv', mode), r = fn(tx.objectStore('kv')); tx.oncomplete = () => res(r?.result); tx.onerror = () => rej(tx.error); };
  });
}
const cents = (v) => Math.round(parseFloat(v) * 100);

async function getJson(url, ms = 30000) {
  const ac = new AbortController(), t = setTimeout(() => ac.abort(), ms);
  try { const r = await fetch(url, { signal: ac.signal }); if (!r.ok) throw new Error(`HTTP ${r.status}`); return await r.json(); } finally { clearTimeout(t); }
}

/** Download one shop's catalogue into a small index: [title, handle, cheapest price in cents, in stock, type]. */
async function fetchShop(shop, progress) {
  const meta = await getJson(`https://${shop.host}/meta.json`).catch(() => ({})); // the shop's own country and currency
  const items = [];
  for (let page = 1; page <= 40; page++) {
    const j = await getJson(`https://${shop.host}/products.json?limit=250&page=${page}`, 45000);
    for (const p of j.products || []) {
      const vs = (p.variants || []).filter((v) => v.price != null), live = vs.filter((v) => v.available);
      const best = (live.length ? live : vs).reduce((a, v) => (!a || cents(v.price) < cents(a.price) ? v : a), null);
      if (best) items.push([p.title, p.handle, cents(best.price), live.length > 0, `${p.product_type || ''} ${(p.tags || []).join(' ')}`.slice(0, 120)]);
    }
    progress?.(shop.name, items.length);
    if ((j.products || []).length < 250) break;
  }
  return { name: meta.name || shop.name, host: shop.host, country: meta.country || '', currency: meta.currency || 'USD', at: Date.now(), items };
}

let memo = null;
/** The catalogues, from the headset's copy when it's under a week old. */
export async function catalogues({ progress, fresh = false } = {}) {
  if (memo && !fresh && Date.now() - memo.at < WEEK) return memo;
  let saved = null; try { saved = await idb('readonly', (s) => s.get('index')); } catch { /* no copy */ }
  const out = { at: Date.now(), shops: [], failed: [] };
  await Promise.all(SHOPS.map(async (shop) => {
    const old = saved?.shops?.find((s) => s.host === shop.host);
    if (old && !fresh && Date.now() - old.at < WEEK) { out.shops.push(old); return; }
    try { out.shops.push(await fetchShop(shop, progress)); } catch (e) { if (old) out.shops.push(old); else out.failed.push(`${shop.name} (${e.message})`); }
  }));
  out.shops.sort((a, b) => SHOPS.findIndex((s) => s.host === a.host) - SHOPS.findIndex((s) => s.host === b.host));
  if (out.shops.length) { try { await idb('readwrite', (s) => s.put(out, 'index')); } catch { /* storage full: use it this time only */ } memo = out; }
  return out;
}

const STOP = new Set(['the', 'a', 'an', 'for', 'with', 'and', 'of', 'to', 'in', 'x', 'pcs', 'pc']);
const words = (s) => String(s).toLowerCase().replace(/ω|ohms?/g, ' ohm ').replace(/[^a-z0-9.]+/g, ' ').split(' ').filter((w) => w && !STOP.has(w));
/** Products that match a search, best first, from all shops. */
export function search(cat, query, n = 8) {
  const q = words(query); if (!q.length) return [];
  const out = [];
  for (const shop of cat.shops) for (const [title, handle, price, inStock, type] of shop.items) {
    const t = words(title), ty = words(type); let score = 0;
    for (const w of q) { if (t.includes(w)) score += 3; else if (t.some((x) => x.startsWith(w) || (w.length > 3 && x.includes(w)))) score += 2; else if (ty.includes(w)) score += 1; }
    if (score < Math.max(3, q.length * 1.4)) continue;
    out.push({ shop: shop.name, host: shop.host, title, handle, price, inStock, all: q.every((w) => t.some((x) => x.startsWith(w))), score: score + (inStock ? 1 : 0) - t.length * 0.05 });
  }
  out.sort((a, b) => b.score - a.score);
  // the best matches from each shop, plus the cheapest products that match every word (clones, value packs)
  const pick = [], take = (c) => { if (c && !pick.includes(c) && pick.length < n) pick.push(c); };
  const per = Math.max(2, Math.floor((n - 3) / Math.max(1, cat.shops.length)));
  for (const shop of cat.shops) out.filter((c) => c.host === shop.host).slice(0, per).forEach(take);
  out.filter((c) => c.all && c.inStock).sort((a, b) => a.price - b.price).slice(0, 3).forEach(take);
  out.forEach(take);
  return pick;
}

/** The product page as the shop shows it now. */
export async function live(host, handle) {
  const j = await getJson(`https://${host}/products/${encodeURIComponent(handle)}.js`, 20000);
  const vs = (j.variants || []).filter((v) => v.price != null), avail = vs.filter((v) => v.available);
  const best = (avail.length ? avail : vs).reduce((a, v) => (!a || v.price < a.price ? v : a), null);
  return { title: j.title, price: best ? best.price : j.price, inStock: !!j.available, url: `https://${host}/products/${handle}`, checked: Date.now() };
}

/** What to buy for the bench on the lab: one line per kind of part, with what to search for. */
export function labParts(ws) {
  const lines = [], add = (part, qty, query, note = '') => { const l = lines.find((x) => x.part === part); if (l) l.qty += qty; else lines.push({ part, qty, query, note }); };
  for (const c of ws.comps) {
    if (BOARDS_MCU[c.type]) add(BOARDS_MCU[c.type].name, 1, BOARDS_MCU[c.type].name.replace(/ R3$/, ''));
    else if (c.type === 'resistor') add(`Resistor ${fmtOhms(c.value)} ¼ W`, 1, 'resistor 1/4 watt', `value ${fmtOhms(c.value)}`);
    else if (c.type === 'led') add(`LED 5 mm ${c.color}`, 1, `led 5mm ${c.color}`);
    else if (c.type === 'button') add('Tactile push button', 1, 'push button tactile');
    else if (c.type === 'pot') add(`Potentiometer ${fmtOhms(c.value)}`, 1, `potentiometer ${fmtOhms(c.value).replace(/ |Ω/g, '')}`);
    else if (c.type === 'diode') add('Diode 1N4007', 1, '1n4007 diode');
    else if (c.type === 'capacitor') add(`Capacitor ${c.value}`, 1, `capacitor ${String(c.value).replace(/µ|u/, 'uf ').replace(/F$/i, '')}`);
    else if (c.type === 'buzzer') add('Active buzzer 5 V', 1, 'active buzzer');
    else if (c.type === 'battery') add(BATTERIES[c.volts]?.name || 'Battery', 1, c.volts === 9 ? '9v battery' : c.volts === 3.7 ? '18650 battery' : 'battery holder aa');
    else if (PARTS[c.type]) { const q = PARTS[c.type].shop?.(c) || PARTS[c.type].name; add(q.replace(/^./, (x) => x.toUpperCase()), 1, q); }
  }
  if (ws.comps.length) add(ws.board === 'half' ? 'Breadboard 400 points' : 'Breadboard 830 points', 1, ws.board === 'half' ? 'breadboard 400' : 'breadboard 830');
  if (ws.wires.length) add('Jumper wires (male–male pack)', 1, 'jumper wires male male', `${ws.wires.length} wires used`);
  return lines;
}

/** Fill the list: for each line, the chosen product per version, checked live. pick(line, candidates) → { budget, balanced, advanced } indexes. */
export async function priceList(lines, cat, pick) {
  const tiers = ['budget', 'balanced', 'advanced'];
  for (const l of lines) l.candidates = search(cat, l.query, 14);
  const choices = await pick(lines); // AI (or cheapest-first) choice among the real candidates only
  await Promise.all(lines.map(async (l, i) => {
    l.tiers = {};
    for (const t of tiers) {
      const k = choices?.[i]?.[t]; const c = Number.isInteger(k) ? l.candidates[k] : null;
      if (!c) continue;
      try { const lv = await live(c.host, c.handle); l.tiers[t] = { shop: c.shop, title: lv.title, unit: lv.price, inStock: lv.inStock, url: lv.url, checked: lv.checked, verified: true }; }
      catch { l.tiers[t] = { shop: c.shop, title: c.title, unit: c.price, inStock: c.inStock, url: `https://${c.host}/products/${c.handle}`, checked: cat.at, verified: false, stale: true }; }
    }
    if (choices?.[i]?.estimate && !Object.keys(l.tiers).length) l.estimate = choices[i].estimate; // [low, high] dollars, labelled as an estimate
  }));
  const totals = {};
  for (const t of tiers) {
    let sum = 0, missing = 0, est = [0, 0];
    for (const l of lines) {
      const c = l.tiers[t] || l.tiers.balanced || l.tiers.budget || l.tiers.advanced;
      if (c) sum += c.unit * l.qty; else if (l.estimate) { est[0] += l.estimate[0] * 100 * l.qty; est[1] += l.estimate[1] * 100 * l.qty; } else missing++;
    }
    totals[t] = { verified: sum, estimate: est, missing };
  }
  return { lines, totals, at: Date.now() };
}

export const usd = (c) => `$${(c / 100).toFixed(2)}`;
