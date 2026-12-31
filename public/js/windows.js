// Floating glass windows: Apps, Browser, Files, Settings, Messages, Briefing, cards and confirmations.
import { Panel, text, wrap, roundRectPath, pillButton } from './glass.js';
import { WEB_APPS } from './apps.js';
import { icon } from './icons.js';
import { state, set, prefs, savePrefs } from './state.js';
import { get, post, del, openFile, isLocal } from './api.js';
import { deviceInfo, initLocation, initCamera } from './device.js';
import { zone } from './time.js';
import * as calls from './calls.js';
import { WeatherScene } from './weatherfx.js';
import { MapView } from './mapview.js';
import { SlideEditor, THEME_LOOK } from './slideedit.js';
import * as timers from './timers.js';
import * as projects from './projects.js';
import { weatherIcon, conditionOf } from './today.js';
import * as lock from './voicelock.js';
import { keys as localKeys, saveKeys, geminiProblem } from './local.js';

// Places in the Places window: [label, what to search for]
const PLACES = [
  ['Holy places', [['Karbala', 'Imam Husayn Shrine'], ['Najaf', 'Imam Ali Shrine'], ['Mashhad', 'Imam Reza shrine'], ['Mecca', 'Masjid al-Haram'], ['Medina', 'Al-Masjid an-Nabawi'], ['Jerusalem', 'Al-Aqsa'], ['Kadhimiya', 'Al-Kadhimiya Mosque'], ['Samarra', 'Al-Askari Shrine'], ['Qom', 'Fatima Masumeh Shrine']]],
  ['Middle East', [['Beirut'], ['Byblos'], ['Baalbek'], ['Dubai'], ['Abu Dhabi'], ['Doha'], ['Istanbul'], ['Cairo'], ['Giza pyramids', 'Giza'], ['Petra'], ['Isfahan'], ['Baghdad']]],
  ['Europe', [['Paris'], ['Eiffel Tower'], ['London'], ['Rome'], ['Colosseum'], ['Venice'], ['Barcelona'], ['Madrid'], ['Amsterdam'], ['Berlin'], ['Prague'], ['Vienna'], ['Athens'], ['Santorini'], ['Lisbon'], ['Swiss Alps', 'Matterhorn'], ['Moscow'], ['Edinburgh']]],
  ['Asia', [['Tokyo'], ['Kyoto'], ['Mount Fuji'], ['Seoul'], ['Hong Kong'], ['Shanghai'], ['Beijing'], ['Great Wall', 'Great Wall of China'], ['Singapore'], ['Bangkok'], ['Bali'], ['Taj Mahal'], ['Mumbai'], ['Kuala Lumpur'], ['Maldives']]],
  ['Americas', [['New York'], ['Times Square'], ['Los Angeles'], ['San Francisco'], ['Las Vegas'], ['Grand Canyon'], ['Miami'], ['Chicago'], ['Niagara Falls'], ['Toronto'], ['Rio de Janeiro'], ['Machu Picchu'], ['Mexico City'], ['Buenos Aires'], ['Havana']]],
  ['Africa and Oceania', [['Marrakesh'], ['Cape Town'], ['Victoria Falls'], ['Serengeti'], ['Zanzibar'], ['Sydney'], ['Melbourne'], ['Great Barrier Reef'], ['Auckland'], ['Queenstown']]],
  ['Nature and space', [['Iceland'], ['Northern lights', 'aurora'], ['Sahara'], ['Antarctica'], ['Yosemite'], ['Banff'], ['Dolomites'], ['Norway fjords', 'Geirangerfjord'], ['Mars', 'Mars Curiosity']]],
];

// App colours (the Apps grid)
const APP_COLOURS = {
  'Good Morning': '#F5A623', Music: '#FA2D55', Weather: '#2F9BFF', Calendar: '#F0473C', Timers: '#FF8A00', Map: '#34C759', Places: '#0FB5AE',
  Projects: '#22C3E6', Conversation: '#5E5CE6', Reminders: '#FF9F0A', Files: '#1E88E5', Browser: '#0A84FF', Memory: '#BF5AF2', 'Look Around': '#8E8E93',
  'Canva Designs': '#00C4CC', 'Sleep Mode': '#3A3A8C',
  YouTube: '#FF0033', 'YouTube Music': '#FF0033', Netflix: '#E50914', 'Prime Video': '#00A8E1', 'Disney+': '#113CCF', Spotify: '#1DB954',
  Twitch: '#9146FF', Discord: '#5865F2', WhatsApp: '#25D366', Telegram: '#2AABEE', Messenger: '#0084FF', Instagram: '#E1306C', TikTok: '#111111',
  Facebook: '#1877F2', X: '#111111', Reddit: '#FF4500', LinkedIn: '#0A66C2', Gmail: '#EA4335', Outlook: '#0078D4', 'Google Drive': '#1FA463',
  'Google Docs': '#4285F4', 'Google Sheets': '#0F9D58', 'Google Slides': '#F4B400', Word: '#2B579A', Excel: '#217346', PowerPoint: '#D24726',
  'Microsoft 365': '#EB3C00', Canva: '#00C4CC', 'Google Maps': '#34A853',
};
const shade = (hex, k) => { const n = parseInt(hex.slice(1), 16), f = (c) => Math.max(0, Math.min(255, Math.round(c * (1 + k)))); return `rgb(${f(n >> 16)},${f((n >> 8) & 255)},${f(n & 255)})`; };

const WIN = { x: 380, y: 148, w: 500, h: 382, r: 28 };
const BODY_Y = 62;

const fmtSize = (n) => (n < 1024 ? `${n} B` : n < 1048576 ? `${(n / 1024).toFixed(0)} KB` : `${(n / 1048576).toFixed(1)} MB`);
const fileIcon = (t) => ({ folder: 'folder', docx: 'file-text', pdf: 'file-text', pptx: 'presentation', xlsx: 'sheet', csv: 'sheet', png: 'image', jpg: 'image', jpeg: 'image' }[t] || 'file');
const fmtTime = (iso) => { if (!iso) return ''; const d = new Date(iso); return isNaN(d) ? iso : d.toLocaleString([], { weekday: 'short', hour: '2-digit', minute: '2-digit', timeZone: zone() }); };


const VOICE_LINES = [
  'Good morning, Bytestein. What is the weather like today?',
  'Byte, add buy milk to my list and remind me at five.',
  'What is in front of me? Make me a presentation about space.',
  'Open YouTube and play some relaxing music for me, please.',
  'Tell me the prayer times for this evening.',
];

export class Windows {
  constructor(hooks) {
    this.h = hooks; // {assistant, voice, applyTheme, recenter, setLayoutDistance, promptText, upload}
    this.view = null;
    this.params = {};
    this.stack = [];
    this.scroll = 0;
    this.contentH = 0;
    this.cards = [];
    this.data = {};
    this.panel = new Panel({ id: 'window', ...WIN, R: 1.5, renderOrder: 5, backdrop: true, draw: (ctx, T, p) => this.draw(ctx, T, p) });
    this.panel.setVisible(false);
    this.wx = new WeatherScene(); // animated sky for the Weather app
    this.panel.mesh.add(this.wx.mesh);
    this.map = new MapView(); // live map for the Map window
    this.panel.mesh.add(this.map.mesh);
  }

  // ------------------------------------------------------------ navigation
  open(view, params = {}, { push = false } = {}) {
    // on the headset alone there is no mail server: “open my messages” opens Gmail in Quest Browser instead of an error
    if (view === 'messages' && isLocal()) { this.h.openExternal('https://mail.google.com'); return; }
    if (view !== 'voicesetup') this.stopVoiceSetup();
    if (push && this.view) this.stack.push({ view: this.view, params: this.params, scroll: this.scroll });
    else if (!push) this.stack = [];
    this.view = view;
    this.params = params;
    this.scroll = 0;
    set({ window: view });
    this.panel.setVisible(true);
    this.panel.dirty = true;
    this.load(view, params);
    this.h.onOpen?.(this);
  }

  back() {
    const prev = this.stack.pop();
    if (!prev) return this.close();
    this.view = prev.view; this.params = prev.params; this.scroll = prev.scroll;
    set({ window: this.view });
    this.panel.dirty = true;
  }

  close() {
    this.stopVoiceSetup();
    this.view = null;
    this.stack = [];
    set({ window: null });
    this.panel.setVisible(false);
    this.h.onClose?.(this);
  }

  refresh() { this.panel.dirty = true; }

  scrollBy(dy) {
    const max = Math.max(0, this.contentH - (WIN.h - BODY_Y - 14));
    const s = Math.max(0, Math.min(max, this.scroll + dy));
    if (s !== this.scroll) { this.scroll = s; this.panel.dirty = true; }
  }

  async load(view, params) {
    const setData = (k, v) => { this.data[k] = v; this.refresh(); };
    try {
      if (view === 'files') setData('files', await get(`/api/files?path=${encodeURIComponent(params.path || '')}`));
      if (view === 'slides') { setData('editor', null); const ed = await SlideEditor.open(params.path); if (ed) { ed.index = params.slide || 0; ed.onSaved = () => this.refresh(); } setData('editor', ed || 'none'); }
      if (view === 'filepreview') setData('preview', await get(`/api/files/preview?path=${encodeURIComponent(params.path)}`));
      if (view === 'messages') { setData('messages', null); setData('messages', await get('/api/messages/list')); }
      if (view === 'settings') {
        const [integ, settings] = await Promise.all([get('/api/integrations'), get('/api/settings')]);
        setData('integrations', integ); setData('settings', settings);
        if (params.tab === 'privacy' || this.params.tab === 'privacy') setData('memory', await get('/api/memory'));
      }
      if (view === 'memory') setData('memory', await get('/api/memory'));
      if (view === 'transcript') setData('transcript', await get('/api/conversation'));
      if (view === 'reminders') setData('reminders', await get('/api/reminders'));
      if (view === 'browser' && params.url) { setData('page', null); setData('page', await get(`/api/web/read?url=${encodeURIComponent(params.url)}`)); }
      if (view === 'browser' && params.q) { setData('results', null); setData('results', await get(`/api/web/search?q=${encodeURIComponent(params.q)}`)); }
    } catch (e) {
      this.data.error = { view, message: e.message, status: e.status, body: e.body };
      this.refresh();
    }
  }

  showCard(card) { this.cards.push(card); this.open('card', { card }); }

  // ------------------------------------------------------------ drawing
  draw(ctx, T, p) {
    const v = this.view;
    if (!v) return;
    const titles = { launch: this.params.app?.title || 'Open app', apps: 'Apps', browser: 'Browser', files: 'Files', settings: 'Settings', messages: 'Messages', todos: 'To-do today', music: 'Music', weather: 'Weather', calendar: 'Calendar', timers: 'Timers', projects: 'My projects', gallery: this.params.title || 'Pictures', map: 'Map', places: 'Places in 360°', slides: 'Edit presentation', voicesetup: 'Set up my voice', card: this.params.card?.title || 'BYTESTEIN',
      confirm: 'Please confirm', briefing: 'Good Morning', filepreview: this.params.path?.split('/').pop() || 'File', memory: 'Memory', transcript: 'Conversation', reminders: 'Reminders' };
    // header
    if (this.stack.length) {
      const hb = p.region('back', 14, 12, 38, 38, () => this.back());
      if (hb) { ctx.beginPath(); ctx.arc(33, 31, 18, 0, Math.PI * 2); ctx.fillStyle = T.hover; ctx.fill(); }
      icon(ctx, 'arrow-left', 22, 20, 22, T.text, 2);
    }
    text(ctx, titles[v] || v, this.stack.length ? 60 : 24, 39, { size: 19, weight: 600, color: T.text, maxWidth: 360 });
    const hc = p.region('close', p.w - 52, 12, 38, 38, () => this.close());
    if (hc) { ctx.beginPath(); ctx.arc(p.w - 33, 31, 18, 0, Math.PI * 2); ctx.fillStyle = T.hover; ctx.fill(); }
    icon(ctx, 'x', p.w - 44, 20, 22, T.text, 2);
    ctx.fillStyle = T.strokeDim;
    ctx.fillRect(18, 56, p.w - 36, 1);

    this.wx.mesh.visible = false; // the Weather app turns it on
    this.map.mesh.visible = false; // and the Map window this
    // scrollable body
    ctx.save();
    ctx.beginPath();
    ctx.rect(0, BODY_Y, p.w, p.h - BODY_Y - 8);
    ctx.clip();
    ctx.translate(0, BODY_Y - this.scroll);
    const regionsBefore = p.regions.length;
    const err = this.data.error && this.data.error.view === v ? this.data.error : null;
    const h = err ? this.drawError(ctx, T, p, err) : (this[`v_${v}`]?.(ctx, T, p) ?? 0);
    ctx.restore();
    // shift body regions into panel coords & clip them to the body
    for (let i = regionsBefore; i < p.regions.length; i++) {
      const r = p.regions[i];
      r.y += BODY_Y - this.scroll;
      if (r.y + r.h < BODY_Y || r.y > p.h - 8) r.w = 0;
    }
    this.contentH = h;
    // scroll affordances
    const viewH = p.h - BODY_Y - 14;
    if (h > viewH) {
      const trackH = viewH - 10, thumb = Math.max(30, (trackH * viewH) / h), ty = BODY_Y + 5 + (trackH - thumb) * (this.scroll / (h - viewH));
      roundRectPath(ctx, p.w - 9, ty, 4, thumb, 2); ctx.fillStyle = T.textFaint; ctx.fill();
      if (this.scroll > 0) { p.region('up', p.w - 70, BODY_Y, 50, 26, () => this.scrollBy(-160)); }
      if (this.scroll < h - viewH) {
        p.region('down', p.w / 2 - 40, p.h - 30, 80, 26, () => this.scrollBy(160));
        icon(ctx, 'chevron-right', p.w / 2 - 9, p.h - 26, 18, T.textDim, 2);
      }
    }
  }

