// Your hologram projects (landmarks you looked at, ideas you described), kept on this headset.
// Every change is saved straight away; each project keeps its history of what you asked for.
const KEY = 'bytestein.projects';
const load = () => { try { return JSON.parse(localStorage.getItem(KEY) || '{}'); } catch { return {}; } };
const store = (all) => { try { localStorage.setItem(KEY, JSON.stringify(all)); } catch { /* storage full or blocked */ } };
const listeners = new Set();
export const onChange = (fn) => listeners.add(fn);
const changed = () => listeners.forEach((fn) => fn());

export function save(spec) {
  const all = load();
  if (!spec.id) spec.id = 'p' + Date.now().toString(36) + Math.random().toString(36).slice(2, 5);
  const now = Date.now();
  all[spec.id] = { ...spec, created: all[spec.id]?.created || spec.created || now, updated: now };
  store(all); changed();
  return spec.id;
}
export const list = () => Object.values(load()).sort((a, b) => b.updated - a.updated);
export const get = (id) => load()[id] || null;
export function remove(id) { const all = load(); delete all[id]; store(all); changed(); }
/** "my Burj Khalifa project", "the garden idea" → the closest project by name. */
export function find(name) {
  const n = String(name || '').toLowerCase().replace(/\b(my|the|project|idea|hologram|model|please|open|show)\b/g, ' ').replace(/\s+/g, ' ').trim();
  if (!n) return list()[0] || null;
  const all = list();
  return all.find((p) => p.name.toLowerCase() === n) || all.find((p) => p.name.toLowerCase().includes(n) || n.includes(p.name.toLowerCase()))
    || all.find((p) => n.split(' ').filter((w) => w.length > 3).some((w) => p.name.toLowerCase().includes(w))) || null;
}
