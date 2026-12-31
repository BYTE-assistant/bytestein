// Conversation orchestration: wake word, Good Morning / Goodnight, confirmations, AI turns and UI actions.
import { state, set, prefs, savePrefs } from './state.js';
import { geo, findPlace, countryAt, countryName, placeInfo, WEATHER } from './earth.js';
import { post, get } from './api.js';
import { deviceContext, captureFrame } from './device.js';
import { openCommand, findApp } from './apps.js';
import * as todos from './todos.js';
import * as music from './music.js';
import * as calendar from './calendar.js';
import * as timers from './timers.js';
import * as calls from './calls.js';
import * as lock from './voicelock.js';
import { keys as localKeys, subjectSpecs, visibleFraction, designCircuit, writeSketch, designModel, saveMade, shopParts, shopPick, shopSheet, researchReport, writeStory, illustrateStory, conversationSlides } from './local.js';
import { catalogues, labParts, priceList, usd, SHOPS } from './shop.js';
import { newModel, applyOps, cleanShape, COLOURS as MODEL_COLOURS, DENSITY } from './modeller.js';
import { lookup, factsFrom, imageData } from './media.js';

// The name, as speech recognisers write it: "Bytestein", "Byte Stein", "Bite-stein", "Byte"…
const W = '(?:(?:byte|bite|bight|bye|by|buy)[\\s-]*(?:stein|steen|stine|styne|stain|dine|tine|dein)|bytestein|bitestein|bytesdine|byte|bite|bight|bytes)';
// For the wake and sleep phrases, be forgiving: recognisers write "by Testine", "Beit Stein", "Bitestine"…
// so accept up to two words ending in -stein / -stine / -steen, or just "Byte".
const GW = "(?:(?:[a-z']+[\\s-]+)?[a-z]*(?:stein|steen|stine|styne|stain|stien|sdine|stdine|dine|tine|dein)|byte|bite|bight)";
const RE = {
  wakeStart: new RegExp(`^\\s*(?:hey|hi|ok|okay|yo)?[\\s,]*${W}\\b[\\s,.!:?-]*`, 'i'),
  wakeEnd: new RegExp(`[\\s,]+${W}[\\s.!?]*$`, 'i'),
  morning: new RegExp(`good\\s*morning[\\s,]*${GW}\\b`, 'i'),
  night: new RegExp(`good\\s*night[\\s,]*${GW}\\b|${W}[\\s,]*good\\s*night`, 'i'),
  yes: /^\s*(yes|yeah|yep|confirm(ed)?|do it|go ahead|send it|delete it|proceed|approved?|please do|affirmative)\b/i,
  no: /^\s*(no|nope|cancel|don'?t|stop|abort|never ?mind|negative)\b/i,
  sure: /^\s*(sure|ok(ay)?|please|go on|alright|all right|bring them|show (me|them)|of course|yes please)\b/i,
  look: /(what('?s| is) (in front of|around) me|what am i looking at|describe (this|the) room|what object|identify (this|that|the) |what('?s| is) written|read (that|this|the) (screen|sign|text|label)|what do you see)/i,
  stop: /^\s*(stop|be quiet|shut up|silence|enough)\s*[.!]?\s*$/i,
};

export class Assistant {
  constructor({ voice, ui }) {
    this.voice = voice;
    this.ui = ui;
    this.busy = false;
    this.abort = null;
  }

  get title() { return state.caps?.userTitle || 'Mahdi Sir'; }

  // Voice-only mode: Byte's answers are heard, not read. The status line (LISTENING, THINKING…) still shows.
  caption(text, role = 'assistant') {
    set({ caption: prefs.voiceOnly ? '' : text, captionRole: role });
    // everything said, kept on the headset (last 300 lines) so a conversation can become a presentation
    if (text && text.length > 2) { const L = this.log(); const last = L.at(-1); if (!last || last.text !== text) { L.push({ role, text: String(text).slice(0, 1500), ts: Date.now() }); try { localStorage.setItem('bytestein.log', JSON.stringify(L.slice(-300))); } catch { /* full */ } } }
  }
  log() { if (!this._log) { try { this._log = JSON.parse(localStorage.getItem('bytestein.log')) || []; } catch { this._log = []; } } if (this._log.length > 300) this._log.splice(0, this._log.length - 300); return this._log; }

  // ------------------------------------------------------------ entry points
  async onUtterance(text, err) {
    if (err) {
      if (err.status === 503) this.status(err.message || 'Speech recognition is not configured', 4000);
      return;
    }
    text = text.trim();
    if (!text) return;
    if (this.storyRun && !/^(?:continue|carry on|go on|keep going|resume)/i.test(text.replace(/^(?:hey |ok |okay )?byte(?:stein)?,?\s*/i, ''))) this.storyRun.stopped = true; // anything said stops a story

      // Asleep: the ONLY thing that wakes BYTESTEIN is "Good morning, Bytestein". Everything else is ignored.
    if (state.sleep) {
      if (RE.morning.test(text)) return this.goodMorning(text);
      // music you fall asleep to can still be paused, stopped or turned down: "Byte, stop the music"
      if (music.nowPlaying() && (RE.wakeStart.test(text) || RE.wakeEnd.test(text))) {
        const c = music.parse(text.replace(RE.wakeStart, '').replace(RE.wakeEnd, '').trim());
        if (c && ['pause', 'stop', 'vol', 'resume', 'next'].includes(c.kind)) await this.musicCommand(text.replace(RE.wakeStart, '').replace(RE.wakeEnd, '').trim());
      }
      return;
    }
    // Pending confirmation can be answered by voice without the wake word.
    if (state.pending.length && (RE.yes.test(text) || RE.no.test(text))) {
      this.caption(text, 'user');
      return this.confirm(state.pending[0].id, RE.yes.test(text));
    }
    if (RE.morning.test(text)) return this.goodMorning(text);
    if (RE.night.test(text)) return this.goodnight();
    // BYTESTEIN offered something (the panels after waking up): a plain yes or no answers it
    if (this.offer && Date.now() < this.offer.until && (RE.yes.test(text) || RE.sure.test(text) || RE.no.test(text))) {
      const o = this.offer; this.offer = null;
      this.caption(text, 'user');
      if (RE.no.test(text)) { const m = `Very well, ${this.title}. Just ask when you need them.`; this.caption(m); await this.voice.speak(m); return; }
      return o.run();
    }

    // While music plays, the microphone also hears the song: then only what starts or ends with "Byte" is for BYTESTEIN
    // (unless voice lock is on: it already ignores voices that aren't yours, singers included).
    if (music.active() && !lock.active() && !RE.wakeStart.test(text) && !RE.wakeEnd.test(text)) return;
    // Awake: everything you say is for BYTESTEIN (no wake word needed) until "Goodnight, Bytestein".
    const command = text.replace(RE.wakeStart, '').replace(RE.wakeEnd, '').trim();
    if (!command) { // just "Byte?"
      this.openConversation(9000);
      this.caption('Yes, ' + this.title + '?');
      await this.voice.speak('Yes, ' + this.title + '?');
      this.openConversation(9000);
      return;
    }
    if (RE.stop.test(command) && (state.assistant === 'speaking' || !music.active())) { this.voice.stopSpeaking(); return; }
    if (await this.panelsCommand(command)) return; // "spawn the panels" / "hide the panels"
    if (await this.perfCommand(command)) return; // "how is the system doing", "lower the detail", "bring back what I closed"
    if (await this.writingCommand(command)) return; // research reports, stories, conversation → slides
    if (await this.shopCommand(command)) return; // shopping lists with real prices: "what would this circuit cost?"
    if (this.focus === 'model' && await this.modelCommand(command)) return; // 3D modelling: "make a cube", "round the edges", "make it hollow"
    if (await this.labCommand(command)) return; // the electronics lab: "open the electronics lab", "add a red LED", "why isn't it lit?"
    if (this.focus !== 'model' && await this.modelCommand(command)) return;
    if (await this.cameraCommand(command)) return; // "show me cameras in Tokyo", "close the cameras"
    if (await this.placeCommand(command)) return; // "show me Japan", "zoom into Tokyo": the Earth turns to it
    if (await this.holoCommand?.(command)) return; // holograms and ideas
    if (await this.mediaCommand(command)) return; // "who is…", "show me pictures of…": pictures, and the answer
    if (await this.slidesCommand(command)) return; // editing a presentation: "next slide", "add a point …"
    if (await this.timerCommand(command)) return; // "set a timer for 10 minutes"
    if (await this.callCommand(command)) return; // phone call reminders: "test call", "stop the phone calls"
    if (await this.travelCommand(command)) return; // "take me to Paris": a real 360° view all around you
    if (await this.musicCommand(command)) return; // instant: no AI round trip (except making a playlist)
    if (await this.todoCommand(command)) return; // instant: no AI round trip
    if (await this.calendarCommand(command)) return; // instant: "what's on my calendar tomorrow"
    if (await this.weatherCommand(command)) return; // instant: "what's the weather", "will it rain tomorrow"
    if (await this.folderCommand(command)) return; // instant: "open my photos", "open the presentation you made"
    if (await this.lockCommand(command)) return; // "lock mode": the dashboard stays put so you can walk up to it
    if (await this.mapCommand(command)) return; // "show me where I am": the live map flies down to you
    const name = openCommand(command);
    const app = name && findApp(name);
    if (app) return this.openApp(app, command); // instant: no AI round trip
    await this.send(command, { look: RE.look.test(command) });
  }

  /** "Play Yellow by Coldplay", "pause", "next", "make me a playlist of…", "play my gym playlist"… False if it isn't about music. */
  async musicCommand(command) {
    const c = music.parse(command);
    if (!c) return false;
    this.caption(command, 'user');
    const say = async (line) => { this.caption(line); await this.voice.speak(line); };
    const fail = (e) => say(`${e.message || 'The music didn’t start'}, ${this.title}.`);
    try {
      switch (c.kind) {
        case 'pause': music.pause(); return true;
        case 'resume': music.resume(); return true;
        case 'stop': music.stop(); return true;
        case 'next': { const e = await music.next(); if (!e) await say('That was the last song.'); return true; }
        case 'prev': await music.prev(); return true;
        case 'vol': { const v = music.changeVolume(c.d); this.status(`MUSIC VOLUME ${v}%`, 2500); return true; }
        case 'now': { const m = music.nowPlaying(); await say(m ? `This is ${m.title}${m.channel ? ', from ' + m.channel : ''}.` : 'Nothing is playing right now.'); return true; }
        case 'show': this.ui.openWindow('music'); return true;
        case 'add': {
          this.ui.openWindow('music');
          await say(state.xr.active
            ? `Copy a YouTube playlist link, then tap Paste link in Music, ${this.title}. Or add it from the page outside mixed reality.`
            : `Tap Add playlist and paste a YouTube playlist link, ${this.title}.`);
          return true;
        }
        case 'playlist': case 'play': {
          const pl = music.findPlaylist(c.kind === 'play' ? c.q : c.name);
          if (!pl) {
            this.ui.openWindow('music');
            await say(music.playlists().length
              ? `I don't have a playlist called ${c.kind === 'play' ? c.q : c.name}, ${this.title}. Your playlists are ${music.playlists().slice(0, 4).map((x) => x.name).join(', ')}.`
              : `I play your YouTube playlists, ${this.title}. Add one in Music with a playlist link, then say play my playlist.`);
            return true;
          }
          await music.playPlaylist(pl, { shuffle: !!c.shuffle || pl.name === 'Anime mix' });
          await say(`${c.shuffle ? 'Shuffling' : 'Playing'} ${pl.name}, ${this.title}.`);
          return true;
        }
      }
    } catch (e) { await fail(e); return true; }
    return false;
  }

  /** "Edit my presentation" opens the newest one in the editor; while editing: next/previous slide, go to slide 3,
   *  change the title to …, add a point …, new slide called …, delete this slide, undo, change the colours. */
  async slidesCommand(command) {
    const c = command.toLowerCase().replace(/[.!?]+$/, '').trim(), raw = command.trim().replace(/\.+$/, '');
    const say = async (m) => { this.caption(m); await this.voice.speak(m); };
    if (/\b(edit|change|fix|update|work on)\b.*\b(presentation|power ?point|slides|deck)\b/.test(c) && !this.ui.slideEditor?.()) {
      this.caption(command, 'user');
      let items = [];
      try { items = (await get('/api/files?path=Presentations')).items.filter((f) => !f.dir && /\.pptx$/i.test(f.name)); } catch {}
      items.sort((a, b) => String(b.modified).localeCompare(String(a.modified)));
      if (!items[0]) { await say(`You don't have a presentation yet, ${this.title}. Ask me to make one first.`); return true; }
      this.ui.openWindow('slides', { path: items[0].path });
      await say(`Here's ${items[0].name.replace(/\.pptx$/i, '')}. Tap anything to change it.`);
      return true;
    }
    const ed = this.ui.slideEditor?.();
    if (!ed) return false;
    const after = (re) => { const m = raw.match(re); return m ? m[m.length - 1].trim() : null; };
    let done = null, v;
    if (/^(next|forward)( slide)?$|^next one$/.test(c)) { ed.go(1); done = ''; }
    else if (/^(previous|back|go back|last)( slide)?$/.test(c)) { ed.go(-1); done = ''; }
    else if ((v = c.match(/^(?:go to |show )?slide (\d+)$/))) { ed.index = Math.max(0, Math.min(ed.count - 1, +v[1] - 1)); done = ''; }
    else if ((v = after(/^(?:change|set|make|rename) (?:the )?title (?:to|as) (.+)$/i))) { const t = ed.items().find((i) => i.label === 'Title' || i.label === 'Quote'); if (t) { ed.change(() => t.set(v)); done = 'Title changed.'; } }
    else if ((v = after(/^(?:add|new) (?:a )?(?:point|bullet)(?: saying| that says|:)? (.+)$/i))) { const l = ed.pointList(); if (l) { ed.change(() => { l.push(v); }); done = 'Added.'; } else done = 'This slide has no points. Tap a line to change it instead.'; }
    else if ((v = after(/^(?:add|new|make) (?:a )?(?:new )?slide(?: called| named| titled| about)? ?(.*)$/i)) !== null) { ed.addSlide(v || 'New slide'); done = 'New slide added.'; }
    else if (/^(delete|remove) (this|the) slide$/.test(c)) { done = ed.deleteSlide() ? 'Slide deleted. Say undo to bring it back.' : 'The cover slide stays.'; }
    else if (/^undo( that)?$/.test(c)) { done = ed.undo() ? 'Undone.' : 'Nothing to undo.'; }
    else if (/^(change|switch) (the )?(colou?rs?|theme|style)$/.test(c)) { ed.nextTheme(); done = `Colours changed to ${ed.spec.theme}.`; }
    else if (/^(save|save it|save (the )?presentation)$/.test(c)) { await ed.save(); done = 'Saved.'; }
    if (done === null) return false;
    this.caption(command, 'user');
    this.ui.refreshWindow();
    if (done) await say(done);
    return true;
  }

  async timerCommand(command) {
    const t = timers.parse(command.replace(/^(hey |ok )?(byte ?stein|byte)[,\s]*/i, ''));
    if (!t) return false;
    this.caption(command, 'user');
    const say = async (m) => { this.caption(m); await this.voice.speak(m); };
    if (t.kind === 'ask') { await say(`For how long, ${this.title}?`); return true; }
    if (t.kind === 'set') { timers.add(t.seconds, t.label); this.ui.openWindow('timers'); await say(`Timer set for ${timers.spoken(t.seconds)}${t.label ? ` for ${t.label}` : ''}, ${this.title}.`); return true; }
    if (t.kind === 'cancel') { const n = timers.cancel(t.label); await say(n ? `Timer cancelled, ${this.title}.` : `There's no timer running, ${this.title}.`); return true; }
    const list = timers.all();
    await say(list.length ? list.map((x) => `${timers.spoken((x.end - Date.now()) / 1000)} left${x.label ? ` on ${x.label}` : ''}`).join(', and ') + '.' : `There's no timer running, ${this.title}.`);
    return true;
  }

  // ------------------------------------------------------------ One For All
  /** “One for all”: Paragon, an original hero, appears at life size, hands you a strand of golden light and talks with you in person. “All for one” sends him away. */
  async oneForAll(command) {
    const say = async (m) => { this.caption(m); await this.voice.speak(m); }, H = this.ui.holo, name = this.name || 'Mahdi';
    this.caption(command, 'user');
    if (this.hero) return say(`I am still right here, ${name}! Say “all for one” when you want me to rest.`);
    this.hero = { h: null, at: Date.now(), gave: false };
    this.ui.closeAllWindows?.();
    this.status('ONE FOR ALL');
    const h = H.show(paragonSpec(), { keep: true }); h.specsOn = false; h.autoSpin = false; h.trueColor = 1; this.hero.h = h;
    await new Promise((ok) => setTimeout(ok, 1400)); // the dots gather
    if (!this.hero) return;
    if (H.all().includes(h)) H.setLifeSize(h, 2.1);
    this.status('');
    await say(`Stand tall, ${name}! Paragon has answered your call! I have been watching you, and you have the heart of a true hero.`);
    if (!this.hero) return;
    const hair = H.hair?.(), V = hair?.group.position.constructor;
    if (hair) { hair.give(h.root.getWorldPosition(new V()).add(new V(0.3, 1.15, 0))); this.hero.gave = true; }
    await say(`Every hero before me poured their strength into this strand of golden light. Now I pass it to you. Lean in and take it!`);
    if (this.hero) this.caption('Talk to Paragon. Say “all for one” to send him away.');
  }
  /** You took the strand of light. */
  async hairTaken() {
    if (!this.hero || this.hero.ate) return; this.hero.ate = true;
    const m = `Ha ha! It is yours now, ${this.name || 'Mahdi'}! It grows stronger every time you train, every time you help someone, and every time you keep going when it gets hard.`;
    this.caption(m); await this.voice.speak(m);
  }
  heroContext() {
    return `Right now Mahdi said “One for All”: Paragon, a life-size hologram of an original hero BYTESTEIN made (white suit, teal visor and boots, gold emblem and belt), stands in front of him, and you speak AS Paragon, in first person, warm and booming, short sentences. ${this.hero?.gave ? 'Paragon has handed him a strand of golden light that carries the strength of every hero before him' + (this.hero.ate ? ', and he has taken it.' : '; he has not taken it yet.') : ''} Stay in character until he says “All for One”. It is a fun, heartfelt moment; never claim real powers.`;
  }
  /** “All for one”: Paragon leaves. */
  async allForOne(command) {
    const say = async (m) => { this.caption(m); await this.voice.speak(m); };
    this.caption(command, 'user');
    if (!this.hero) return say(`There is no one to send away, ${this.title}. Say “one for all” to call Paragon.`);
    const h = this.hero.h; this.hero = null;
    this.ui.holo.hair?.()?.hide();
    await say(`Then I will rest. Keep that light burning, ${this.name || 'Mahdi'}. Until next time!`);
    if (h && this.ui.holo.all().includes(h)) this.ui.holo.close(h);
  }

  /** "Spawn the panels", "show my dashboard" / "hide the panels", "only the sphere". They never come out by themselves. */
  async panelsCommand(command) {
    const c = command.toLowerCase().replace(/[.!?,]/g, '').trim();
    if (/^(?:hey |ok |okay )?(?:byte(?:stein)? )?one for all$/.test(c)) { await this.oneForAll(command); return true; }
    if (/^(?:hey |ok |okay )?(?:byte(?:stein)? )?all for one$/.test(c)) { await this.allForOne(command); return true; }
    if (this.hero && /^(?:i (?:ate|took|have taken|caught) (?:it|the hair|the light)|(?:eat|take|grab) (?:it|the hair|the light)|(?:i'm|i am) (?:eating|taking) it|i (?:got|have) it)$/.test(c)) { this.caption(command, 'user'); if (this.ui.holo.hair?.()?.take()) await this.hairTaken(); else if (!this.hero.ate) await this.hairTaken(); return true; }
    // "go back to the main screen": nothing in front of you but the sphere
    if (/^(?:(?:go |take me |bring me |get me |return |head |come )?(?:back )?(?:to )?(?:the |my )?(?:main|home|start)(?: screen| page| view| menu)?|(?:return|go back|back) to (?:the )?sphere(?: only)?|home|go home|main screen|back to (?:the )?(?:main|home|start)(?: screen)?|close (?:it all|everything|all)|clear (?:it all|everything)|just (?:the|you|the sphere)|only (?:the )?sphere|sphere only|clear (?:my |the )?(?:view|screen))$/.test(c)) {
      this.caption(command, 'user'); this.goHome();
      const m = `Of course, ${this.title}.`; this.caption(m); await this.voice.speak(m); this.caption('');
      return true;
    }
    const what = '(?:the |my |all (?:the |my )?)?(?:panels?|dashboard|interface|widgets?|everything|screens?|hud|windows|console|controls?|control (?:bar|panel|console)|bar|toolbar|menu)';
    const out = new RegExp(`^(?:please )?(?:spawn|show(?: me)?|bring (?:up|out|back)|open|deploy|summon|give me|put up|turn on|activate)\\s+${what}(?: again| back| out| up)?(?: please)?$`).test(c) || /^(?:spawn|summon) (?:them|it)$/.test(c);
    const back = new RegExp(`^(?:please )?(?:hide|close|clear|remove|put away|retract|collapse|dismiss|turn off|minimi[sz]e)\\s+${what}(?: please)?$`).test(c) || /^(?:clear (?:my |the )?view|just (?:the|you|the sphere)|only (?:the )?sphere|sphere only)$/.test(c);
    if (!out && !back) return false;
    this.caption(command, 'user');
    const changed = this.ui.spawnPanels(out);
    const m = out ? (changed ? `Right away, ${this.title}.` : `They're already up, ${this.title}.`) : (changed ? `Done, ${this.title}.` : `They're already put away, ${this.title}.`);
    this.caption(m); await this.voice.speak(m);
    return true;
  }

  /** The main screen: holograms, console, windows, pictures, 360° views and the map all put away; only the sphere stays. */
  goHome() {
    this.idea && (clearTimeout(this.idea.timer), this.idea = null);
    this.ui.holo?.closeAll?.();
    this.ui.cams?.wall.closeAll();
    this.ui.lab?.bench().closeAll(); // benches are saved; "open the lab" brings them back
    this.ui.model?.().close(); // the model is saved too
    this.ui.spawnPanels(false);
    this.ui.closeAllWindows?.();
    this.ui.perf?.()?.visible && this.ui.perf().show(false);
    if (state.travel) this.ui.travel('home');
    this.status('');
  }

  // ------------------------------------------------------------ holograms
  /** "Give me a holographic view of Burj Khalifa", "I have an idea…", "make it taller", "save it", "show my projects"… */
  async holoCommand(command) {
    const H = this.ui.holo;
    if (!H) return false;
    const c = command.toLowerCase().replace(/[.!?]+$/, '').replace(/^(?:please|can you|could you|would you)\s+/, '').trim();
    const say = async (m) => { this.caption(m); await this.voice.speak(m); };
    this.keepNext = !/\b(?:instead|replace (?:it|this|that)|swap (?:it|this|that)|only (?:show|this))\b/.test(c); // new holograms join the ones up; “instead” swaps
    // describing an idea: everything you say is part of it until "build it" (or you pause for a while)
    if (this.idea) {
      if (/^(?:cancel|never ?mind|forget (?:it|about it))\b/.test(c)) { clearTimeout(this.idea.timer); this.idea = null; this.status(''); await say(`Of course, ${this.title}. Forgotten.`); return true; }
      if (/^(?:that'?s it|that is it|that'?s all|that'?s everything|done|i'?m done|i'?m finished|build it|make it|create it|show (?:it to )?me|go ahead|let'?s see(?: it)?|project it)$/.test(c)) return this.buildIdea();
      this.caption(command, 'user');
      this.idea.text.push(command);
      this.status('TELL ME MORE · SAY “BUILD IT” WHEN YOU’RE DONE');
      clearTimeout(this.idea.timer); this.idea.timer = setTimeout(() => this.buildIdea(), 12000);
      return true;
    }
    let m = c.match(/^(?:so |ok |okay |byte )?(?:i have|i'?ve got|i got|got|here'?s) an? (?:new |little |big |cool )?idea\b[\s,.:-]*(.*)$/);
    if (m) {
      this.caption(command, 'user');
      this.idea = { text: m[1] ? [m[1]] : [], timer: null };
      if (m[1]) this.idea.timer = setTimeout(() => this.buildIdea(), 12000);
      this.status('I’M LISTENING · SAY “BUILD IT” WHEN YOU’RE DONE');
      await say(`I'm listening, ${this.title}. Tell me everything, and say “build it” when you're done.`);
      return true;
    }
    if (this.subject && /^(?:make|turn|show|put|give me|project)\s+(?:him|her|them|it|this|that|this picture|that picture|the picture|this photo|that photo)\s+(?:into |as |in )?(?:a )?(?:3d )?holo(?:gram|graphic)|^(?:a )?holo(?:gram)? of (?:him|her|them)$|^make (?:a )?holo(?:gram)? of (?:him|her|them|it|this|that)$/.test(c)) {
      this.caption(command, 'user'); await this.photoHologram(this.subject, this.subjectPick || 0); return true;
    }
    m = c.match(/holo(?:gram|graphic)(?:al)?(?:\s+(?:view|model|version|representation|projection|image|copy))?\s+of\s+(?:the\s+|a\s+|an\s+)?(.+)$/)
      || c.match(/^(?:show|give|make|build|project|display)\s+(?:me\s+)?(?:the\s+|a\s+|an\s+)?(.+?)\s+(?:as|in)\s+(?:a\s+)?holo(?:gram|graphic)/);
    if (m) { this.caption(command, 'user'); await this.showHologram(m[1]); return true; }
    if (/^(?:show|open|list|what are)\s+(?:me\s+)?(?:all\s+)?my\s+(?:old\s+|saved\s+|previous\s+)?(?:projects|ideas|holograms)$/.test(c) || /^(?:my )?projects$/.test(c)) {
      this.caption(command, 'user'); this.ui.openWindow('projects'); await say(`Here are your projects, ${this.title}.`); return true;
    }
    m = c.match(/^(?:open|load|show(?: me)?|bring (?:up|back)|continue(?: with)?|resume|go back to)\s+(?:my\s+|the\s+)?(.+?)\s+(?:project|idea|hologram)$/);
    if (m && !/^(?:old|saved|previous)$/.test(m[1])) {
      const pr = H.projects.find(m[1]);
      if (pr) { this.caption(command, 'user'); await this.openProject(pr); return true; }
    }
    if (/^(?:show|give|bring up|open|get|display|project)(?: me)?(?: the| a)? (?:holographic )?(?:globe|earth|world|planet(?: earth)?)(?: hologram)?$|^(?:the )?globe$|^where am i on the (?:globe|earth|map of the world)$/.test(c)) { this.caption(command, 'user'); await this.showGlobe(); return true; }
    if (/^(?:3d spawn|spawn (?:a |something|an? (?:new )?(?:hologram|design|model))|build (?:me )?something|new design)$/.test(c)) { this.caption(command, 'user'); await this.spawn3D(); return true; }
    if (await this.colourCommand(c, command)) return true;
    // the saved option: every hologram in colour (or orange) from now on
    const always = /\b(?:always|from now on|by default|every (?:hologram|time)|all (?:the )?holograms?)\b/.test(c);
    if (always && /\bcolou?r|\borange\b/.test(c)) {
      this.caption(command, 'user');
      const on = !/\b(?:orange|hologram colou?rs?|no colou?r|without colou?r|stop)\b/.test(c);
      savePrefs({ holoColour: on }); this.ui.holo.all?.().forEach((x) => { if (x.kind !== 'globe') x.trueColor = on ? 1 : 0; });
      await say(on ? `Done, ${this.title}. Holograms will appear in their true colours from now on.` : `Done, ${this.title}. Holograms will glow silver again from now on.`);
      return true;
    }
    const h = H.active();
    if (!h) return false;
    // ---- with a hologram up
    if (h.kind === 'globe' && /\b(?:zoom|closer|where i am|my location|find me|show me me|street)\b/.test(c) && !/zoom out|further|farther/.test(c)) {
      this.caption(command, 'user');
      if (!h.spec.loc) { await say(`I don't have your location yet, ${this.title}. Allow location for this page and I'll pin you.`); return true; }
      if (h.size >= 2.3 || /street|map/.test(c)) { this.ui.showMap?.(); await say(`Here is your street, ${this.title}, on the live map.`); return true; }
      h.faceLocation(); h.zoom(1.45); h.select('you', true); h.selected = 'you';
      await say(h.size >= 2.3 ? `There you are, ${this.title}: ${h.spec.loc.label || 'your pin'}. Say zoom in once more for your street.` : `Zooming in on you, ${this.title}.`); return true;
    }
    if (/\b(?:no|turn off|remove|without|stop|hide)\b.*\b(?:true|real|natural|actual) colou?rs?\b|\b(?:hologram|holographic|orange|warm) colou?rs?\b|back to (?:orange|the hologram|holographic)/.test(c)) { h.trueColor = 0; await say('Back to hologram colours.'); return true; }
    if (/\b(?:true|real|natural|actual|original|real-life) colou?rs?\b|in colou?r$|what colou?r is it really/.test(c)) { this.caption(command, 'user'); if (h.kind === 'globe') { await say(`The Earth is already in its true colours, ${this.title}.`); return true; } h.trueColor = 1; await say(`Here it is in its true colours, ${this.title}.`); return true; }
    // a person: life size, standing in front of you; turn them around
    if (/\b(?:life[- ]?size(?:d)?|real (?:life )?size|full size|actual size|true size|bring (?:him|her|them|it) to life|in real life)\b/.test(c) && !/\b(?:normal|small|back)\b/.test(c)) {
      this.caption(command, 'user');
      const d = h.spec.dims || {}, longest = Math.max(+d.length || 0, +d.width || 0, +d.height || 0, +d.depth || 0);
      if (h.kind !== 'photo' && h.kind !== 'globe' && longest) { // a thing at its real size (the model's longest side is its real longest side)
        if (longest > 30) { await say(`That one would be far too big for the room, ${this.title}.`); return true; }
        h.whole = 1; H.setLifeSize(h, longest); h.specsOn = false;
        await say(`Here it is at its real size, ${this.title}: ${d.length ? (+d.length).toFixed(2) + ' metres long and ' : ''}${(+d.height || longest).toFixed(2)} metres tall. Walk around it, or say “normal size” to put it back.`);
        return true;
      }
      if (h.kind !== 'photo') { await say(`Life size works for people and objects, ${this.title}; that one would be far too big for the room.`); return true; }
      const m = this.realHeight(h);
      if (h.snapshot && !h.wholeChecked) { // the picture stops before their feet: how much of them is in it?
        h.wholeChecked = true; this.status('MEASURING');
        const v = await Promise.race([visibleFraction(h.snapshot).catch(() => null), new Promise((ok) => setTimeout(() => ok(null), 6000))]);
        this.status('');
        if (v) h.whole = v;
      }
      H.setLifeSize(h, m); h.specsOn = false;
      const pr = h.body ? this.pronoun(this.subject) : 'it', sub = { him: 'he is', her: 'she is', them: 'they are', it: 'it is' }[pr];
      await say(`Here ${sub}, at life size: ${m.toFixed(2)} metres. Walk around ${pr}, or say “normal size” to put ${pr} back.`);
      return true;
    }
    if (h.lifeSize && /\b(?:normal|small(?:er)?|back to (?:the )?(?:normal|hologram|projector|small)|put (?:him|her|them|it) back|shrink)\b/.test(c)) { H.setLifeSize(h, 0); this.caption('Back on the projector.'); return true; }
    if (/\bturn (?:him|her|them|it) (?:a)?round\b|\bshow me (?:his|her|their|its) back\b|\bfrom (?:the )?(?:back|behind)\b|\bturn (?:him|her|them|it) to face me\b|\bface me\b/.test(c)) {
      h.autoSpin = false; h.setYaw?.(/face me/.test(c) ? 0 : (h.yaw || 0) + Math.PI) ?? (h.yaw = (h.yaw || 0) + Math.PI);
      if (h.body && /back|behind|around|round/.test(c) && !/face me/.test(c)) this.caption('The back is worked out from the front picture.');
      return true;
    }
    if (/\bwire ?frames?\b/.test(c)) { h.wire = /\b(?:off|hide|no|stop|remove)\b/.test(c) ? 0 : 1; return true; }
    if (/^(?:back to |show (?:it )?(?:as |in )?)?(?:the )?(?:dots|dotted|points|particles)(?: view| mode)?$/.test(c)) { h.wire = 0; return true; }
    if (/\b(?:hide|close|remove|no) (?:the )?specs?\b/.test(c)) { h.specsOn = false; return true; }
    if (/\bspecs?\b|\bspecifications?\b|\bdata ?sheet\b|\bstats\b/.test(c)) {
      this.caption(command, 'user'); h.specsOn = true;
      const f = (h.spec.facts || []).slice(0, 2).join('. ');
      await say(f ? `${f}.` : `Here are its specs, ${this.title}.`); return true;
    }
    if (/^(?:edit(?: it| this| mode| the (?:design|hologram|project|model))?|let me edit(?: it)?|start editing|enter edit mode|i want to edit (?:it|this))$/.test(c)) { this.caption(command, 'user'); await this.editAction('start'); return true; }
    if (h.editing && /^(?:done|done editing|stop editing|exit edit mode|finish(?:ed)? editing|that'?s good|save (?:the )?changes)$/.test(c)) { this.caption(command, 'user'); await this.editAction('done'); return true; }
    if (/^(?:delete|remove) (?:this|that|the selected) part$/.test(c) && h.selectedPart()) { this.caption(command, 'user'); await this.editAction('del'); return true; }
    if (/^(?:duplicate|copy) (?:this|that|it|the selected part)(?: part)?$/.test(c) && h.selectedPart()) { this.caption(command, 'user'); await this.editAction('dup'); return true; }
    if (/^undo(?: that| it)?$/.test(c) && h.history?.length > 1) { await this.editAction('undo'); return true; }
    if (/^(?:next|show me the next|swipe to the next)(?: design| project| one)?$/.test(c)) { this.swipeDesign(1); return true; }
    if (/^(?:previous|last|go back to the previous|back)(?: design| project| one)$/.test(c)) { this.swipeDesign(-1); return true; }
    if (/^(?:give me |make (?:me )?|show me |try |design )?(?:another|a different|a new|other) (?:design|version|variation|style|look)/.test(c)) { this.caption(command, 'user'); await this.variation(h, command); return true; }
    if (/^(?:close|hide|remove|dismiss|clear|turn off|get rid of)\s+(?:all\s+)?(?:the\s+|this\s+|that\s+|my\s+)?(?:holograms?|models?|projections?)$/.test(c) || /^close (?:it|them)$/.test(c)) {
      if (c === 'close it' && (this.ui.windowAt?.() || 0) > (h.shownAt || 0)) { this.caption(command, 'user'); this.ui.closeWindow(); await say(`Done, ${this.title}.`); return true; } // the window you opened last
      this.caption(command, 'user'); if (/all|holograms|models|them/.test(c)) H.closeAll(); else H.close(h); await say(`Done, ${this.title}.`); return true;
    }
    m = c.match(/^(?:save(?: it| this| that| the (?:project|hologram|idea|design))?(?: as| under the name)? ?(.*)|(?:call|name|rename) (?:it|this)(?: to)? (.+))$/);
    if (m && (/^save/.test(c) || m[2])) {
      this.caption(command, 'user');
      const name = (m[1] || m[2] || '').trim();
      if (name) h.spec.name = name.replace(/\b\w/g, (x) => x.toUpperCase()).slice(0, 40);
      H.save(h);
      await say(`Saved in your projects as ${h.spec.name}, ${this.title}.`); return true;
    }
    if (/^(?:put|move|bring) (?:the |my |all (?:the )?)?(?:holograms?|models?|it|them) back(?: in (?:place|front of me))?$|^reset (?:the )?hologram (?:places|positions)$/.test(c)) { this.caption(command, 'user'); H.resetPlaces(); await say(`Back in front of you, ${this.title}.`); return true; }
    if (/^how (?:do|can) i (?:move|grab|pick up|carry) (?:the |a )?(?:holograms?|it|this|them)/.test(c)) { this.caption(command, 'user'); await say(`Make a fist around it, ${this.title}, and it comes with your hand. Turn your hand to turn it, and open your hand to put it down. With a controller, point at it and hold the grip button; the thumbstick pushes it away or pulls it closer.`); return true; }
    if (/^(?:spin|rotate|turn) (?:it|this|the hologram|the model)(?: around| slowly)?$|^(?:start|keep) (?:spinning|rotating)$/.test(c)) { h.autoSpin = true; await say('Rotating.'); return true; }
    if (/^stop (?:spinning|rotating|turning)(?: it)?$|^(?:hold|freeze) (?:it|still)$/.test(c)) { h.autoSpin = false; await say('Holding it still.'); return true; }
    if (/^(?:make (?:it|the hologram|the model) )?(?:bigger|larger)$|^zoom in$|^enlarge(?: it)?$|^scale (?:it )?up$/.test(c)) { h.zoom(1.3); return true; }
    if (/^(?:make (?:it|the hologram|the model) )?smaller$|^zoom out$|^shrink it$|^scale (?:it )?down$/.test(c)) { h.zoom(1 / 1.3); return true; }
    if (/^(?:explode it|take it apart|separate (?:the )?parts|show (?:me )?(?:the )?(?:layers|parts|inside)|open it up|exploded view)$/.test(c)) { h.explode(1); await say('Here are its parts.'); return true; }
    if (/^(?:put it (?:back )?together|assemble it|close it up|back together|collapse it)$/.test(c)) { h.explode(0); return true; }
    if (/^reset(?: it| the view| the hologram)?$/.test(c)) { h.explode(0); h.size = 1; h.setYaw(0.6); h.autoSpin = true; return true; }
    if (/^(?:combine|merge|join|put together) (?:them|these|both|the (?:two )?holograms|the two)/.test(c) && H.all().length > 1) {
      const all = H.all(); this.caption(command, 'user'); await this.combine(all[all.length - 2], all[all.length - 1]); return true;
    }
    if (/^(?:tell me about (?:it|this hologram|the hologram)|info|information|give me (?:the )?(?:info|facts))$/.test(c) && !h.selectedPart()) { this.caption(command, 'user'); await this.holoInfo(h); return true; }
    m = c.match(/^(?:select|highlight|point (?:at|to)|show me) (?:the )?(.+)$/);
    if (m) {
      const part = h.spec.parts.find((p) => (p.label || '').toLowerCase() === m[1]) || h.spec.parts.find((p) => (p.label || '').toLowerCase().includes(m[1]) || m[1].includes((p.label || '').toLowerCase()));
      if (part) { this.caption(command, 'user'); await this.holoTap(h, part, true); return true; }
    }
    // changing it ("add a pool on the roof", "make this part taller", "paint the roof gold"): the AI redraws it
    if (/^(?:add|remove|delete|change|replace|move|paint|colou?r|extend|raise|lower|widen|stretch|attach|double|swap|put|give it|turn (?:it|this|the)|make (?:it|this|that|the)\b)/.test(c) && !/^make (?:me|a|an)\b/.test(c)) {
      this.caption(command, 'user'); await this.editHologram(h, command); return true;
    }
    return false;
  }

  /** "Show me Japan", "zoom into Tokyo", "where is Lebanon": the Earth turns to it, outlines it and says what it's like there now. */
  async placeCommand(command) {
    const c = command.toLowerCase().replace(/[.!?]+$/, '').replace(/^(?:hey |ok |okay )?byte(?:stein)?,?\s*/, '').trim();
    const H = this.ui.holo, globeUp = H.all?.().find((x) => x.kind === 'globe');
    if (globeUp && /^(?:zoom out|show (?:me )?the whole (?:earth|world|globe)|whole (?:earth|world)|reset the (?:globe|earth))$/.test(c)) {
      this.caption(command, 'user'); globeUp.size = 1; globeUp.autoSpin = true; globeUp.tiltT = 0; globeUp.showPlace(null, null); globeUp.selected = null;
      this.placeFocus = null; await this.voice.speak(`The whole Earth, ${this.title}.`); return true;
    }
    const m = c.match(/^(?:show me|zoom (?:in )?(?:into|to|on)|zoom in on|find|where(?:'s| is)|select|highlight|point (?:to|at)|go to)\s+(?:the country of |the city of |the )?(.+?)(?:\s+on the (?:globe|earth|map|world))?$/);
    if (!m || /^(?:pictures?|photos?|images?|my |me |a |an |how |what |the weather|weather|cameras?|live)/.test(m[1])) return false;
    await geo().catch(() => null);
    const place = findPlace(m[1]);
    if (!place) return false;
    if (/^go to /.test(c) && !globeUp) return false; // "go to Paris" without the Earth up is a trip (360°)
    this.caption(command, 'user');
    let h = globeUp;
    if (!h) { h = H.show(H.earth()); h.spec.loc = H.you?.() || null; if (h.spec.loc) h.setLocation(h.spec.loc); }
    H.setActive?.(h);
    await this.focusPlace(h, place);
    return true;
  }

  async focusPlace(h, place, speak = true) {
    const k = place.k, city = place.type === 'city' ? { name: place.city[0], cc: place.city[1], lon: place.city[2], lat: place.city[3] } : null;
    const lat = city ? city.lat : k.c[1], lon = city ? city.lon : k.c[0];
    const ext = k ? Math.max(k.b[2] - k.b[0], (k.b[3] - k.b[1]) * 1.3) : 20;
    h.focusOn(lat, lon, city ? 2.4 : Math.max(1.15, Math.min(2.4, 2.75 - Math.log2(Math.max(1, ext)) * 0.32)));
    h.showPlace(k, city);
    const name = city ? city.name : k.n, where = city ? `${city.name}, ${countryName(city.cc)}` : k.n;
    const part = { id: 'place', label: where, info: `${Math.abs(lat).toFixed(2)}°${lat < 0 ? 'S' : 'N'}, ${Math.abs(lon).toFixed(2)}°${lon < 0 ? 'W' : 'E'}` };
    h.spec.parts = [...h.spec.parts.filter((p) => p.id !== 'place'), part]; h.selected = 'place'; h.label.userData.key = '';
    this.placeFocus = { h, lat, lon, name, city, k, cc: city?.cc || k?.cc };
    this.caption(where);
    const capCity = !city && k?.capital ? (await geo()).cities.find((x) => x[0] === k.capital && x[5]) : null; // the weather where people live
    let info = null; try { info = await placeInfo(capCity ? capCity[3] : lat, capCity ? capCity[2] : lon); } catch (e) { console.warn('place info', e); }
    const capital = !city && k?.capital ? k.capital : null, wx = info ? (WEATHER[info.code] || '').toLowerCase() : '';
    if (info) { part.info = `${info.time} local · ${Math.round(info.temp)}°C · ${WEATHER[info.code] || ''}${capital ? ' · capital ' + capital : ''}`; h.label.userData.key = ''; }
    const line = `${name}${capital ? `, capital ${capital}` : ''}. ` + (info ? `It's ${info.time}${capCity ? ' in ' + k.capital : ' there'}, ${Math.round(info.temp)} degrees${wx ? ' and ' + wx : ''}.` : '')
      + (city && localKeys().windy ? ' Bringing up its public cameras.' : '');
    this.caption(line);
    const cams = city && localKeys().windy ? this.showCams({ lat, lon, label: city.name, quiet: true }) : null;
    if (speak) await this.voice.speak(line);
    await cams;
  }

  // ------------------------------------------------------------ the electronics lab
  async labCommand(command) {
    const L = this.ui.lab; if (!L) return false;
    const B = L.bench(), C = L.circuit, c = command.toLowerCase().replace(/[.!?]+$/, '').replace(/^(?:hey |ok |okay )?byte(?:stein)?,?\s*/, '').trim();
    const say = async (m) => { this.caption(m); await this.voice.speak(unitsSpoken(m)); }; // the caption keeps the symbols; the voice says the words
    const user = () => this.caption(command, 'user');
    const lab = () => B.active;
    // opening, workspaces, closing
    if (/\b(?:open|start|show|bring up|go to|launch|take me to)\b.*\b(?:electronics?|electrical|circuits?|arduino|engineering)\b.*\b(?:lab|labs|workspace|bench|workshop)\b|^(?:the )?(?:electronics|arduino|circuit) (?:lab|bench|workspace)$/.test(c)) {
      user(); const had = B.open, l = B.openLab(); const n = l.ws.comps.length;
      await say(had ? `The lab is open, ${this.title}.` : n ? `${l.ws.name} is back on the bench as you left it, ${this.title}.` : `Your electronics bench is ready, ${this.title}: a full-size breadboard. Tell me what to build, or ask for parts.`);
      return true;
    }
    let m = c.match(/^(?:open |make |start |create |give me )?(?:a )?(?:new|another|second|third|fresh) (?:electronics )?(?:workspace|bench|lab)(?: (?:called|named) (.+))?$/);
    if (m) { user(); const l = B.openLab({ fresh: true, name: m[1] ? m[1].replace(/\b\w/g, (x) => x.toUpperCase()) : null }); await say(`${l.ws.name} is open beside the others, ${this.title}.`); return true; }
    if (!B.open && /\b(?:build|make|design|wire up|create|show me)\b.*\b(?:circuit|breadboard|arduino|led circuit|traffic light)\b/.test(c)) { B.openLab(); }
    if (!B.open) return false;
    m = c.match(/^(?:switch|go|move) to (?:the )?(?:workspace |bench )?(.+)$/);
    const savedName = (x) => B.saved().find((w) => w.name.toLowerCase() === x.trim() || w.name.toLowerCase() === `workspace ${x.trim()}`)?.name;
    if (m && (B.find(m[1]) || savedName(m[1]))) {
      user(); const open = B.find(m[1]); if (open) B.setActive(open); else B.openLab({ name: savedName(m[1]) });
      await say(`${B.active.ws.name}, ${this.title}.`); return true;
    }
    if (/^(?:close|hide|exit|leave) (?:the |this |all )?(?:electronics )?(?:labs?|workspaces?|benches?|bench)(?: workspaces?)?$/.test(c)) {
      user(); const all = /\ball\b|labs|workspaces|benches/.test(c); all ? B.closeAll() : B.close(); await say(`Closed and saved, ${this.title}.`); return true;
    }
    if (/^(?:clear|empty|reset) (?:the |this |my )?(?:bench|breadboard|board|circuit|workspace)$/.test(c)) { user(); C.apply(lab().ws, { op: 'clear' }); lab().selected = null; lab().refresh(); await say(`The bench is clear, ${this.title}.`); return true; }
    if (/\b(?:life|real|actual|true) size\b/.test(c)) { user(); lab().setMag(1); await say(`Life size, ${this.title}: exactly as big as the real parts. Come close to see the holes.`); return true; }
    if (/\b(?:magnif\w*|bigger|zoom in|enlarge|larger)\b/.test(c) && !/\bresist|led\b/.test(c)) { user(); lab().setMag(Math.min(5, lab().mag * 1.6)); await say(`Magnified ${lab().mag.toFixed(1)} times, ${this.title}.`); return true; }
    if (/\b(?:smaller|zoom out|shrink)\b/.test(c)) { user(); lab().setMag(Math.max(1, lab().mag / 1.6)); await say(`Done, ${this.title}.`); return true; }
    const ws = lab().ws, mcu = ws.comps.find((x) => x.type in C.BOARDS_MCU);
    const after = async (prefix) => { lab().refresh(); const line = [prefix, this.labSummary(lab())].filter(Boolean).join(' '); await say(line); };
    // what-if: try the change on a copy, simulate both, say what would be different; the bench stays as it is
    const wi = c.match(/^(?:what (?:if|would happen if|happens if|about if)|suppose|imagine|let'?s say|hypothetically,?) (.+)$/);
    if (wi && ws.comps.length) { user(); const orig = command.replace(/[.!?]+$/, '').match(/(?:what (?:if|would happen if|happens if|about if)|suppose|imagine|let'?s say|hypothetically,?) (.+)$/i); await this.labWhatIf(lab(), orig ? orig[1] : wi[1]); return true; }
    if (this.pendingWhatIf && Date.now() - this.pendingWhatIf.at < 300000 && this.pendingWhatIf.lab === lab() && /^(?:do it|do that|apply (?:it|that|the change)|make (?:it|that|the) (?:change|so)|go ahead|yes,? (?:do it|apply it|change it)|use (?:it|that))$/.test(c)) {
      user(); const P = this.pendingWhatIf; this.pendingWhatIf = null; Object.assign(ws, JSON.parse(JSON.stringify(P.copy))); await after(`Done, ${this.title}: ${P.what}.`); return true;
    }
    // the wider parts bin, by voice: quick and exact (the simulator does the rest)
    const part = (type) => ws.comps.find((x) => x.id === lab().selected && type.includes(x.type)) || ws.comps.find((x) => type.includes(x.type));
    const setPart = async (x, op, said) => { user(); const r = C.apply(ws, { op: 'set', id: x.id, ...op }); if (r.error) { await say(`${r.error}, ${this.title}.`); return true; } await after(said); return true; };
    let q = c.match(/^(?:set|make|change|turn) (?:the )?(?:room )?(?:light|sunlight|sun|brightness)(?: level)? (?:to |at )?(\d{1,3}) ?(?:%|percent)$/);
    if (q && part(['ldr', 'solar'])) return setPart(part(['ldr', 'solar']), { light: Math.min(100, +q[1]) / 100 }, `Light at ${q[1]}%.`);
    if (/^(?:cover|block|shade) (?:the )?(?:ldr|light sensor|photoresistor|solar panel|panel)|^(?:turn|switch) (?:off )?the lights? off$|^make it dark$/.test(c) && part(['ldr', 'solar'])) return setPart(part(['ldr', 'solar']), { light: 0.02 }, 'Covered: almost dark.');
    if (/^(?:shine|point) (?:a |the |my )?(?:light|torch|flashlight|lamp) (?:on|at) |^(?:full|bright) (?:sun|sunlight|light)$|^make it bright$/.test(c) && part(['ldr', 'solar'])) return setPart(part(['ldr', 'solar']), { light: 1 }, 'Bright light on it.');
    q = c.match(/^(?:heat|warm|cool|chill|set|bring|take) (?:up |down )?(?:the )?(?:thermistor|temperature|sensor)? ?(?:up |down )?(?:to|at) (-?\d{1,3}) ?(?:°|degrees?)? ?(?:c|celsius)?$/);
    if (q && part(['thermistor'])) return setPart(part(['thermistor']), { temp: +q[1] }, `${part(['thermistor']).id} at ${q[1]} °C.`);
    q = c.match(/^(?:flip|toggle|turn|switch|slide|set) (?:the )?(?:slide |toggle |on.?off )?switch(?: (on|off))?$|^(?:turn|switch) (on|off) the (?:slide |toggle )?switch$/);
    if (q && part(['switch'])) { const x = part(['switch']), on = q[1] || q[2] ? (q[1] || q[2]) === 'on' : !x.on; return setPart(x, { on }, `${x.id} ${on ? 'on' : 'off'}.`); }
    if (/^(?:replace|change|reset|swap) (?:the )?(?:blown )?fuse$/.test(c) && part(['fuse'])) return setPart(part(['fuse']), { replace: true }, `New fuse in, ${this.title}.`);
    q = c.match(/^(?:set|turn|put|change) (?:the )?(?:bench )?(?:power )?supply (?:up |down )?(?:to )?(\d+(?:\.\d+)?) ?(?:v|volts?)$/);
    if (q && part(['supply'])) return setPart(part(['supply']), { volts: +q[1] }, `Supply at ${q[1]} volts.`);
    q = c.match(/^(?:set|change) (?:the )?(?:current )?limit (?:to )?(\d+(?:\.\d+)?) ?(m?a|amps?|milliamps?)$/);
    if (q && part(['supply'])) return setPart(part(['supply']), { amps: /^m/.test(q[2]) ? +q[1] / 1000 : +q[1] }, 'Current limit set.');
    q = c.match(/^(?:set|move|turn|put) (?:the )?servo (?:to )?(\d{1,3}) ?(?:°|degrees?)$|^(?:set|make) (?:pin )?d?(\d{1,2}) (?:to |a )?servo(?: (?:at|to) (\d{1,3}) ?(?:°|degrees?)?)?$/);
    if (q && mcu) { user(); let pin = q[2], angle = +(q[1] || q[3] || 90);
      if (!pin) { const sv = part(['servo']); const res = lab().result.on.comps[sv?.id]; pin = res?.angle != null ? ws.comps.flatMap((m2) => Object.entries(m2.pins || {})).find(([, st]) => st.mode === 'servo')?.[0] : null; }
      if (!pin) { await say(`Which pin drives the servo, ${this.title}? Say “set pin 9 to servo at 90 degrees”.`); return true; }
      const r = C.apply(ws, { op: 'pin', pin, mode: 'servo', angle }); if (r.error) { await say(`${r.error}, ${this.title}.`); return true; } await after(`Servo signal on ${r.pin}, ${angle}°.`); return true; }
    // the multimeter: voltage at a point (from ground) or between two points, current through a part
    q = c.match(/^(?:measure|check|read|what(?:'s| is)) (?:the )?(voltage|volts|current|amps|resistance)(?: (?:at|on|of|across|through|in|between) (.+))?$/);
    if (q && q[2] && ws.comps.length) { user(); const res = lab().result.on, pt = (x) => { const t = x.trim().replace(/^(?:hole |the |pin )/, '').replace(/\s+/g, ''); const pinM = t.match(/^d?(\d{1,2})$/); return pinM && mcu ? `${mcu.id}.D${pinM[1]}` : /^(?:5v|3v3|3\.3v|gnd|ground)$/.test(t) && mcu ? `${mcu.id}.${t.replace(/ground/, 'GND').replace(/3\.3v/, '3V3').toUpperCase()}` : t; };
      const vAt = (x) => { const r0 = C.resolvePoint(ws, pt(x)); if (r0.error) return { err: r0.error }; const n = res.nodeOfPoint(r0.hole || r0.pin); return { v: res.nodes[n] ?? 0, name: r0.hole || r0.pin }; };
      if (/^(?:voltage|volts)$/.test(q[1])) {
        const two = q[2].split(/\s+and\s+/); const a = vAt(two[0]), b = two[1] ? vAt(two[1]) : null;
        const idPart = ws.comps.find((x) => x.id.toLowerCase() === q[2].trim().replace(/^the /, '')); if (idPart && res.comps[idPart.id]) { await say(`${idPart.id}: ${C.fmtV(res.comps[idPart.id].v)} across it, ${this.title}.`); return true; }
        if (a.err || b?.err) { await say(`${a.err || b.err}, ${this.title}.`); return true; }
        await say(b ? `${C.fmtV(a.v - b.v)} between ${a.name} and ${b.name}, ${this.title}.` : `${C.fmtV(a.v)} at ${a.name}, measured from ground, ${this.title}.`); return true;
      }
      const x = ws.comps.find((y) => y.id.toLowerCase() === q[2].trim().replace(/^the /, '')) || ws.comps.find((y) => q[2].includes(y.type));
      if (!x || !res.comps[x.id]) { await say(`Name the part, ${this.title}: say “measure the current through R1”.`); return true; }
      if (/^resistance$/.test(q[1])) { const R0 = x.value && typeof x.value === 'number' ? x.value : null; await say(R0 ? `${x.id} measures ${C.fmtOhms(R0)}, ${this.title} (with the power off).` : `I can measure resistance on resistors and potentiometers, ${this.title}.`); return true; }
      lab().select(x.id); await say(`${C.fmtA(Math.abs(res.comps[x.id].i))} through ${x.id}, ${this.title}.`); return true;
    }
    // pins, by voice: quick and exact
    m = c.match(/^(?:turn|switch|set|put|make) (?:digital )?(?:pin )?d?(\d{1,2}) (?:to )?(on|off|high|low)$/);
    if (!m) { const m2 = c.match(/^(?:turn|switch) (on|off) (?:digital )?(?:pin )?d?(\d{1,2})$/); if (m2) m = [m2[0], m2[2], m2[1]]; }
    if (m && mcu) { user(); const pin = m[1], on = /on|high/.test(m[2]); const r = C.apply(ws, { op: 'pin', pin, mode: on ? 'high' : 'low' }); if (r.error) { await say(`${r.error}, ${this.title}.`); return true; } await after(`Pin ${pin} ${on ? 'high' : 'low'}.`); return true; }
    m = c.match(/^(?:make )?(?:pin )?(?:d)?(\d{1,2})? ?blink(?: pin)?(?: d)?(?: (\d{1,2}))?(?:(?: once)? every ([\d.]+|half a|a) ?(seconds?|second|ms|milliseconds?)?)?$/);
    if (m && mcu && (m[1] || m[2] || ws.comps.some((x) => x.type === 'led'))) {
      user(); const pin = m[1] || m[2] || '13'; let per = 1;
      if (m[3]) per = m[3] === 'half a' ? 0.5 : m[3] === 'a' ? 1 : +m[3]; if (/^ms|milli/.test(m[4] || '')) per /= 1000;
      const r = C.apply(ws, { op: 'pin', pin, mode: 'blink', period: per }); if (r.error) { await say(`${r.error}, ${this.title}.`); return true; }
      await after(`Pin ${pin} blinks every ${per} second${per === 1 ? '' : 's'}.`); return true;
    }
    m = c.match(/^(?:set|dim|put) (?:pin )?d?(\d{1,2}) (?:to )?(\d{1,3}) ?(?:%|percent)$/);
    if (m && mcu) { user(); const r = C.apply(ws, { op: 'pin', pin: m[1], mode: 'pwm', duty: +m[2] / 100 }); if (r.error) { await say(`${r.error}, ${this.title}.`); return true; } await after(`Pin ${m[1]} at ${m[2]} percent, by PWM.`); return true; }
    m = c.match(/^(press|push|hold|release|let go of) (?:the )?(?:push )?(?:button|switch)(?: (\w+))?$/);
    if (m) { user(); const r = C.apply(ws, { op: 'press', id: m[2] && /\d/.test(m[2]) ? m[2] : null, pressed: !/release|let go/.test(m[1]) }); if (r.error) { await say(`${r.error}, ${this.title}.`); return true; } await after(/release|let go/.test(m[1]) ? 'Released.' : 'Pressed.'); return true; }
    // readings: always from the simulator
    m = c.match(/\b(current|voltage|power|reading|readings)\b.*\b(?:through|across|of|at|in|on|for)\b (?:the )?(.+)$/);
    if (m) {
      const who = this.labFind(lab(), m[2]);
      if (who) { user(); lab().select(who.id); await say(this.labReading(lab(), who.id)); return true; }
    }
    // "what does U1 read", "what is M1 doing", "how is Q1", "check LED2", "U2?": any question that names a part on the bench
    m = c.match(/^(?:what(?:'s| is| does)|how(?:'s| is)|check|status of|tell me about|and)?\s*(?:the )?([a-z]+\d+)\b(?:\s+(?:read|reading|doing|showing|show|at|now|say|saying))?\??$/);
    if (m && ws.comps.some((x) => x.id.toLowerCase() === m[1].toLowerCase())) { const id = ws.comps.find((x) => x.id.toLowerCase() === m[1].toLowerCase()).id; user(); lab().select(id); await say(this.labReading(lab(), id)); return true; }
    m = c.match(/^what (?:does|is) (?:pin )?a(\d)(?: read(?:ing)?)?$/);
    if (m && mcu) { user(); const v = lab().result.on.nodes[`${mcu.id}.A${m[1]}`] ?? 0; await say(`A${m[1]} reads about ${Math.round(Math.max(0, Math.min(5, v)) / C.BOARDS_MCU[mcu.type].vcc * 1023)}, ${this.title}: ${v.toFixed(2)} volts.`); return true; }
    if (/\b(?:why|what'?s wrong|troubleshoot|debug|check (?:my|the|this) (?:circuit|wiring|board)|is (?:it|this|my circuit) (?:right|correct|safe|ok)|simulate|run the simulation|test (?:my|the|this) circuit|explain (?:the|my|this) circuit)\b/.test(c)) {
      user(); lab().refresh(); const r = lab().result;
      if (!ws.comps.length) { await say(`The bench is empty, ${this.title}.`); return true; }
      const bad = r.issues.filter((i) => i.level !== 'info');
      if (!bad.length) { await say(`I ran the simulation, ${this.title}: no problems. ${this.labSummary(lab())}`); return true; }
      await say(`I ran the simulation, ${this.title}. ${bad.slice(0, 2).map((i) => i.text).join(' ')}${bad.length > 2 ? ` And ${bad.length - 2} more on the board behind it.` : ''}`);
      return true;
    }
    if (/\b(?:write|make|give me|generate|create)\b.*\b(?:code|sketch|program)\b/.test(c)) {
      user(); this.status('Writing the sketch…');
      try { const r = await writeSketch({ bench: C.describe(ws, lab().result), request: command }); this.ui.notifyFiles?.([r.file]); await say(`${r.say} It's saved in Documents as ${r.file.path.split('/').pop()}, ${this.title}.`); }
      catch (e) { await say(e.message || `I couldn't write it just now, ${this.title}.`); }
      finally { this.status(''); }
      return true;
    }
    // anything else about parts and wiring: the AI plans the changes, the simulator checks them
    this.focus = 'lab';
    if ((this.ui.model?.().open || /\b(?:cube|cuboid|cylinder|sphere|ball|cone|torus|donut|pyramid|wedge|3d model|3d print\w*|stl|cad)\b/.test(c)) && !/\b(?:led|leds|resistor|arduino|uno|nano|mega|esp32|raspberry|button|battery|pin|breadboard|circuit|potentiometer|buzzer|diode|capacitor|rail|gnd|5v|wire)\b/.test(c)) return false;
    if (!/\b(?:add|put|place|connect|wire|plug|remove|take out|delete|move|build|make|create|design|replace|change|swap|use|insert|led|leds|resistor|arduino|uno|nano|mega|esp32|raspberry|button|battery|pin|breadboard|circuit|potentiometer|pot|buzzer|diode|capacitor|rail|ground|gnd|5v|volts?|ohms?|traffic light)\b/.test(c)) return false;
    user(); this.status('Planning the circuit…');
    try {
      let plan = await designCircuit({ request: command, bench: C.describe(ws, lab().result) }), errors = [];
      const tryOps = (ops) => { const copy = JSON.parse(JSON.stringify(ws)), errs = []; for (const op of ops) { const r = C.apply(copy, op); if (r.error) errs.push(`${JSON.stringify(op)} → ${r.error}`); } return { copy, errs }; };
      let t = tryOps(plan.ops);
      if (t.errs.length) { plan = await designCircuit({ request: command, bench: C.describe(ws, lab().result), fix: t.errs.join('; ') }); t = tryOps(plan.ops); }
      errors = t.errs;
      if (!plan.ops.length) { await say(plan.say || `I'm not sure what to change, ${this.title}.`); return true; }
      Object.assign(ws, t.copy); // apply what worked
      await after(plan.say + (errors.length ? ` ${errors.length} change${errors.length > 1 ? 's' : ''} didn't fit: ${errors[0].split('→ ')[1]}.` : ''));
    } catch (e) { await say(e.message || `I couldn't plan that circuit just now, ${this.title}.`); }
    finally { this.status(''); }
    return true;
  }
  // ------------------------------------------------------------ 3D modelling
  async modelCommand(command) {
    const getStage = this.ui.model; if (!getStage) return false;
    const M = getStage(), c = command.toLowerCase().replace(/[.!?]+$/, '').replace(/^(?:hey |ok |okay )?byte(?:stein)?,?\s*/, '').trim();
    const say = async (m) => { this.caption(m); await this.voice.speak(unitsSpoken(m.replace(/(\d) ?cm³/g, '$1 cubic centimetres'))); };
    const user = () => this.caption(command, 'user');
    const SHAPES = '(cube|box|block|plate|cylinder|disc|disk|rod|tube|pipe|sphere|ball|cone|torus|ring|donut|pyramid|wedge|hexagonal prism|hex prism)';
    const toMm = (v, u) => +v * (/^c/.test(u || '') ? 10 : /^m(?!m|il)/.test(u || '') && !/^mm|^milli/.test(u) ? 1000 : /^in/.test(u || '') ? 25.4 : 1);
    // opening / closing
    if (/^(?:open|show|start) (?:the )?(?:3d )?(?:modell?er|modell?ing|cad)(?: (?:studio|workspace|mode))?$/.test(c)) { user(); if (!M.open) M.start(M.saved()[0] || newModel()); this.focus = 'model'; await say(`The modelling stage is ready, ${this.title}. Tell me a shape: a cube, a 60 millimetre cylinder, anything.`); return true; }
    let m = c.match(new RegExp(`^(?:create|make|build|design|model|give me|draw|start with|new)(?: me)? (?:a |an )?(?:new )?(?:(\\d+(?:\\.\\d+)?) ?(mm|millimet\\w*|cm|centimet\\w*|m|met\\w*|inch\\w*|in)? )?${SHAPES}$`));
    const wantsModel = /\b(?:3d model|3d print|3d printed|cad|model (?:a|an|me)|design a part|printable)\b/.test(c);
    if (!M.open && !m && !wantsModel) return false;
    if (/^(?:close|hide|exit) (?:the )?(?:3d )?(?:model|modell?er|modell?ing|cad)$/.test(c) && M.open) { user(); M.close(); this.focus = null; await say(`Saved and closed, ${this.title}.`); return true; }
    if (m) { // a simple shape: straight away, no waiting
      user(); if (!M.open || /^new|\bnew\b/.test(c) || !M.model.shapes.length) M.start(newModel(`Model ${M.saved().length + 1}`)); this.focus = 'model';
      const d = m[1] ? toMm(m[1], m[2]) : 50, kind = /cube|box|block|plate/.test(m[3]) ? 'box' : /sphere|ball/.test(m[3]) ? 'sphere' : /torus|ring|donut/.test(m[3]) ? 'torus' : /cone/.test(m[3]) ? 'cone' : /pyramid/.test(m[3]) ? 'pyramid' : /wedge/.test(m[3]) ? 'wedge' : /hex/.test(m[3]) ? 'hexprism' : 'cylinder';
      const size = kind === 'torus' ? [d, d * 0.25, d] : kind === 'cylinder' && /disc|disk/.test(m[3]) ? [d, d * 0.15, d] : kind === 'cylinder' && /rod/.test(m[3]) ? [d * 0.2, d, d * 0.2] : [d, /plate/.test(m[3]) ? d * 0.1 : d, d];
      M.change((mm) => applyOps(mm, [{ op: 'add', shape: { kind, size, label: m[3], wall: /tube|pipe/.test(m[3]) ? d * 0.08 : 0, open: /tube|pipe/.test(m[3]) ? ['top', 'bottom'] : [] } }]));
      M.selected = M.model.shapes.at(-1).id; M.rebuild();
      const st = M.stats(); await say(`A ${m[3]}, ${st.dims}, ${this.title}.`); return true;
    }
    if (!M.open) { M.start(newModel(`Model ${M.saved().length + 1}`)); }
    this.focus = 'model';
    const sel = () => M.model.shapes.find((x) => x.id === M.selected) || M.model.shapes.at(-1);
    const done = async (line) => { const st = M.stats(); await say(`${line}${st ? ` Now ${st.dims}.` : ''}`); };
    const edit = async (ops, line) => { const errs = []; M.change((mm) => { errs.push(...applyOps(mm, ops, M.selected)); }); if (errs.length) { await say(`I couldn't: ${errs[0]}, ${this.title}.`); return true; } await done(line); return true; };
    if (/^undo(?: that| it| the last (?:change|one))?$/.test(c)) { user(); await say(M.undoLast() ? `Undone, ${this.title}.` : `There's nothing to undo, ${this.title}.`); return true; }
    if (!M.model.shapes.length && !wantsModel && !/\b(?:add|make|create|build|design|model)\b/.test(c)) return false;
    // quick edits
    m = c.match(/^(?:round|fillet|soften|smooth)(?: off)? (?:the |all the |its )?(?:edges|corners)(?: (?:by|to|with) (\d+(?:\.\d+)?) ?(mm|cm)?)?$/);
    if (m) { user(); const s = sel(); if (!s || s.kind !== 'box') { await say(`Rounding works on boxes, ${this.title}; this is a ${s?.kind || 'nothing'}.`); return true; } const r = m[1] ? toMm(m[1], m[2]) : Math.max(1, Math.min(...s.size) * 0.12); return edit([{ op: 'set', id: s.id, round: r }], `Edges rounded to ${+r.toFixed(1)} mm.`); }
    m = c.match(/^make (?:it|this|that) hollow(?: with (\d+(?:\.\d+)?) ?(mm|cm)? (?:thick )?walls?)?$|^hollow (?:it|this) out(?: with (\d+(?:\.\d+)?) ?(mm|cm)? walls?)?$/);
    if (m) { user(); const s = sel(); const w = m[1] || m[3] ? toMm(m[1] || m[3], m[2] || m[4]) : Math.max(1.2, Math.min(...s.size) * 0.06); return edit([{ op: 'set', id: s.id, wall: w }], `Hollow, with ${+w.toFixed(1)} mm walls.`); }
    m = c.match(/^(?:remove|take off|open|delete|cut away) (?:the |its )?(top|bottom|front|back|left|right)(?: face| side| lid)?$/);
    if (m) { user(); const s = sel(); const w = s.wall || Math.max(1.2, Math.min(...s.size) * 0.06); return edit([{ op: 'set', id: s.id, wall: w, open: [...new Set([...s.open, m[1]])] }], `The ${m[1]} is open now, with ${+w.toFixed(1)} mm walls.`); }
    if (/^make (?:it|this|that|everything|the model) (?:more )?(?:transparent|see.through|clear|glass)$/.test(c)) { user(); const all = /everything|model/.test(c); return edit((all ? M.model.shapes : [sel()]).map((s) => ({ op: 'set', id: s.id, opacity: 0.4 })), 'See-through now.'); }
    if (/^make (?:it|this|that|everything|the model) (?:solid|opaque)(?: again)?$/.test(c)) { user(); const all = /everything|model/.test(c); return edit((all ? M.model.shapes : [sel()]).map((s) => ({ op: 'set', id: s.id, opacity: 1 })), 'Solid again.'); }
    m = c.match(/^(double|triple|halve|half) (?:the size of )?(?:it|this|that|the size|everything|the model|the whole (?:thing|model))(?: size)?$|^make (it|this|that|everything|the model|the whole (?:thing|model)) (\d+(?:\.\d+)?|twice|three|half) times? (bigger|larger|smaller)$|^make (it|this|that|everything|the model) (bigger|larger|smaller)$/);
    if (m) {
      user(); let f = m[1] ? { double: 2, triple: 3, halve: 0.5, half: 0.5 }[m[1]] : m[3] ? ({ twice: 2, three: 3, half: 0.5 }[m[3]] || +m[3]) : 1.25; if ((m[4] || m[6]) === 'smaller' && f > 1) f = 1 / f;
      const whole = /everything|model|whole|size of it|the size/.test(c) || !M.selected;
      return edit([{ op: 'scale', id: whole ? undefined : M.selected, whole, factor: f }], f > 1 ? `${f === 2 ? 'Twice' : `${+f.toFixed(2)} times`} the size.` : 'Smaller.');
    }
    m = c.match(/^(?:make|colou?r|paint|turn) (it|this|that|everything|the model|all of it) (\w+)$/);
    if (m && MODEL_COLOURS[m[2]]) { user(); const all = /everything|model|all/.test(m[1]); return edit((all ? M.model.shapes : [sel()]).map((s) => ({ op: 'set', id: s.id, color: m[2] })), `${m[2][0].toUpperCase() + m[2].slice(1)}.`); }
    m = c.match(/^(?:rotate|turn|tilt) (?:it|this|that)(?: by)? (-?\d+) ?(?:degrees|°)?(?: (?:around|about|on) (?:the )?([xyz]))?(?: axis)?$/);
    if (m) { user(); const s = sel(), ax = { x: 0, y: 1, z: 2 }[m[2] || 'y'], rot = [...s.rot]; rot[ax] += +m[1]; return edit([{ op: 'set', id: s.id, rot }], `Rotated ${m[1]} degrees.`); }
    if (/^(?:delete|remove) (?:it|this|that|this (?:part|shape)|the selected (?:part|shape))$/.test(c)) { user(); const s = sel(); M.selected = null; return edit([{ op: 'remove', id: s.id }], 'Removed.'); }
    if (/^(?:spin|turn) (?:it|the model)(?: around| slowly)?$|^start spinning$/.test(c)) { user(); M.spin = 0.6; await say(`Turning, ${this.title}.`); return true; }
    if (/^stop (?:spinning|turning)$/.test(c)) { user(); M.spin = 0; await say(`Stopped, ${this.title}.`); return true; }
    m = c.match(/^(?:how (?:big|large|heavy) is (?:it|this|the model)|what(?:'s| is) (?:its |the )?(?:size|volume|weight|mass)|how much (?:does it|would it) weigh)(?: in (pla|petg|abs|aluminium|aluminum|steel|wood))?$/);
    if (m) { user(); const mat = { pla: 'PLA', petg: 'PETG', abs: 'ABS', aluminium: 'aluminium', aluminum: 'aluminium', steel: 'steel', wood: 'wood' }[m[1] || 'pla']; const st = M.stats(mat); if (!st) { await say(`It's empty, ${this.title}.`); return true; }
      await say(`${st.dims}, ${this.title}. Volume ${st.volume < 10 ? st.volume.toFixed(2) : Math.round(st.volume)} cm³, so about ${st.mass < 10 ? st.mass.toFixed(1) : Math.round(st.mass)} grams in solid ${mat} (density ${DENSITY[mat]} g/cm³)${mat === 'PLA' || mat === 'PETG' || mat === 'ABS' ? '; a printer with 20% infill uses less' : ''}.`); return true; }
    if (/\b(?:export|save|download)\b.*\b(?:stl|3d print|printer|printing)\b|^(?:make it printable|prepare (?:it )?for (?:3d )?printing)$/.test(c)) {
      user(); const bytes = M.stl(); if (!bytes) { await say(`There's nothing to export yet, ${this.title}.`); return true; }
      const f = await saveMade('Documents', M.model.name, 'stl', new Blob([bytes], { type: 'model/stl' })); this.ui.notifyFiles?.([f]);
      await say(`Saved as ${f.path.split('/').pop()} in Documents, ${this.title}: real size in millimetres, ready for your slicer.`); return true;
    }
    m = c.match(/^(?:call|name|rename) (?:it|this|the model) (.+)$/);
    if (m) { user(); M.change((mm) => { mm.name = m[1].replace(/\b\w/g, (x) => x.toUpperCase()); }); await say(`It's called ${M.model.name} now, ${this.title}.`); return true; }
    m = c.match(/^(?:open|load|show me) (?:my )?(?:3d )?model (.+)$/);
    if (m) { const found = M.saved().find((x) => x.name.toLowerCase() === m[1].trim()); if (found) { user(); M.start(found); await say(`${found.name}, ${this.title}.`); return true; } }
    // anything else about the shape: the AI plans the edit
    if (!wantsModel && !/\b(?:add|put|place|make|create|build|design|attach|cut|drill|hole|slot|groove|pocket|hollow|wall|lid|handle|base|stand|leg|legs|top|bottom|side|thicker|thinner|wider|narrower|taller|shorter|longer|deeper|move|shift|raise|lower|align|centre|center|mirror|copy|duplicate|replace|change|set|resize|remove|delete|cube|box|cylinder|sphere|cone|ring|torus|pyramid|wedge|mm|cm|millimet\w*|centimet\w*)\b/.test(c)) return false;
    user(); this.status('Modelling…');
    try {
      const plan = await designModel({ request: command, model: M.model, selected: M.selected });
      if (!plan.ops.length) { await say(plan.say || `I'm not sure what to change, ${this.title}.`); return true; }
      const errs = []; M.change((mm) => { errs.push(...applyOps(mm, plan.ops, M.selected)); });
      if (plan.ops.some((o) => o.op === 'add')) M.selected = M.model.shapes.at(-1)?.id || null;
      M.rebuild();
      await done(plan.say + (errs.length ? ` One change didn't fit: ${errs[0]}.` : ''));
    } catch (e) { await say(e.message || `I couldn't do that just now, ${this.title}.`); }
    finally { this.status(''); }
    return true;
  }
  // ------------------------------------------------------------ research, stories, conversation → slides
  async writingCommand(command) {
    const c = command.toLowerCase().replace(/[.!?]+$/, '').replace(/^(?:hey |ok |okay )?byte(?:stein)?,?\s*/, '').trim();
    const say = async (m) => { this.caption(m); await this.voice.speak(m); };
    const progress = (m) => this.status(m);
    // research report
    let m = command.replace(/[.!?]+$/, '').replace(/^(?:hey |ok |okay )?byte(?:stein)?,?\s*/i, '').match(/^(?:please )?(?:research|do (?:some |a )?research (?:on|about|into)|write (?:me )?(?:a )?(?:research )?report (?:on|about)|make (?:me )?a (?:research )?report (?:on|about)|prepare (?:a )?(?:research )?report (?:on|about)|investigate|look into)\s+(.{3,})$/i);
    if (m) {
      this.caption(command, 'user'); await say(`Researching ${m[1]}, ${this.title}. I'll read the sources properly; this takes about a minute.`);
      try {
        const r = await researchReport({ topic: m[1], progress });
        this.ui.notifyFiles?.([r.file]);
        await say(`${r.summary} The full report, with every fact cited to its source, is in Documents as ${r.file.path.split('/').pop()}. I used ${r.sources.length} Wikipedia articles, including ${r.sources.slice(0, 3).map((x) => x.title).join(', ')}.`);
      } catch (e) { await say(e.message || `The research didn't come through, ${this.title}.`); }
      finally { this.status(''); }
      return true;
    }
    // conversation → presentation
    if (/\b(?:turn|make|convert|put|create|build)\b.*\b(?:conversation|chat|discussion|what we (?:said|talked about|discussed)|our talk)\b.*\b(?:presentation|slides?|powerpoint|deck)\b|\b(?:presentation|slides|powerpoint|deck)\b.*\b(?:of|from|about|on) (?:our|this|the|today'?s) (?:conversation|chat|discussion|talk)\b/.test(c)) {
      this.caption(command, 'user');
      const today = /\btoday\b/.test(c), since = today ? new Date().setHours(0, 0, 0, 0) : Date.now() - 3 * 3600000;
      const all = this.log().filter((l) => l.ts >= since && l.role !== 'story' && l.text !== command && !/^(?:turn|make|convert)/i.test(l.text));
      // this conversation: from the last half-hour pause, unless he said today
      let start = 0; if (!today) for (let i = 1; i < all.length; i++) if (all[i].ts - all[i - 1].ts > 1800000) start = i;
      const log = all.slice(start);
      if (log.filter((l) => l.role === 'user').length < 2) { await say(`We haven't talked enough yet for a presentation, ${this.title}.`); return true; }
      await say(`Turning ${today ? "today's" : 'our'} conversation into slides, ${this.title}.`);
      this.status('Making the slides…');
      try { const r = await conversationSlides({ log, request: command }); this.ui.notifyFiles?.([r]); await say(`Done: “${r.title}”, ${r.slides || 'several'} slides, only from what we said. It's in Presentations, ${this.title}.`); }
      catch (e) { await say(e.message || `I couldn't make the slides just now, ${this.title}.`); }
      finally { this.status(''); }
      return true;
    }
    // stories
    if (this.storyRun && /^(?:continue|carry on|go on|keep going|resume)(?: the story| with the story| reading)?$/.test(c)) { this.caption(command, 'user'); await this.tellStory(this.storyRun.story, this.storyRun.i); return true; }
    if (/^(?:illustrate (?:it|the story|that(?: story)?)|make (?:it|the story|that) (?:into )?a picture ?book|draw (?:the|that) story|add (?:pictures|illustrations) to (?:it|the story))$/.test(c) && this.lastStory) {
      this.caption(command, 'user'); await say(`Painting ${this.lastStory.scenes.length} scenes, ${this.title}. The free picture service makes one every 45 seconds or so, so give me a few minutes.`);
      try { const made = await illustrateStory(this.lastStory, progress); this.ui.notifyFiles?.(made.map((x) => ({ path: x.path }))); await say(`${made.length} illustrations are in Photos, ${this.title}${this.lastStory.real ? '. They are paintings, not photographs of what happened' : ''}.`); }
      catch (e) { await say(e.message || `The pictures didn't come through, ${this.title}.`); }
      finally { this.status(''); }
      return true;
    }
    if (/\b(?:tell|read|write|make up|give)(?: me| us)? (?:a |another |the |one more )?(?:\w+ ){0,3}stor(?:y|ies)\b|^(?:a |another )?(?:\w+ )?story (?:about|of) /.test(c) && !/\b(?:instagram|insta|stories app)\b/.test(c)) {
      this.caption(command, 'user'); this.status('Writing the story…');
      try { const st = await writeStory({ request: command }); this.lastStory = st; this.status(''); this.ui.notifyFiles?.([st.file]); await this.tellStory(st, 0); }
      catch (e) { this.status(''); await say(e.message || `The story didn't come out, ${this.title}.`); }
      return true;
    }
    return false;
  }
  /** Tell a story paragraph by paragraph; anything said stops it, “carry on” goes on from there. */
  async tellStory(story, from = 0) {
    const run = { story, i: from, stopped: false }; this.storyRun = run;
    if (from === 0) { const intro = `${story.title}.${story.real ? ' A true story, from the sources.' : ''}`; this.caption(intro); await this.voice.speak(intro); }
    for (let i = from; i < story.parts.length; i++) {
      if (run.stopped) { run.i = i; return; }
      run.i = i; this.caption(story.parts[i], 'story'); await this.voice.speak(story.parts[i]);
    }
    if (!run.stopped) { this.storyRun = null; const end = `The end. It's in Documents if you'd like it again, ${this.title}; say “illustrate it” for pictures.`; this.caption(end); await this.voice.speak(end); }
  }

  // ------------------------------------------------------------ shopping lists
  async shopCommand(command) {
    const c = command.toLowerCase().replace(/[.!?]+$/, '').replace(/^(?:hey |ok |okay )?byte(?:stein)?,?\s*/, '').trim();
    const ask = /\b(?:shopping list|parts? list|bill of materials|what (?:do|would|will) i (?:need to )?buy|where (?:can|do|could) i buy|how much (?:would|will|does|did|is|could|do) (?:it|this|that|they|these|those|everything|all (?:of )?(?:this|that|these|it)|(?:the|this|that|my|a|an|these|those) [\w -]+?) (?:cost|be)|how much (?:to|for) (?:build|make)|cost (?:to|of) (?:build|make)|cost estimate|price (?:it|this|that) (?:up|out)|what(?:'s| is| would be) the (?:price|cost))\b/.test(c);
    const refresh = /^(?:refresh|update|reload) (?:the )?(?:shop|shops|store|prices|catalogues?)(?: prices| catalogues?)?$/.test(c);
    if (!ask && !refresh) return false;
    const say = async (m) => { this.caption(m); await this.voice.speak(m.replace(/\$(\d+)\.(\d\d)\b/g, (x, a, b) => (+a === 0 ? `${+b} cents` : b === '00' ? `${a} dollars` : `${a} dollars ${+b}`))); };
    this.caption(command, 'user');
    const progress = (shop, n) => this.status(`Reading ${shop}'s catalogue… ${n} products`);
    if (refresh) { try { const cat = await catalogues({ progress, fresh: true }); await say(`Shop catalogues refreshed, ${this.title}: ${cat.shops.map((x) => `${x.name} with ${x.items.length} products`).join(' and ')}.`); } catch (e) { await say(`I couldn't reach the shops: ${e.message}.`); } finally { this.status(''); } return true; }
    const bm = c.match(/(?:budget|max(?:imum)?|under|below|less than|up to|no more than)(?: of)? \$? ?(\d+(?:\.\d+)?) ?(?:dollars|usd|\$)?/) || c.match(/\$ ?(\d+(?:\.\d+)?) (?:budget|max)/);
    const budget = bm ? +bm[1] : null;
    const bench = this.ui.lab?.bench(), ws = bench?.active?.ws || bench?.ws, M = this.ui.model?.();
    let name, lines;
    try {
      const wantsLab = /\b(?:circuit|this|lab|bench|breadboard|it|that|these parts|everything)\b/.test(c) && ws?.comps?.length && this.focus !== 'model';
      const wantsModel = /\b(?:print|model|this|it|that)\b/.test(c) && M?.open && M.built && (this.focus === 'model' || !wantsLab);
      if (wantsModel) {
        const g = M.stats('PLA').mass; name = M.model.name;
        lines = [{ part: 'PLA filament 1.75 mm, 1 kg spool', qty: 1, query: 'pla filament 1.75', note: `about ${Math.ceil(g)} g solid; less with infill` }];
      } else if (wantsLab) { name = bench.active?.name || ws.name || 'Circuit'; lines = labParts(ws); }
      else {
        const idea = c.replace(/^(?:make|give|create|build|prepare|write)(?: me)? (?:a |the )?/, '').replace(/\b(?:shopping list|parts? list|bill of materials)\b/, '').replace(/\b(?:with )?(?:a )?(?:budget|max(?:imum)?|under|below|less than|up to|no more than)(?: of)? \$? ?\d+(?:\.\d+)? ?(?:dollars|usd)?/, '').trim();
        if (idea.replace(/\b(?:for|to|a|an|the|how much would|cost|build|make|it|this|that|what do i need|buy)\b/g, '').trim().length < 3) { await say(`For what, ${this.title}? Open a circuit or a model, or tell me the project, like “a shopping list for a line-following robot”.`); return true; }
        this.status('Working out the parts…');
        ({ name, lines } = await shopParts({ request: idea }));
      }
      if (!lines.length) { await say(`There's nothing to buy yet, ${this.title}.`); return true; }
      this.status('Reading the Lebanese shops…');
      const cat = await catalogues({ progress });
      if (!cat.shops.length) { await say(`I couldn't reach ${SHOPS.map((x) => x.name).join(' or ')} just now, ${this.title} (${cat.failed.join(', ')}). I won't guess prices; try again in a minute.`); return true; }
      this.status(`Matching ${lines.length} parts to real products…`);
      const list = await priceList(lines, cat, shopPick);
      this.status('Saving the spreadsheet…');
      const file = await shopSheet({ name, list, budget }); this.ui.notifyFiles?.([file]);
      const T = list.totals, found = lines.filter((l) => Object.keys(l.tiers).length).length, est = lines.filter((l) => l.estimate), none = lines.length - found - est.length;
      const shops = [...new Set(lines.flatMap((l) => Object.values(l.tiers).map((x) => x.shop)))];
      const out = lines.filter((l) => l.tiers.balanced && !l.tiers.balanced.inStock).map((l) => l.part);
      let msg = `${name}: ${found} of ${lines.length} parts found${shops.length ? ` at ${shops.join(' and ')}` : ''}, prices checked on their pages just now. Balanced version ${usd(T.balanced.verified)}, budget ${usd(T.budget.verified)}, advanced ${usd(T.advanced.verified)}.`;
      if (est.length) msg += ` Not sold there: ${est.map((l) => l.part).join(', ')}; an estimate of ${usd(T.balanced.estimate[0])} to ${usd(T.balanced.estimate[1])} more, clearly marked as an estimate.`;
      if (none) msg += ` ${none} part${none > 1 ? 's have' : ' has'} no price at all.`;
      if (out.length) msg += ` Out of stock: ${out.join(', ')}.`;
      if (budget) { const fit = ['advanced', 'balanced', 'budget'].find((t) => (T[t].verified + T[t].estimate[1]) / 100 <= budget); msg += fit ? ` Within your ${usd(budget * 100)}: the ${fit} version fits.` : ` Even the budget version is over your ${usd(budget * 100)}.`; }
      await say(`${msg} The list with links is in Documents, ${this.title}.`);
    } catch (e) { await say(e.message || `I couldn't make the list just now, ${this.title}.`); }
    finally { this.status(''); }
    return true;
  }

  async modelTap(id) { const M = this.ui.model(); M.select(id); this.focus = 'model'; const s = M.model.shapes.find((x) => x.id === M.selected); if (s) this.caption(`${s.label || s.kind} ${s.id} selected: “this” now means it.`); }

  /** One spoken line from the simulator: what's lit, what's wrong. */
  labSummary(lab) {
    const r = lab.result, ws = lab.ws, C = this.ui.lab.circuit, sp = (i) => spokenA(i);
    const leds = ws.comps.filter((x) => x.type === 'led').map((l) => { const i = r.on.comps[l.id]?.i || 0, off = r.off?.comps[l.id]?.i; return i > 5e-4 ? `${l.id} ${off != null && off < 5e-4 ? 'blinks' : 'is lit'} at ${sp(i)}` : `${l.id} is dark`; });
    const danger = r.issues.find((i) => i.level === 'danger' || i.level === 'error');
    const parts = ws.comps.filter((x) => C.PARTS[x.type] && r.on.comps[x.id]?.text).slice(0, 2).map((x) => `${x.id}: ${r.on.comps[x.id].text.replace(/ · /g, ', ').replace(/ → /g, ', so ').replace(/°/g, ' degrees').replace(/Vds/g, 'drain to source').replace(/[“”]/g, '')}.`);
    return [leds.length ? leds.join(', ') + '.' : '', ...parts, danger ? `Careful: ${danger.text}` : ''].filter(Boolean).join(' ');
  }
  labReading(lab, id) {
    const C = this.ui.lab.circuit, comp = lab.ws.comps.find((x) => x.id === id), R = lab.result.on.comps[id];
    if (!R) return `${id} has no readings, ${this.title}.`;
    if (R.text) return `${id}: ${R.text.replace(/ · /g, ', ').replace(/ → /g, ', so ').replace(/°/g, ' degrees').replace(/Vds/g, 'drain to source').replace(/[“”]/g, '')}.`;
    const what = comp.type === 'resistor' ? `${id}, ${C.fmtOhms(comp.value).replace('Ω', 'ohms').replace('k', 'kilo').replace('M ', 'mega')}` : id;
    const off = lab.result.off?.comps[id];
    return `${what}: ${Math.abs(R.v).toFixed(2)} volts across it, ${spokenA(R.i)}, ${spokenW(R.p)}.` + (off && Math.abs(off.i - R.i) > 1e-4 ? ` When the pin is off, ${spokenA(off.i)}.` : '');
  }
  /** "What if I use a 100 ohm resistor?" — simulated on a copy, compared with the bench as it is. */
  async labWhatIf(lab, what) {
    const C = this.ui.lab.circuit, ws = lab.ws, say = async (m) => { this.caption(m); await this.voice.speak(unitsSpoken(m)); };
    const w = what.replace(/^(?:i |we )?(?:used?|put|swap(?:ped)?|change[ds]?|replace[ds]?|had|make|made)\b ?/, '').trim();
    const copy = JSON.parse(JSON.stringify(ws)); let ops = null, label = what;
    // quick and exact: a resistor value, an LED colour, a battery, removing a part
    const res = ws.comps.filter((x) => x.type === 'resistor'), ledsNow = ws.comps.filter((x) => x.type === 'led');
    const named = (re) => ws.comps.find((x) => new RegExp(`\\b${x.id.toLowerCase()}\\b`).test(what.toLowerCase()) && re.test(x.type));
    let m = what.match(/(\d+(?:\.\d+)?) ?(k|kilo|m|mega)?(?:ohms?|Ω| ohm)|(\d+(?:\.\d+)?) ?(k|kilo|m|mega)(?=\b)/i);
    const adding = /\b(?:add|another|second|third|extra|more|plus)\b/i.test(what);
    if (m && !adding && /resist|ohm|Ω|\br\d/i.test(what) && res.length) {
      const target = named(/resistor/) || ws.comps.find((x) => x.id === lab.selected && x.type === 'resistor') || (res.length === 1 ? res[0] : null) || res[0];
      const v = `${m[1] || m[3]}${(m[2] || m[4] || '').toLowerCase().startsWith('k') ? 'k' : (m[2] || m[4] || '').toLowerCase().startsWith('m') ? 'M' : ''}`;
      ops = [{ op: 'set', id: target.id, value: v }]; label = `${target.id} becomes ${C.fmtOhms(C.parseOhms(v))}`;
    } else if (!adding && (m = what.match(/\b(red|green|blue|yellow|white|orange)\b.*\bled\b|\bled\b.*\b(red|green|blue|yellow|white|orange)\b/i)) && ledsNow.length) {
      const t = named(/led/) || ledsNow[0]; const col = (m[1] || m[2]).toLowerCase(); ops = [{ op: 'set', id: t.id, color: col }]; label = `${t.id} becomes ${col}`;
    } else if (!adding && (m = what.match(/(\d+(?:\.\d+)?) ?v(?:olts?)?\b/i)) && ws.comps.some((x) => x.type === 'battery')) {
      const b = ws.comps.find((x) => x.type === 'battery'); ops = [{ op: 'set', id: b.id, volts: +m[1] }]; label = `${b.id} is a ${m[1]} volt supply`;
    } else if (/^(?:i )?(?:remove|took out|take out|didn'?t use|left out|skip(?:ped)?|without)\b/i.test(w) || /\bwithout\b|\bno (?:resistor|led|button)\b/i.test(what)) {
      const t = named(/./) || res[0] && /resist/i.test(what) && res[0] || ledsNow[0] && /led/i.test(what) && ledsNow[0] || ws.comps.find((x) => x.type === 'button') && /button/i.test(what) && ws.comps.find((x) => x.type === 'button');
      if (t) { ops = [{ op: 'remove', id: t.id }]; label = `${t.id} is taken out`; }
    }
    if (!ops) { // anything else: the AI plans it, as if it were going to build it
      this.status('Simulating the what-if…');
      try { const plan = await designCircuit({ request: `HYPOTHETICAL, only to compare: ${what}`, bench: C.describe(ws, lab.result) }); ops = plan.ops; label = what.replace(/\bI'm\b/gi, "you're").replace(/\bI\b/g, 'you').replace(/\b(?:my|our)\b/gi, 'your').replace(/\bwe\b/gi, 'you'); }
      catch (e) { this.status(''); await say(e.message || `I couldn't plan that just now, ${this.title}.`); return; }
      this.status('');
    }
    const errs = []; for (const op of ops || []) { const r = C.apply(copy, op); if (r.error) errs.push(r.error); }
    if (!ops?.length || errs.length === ops.length) { await say(`That change wouldn't fit on this bench, ${this.title}${errs[0] ? `: ${errs[0]}` : ''}.`); return; }
    const A = lab.result, B = C.analyse(copy), lines = [];
    for (const l of [...new Set([...ws.comps, ...copy.comps].filter((x) => x.type === 'led').map((x) => x.id))]) {
      const a = A.on.comps[l]?.i || 0, b = copy.comps.some((x) => x.id === l) ? (B.on.comps[l]?.i || 0) : null;
      if (b == null) { lines.push(`${l} would be gone`); continue; }
      if (Math.abs(a - b) < 2e-4) continue;
      const ratio = a > 5e-4 ? b / a : null;
      lines.push(a < 5e-4 && b >= 5e-4 ? `${l} would light, at ${spokenA(b)}` : b < 5e-4 ? `${l} would go dark` : `${l} would go from ${spokenA(a)} to ${spokenA(b)}${ratio > 1.5 ? ', clearly brighter' : ratio < 0.67 ? ', clearly dimmer' : ''}`);
    }
    const key = (i) => `${i.level}:${i.text}`, before = new Set(A.issues.map(key)), after = new Set(B.issues.map(key));
    const added = B.issues.filter((i) => i.level !== 'info' && !before.has(key(i))), fixed = A.issues.filter((i) => i.level !== 'info' && !after.has(key(i)));
    let msg = `If ${label}: ${lines.length ? lines.join(', ') + '.' : 'the LEDs would stay as they are.'}`;
    if (added.length) msg += ` ${added.some((i) => i.level === 'danger' || i.level === 'error') ? 'Danger' : 'Watch out'}: ${added.slice(0, 2).map((i) => i.text).join(' ')}`;
    if (fixed.length) msg += ` It would fix: ${fixed.slice(0, 2).map((i) => i.text).join(' ')}`;
    if (!added.length && !fixed.length && !lines.length) msg += ' Nothing important would change.';
    this.pendingWhatIf = { lab, copy, what: label, at: Date.now() };
    await say(`${msg} Your bench is unchanged, ${this.title}; say “do it” to make the change.`);
  }
  labFind(lab, name) {
    const n = name.toLowerCase().replace(/^(?:the |that |this )/, '').trim(), ws = lab.ws;
    return ws.comps.find((x) => x.id.toLowerCase() === n.replace(/\s+/g, '')) || ws.comps.find((x) => x.type === 'led' && /\bled|light\b/.test(n) && (!/(red|green|blue|yellow|white|orange)/.test(n) || n.includes(x.color)))
      || ws.comps.find((x) => x.type === 'resistor' && /resistor/.test(n)) || ws.comps.find((x) => x.type === 'button' && /button|switch/.test(n)) || ws.comps.find((x) => x.type === 'buzzer' && /buzzer/.test(n)) || ws.comps.find((x) => x.type === 'pot' && /pot/.test(n)) || null;
  }
  async labTap(lab, id) {
    if (!id) return;
    lab.select(id);
    if (lab.selected && lab.result.on.comps[id]) { const m = this.labReading(lab, id); this.caption(m); await this.voice.speak(m); }
  }
  async labMove(lab, id, legs) {
    const C = this.ui.lab.circuit, before = JSON.stringify(lab.ws);
    const r = C.apply(lab.ws, { op: 'move', id, legs });
    if (r.error) { lab.ws = Object.assign(lab.ws, JSON.parse(before)); lab.refresh(); const m = `That spot doesn't work, ${this.title}: ${r.error}.`; this.caption(m); await this.voice.speak(m); return; }
    lab.refresh();
    const m = `${id} moved to ${legs.join(', ')}. ${this.labSummary(lab)}`; this.caption(m); await this.voice.speak(m);
  }

  /** Every few seconds: if the headset is falling behind with holograms up, say so (at most every 3 minutes). */
  perfCheck(S) {
    const target = S.target || 72, slow = S.fps && S.fps < target * 0.8 && (S.holos?.length || S.cams);
    this.slowRuns = slow ? (this.slowRuns || 0) + 1 : 0;
    if (this.slowRuns < 2 || state.assistant === 'speaking' || Date.now() - (this.perfWarned || 0) < 180000) return;
    this.perfWarned = Date.now();
    const heavy = [...(S.holos || [])].sort((a, b) => b.dots - a.dots)[0];
    const m = `${this.title}, the headset is falling behind: ${Math.round(S.fps)} frames a second instead of ${target}.` + (heavy ? ` ${heavy.name} is the heaviest, at ${Math.round(heavy.dots / 1000)} thousand dots.` : '') + ' Say “lower the detail” or “close everything”.';
    this.caption(m); this.voice.speak(m);
  }

  async perfCommand(command) {
    const c = command.toLowerCase().replace(/[.!?]+$/, '').replace(/^(?:hey |ok |okay )?byte(?:stein)?,?\s*/, '').trim();
    const say = async (m) => { this.caption(m); await this.voice.speak(m); }, H = this.ui.holo, all = H.all?.() || [];
    const PV = this.ui.perf?.();
    if (PV && /\b(?:show|open|display|bring up|put up)\b.*\b(?:performance|gpu|system|fps|frame ?rate)\b.*\b(?:monitor|panel|graph|view|meter|stats|dashboard)\b|^(?:performance|gpu|system) monitor$|^show (?:me )?(?:the )?(?:gpu|fps|frame ?rate)$|\b(?:show|open|display|bring up|put up|give me|see)\b.*\b(?:system|headset|vr|quest)?\s*stats\b|^(?:system|headset|vr) stats$/.test(c)) {
      this.caption(command, 'user'); PV.show(true);
      await say(`System stats are up, ${this.title}: frame rate, CPU, ${PV.timer ? 'GPU, ' : ''}heat, battery and memory, live.${PV.timer ? '' : ' This browser has no GPU timer, so GPU load can\'t be measured.'}`); return true;
    }
    if (PV?.visible && /^(?:hide|close|remove) (?:the )?(?:performance|gpu|system|fps)?(?: monitor| panel| graph| stats)?$/.test(c)) { this.caption(command, 'user'); PV.show(false); await say(`Hidden, ${this.title}.`); return true; }
    if (/\b(?:temperature|temp|hot|heat|overheating|warm)\b.*\b(?:vr|headset|quest|device|chip|cpu|gpu)\b|\b(?:vr|headset|quest)\b.*\b(?:temperature|temp|hot|heat|overheating|warm)\b/.test(c)) {
      this.caption(command, 'user');
      const N = PV?.now(), heat = N?.heat || PV?.pressure;
      const W = { nominal: 'cool and relaxed', fair: 'at a normal working temperature', serious: 'running hot. Closing a few holograms or camera screens will help it cool down', critical: 'too hot, and slowing itself down to cool. Say “close everything” and give it a minute' }[heat];
      await say(W ? `The headset is ${W}, ${this.title}. That's its own heat signal; the exact degrees aren't readable from the browser.` : `The browser on this headset doesn't share its heat signal, ${this.title}, so I can't read the temperature. ${N?.fps ? `It's running at ${Math.round(N.fps)} frames a second, so it isn't struggling.` : ''}`);
      return true;
    }
    if (/\b(?:system|performance|gpu|cpu|frame ?rate|fps|memory|ram|resources?)\b.*\b(?:usage|doing|status|load|report|check|how|use|using)\b|^how (?:is|are) (?:the )?(?:system|headset|performance|you running)|^(?:system|performance) (?:status|report|check)$/.test(c)) {
      this.caption(command, 'user');
      const S = { ...(state.sys || {}), ...(PV?.now()?.fps && !state.sys?.fps ? { fps: PV.now().fps, target: PV.now().target } : {}), holos: all.map((h) => ({ name: h.spec.name, dots: h.dotCount() })), cams: this.ui.cams?.wall.screens.length || 0 }, dots = S.holos.reduce((n, h) => n + h.dots, 0);
      await say(`${S.fps ? `Running at ${Math.round(S.fps)} frames a second of ${S.target || 72}` : 'Still measuring the frame rate'}${S.memMB ? `, using ${Math.round(S.memMB)} megabytes of memory` : ''}. `
        + (S.holos?.length ? `${S.holos.length} hologram${S.holos.length > 1 ? 's' : ''} with ${Math.round(dots / 1000)} thousand dots` : 'No holograms up') + (S.cams ? ` and ${S.cams} camera screens.` : '.')
        + (() => { const N = PV?.now(); const HW = { nominal: 'cool', fair: 'at a normal temperature', serious: 'running hot', critical: 'too hot and slowing down' }[N?.heat]; return (N?.cpu != null ? ` The CPU is at ${Math.round(N.cpuLoad * 100)} percent of each frame.` : '') + (HW ? ` The headset is ${HW}.` : '') + (N?.battery != null ? ` Battery ${N.battery} percent${N.charging ? ', charging' : ''}.` : ''); })()
        + (() => { const N = PV?.visible ? PV.now() : null; return N?.gpu != null ? ` The graphics chip spends ${N.gpu.toFixed(1)} milliseconds on each frame, about ${Math.round(N.gpuLoad * 100)} percent of the time it has. Exact degrees aren't readable from the browser, ${this.title}.` : ` The browser doesn't let me read the graphics chip's temperature, ${this.title}; ${PV?.visible ? (PV.timer ? 'its time per frame is still being measured.' : 'this browser has no GPU timer, so the frame rate is my gauge.') : 'say “show the performance monitor” to measure its time per frame, where the browser allows it.'}`; })());
      return true;
    }
    if (/\b(?:lower|reduce|decrease|cut|drop)\b.*\b(?:detail|particles?|particle density|dots|quality|rendering)\b|\b(?:optimi[sz]e|lighten)\b.*\b(?:rendering|performance|holograms?)\b/.test(c)) {
      this.caption(command, 'user'); const f = /quality|rendering/.test(c) ? null : 0.5;
      if (f) all.forEach((h) => h.setDensity((h.density || 1) * f));
      this.ui.quality?.(true); savePrefs({ lowDetail: true });
      await say(f ? `Done, ${this.title}: half the dots, and lighter rendering at the edges of your view.` : `Done, ${this.title}: lighter rendering at the edges of your view.`); return true;
    }
    if (/\b(?:restore|raise|increase|full|maximum|back to (?:full|normal))\b.*\b(?:detail|particles?|dots|quality|rendering)\b/.test(c)) {
      this.caption(command, 'user'); all.forEach((h) => h.setDensity(1)); this.ui.quality?.(false); savePrefs({ lowDetail: false });
      await say(`Full detail again, ${this.title}.`); return true;
    }
    if (/\b(?:bring back|restore|reopen|undo closing)\b.*\b(?:closed|what i closed|holograms?|projections?|last one)\b/.test(c)) {
      this.caption(command, 'user');
      const st = H.closedSpecs?.() || [];
      if (!st.length) { await say(`There's nothing to bring back, ${this.title}.`); return true; }
      const back = st.splice(-3); back.forEach((spec, i) => H.show(spec, { keep: i > 0 }));
      await say(`Back again: ${back.map((x) => x.name).join(', ')}.`); return true;
    }
    if (/^(?:close|clear) (?:everything|all of it|it all|all holograms(?: and cameras)?)$/.test(c)) {
      this.caption(command, 'user'); this.ui.holo?.closeAll?.(); this.ui.cams?.wall.closeAll(); this.ui.lab?.bench().closeAll(); this.ui.model?.().close();
      await say(`Everything's closed, ${this.title}. Say “bring back what I closed” if you need it.`); return true;
    }
    return false;
  }

  /** Public cameras: near a place, across a country, or near you. Returns how many came up. */
  async showCams({ lat, lon, country = null, label, quiet = false }) {
    const C = this.ui.cams, say = async (m) => { this.caption(m); await this.voice.speak(m); };
    // live video first (YouTube city webcams), then Windy's camera pictures to fill the ring
    const liveCams = await C.findLive({ name: label, lat: country ? null : lat, lon: country ? null : lon, limit: 4 }).catch(() => []);
    if (!localKeys().windy && !liveCams.length) {
      await say(`I have no live cameras for ${label}, ${this.title}, and for camera pictures I need a free Windy key. Get one at api dot windy dot com slash keys, then add it in Settings, under Keys.`); return 0;
    }
    const q = country ? { country, limit: 8 } : { lat, lon, radius: 40, limit: 6 };
    let r = localKeys().windy ? await C.find(q) : { cams: [] };
    if (!r.error && !r.cams.length && !country && localKeys().windy) r = await C.find({ ...q, radius: 150 }); // a wider circle
    if (r.error && liveCams.length) r = { cams: [] };
    if (!r.error) r = { cams: [...liveCams, ...r.cams.slice(0, Math.max(2, 6 - liveCams.length))] };
    if (!r.error) { const favs = C.favsFor({ name: label, lat: country ? null : lat, lon: country ? null : lon }); r = { cams: [...favs, ...r.cams.filter((x) => !favs.some((f) => f.id === x.id))].slice(0, 8) }; } // your priority cameras first
    if (r.error) { await say(r.error === 'badkey' ? `Windy didn't accept the camera key, ${this.title}. Check it in Settings, under Keys.` : `I couldn't reach the camera service just now, ${this.title}. If it keeps happening, check the Windy key in Settings, under Keys.`); return 0; }
    if (!r.cams.length) { await say(`I found no public cameras around ${label}, ${this.title}.`); return 0; }
    const globe = this.ui.holo.all?.().find((x) => x.kind === 'globe');
    if (globe && globe.size > 1.4) globe.size = 1.4; // the Earth steps back so the screens fit round it
    C.wall.requery = () => C.find(q).then((x) => x.cams || []);
    C.wall.add(r.cams, globe?.root || null);
    const live = r.cams.filter((c) => c.live).length;
    const m = `${r.cams.length} camera${r.cams.length > 1 ? 's' : ''} around ${label}` + (live === r.cams.length ? ', all live video.' : live ? `, ${live} with live video.` : ', with pictures and timelapses but no live video.') + ' Tap one to bring it closer, and again to watch.';
    if (!quiet) await say(m); else this.caption(m);
    return r.cams.length;
  }

  async camTap(s) {
    const r = this.ui.cams.wall.tap(s), say = async (m) => { this.caption(m); await this.voice.speak(m); };
    if (r === 'big') await say(`${s.cam.title.split(/[|•]/)[0].trim()}${s.cam.live ? '. Tap again to watch it live' : '. Tap again for its timelapse'}${this.ui.cams.isFav(s.cam) ? '.' : ', or say prioritize this camera.'}`);
    else if (r === 'live') await say(`Opening the live video, ${this.title}.`);
    else if (r === 'timelapse') await say(`This camera has no live stream, ${this.title}, so I'm opening today's timelapse. It's recorded, not live.`);
  }

  async cameraCommand(command) {
    const c = command.toLowerCase().replace(/[.!?]+$/, '').replace(/^(?:hey |ok |okay )?byte(?:stein)?,?\s*/, '').trim();
    const W = this.ui.cams?.wall; if (!W) return false;
    const say = async (m) => { this.caption(m); await this.voice.speak(m); };
    if (W.open && !/priorit|favou?rite|\bpin/.test(c) && /\b(?:close|hide|remove|turn off|get rid of)\b.*\b(?:all (?:the )?)?(?:cameras?|feeds?|camera feeds?)\b/.test(c)) {
      this.caption(command, 'user');
      if (/\b(?:this|that|the selected|the big)\b/.test(c) && W.selected()) { W.close(W.selected()); await say(`Closed, ${this.title}.`); } else { W.closeAll(); await say(`Cameras closed, ${this.title}.`); }
      return true;
    }
    if (W.open && /\b(?:minimi[sz]e|shrink|smaller)\b.*\bcameras?\b|\bcameras?\b.*\b(?:smaller|minimi[sz]ed?)\b/.test(c)) { this.caption(command, 'user'); W.setSmall(true); await say(`Done, ${this.title}.`); return true; }
    if (W.open && /\b(?:bigger|larger|full size|restore)\b.*\bcameras?\b|\bcameras?\b.*\b(?:bigger|larger|full size)\b/.test(c)) { this.caption(command, 'user'); W.setSmall(false); await say(`Done, ${this.title}.`); return true; }
    if (W.open && /^(?:open|play|show) (?:the |this |that )?(?:live )?(?:stream|camera|feed)$/.test(c) && W.selected()) { this.caption(command, 'user'); await this.camTap(W.selected()); return true; }
    // priority cameras: "prioritize this camera", "make the Western Wall camera a priority", "remove the priority", "show my priority cameras"
    const C = this.ui.cams;
    if (/^(?:show|open|bring up)(?: me)? (?:my |the )?(?:priority|prioriti[sz]ed|favou?rite|pinned|saved) (?:cameras?|cams|feeds?)$/.test(c)) {
      this.caption(command, 'user'); const favs = C.favs();
      if (!favs.length) { await say(`You have no priority cameras yet, ${this.title}. Bring a camera closer and say prioritize this camera.`); return true; }
      const globe = this.ui.holo.all?.().find((x) => x.kind === 'globe'); W.add(favs.slice(0, 8), globe?.root || null);
      await say(`Your ${favs.length} priority camera${favs.length > 1 ? 's' : ''}, ${this.title}.`); return true;
    }
    const pm = c.match(/^(?:please )?(?:(un)?prioriti[sz]e|(un)?pin|(un)?favou?rite|make|set|keep|remove|take|drop)\b(?: the| this| that)? ?(.*?)\s*(?:cam(?:era)?|feed|stream)?\s*(?:as |a |my |the )*(priority|favou?rite|first|from (?:my )?priorit(?:y|ies)|off (?:my )?priorit(?:y|ies)|priority off)?$/);
    if (W.open && pm && /priorit|pin|favou?rite|first/.test(c) && /camera|cam\b|feed|stream|this|that|priorit|pin/.test(c)) {
      const off = !!(pm[1] || pm[2] || pm[3]) || /^(?:remove|take|drop)\b|\bfrom (?:my )?priorit|\boff\b|\bun(?:prioriti|pin)/.test(c);
      const words = (pm[4] || '').replace(/\b(?:this|that|the|one|camera|cam|feed|stream|a|as|my)\b/g, '').trim();
      const s = words ? W.screens.find((x) => x.cam.title.toLowerCase().includes(words) || (x.cam.city || '').toLowerCase().includes(words)) : W.selected() || (W.screens.length === 1 ? W.screens[0] : null);
      this.caption(command, 'user');
      if (!s) { await say(`Which camera, ${this.title}? Tap one to bring it closer, then say prioritize this camera.`); return true; }
      C.setFav(s.cam, !off); s.drawBar();
      await say(off ? `Done, ${this.title}. ${s.cam.title.split(/[|•·-]/)[0].trim()} is no longer a priority.` : `Done, ${this.title}. ${s.cam.title.split(/[|•·-]/)[0].trim()} will always come up first.`); return true;
    }
    // "show me the war", "war cameras", "show me live cameras of the war": the Middle East war camera streams
    if (/^(?:show me |open |bring up |put on |play )?(?:the )?(?:live )?(?:(?:cameras?|cams|feeds?|camera feeds?) (?:of|from|in|on) (?:the )?)?(?:middle east )?war(?: (?:cameras?|cams|feeds?|camera feeds?|live))?$/.test(c)) {
      this.caption(command, 'user');
      const cams = await this.ui.cams.findLive({ name: 'War', limit: 6 }).catch(() => []);
      if (!cams.length) { await say(`The war camera streams aren't available just now, ${this.title}.`); return true; }
      let h = this.ui.holo.all?.().find((x) => x.kind === 'globe'); if (!h) h = this.ui.holo.show(this.ui.holo.earth());
      h.focusOn(31.5, 41, 1.6); if (h.size > 1.4) h.size = 1.4;
      const favs = this.ui.cams.favs().filter((f) => f.city === 'War · Middle East');
      W.add([...favs, ...cams.filter((x) => !favs.some((f) => f.id === x.id))], h.root);
      await say(`${cams.length} live war camera streams from the Middle East, ${this.title}: Israel, Iran and more, from news and open-source channels. Tap one to bring it closer, and again to watch.`); return true;
    }
    let m = c.match(/^(?:show me |find |open |bring up |what are )?(?:the |some |all |any )?(?:available |public |live |street )*(?:cameras?|webcams?|cams|camera feeds?|feeds)\s+(?:in|of|at|across|around|near|from|over)\s+(.+)$/)
      || c.match(/^(?:show me |take me to )?the streets of (.+)$/) || c.match(/^(?:show me )?(?:live |public )*(?:cameras?|webcams?) (?:near|around) (me|here|this location|this place|where i am)$/);
    let places = null;
    if (!m) { // "show me London and Dubai (simultaneously)"
      const m2 = c.match(/^show me (.+?) and (.+?)(?: simultaneously| at the same time| together)?$/);
      if (!m2) return false;
      await geo().catch(() => null);
      const a = findPlace(m2[1]), b = findPlace(m2[2]);
      if (!a || !b) return false;
      places = [a, b];
    }
    this.caption(command, 'user');
    await geo().catch(() => null);
    const near = m && /^(?:me|here|this location|this place|where i am)$/.test(m[1].trim());
    if (near) {
      const f = this.placeFocus, you = this.ui.holo.you?.();
      const at = f ? { lat: f.lat, lon: f.lon, label: f.name } : you ? { lat: you.lat, lon: you.lon, label: 'you' } : null;
      if (!at) { await say(`I don't know where you are yet, ${this.title}. Allow location for this page.`); return true; }
      await this.showCams(at); return true;
    }
    places ||= [findPlace(m[1].replace(/\s+(?:simultaneously|together|right now|now)$/, ''))];
    if (!places[0]) { await say(`I don't know where ${m[1]} is, ${this.title}.`); return true; }
    // the Earth turns to the first place; cameras come up for each
    let h = this.ui.holo.all?.().find((x) => x.kind === 'globe');
    if (!h) h = this.ui.holo.show(this.ui.holo.earth());
    const first = places[0], ll = (p) => (p.type === 'city' ? { lat: p.city[3], lon: p.city[2], label: p.city[0] } : { lat: p.k.c[1], lon: p.k.c[0], label: p.k.n, country: p.k.cc });
    h.focusOn(ll(first).lat, ll(first).lon, places.length > 1 ? 1.2 : first.type === 'city' ? 2.4 : 1.6); h.showPlace(first.k, first.type === 'city' ? { lat: first.city[3], lon: first.city[2] } : null);
    let n = 0;
    for (const p of places) { const x = ll(p); n += await this.showCams({ ...x, country: p.type === 'country' ? p.k.cc : null, quiet: places.length > 1 }); }
    if (places.length > 1 && n) await say(`${n} cameras across ${places.map((p) => ll(p).label).join(' and ')}, ${this.title}. Tap one to bring it closer.`);
    return true;
  }

  /** Colours of the holograms by voice: all, one, the Earth, each different, two-colour blends, glow, transparency. */
  async colourCommand(c, command) {
    const H = this.ui.holo, all = H.all?.() || [];
    if (!all.length) return false;
    const say = (t) => this.voice.speak(t);
    const NAMES = { white: '#f4f7fa', silver: '#cfd8de', grey: '#a7b0b6', gray: '#a7b0b6', 'metallic grey': '#9aa4ab', cyan: '#5fdcf5', 'soft blue': '#8ab8ff', blue: '#4f8dff',
      'light blue': '#9cc9ff', 'dark blue': '#2f5fd0', teal: '#3fd0c0', green: '#5fe08a', yellow: '#ffe066', gold: '#ffc94d', orange: '#ffa043', red: '#ff5a4f', pink: '#ff8ad0', purple: '#b18cff', violet: '#b18cff', magenta: '#ff5ae0' };
    const names = Object.keys(NAMES).sort((x, y) => y.length - x.length).join('|');
    const colours = (t) => { const out = []; const re = new RegExp(`\\b(${names})\\b`, 'g'); let m; while ((m = re.exec(t))) out.push(NAMES[m[1]]); return out; };
    const target = (t) => /\b(?:all(?: the| my)? holograms?|every hologram|everything|all of them|the (?:entire|whole) (?:lab(?:oratory)?|room|scene|workspace)|the lab(?:oratory)?)\b/.test(t) ? 'all'
      : /\b(?:the )?(?:earth|globe|world|planet)\b/.test(t) ? 'globe' : /^(?:it|this|that|the hologram|this hologram|that hologram|the model|this one)$/.test(t.trim()) ? 'active' : null;
    // back to how they were
    if (/\b(?:return|reset|restore|go back|change back|put back|back to)\b.*\b(?:original|default|normal|usual)\b.*\bcolou?rs?\b|^(?:original|default) colou?rs?$/.test(c)) {
      this.caption(command, 'user'); all.forEach((h) => { h.setColour(null); h.setAlpha(1); h.bright = 1; if (h.kind !== 'globe') h.trueColor = prefs.holoColour ? 1 : 0; });
      await say(`Everything is back to its original colours, ${this.title}.`); return true;
    }
    if (/\b(?:give|make|colou?r)\b.*\b(?:every|each) (?:hologram|one|of them)\b.*\bdifferent colou?r|\bdifferent colou?rs?\b.*\b(?:each|every|all)\b/.test(c)) {
      this.caption(command, 'user'); const pal = ['#5fdcf5', '#ffc94d', '#b18cff', '#5fe08a', '#ff8ad0', '#ffa043'];
      all.forEach((h, i) => { h.trueColor = 0; h.setColour(pal[i % pal.length]); });
      await say(all.length > 1 ? `Done, ${this.title}: each one has its own colour now.` : `Done, ${this.title}. There's only one up, so it gets cyan.`); return true;
    }
    // glow and transparency
    const tgt0 = (c.match(/\b(?:make|turn)\s+(.+?)\s+(?:more |less |a bit |slightly )*(?:transparent|see[- ]through|solid|opaque)\b/) || [])[1];
    if (/\b(?:transparent|see[- ]through|opaque|solid)\b/.test(c) && /^(?:make|turn|more|less)/.test(c) && (!tgt0 || target(tgt0))) {
      this.caption(command, 'user'); const list = tgt0 && target(tgt0) === 'all' ? all : [H.active() || all[0]];
      const more = /\b(?:more transparent|see[- ]through|transparent)\b/.test(c) && !/\bless transparent\b/.test(c);
      list.forEach((h) => h.setAlpha((h.shared.uAlpha.value || 1) + (more ? -0.3 : 0.3)));
      await say(more ? `More transparent, ${this.title}.` : `More solid, ${this.title}.`); return true;
    }
    if (/^(?:make |turn )?(?:the )?(?:glow|holograms?|it|everything)?\s*(?:glow )?(?:brighter|dimmer|stronger|softer|more glow|less glow)|\b(?:increase|decrease|raise|lower|reduce) (?:the )?glow\b/.test(c)) {
      this.caption(command, 'user'); const up = /brighter|stronger|more glow|increase|raise/.test(c), list = /\ball|everything|holograms\b/.test(c) ? all : [H.active() || all[0]];
      list.forEach((h) => { h.bright = Math.max(0.35, Math.min(2, (h.bright || 1) * (up ? 1.35 : 0.72))); });
      await say(up ? `Brighter, ${this.title}.` : `Softer, ${this.title}.`); return true;
    }
    // "make all holograms white", "change the entire lab to grey and cyan", "make the earth blue and white", "make it red"
    const m = c.match(/^(?:please )?(?:make|turn|change|colou?r|paint|set)\s+(.+?)\s+(?:to |into |in |the colou?r )?((?:(?:metallic |soft |light |dark )?[a-z]+)(?:\s*(?:and|,|&|with|to)\s*(?:(?:metallic |soft |light |dark )?[a-z]+))?)(?:\s+colou?rs?)?$/);
    if (!m) return false;
    const who = target(m[1]), cols = colours(m[2]);
    if (!who || !cols.length || colours(m[1]).length) return false;
    this.caption(command, 'user');
    const list = who === 'all' ? all : who === 'globe' ? all.filter((h) => h.kind === 'globe') : [H.active() || all[0]];
    if (!list.length) { await say(`The Earth isn't up right now, ${this.title}. Say “show me the Earth” first.`); return true; }
    list.forEach((h) => { h.trueColor = 0; h.setColour(cols[0], cols[1] || null); });
    await say(`Done, ${this.title}.`); return true;
  }

  async showHologram(what) {
    const H = this.ui.holo, say = async (m) => { this.caption(m); await this.voice.speak(m); };
    const spec = H.builtIn(what);
    if (spec?.kind === 'globe') return this.showGlobe();
    if (spec) {
      H.show(spec, { keep: this.keepNext });
      await say(`Here is the ${spec.name}, ${this.title}. Turn it with the console or your hands, pinch a part to select it, or ask me anything about it.`);
      return;
    }
    set({ assistant: 'thinking' }); this.status('BUILDING THE HOLOGRAM');
    try {
      // a person (or a character): made from a real picture, as dots
      const info = await Promise.race([lookup(what).catch(() => null), new Promise((ok) => setTimeout(() => ok(null), 4000))]);
      if (info?.person && info.images.length) { this.subject = { ...info, query: what }; this.subjectPick = 0; await this.photoHologram(this.subject, 0); return; }
      // the real thing: its photos and what Wikipedia says about it, so the model is built to the dot, not guessed
      this.status('STUDYING THE REAL ONE');
      const pics = (info?.images || []).filter((i) => !/\.svg/i.test(i.url));
      const ordered = [...pics.filter((i) => i.main), ...pics.filter((i) => !i.main)].slice(0, 3);
      const images = (await Promise.all(ordered.map((i) => Promise.race([imageData(i.url), new Promise((ok) => setTimeout(() => ok(null), 6000))])))).filter(Boolean);
      if (info?.images?.length) this.ui.openWindow('gallery', { title: info.title, images: info.images, text: info.description ? info.description[0].toUpperCase() + info.description.slice(1) + '.' : '' });
      const subject = info?.title || what.replace(/^(the|a|an)\s+/i, '').replace(/\b\p{L}/gu, (c) => c.toUpperCase());
      const reference = info ? { images, text: [info.title, info.description, info.extract].filter(Boolean).join('. ') } : null;
      const first = `Give me a minute or two, ${this.title}. I'm building ${subject} from the real thing and checking it against photos as I go.`;
      this.caption(first); this.voice.speak(first);
      this.status('DESIGNING · STEP 1 OF 3');
      let s2 = await H.design({ request: `${subject} (a real thing or place: reproduce the real one exactly, with its real proportions)`, reference });
      s2.kind = 'landmark';
      this.ui.closeWindow?.();
      let h = H.show(s2, { keep: this.keepNext });
      // check it against the real thing and fix it, twice: each round sees pictures of the model next to the photos
      for (let round = 1; round <= 2; round++) {
        const views = H.views?.(s2);
        if (!views) break;
        this.status(`COMPARING WITH THE REAL ONE · STEP ${round + 1} OF 3`);
        try {
          const better = await H.design({ request: subject, current: s2, reference, views });
          better.kind = 'landmark';
          if (!better.parts?.length || better.parts.length < s2.parts.length * 0.7) { console.warn('refine: kept the better design', s2.parts.length, '→', better.parts?.length); continue; } // never swap for a simpler model
          s2 = { ...better, id: s2.id };
          if (h && H.all().includes(h)) H.replace(h, s2); else h = H.show(s2, { keep: this.keepNext });
        } catch (e) { console.warn('refine', e); break; }
      }
      await say(`Here is ${s2.name}, ${this.title}, checked against the real one. Turn it with your hands, or ask me about any part.`);
    } catch (e) { await say(e.message); } finally { this.status(''); if (state.assistant === 'thinking') set({ assistant: 'listening' }); }
  }

  async buildIdea() {
    const idea = this.idea; if (!idea) return true;
    clearTimeout(idea.timer); this.idea = null;
    const say = async (m) => { this.caption(m); await this.voice.speak(m); };
    const text = idea.text.join(' ').trim();
    if (!text) { this.status(''); await say(`I didn't catch the idea, ${this.title}. Say “I have an idea” and tell me again.`); return true; }
    const H = this.ui.holo;
    set({ assistant: 'thinking' }); this.status('TURNING YOUR IDEA INTO A HOLOGRAM');
    try {
      const spec = await H.design({ request: `An idea Mahdi described in his own words: “${text}”. Turn it into a clear, good-looking 3D model of what he means.` });
      spec.kind = 'idea'; spec.notes = text;
      const h = H.show(spec);
      // one round of checking: pictures of the model against what he described
      const views = H.views?.(spec);
      if (views) {
        this.status('CHECKING IT AGAINST YOUR IDEA');
        try {
          const better = await H.design({ request: `the idea Mahdi described: “${text}” (check every detail he gave is there and right)`, current: spec, views });
          if (better.parts?.length >= spec.parts.length * 0.7) { Object.assign(spec, better, { kind: 'idea', notes: text, id: spec.id }); H.replace(h, spec); }
        } catch (e) { console.warn('refine idea', e); }
      }
      H.save(h); // ideas are kept straight away
      await say(`${spec.say || `Here is your idea, ${this.title}.`} It's saved in your projects.`);
    } catch (e) { await say(e.message); } finally { this.status(''); if (state.assistant === 'thinking') set({ assistant: 'listening' }); }
    return true;
  }

  async editHologram(h, command) {
    const H = this.ui.holo, say = async (m) => { this.caption(m); await this.voice.speak(m); };
    set({ assistant: 'thinking' }); this.status('UPDATING THE HOLOGRAM');
    try {
      const spec = await H.design({ request: command, current: h.spec, selected: h.selectedPart() });
      spec.kind = h.spec.kind; spec.notes = [h.spec.notes, `• ${command}`].filter(Boolean).join('\n');
      if (h.spec.name !== spec.name && h.spec.kind === 'landmark') spec.name = h.spec.name;
      H.replace(h, spec);
      if (h.saved || h.spec.kind === 'idea') H.save(h);
      await say(spec.say || `Done, ${this.title}.`);
    } catch (e) { await say(e.message); } finally { this.status(''); if (state.assistant === 'thinking') set({ assistant: 'listening' }); }
  }

  async openProject(p) {
    const H = this.ui.holo;
    const h = H.show(JSON.parse(JSON.stringify(p)), { saved: true, keep: this.keepNext });
    const m = `Here is ${p.name}, ${this.title}.`; this.caption(m); await this.voice.speak(m);
    return h;
  }

  async holoInfo(h) {
    const facts = h.spec.facts || [];
    if (!facts.length) return this.send(`Tell me briefly about the hologram on display (${h.spec.name}).`);
    const m = facts.slice(0, 3).join(' ') + ` Ask me anything about it, ${this.title}.`;
    this.caption(m); await this.voice.speak(m);
  }

  holoAction(a, h) {
    const H = this.ui.holo;
    if (a === 'info') return this.holoInfo(h);
    if (a === 'close') return H.close(h);
    if (a === 'save') { H.save(h); const m = `Saved in your projects as ${h.spec.name}, ${this.title}.`; this.caption(m); return this.voice.speak(m); }
  }

  /** You pinched (or clicked) a part: it is selected, and BYTESTEIN names it. "What is this?" then means that part. */
  async holoTap(h, part, speak = true) {
    if (h.kind === 'globe' && part.id === 'earth' && h.lastHit) { // you touched a country
      await geo().catch(() => null);
      const k = countryAt(h.lastHit.lat, h.lastHit.lon);
      if (k) return this.focusPlace(h, { type: 'country', k }, speak);
    }
    const sel = h.select(part.id);
    if (!sel) { this.caption('Selection cleared.'); return; }
    this.caption(`${sel.label}${sel.info ? ' — ' + sel.info : ''}`);
    if (speak) await this.voice.speak(`${sel.label}.`);
  }

  /** You carried one hologram onto another: BYTESTEIN offers to combine them into one project. */
  async holoDrop(a, b) {
    const q = `Shall I combine ${b.spec.name} and ${a.spec.name} into one project, ${this.title}?`;
    this.caption(q);
    this.offer = { until: Date.now() + 20000, run: () => this.combine(b, a) };
    await this.voice.speak(q);
  }

  async combine(a, b) {
    const H = this.ui.holo;
    const spec = H.merge(a.spec, b.spec);
    H.close(a); H.close(b);
    const h = H.show(spec); H.save(h);
    const m = `Combined into ${spec.name}, and saved in your projects, ${this.title}.`;
    this.caption(m); await this.voice.speak(m);
  }

  /** The Earth, in colour, with a red pin where you are, turned so you face it. */
  async showGlobe() {
    const H = this.ui.holo, say = async (m) => { this.caption(m); await this.voice.speak(m); };
    const h = H.show(H.earth(), { keep: this.keepNext !== false }); // the Earth joins what's up
    if (h.spec.loc) { h.faceLocation(); h.select('you', true); h.selected = 'you'; }
    await say(h.spec.loc ? `Here is the Earth, ${this.title}. The red pin is you${h.spec.loc.label ? `, in ${h.spec.loc.label}` : ''}. Say “zoom in” to come closer.` : `Here is the Earth, ${this.title}. Allow location for this page and I'll pin where you are.`);
  }

  /** "Who is…", "tell me about…", "show me pictures of…": pictures in a window, and the answer out loud. */
  async mediaCommand(command) {
    const c = command.toLowerCase().replace(/[?!.]+$/, '').trim();
    const m = c.replace(/^(?:can you|could you|would you|please|hey|ok|okay)\s+/, '').match(/^(?:(?:who (?:is|was|are|were)|who's|tell me (?:more )?(?:about|who)|explain(?: to me)?(?: who| what)?|describe|talk (?:to me )?about|what do you know about|give me (?:info|information|details) (?:about|on)|what (?:is|was|are|were) the history of|show me (?:some |a )?(?:pictures?|photos?|images?) of|(?:pictures?|photos?|images?) of|what does (.+?) look like|what is|what's|what are))\s+(.+?)(?:\s+(?:is|was|looks like))?$/);
    if (!m) return false;
    const subject = (m[2] || m[1] || '').replace(/^(?:the|a|an)\s+/, '').trim();
    if (!subject || /^(?:my|it|this|that|you|yourself|me|today|tomorrow|the weather|weather|the news|news|the time|time|the date|a |an |how |why |the difference|your|in front|on my|happening|going on|up|new)\b/.test(subject) || subject.split(' ').length > 7) return false;
    // "what is…" only for names of things (not "what is 5 times 3", "what is the plan")
    if (/^(?:what is|what's|what are)\b/.test(c) && (/\d/.test(subject) || /^(?:the )?(?:plan|time|date|weather|score|answer|best|difference|meaning)\b/.test(subject))) return false;
    const picturesOnly = /(?:pictures?|photos?|images?) of|look like/.test(c);
    this.caption(command, 'user');
    const shown = lookup(subject).then((info) => {
      this.subject = info ? { ...info, query: subject } : null; this.subjectPick = 0;
      if (info?.images?.length) this.ui.openWindow('gallery', { title: info.title, images: info.images, text: info.description ? info.description[0].toUpperCase() + info.description.slice(1) + '.' : '', subject: info.title });
      return info;
    }).catch(() => null);
    if (picturesOnly) {
      set({ assistant: 'thinking' }); this.status('FINDING PICTURES');
      const info = await shown; this.status('');
      set({ assistant: 'listening' });
      const msg = info?.images?.length ? `Here are pictures of ${info.title}, ${this.title}. Say “make it a hologram” to see one in 3D.` : `I couldn't find pictures of ${subject}, ${this.title}.`;
      this.caption(msg); await this.voice.speak(msg);
      return true;
    }
    await Promise.all([shown, this.send(command)]);
    return true;
  }

  /** A picture made into a hologram of dots, with its specs beside it. */
  async photoHologram(info, pick = 0) {
    const say = async (m) => { this.caption(m); await this.voice.speak(m); };
    if (!info?.images?.length) return say(`I need a picture first, ${this.title}. Ask me who someone is, or to show you pictures of something.`);
    const H = this.ui.holo, img = info.images[pick] || info.images[0];
    const spec = { name: info.title, alt: pick ? [] : info.images.slice(1).map((i) => i.url), kind: 'photo', person: !!info.person || /\bcharacter\b/i.test(info.description || ''), image: img.url, source: info.url, parts: [{ id: 'figure', label: info.title, info: info.description || '' }], facts: factsFrom(info) };
    this.ui.closeWindow();
    const h = H.show(spec); h.specsOn = true;
    subjectSpecs(info.title, info.extract).then((sp) => { if (sp?.length && h.spec === spec) spec.facts = sp; }).catch(() => {});
    set({ assistant: 'listening' }); this.status('');
    await say(info.person ? `Here is ${info.title}, ${this.title}. Turn ${this.pronoun(info)} with your hands, or say “life size” to have ${this.pronoun(info)} stand in front of you.` : `Here is ${info.title}, ${this.title}, with the specs beside it. Ask me anything.`);
  }

  /** him / her / them, from the Wikipedia summary. */
  pronoun(info) {
    const t = ` ${info?.extract || ''} `.toLowerCase();
    const he = (t.match(/ (he|his|him) /g) || []).length, she = (t.match(/ (she|her|hers) /g) || []).length;
    return he > she ? 'him' : she > he ? 'her' : 'them';
  }

  /** How tall someone is, from their specs ("Height: 1.70 m", "170 cm", "5 ft 7 in"); 1.75 m if no one says. */
  realHeight(h) {
    if (h.spec.dims?.height) return h.spec.dims.height;
    const f = (h.spec.facts || []).join(' · ');
    let m = f.match(/height[^·]*?(\d(?:[.,]\d+)?)\s*m\b/i); if (m) return parseFloat(m[1].replace(',', '.'));
    m = f.match(/height[^·]*?(\d{3})\s*cm/i); if (m) return parseInt(m[1], 10) / 100;
    m = f.match(/height[^·]*?(\d)\s*(?:ft|feet|')\s*(\d{1,2})?/i); if (m) return (parseInt(m[1], 10) * 12 + parseInt(m[2] || '0', 10)) * 0.0254;
    return 1.75;
  }

  /** Phone call reminders by voice. False if it isn't about them. */
  async callCommand(command) {
    const c = command.toLowerCase().replace(/[.!?]+$/, '').trim();
    const say = async (m) => { this.caption(m); await this.voice.speak(m); };
    const about = /\b(?:phone ?calls?|call reminders?|calls? me|ring me|test call)\b/.test(c);
    if (!about) return false;
    if (/\btest\b|^(?:call|ring) me(?: now)?$/.test(c)) {
      this.caption(command, 'user');
      if (!calls.ready()) { this.ui.openWindow('settings', { tab: 'calls' }); await say(`Phone calls aren't set up yet, ${this.title}. Here's what I need.`); return true; }
      try { await calls.testCall(); await say(`Calling you now, ${this.title}. Your phone should ring within a minute or two.`); }
      catch (e) { await say(`I couldn't start the call, ${this.title}. ${e.message}`); }
      return true;
    }
    if (/\b(?:stop|turn off|disable|cancel|no more|don'?t)\b/.test(c)) {
      this.caption(command, 'user'); await calls.turnOff(); await say(`Very well, ${this.title}. No more phone calls.`); return true;
    }
    if (/\b(?:set ?up|turn on|enable|start|call me (?:an hour |one hour )?before|remind me by phone|phone me)\b/.test(c)) {
      this.caption(command, 'user');
      if (calls.ready()) { const n = calls.upcoming().length; await say(`They're already on, ${this.title}: I'll ring ${calls.config().to} an hour before each plan. ${n ? `${n} call${n > 1 ? 's' : ''} to come.` : 'Nothing in your calendar yet.'}`); return true; }
      this.ui.openWindow('settings', { tab: 'calls' });
      await say(`Here's what I need to ring you, ${this.title}. Type the details in the normal browser view.`);
      return true;
    }
    return false;
  }

  /** Swiping the console (or "next design"): your saved designs, one after another. */
  swipeDesign(dir) {
    const H = this.ui.holo, h = H.active(), d = H.designs();
    if (!d.n) return;
    if (!h) return this.openProject(d.list[0]);
    if (h.editing) this.editAction('done', true);
    const i = d.cur < 0 ? (dir > 0 ? 0 : d.n - 1) : (d.cur + dir + d.n) % d.n;
    const spec = JSON.parse(JSON.stringify(d.list[i]));
    if (spec.kind === 'globe') spec.loc = H.you();
    H.replace(h, spec); h.spec.id = spec.id; h.saved = !!spec.id;
    if (spec.kind === 'globe' && spec.loc) h.faceLocation();
    this.caption(`${spec.name}${d.n > 1 ? ` · ${i + 1} of ${d.n}` : ''}`);
  }

  /** 3D Spawn: build something new. */
  async spawn3D() {
    if (this.idea) return;
    this.idea = { text: [], timer: null };
    this.status('I’M LISTENING · SAY “BUILD IT” WHEN YOU’RE DONE');
    const m = `What shall I build, ${this.title}? Describe it, and say “build it” when you're done.`;
    this.caption(m); await this.voice.speak(m);
  }

  /** Another design of the same thing: a new version, saved as its own project, so you can swipe between them. */
  async variation(h, command) {
    const H = this.ui.holo, say = async (m) => { this.caption(m); await this.voice.speak(m); };
    if (h.kind === 'globe' || h.kind === 'photo') return say(`I can only make new versions of designs, ${this.title}.`);
    set({ assistant: 'thinking' }); this.status('DESIGNING ANOTHER VERSION');
    try {
      const spec = await H.design({ request: `A clearly different design of “${h.spec.name}”${h.spec.notes ? ` (what Mahdi asked for: ${h.spec.notes.slice(0, 800)})` : ''}. ${command}. Keep what it is, change the style, shape or layout.` });
      spec.kind = 'idea'; spec.notes = [h.spec.notes, `• ${command}`].filter(Boolean).join('\n');
      if (spec.name === h.spec.name) spec.name += ' (version 2)';
      H.replace(h, spec); h.spec.id = undefined; H.save(h);
      await say(`${spec.say || `Here is another design, ${this.title}.`} Swipe the console to compare them.`);
    } catch (e) { await say(e.message); } finally { this.status(''); if (state.assistant === 'thinking') set({ assistant: 'listening' }); }
  }

  /** Editing a design by hand: Edit, then pinch parts to move them (both hands on one to resize); Duplicate, Delete, Undo, Done. */
  async editAction(a, quiet = false) {
    const H = this.ui.holo, h = H.active(), say = async (m) => { this.caption(m); if (!quiet) await this.voice.speak(m); };
    if (!h) return;
    const snap = () => JSON.stringify(h.spec.parts);
    if (a === 'start') {
      if (h.kind === 'globe' || h.kind === 'photo') return say(`That one can't be taken apart, ${this.title}.`);
      h.editing = true; h.autoSpin = false; h.explode(0); h.history = [snap()];
      return say(`Edit mode, ${this.title}. Pinch a part and move it; put both hands on a part to resize it.`);
    }
    if (a === 'done') { h.editing = false; if (h.history?.length > 1) { H.save(h); return say(`Saved your changes, ${this.title}.`); } return; }
    const sel = h.selectedPart();
    if (a === 'undo') {
      if (!(h.history?.length > 1)) return;
      h.history.pop(); h.spec.parts = JSON.parse(h.history.at(-1)); H.replace(h, h.spec, { instant: true }); H.save(h); this.caption('Undone.'); return;
    }
    if (!sel) return say(`Pinch a part first, ${this.title}.`);
    if (a === 'del') {
      if (h.spec.parts.length < 2) return;
      h.spec.parts = h.spec.parts.filter((p) => p !== sel); h.selected = null;
    } else if (a === 'dup') {
      const copy = JSON.parse(JSON.stringify(sel)); copy.id = sel.id + '-' + Math.random().toString(36).slice(2, 5);
      const [x = 0, y = 0, z = 0] = copy.pos || []; copy.pos = [x + (copy.size?.[0] || 1) * 1.1, y, z];
      h.spec.parts.push(copy); h.selected = copy.id;
    }
    H.replace(h, h.spec, { instant: true });
    h.history = [...(h.history || []), snap()].slice(-30);
    H.save(h);
    this.caption(a === 'del' ? `Deleted ${sel.label}.` : `Duplicated ${sel.label}.`);
  }

  /** A part was moved or resized by hand: keep it, and remember it for Undo. */
  holoEdited(h, rebuild) {
    const H = this.ui.holo;
    if (rebuild) H.replace(h, h.spec, { instant: true });
    h.history = [...(h.history || [JSON.stringify(h.spec.parts)]), JSON.stringify(h.spec.parts)].slice(-30);
    H.save(h);
  }

  /** After waking up BYTESTEIN asks before it shows anything: the panels only come out with your yes. */
  offerPanels() {
    if (this.ui.panelsOut()) return;
    this.offer = { until: Date.now() + 20000, run: async () => { this.ui.spawnPanels(true); const m = `Here you are, ${this.title}.`; this.caption(m); await this.voice.speak(m); } };
  }

  async lockCommand(command) {
    const c = command.toLowerCase().replace(/[.!?,]+/g, '').replace(/^(hey |ok |okay )?(byte ?stein|byte|bite|bight)\s*/, '').replace(/\s*please$/, '').trim();
    if (/\bvoice\b/.test(c)) return false; // "voice lock" is something else (Settings → Voice)
    const lockIt = /^(lock|lock it|lock up|lock this|lock that|lock here|stay|stay there|stay here|don'?t move|stop following( me)?|lock (the )?mode)$|\b(go (in|into|to|on) (lock|log|lot|lok|look) mode|(lock|log|lot|lok) mode( on)?|stop following me|don'?t follow me|keep it (here|there|in place)|turn on lock mode|lock (it|the (screen|dashboard|panels?|display|view|interface)|everything|the layout)( here| in place| there)?|lock in place|lock (it |this )?in|lock it down|stay (here|there|put|in place)|freeze (the )?(dashboard|screen))\b/.test(c);
    const unlock = /^(unlock|unlocked|follow|follow me)$|\b(un ?lock|unlock(ed)?|exit (lock|log|lot) mode|(lock|log|lot) mode off|come with me|start following( me)?|unlock( it| the (screen|dashboard|panels?))?|exit lock mode|leave lock mode|lock mode off|turn off lock mode|stop lock mode|follow me( again)?)\b/.test(c);
    if (/\b(reset|fix|restore|tidy|clean up|put back|arrange)\b.*\b(layout|panels?|dashboard|screens?|everything)\b|\bput (the |all the )?panels back\b/.test(c)) {
      this.caption(command, 'user'); this.ui.runAction({ action: 'reset_layout' });
      const m = `Everything is back in its place, ${this.title}.`; this.caption(m); await this.voice.speak(m); return true;
    }
    if (!lockIt && !unlock) return false;
    this.caption(command, 'user');
    const on = unlock ? false : true;
    this.ui.lock(on);
    const m = on ? `Locked in place, ${this.title}. Walk up to it and use your hands. Say unlock when you want it to follow you again.`
      : `Unlocked, ${this.title}. I'll follow you again.`;
    this.caption(m); await this.voice.speak(m);
    return true;
  }

  /** The live map: "show me where I am", "where am I?", "zoom in on my location", "track me"; "zoom in/out" while it's open. */
  async mapCommand(command) {
    const c = command.toLowerCase().replace(/[.!?]+$/, '');
    if (state.travel) return false;
    const L = state.location;
    if (this.ui.mapOpen?.() && /^(zoom in|zoom out|closer|further|farther|zoom in more|zoom out more|zoom (way )?(in|out))$/.test(c)) {
      this.ui.mapZoom(/in|closer/.test(c) ? 2 : -2); return true;
    }
    const ask = /\bwhere am i\b|\b(show|zoom in on|zoom into|zoom to|find|track|locate|follow)\b.*\b(me|my (location|position|address)|where i am)\b|\b(map|my location)\b.*\b(show|open|zoom)\b|^(open|show) (the )?map$|\bshow me (on )?(the )?map\b/.test(c);
    if (!ask) return false;
    this.caption(command, 'user');
    if (!L || L.error) { const m = `I don't know where you are yet, ${this.title}. Allow location in Settings, Privacy.`; this.caption(m); await this.voice.speak(m); return true; }
    this.ui.showMap();
    const A = L.address || {};
    const where = [A.place, A.street, A.area || L.label].filter(Boolean).slice(0, 3).join(', ') || L.label || 'here';
    const m = `You're at ${where}, ${this.title}.`;
    this.caption(m); await this.voice.speak(m);
    return true;
  }

  /** Immersive places: "take me to Tokyo", "another view", "where am I?", "take me home". */
  async travelCommand(command) {
    const c = command.toLowerCase().replace(/[.!?]+$/, '');
    const here = state.travel;
    if (here) {
      if (/\b(out|exit|leave|close|stop|end|quit|back|home|dashboard|return|enough|done|finish|escape)\b/.test(c) && !/\b(next|another|more)\b/.test(c)) {
        this.caption(command, 'user'); this.ui.travel('home');
        const m = `Welcome back, ${this.title}.`; this.caption(m); await this.voice.speak(m); return true;
      }
      if (/\b(next|another|different|other)\s+(view|place|spot|photo|angle|one|location)\b|\bshow me more\b/.test(c)) {
        this.caption(command, 'user');
        const r = await this.ui.travel('next');
        const m = r.ok ? `${r.item.name}.` : r.error === 'only' ? `That's the only 360° view I found of ${here.place}, ${this.title}.` : `I couldn't load another view, ${this.title}.`;
        this.caption(m); await this.voice.speak(m); return true;
      }
      if (/\bwhere am i\b|\bwhat (is this|am i looking at)\b|\bwhere is this\b/.test(c)) {
        const it = here.items?.[here.index];
        if (!it) return false;
        this.caption(command, 'user');
        const m = `You're in ${here.place}: ${it.name}. Photo by ${it.artist}.`; this.caption(m); await this.voice.speak(m); return true;
      }
    }
    if (/\b(where can (i|you take me|we) go|what places|show (me )?(the )?(places|cities|360 places)|list (of )?(places|cities)|places i can (go|visit))\b/.test(c)) {
      this.caption(command, 'user'); this.ui.openWindow('places');
      const m2 = `Pick anywhere you like, ${this.title}, or name any city.`; this.caption(m2); await this.voice.speak(m2); return true;
    }
    const m = c.match(/\b(?:take me to|bring me to|travel to|teleport me to|transport me to|fly me to|go to|let'?s go to|visit|i want to (?:go to|see|visit|be in)|immersive view of|show me (?:a 360 (?:view )?of|360 of|an immersive view of)|put me in)\s+(.+)/);
    if (!m) return false;
    let place = m[1].replace(/\b(please|now|byte|bytestein|in (360|vr|virtual reality|immersive( view)?)|immersive(ly)?)\b/g, ' ').replace(/\s+/g, ' ').trim();
    place = place.replace(/^(the city of|the|a|an)\s+/, '');
    if (!place || /^(sleep|bed|settings|files|browser|apps|music|my |the dashboard|home|calendar|weather)/.test(place)) return false;
    if (/^(somewhere|anywhere|something|some ?place|a (nice|cool|beautiful|new|different|random) (place|city|spot)|(nice|cool|beautiful|new|other) places?|places?|the world|around the world)\b/.test(place)) {
      this.caption(command, 'user'); this.ui.openWindow('places');
      const m2 = `Pick anywhere you like, ${this.title}, or name any city.`; this.caption(m2); await this.voice.speak(m2); return true;
    }
    place = place.replace(/\b\w/g, (ch) => ch.toUpperCase());
    this.caption(command, 'user');
    await this.travelTo(place);
    return true;
  }

  /** Go to a place; also used when the AI decides to take you somewhere (speak: false, it already replied). */
  async travelTo(place, { speak = true } = {}) {
    set({ assistant: 'thinking' });
    const r = await this.ui.travel('go', place);
    set({ assistant: state.sleep ? 'sleep' : 'listening' });
    let m;
    if (r.ok) m = speak ? `Welcome to ${place}, ${this.title}. ${r.item.name}.` : null;
    else if (r.error === 'cancelled') return;
    else if (r.error === 'none') m = `I couldn't find a real 360° photo of ${place}, ${this.title}. Try a bigger city or a famous landmark there.`;
    else if (r.error === 'load') m = `The 360° photos of ${place} wouldn't load, ${this.title}. Check the internet connection.`;
    else m = `${r.error} ${this.title}.`;
    if (m) { this.caption(m); await this.voice.speak(m); }
  }

  /** Questions about the headset's calendar, answered at once. Adding, moving or deleting goes to the AI, which understands dates. */
  async calendarCommand(command) {
    const c = command.toLowerCase();
    const about = /\b(calendar|schedule|agenda|appointments?|events?|meetings?|plans)\b/.test(c) || /\bwhat (do i have|have i got|am i doing)\b/.test(c);
    if (!about) return false;
    if (/\b(add|create|put|book|set up|move|change|reschedule|cancel|delete|remove|remind|schedule (?:a|an|me|my|it|the))\b/.test(c)) return false; // the AI handles changes
    if (!/\b(what|what's|whats|show|open|do i have|any|anything|read|tell|is there|how many|check)\b/.test(c)) return false;
    const day = new Date(); day.setHours(0, 0, 0, 0);
    let span = 1, name = 'today';
    if (/tomorrow/.test(c)) { day.setDate(day.getDate() + 1); name = 'tomorrow'; }
    else if (/\b(this week|week|next few days|coming days)\b/.test(c)) { span = 7; name = 'this week'; }
    this.caption(command, 'user');
    this.ui.openWindow('calendar', { day: day.toISOString() });
    const list = calendar.between(day, new Date(day.getTime() + span * 864e5));
    const tm = (e) => (e.allDay ? 'all day' : 'at ' + new Date(e.start).toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' }));
    const dn = (e) => (span > 1 ? new Date(e.start).toLocaleDateString('en-US', { weekday: 'long' }) + ' ' : '');
    const line = list.length
      ? `You have ${list.length === 1 ? 'one event' : list.length + ' events'} ${name}, ${this.title}: ${list.map((e) => `${e.title}, ${dn(e)}${tm(e)}`).join('; ')}.`
      : `Nothing on your calendar ${name}, ${this.title}.`;
    this.caption(line);
    await this.voice.speak(line);
    return true;
  }

  /** Weather questions about where you are: answered at once from the live forecast, with the Weather app open. */
  async weatherCommand(command) {
    const c = command.toLowerCase();
    if (!/\b(weather|forecast|temperature|rain|raining|sunny|snow|snowing|hot|cold|warm|umbrella|degrees)\b/.test(c)) return false;
    if (!/\b(what|what's|whats|how|will|is|should|open|show|tell|do i need|going to|gonna)\b/.test(c)) return false;
    if (/\b(in|at|for)\s+(?!the\b|today\b|tomorrow\b|this\b|my\b|here\b)[a-z]{3,}/.test(c.replace(/\b(in|for) (the )?(morning|afternoon|evening|week|weekend)\b/g, ''))) return false; // another place: the AI answers
    const W = state.weather;
    this.caption(command, 'user');
    this.ui.openWindow('weather');
    const say = async (line) => { this.caption(line); await this.voice.speak(line); };
    if (!W?.current) { await say(state.location?.error ? `I need your location for the weather, ${this.title}.` : `The forecast is still loading, ${this.title}.`); return true; }
    const r = (n) => Math.round(n);
    const day = (d, name) => `${name}: ${d.condition.toLowerCase()}, between ${r(d.min)} and ${r(d.max)} degrees${d.rain >= 30 ? `, with a ${d.rain}% chance of rain` : ''}`;
    if (/tomorrow/.test(c) && W.daily?.[1]) {
      const d = W.daily[1], wet = d.rain >= 50 || /rain|shower|drizzle|thunder/i.test(d.condition);
      await say(`${day(d, 'Tomorrow')}.${/umbrella|rain/.test(c) ? (wet ? ' Take an umbrella.' : ' You shouldn’t need an umbrella.') : ''}`);
      return true;
    }
    if (/\b(week|weekend|next few days|coming days)\b/.test(c) && W.daily?.length > 3) {
      await say(W.daily.slice(1, 4).map((d) => day(d, new Date(d.date + 'T12:00').toLocaleDateString('en-US', { weekday: 'long' }))).join('. ') + '.');
      return true;
    }
    const t = W.daily?.[0], cur = W.current;
    const wet = (t?.rain ?? 0) >= 50 || /rain|shower|drizzle|thunder/i.test(cur.condition);
    await say(`It's ${r(cur.temperature)} degrees and ${cur.condition.toLowerCase()}${cur.feels != null && Math.abs(cur.feels - cur.temperature) >= 2 ? `, feeling like ${r(cur.feels)}` : ''}.`
      + (t ? ` Today ranges from ${r(t.min)} to ${r(t.max)}.` : '') + (/umbrella|rain/.test(c) ? (wet ? ' Rain is likely, so take an umbrella.' : ' No rain expected.') : ''));
    return true;
  }

  /** "Open my photos" opens the Photos folder; "show me the picture you made" opens the newest one. Same for
   *  presentations, documents and spreadsheets. False if it isn't about those. */
  async folderCommand(command) {
    const c = command.toLowerCase();
    if (!/\b(open|show|see|view|display|bring up|pull up|where (?:is|are))\b/.test(c)) return false;
    const kinds = [
      ['Photos', /\b(photos?|pictures?|pics?|images?|drawings?)\b/, 'photo'],
      ['Presentations', /\b(presentations?|power ?points?|slides?|slide ?shows?|decks?)\b/, 'presentation'],
      ['Documents', /\b(documents?|docs?|word (?:files?|documents?)|reports?|letters?)\b/, 'document'],
      ['Spreadsheets', /\b(spreadsheets?|excel(?: files?)?|sheets?|budgets?|trackers?)\b/, 'spreadsheet'],
    ];
    const k = kinds.find(([, re]) => re.test(c));
    if (!k) return false;
    const [folder, , word] = k;
    this.caption(command, 'user');
    // one particular file: "the photo you made", "my last presentation", "that picture"
    const one = /\b(last|latest|newest|recent|that|the one|you (?:just )?(?:made|created|drew|did|generated)|it)\b/.test(c) && !new RegExp(`\\b${word}s\\b`).test(c.replace(/\bslides\b/, 'slide'));
    if (one) {
      let items = [];
      try { items = (await get(`/api/files?path=${encodeURIComponent(folder)}`)).items.filter((f) => !f.dir); } catch {}
      items.sort((a, b) => String(b.modified).localeCompare(String(a.modified)));
      if (items[0]) {
        this.ui.openWindow('filepreview', { path: items[0].path });
        await this.voice.speak(`Here's ${items[0].name.replace(/\.[^.]+$/, '')}, ${this.title}.`);
        return true;
      }
      this.ui.openWindow('files', { path: folder });
      await this.voice.speak(`You don't have any ${word}s yet, ${this.title}.`);
      return true;
    }
    this.ui.openWindow('files', { path: folder });
    await this.voice.speak(`Your ${folder.toLowerCase()}, ${this.title}.`);
    return true;
  }

  /** "Add buy milk to my list", "tick off milk", "what's on my to-do list"… Returns false if it isn't a to-do command. */
  async todoCommand(command) {
    const c = todos.parse(command);
    if (!c) return false;
    const say = async (line) => { this.caption(line); await this.voice.speak(line); };
    if (c.kind === 'add') {
      const t = todos.add(c.text);
      if (!t) return false;
      this.caption(command, 'user');
      await say(`Added “${t.text}” to your list, ${this.title}.`);
      return true;
    }
    if (c.kind === 'done' || c.kind === 'remove') {
      const t = todos.find(c.text, { open: c.kind === 'done' });
      if (!t) return false; // e.g. "check the weather": not about the list, so the AI answers it
      this.caption(command, 'user');
      if (c.kind === 'done') todos.toggle(t.id); else todos.remove(t.id);
      const left = todos.list().filter((x) => !x.done).length;
      await say(c.kind === 'done'
        ? (left ? `Done: ${t.text}. ${left} left, ${this.title}.` : `Done: ${t.text}. That's everything for today, ${this.title}!`)
        : `Removed “${t.text}”.`);
      return true;
    }
    this.caption(command, 'user');
    if (c.kind === 'clear') {
      todos.clearDone();
      const left = todos.list().length;
      await say(left ? `Cleared the ticked items. ${left} still to do.` : `Your list is clear, ${this.title}.`);
      return true;
    }
    // read
    this.ui.openWindow('todos');
    const open = todos.list().filter((x) => !x.done);
    await say(open.length ? `You have ${open.length} thing${open.length === 1 ? '' : 's'} to do, ${this.title}: ${open.map((t) => t.text).join('; ')}.`
      : `Nothing left on your list today, ${this.title}.`);
    return true;
  }

  /** "Open YouTube": BYTESTEIN sections open in the dashboard; web apps open in a Quest Browser tab. */
  async openApp(app, said) {
    this.caption(said, 'user');
    if (app.internal) {
      this.ui.openWindow(app.view);
      await this.voice.speak(`${app.title}, ${this.title}.`);
      return;
    }
    if (app.always) { // explain the options first (WhatsApp: the Quest app is better than the web page)
      this.ui.openWindow('launch', { app });
      await this.voice.speak(`${app.say} ${this.title}.`.replace('. Mahdi', ', Mahdi'));
      return;
    }
    if (this.ui.openExternal(app.url)) {
      await this.voice.speak(`Opening ${app.title}, ${this.title}!`);
    } else { // Quest only opens new tabs after a tap, so offer one big button
      this.ui.openWindow('launch', { app });
      await this.voice.speak(`${app.title} is ready, ${this.title}. Pinch the button to open it.`);
    }
  }

  onBargeIn() {
    this.abort?.abort();
    if (this.storyRun) this.storyRun.stopped = true;
    this.openConversation(9000);
    this.status('Listening…', 1500);
  }

  /** Push-to-talk / tap on the sphere. */
  tap() {
    if (state.caps && !state.caps.ai) { this.status('ADD YOUR GEMINI KEY IN SETTINGS → KEYS', 5000); return; }
    if (state.sleep) { this.status('SLEEP MODE · SAY “GOOD MORNING, BYTESTEIN”', 4000); return; }
    if (state.assistant === 'speaking') { this.voice.stopSpeaking(); }
    this.openConversation(9000);
    this.status(prefs.voiceMode === 'push' ? 'Listening… speak now' : 'Listening…', 3000);
  }

  openConversation(ms) { set({ conversationOpenUntil: Date.now() + ms }); }

  status(msg, ms = 0) {
    set({ status: msg });
    clearTimeout(this.statusTimer);
    if (ms) this.statusTimer = setTimeout(() => set({ status: '' }), ms);
  }

  // ------------------------------------------------------------ AI turns
  async send(text, { look = false, image = null, silent = false } = {}) {
    this.caption(text, 'user');
    this.abort?.abort();
    const ctrl = new AbortController();
    this.abort = ctrl;
    set({ assistant: 'thinking' });
    this.status('THINKING');
    try {
      if (look && !image) image = await this.tryCapture();
      const r = await post('/api/chat', { text, device: deviceContext(), image }, { signal: ctrl.signal });
      if (ctrl.signal.aborted) return;
      if (look && image) this.ui.openWindow('gallery', { title: 'What I see', images: [{ url: image, caption: 'The camera, just now (this picture stays on the headset)' }], text: r.reply }); // the picture it looked at
      await this.handle(r, { silent });
    } catch (e) {
      if (e.name === 'AbortError') return;
      console.error(e);
      set({ assistant: 'listening' });
      const msg = e.status === 401 ? 'The headset is not paired with the server.' : `I couldn't reach the server, ${this.title}.`;
      this.caption(msg);
      this.voice.speak(msg);
    } finally {
      if (this.abort === ctrl) this.abort = null;
      this.status('');
    }
  }

  async tryCapture() {
    if (!prefs.cameraAI) return null;
    if (state.caps?.vision === false) return null; // this brain can't see images: never switch the camera on
    this.status('CAPTURING ONE CAMERA FRAME');
    try { return await captureFrame(); } catch (e) {
      this.status(e.message, 4000);
      return null;
    }
  }

  async handle(r, { silent = false } = {}) {
    if (r.pending?.length) set({ pending: [...state.pending, ...r.pending] });
    if (!prefs.voiceOnly) for (const c of r.cards || []) this.ui.showCard(c);
    if (r.pending?.length) this.ui.openWindow('confirm');
    if (r.files?.length) this.ui.notifyFiles(r.files);
    let followImage = null;
    for (const a of r.actions || []) {
      if (a.action === 'capture_camera') followImage = await this.tryCapture();
      else this.ui.runAction(a);
    }
    this.caption(r.reply);
    set({ assistant: state.sleep ? 'sleep' : 'listening' });
    if (!silent) await this.voice.speak(r.reply);
    this.openConversation(10000);
    if (followImage) await this.send('[Camera frame attached as requested.]', { image: followImage });
    else if ((r.actions || []).some((a) => a.action === 'capture_camera')) {
      await this.send('[The camera frame could not be captured on this device or permission was not granted.]');
    }
  }

  async confirm(id, approve) {
    set({ pending: state.pending.filter((p) => p.id !== id) });
    if (!state.pending.length && state.window === 'confirm') this.ui.closeWindow();
    set({ assistant: 'thinking' });
    this.status(approve ? 'CONFIRMED' : 'CANCELLED', 1500);
    try {
      const r = await post('/api/confirm', { id, approve, device: deviceContext() });
      await this.handle(r);
    } catch (e) {
      set({ assistant: 'listening' });
      this.caption(`That action failed: ${e.message}`);
    }
  }

  // ------------------------------------------------------------ routines
  async goodMorning() {
    if (state.sleep) this.wake(false);
    const greet = `Good morning, ${this.title}.`;
    this.caption(greet);
    const show = !prefs.voiceOnly && this.ui.panelsOut(); // nothing appears unless your panels are out
    if (show) this.ui.openWindow('briefing', { loading: true });
    const speaking = this.voice.speak(greet);
    set({ assistant: 'thinking' });
    this.status('PREPARING YOUR BRIEFING');
    try {
      const [r] = await Promise.all([post('/api/briefing', { device: deviceContext() }), speaking]);
      if (show) this.ui.openWindow('briefing', { data: r.data });
      await this.handle({ ...r, cards: [] });
      const open = todos.list().filter((t) => !t.done); // today's to-do list, kept on this headset
      if (open.length) {
        const line = `On your to-do list: ${open.slice(0, 5).map((t) => t.text).join('; ')}${open.length > 5 ? `, and ${open.length - 5} more` : ''}.`;
        this.caption(line);
        await this.voice.speak(line);
      }
      if (!this.ui.panelsOut()) { const q = `Shall I bring up your console, ${this.title}?`; this.caption(q); await this.voice.speak(q); this.offerPanels(); }
    } catch (e) {
      set({ assistant: 'listening' });
      const msg = e.status === 401 ? 'The headset is not paired with the server.' : `I couldn't prepare the briefing: ${e.message}`;
      this.caption(msg);
      await this.voice.speak(msg);
    } finally { this.status(''); }
  }

  async goodnight() {
    const msg = `Goodnight, ${this.title}.`;
    this.caption(msg);
    await this.voice.speak(msg);
    this.sleep();
  }

  sleep() {
    this.abort?.abort();
    if (state.travel) this.ui.travel('home');
    this.ui.closeWindow();
    set({ sleep: true, assistant: 'sleep', caption: '', status: 'SLEEP MODE · SAY “GOOD MORNING, BYTESTEIN”' });
    this.voice.applyMute();
    this.ui.applyTheme();
  }

  wake(greet) {
    set({ sleep: false, assistant: 'listening', status: '' });
    this.refreshMessages?.(); // mail isn't checked while asleep, so check as soon as BYTESTEIN wakes
    this.voice.applyMute();
    this.ui.applyTheme();
    if (greet) { const m = `Welcome back, ${this.title}.`; this.caption(m); this.voice.speak(m); }
  }

  // ------------------------------------------------------------ background (kept minimal; reminders survive sleep)
  startBackground() {
    const reminders = async () => {
      try {
        const { due } = await get('/api/reminders/due');
        for (const r of due) {
          const msg = `Reminder, ${this.title}: ${r.text}`;
          this.ui.showCard({ title: 'Reminder', body: r.text });
          this.caption(msg);
          await this.voice.speak(msg);
        }
      } catch { /* offline */ }
    };
    const messages = async () => {
      if (state.sleep) return; // no unnecessary background work while asleep
      try { set({ messages: await get('/api/messages/summary') }); } catch (e) { set({ messages: { error: e.message } }); }
    };
    // calendar: a chime and BYTESTEIN's voice before each event and when it starts (also in sleep mode)
    const events = async () => {
      for (const { event: e, kind } of calendar.due()) {
        const where = e.location ? ` at ${e.location}` : '';
        const msg = e.allDay ? `Today, ${this.title}: ${e.title}.`
          : kind === 'before' ? `${this.title}, ${e.title} starts in ${e.remind} minutes${where}.` : `${this.title}, it's time for ${e.title}${where}.`;
        calendar.chime();
        this.ui.showCard({ title: 'Calendar', body: `${e.title}\n${e.allDay ? 'Today' : new Date(e.start).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })}${where}` });
        this.caption(msg);
        await new Promise((ok) => setTimeout(ok, 700));
        await this.voice.speak(msg);
      }
    };
    events();
    const ringTimers = async () => {
      for (const tm of timers.due()) { // a timer finished: ring, show and say it, even in sleep
        calendar.chime(); setTimeout(() => calendar.chime(), 900);
        const msg = `Time's up, ${this.title}${tm.label ? `: ${tm.label}` : ''}! ${timers.spoken(tm.seconds)} have passed.`;
        this.ui.showCard({ title: "Time's up", body: (tm.label ? tm.label + ' · ' : '') + timers.spoken(tm.seconds) });
        this.caption(msg); await this.voice.speak(msg);
      }
    };
    setInterval(ringTimers, 1000); // timers ring on the second
    setInterval(events, 20000);
    setInterval(reminders, 30000);
    setInterval(messages, 120000);
    reminders();
    messages();
    this.refreshMessages = messages;
  }
}

export { RE as INTENTS };
export function setVoiceMode(m) { savePrefs({ voiceMode: m }); }

const spokenA = (i) => { const a = Math.abs(i); return a >= 1 ? `${a.toFixed(2)} amps` : a >= 1e-3 ? `${(a * 1e3).toFixed(1)} milliamps` : a >= 1e-6 ? `${Math.round(a * 1e6)} microamps` : 'no current'; };
const spokenW = (p) => { const a = Math.abs(p || 0); return a >= 1 ? `${a.toFixed(2)} watts` : `${(a * 1e3).toFixed(1)} milliwatts`; };
const unitsSpoken = (t) => t.replace(/(\d) ?mA\b/g, '$1 milliamps').replace(/(\d) ?µA\b/g, '$1 microamps').replace(/(\d) ?kΩ/g, '$1 kilo-ohms').replace(/(\d) ?MΩ/g, '$1 mega-ohms').replace(/(\d) ?Ω/g, '$1 ohms')
  .replace(/(\d) ?mW\b/g, '$1 milliwatts').replace(/(\d) ?W\b/g, '$1 watts').replace(/(\d) ?V\b/g, '$1 volts').replace(/(\d) ?A\b/g, '$1 amps');

/** Paragon: an original hero for “one for all”, 2.1 m tall, built from simple shapes (metres, feet on the floor). */
function paragonSpec() {
  const W = '#f4f2ec', T = '#2bc4c9', G = '#f2c14e', D = '#2b3a4a', P = [];
  const add = (id, label, shape, size, pos, real, rot) => P.push({ id, label, shape, size, pos, real, ...(rot ? { rot } : {}), info: '' });
  for (const s of [-1, 1]) {
    const side = s < 0 ? 'Right' : 'Left';
    add(`leg${s}`, `${side} leg`, 'capsule', [0.21, 0.92, 0.21], [0.13 * s, 0.56, 0], W);
    add(`boot${s}`, `${side} boot`, 'box', [0.19, 0.14, 0.3], [0.13 * s, 0.07, 0.03], T);
    add(`shoulder${s}`, `${side} shoulder`, 'sphere', [0.26, 0.26, 0.26], [0.37 * s, 1.6, 0], W);
  }
  add('hips', 'Hips', 'box', [0.46, 0.22, 0.28], [0, 1.02, 0], D);
  add('belt', 'Gold belt', 'box', [0.48, 0.07, 0.3], [0, 1.13, 0], G);
  add('chest', 'Chest', 'capsule', [0.62, 0.56, 0.62], [0, 1.4, 0], W);
  add('emblem', 'Gold emblem', 'torus', [0.17, 0.03, 0.17], [0, 1.46, 0.3], G, [90, 0, 0]);
  add('neck', 'Neck', 'cylinder', [0.16, 0.12, 0.16], [0, 1.74, 0], W);
  add('head', 'Head', 'sphere', [0.25, 0.29, 0.26], [0, 1.9, 0], W);
  add('visor', 'Teal visor', 'box', [0.22, 0.06, 0.03], [0, 1.93, 0.125], T);
  // left arm down, fist closed; right arm reaching out to hand you the light
  add('armL', 'Left arm', 'capsule', [0.17, 0.78, 0.17], [-0.45, 1.16, 0], W, [0, 0, -8]);
  add('fistL', 'Left fist', 'sphere', [0.14, 0.14, 0.14], [-0.5, 0.74, 0], G);
  add('armR', 'Right arm', 'capsule', [0.17, 0.42, 0.17], [0.43, 1.38, 0.05], W, [0, 0, 10]);
  add('forearmR', 'Right forearm', 'capsule', [0.15, 0.4, 0.15], [0.42, 1.18, 0.22], W, [70, 0, 0]);
  add('handR', 'Open right hand', 'sphere', [0.14, 0.08, 0.16], [0.42, 1.15, 0.43], G);
  return { name: 'Paragon', kind: 'figure', unit: 'm', height: 2.1, dims: { height: 2.1 }, parts: P, facts: ['An original hero hologram, made for BYTESTEIN.'] };
}