  drawError(ctx, T, p, err) {
    let y = 30;
    const nc = err.body?.error === 'not_connected';
    text(ctx, nc ? 'Not connected' : 'Something went wrong', 24, y, { size: 16, weight: 600, color: nc ? T.warn : T.bad });
    y += 24;
    for (const l of wrap(ctx, err.message, p.w - 48, { size: 13.5 })) { text(ctx, l, 24, y, { size: 13.5, color: T.textDim }); y += 19; }
    y += 12;
    if (nc) pillButton(ctx, T, p, 'goint', 24, y, 190, 36, 'Open Integrations', () => this.open('settings', { tab: 'integrations' }, { push: true }));
    pillButton(ctx, T, p, 'retry', nc ? 226 : 24, y, 100, 36, 'Retry', () => { this.data.error = null; this.load(this.view, this.params); });
    return y + 50;
  }

  row(ctx, T, p, id, y, { iconName, title, subtitle, right, onClick, h = 46, badge, danger }) {
    const hov = onClick ? p.region(id, 14, y, p.w - 28, h, onClick) : false;
    if (hov) { roundRectPath(ctx, 14, y, p.w - 28, h, 14); ctx.fillStyle = T.hover; ctx.fill(); }
    let x = 26;
    if (iconName) { icon(ctx, iconName, x, y + h / 2 - 11, 22, danger ? T.bad : T.text, 1.7); x += 36; }
    const mw = p.w - x - (right ? 120 : 40);
    text(ctx, title, x, y + (subtitle ? h / 2 - 3 : h / 2 + 5), { size: 14.5, weight: 600, color: danger ? T.bad : T.text, maxWidth: mw });
    if (subtitle) text(ctx, subtitle, x, y + h / 2 + 14, { size: 12, color: T.textDim, maxWidth: mw });
    if (badge) {
      ctx.font = '600 11px Inter';
      const bw = ctx.measureText(badge).width + 16;
      roundRectPath(ctx, p.w - 30 - bw - (right ? 80 : 0), y + h / 2 - 10, bw, 20, 10); ctx.fillStyle = T.active; ctx.fill();
      text(ctx, badge, p.w - 30 - bw / 2 - (right ? 80 : 0), y + h / 2 + 4, { size: 11, weight: 600, color: T.text, align: 'center' });
    }
    if (right) text(ctx, right, p.w - 30, y + h / 2 + 5, { size: 12, color: T.textDim, align: 'right', maxWidth: 100 });
    return y + h + 4;
  }

  section(ctx, T, label, y) { text(ctx, label.toUpperCase(), 26, y + 14, { size: 11, weight: 700, color: T.textFaint, spacing: 1.2 }); return y + 24; }

  para(ctx, T, p, str, y, { size = 13.5, color } = {}) {
    for (const l of wrap(ctx, str, p.w - 52, { size })) { text(ctx, l, 26, y + size, { size, color: color || T.textDim }); y += size + 6; }
    return y + 4;
  }

  // ------------------------------------------------------------ Apps
  v_apps(ctx, T, p) {
    const tiles = [
      { title: 'Good Morning', icon: 'sun', run: () => this.h.assistant.goodMorning() },
      { title: 'Music', icon: 'music', run: () => this.open('music', {}, { push: true }) },
      { title: 'Weather', icon: 'cloud-sun', run: () => this.open('weather', {}, { push: true }) },
      { title: 'Calendar', icon: 'calendar', run: () => this.open('calendar', {}, { push: true }) },
      { title: 'Timers', icon: 'timer', run: () => this.open('timers', {}, { push: true }) },
      { title: 'Projects', icon: 'lightbulb', run: () => this.open('projects', {}, { push: true }) },
      { title: 'Map', icon: 'map-pin', run: () => this.h.showMap() },
      { title: 'Places', icon: 'globe', run: () => this.open('places', {}, { push: true }) },
      { title: 'Conversation', icon: 'messages-square', run: () => this.open('transcript', {}, { push: true }) },
      { title: 'Reminders', icon: 'bell', run: () => this.open('reminders', {}, { push: true }) },
      { title: 'Files', icon: 'folder', run: () => this.open('files') },
      { title: 'Browser', icon: 'globe', run: () => this.open('browser') },
      { title: 'Memory', icon: 'brain', run: () => this.open('memory', {}, { push: true }) },
      { title: 'Look Around', icon: 'camera', run: () => this.h.assistant.send('What is in front of me?', { look: true }) },
      { title: 'Canva Designs', icon: 'palette', run: () => this.h.assistant.send('List my recent Canva designs.') },
      { title: 'Sleep Mode', icon: 'moon', run: () => this.h.assistant.goodnight() },
    ];
    let y = this.section(ctx, T, 'BYTESTEIN', 4);
    y = this.grid(ctx, T, p, tiles, y);
    y = this.section(ctx, T, 'Apps · say “open” and the name', y + 6);
    y = this.grid(ctx, T, p, WEB_APPS.map((a) => ({ ...a, run: () => (a.always ? this.open('launch', { app: a }, { push: true }) : this.h.openExternal(a.url)) })), y);
    return this.para(ctx, T, p, 'These open in Quest Browser. Installed Quest games and apps can’t be started by a web app; open those from your Quest library.', y + 4, { size: 11.5, color: T.textFaint });
  }

  grid(ctx, T, p, tiles, y) {
    const cols = 3, gap = 10, tw = (p.w - 48 - gap * (cols - 1)) / cols, th = 70;
    tiles.forEach((t, i) => {
      const x = 24 + (i % cols) * (tw + gap), ty = y + Math.floor(i / cols) * (th + gap);
      const hov = p.region('tile' + t.title, x, ty, tw, th, t.run);
      roundRectPath(ctx, x, ty, tw, th, 16);
      ctx.fillStyle = hov ? T.active : T.hover;
      ctx.fill();
      ctx.strokeStyle = T.strokeDim; ctx.lineWidth = 1; ctx.stroke();
      // each app has its own colour, like on a phone: a coloured rounded square with a white symbol
      const col = APP_COLOURS[t.title] || '#5B6472';
      roundRectPath(ctx, x + tw / 2 - 17, ty + 6, 34, 34, 10);
      const g = ctx.createLinearGradient(0, ty + 6, 0, ty + 40); g.addColorStop(0, col); g.addColorStop(1, shade(col, -0.22));
      ctx.fillStyle = g; ctx.fill();
      icon(ctx, t.icon, x + tw / 2 - 11, ty + 12, 22, '#ffffff', 1.8);
      text(ctx, t.title, x + tw / 2, ty + 56, { size: 12.5, weight: 600, color: T.text, align: 'center', maxWidth: tw - 10 });
    });
    return y + Math.ceil(tiles.length / cols) * (th + gap);
  }

  // ------------------------------------------------------------ Browser
  v_browser(ctx, T, p) {
    let y = 6;
    const bw = (p.w - 48 - 20) / 3;
    pillButton(ctx, T, p, 'bsearch', 24, y, bw, 34, 'Search by voice', () => this.h.dictate('What should I search for?', (q) => this.open('browser', { q })), { size: 12.5 });
    pillButton(ctx, T, p, 'btype', 34 + bw, y, bw, 34, 'Type / URL', () => this.h.promptText('Search or enter a URL', '', (v) => {
      if (!v) return; if (/^(https?:\/\/)?[\w-]+(\.[\w-]+)+(\/\S*)?$/i.test(v)) this.open('browser', { url: v }); else this.open('browser', { q: v });
    }), { size: 12.5 });
    const page = this.data.page;
    pillButton(ctx, T, p, 'bext', 44 + bw * 2, y, bw, 34, 'Open full page', () => this.h.openExternal(page?.url || this.params.url || 'https://www.google.com'), { size: 12.5 });
    y += 48;
    if (this.params.url) {
      if (!page) return this.para(ctx, T, p, 'Loading page…', y);
      text(ctx, page.title || page.url, 26, y + 16, { size: 16, weight: 600, color: T.text, maxWidth: p.w - 52 });
      text(ctx, page.url, 26, y + 34, { size: 11, color: T.textFaint, maxWidth: p.w - 52 });
      y += 46;
      pillButton(ctx, T, p, 'bsum', 24, y, 170, 30, 'Summarize page', () => this.h.assistant.send(`Summarize this web page for me: ${page.url}`), { size: 12.5 });
      y += 42;
      y = this.para(ctx, T, p, page.text.slice(0, 6000), y, { size: 13.5, color: T.text });
      if (page.links?.length) {
        y = this.section(ctx, T, 'Links', y + 4);
        page.links.slice(0, 25).forEach((l, i) => { y = this.row(ctx, T, p, 'l' + i, y, { iconName: 'external-link', title: l.text, subtitle: l.url, h: 40, onClick: () => this.open('browser', { url: l.url }, { push: true }) }); });
      }
      return y + 10;
    }
    if (this.params.q) {
      const res = this.data.results;
      if (!res) return this.para(ctx, T, p, `Searching for “${this.params.q}”…`, y);
      if (!res.results.length) return this.para(ctx, T, p, 'No results.', y);
      res.results.forEach((r, i) => { y = this.row(ctx, T, p, 'r' + i, y, { iconName: r.external ? 'external-link' : 'globe', title: r.title, subtitle: r.external ? 'Opens in Quest Browser' : r.url, h: 48,
        onClick: () => (r.external ? this.h.openExternal(r.url) : this.open('browser', { url: r.url }, { push: true })) }); });
      return this.para(ctx, T, p, `Results via ${res.provider === 'brave' ? 'Brave Search' : res.provider === 'wikipedia' ? 'Wikipedia (Google opens in Quest Browser)' : 'Claude web search'}.`, y + 4, { size: 11, color: T.textFaint });
    }
    y = this.para(ctx, T, p, 'Search by voice or type a site. Pages open here as easy-to-read text; “Open full page” shows the real page in Quest Browser.', y);
    y = this.section(ctx, T, 'Quick links', y);
    ['https://news.google.com', 'https://en.wikipedia.org/wiki/Special:Random', 'https://www.bbc.com/news'].forEach((u, i) => { y = this.row(ctx, T, p, 'q' + i, y, { iconName: 'globe', title: u.replace('https://', ''), h: 38, onClick: () => this.open('browser', { url: u }, { push: true }) }); });
    return y;
  }

  // ------------------------------------------------------------ Files
  v_files(ctx, T, p) {
    const d = this.data.files;
    const path = this.params.path || '';
    let y = 6;
    text(ctx, '/' + path, 26, y + 18, { size: 12.5, color: T.textDim, maxWidth: 200 });
    pillButton(ctx, T, p, 'fup', p.w - 250, y, 106, 30, 'Upload', () => this.h.upload(path || 'Uploads', () => this.load('files', this.params)), { size: 12.5 });
    pillButton(ctx, T, p, 'fnew', p.w - 136, y, 112, 30, 'New folder', () => this.h.promptText('Folder name', '', async (n) => {
      if (!n) return; await post('/api/files/mkdir', { path: (path ? path + '/' : '') + n }); this.load('files', this.params);
    }), { size: 12.5 });
    y += 42;
    if (path) y = this.row(ctx, T, p, 'up', y, { iconName: 'arrow-left', title: '..', h: 38, onClick: () => this.open('files', { path: path.split('/').slice(0, -1).join('/') }) });
    if (!d) return this.para(ctx, T, p, 'Loading…', y);
    if (!d.items.length) return this.para(ctx, T, p, ({ Photos: 'No photos yet. Say “Byte, make me a picture of a sunset over Beirut”.', Presentations: 'No presentations yet. Say “Byte, make me a presentation about…”.',
      Documents: 'No documents yet. Say “Byte, write me a report about…”.', Spreadsheets: 'No spreadsheets yet. Say “Byte, make me a budget spreadsheet”.' })[path]
      || 'This folder is empty. Ask Byte to create a document, presentation or spreadsheet, or upload files in 2D mode.', y);
    // photos: a grid of pictures you can touch
    const pics = d.items.filter((f) => !f.dir && /^(png|jpe?g|webp|gif)$/.test(f.type));
    if (pics.length && pics.length === d.items.length) {
      const cols = 3, gap = 10, cw = (p.w - 52 - gap * (cols - 1)) / cols, ch = cw * 0.75;
      this._thumbs ||= new Map();
      pics.forEach((f, i) => {
        const x = 26 + (i % cols) * (cw + gap), yy = y + Math.floor(i / cols) * (ch + 30);
        let t = this._thumbs.get(f.path);
        if (!t) {
          t = { img: null }; this._thumbs.set(f.path, t);
          get(`/api/files/preview?path=${encodeURIComponent(f.path)}`).then((pv) => { if (pv.image) t.img = Object.assign(new Image(), { src: pv.image, onload: () => this.refresh() }); }).catch(() => {});
        }
        const hov = p.region('ph' + i, x, yy, cw, ch + 24, () => this.open('filepreview', { path: f.path }, { push: true }));
        ctx.save(); roundRectPath(ctx, x, yy, cw, ch, 12); ctx.fillStyle = T.hover; ctx.fill(); ctx.clip();
        if (t.img?.complete && t.img.naturalWidth) {
          const s = Math.max(cw / t.img.naturalWidth, ch / t.img.naturalHeight), w = t.img.naturalWidth * s, h = t.img.naturalHeight * s;
          ctx.drawImage(t.img, x + (cw - w) / 2, yy + (ch - h) / 2, w, h);
        } else icon(ctx, 'image', x + cw / 2 - 14, yy + ch / 2 - 14, 28, T.textDim, 1.6);
        ctx.restore();
        if (hov) { roundRectPath(ctx, x, yy, cw, ch, 12); ctx.lineWidth = 2; ctx.strokeStyle = T.text; ctx.stroke(); }
        text(ctx, f.name.replace(/\.[^.]+$/, ''), x + 2, yy + ch + 17, { size: 11.5, color: T.textDim, maxWidth: cw - 4 });
      });
      return y + Math.ceil(pics.length / cols) * (ch + 30);
    }
    d.items.forEach((f, i) => {
      y = this.row(ctx, T, p, 'f' + i, y, { iconName: fileIcon(f.type), title: f.name, subtitle: f.dir ? 'Folder' : `${f.type.toUpperCase()} · ${fmtSize(f.size)}`,
        right: new Date(f.modified).toLocaleDateString(), onClick: () => (f.dir ? this.open('files', { path: f.path }) : this.open('filepreview', { path: f.path }, { push: true })) });
    });
    return y;
  }

