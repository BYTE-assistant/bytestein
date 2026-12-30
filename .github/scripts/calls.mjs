// Runs every 10 minutes on GitHub: rings MY_PHONE through Twilio for each reminder that is due.
// A reminder: { id, at (when to ring, ISO), start (when the plan starts, ISO), say (what BYTESTEIN says) }.
import fs from 'node:fs';
import crypto from 'node:crypto';

const env = process.env;
const out = (k, v) => env.GITHUB_OUTPUT && fs.appendFileSync(env.GITHUB_OUTPUT, `${k}=${v}\n`);
const STATE = '.calls-made/made.json';
const xml = (s) => String(s).replace(/[<>&'"]/g, (c) => ({ '<': '&lt;', '>': '&gt;', '&': '&amp;', "'": '&apos;', '"': '&quot;' }[c]));
const VOICE = 'Polly.Brian-Neural';

function need(...names) {
  const missing = names.filter((n) => !env[n]);
  if (missing.length) { console.log(`Not set up yet (missing: ${missing.join(', ')}). Set up phone calls in BYTESTEIN: Settings → Accounts.`); process.exit(0); }
}

export function twiml(say, hello) {
  return `<Response><Pause length="1"/>${hello ? `<Play>${xml(hello)}</Play>` : `<Say voice="${VOICE}">Good day, Mahdi Sir. BYTESTEIN here, with a reminder.</Say>`}`
    + `<Say voice="${VOICE}">${xml(say)}</Say><Pause length="1"/><Say voice="${VOICE}">Once more: ${xml(say)} That is all, Mahdi Sir.</Say></Response>`;
}

async function ring(say) {
  const auth = Buffer.from(`${env.TWILIO_SID}:${env.TWILIO_TOKEN}`).toString('base64');
  const r = await fetch(`https://api.twilio.com/2010-04-01/Accounts/${env.TWILIO_SID}/Calls.json`, {
    method: 'POST', headers: { Authorization: `Basic ${auth}`, 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ To: env.MY_PHONE, From: env.TWILIO_FROM, Twiml: twiml(say, env.HELLO_URL) }),
  });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(`Twilio refused the call: ${j.message || r.status}${j.code ? ` (code ${j.code}, see https://www.twilio.com/docs/errors/${j.code})` : ''}`);
  console.log(`Ringing (call ${j.sid}).`);
}

// which calls were already made: ids are hashed with the Twilio token, so the cache says nothing about your plans
const tag = (id) => crypto.createHmac('sha256', env.TWILIO_TOKEN || 'x').update(id).digest('hex').slice(0, 24);

export async function main(now = Date.now(), sleep = (ms) => new Promise((ok) => setTimeout(ok, ms))) {
  need('TWILIO_SID', 'TWILIO_TOKEN', 'TWILIO_FROM', 'MY_PHONE');
  if (env.TEST === 'yes') { await ring('This is a test call. Your phone reminders are working: I will ring you an hour before each of your plans.'); return; }
  let calls = [];
  try { calls = JSON.parse(env.CALL_REMINDERS || '{}').calls || []; } catch { console.log('The reminders could not be read.'); return; }
  let made = {};
  try { made = JSON.parse(fs.readFileSync(STATE, 'utf8')); } catch { /* first run */ }
  for (const k of Object.keys(made)) if (made[k] < now - 3 * 864e5) delete made[k]; // forget old ones
  // due now, or in the next 10 minutes (then wait for the minute); never once the plan is about to start
  const due = calls.filter((c) => !made[tag(c.id)] && Date.parse(c.at) <= now + 10.5 * 60e3 && Date.parse(c.start) - 5 * 60e3 > now)
    .sort((a, b) => Date.parse(a.at) - Date.parse(b.at));
  console.log(`${calls.length} reminder(s) to come; ${due.length} due now.`);
  let changed = false;
  for (const c of due) {
    const wait = Date.parse(c.at) - Date.now();
    if (wait > 0) await sleep(wait);
    try { await ring(c.say); made[tag(c.id)] = Date.now(); changed = true; } catch (e) { console.log(e.message); process.exitCode = 1; }
  }
  if (changed || !fs.existsSync(STATE)) { fs.mkdirSync('.calls-made', { recursive: true }); fs.writeFileSync(STATE, JSON.stringify(made)); out('changed', 'yes'); }
}

if (import.meta.url === `file://${process.argv[1]}`) main().catch((e) => { console.log(e.message); process.exitCode = 1; });
