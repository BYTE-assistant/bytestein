// Editing a presentation on the headset with your hands: every slide is a list of things you can touch —
// tap one to change it (you say the new words), move it up or down, delete it, add points and slides,
// reorder slides, change the colours. Each change is saved back into the same PowerPoint file.
import { presentationSpec, savePresentation } from './local.js';

export const THEME_NAMES = ['midnight', 'ivory', 'corporate'];
export const THEME_LOOK = { // what each theme looks like, for the preview
  midnight: { bg: '#14161B', panel: '#1F232B', title: '#FFFFFF', text: '#D4D8DF', muted: '#8B93A1', accent: '#7FA7D9' },
  ivory: { bg: '#F7F6F3', panel: '#FFFFFF', title: '#1E2430', text: '#3A4150', muted: '#7A8190', accent: '#B08D57' },
  corporate: { bg: '#FFFFFF', panel: '#F2F5F9', title: '#0F2747', text: '#33415C', muted: '#7B879C', accent: '#1F5FAD' },
};
const LAYOUT_NAME = { bullets: 'Points', two_column: 'Two columns', section: 'Section', quote: 'Quote', closing: 'Closing', chart: 'Chart', table: 'Table', stats: 'Numbers', timeline: 'Timeline' };
const txt = (v) => (typeof v === 'object' && v ? String(v.text ?? '') : String(v ?? ''));

export class SlideEditor {
  constructor(path, spec) {
    this.path = path; this.spec = spec; this.index = 0; this.undoStack = []; this.saving = null; this.saved = true;
  }
  static async open(path) {
    const spec = await presentationSpec(path);
    return spec ? new SlideEditor(path, spec) : null;
  }
  get count() { return (this.spec.slides || []).length + 1; } // + the cover
  get slide() { return this.index === 0 ? null : this.spec.slides[this.index - 1]; }
  layoutName() { return this.index === 0 ? 'Cover' : LAYOUT_NAME[this.slide.layout || 'bullets'] || 'Slide'; }
  go(d) { this.index = Math.max(0, Math.min(this.count - 1, this.index + d)); }

  /** The touchable things on the current slide: { label, kind, text, set(v), remove?, move?(d) } */
  items() {
    const S = this.spec, s = this.slide, out = [];
    const field = (label, obj, key, opts = {}) => out.push({ label, text: txt(obj[key]), set: (v) => { obj[key] = v; }, remove: opts.optional ? () => { delete obj[key]; } : null, ...opts });
    const list = (label, arr) => arr.forEach((b, i) => out.push({
      label: `${label} ${i + 1}`, text: txt(b), point: true,
      set: (v) => { arr[i] = typeof b === 'object' && b ? { ...b, text: v } : v; },
      remove: () => arr.splice(i, 1),
      move: (d) => { const j = i + d; if (j < 0 || j >= arr.length) return false; [arr[i], arr[j]] = [arr[j], arr[i]]; return true; },
    }));
    if (!s) { field('Title', S, 'title'); field('Subtitle', S, 'subtitle', { optional: true }); return out; }
    const lay = s.layout || 'bullets';
    if (lay === 'quote') { field('Quote', s, 'quote'); field('Said by', s, 'attribution', { optional: true }); return out; }
    field('Title', s, 'title');
    if (['section', 'closing'].includes(lay)) field('Subtitle', s, 'subtitle', { optional: true });
    if (lay === 'bullets' || lay === 'chart') list('Point', (s.bullets ||= []));
    if (lay === 'two_column') for (const [k, name] of [['left', 'Left'], ['right', 'Right']]) {
      const col = (s[k] ||= {}); field(`${name} heading`, col, 'heading'); list(`${name} point`, (col.bullets ||= []));
    }
    if (lay === 'stats') (s.stats || []).forEach((st, i) => { field(`Number ${i + 1}`, st, 'value'); field(`Label ${i + 1}`, st, 'label'); });
    if (lay === 'timeline') (s.steps || []).forEach((st, i) => { field(`Step ${i + 1}`, st, 'label'); field(`Step ${i + 1} detail`, st, 'detail'); });
    if (lay === 'stats' || lay === 'chart') field('Caption', s, 'caption', { optional: true });
    return out;
  }
  /** Where "+ Point" adds to on this slide (null if this kind of slide has no points). */
  pointList() {
    const s = this.slide;
    if (!s) return null;
    const lay = s.layout || 'bullets';
    if (lay === 'bullets' || lay === 'chart') return (s.bullets ||= []);
    if (lay === 'two_column') { const L = (s.left ||= {}).bullets ||= [], R = (s.right ||= {}).bullets ||= []; return L.length <= R.length ? L : R; }
    return null;
  }

  // ---- changes (each one can be undone, and is saved into the file shortly after)
  change(fn) {
    const before = JSON.stringify({ spec: this.spec, index: this.index });
    if (fn() === false) return false;
    this.undoStack.push(before);
    if (this.undoStack.length > 40) this.undoStack.shift();
    this.saved = false;
    if (this.saving) this.again = true;
    this.queueSave();
    return true;
  }
  undo() {
    const s = this.undoStack.pop();
    if (!s) return false;
    const o = JSON.parse(s); this.spec = o.spec; this.index = Math.min(o.index, this.count - 1);
    this.saved = false; this.queueSave(); return true;
  }
  addSlide(title) {
    return this.change(() => { (this.spec.slides ||= []).splice(this.index, 0, { layout: 'bullets', title: title || 'New slide', bullets: [] }); this.index++; });
  }
  duplicateSlide() {
    if (!this.slide) return false;
    return this.change(() => { this.spec.slides.splice(this.index, 0, JSON.parse(JSON.stringify(this.slide))); this.index++; });
  }
  deleteSlide() {
    if (!this.slide) return false; // the cover stays
    return this.change(() => { this.spec.slides.splice(this.index - 1, 1); this.index = Math.min(this.index, this.count - 1); });
  }
  moveSlide(d) {
    if (!this.slide) return false;
    const i = this.index - 1, j = i + d, a = this.spec.slides;
    if (j < 0 || j >= a.length) return false;
    return this.change(() => { [a[i], a[j]] = [a[j], a[i]]; this.index = j + 1; });
  }
  nextTheme() {
    return this.change(() => { const i = THEME_NAMES.indexOf(this.spec.theme || 'midnight'); this.spec.theme = THEME_NAMES[(i + 1) % THEME_NAMES.length]; });
  }
  queueSave() {
    clearTimeout(this._t);
    this._t = setTimeout(() => this.save(), 700);
  }
  /** Saves one at a time, always the latest version (a change made while saving is saved right after). */
  async save() {
    clearTimeout(this._t);
    if (this.saving) { this.again = true; return this.saving; }
    this.saving = (async () => {
      do {
        this.again = false;
        const snapshot = JSON.parse(JSON.stringify(this.spec));
        try { await savePresentation(this.path, snapshot); this.error = null; } catch (e) { this.error = e.message; }
      } while (this.again);
      this.saving = null;
      if (!this.error) this.saved = true;
      this.onSaved?.();
    })();
    return this.saving;
  }
}