  v_filepreview(ctx, T, p) {
    const d = this.data.preview;
    const path = this.params.path;
    let y = 6;
    const bw = (p.w - 48 - 20) / 3;
    const btns = [
      ['Download', () => openFile(path, { download: true })],
      ['Open', () => openFile(path, { download: false })],
      ['Summarize', () => this.h.assistant.send(`Read and summarize the file ${path}.`)],
      ['To Google Drive', () => this.h.assistant.send(`Save ${path} to Google Drive (convert to Google format) and give me the link.`)],
      /\.pptx$/i.test(path) ? ['Edit slides', () => this.open('slides', { path })] : ['To OneDrive', () => this.h.assistant.send(`Save ${path} to OneDrive and give me the link.`)],
      ['Delete', () => this.h.confirmLocal(`Delete ${path}?`, async () => { await post('/api/files/delete', { path }); this.back(); this.load('files', this.stack.at(-1)?.params || {}); })],
    ];
    btns.forEach(([label, fn], i) => pillButton(ctx, T, p, 'b' + i, 24 + (i % 3) * (bw + 10), y + Math.floor(i / 3) * 40, bw, 32, label, fn, { size: 12, danger: label === 'Delete' }));
    y += 88;
    if (!d) return this.para(ctx, T, p, 'Loading preview…', y);
    text(ctx, `${d.type.toUpperCase()} · ${fmtSize(d.size)} · ${new Date(d.modified).toLocaleString()}`, 26, y + 12, { size: 11.5, color: T.textFaint });
    if (d.image) { // pictures are shown, fitted to the window
      const img = this._img?.src === d.image ? this._img : Object.assign(new Image(), { src: d.image, onload: () => this.refresh() });
      this._img = img;
      if (img.complete && img.naturalWidth) {
        const mw = p.w - 52, mh = 230, sc = Math.min(mw / img.naturalWidth, mh / img.naturalHeight);
        const w = img.naturalWidth * sc, h = img.naturalHeight * sc;
        ctx.save(); roundRectPath(ctx, 26 + (mw - w) / 2, y + 24, w, h, 12); ctx.clip(); ctx.drawImage(img, 26 + (mw - w) / 2, y + 24, w, h); ctx.restore();
        y += h + 34;
      } else y += 40;
      return this.para(ctx, T, p, d.preview, y, { size: 12, color: T.textDim });
    }
    return this.para(ctx, T, p, d.preview, y + 22, { size: 12.5, color: T.text });
  }

