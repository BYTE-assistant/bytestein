// Authenticated API client. The pairing key is kept on the headset and sent as a header (never in URLs).
import { localApi } from './local.js';
const KEY = 'bytestein.key';
let local = false; // headset-only mode: the headset does the server's work itself (local.js)
export function setLocalMode(v) { local = v; }
export const isLocal = () => local;

export function getKey() { return localStorage.getItem(KEY) || ''; }
export function setKey(k) { localStorage.setItem(KEY, k); }

export class ApiError extends Error {
  constructor(status, body) { super(body?.detail || body?.error || `HTTP ${status}`); this.status = status; this.body = body; }
}

export async function api(path, { method = 'GET', body, form, signal, raw = false } = {}) {
  if (local) {
    try { return await localApi(path, { method, body, form, raw }); }
    catch (e) { throw new ApiError(e.status || 500, e.body || { detail: e.message }); }
  }
  const headers = { 'X-Bytestein-Key': getKey() };
  let payload;
  if (form) payload = form;
  else if (body !== undefined) { headers['Content-Type'] = 'application/json'; payload = JSON.stringify(body); }
  // relative to the page, so BYTESTEIN also works from a sub-folder (e.g. a GitHub Pages preview)
  const res = await fetch(path.replace(/^\//, ''), { method, headers, body: payload, signal });
  if (raw) return res;
  const ct = res.headers.get('content-type') || '';
  const data = ct.includes('json') ? await res.json() : await res.text();
  if (!res.ok) {
    if (res.status === 401) window.dispatchEvent(new CustomEvent('bytestein:unauthorized'));
    throw new ApiError(res.status, typeof data === 'string' ? { detail: data } : data);
  }
  return data;
}

export const get = (p, o) => api(p, o);
export const post = (p, body, o = {}) => api(p, { ...o, method: 'POST', body });
export const del = (p) => api(p, { method: 'DELETE' });

// Download / open a workspace file with the auth header, then hand the browser a blob URL.
export async function openFile(path, { download = true } = {}) {
  const res = await api(`/api/files/download?path=${encodeURIComponent(path)}&inline=${!download}`, { raw: true });
  if (!res.ok) throw new ApiError(res.status, { detail: 'Could not open file' });
  const blob = await res.blob();
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  if (download) a.download = path.split('/').pop();
  else a.target = '_blank';
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
}
