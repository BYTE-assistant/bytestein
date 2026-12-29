// Voice lock: BYTESTEIN obeys only the voice it was set up with.
// A speaker-recognition model (WavLM, trained for speaker verification) runs on the headset itself and turns a few
// seconds of speech into a "voiceprint". Setting up records five sentences and keeps their average voiceprint;
// after that, each thing you say is compared with it and anything that isn't close enough is ignored.
// The recordings never leave the headset; only the voiceprint (a list of numbers) is saved, in this browser.
// The model (about 95 MB, downloaded once from Hugging Face and then cached) and the AI library come from public CDNs.
import { prefs, savePrefs, set } from './state.js';

const LIB = 'https://cdn.jsdelivr.net/npm/@huggingface/transformers@4.4.0/dist/transformers.min.js';
const MODEL = 'Xenova/wavlm-base-plus-sv';
const PRINT = 'bytestein.voiceprint';
export const DEFAULT_THRESHOLD = 0.85; // same-speaker cut-off (cosine similarity); best split in our tests

let loading = null;
function model() {
  loading ??= (async () => {
    set({ voiceLock: { status: 'loading' } });
    const T = await import(/* webpackIgnore: true */ LIB);
    T.env.allowLocalModels = false;
    const [processor, net] = await Promise.all([
      T.AutoProcessor.from_pretrained(MODEL),
      T.AutoModel.from_pretrained(MODEL, { dtype: 'fp32', device: 'wasm' }),
    ]);
    set({ voiceLock: { status: 'ready' } });
    return { processor, net };
  })().catch((e) => { loading = null; set({ voiceLock: { status: 'error', error: String(e.message || e) } }); throw e; });
  return loading;
}

const unit = (v) => { let n = 0; for (const x of v) n += x * x; n = Math.sqrt(n) || 1; return v.map((x) => x / n); };
const cosine = (a, b) => { let s = 0; for (let i = 0; i < a.length; i++) s += a[i] * b[i]; return s; };

/** Voiceprint of 16 kHz mono speech (Float32Array). */
export async function voiceprint(pcm16k) {
  const { processor, net } = await model();
  const out = await net(await processor(pcm16k));
  return unit(Array.from(out.embeddings.data));
}

export const enrolled = () => { try { return JSON.parse(localStorage.getItem(PRINT)); } catch { return null; } };
export const active = () => !!(prefs.voiceLock && enrolled());
export function forget() { localStorage.removeItem(PRINT); savePrefs({ voiceLock: false }); }
export const preload = () => model().catch(() => {});

/** Saves the average voiceprint of the setup recordings and turns the lock on. Returns how alike the samples were. */
export async function enroll(samples) {
  const prints = [];
  for (const s of samples) prints.push(await voiceprint(s));
  const avg = unit(prints[0].map((_, i) => prints.reduce((a, p) => a + p[i], 0) / prints.length));
  const agree = Math.min(...prints.map((p) => cosine(p, avg)));
  localStorage.setItem(PRINT, JSON.stringify({ v: avg, n: prints.length, created: new Date().toISOString(), agree }));
  savePrefs({ voiceLock: true });
  return { agree };
}

/** Is this the enrolled voice? { ok, score }. With the lock off or not set up, everything passes. */
export async function check(pcm16k) {
  const p = enrolled();
  if (!prefs.voiceLock || !p) return { ok: true, score: null };
  const score = cosine(await voiceprint(pcm16k), p.v);
  return { ok: score >= (prefs.voiceLockThreshold || DEFAULT_THRESHOLD), score };
}