  // ------------------------------------------------------------ Projects (holograms you made or saved)
  v_projects(ctx, T, p) {
    let y = 6;
    const all = projects.list();
    if (!all.length) return this.para(ctx, T, p, 'No projects yet. Say “I have an idea” and describe it, or “give me a holographic view of the Burj Khalifa”, then “save it”.', y + 8);
    const when = (t) => { const d = new Date(t); return d.toLocaleDateString(undefined, { day: 'numeric', month: 'short' }) + ' · ' + d.toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' }); };
    all.forEach((pr) => {
      y = this.row(ctx, T, p, 'pj-' + pr.id, y, { iconName: pr.kind === 'idea' ? 'lightbulb' : pr.kind === 'photo' ? 'image' : pr.kind === 'globe' ? 'globe' : 'box', title: pr.name, subtitle: `${pr.kind === 'idea' ? 'Idea' : pr.kind === 'photo' ? 'Photo hologram' : 'Hologram'} · ${pr.kind === 'photo' || pr.kind === 'globe' ? '' : pr.parts.length + ' parts · '}${when(pr.updated)}`, h: 50,
        onClick: () => this.h.assistant.openProject(projects.get(pr.id)) });
      const dh = p.region('pjd-' + pr.id, p.w - 58, y - 46, 32, 32, () => this.h.confirmLocal(`Delete the project “${pr.name}”?`, () => { projects.remove(pr.id); this.refresh(); }));
      icon(ctx, 'trash-2', p.w - 52, y - 39, 20, dh ? T.bad : T.textFaint, 1.7);
    });
    return this.para(ctx, T, p, 'Tap one to bring it back as a hologram. By voice: “open my garden idea”, “show my projects”.', y + 6, { size: 11.5, color: T.textFaint });
  }

  // ------------------------------------------------------------ Pictures ("who is…", "what's in front of me")
  v_gallery(ctx, T, p) {
    const imgs = this.params.images || [];
    this._gal ||= new Map();
    const get = (url) => {
      let im = this._gal.get(url);
      if (!im) { im = new Image(); im.crossOrigin = 'anonymous'; im.onload = () => this.refresh(); im.onerror = () => { im.failed = true; this.refresh(); }; im.src = url; this._gal.set(url, im); }
      return im;
    };
    const fit = (im, x, y, w, h, cover) => {
      if (!im.complete || !im.naturalWidth) { roundRectPath(ctx, x, y, w, h, 12); ctx.fillStyle = T.inputBg || 'rgba(255,255,255,0.08)'; ctx.fill(); text(ctx, im.failed ? 'Unavailable' : 'Loading…', x + w / 2, y + h / 2 + 4, { size: 11, color: T.textFaint, align: 'center' }); return; }
      const sc = (cover ? Math.max : Math.min)(w / im.naturalWidth, h / im.naturalHeight), iw = im.naturalWidth * sc, ih = im.naturalHeight * sc;
      ctx.save(); roundRectPath(ctx, x, y, w, h, 12); ctx.clip(); ctx.drawImage(im, x + (w - iw) / 2, y + (h - ih) / 2, iw, ih); ctx.restore();
    };
    let y = 6;
    const sel = Math.min(this.params.sel || 0, Math.max(0, imgs.length - 1));
    if (!imgs.length) return this.para(ctx, T, p, 'No pictures.', y + 8);
    // the chosen picture, big
    const bigH = imgs.length > 1 ? 210 : 300;
    fit(get(imgs[sel].url), 24, y, p.w - 48, bigH, false);
    y += bigH + 8;
    if (imgs[sel].caption) { text(ctx, imgs[sel].caption, 26, y + 10, { size: 11.5, color: T.textFaint, maxWidth: p.w - 52 }); y += 18; }
    // the others, small: tap one to see it big
    if (imgs.length > 1) {
      const n = Math.min(imgs.length, 6), tw = (p.w - 48 - (n - 1) * 8) / n;
      imgs.slice(0, n).forEach((im, i) => {
        const x = 24 + i * (tw + 8), hv = p.region('g-' + i, x, y, tw, 58, () => { this.params.sel = i; this.refresh(); });
        fit(get(im.url), x, y, tw, 58, true);
        if (i === sel || hv) { roundRectPath(ctx, x, y, tw, 58, 12); ctx.strokeStyle = i === sel ? '#ffb44d' : T.text; ctx.lineWidth = 2; ctx.stroke(); }
      });
      y += 66;
    }
    if (this.params.subject) {
      pillButton(ctx, T, p, 'g-holo', 24, y + 4, 200, 34, 'Make it a hologram', () => this.h.assistant.photoHologram(this.h.assistant.subject, this.params.sel || 0));
      y += 46;
    }
    if (this.params.text) y = this.para(ctx, T, p, this.params.text, y + 4, { size: 12.5, color: T.textDim });
    return y;
  }

  // ------------------------------------------------------------ Timers
  v_timers(ctx, T, p) {
    let y = 6;
    const list = timers.all(), now = Date.now();
    const clock = (sec) => { sec = Math.max(0, Math.ceil(sec)); const h = Math.floor(sec / 3600), m = Math.floor((sec % 3600) / 60), s = sec % 60; return (h ? `${h}:${String(m).padStart(2, '0')}` : `${m}`) + `:${String(s).padStart(2, '0')}`; };
    if (!list.length) { text(ctx, 'No timers running', p.w / 2, y + 40, { size: 15, color: T.textDim, align: 'center' }); y += 66; }
    list.forEach((t, i) => {
      const left = (t.end - now) / 1000, frac = Math.max(0, Math.min(1, left / t.seconds));
      roundRectPath(ctx, 24, y, p.w - 48, 74, 18); ctx.fillStyle = T.hover; ctx.fill();
      // a ring that empties as time runs out
      const cx = 64, cy = y + 37;
      ctx.lineWidth = 5; ctx.strokeStyle = T.strokeDim; ctx.beginPath(); ctx.arc(cx, cy, 24, 0, Math.PI * 2); ctx.stroke();
      ctx.strokeStyle = '#FF8A00'; ctx.lineCap = 'round'; ctx.beginPath(); ctx.arc(cx, cy, 24, -Math.PI / 2, -Math.PI / 2 + Math.PI * 2 * frac); ctx.stroke(); ctx.lineCap = 'butt';
      icon(ctx, 'timer', cx - 10, cy - 10, 20, T.text, 1.8);
      text(ctx, clock(left), 104, y + 40, { size: 30, weight: 300, color: T.text });
      text(ctx, (t.label ? t.label + ' · ' : '') + timers.spoken(t.seconds), 106, y + 60, { size: 11.5, color: T.textFaint, maxWidth: p.w - 200 });
      pillButton(ctx, T, p, 'tc' + i, p.w - 130, y + 21, 92, 32, 'Cancel', () => { timers.cancelId(t.id); this.refresh(); }, { size: 12.5, danger: true });
      y += 84;
    });
    y = this.section(ctx, T, 'Start a timer', y + 6);
    const quick = [[1, '1 min'], [3, '3 min'], [5, '5 min'], [10, '10 min'], [15, '15 min'], [20, '20 min'], [30, '30 min'], [45, '45 min'], [60, '1 hour']];
    const cols = 3, gap = 8, bw = (p.w - 48 - gap * (cols - 1)) / cols;
    quick.forEach(([m, label], i) => pillButton(ctx, T, p, 'tq' + i, 24 + (i % cols) * (bw + gap), y + Math.floor(i / cols) * 40, bw, 32, label, () => { timers.add(m * 60); this.refresh(); }, { size: 13 }));
    y += Math.ceil(quick.length / cols) * 40 + 4;
    pillButton(ctx, T, p, 'tcustom', 24, y, p.w - 48, 34, 'Other time… (say it)', () => this.h.promptText('How long? e.g. “12 minutes for the tea”', '', (v) => { const t = v && timers.parse('timer for ' + v); if (t?.kind === 'set') { timers.add(t.seconds, t.label); this.refresh(); } }), { size: 13, active: true });
    y += 44;
    if (list.length && !this._tick) this._tick = setInterval(() => { if (this.view === 'timers') this.refresh(); else { clearInterval(this._tick); this._tick = null; } }, 1000);
    return this.para(ctx, T, p, 'By voice: “set a timer for 10 minutes”, “how long is left?”, “cancel the timer”. A timer rings even in sleep mode.', y, { size: 11.5, color: T.textFaint });
  }

  // ------------------------------------------------------------ Places: tap a city to stand in it, in 360°
  v_places(ctx, T, p) {
    let y = 4;
    y = this.para(ctx, T, p, 'Tap a place to stand inside a real 360° photo of it. You can also say “take me to …” with any city or landmark.', y, { size: 12, color: T.textDim });
    const cols = 3, gap = 8, bw = (p.w - 48 - gap * (cols - 1)) / cols, bh = 32;
    PLACES.forEach(([group, list], gi) => {
      y += 6;
      text(ctx, group.toUpperCase(), 26, y + 12, { size: 10.5, weight: 600, spacing: 0.8, color: T.textFaint });
      y += 20;
      list.forEach(([label, search], i) => {
        const x = 24 + (i % cols) * (bw + gap), yy = y + Math.floor(i / cols) * (bh + gap);
        pillButton(ctx, T, p, `pl${gi}_${i}`, x, yy, bw, bh, label, () => { this.close(); this.h.assistant.travelTo(search || label); }, { size: 12 });
      });
      y += Math.ceil(list.length / cols) * (bh + gap);
    });
    return y + 6;
  }

  // ------------------------------------------------------------ Edit a presentation with your hands
  v_slides(ctx, T, p) {
    const ed = this.data.editor;
    let y = 4;
    if (!ed) return this.para(ctx, T, p, 'Opening the presentation…', y);
    if (ed === 'none') return this.para(ctx, T, p, 'This presentation wasn’t made by BYTESTEIN, so I can’t edit it here. Ask me to make a new one and you can edit that.', y);
    const R = () => this.refresh();
    const edit = (label, current, apply) => this.h.promptText(`New ${label.toLowerCase()}`, current, (v) => { if (v) { apply(v); R(); } });
    const iconBtn = (id, x, yy, name, fn, { disabled = false, danger = false } = {}) => {
      const h = p.region(id, x, yy, 32, 32, disabled ? () => {} : () => { fn(); R(); });
      ctx.beginPath(); ctx.arc(x + 16, yy + 16, 16, 0, Math.PI * 2);
      ctx.fillStyle = h && !disabled ? T.hover : 'rgba(0,0,0,0)'; ctx.fill();
      icon(ctx, name, x + 6, yy + 6, 20, disabled ? T.textFaint : danger ? '#ff6b6b' : T.text, 2);
    };
    // slide picker: ‹ Slide 2 of 7 › , undo, colours, saved state
    iconBtn('sprev', 24, y, 'chevron-left', () => ed.go(-1), { disabled: ed.index === 0 });
    text(ctx, `Slide ${ed.index + 1} of ${ed.count}`, 62, y + 15, { size: 15, weight: 600, color: T.text });
    text(ctx, ed.layoutName(), 62, y + 30, { size: 11, color: T.textFaint });
    iconBtn('snext', 166, y, 'chevron-right', () => ed.go(1), { disabled: ed.index >= ed.count - 1 });
    pillButton(ctx, T, p, 'sundo', p.w - 238, y, 84, 32, 'Undo', () => { ed.undo(); R(); }, { size: 12 });
    pillButton(ctx, T, p, 'stheme', p.w - 146, y, 122, 32, 'Colours: ' + (ed.spec.theme || 'midnight').replace(/^./, (c) => c.toUpperCase()), () => { ed.nextTheme(); R(); }, { size: 12 });
    y += 42;
    // the slide itself, small
    const pw = 312, ph = 176, px = 24, L = THEME_LOOK[ed.spec.theme] || THEME_LOOK.midnight;
    this.drawSlide(ctx, ed, px, y, pw, ph, L);
    // slide buttons beside it
    const bx = px + pw + 12, bw = p.w - 24 - bx, bh = 30, gap = (ph - bh * 5) / 4;
    const sb = [
      ['+ New slide', () => edit('slide title', '', (v) => ed.addSlide(v))],
      ['Duplicate', () => { ed.duplicateSlide(); R(); }],
      ['Move earlier', () => { ed.moveSlide(-1); R(); }],
      ['Move later', () => { ed.moveSlide(1); R(); }],
      ['Delete slide', () => { ed.deleteSlide(); R(); }],
    ];
    sb.forEach(([label, fn], i) => pillButton(ctx, T, p, 'sb' + i, bx, y + i * (bh + gap), bw, bh, label, fn, { size: 12, danger: label === 'Delete slide' }));
    y += ph + 8;
    text(ctx, ed.error ? 'Couldn’t save: ' + ed.error : ed.saved ? 'Saved to ' + ed.path.split('/').pop() : 'Saving…', px, y + 12, { size: 11, color: ed.error ? '#ff6b6b' : T.textFaint, maxWidth: p.w - 48 });
    y += 22;
    // everything on the slide: tap to change it by voice, arrows to reorder, bin to remove
    const items = ed.items();
    items.forEach((it, i) => {
      const rh = 46, rw = p.w - 48 - (it.move ? 104 : it.remove ? 36 : 0);
      const hov = p.region('si' + i, 24, y, rw, rh, () => edit(it.label, it.text, (v) => ed.change(() => it.set(v))));
      roundRectPath(ctx, 24, y + 2, p.w - 48, rh - 4, 12); ctx.fillStyle = hov ? T.hover : 'rgba(127,127,127,0.08)'; ctx.fill();
      text(ctx, it.label.toUpperCase(), 38, y + 17, { size: 9.5, weight: 600, spacing: 0.6, color: T.textFaint });
      text(ctx, it.text || '(empty — tap to write)', 38, y + 35, { size: 13, color: it.text ? T.text : T.textFaint, maxWidth: rw - 30 });
      let ix = p.w - 24 - 36;
      if (it.remove) { iconBtn('sd' + i, ix, y + 7, 'trash-2', () => ed.change(() => { it.remove(); }), { danger: true }); ix -= 34; }
      if (it.move) { iconBtn('sdn' + i, ix, y + 7, 'arrow-down', () => ed.change(() => it.move(1))); ix -= 34; iconBtn('sup' + i, ix, y + 7, 'arrow-up', () => ed.change(() => it.move(-1))); }
      y += rh;
    });
    const list = ed.pointList();
    if (list) { y += 6; pillButton(ctx, T, p, 'sadd', 24, y, 140, 32, '+ Add a point', () => edit('point', '', (v) => ed.change(() => { list.push(v); })), { size: 12.5 }); y += 40; }
    return y + 6;
  }

  /** A small picture of a slide, in its colours. */
  drawSlide(ctx, ed, x, y, w, h, L) {
    const S = ed.spec, s = ed.slide, k = w / 13.33; // inches → pixels
    ctx.save();
    roundRectPath(ctx, x, y, w, h, 8); ctx.fillStyle = L.bg; ctx.fill(); ctx.clip();
    ctx.lineWidth = 1; ctx.strokeStyle = 'rgba(255,255,255,0.25)'; roundRectPath(ctx, x + 0.5, y + 0.5, w - 1, h - 1, 8); ctx.stroke();
    const t = (str, tx, ty, size, color, opts = {}) => text(ctx, String(str ?? ''), x + tx * k, y + ty * k, { size: Math.max(7.5, size * k / 72 * 1.45), color, maxWidth: (opts.w || 11.5) * k, weight: opts.bold ? 700 : 400, align: opts.align || 'left' });
    if (!s) {
      ctx.fillStyle = L.accent; ctx.fillRect(x, y, 0.35 * k, h);
      t(S.title || 'Presentation', 0.9, 3.9, 44, L.title, { bold: true });
      if (S.subtitle) t(S.subtitle, 0.9, 5.0, 22, L.muted);
    } else {
      const lay = s.layout || 'bullets';
      if (lay === 'quote') t(`“${s.quote || ''}”`, 1.4, 3.6, 32, L.title, { w: 10.5 });
      else if (lay === 'section' || lay === 'closing') { t(s.title, 0.9, 3.4, 40, L.title, { bold: true, align: lay === 'closing' ? 'left' : 'left' }); if (s.subtitle) t(s.subtitle, 0.9, 4.4, 20, L.muted); }
      else {
        ctx.fillStyle = L.accent; ctx.fillRect(x + 0.6 * k, y + 0.55 * k, 0.08 * k, 0.62 * k);
        t(s.title, 0.85, 1.05, 30, L.title, { bold: true });
        const bullets = (arr, bx, by, bw) => (arr || []).slice(0, 6).forEach((b, i) => t('—  ' + (typeof b === 'object' ? b.text : b), bx, by + i * 0.62, 18, L.text, { w: bw }));
        if (lay === 'two_column') ['left', 'right'].forEach((c, j) => { const cx = 0.85 + j * 6.05; ctx.fillStyle = L.panel; ctx.fillRect(x + cx * k, y + 1.55 * k, 5.6 * k, 5.1 * k); t(s[c]?.heading, cx + 0.3, 2.3, 20, L.title, { bold: true, w: 5 }); bullets(s[c]?.bullets, cx + 0.3, 3.0, 5); });
        else if (lay === 'chart' || lay === 'table') {
          ctx.fillStyle = L.panel; ctx.fillRect(x + 0.85 * k, y + 1.55 * k, (s.bullets?.length ? 7.6 : 11.65) * k, 5.1 * k);
          t(lay === 'chart' ? 'Chart' : 'Table', 0.85 + (s.bullets?.length ? 3.4 : 5.4), 4.2, 20, L.muted);
          if (s.bullets?.length) bullets(s.bullets, 8.85, 2.2, 3.6);
        } else if (lay === 'stats') (s.stats || []).slice(0, 4).forEach((st, i, a) => { const bw = 11.65 / a.length; t(st.value, 0.85 + i * bw + 0.2, 3.6, 44, L.accent, { bold: true, w: bw - 0.4 }); t(st.label, 0.85 + i * bw + 0.2, 4.4, 15, L.text, { w: bw - 0.4 }); });
        else if (lay === 'timeline') (s.steps || []).slice(0, 6).forEach((st, i, a) => { const sw = 11.65 / a.length; t(st.label, 0.85 + i * sw + 0.1, 3.2, 16, L.title, { bold: true, w: sw - 0.2 }); ctx.fillStyle = L.accent; ctx.beginPath(); ctx.arc(x + (0.85 + i * sw + sw / 2) * k, y + 3.6 * k, 0.16 * k, 0, Math.PI * 2); ctx.fill(); });
        else bullets(s.bullets, 0.85, 2.3, 11.5);
      }
    }
    ctx.restore();
  }

  // ------------------------------------------------------------ Voice lock setup
  startVoiceSetup() {
    const S = this.vs = { step: 0, samples: [], msg: '', busy: false };
    lock.preload();
    this.h.voice.capture = (pcm, voiced) => {
      if (S.busy || S.step >= VOICE_LINES.length) return;
      if (voiced < 1.2) { S.msg = 'That was a bit short. Please say the whole sentence.'; this.refresh(); return; }
      S.samples.push(pcm); S.step++; S.msg = '';
      if (S.step < VOICE_LINES.length) { this.refresh(); return; }
      S.busy = true; S.msg = 'Saving your voice…'; this.refresh();
      this.h.voice.capture = null;
      lock.enroll(S.samples).then(({ agree }) => {
        S.done = true; S.busy = false;
        S.msg = agree < 0.8 ? 'Saved. Your recordings sounded quite different, so if I miss you sometimes, set it up again somewhere quiet.' : 'Saved. From now on I only listen to your voice.';
        this.h.voice.speak?.(`Done, ${state.caps?.userTitle || 'Mahdi Sir'}. I will only listen to your voice now.`);
        this.refresh();
      }).catch((e) => { S.busy = false; S.msg = `Couldn't load the voice model: ${e.message || e}. Check the internet connection and try again.`; S.step = 0; S.samples = []; this.h.voice.capture = (...a) => this.vsCapture(...a); this.refresh(); });
    };
    this.vsCapture = this.h.voice.capture;
  }
  stopVoiceSetup() { if (this.vs && this.h?.voice) this.h.voice.capture = null; this.vs = null; }

  v_voicesetup(ctx, T, p) {
    if (!this.vs) this.startVoiceSetup();
    const S = this.vs;
    let y = 10;
    y = this.para(ctx, T, p, S.done ? 'Voice lock is on.' : 'Read each sentence aloud in your normal voice, somewhere quiet. Each one is recorded on this headset only.', y, { size: 13 });
    y += 8;
    VOICE_LINES.forEach((line, i) => {
      const done = i < S.step, now = i === S.step && !S.done;
      roundRectPath(ctx, 24, y, p.w - 48, 52, 14);
      ctx.fillStyle = now ? T.active : 'rgba(255,255,255,0.04)'; ctx.fill();
      icon(ctx, done ? 'check' : 'mic', 34, y + 14, 22, done ? T.ok : now ? T.text : T.textFaint, 1.8);
      text(ctx, `“${line}”`, 64, y + 31, { size: 12.5, weight: now ? 600 : 500, color: done ? T.textDim : T.text, maxWidth: p.w - 110 });
      y += 60;
    });
    y += 4;
    const status = S.msg || (S.done ? '' : S.step < VOICE_LINES.length ? `Listening for sentence ${S.step + 1} of ${VOICE_LINES.length}…` : '');
    if (status) y = this.para(ctx, T, p, status, y, { size: 13, color: S.done ? T.ok : T.text });
    if (S.done) pillButton(ctx, T, p, 'vsok', 24, y + 6, 150, 32, 'Done', () => this.back(), { size: 12 });
    else pillButton(ctx, T, p, 'vscancel', 24, y + 6, 150, 32, 'Cancel', () => { this.stopVoiceSetup(); this.back(); }, { size: 12 });
    return y + 50;
  }

  // ------------------------------------------------------------ Settings
  v_settings(ctx, T, p) {
    const tabs = [...(state.local ? [['keys', 'Keys']] : []), ['appearance', 'Look'], ['voice', 'Voice'], ['integrations', 'Accounts'], ['calls', 'Calls'], ['privacy', 'Privacy'], ['display', 'Display'], ['device', 'Device']];
    const tab = this.params.tab || (state.local && !localKeys().gemini ? 'keys' : 'appearance');
    const tw = (p.w - 48) / tabs.length;
    tabs.forEach(([id, label], i) => pillButton(ctx, T, p, 'tab' + id, 24 + i * tw, 4, tw - 6, 30, label, () => { this.params = { tab: id }; this.load('settings', this.params); this.scroll = 0; this.refresh(); }, { active: tab === id, size: 12 }));
    let y = 48;
    const opt = (id, label, options, cur, fn) => {
      text(ctx, label, 26, y + 20, { size: 14, weight: 600, color: T.text });
      const w = Math.min(96, (p.w - 210) / options.length);
      options.forEach(([val, lab], i) => pillButton(ctx, T, p, id + val, p.w - 24 - (options.length - i) * (w + 6), y + 2, w, 28, lab, () => { fn(val); this.refresh(); }, { active: cur === val, size: 11.5 }));
      y += 40;
    };
    const kv = (k, v, col) => { text(ctx, k, 26, y + 16, { size: 13, color: T.textDim }); text(ctx, String(v), p.w - 26, y + 16, { size: 13, weight: 600, color: col || T.text, align: 'right', maxWidth: 260 }); y += 26; };

    if (tab === 'keys') {
      const k = localKeys(), mask = (v) => (v ? v.slice(0, 7) + '…' + v.slice(-4) : 'not set');
      kv('Gemini key (brain, hearing, eyes, images)', mask(k.gemini), k.gemini ? T.ok : T.warn);
      kv('Fish Audio key (voice)', mask(k.fish), k.fish ? T.ok : T.textDim);
      kv('Fish Audio voice code', k.voice || 'not set', k.voice ? T.ok : T.textDim);
      kv('Windy key (city cameras)', mask(k.windy), k.windy ? T.ok : T.textDim);
      y += 6;
      const gp = k.gemini && geminiProblem();
      if (gp && Date.now() - gp.at < 3_600_000) y = this.para(ctx, T, p, `Last Gemini problem: ${gp.message}.`, y, { size: 11.5, color: T.warn });
      pillButton(ctx, T, p, 'kedit', 24, y, 150, 32, 'Edit keys', () => this.h.askKeys(), { size: 12 });
      pillButton(ctx, T, p, 'kclr', 184, y, 150, 32, 'Remove keys', () => this.h.confirmLocal('Remove your keys from this headset?', () => { saveKeys({ gemini: '', fish: '', voice: '', windy: '' }); this.h.assistant.caption('Keys removed from this headset.'); this.refresh(); }), { danger: true, size: 12 });
      y += 46;
      y = this.para(ctx, T, p, 'BYTESTEIN is running on this headset with no computer. Your keys are saved only in this headset’s browser and sent only to Google (Gemini) and Fish Audio. Gemini thinks, hears you, sees through the camera and makes pictures; facts are looked up on Wikipedia. Typing keys works outside mixed reality, where the Quest keyboard appears.', y, { size: 12 });
    } else if (tab === 'appearance') {
      opt('theme', 'Theme', [['dark', 'Dark'], ['light', 'Light'], ['auto', 'Auto']], prefs.theme, (v) => { savePrefs({ theme: v }); this.h.applyTheme(); });
      const a = prefs.autoTheme;
      const shift = (k, d) => { const [hh, mm] = a[k].split(':').map(Number); const h2 = (hh + d + 24) % 24; savePrefs({ autoTheme: { ...a, [k]: `${String(h2).padStart(2, '0')}:${String(mm).padStart(2, '0')}` } }); this.h.applyTheme(); };
      for (const [k, label] of [['lightAt', 'Auto: light from'], ['darkAt', 'Auto: dark from']]) {
        text(ctx, label, 26, y + 20, { size: 14, weight: 600, color: T.text });
        pillButton(ctx, T, p, k + 'm', p.w - 170, y + 2, 40, 28, '−', () => shift(k, -1));
        text(ctx, prefs.autoTheme[k], p.w - 95, y + 21, { size: 14, weight: 600, color: T.text, align: 'center' });
        pillButton(ctx, T, p, k + 'p', p.w - 64, y + 2, 40, 28, '+', () => shift(k, 1));
        y += 40;
      }
      opt('hc', 'Holograms', [[false, 'Silver hologram'], [true, 'True colours']], !!prefs.holoColour, (v) => { savePrefs({ holoColour: v }); this.h.holoColour?.(v); });
      y = this.para(ctx, T, p, 'The layout is identical in both themes. Holograms start in the colour you pick here; say “true colours” or “hologram colours” to switch one at any time. Your choices are saved on this headset.', y + 4, { size: 12 });
    } else if (tab === 'voice') {
      opt('vo', 'Answers', [[true, 'Voice only'], [false, 'Voice + text']], prefs.voiceOnly, (v) => { savePrefs({ voiceOnly: v }); if (v) this.h.assistant.caption(''); });
      opt('bi', 'Interrupt Byte by speaking', [[true, 'On'], [false, 'Off']], prefs.bargeIn, (v) => savePrefs({ bargeIn: v }));
      const s = this.data.settings, caps = state.caps;
      opt('tp', 'Voice provider', [['fish', 'Fish Audio'], ['openai', 'OpenAI'], ['browser', 'Built-in']], s?.tts?.provider, async (v) => { this.data.settings = await post('/api/settings', { tts_provider: v }); this.refresh(); });
      kv('Voice ID (reference_id)', s?.tts?.voice || 'not set');
      pillButton(ctx, T, p, 'vid', 24, y + 2, 150, 30, 'Set voice ID', () => this.h.promptText('Fish Audio voice reference_id', s?.tts?.voice || '', async (v) => { if (v == null) return; this.data.settings = await post('/api/settings', { tts_voice_id: v }); this.refresh(); }), { size: 12 });
      pillButton(ctx, T, p, 'vtest', 184, y + 2, 120, 30, 'Test voice', () => this.h.voice.speak(`Good evening, ${state.caps?.userTitle || 'Mahdi Sir'}. This is how I sound.`), { size: 12 });
      y += 44;
      kv('Speech recognition', caps?.stt ? `${caps.stt.provider} · ${caps.stt.ready ? 'ready' : 'API key missing'}` : '…', caps?.stt?.ready ? T.ok : T.warn);
      kv('Reasoning model', caps ? `${caps.model} · ${caps.ai ? 'ready' : 'API key missing'}` : '…', caps?.ai ? T.ok : T.warn);
      // voice lock: only the owner's voice
      const vp = lock.enrolled(), vl = state.voiceLock || {};
      y += 6;
      text(ctx, 'ONLY MY VOICE', 26, y + 16, { size: 12.5, weight: 700, color: T.textDim, spacing: 0.4 });
      y += 26;
      opt('vl', 'Voice lock', [[true, 'On'], [false, 'Off']], !!(prefs.voiceLock && vp), (v) => { if (v && !vp) this.open('voicesetup', {}, { push: true }); else { savePrefs({ voiceLock: v }); if (v) lock.preload(); } });
      if (vp) opt('vs', 'Strictness', [[0.8, 'Relaxed'], [0.85, 'Normal'], [0.9, 'Strict']], prefs.voiceLockThreshold || lock.DEFAULT_THRESHOLD, (v) => savePrefs({ voiceLockThreshold: v }));
      const st = vl.status === 'loading' ? 'Loading the voice model…' : vl.status === 'error' ? `Voice model failed to load: ${vl.error}` :
        vl.status === 'rejected' && Date.now() - vl.at < 600_000 ? `Last ignored a voice that wasn’t yours (match ${Math.round(vl.score * 100)}%).` :
        vp ? `Your voice was set up on ${new Date(vp.created).toLocaleDateString()}.` : 'Not set up yet.';
      kv('Status', st, vl.status === 'error' ? T.warn : T.text);
      pillButton(ctx, T, p, 'vlset', 24, y + 2, 150, 30, vp ? 'Set up again' : 'Set up my voice', () => this.open('voicesetup', {}, { push: true }), { size: 12 });
      if (vp) pillButton(ctx, T, p, 'vlforget', 184, y + 2, 150, 30, 'Forget my voice', () => this.h.confirmLocal('Forget your voice and turn the voice lock off?', () => { lock.forget(); this.refresh(); }), { danger: true, size: 12 });
      y += 44;
      y = this.para(ctx, T, p, 'With the voice lock on, BYTESTEIN only answers the voice that was set up here, including “Good morning, Bytestein”. If it ignores you too often, choose Relaxed; if someone else gets through, choose Strict. The check runs on this headset; your recordings never leave it. The voice model (about 95 MB) downloads once the first time.', y, { size: 12 });
      y = this.para(ctx, T, p, 'Say “Good morning, Bytestein” to wake me, then just talk; no wake word needed. “Goodnight, Bytestein” puts me to sleep. While asleep I listen only for the wake phrase.', y + 4, { size: 12 });
    } else if (tab === 'integrations') {
      const I = this.data.integrations;
      if (!I) return this.para(ctx, T, p, 'Loading…', y);
      for (const [id, info] of Object.entries(I)) {
        const status = !info.configured ? 'Server not configured' : info.connected ? 'Connected' : 'Not connected';
        text(ctx, info.label, 26, y + 18, { size: 14, weight: 600, color: T.text, maxWidth: 300 });
        text(ctx, status, 26, y + 36, { size: 12, color: info.connected ? T.ok : info.configured ? T.textDim : T.warn });
        if (info.configured) pillButton(ctx, T, p, 'c' + id, p.w - 140, y + 6, 116, 30, info.connected ? 'Disconnect' : 'Connect', () => this.h.connect(id, info.connected), { danger: info.connected, size: 12 });
        y += 52;
      }
      y = this.para(ctx, T, p, 'Connecting opens the provider’s sign-in page in Quest Browser. Tokens are stored encrypted on your server only; Disconnect deletes them.', y + 4, { size: 12 });
    } else if (tab === 'calls') {
      const c = calls.config(), on = calls.ready();
      kv('Phone call reminders', on ? `On · ringing ${c.to}` : c?.gh ? 'Off' : 'Not set up');
      if (on) {
        const n = calls.upcoming().length;
        kv('Calls to come', n ? `${n} (an hour before each plan)` : 'none: add plans to your calendar');
        kv('Last sent to GitHub', c.synced ? new Date(c.synced).toLocaleString([], { weekday: 'short', hour: 'numeric', minute: '2-digit', timeZone: zone() }) : 'not yet');
        if (c.error) y = this.para(ctx, T, p, '⚠ ' + c.error, y + 2, { size: 12, color: T.warn });
        pillButton(ctx, T, p, 'ctest', 24, y + 4, 150, 32, 'Test call', () => this.h.assistant.callCommand('test call'), { size: 12, active: true });
        pillButton(ctx, T, p, 'cset', 184, y + 4, 150, 32, 'Change details', () => this.h.setupCalls(), { size: 12 });
        pillButton(ctx, T, p, 'coff', 344, y + 4, 110, 32, 'Turn off', () => this.h.confirmLocal('Stop the phone call reminders?', async () => { await calls.turnOff(); this.refresh(); }), { size: 12, danger: true });
        y += 50;
      } else {
        pillButton(ctx, T, p, 'cset', 24, y + 4, 220, 34, c?.gh ? 'Turn on / change details' : 'Set up phone calls', () => this.h.setupCalls(), { size: 12.5, active: true });
        y += 52;
      }
      y = this.para(ctx, T, p, 'BYTESTEIN rings your phone an hour before each plan in your calendar, even when the headset is off. The calls are made by your own Twilio account, from a small job in your GitHub repository that checks every 10 minutes. Your plans are sent to GitHub encrypted, as a secret only that job can read; they are never put on the website. You need: your phone number, your Twilio Account SID, Auth Token and Twilio number, and a GitHub token for this repository (Secrets and Actions: read and write). Set it up in the normal browser view, where you can type and paste.', y + 4, { size: 12 });
    } else if (tab === 'privacy') {
      opt('loc', 'Location', [[true, 'On'], [false, 'Off']], prefs.locationEnabled, (v) => { savePrefs({ locationEnabled: v }); initLocation(); });
      opt('cam', 'Camera for environment AI', [[true, 'On'], [false, 'Off']], prefs.cameraAI, (v) => { savePrefs({ cameraAI: v }); initCamera(); });
      y = this.para(ctx, T, p, 'Camera frames are captured only when you ask a visual question, one frame at a time, sent to the AI for that answer and never saved to disk.', y, { size: 12 });
      pillButton(ctx, T, p, 'clr', 24, y, 190, 32, 'Clear conversation', async () => { await del('/api/conversation'); this.h.assistant.caption('Conversation cleared.'); }, { size: 12 });
      pillButton(ctx, T, p, 'mem', 224, y, 150, 32, 'Manage memory', () => this.open('memory', {}, { push: true }), { size: 12 });
      y += 46;
    } else if (tab === 'display') {
      text(ctx, 'Interface distance', 26, y + 20, { size: 14, weight: 600, color: T.text });
      pillButton(ctx, T, p, 'dm', p.w - 170, y + 2, 40, 28, '−', () => { savePrefs({ uiDistance: Math.max(1.0, +(prefs.uiDistance - 0.1).toFixed(2)) }); this.h.relayout(); });
      text(ctx, `${prefs.uiDistance.toFixed(1)} m`, p.w - 95, y + 21, { size: 14, weight: 600, color: T.text, align: 'center' });
      pillButton(ctx, T, p, 'dp', p.w - 64, y + 2, 40, 28, '+', () => { savePrefs({ uiDistance: Math.min(3.5, +(prefs.uiDistance + 0.1).toFixed(2)) }); this.h.relayout(); });
      y += 40;
      text(ctx, 'Interface scale', 26, y + 20, { size: 14, weight: 600, color: T.text });
      pillButton(ctx, T, p, 'sm', p.w - 170, y + 2, 40, 28, '−', () => { savePrefs({ uiScale: Math.max(0.7, +(prefs.uiScale - 0.05).toFixed(2)) }); this.h.relayout(); });
      text(ctx, `${Math.round(prefs.uiScale * 100)}%`, p.w - 95, y + 21, { size: 14, weight: 600, color: T.text, align: 'center' });
      pillButton(ctx, T, p, 'sp', p.w - 64, y + 2, 40, 28, '+', () => { savePrefs({ uiScale: Math.min(1.4, +(prefs.uiScale + 0.05).toFixed(2)) }); this.h.relayout(); });
      y += 44;
      opt('fol', 'Dashboard in the headset', [[true, 'Follows me'], [false, 'Stays put']], prefs.followMe, (v) => savePrefs({ followMe: v }));
      pillButton(ctx, T, p, 'rc', 24, y, 200, 32, 'Recenter in front of me', () => this.h.recenter(), { size: 12 });
      pillButton(ctx, T, p, 'rl', 234, y, 170, 32, 'Reset layout', () => this.h.resetLayout(), { size: 12 });
      y += 46;
      y = this.para(ctx, T, p, 'Bare hands: put the controllers down and the dashboard comes within reach; press buttons with your fingertip, or point and pinch thumb and index finger. Controllers: point and pull the trigger. Hold the grip on a panel for half a second to pick it up and move it (thumbstick: closer or farther); a quick squeeze never moves anything. Squeeze the grip on empty space to bring the dashboard in front of you.', y, { size: 12 });
    } else if (tab === 'device') {
      const info = deviceInfo(), xr = state.xr, B = state.battery;
      kv('Headset', info.model);
      kv('Browser', info.browser);
      kv('Mixed reality (passthrough)', xr.arSupported == null ? 'checking' : xr.arSupported ? 'supported' : 'not supported');
      kv('Immersive session', xr.active ? `${xr.mode} · ${xr.blend}` : 'not active');
      kv('Tracking', xr.active ? `${xr.tracking || '6DoF'} · ${xr.hands} hand(s), ${xr.controllers} controller(s)` : '—');
      kv('Battery API', B?.unsupported ? 'not exposed' : B ? `${Math.round(B.level * 100)}%${B.charging ? ' · charging' : ''}` : '…');
      kv('Microphone', state.mic.available === false ? state.mic.error : state.mic.active ? 'active' : 'not started');
      kv('Location', state.location?.error || (state.location ? 'granted' : prefs.locationEnabled ? 'pending' : 'off'));
      kv('Headset cameras (web)', state.camera.permission);
      kv('Room scan labels', state.scene ? Object.keys(state.scene.counts).join(', ') || 'none' : 'not available');
    }
    return y + 10;
  }

  // ------------------------------------------------------------ Messages
  // ------------------------------------------------------------ Map: where you are, live
  v_map(ctx, T, p) {
    const L = state.location, M = this.map;
    let y = 4;
    if (!L || L.error) return this.para(ctx, T, p, !L ? 'Finding where you are…' : 'The map needs your location: Settings → Privacy → Location.', y);
    // the map fills what's left after one row of buttons and the address, so nothing needs scrolling
    const mh = Math.max(180, p.h - BODY_Y - 8 - 4 - 46 - 72 - 12), mx = 14, mw = p.w - 28;
    if (this.scroll < 4) { M.place(p, mx, BODY_Y + y, mw, mh); M.mesh.visible = true; }
    else { roundRectPath(ctx, mx, y, mw, mh, 18); ctx.fillStyle = T.hover; ctx.fill(); }
    y += mh + 12;
    // zoom and follow buttons
    const bw = (p.w - 48 - 20) / 3;
    pillButton(ctx, T, p, 'mzout', 24, y, bw, 34, '−  Zoom out', () => M.zoomBy(-2), { size: 13 });
    pillButton(ctx, T, p, 'mzin', 34 + bw, y, bw, 34, '+  Zoom in', () => M.zoomBy(2), { size: 13 });
    pillButton(ctx, T, p, 'mme', 44 + bw * 2, y, bw, 34, M.follow ? 'Following you' : 'Center on me', () => { M.recenter(); M.flyToMe(17); this.refresh(); }, { size: 13, active: M.follow });
    y += 46;
    // the address and coordinates, as in the Location panel
    const A = L.address || {};
    const first = A.place || A.street || L.label || 'Your location';
    text(ctx, first, 26, y + 16, { size: 15, weight: 600, color: T.text, maxWidth: p.w - 52 });
    const rest = [A.place ? A.street : '', A.area || (first !== L.label ? L.label : '')].filter(Boolean).join(' · ');
    if (rest) text(ctx, rest, 26, y + 35, { size: 12, color: T.textDim, maxWidth: p.w - 52 });
    text(ctx, `${Math.abs(L.lat).toFixed(5)}° ${L.lat >= 0 ? 'N' : 'S'}, ${Math.abs(L.lon).toFixed(5)}° ${L.lon >= 0 ? 'E' : 'W'}${L.accuracy ? ` · ±${Math.round(L.accuracy)} m` : ''}`, 26, y + (rest ? 53 : 35), { size: 11.5, color: T.textFaint });
    return y + (rest ? 62 : 44);
  }

  // ------------------------------------------------------------ Weather
  v_weather(ctx, T, p) {
    const W = state.weather, L = state.location;
    let y = 4;
    if (!W || W.error || !W.current) {
      return this.para(ctx, T, p, W?.error ? 'The weather service didn’t answer. I’ll try again in a couple of minutes.' : !L || L.error ? 'The weather needs your location: Settings → Privacy → Location.' : 'Loading the weather…', y);
    }
    const c = W.current, today = W.daily?.[0];
    // the animated sky, seen through a hole in the window
    const sh = 176, sx = 14, sw = p.w - 28;
    if (this.scroll < 4) {
      ctx.save(); roundRectPath(ctx, sx, y, sw, sh, 18); ctx.globalCompositeOperation = 'destination-out'; ctx.fillStyle = '#000'; ctx.fill(); ctx.restore();
      this.wx.place(p, sx, BODY_Y + y, sw, sh);
      this.wx.set(c.code ?? 0, c.isDay ?? 1);
      this.wx.mesh.visible = true;
    } else { roundRectPath(ctx, sx, y, sw, sh, 18); ctx.fillStyle = T.hover; ctx.fill(); }
    const white = '#ffffff', soft = 'rgba(255,255,255,0.86)';
    ctx.save(); ctx.shadowColor = 'rgba(0,0,0,0.45)'; ctx.shadowBlur = 8;
    text(ctx, (L?.label || 'Your location').toUpperCase(), sx + 22, y + 30, { size: 12, weight: 600, color: soft, spacing: 0.5, maxWidth: 280 });
    text(ctx, `${Math.round(c.temperature)}°`, sx + 18, y + 104, { size: 64, weight: 300, color: white });
    text(ctx, c.condition, sx + 22, y + 134, { size: 17, weight: 600, color: white, maxWidth: 260 });
    const sub = [c.feels != null ? `Feels ${Math.round(c.feels)}°` : '', today ? `H ${Math.round(today.max)}°  L ${Math.round(today.min)}°` : ''].filter(Boolean).join(' · ');
    text(ctx, sub, sx + 22, y + 158, { size: 12.5, color: soft });
    if (c.humidity != null) text(ctx, `Humidity ${Math.round(c.humidity)}%`, sx + sw - 22, y + 140, { size: 12, color: soft, align: 'right' });
    if (c.wind != null) text(ctx, `Wind ${Math.round(c.wind)} km/h`, sx + sw - 22, y + 158, { size: 12, color: soft, align: 'right' });
    ctx.restore();
    y += sh + 14;
    // next hours
    const hourLabel = (t) => { const hh = +t.slice(11, 13); return hh === 0 ? '12a' : hh === 12 ? '12p' : hh > 12 ? `${hh - 12}p` : `${hh}a`; };
    const iconFor = (code, day) => { const n = weatherIcon(conditionOf(code)); return day ? n : n === 'sun' ? 'moon' : n === 'cloud-sun' ? 'cloud' : n; };
    if (W.hourly?.length) {
      text(ctx, 'NEXT HOURS', 26, y + 10, { size: 11.5, weight: 600, color: T.textDim, spacing: 0.4 });
      y += 18;
      const hrs = W.hourly.filter((_, i) => i % 2 === 0).slice(0, 8), cw = (p.w - 52) / hrs.length;
      hrs.forEach((h, i) => {
        const x = 26 + i * cw + cw / 2;
        text(ctx, hourLabel(h.time), x, y + 14, { size: 11.5, color: T.textDim, align: 'center' });
        icon(ctx, iconFor(h.code, h.isDay), x - 11, y + 22, 22, T.text, 1.7);
        text(ctx, `${Math.round(h.temp)}°`, x, y + 64, { size: 13.5, weight: 600, color: T.text, align: 'center' });
        if (h.rain >= 20) text(ctx, `${h.rain}%`, x, y + 80, { size: 10.5, color: '#7fb5ff', align: 'center' });
      });
      y += 92;
    }
    // 7 days, with a coloured range bar
    if (W.daily?.length > 1) {
      text(ctx, '7 DAYS', 26, y + 10, { size: 11.5, weight: 600, color: T.textDim, spacing: 0.4 });
      y += 18;
      const lo = Math.min(...W.daily.map((d) => d.min)), hi = Math.max(...W.daily.map((d) => d.max)), span = Math.max(1, hi - lo);
      W.daily.forEach((d, i) => {
        const day = i === 0 ? 'Today' : new Date(d.date + 'T12:00').toLocaleDateString([], { weekday: 'short' });
        text(ctx, day, 26, y + 22, { size: 14, weight: 600, color: T.text });
        icon(ctx, weatherIcon(d.condition), 100, y + 9, 20, T.text, 1.7);
        if (d.rain >= 20) text(ctx, `${d.rain}%`, 130, y + 23, { size: 11, color: '#7fb5ff' });
        const bx = 230, bw = p.w - 330;
        text(ctx, `${Math.round(d.min)}°`, bx - 10, y + 22, { size: 13, color: T.textDim, align: 'right' });
        roundRectPath(ctx, bx, y + 15, bw, 5, 2.5); ctx.fillStyle = T.track || 'rgba(255,255,255,0.15)'; ctx.fill();
        const x0 = bx + ((d.min - lo) / span) * bw, x1 = bx + ((d.max - lo) / span) * bw;
        const g = ctx.createLinearGradient(bx, 0, bx + bw, 0);
        g.addColorStop(0, '#5ab0ff'); g.addColorStop(0.5, '#ffd25a'); g.addColorStop(1, '#ff7a45');
        roundRectPath(ctx, x0, y + 15, Math.max(6, x1 - x0), 5, 2.5); ctx.fillStyle = g; ctx.fill();
        text(ctx, `${Math.round(d.max)}°`, bx + bw + 10, y + 22, { size: 13, weight: 600, color: T.text });
        y += 34;
      });
    }
    return this.para(ctx, T, p, 'Live from Open-Meteo for where you are. Ask “Byte, will it rain tomorrow?”', y + 4, { size: 11.5 });
  }

  // ------------------------------------------------------------ Calendar (kept on this headset)
  v_calendar(ctx, T, p) {
    const C = this.h.calendar;
    const sel = new Date(this.params.day || Date.now()); sel.setHours(0, 0, 0, 0);
    const month = new Date(sel.getFullYear(), sel.getMonth(), 1);
    const today = new Date(); today.setHours(0, 0, 0, 0);
    let y = 2;
    // month header with arrows
    const go = (d) => { this.params = { ...this.params, day: d.toISOString() }; this.refresh(); };
    p.region('cprev', 20, y, 34, 34, () => go(new Date(month.getFullYear(), month.getMonth() - 1, 1)));
    p.region('cnext', p.w - 54, y, 34, 34, () => go(new Date(month.getFullYear(), month.getMonth() + 1, 1)));
    ctx.save(); ctx.translate(37, y + 17); ctx.scale(-1, 1); icon(ctx, 'chevron-right', -9, -9, 18, T.text, 2.2); ctx.restore();
    icon(ctx, 'chevron-right', p.w - 46, y + 8, 18, T.text, 2.2);
    text(ctx, month.toLocaleDateString([], { month: 'long', year: 'numeric' }), p.w / 2, y + 23, { size: 16, weight: 600, color: T.text, align: 'center' });
    y += 42;
    // weekday names (Monday first)
    const cw = (p.w - 48) / 7, names = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];
    names.forEach((n, i) => text(ctx, n, 24 + i * cw + cw / 2, y + 10, { size: 11, weight: 600, color: T.textDim, align: 'center' }));
    y += 18;
    const startCol = (month.getDay() + 6) % 7, days = new Date(month.getFullYear(), month.getMonth() + 1, 0).getDate();
    const monthEvents = C.between(month, new Date(month.getFullYear(), month.getMonth() + 1, 1));
    const rows = Math.ceil((startCol + days) / 7), ch = 34;
    for (let d = 1; d <= days; d++) {
      const i = startCol + d - 1, x = 24 + (i % 7) * cw, yy = y + Math.floor(i / 7) * ch;
      const date = new Date(month.getFullYear(), month.getMonth(), d);
      const isSel = date.getTime() === sel.getTime(), isToday = date.getTime() === today.getTime();
      const hov = p.region('cd' + d, x + 2, yy, cw - 4, ch - 2, () => go(date));
      if (isSel || hov) { roundRectPath(ctx, x + cw / 2 - 15, yy + 1, 30, 30, 15); ctx.fillStyle = isSel ? T.text : T.hover; ctx.fill(); }
      else if (isToday) { roundRectPath(ctx, x + cw / 2 - 15, yy + 1, 30, 30, 15); ctx.lineWidth = 1.5; ctx.strokeStyle = T.text; ctx.stroke(); }
      text(ctx, String(d), x + cw / 2, yy + 21, { size: 13, weight: isToday || isSel ? 700 : 500, color: isSel ? (T.name === 'light' ? '#ffffff' : '#111') : T.text, align: 'center' });
      const n = monthEvents.filter((e) => { const s = new Date(e.start); s.setHours(0, 0, 0, 0); return s.getTime() === date.getTime(); }).length;
      for (let k = 0; k < Math.min(n, 3); k++) { ctx.beginPath(); ctx.arc(x + cw / 2 - (Math.min(n, 3) - 1) * 3 + k * 6, yy + 32, 2, 0, Math.PI * 2); ctx.fillStyle = '#5ab0ff'; ctx.fill(); }
    }
    y += rows * ch + 12;
    // the chosen day
    ctx.fillStyle = T.strokeDim; ctx.fillRect(18, y, p.w - 36, 1);
    y += 12;
    const label = sel.getTime() === today.getTime() ? 'Today' : sel.getTime() === today.getTime() + 864e5 ? 'Tomorrow' : sel.toLocaleDateString([], { weekday: 'long', month: 'long', day: 'numeric' });
    text(ctx, label, 26, y + 18, { size: 15, weight: 600, color: T.text });
    pillButton(ctx, T, p, 'cadd', p.w - 150, y, 126, 30, '+ Add event', () => this.h.promptText('New event, e.g. “Dentist at 4 PM”', '', (v) => {
      if (v) this.h.assistant.send(`Add to my calendar on ${sel.toDateString()}: ${v}`);
    }), { size: 12.5, active: true });
    y += 42;
    const list = C.between(sel, new Date(sel.getTime() + 864e5));
    if (!list.length) y = this.para(ctx, T, p, 'Nothing on this day. Say “Byte, add dinner with Ali on Friday at 8”.', y, { size: 12.5 });
    list.forEach((e) => {
      const time = e.allDay ? 'All day' : new Date(e.start).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit', timeZone: zone() }) + (e.end ? ' – ' + new Date(e.end).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit', timeZone: zone() }) : '');
      roundRectPath(ctx, 14, y, p.w - 28, 50, 14); ctx.fillStyle = T.hover; ctx.fill();
      roundRectPath(ctx, 24, y + 10, 4, 30, 2); ctx.fillStyle = '#5ab0ff'; ctx.fill();
      text(ctx, e.title, 40, y + 22, { size: 14, weight: 600, color: T.text, maxWidth: p.w - 130 });
      text(ctx, time + (e.location ? ` · ${e.location}` : '') + (e.remind && !e.allDay ? ` · reminder ${e.remind} min before` : ''), 40, y + 40, { size: 11.5, color: T.textDim, maxWidth: p.w - 130 });
      const dh = p.region('cdel-' + e.id, p.w - 58, y + 9, 32, 32, () => this.h.confirmLocal(`Delete “${e.title}”?`, () => C.remove(e.id)));
      icon(ctx, 'trash-2', p.w - 52, y + 15, 20, dh ? T.bad : T.textFaint, 1.7);
      y += 56;
    });
    return this.para(ctx, T, p, 'Kept on this headset. BYTESTEIN reminds you with a chime and its voice before each event and when it starts, also in sleep mode.', y + 4, { size: 11.5 });
  }

  // ------------------------------------------------------------ Music
  /** Add a YouTube playlist: a copied link (Paste link) or typed/pasted in a box (outside mixed reality). */
  addPlaylist(fromClipboard) {
    const M = this.h.music, say = (m) => this.h.assistant.caption(m);
    const name = (ref, suggested) => {
      const done = (n) => { if (!n) return; M.addPlaylist(n, ref); say(`Added “${n}”. Say “play my ${n} playlist”.`); this.refresh(); };
      if (this.h.state?.xr?.active || state.xr.active) return done(suggested || `Playlist ${M.playlists().length + 1}`);
      this.h.promptText('Name this playlist', suggested || '', done);
    };
    const got = async (text) => {
      if (!text) return;
      const ref = M.parseLink(text);
      if (!ref) { say('That isn’t a YouTube playlist link. In YouTube, open the playlist, tap Share, then Copy link.'); return; }
      name(ref, await M.suggestName(ref));
    };
    if (fromClipboard) {
      navigator.clipboard?.readText?.().then(got, () => say('I couldn’t read the copied link. Exit mixed reality and tap Add playlist to paste it there.'));
      return;
    }
    this.h.promptText('Paste a YouTube playlist link', '', got);
  }

  v_music(ctx, T, p) {
    const M = this.h.music, m = state.music;
    let y = 4;
    // now playing
    roundRectPath(ctx, 14, y, p.w - 28, 92, 18); ctx.fillStyle = T.hover; ctx.fill();
    icon(ctx, 'music', 30, y + 16, 26, T.text, 1.8);
    if (m) {
      text(ctx, m.title, 70, y + 30, { size: 15, weight: 600, color: T.text, maxWidth: p.w - 100 });
      const where = m.count > 1 ? `Song ${m.index + 1} of ${m.count}` : '';
      text(ctx, [m.mode === 'loading' ? 'Starting…' : m.mode === 'paused' ? 'Paused' : '', m.channel, m.playlist, where].filter(Boolean).join(' · '), 70, y + 50, { size: 12, color: T.textDim, maxWidth: p.w - 100 });
    } else text(ctx, 'Nothing playing', 70, y + 38, { size: 15, weight: 600, color: T.textDim });
    const cb = (id, x, name, fn, big) => {
      const r = big ? 20 : 16, cy = y + 74;
      const hov = p.region(id, x - r, cy - r, r * 2, r * 2, fn);
      ctx.beginPath(); ctx.arc(x, cy, r, 0, Math.PI * 2); ctx.fillStyle = hov ? T.hoverStrong || T.hover : 'rgba(255,255,255,0.08)'; ctx.fill();
      icon(ctx, name, x - (big ? 10 : 8), cy - (big ? 10 : 8), big ? 20 : 16, T.text, 2);
    };
    const cx = p.w / 2;
    if (m) {
      cb('mprev', cx - 92, 'skip-back', () => M.prev().catch(() => {}));
      cb('mplay', cx - 40, m.mode === 'playing' ? 'pause' : 'play', () => (m.mode === 'playing' ? M.pause() : (M.tapPlay(), M.resume())), true); // stuck while loading? a tap starts it
      cb('mnext', cx + 12, 'skip-forward', () => M.next().catch(() => {}));
      cb('mstop', cx + 60, 'square', () => M.stop());
      cb('mvdn', p.w - 84, 'volume-1', () => M.changeVolume(-15));
      cb('mvup', p.w - 44, 'volume-2', () => M.changeVolume(15));
    }
    y += 104;
    // your playlists
    text(ctx, 'MY PLAYLISTS', 26, y + 12, { size: 11.5, weight: 600, color: T.textDim, spacing: 0.4 });
    y += 22;
    const bw = (p.w - 48 - 10) / 2;
    pillButton(ctx, T, p, 'pladd', 24, y, bw, 34, '+ Add playlist', () => this.addPlaylist(false), { active: true, size: 13 });
    pillButton(ctx, T, p, 'plpaste', 34 + bw, y, bw, 34, 'Paste link', () => this.addPlaylist(true), { size: 13 });
    y += 46;
    const pls = M.playlists();
    if (!pls.length) y = this.para(ctx, T, p, 'No playlists yet. In YouTube or YouTube Music, open a playlist, tap Share → Copy link, then tap Paste link here (or Add playlist outside mixed reality). The playlist must be Public or Unlisted.', y, { size: 12 });
    pls.forEach((pl) => {
      y = this.row(ctx, T, p, 'pl-' + pl.name, y, { iconName: 'list-music', title: pl.name, subtitle: pl.videos ? `${pl.videos.length} songs${pl.builtIn ? ' · ready-made' : ''}` : pl.list ? `YouTube playlist${pl.builtIn ? ' · ready-made' : ''}` : 'YouTube video', h: 42,
        onClick: () => M.playPlaylist(pl).catch((e) => this.h.assistant.caption(e.message)) });
      const sh = p.region('pls-' + pl.name, p.w - 96, y - 40, 32, 32, () => M.playPlaylist(pl, { shuffle: true }).catch((e) => this.h.assistant.caption(e.message)));
      icon(ctx, 'shuffle', p.w - 90, y - 33, 20, sh ? T.text : T.textFaint, 1.7);
      if (!pl.builtIn) { // ready-made playlists stay
        const dh = p.region('pld-' + pl.name, p.w - 58, y - 40, 32, 32, () => this.h.confirmLocal(`Remove the playlist “${pl.name}”?`, () => M.removePlaylist(pl.name)));
        icon(ctx, 'trash-2', p.w - 52, y - 33, 20, dh ? T.bad : T.textFaint, 1.7);
      }
    });
    y += 4;
    return this.para(ctx, T, p, 'By voice: “play latmiyas”, “play demon slayer”, “play focus music”, “shuffle anime songs”, “pause”, “next”, “louder”, “what song is this?”. While music plays, start with “Byte”. No YouTube key needed.', y, { size: 11.5 });
  }

  // ------------------------------------------------------------ Today's to-do list
  v_todos(ctx, T, p) {
    const T2 = this.h.todos, all = T2.list();
    let y = 6;
    const bw = (p.w - 48 - 10) / 2;
    pillButton(ctx, T, p, 'tadd', 24, y, bw, 34, '+ Add item', () => this.h.promptText('New to-do item', '', (v) => { if (v) T2.add(v); }), { active: true, size: 13 });
    pillButton(ctx, T, p, 'tclr', 34 + bw, y, bw, 34, 'Clear ticked', () => T2.clearDone(), { size: 13 });
    y += 48;
    if (!all.length) return this.para(ctx, T, p, 'Your list is empty. Say “Byte, add call the bank to my list”, or press + Add item.', y);
    all.forEach((t) => {
      const h = 44, hov = p.region('tt-' + t.id, 14, y, p.w - 74, h, () => T2.toggle(t.id));
      if (hov) { roundRectPath(ctx, 14, y, p.w - 28, h, 14); ctx.fillStyle = T.hover; ctx.fill(); }
      ctx.beginPath(); ctx.arc(38, y + h / 2, 10, 0, Math.PI * 2);
      ctx.lineWidth = 1.8; ctx.strokeStyle = t.done ? T.ok : T.text; ctx.stroke();
      if (t.done) { ctx.fillStyle = T.ok; ctx.fill(); icon(ctx, 'check', 30.5, y + h / 2 - 7.5, 15, '#ffffff', 3); }
      text(ctx, t.text, 60, y + h / 2 + 5, { size: 15, weight: 500, color: t.done ? T.textFaint : T.text, maxWidth: p.w - 140 });
      if (t.done) { ctx.font = '500 15px Inter'; ctx.fillStyle = T.textFaint; ctx.fillRect(60, y + h / 2, Math.min(ctx.measureText(t.text).width, p.w - 140), 1.3); }
      const dh = p.region('td-' + t.id, p.w - 58, y + 6, 32, 32, () => T2.remove(t.id));
      icon(ctx, 'trash-2', p.w - 52, y + h / 2 - 10, 20, dh ? T.bad : T.textFaint, 1.7);
      y += h + 4;
    });
    y += 6;
    return this.para(ctx, T, p, 'Touch an item to tick it. Ticked items disappear tomorrow. By voice: “add … to my list”, “tick off …”, “what’s on my list?”.', y, { size: 12 });
  }

  v_messages(ctx, T, p) {
    let y = 6;
    const bw = (p.w - 48 - 20) / 3;
    pillButton(ctx, T, p, 'ms', 24, y, bw, 32, 'Summarize inbox', () => this.h.assistant.send('Summarize my emails. Most important first.'), { size: 12 });
    pillButton(ctx, T, p, 'mu', 34 + bw, y, bw, 32, 'Needs reply', () => this.h.assistant.send('Which emails are still waiting for my reply?'), { size: 12 });
    pillButton(ctx, T, p, 'mr', 44 + bw * 2, y, bw, 32, 'Refresh', () => { this.load('messages', {}); this.h.assistant.refreshMessages?.(); }, { size: 12 });
    y += 46;
    const d = this.data.messages;
    if (!d) return this.para(ctx, T, p, 'Loading unread messages…', y);
    if (d.errors && Object.keys(d.errors).length) y = this.para(ctx, T, p, 'Some accounts failed: ' + Object.entries(d.errors).map(([k, v]) => `${k}: ${v}`).join('; '), y, { size: 11.5, color: T.warn });
    if (!d.messages.length) return this.para(ctx, T, p, 'No unread messages.', y);
    d.messages.forEach((m, i) => {
      y = this.row(ctx, T, p, 'm' + i, y, { iconName: 'mail', title: m.subject, subtitle: `${m.from.replace(/<.*>/, '').trim()} · ${m.snippet}`, badge: m.provider, h: 50,
        onClick: () => this.h.assistant.send(`Summarize the ${m.provider} email with id ${m.id} ("${m.subject}") and tell me if it needs action.`) });
    });
    return y;
  }

  // ------------------------------------------------------------ Card from the AI
  v_card(ctx, T, p) {
    const c = this.params.card || {};
    let y = 8;
    if (c.body) y = this.para(ctx, T, p, c.body, y, { size: 13.5, color: T.text });
    (c.items || []).forEach((it, i) => {
      const click = it.url ? () => this.open('browser', { url: it.url }, { push: true }) : it.path ? () => this.open('filepreview', { path: it.path }, { push: true }) : null;
      y = this.row(ctx, T, p, 'ci' + i, y, { iconName: it.url ? 'external-link' : it.path ? 'file' : null, title: it.title || '', subtitle: [it.subtitle, it.detail].filter(Boolean).join(' · '),
        badge: it.badge, h: it.subtitle || it.detail ? 50 : 38, onClick: click });
    });
    return y;
  }

  // ------------------------------------------------------------ Open an app (when Quest blocked the voice-opened tab)
  v_launch(ctx, T, p) {
    const a = this.params.app || {};
    let y = 14;
    if (a.note) for (const part of a.note.split('\n\n')) { y = this.para(ctx, T, p, part, y, { size: 13.5, color: T.text }); y += 8; }
    else y = this.para(ctx, T, p, `${a.title} is ready. Pinch the button to open it in Quest Browser.`, y, { size: 15, color: T.text });
    y += 10;
    pillButton(ctx, T, p, 'launch', 24, y, p.w - 48, 64, a.note ? `Open ${a.title} Web` : `Open ${a.title}`, () => { this.h.openExternal(a.url); this.close(); }, { active: true, size: 20 });
    return y + 80;
  }

  // ------------------------------------------------------------ Confirm
  v_confirm(ctx, T, p) {
    const pend = state.pending[0];
    if (!pend) return this.para(ctx, T, p, 'Nothing to confirm.', 10);
    let y = 10;
    text(ctx, pend.summary, 26, y + 18, { size: 16, weight: 600, color: T.text, maxWidth: p.w - 52 });
    y += 34;
    const d = pend.details || {};
    for (const [k, v] of Object.entries(d)) {
      if (['provider', 'reply_to_message_id', 'event_id', 'draft_id'].includes(k) && !v) continue;
      y = this.para(ctx, T, p, `${k.replace(/_/g, ' ')}: ${typeof v === 'string' ? v : JSON.stringify(v)}`.slice(0, 900), y, { size: 12.5 });
    }
    y += 8;
    pillButton(ctx, T, p, 'yes', 24, y, 150, 38, 'Confirm', () => this.h.assistant.confirm(pend.id, true), { active: true });
    pillButton(ctx, T, p, 'no', 184, y, 150, 38, 'Cancel', () => this.h.assistant.confirm(pend.id, false), { danger: true });
    y += 50;
    return this.para(ctx, T, p, 'You can also say “confirm” or “cancel”. Nothing happens until you do.', y, { size: 11.5, color: T.textFaint });
  }

  // ------------------------------------------------------------ Briefing
  v_briefing(ctx, T, p) {
    const d = this.params.data;
    let y = 6;
    const now = new Date();
    text(ctx, now.toLocaleDateString([], { weekday: 'long', month: 'long', day: 'numeric', year: 'numeric', timeZone: zone() }) + ' · ' + now.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', timeZone: zone() }), 26, y + 16, { size: 14, weight: 600, color: T.text });
    y += 28;
    if (!d) return this.para(ctx, T, p, 'Gathering your calendar, email, reminders, tasks and weather…', y);
    const wx = d.weather;
    if (wx) { y = this.section(ctx, T, 'Weather', y); y = this.para(ctx, T, p, `${wx.current.condition}, ${Math.round(wx.current.temperature)}°C (feels ${Math.round(wx.current.feelsLike)}°C). Today ${Math.round(wx.daily[0].min)}–${Math.round(wx.daily[0].max)}°C, ${wx.daily[0].precipProbability}% chance of rain.`, y, { color: T.text }); }
    if (d.calendar) {
      y = this.section(ctx, T, 'Schedule', y);
      if (!d.calendar.length) y = this.para(ctx, T, p, 'No events today.', y);
      d.calendar.forEach((e, i) => { y = this.row(ctx, T, p, 'e' + i, y, { iconName: 'calendar', title: e.title, subtitle: e.allDay ? 'All day' : `${fmtTime(e.start)}${e.location ? ' · ' + e.location : ''}`, badge: e.provider, h: 44 }); });
    }
    const rem = [...(d.reminders || []).map((r) => ({ t: r.text, s: fmtTime(r.due), icon: 'bell' })), ...(d.tasksDueOrOverdue || []).map((t) => ({ t: t.title, s: `Task due ${t.due?.slice(0, 10)}`, icon: 'list-todo' }))];
    if (rem.length) { y = this.section(ctx, T, 'Reminders & tasks', y); rem.forEach((r, i) => { y = this.row(ctx, T, p, 'r' + i, y, { iconName: r.icon, title: r.t, subtitle: r.s, h: 42 }); }); }
    if (d.importantEmails) {
      y = this.section(ctx, T, `Important email${d.unread ? ` · ${d.unread.unread} unread` : ''}`, y);
      if (!d.importantEmails.length) y = this.para(ctx, T, p, 'Nothing flagged important.', y);
      d.importantEmails.slice(0, 8).forEach((m, i) => { y = this.row(ctx, T, p, 'm' + i, y, { iconName: 'mail', title: m.subject, subtitle: m.from.replace(/<.*>/, '').trim(), badge: m.provider, h: 44 }); });
    }
    if (d.battery && typeof d.battery === 'object') { y = this.section(ctx, T, 'Headset', y); y = this.para(ctx, T, p, `Battery ${d.battery.percent}%${d.battery.charging ? ', charging' : ''}.`, y, { color: T.text }); }
    if (d.notConnected?.length) y = this.para(ctx, T, p, `Not connected: ${d.notConnected.join(', ')}. Connect them in Settings › Accounts.`, y + 4, { size: 12, color: T.warn });
    return y;
  }

  // ------------------------------------------------------------ Memory / transcript / reminders
  v_memory(ctx, T, p) {
    let y = 6;
    pillButton(ctx, T, p, 'mclr', 24, y, 160, 30, 'Delete all memory', () => this.h.confirmLocal('Delete all saved memories?', async () => { await del('/api/memory'); this.load('memory', {}); }), { danger: true, size: 12 });
    y += 44;
    const d = this.data.memory;
    if (!d) return this.para(ctx, T, p, 'Loading…', y);
    if (!d.items.length) return this.para(ctx, T, p, 'BYTESTEIN has not saved any memories yet.', y);
    [...d.items].reverse().forEach((m, i) => {
      y = this.row(ctx, T, p, 'mm' + i, y, { iconName: 'trash-2', title: m.text, subtitle: `${m.category} · ${new Date(m.created).toLocaleDateString()} · tap to delete`, h: 46,
        onClick: async () => { await del(`/api/memory/${m.id}`); this.load('memory', {}); } });
    });
    return y;
  }

  v_transcript(ctx, T, p) {
    const d = this.data.transcript;
    let y = 6;
    if (!d) return this.para(ctx, T, p, 'Loading…', y);
    if (!d.transcript.length) return this.para(ctx, T, p, 'No conversation yet. Say “Byte” followed by a request.', y);
    for (const t of d.transcript.slice(-40)) {
      text(ctx, t.role === 'user' ? 'YOU' : 'BYTE', 26, y + 14, { size: 10.5, weight: 700, color: T.textFaint, spacing: 1 });
      y = this.para(ctx, T, p, t.text, y + 16, { size: 13, color: t.role === 'user' ? T.textDim : T.text });
    }
    return y;
  }

  v_reminders(ctx, T, p) {
    const d = this.data.reminders;
    let y = 6;
    if (!d) return this.para(ctx, T, p, 'Loading…', y);
    if (!d.items.length) return this.para(ctx, T, p, 'No pending reminders. Try “Byte, remind me at 6 PM to call the bank.”', y);
    d.items.forEach((r, i) => { y = this.row(ctx, T, p, 'rr' + i, y, { iconName: 'bell', title: r.text, subtitle: new Date(r.due).toLocaleString([], { timeZone: zone() }), h: 44 }); });
    return y;
  }
}

