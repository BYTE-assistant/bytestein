// Phone call reminders: BYTESTEIN rings your phone an hour before each plan in your calendar, even when the headset is off.
//
// How: the calls are made by Twilio (a phone service: your account, your number). Something has to be awake to make them,
// and the headset isn't always on, so a small job in your GitHub repository does it ("Phone call reminders", every 10 minutes).
// This file keeps that job up to date: whenever your calendar changes it sends the coming reminders to GitHub as an
// encrypted secret (only GitHub Actions can read it, nobody can read it back, not even you), together with your Twilio
// details. Nothing about your plans is ever put in the public repository or website.
import * as calendar from './calendar.js';
import { on } from './state.js';
import { zone } from './time.js';
import { seal } from './sealed.js';

const KEY = 'bytestein.calls';
const WORKFLOW = 'calls.yml';
const HOURS = 1; // ring this long before each plan
const DAYS = 45; // how far ahead to send

export function config() { try { return JSON.parse(localStorage.getItem(KEY) || 'null'); } catch { return null; } }
function store(c) { if (c) localStorage.setItem(KEY, JSON.stringify(c)); else localStorage.removeItem(KEY); }
export const ready = () => { const c = config(); return !!(c && c.on && c.gh && c.to); };

/** The repository this site comes from: byte-assistant.github.io/bytestein → BYTE-assistant/bytestein. */
function repoGuess() {
  const m = location.hostname.match(/^([^.]+)\.github\.io$/);
  return m ? `${m[1]}/${location.pathname.split('/').filter(Boolean)[0] || m[1] + '.github.io'}` : 'BYTE-assistant/bytestein';
}

async function gh(path, { method = 'GET', body, token } = {}) {
  const c = config();
  const r = await fetch(`https://api.github.com/repos/${c?.repo || repoGuess()}${path}`, {
    method, headers: { Authorization: `Bearer ${token || c.gh}`, Accept: 'application/vnd.github+json', 'X-GitHub-Api-Version': '2022-11-28', ...(body ? { 'Content-Type': 'application/json' } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
  if (!r.ok) {
    const msg = (await r.json().catch(() => ({}))).message || r.statusText;
    throw new Error(r.status === 401 ? 'GitHub did not accept the token (it may have expired).' : r.status === 403 || r.status === 404 ? `The GitHub token isn't allowed to do this (${msg}). It needs Secrets and Actions set to "Read and write" for the repository.` : `GitHub: ${msg}`);
  }
  return r.status === 204 ? null : r.json().catch(() => null);
}

let keyCache = null;
async function putSecret(name, value, token) {
  keyCache ||= await gh('/actions/secrets/public-key', { token });
  await gh(`/actions/secrets/${name}`, { method: 'PUT', token, body: { encrypted_value: await seal(value, keyCache.key), key_id: keyCache.key_id } });
}

const phone = (s) => { const t = String(s || '').replace(/[^\d+]/g, ''); return /^\+\d{7,15}$/.test(t) ? t : null; };

/**
 * Set up (or change) phone calls. Every field: { to, sid, token, from, gh }. Checks the GitHub token, saves the Twilio
 * details as GitHub secrets, switches the job on and sends the reminders.
 */
export async function setup({ to, sid, token, from, gh: ghToken }) {
  to = phone(to); from = phone(from);
  if (!to) throw new Error('Your phone number needs the country code, like +961 70 123 456.');
  if (!from) throw new Error('The Twilio number needs the country code, like +1 415 555 0100.');
  if (!/^AC[0-9a-f]{32}$/i.test(String(sid || '').trim())) throw new Error('The Twilio Account SID starts with AC and has 34 characters.');
  if (!/^[0-9a-f]{32}$/i.test(String(token || '').trim())) throw new Error('The Twilio Auth Token has 32 letters and numbers.');
  if (!String(ghToken || '').trim()) throw new Error('The GitHub token is missing.');
  const prev = config();
  store({ ...(prev || {}), repo: prev?.repo || repoGuess(), gh: ghToken.trim(), to, on: true, last: '' });
  keyCache = null;
  try {
    await putSecret('TWILIO_SID', sid.trim());
    await putSecret('TWILIO_TOKEN', token.trim());
    await putSecret('TWILIO_FROM', from);
    await putSecret('MY_PHONE', to);
    await gh(`/actions/workflows/${WORKFLOW}/enable`, { method: 'PUT' }).catch(() => {});
    await sync(true);
  } catch (e) { store({ ...config(), on: false }); throw e; }
}

/** What BYTESTEIN says on the call. */
function sentence(e) {
  const t = new Date(e.start).toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit', timeZone: zone() });
  return `In one hour, at ${t}, you have ${e.title}${e.location ? `, at ${e.location}` : ''}.`;
}

/** The calls to come: one an hour before each plan with a time (all-day plans get none). */
export function upcoming(now = Date.now()) {
  return calendar.between(new Date(now), new Date(now + DAYS * 864e5))
    .filter((e) => !e.allDay && new Date(e.start).getTime() - HOURS * 36e5 > now - 30 * 60e3)
    .map((e) => ({ id: e.id + '@' + e.start, at: new Date(new Date(e.start).getTime() - HOURS * 36e5).toISOString(), start: e.start, say: sentence(e) }));
}

let timer = null, busy = null;
/** Send the coming calls to GitHub, if they changed since last time. */
export async function sync(force = false) {
  const c = config();
  if (!c?.on || !c.gh) return { skipped: true };
  const list = upcoming();
  const body = JSON.stringify({ v: 1, calls: list });
  const sig = body.length + ':' + [...body].reduce((h, ch) => (h * 31 + ch.charCodeAt(0)) | 0, 7);
  if (!force && sig === c.last) return { unchanged: true, n: list.length };
  await putSecret('CALL_REMINDERS', body);
  store({ ...config(), last: sig, synced: Date.now(), error: '' });
  return { n: list.length };
}
function soon() {
  clearTimeout(timer);
  timer = setTimeout(() => { busy = sync().catch((e) => store({ ...config(), error: e.message })); }, 4000);
}

/** Ring now, to check it all works ("test call"). */
export async function testCall() {
  if (!ready()) throw new Error('Phone calls are not set up yet.');
  await sync();
  await gh(`/actions/workflows/${WORKFLOW}/dispatches`, { method: 'POST', body: { ref: 'main', inputs: { test: 'yes' } } });
}

/** Stop calling: the reminders are cleared on GitHub; your Twilio details stay there until you remove them. */
export async function turnOff() {
  const c = config(); if (!c) return;
  try { await putSecret('CALL_REMINDERS', JSON.stringify({ v: 1, calls: [] })); } catch { /* still switch off here */ }
  store({ ...c, on: false, last: '' });
}

export function forget() { store(null); }

/** Just your number, for now (from a setup link): the rest is asked when you set up the calls. */
export function saveNumber(to) {
  const t = phone(to); if (!t) return false;
  store({ ...(config() || { repo: repoGuess(), on: false }), to: t });
  return true;
}

/** Start: keep GitHub up to date as the calendar changes (and once a day, so tomorrow's plans are always there). */
export function init() {
  on('calendar', soon);
  if (ready()) soon();
  setInterval(() => { if (ready()) sync().catch(() => {}); }, 6 * 36e5);
}
