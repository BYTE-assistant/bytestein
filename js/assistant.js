// Conversation orchestration: wake word, Good Morning / Goodnight, confirmations, AI turns and UI actions.
import { state, set, prefs, savePrefs } from './state.js';
import { post, get } from './api.js';
import { deviceContext, captureFrame } from './device.js';
import { openCommand, findApp } from './apps.js';
import * as todos from './todos.js';
import * as music from './music.js';
import * as calendar from './calendar.js';
import * as timers from './timers.js';
import * as lock from './voicelock.js';
import { keys as localKeys } from './local.js';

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
  caption(text, role = 'assistant') { set({ caption: prefs.voiceOnly ? '' : text, captionRole: role }); }

  // ------------------------------------------------------------ entry points
  async onUtterance(text, err) {
    if (err) {
      if (err.status === 503) this.status(err.message || 'Speech recognition is not configured', 4000);
      return;
    }
    text = text.trim();
    if (!text) return;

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
    if (await this.slidesCommand(command)) return; // editing a presentation: "next slide", "add a point …"
    if (await this.timerCommand(command)) return; // "set a timer for 10 minutes"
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

  async lockCommand(command) {
    const c = command.toLowerCase().replace(/[.!?,]+/g, '').replace(/^(hey |ok |okay )?(byte ?stein|byte|bite|bight)\s*/, '').replace(/\s*please$/, '').trim();
    if (/\bvoice\b/.test(c)) return false; // "voice lock" is something else (Settings → Voice)
    const lockIt = /^(lock|lock it|lock up|lock this|lock that|lock here|stay|stay there|stay here|don'?t move|stop following( me)?|lock (the )?mode)$|\b(go (in|into|to|on) (lock|log|lot|lok|look) mode|(lock|log|lot|lok) mode( on)?|stop following me|don'?t follow me|keep it (here|there|in place)|turn on lock mode|lock (it|the (screen|dashboard|panels?|display|view|interface)|everything|the layout)( here| in place| there)?|lock in place|stay (here|there|put|in place)|freeze (the )?(dashboard|screen))\b/.test(c);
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
    this.openConversation(9000);
    this.status('Listening…', 1500);
  }

  /** Push-to-talk / tap on the sphere. */
  tap() {
    if (state.caps && !state.caps.ai) { this.status('ADD YOUR GROQ KEY IN SETTINGS → KEYS', 5000); return; }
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
    if (!prefs.voiceOnly) this.ui.openWindow('briefing', { loading: true });
    const speaking = this.voice.speak(greet);
    set({ assistant: 'thinking' });
    this.status('PREPARING YOUR BRIEFING');
    try {
      const [r] = await Promise.all([post('/api/briefing', { device: deviceContext() }), speaking]);
      if (!prefs.voiceOnly) this.ui.openWindow('briefing', { data: r.data });
      await this.handle({ ...r, cards: [] });
      const open = todos.list().filter((t) => !t.done); // today's to-do list, kept on this headset
      if (open.length) {
        const line = `On your to-do list: ${open.slice(0, 5).map((t) => t.text).join('; ')}${open.length > 5 ? `, and ${open.length - 5} more` : ''}.`;
        this.caption(line);
        await this.voice.speak(line);
      }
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