/**
 * Up to three windows side by side: "open the weather", then "open my calendar", and both stay up.
 * Speaks the same language as a single Windows (view, open, close, refresh…), aimed at the one you used last.
 */
const MAX_WINDOWS = 3;
export class WindowSet {
  constructor(hooks, parent) {
    this.hooks = hooks; this.parent = parent; this.list = []; this.seq = 0; this.lay = null;
    this.focus = this.add();
  }
  add() {
    const h = Object.create(this.hooks); // the shared hooks, plus word back to the set
    h.onOpen = (w) => this.opened(w);
    h.onClose = (w) => this.closed(w);
    const w = new Windows(h);
    w.order = 0;
    this.list.push(w);
    this.parent?.add(w.panel.mesh);
    if (this.lay) w.panel.layout(...this.lay);
    return w;
  }
  get primary() { return this.list[0]; }
  get panel() { return this.focus.panel; }
  get view() { return this.focus.view; }
  get params() { return this.focus.params; }
  get data() { return this.focus.data; }
  get stack() { return this.focus.stack; }
  get map() { return (this.get('map') || this.focus).map; }
  get wx() { return this.focus.wx; }
  get openList() { return this.list.filter((w) => w.view); }
  get anyOpen() { return this.list.some((w) => w.view); }
  /** The window showing this view, if one is. */
  get(view) { return this.list.find((w) => w.view === view) || null; }
  showing(view) { return !!this.get(view); }
  owner(panel) { return panel ? this.list.find((w) => w.panel === panel) || null : null; }
  focusOn(panel) { const w = this.owner(panel); if (w && w.view) { this.focus = w; w.order = ++this.seq; this.at = performance.now(); set({ window: w.view }); } }

