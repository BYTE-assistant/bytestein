// Voice engine: microphone, voice-activity detection, speech-to-text upload, speech playback, barge-in.
import { state, set, prefs } from './state.js';
import { api } from './api.js';
import * as music from './music.js';
import * as lock from './voicelock.js';

const PREROLL_S = 0.35, END_SILENCE_S = 0.6, MAX_UTTER_S = 20, MIN_SPEECH_S = 0.35;

export class Voice {
  constructor({ onUtterance, onBargeIn }) {
    this.onUtterance = onUtterance;
    this.onBargeIn = onBargeIn;
    this.ctx = null;
    this.analyser = null;
    this.speakAnalyser = null;
    this.noise = 0.004;
    this.recording = false;
    this.chunks = [];
    this.pre = [];
    this.speechFrames = 0;
    this.silence = 0;
    this.bargeFrames = 0;
    this.playing = null; // {sources, cancel}
    this.freq = null;
    this.spectrum = new Float32Array(30);
  }

  async start() {
    if (this.ctx) { await this.ctx.resume(); return true; }
    if (!navigator.mediaDevices?.getUserMedia) { set({ mic: { ...state.mic, available: false, error: 'unsupported' } }); return false; }
    try {
      this.stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true, channelCount: 1 } });
    } catch (e) {
      set({ mic: { ...state.mic, available: false, active: false, error: e.name === 'NotAllowedError' ? 'denied' : 'unavailable' } });
      return false;
    }
    this.ctx = new (window.AudioContext || window.webkitAudioContext)();
    // if the system pauses audio while BYTESTEIN is in the background, start it again
    this.ctx.onstatechange = () => { if (this.ctx.state === 'suspended' || this.ctx.state === 'interrupted') this.ctx.resume().catch(() => {}); };
    await this.ctx.audioWorklet.addModule('js/capture-worklet.js');
    const src = this.ctx.createMediaStreamSource(this.stream);
    this.analyser = this.ctx.createAnalyser();
    this.analyser.fftSize = 1024;
    this.analyser.smoothingTimeConstant = 0.6;
    this.freq = new Uint8Array(this.analyser.frequencyBinCount);
    src.connect(this.analyser);
    this.node = new AudioWorkletNode(this.ctx, 'bytestein-capture');
    this.node.port.onmessage = (e) => this.frame(e.data);
    src.connect(this.node);
    const sink = this.ctx.createGain(); sink.gain.value = 0; this.node.connect(sink).connect(this.ctx.destination);
    this.speakAnalyser = this.ctx.createAnalyser();
    this.speakAnalyser.fftSize = 512;
    this.speakAnalyser.connect(this.ctx.destination);
    this.speakBuf = new Uint8Array(this.speakAnalyser.fftSize);
    this.sampleRate = this.ctx.sampleRate;
    set({ mic: { available: true, active: true, error: '', level: 0 } });
    this.applyMute();
    return true;
  }

  applyMute() {
    const off = prefs.micMuted;
    this.stream?.getAudioTracks().forEach((t) => (t.enabled = !off));
    if (off) this.abortRecording();
  }

  /** Normalised log-spaced spectrum of the live microphone, 30 bars, 0..1. */
  micSpectrum() {
    if (!this.analyser) return null;
    this.analyser.getByteFrequencyData(this.freq);
    const n = this.spectrum.length, bins = this.freq.length;
    for (let i = 0; i < n; i++) {
      const a = Math.floor(Math.pow(i / n, 1.8) * bins * 0.5) + 2, b = Math.floor(Math.pow((i + 1) / n, 1.8) * bins * 0.5) + 3;
      let m = 0;
      for (let j = a; j < b; j++) m = Math.max(m, this.freq[j]);
      this.spectrum[i] = Math.max(0, (m - 60) / 150);
    }
    return this.spectrum;
  }

  /** 0..1 loudness of Byte's voice right now, used to drive the sphere. */
  speakLevel() {
    const p = this.playing;
    if (!p) { this._lvl = 0; return 0; }
    let raw;
    if (p.browser) {
      // The built-in voice can't be measured, so build a syllable-like envelope from word boundaries.
      const t = performance.now();
      const sinceWord = (t - (p.lastWord || p.started || t)) / 1000;
      const word = Math.exp(-sinceWord * 5);
      const syll = 0.5 + 0.5 * Math.sin(t / 1000 * 2 * Math.PI * 4.3) * Math.sin(t / 1000 * 2 * Math.PI * 1.7 + 1);
      raw = Math.min(1, (p.boundaries ? 0.35 + 0.65 * word : 0.55) * (0.45 + 0.55 * syll));
    } else {
      if (!this.speakAnalyser) return 0;
      this.speakAnalyser.getByteTimeDomainData(this.speakBuf);
      let s = 0;
      for (const v of this.speakBuf) s += ((v - 128) / 128) ** 2;
      raw = Math.min(1, Math.sqrt(s / this.speakBuf.length) * 4.5);
    }
    // fast attack, slower release, so the sphere follows syllables without flicker
    const prev = this._lvl || 0;
    this._lvl = raw > prev ? prev + (raw - prev) * 0.6 : prev + (raw - prev) * 0.18;
    return this._lvl;
  }

  frame(buf) {
    let s = 0;
    for (let i = 0; i < buf.length; i++) s += buf[i] * buf[i];
    const rms = Math.sqrt(s / buf.length);
    const dur = buf.length / this.sampleRate;
    set({ mic: { ...state.mic, level: Math.min(1, rms * 12) } });
    if (prefs.micMuted) return;
    // adaptive noise floor (quick to fall, slow to rise)
    this.noise = rms < this.noise ? this.noise * 0.9 + rms * 0.1 : this.noise * 0.998 + rms * 0.002;
    // with music playing, the speakers reach the mic too: only your own (much closer, louder) voice should start a recording
    const thresh = music.active() ? Math.max(this.noise * 4.5, 0.03) : Math.max(this.noise * 3.2, 0.012);
    const speaking = rms > thresh;

    // barge-in: user talks over BYTESTEIN
    if (this.playing) {
      if (prefs.bargeIn && rms > Math.max(this.noise * 7, 0.045)) {
        if (++this.bargeFrames >= 6) { this.bargeFrames = 0; this.stopSpeaking(); this.onBargeIn?.(); }
      } else this.bargeFrames = 0;
      if (this.playing) return; // ignore our own voice while speaking
    }

    this.pre.push(buf);
    while (this.pre.length * dur > PREROLL_S) this.pre.shift();
    if (!this.recording) {
      this.speechFrames = speaking ? this.speechFrames + 1 : 0;
      if (this.speechFrames >= 2) {
        this.recording = true;
        this.chunks = [...this.pre];
        this.voiced = this.speechFrames * dur;
        this.silence = 0;
        set({ assistant: state.sleep ? 'sleep' : 'hearing' });
      }
      return;
    }
    this.chunks.push(buf);
    if (speaking) { this.voiced += dur; this.silence = 0; } else this.silence += dur;
    const total = this.chunks.length * dur;
    if (this.silence >= END_SILENCE_S || total >= MAX_UTTER_S) this.finish();
  }

  abortRecording() { this.recording = false; this.chunks = []; this.speechFrames = 0; }

  async finish() {
    const chunks = this.chunks, voiced = this.voiced;
    this.abortRecording();
    if (state.assistant === 'hearing') set({ assistant: 'listening' });
    if (voiced < MIN_SPEECH_S) return;
    const pcm = resample(chunks, this.sampleRate, 16000);
    if (this.capture) { this.capture(pcm, voiced); return; } // voice lock setup is recording a sample
    const wav = encodeWav(pcm, 16000);
    const form = new FormData();
    form.append('audio', new Blob([wav], { type: 'audio/wav' }), 'speech.wav');
    try {
      // the voice check runs on the headset at the same time as speech recognition
      const [r, who] = await Promise.all([api('/api/stt', { method: 'POST', form }), lock.active() ? lock.check(pcm).catch((e) => { console.warn('voice lock', e); return { ok: true }; }) : { ok: true }]);
      if (!who.ok) { console.info('voice lock: not the owner', who.score?.toFixed(3)); set({ voiceLock: { status: 'rejected', score: who.score, at: Date.now() } }); return; }
      if (!r.noise && r.text) this.onUtterance(r.text);
    } catch (e) {
      console.warn('STT failed', e);
      this.onUtterance(null, e);
    }
  }

  // ------------------------------------------------------------ speech output
  /** Speaks text sentence by sentence. Each sentence is streamed: it starts playing with the first audio Fish Audio sends
   *  (about half a second) instead of waiting for the whole sentence, and the next one loads while the current one plays.
   *  Resolves when done or interrupted. */
  async speak(text) {
    this.stopSpeaking();
    const parts = splitSentences(text);
    if (!parts.length) return;
    if (!this.ctx) { await this.browserSpeak(text); return; }
    await this.ctx.resume();
    const token = { cancelled: false, sources: [], elements: [] };
    this.playing = token;
    set({ assistant: 'speaking' });
    // ticket -> <audio> element streaming that sentence (starts downloading immediately)
    const prepare = async (t) => {
      const r = await api('/api/tts/ticket', { method: 'POST', body: { text: t } });
      if (r.browser) return { browser: true };
      const el = new Audio();
      el.preload = 'auto'; el.volume = typeof prefs.voiceVolume === 'number' ? prefs.voiceVolume : 1; // the VOICE fader
      el.src = String(await r.url).replace(/^\//, ''); // headset-only mode may hand back a URL that is still being made
      token.elements.push(el);
      return { el };
    };
    let next = prepare(parts[0]);
    try {
      for (let i = 0; i < parts.length; i++) {
        const cur = await next;
        if (token.cancelled) return;
        if (cur.browser) { this.playing = null; await this.browserSpeak(parts.slice(i).join(' '), token); return; }
        if (i + 1 < parts.length) next = prepare(parts[i + 1]); // the next sentence buffers while this one plays
        await new Promise((resolve, reject) => {
          const el = cur.el;
          if (!el._wired) { this.ctx.createMediaElementSource(el).connect(this.speakAnalyser); el._wired = true; } // drives the sphere
          el.onended = resolve;
          el.onerror = () => reject(new Error('Voice stream failed'));
          token.resolve = resolve;
          el.play().catch(reject);
        });
        if (token.cancelled) return;
      }
    } catch (e) {
      console.warn('TTS failed, using built-in voice', e);
      if (!token.cancelled) { this.playing = null; await this.browserSpeak(text, token); }
    } finally {
      token.elements.forEach((el) => { el.onended = el.onerror = null; });
      if (this.playing === token) this.playing = null;
      if (!token.cancelled && state.assistant === 'speaking') set({ assistant: state.sleep ? 'sleep' : 'listening' });
    }
  }

  browserSpeak(text, token = { cancelled: false }) {
    return new Promise((resolve) => {
      if (!window.speechSynthesis) { resolve(); return; }
      const u = new SpeechSynthesisUtterance(text.replace(/[*_#`]/g, '')); u.volume = typeof prefs.voiceVolume === 'number' ? prefs.voiceVolume : 1;
      u.rate = 1.02; u.pitch = 0.95;
      const v = speechSynthesis.getVoices().find((x) => /en-GB/i.test(x.lang) && /male|daniel|george|arthur/i.test(x.name)) || speechSynthesis.getVoices().find((x) => /^en/i.test(x.lang));
      if (v) u.voice = v;
      this.playing = token;
      token.browser = true;
      token.started = performance.now();
      u.onboundary = () => { token.lastWord = performance.now(); token.boundaries = true; };
      set({ assistant: 'speaking' });
      u.onend = u.onerror = () => { if (this.playing === token) this.playing = null; if (state.assistant === 'speaking') set({ assistant: state.sleep ? 'sleep' : 'listening' }); resolve(); };
      speechSynthesis.speak(u);
    });
  }

  stopSpeaking() {
    const p = this.playing;
    if (!p) return;
    p.cancelled = true;
    p.sources?.forEach((s) => { try { s.stop(); } catch { /* already stopped */ } });
    p.elements?.forEach((el) => { el.pause(); el.removeAttribute('src'); el.load(); }); // also stops the download
    p.resolve?.();
    if (p.browser) speechSynthesis.cancel();
    this.playing = null;
    if (state.assistant === 'speaking') set({ assistant: state.sleep ? 'sleep' : 'listening' });
  }
}

export function splitSentences(text) {
  const clean = String(text || '').replace(/\s+/g, ' ').trim();
  if (!clean) return [];
  const raw = clean.match(/[^.!?]+[.!?]+["')\]]*|[^.!?]+$/g) || [clean];
  const out = [];
  let cur = '';
  for (const s of raw) {
    if ((cur + s).length < 60 && out.length === 0) { cur += s; continue; } // keep first chunk short for fast start
    if ((cur + s).length > 260 && cur) { out.push(cur.trim()); cur = s; } else cur += s;
    if (out.length === 0 && cur.length >= 60) { out.push(cur.trim()); cur = ''; }
  }
  if (cur.trim()) out.push(cur.trim());
  return out;
}

/** Joins the recorded chunks and converts them to 16 kHz mono (Float32, -1..1). */
function resample(chunks, inRate, outRate) {
  const len = chunks.reduce((a, c) => a + c.length, 0);
  const data = new Float32Array(len);
  let o = 0;
  for (const c of chunks) { data.set(c, o); o += c.length; }
  const ratio = inRate / outRate, outLen = Math.floor(len / ratio), out = new Float32Array(outLen);
  for (let i = 0; i < outLen; i++) {
    const start = Math.floor(i * ratio), end = Math.min(len, Math.floor((i + 1) * ratio));
    let s = 0;
    for (let j = start; j < end; j++) s += data[j];
    out[i] = Math.max(-1, Math.min(1, s / Math.max(1, end - start)));
  }
  return out;
}

function encodeWav(f32, outRate) {
  const pcm = new Int16Array(f32.length);
  for (let i = 0; i < f32.length; i++) { const v = f32[i]; pcm[i] = v < 0 ? v * 0x8000 : v * 0x7fff; }
  const buf = new ArrayBuffer(44 + pcm.byteLength), dv = new DataView(buf);
  const w = (off, str) => [...str].forEach((ch, i) => dv.setUint8(off + i, ch.charCodeAt(0)));
  w(0, 'RIFF'); dv.setUint32(4, 36 + pcm.byteLength, true); w(8, 'WAVE'); w(12, 'fmt ');
  dv.setUint32(16, 16, true); dv.setUint16(20, 1, true); dv.setUint16(22, 1, true); dv.setUint32(24, outRate, true);
  dv.setUint32(28, outRate * 2, true); dv.setUint16(32, 2, true); dv.setUint16(34, 16, true); w(36, 'data'); dv.setUint32(40, pcm.byteLength, true);
  new Int16Array(buf, 44).set(pcm);
  return buf;
}