  pick(view, opts = {}) {
    let w = this.get(view);
    if (!w && opts.push && this.focus.view) w = this.focus; // going deeper inside the same window
    if (!w) w = !this.focus.view ? this.focus : this.list.find((x) => !x.view);
    if (!w && this.list.length < MAX_WINDOWS) w = this.add();
    if (!w) w = this.openList.reduce((a, b) => (a.order <= b.order ? a : b)); // all three are up: the one used longest ago makes way
    return w;
  }
  open(view, params = {}, opts = {}) { const w = this.pick(view, opts); this.focus = w; w.open(view, params, opts); }
  showCard(card) { const w = this.pick('card'); this.focus = w; w.showCard(card); }
  close() { this.focus.view && this.focus.close(); }
  closeView(view) { this.get(view)?.close(); }
  closeAll() { for (const w of this.list) if (w.view) w.close(); }
  back() { return this.focus.back(); }
  load(view, params) { return this.focus.load(view, params); }
  scrollBy(dy) { return this.focus.scrollBy(dy); }
  refresh() { for (const w of this.list) if (w.view) w.refresh(); }

  opened(w) { w.order = ++this.seq; this.focus = w; this.at = performance.now(); set({ window: w.view }); this.place(); }
  closed(w) {
    if (this.focus === w) { const o = this.openList; this.focus = o.length ? o.reduce((a, b) => (a.order >= b.order ? a : b)) : w; }
    set({ window: this.focus.view }); this.place();
  }
  layout(R, s, tilt) { this.lay = [R, s, tilt]; this.place(); }
  /** One window sits in the middle; two split left and right; three make a row around you. */
  place() {
    if (!this.lay) return;
    const open = this.openList, stats = this.hooks.stats?.(), n = open.length + (stats?.visible ? 1 : 0); // System Stats takes a place in the row too
    const cx = (i) => WIN.x + WIN.w / 2 + (i - (n - 1) / 2) * 540, left = (i) => cx(i) - WIN.w / 2;
    this.list.forEach((w) => { const i = open.indexOf(w); w.panel.x = i < 0 ? WIN.x : left(i); w.panel.layout(...this.lay); });
    if (stats?.visible && open.length) { const [R, s, tilt] = this.lay; stats.slot(cx(n - 1), WIN.y + 156, R, s, tilt >= 1); } // alone, it keeps its own spot to the right
    else if (stats?.slotted) { stats.slotted = false; if (stats.visible) stats.place(); }
    this.hooks.placed?.();
  }
}
