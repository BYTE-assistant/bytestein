// Office files made on the headset (headset-only mode): editable PowerPoint, Word and Excel, with the same designs
// and the same instructions format as the server's office.py. The libraries load the first time a file is made.
const LIBS = { pptx: ['vendor/office/pptxgen.bundle.js', 'PptxGenJS'], docx: ['vendor/office/docx.iife.js', 'docx'], xlsx: ['vendor/office/exceljs.min.js', 'ExcelJS'] };
const loading = {};
function lib(kind) {
  const [src, name] = LIBS[kind];
  if (window[name]) return Promise.resolve(window[name]);
  loading[kind] ||= new Promise((ok, fail) => {
    const s = document.createElement('script');
    s.src = src; s.onload = () => ok(window[name]); s.onerror = () => fail(new Error(`Could not load ${name}`));
    document.head.appendChild(s);
  });
  return loading[kind];
}
const today = () => new Date().toLocaleDateString('en-US', { month: 'long', day: 'numeric', year: 'numeric' });
const str = (v) => (v == null ? '' : String(v));

export async function makeFile(kind, spec) {
  if (kind === 'pptx') return pptx(await lib('pptx'), spec);
  if (kind === 'docx') return docx(await lib('docx'), spec);
  if (kind === 'xlsx') return xlsx(await lib('xlsx'), spec);
  throw new Error('Unknown file type ' + kind);
}

// ------------------------------------------------------------------ PowerPoint
const THEMES = {
  midnight: { bg: '14161B', panel: '1F232B', title: 'FFFFFF', text: 'D4D8DF', muted: '8B93A1', accent: 'C9D3E0', accent2: '7FA7D9', series: ['C9D3E0', '7FA7D9', '8E9AAF', '5C6B80', 'E0C9A6', 'A7C4B5'] },
  ivory: { bg: 'F7F6F3', panel: 'FFFFFF', title: '1E2430', text: '3A4150', muted: '7A8190', accent: '2F3A4A', accent2: 'B08D57', series: ['2F3A4A', 'B08D57', '6E8CA8', '9AA5B1', 'C46B4E', '5E8C6A'] },
  corporate: { bg: 'FFFFFF', panel: 'F2F5F9', title: '0F2747', text: '33415C', muted: '7B879C', accent: '1F5FAD', accent2: '18A0A0', series: ['1F5FAD', '18A0A0', 'F2A541', '8B5CF6', 'E4572E', '7B879C'] },
  sunset: { bg: 'FFF8F1', panel: 'FFFFFF', title: '3B1F14', text: '4E3328', muted: '9A7B6C', accent: 'E2683C', accent2: 'F2A541', series: ['E2683C', 'F2A541', 'B5446E', '5B8E7D', '7A4E3B', 'D9B08C'] },
  ocean: { bg: '0B1E33', panel: '12304F', title: 'FFFFFF', text: 'D2E3F3', muted: '8DA9C4', accent: '4FC3F7', accent2: '29B6A8', series: ['4FC3F7', '29B6A8', 'FFD166', 'EF8354', 'A7C4E5', '6C8EBF'] },
  forest: { bg: 'F4F6F1', panel: 'FFFFFF', title: '1D3322', text: '33493A', muted: '7D8C80', accent: '2F7D4F', accent2: 'C08B3E', series: ['2F7D4F', 'C08B3E', '6BA368', '3E6E8E', 'A65D3F', '9BB39E'] },
};

/** A photo cropped to fill a box exactly (w×h in inches), as pptx image data. */
async function fill(dataUrl, w, h) {
  if (!dataUrl) return null;
  try {
    const img = await new Promise((ok, no) => { const i = new Image(); i.onload = () => ok(i); i.onerror = no; i.src = dataUrl; });
    const want = w / h, have = img.naturalWidth / img.naturalHeight;
    let sw = img.naturalWidth, sh = img.naturalHeight;
    if (have > want) sw = sh * want; else sh = sw / want;
    const k = Math.min(1, 1600 / Math.max(sw, sh)), c = document.createElement('canvas');
    c.width = Math.round(sw * k); c.height = Math.round(sh * k);
    c.getContext('2d').drawImage(img, (img.naturalWidth - sw) / 2, (img.naturalHeight - sh) * 0.35, sw, sh, 0, 0, c.width, c.height); // keep a little more of the top (faces, tops of buildings)
    return c.toDataURL('image/jpeg', 0.86).replace(/^data:/, '');
  } catch { return null; }
}

async function pptx(PptxGenJS, spec) {
  const th = THEMES[spec.theme] || THEMES.midnight, font = 'Calibri';
  const pres = new PptxGenJS();
  pres.layout = 'LAYOUT_WIDE'; // 13.33 x 7.5 in
  pres.title = str(spec.title);
  const S = pres.ShapeType;
  const T = (slide, x, y, w, h, s, size = 18, color = th.text, bold = false, align = 'left', valign = 'top') =>
    slide.addText(Array.isArray(s) ? s.map((l) => ({ text: str(l), options: { breakLine: true } })) : str(s),
      { x, y, w, h, fontSize: size, color, bold, align, valign, fontFace: font, margin: 0.05 });
  const R = (slide, x, y, w, h, color, shape = S.rect, radius) => slide.addShape(shape, { x, y, w, h, fill: { color }, line: { color, width: 0 }, ...(radius ? { rectRadius: radius } : {}) });
  const header = (slide, title, num) => {
    R(slide, 0.6, 0.55, 0.08, 0.62, th.accent2);
    T(slide, 0.85, 0.42, 11.5, 0.9, title, 30, th.title, true, 'left', 'middle');
    T(slide, 11.9, 6.85, 1.0, 0.4, String(num), 11, th.muted, false, 'right');
    if (spec.footer) T(slide, 0.6, 6.85, 8, 0.4, spec.footer, 11, th.muted);
  };
  const bullets = (slide, items = [], x, y, w, h, size = 20) => {
    if (size === 20 && w > 8) size = items.length <= 3 ? 26 : items.length <= 4 ? 23 : 20;
    const runs = items.map((it) => {
      const sub = typeof it === 'object' && it?.sub, label = typeof it === 'object' ? str(it?.text) : str(it);
      return { text: (sub ? '      ' : '—  ') + label, options: { breakLine: true, fontSize: sub ? size - 4 : size, color: sub ? th.muted : th.text, paraSpaceAfter: size >= 23 ? 18 : 12 } };
    });
    if (runs.length) slide.addText(runs, { x, y, w, h, fontFace: font, valign: 'top', margin: 0.05 });
  };
  const CH = { bar: ['bar', 'bar'], column: ['bar', 'col'], stacked_column: ['bar', 'col', 'stacked'], line: ['line'], pie: ['pie'], doughnut: ['doughnut'], area: ['area'] };
  const chart = (slide, ch = {}, x, y, w, h) => {
    const [type, dir, group] = CH[ch.type] || CH.column;
    const data = (ch.series || []).map((s) => ({ name: str(s.name || 'Series'), labels: (ch.categories || []).map(str), values: (s.values || []).map((v) => +v || 0) }));
    if (!data.length) return;
    const round = type === 'pie' || type === 'doughnut', multi = data.length > 1 || round;
    slide.addChart(pres.ChartType[type], data, {
      x, y, w, h, barDir: dir, barGrouping: group || 'clustered', barGapWidthPct: 70, chartColors: th.series, lineSize: 2.75,
      showLegend: multi, legendPos: 'b', legendColor: th.text, legendFontFace: font,
      showTitle: !!ch.title, title: str(ch.title), titleColor: th.title, titleFontSize: 14, titleFontFace: font,
      catAxisLabelColor: th.muted, valAxisLabelColor: th.muted, catAxisLabelFontFace: font, valAxisLabelFontFace: font,
      valGridLine: { color: th.bg !== 'FFFFFF' ? th.panel : 'E3E7ED', size: 1 }, valAxisLineShow: false,
      showValue: round, dataLabelColor: th.title, showPercent: false,
    });
  };
  const table = (slide, t = {}, x, y, w) => {
    const headers = t.headers || [], rows = t.rows || [];
    const n = Math.max(headers.length, ...rows.map((r) => r.length), 1);
    const dark = th.bg === '14161B';
    const out = [];
    if (headers.length) out.push(Array.from({ length: n }, (_, i) => ({ text: str(headers[i]), options: { bold: true, fontSize: 14, color: dark ? th.title : 'FFFFFF', fill: { color: dark ? '2B313B' : th.accent } } })));
    rows.forEach((r, ri) => out.push(Array.from({ length: n }, (_, i) => ({ text: str(r[i]), options: { fontSize: 13, color: th.text, fill: { color: ri % 2 === 0 ? th.panel : th.bg } } }))));
    slide.addTable(out, { x, y, w, fontFace: font, border: { type: 'none' }, rowH: 0.5, autoPage: false });
  };

  const photo = async (slide, d, x, y, w, h, round = 0) => {
    const data = await fill(d, w, h);
    if (!data) return false;
    slide.addImage({ data, x, y, w, h, ...(round ? { rounding: false } : {}) });
    return true;
  };
  const dim = (slide, x, y, w, h, t = 45) => slide.addShape(S.rect, { x, y, w, h, fill: { color: '000000', transparency: t }, line: { color: '000000', transparency: 100, width: 0 } });

  // cover: a full photo with the title over it when there is one
  let s = pres.addSlide();
  s.background = { color: th.bg };
  if (spec.coverData && await photo(s, spec.coverData, 0, 0, 13.33, 7.5)) {
    dim(s, 0, 0, 13.33, 7.5, 62); dim(s, 0, 3.4, 13.33, 4.1, 35);
    R(s, 0.9, 4.95, 2.2, 0.07, th.accent2);
    T(s, 0.9, 2.6, 11.5, 2.2, spec.title || 'Presentation', 50, 'FFFFFF', true, 'left', 'bottom');
    if (spec.subtitle) T(s, 0.9, 5.2, 11, 1, spec.subtitle, 22, 'E8E8E8');
    T(s, 0.9, 6.55, 11, 0.5, spec.byline || today(), 14, 'D0D0D0');
  } else {
    R(s, 0, 0, 0.35, 7.5, th.accent2);
    R(s, 0.9, 4.35, 2.2, 0.06, th.accent);
    T(s, 0.9, 2.0, 11, 2.2, spec.title || 'Presentation', 48, th.title, true, 'left', 'bottom');
    if (spec.subtitle) T(s, 0.9, 4.6, 11, 1, spec.subtitle, 22, th.muted);
    T(s, 0.9, 6.5, 11, 0.5, spec.byline || today(), 14, th.muted);
  }

  const slides = spec.slides || [];
  for (const [i, sd] of slides.entries()) {
    const num = i + 1;
    let lay = sd.layout || 'bullets';
    if (['image', 'image_left', 'image_right'].includes(lay) && !sd.imageData) lay = sd.bullets?.length ? 'bullets' : 'big_idea'; // no photo found
    s = pres.addSlide();
    s.background = { color: th.bg };
    const top = 1.55, left = 0.85, cw = 11.65, chh = 5.1;
    if (lay === 'image') { // a full photo, the title and a caption over it
      await photo(s, sd.imageData, 0, 0, 13.33, 7.5);
      dim(s, 0, 4.4, 13.33, 3.1, 30);
      T(s, 0.85, 4.75, 11.6, 1.2, sd.title || '', 38, 'FFFFFF', true, 'left', 'bottom');
      if (sd.caption || sd.subtitle) T(s, 0.85, 6.0, 11.6, 0.9, sd.caption || sd.subtitle, 18, 'E6E6E6');
      T(s, 11.9, 6.95, 1.0, 0.35, String(num), 11, 'D0D0D0', false, 'right');
    } else if (lay === 'image_left' || lay === 'image_right') { // half photo, half words
      const L = lay === 'image_left', px = L ? 0 : 6.67;
      await photo(s, sd.imageData, px, 0, 6.66, 7.5);
      const x = L ? 7.25 : 0.85;
      R(s, x, 1.05, 0.08, 0.62, th.accent2);
      T(s, x + 0.25, 0.9, 5.3, 1.0, sd.title || '', 28, th.title, true, 'left', 'middle');
      if (sd.bullets?.length) bullets(s, sd.bullets, x + 0.25, 2.2, 5.2, 4.4, sd.bullets.length <= 3 ? 19 : 17);
      else if (sd.caption) T(s, x + 0.25, 2.2, 5.2, 4.2, sd.caption, 20, th.text);
      if (sd.caption && sd.bullets?.length) T(s, x + 0.25, 6.55, 5.2, 0.5, sd.caption, 12, th.muted);
      T(s, 11.9, 6.95, 1.0, 0.35, String(num), 11, L ? th.muted : 'FFFFFF', false, 'right');
    } else if (lay === 'big_idea') { // one bold sentence
      R(s, 0, 0, 13.33, 7.5, th.accent);
      if (sd.imageData) { await photo(s, sd.imageData, 0, 0, 13.33, 7.5); dim(s, 0, 0, 13.33, 7.5, 35); }
      const light = !sd.imageData && ['FFFFFF', 'F7F6F3', 'FFF8F1', 'F4F6F1'].includes(th.bg) ? 'FFFFFF' : 'FFFFFF';
      R(s, 0.9, 2.05, 1.2, 0.07, th.accent2);
      T(s, 0.9, 2.3, 11.5, 2.6, sd.statement || sd.title || '', 40, light, true, 'left', 'middle');
      if (sd.caption || sd.subtitle) T(s, 0.9, 5.0, 11.5, 1.0, sd.caption || sd.subtitle, 20, 'EDEDED');
    } else if (lay === 'cards') { // 3-4 boxes with a coloured top
      header(s, sd.title || '', num);
      const cards = (sd.cards || []).slice(0, 4), n = Math.max(cards.length, 1), gap = 0.35, bw = (cw - gap * (n - 1)) / n;
      cards.forEach((c, k) => {
        const x = left + k * (bw + gap), col = th.series[k % th.series.length];
        R(s, x, top + 0.3, bw, 4.6, th.panel, S.roundRect, 0.12);
        R(s, x, top + 0.3, bw, 0.12, col);
        T(s, x + 0.3, top + 0.65, 0.9, 0.7, String(k + 1).padStart(2, '0'), 26, col, true);
        T(s, x + 0.3, top + 1.45, bw - 0.6, 0.9, c.heading || '', 20, th.title, true);
        T(s, x + 0.3, top + 2.4, bw - 0.6, 2.3, c.text || '', 15, th.text);
      });
      if (sd.caption) T(s, left, top + 5.05, cw, 0.5, sd.caption, 13, th.muted);
    } else if (lay === 'section') {
      R(s, 0.9, 3.55, 1.4, 0.06, th.accent2);
      T(s, 0.9, 2.2, 11.5, 1.3, sd.title, 40, th.title, true, 'left', 'bottom');
      if (sd.subtitle) T(s, 0.9, 3.8, 11.5, 1, sd.subtitle, 20, th.muted);
    } else if (lay === 'quote') {
      let q = str(sd.quote).trim();
      const by = q.match(/["“”]\s*[–—-]\s*([^"“”]+?)\s*["“”]?$/); // attribution written inside the quote: "… odds." – All Might
      if (by && !sd.attribution) { sd.attribution = by[1]; q = q.slice(0, by.index + 1); }
      T(s, 1.4, 1.6, 10.5, 3.2, `“${q.replace(/^["“”]+|["“”]+$/g, '').trim()}”`, 34, th.title, false, 'left', 'middle');
      if (sd.attribution) T(s, 1.4, 5.0, 10.5, 0.6, '— ' + sd.attribution, 18, th.muted);
    } else if (lay === 'closing') {
      T(s, 0.9, 2.4, 11.5, 1.4, sd.title || 'Thank you', 48, th.title, true, 'center', 'middle');
      if (sd.subtitle) T(s, 0.9, 3.9, 11.5, 1, sd.subtitle, 20, th.muted, false, 'center');
    } else {
      header(s, sd.title || '', num);
      if (lay === 'two_column') {
        const half = 5.6;
        [sd.left || {}, sd.right || {}].forEach((col, k) => {
          const x = left + k * (half + 0.45), n = (col.bullets || []).length;
          R(s, x, top, half, chh, th.panel, S.roundRect, 0.15);
          T(s, x + 0.3, top + 0.25, half - 0.6, 0.6, col.heading || '', 22, th.title, true);
          bullets(s, col.bullets, x + 0.3, top + 1.0, half - 0.6, chh - 1.2, n <= 3 ? 20 : 18);
        });
      } else if (lay === 'chart') {
        if (sd.bullets?.length) { chart(s, sd.chart, left, top, 7.6, chh); bullets(s, sd.bullets, left + 8.0, top + 0.3, 3.6, chh, 16); }
        else chart(s, sd.chart, left, top, cw, chh);
      } else if (lay === 'table') table(s, sd.table, left, top, cw);
      else if (lay === 'stats') {
        const stats = (sd.stats || []).slice(0, 4), n = Math.max(stats.length, 1), gap = 0.35, bw = (cw - gap * (n - 1)) / n;
        stats.forEach((st, k) => {
          const x = left + k * (bw + gap);
          R(s, x, top + 0.6, bw, 3.2, th.panel, S.roundRect, 0.18);
          T(s, x, top + 1.0, bw, 1.4, st.value, 54, th.accent2, true, 'center', 'middle');
          T(s, x + 0.2, top + 2.5, bw - 0.4, 1.1, st.label, 16, th.text, false, 'center');
        });
        if (sd.caption) T(s, left, top + 4.3, cw, 0.7, sd.caption, 15, th.muted);
      } else if (lay === 'timeline') {
        const steps = (sd.steps || []).slice(0, 6), n = Math.max(steps.length, 1), y = top + 2.0, seg = cw / n;
        R(s, left, y, cw, 0.05, th.muted);
        steps.forEach((st, k) => {
          const cx = left + seg * k + seg / 2;
          R(s, cx - 0.16, y - 0.14, 0.33, 0.33, th.accent2, S.ellipse);
          T(s, cx - seg / 2 + 0.1, y - 1.4, seg - 0.2, 1.1, st.label, 18, th.title, true, 'center', 'bottom');
          T(s, cx - seg / 2 + 0.1, y + 0.45, seg - 0.2, 2.2, st.detail, 14, th.text, false, 'center');
        });
      } else if (sd.imageData) { // bullets beside a photo
        bullets(s, sd.bullets, left, top, 6.6, chh, (sd.bullets || []).length <= 3 ? 22 : 19);
        await photo(s, sd.imageData, 7.85, top, 4.65, chh);
      } else bullets(s, sd.bullets, left, top, cw, chh);
    }
    if (sd.notes) s.addNotes(str(sd.notes));
  }
  const blob = await pres.write({ outputType: 'blob' });
  const outline = [spec.title, spec.subtitle, '', ...slides.map((sd, i) => `${i + 2}. ${sd.title || sd.quote || ''}`)].filter((l) => l != null).join('\n');
  return { blob, extra: { outline, count: { slides: slides.length + 1 } } };
}

// ------------------------------------------------------------------ Word
async function docx(D, spec) {
  const accent = str(spec.accent_color || '#2F3A4A').replace('#', '');
  const kids = [], kind = spec.doc_type || 'report', title = spec.title || 'Untitled';
  const P = (text, o = {}) => new D.Paragraph({ children: [new D.TextRun({ text: str(text), ...o.run })], spacing: { after: o.after ?? 120 }, ...o.para });
  if (kind === 'letter') {
    for (const l of str(spec.sender).split('\n').filter(Boolean)) kids.push(P(l, { after: 0 }));
    kids.push(P(spec.date || today()));
    for (const l of str(spec.recipient).split('\n').filter(Boolean)) kids.push(P(l, { after: 0 }));
    if (spec.recipient) kids.push(P(''));
  } else {
    kids.push(P(title, { after: 80, run: { bold: true, size: 52, color: accent } }));
    if (spec.subtitle) kids.push(P(spec.subtitle, { run: { size: 26, color: '6B7280' } }));
    kids.push(new D.Paragraph({ children: [new D.TextRun({ text: spec.meta || `${spec.author || 'Prepared by BYTESTEIN'} · ${today()}`, size: 19, color: '8A9099' })],
      border: { bottom: { style: D.BorderStyle.SINGLE, size: 8, space: 6, color: accent } }, spacing: { after: 240 } }));
  }
  const H = [null, D.HeadingLevel.HEADING_1, D.HeadingLevel.HEADING_2, D.HeadingLevel.HEADING_3];
  for (const s of spec.sections || []) {
    if (s.page_break_before) kids.push(new D.Paragraph({ children: [new D.PageBreak()] }));
    if (s.heading) kids.push(new D.Paragraph({ text: str(s.heading), heading: H[Math.min(Math.max(+s.level || 1, 1), 3)] }));
    for (const para of s.paragraphs || []) {
      kids.push(new D.Paragraph({ spacing: { after: 120 }, children: str(para).split(/\*\*(.+?)\*\*/).map((chunk, i) => new D.TextRun({ text: chunk, bold: i % 2 === 1 })) }));
    }
    for (const b of s.bullets || []) kids.push(new D.Paragraph({ text: str(b), bullet: { level: 0 } }));
    for (const b of s.numbered || []) kids.push(new D.Paragraph({ text: str(b), numbering: { reference: 'num', level: 0 } }));
    if (s.callout) kids.push(new D.Paragraph({ children: [new D.TextRun({ text: str(s.callout) })], shading: { type: D.ShadingType.CLEAR, fill: 'EEF1F5', color: 'auto' },
      border: { left: { style: D.BorderStyle.SINGLE, size: 18, space: 8, color: accent } }, spacing: { before: 120, after: 200 } }));
    if (s.table) {
      const headers = s.table.headers || [], rows = s.table.rows || [], n = Math.max(headers.length, ...rows.map((r) => r.length), 1);
      const cell = (t, head) => new D.TableCell({ children: [new D.Paragraph({ children: [new D.TextRun({ text: str(t), bold: head, color: head ? 'FFFFFF' : undefined })] })],
        shading: head ? { type: D.ShadingType.CLEAR, fill: accent, color: 'auto' } : undefined, margins: { top: 60, bottom: 60, left: 100, right: 100 } });
      const trs = [];
      if (headers.length) trs.push(new D.TableRow({ tableHeader: true, children: Array.from({ length: n }, (_, i) => cell(headers[i], true)) }));
      for (const r of rows) trs.push(new D.TableRow({ children: Array.from({ length: n }, (_, i) => cell(r[i], false)) }));
      kids.push(new D.Table({ rows: trs, width: { size: 100, type: D.WidthType.PERCENTAGE } }));
      if (s.table.caption) kids.push(P(s.table.caption, { run: { italics: true, size: 18 } }));
      kids.push(P(''));
    }
  }
  if (kind === 'letter' && spec.closing) { kids.push(P('')); for (const l of str(spec.closing).split('\n')) kids.push(P(l, { after: 0 })); }
  const heading = (size, before) => ({ run: { font: 'Calibri', size, bold: true, color: accent }, paragraph: { spacing: { before, after: 120 } } });
  const doc = new D.Document({
    creator: 'BYTESTEIN', title,
    styles: { default: { document: { run: { font: 'Calibri', size: 22 }, paragraph: { spacing: { line: 276 } } } },
      paragraphStyles: [['Heading1', 36, 280], ['Heading2', 28, 200], ['Heading3', 24, 200]].map(([id, size, before]) => ({ id, name: id.replace(/(\d)/, ' $1'), basedOn: 'Normal', next: 'Normal', quickFormat: true, ...heading(size, before) })) },
    numbering: { config: [{ reference: 'num', levels: [{ level: 0, format: D.LevelFormat.DECIMAL, text: '%1.', alignment: D.AlignmentType.START, style: { paragraph: { indent: { left: 720, hanging: 360 } } } }] }] },
    sections: [{ properties: { page: { margin: { top: 1296, bottom: 1296, left: 1440, right: 1440 } } },
      footers: { default: new D.Footer({ children: [new D.Paragraph({ alignment: D.AlignmentType.CENTER, children: [new D.TextRun({ children: [D.PageNumber.CURRENT], size: 18 })] })] }) },
      children: kids }],
  });
  const blob = await D.Packer.toBlob(doc);
  const outline = [title, spec.subtitle, '', ...(spec.sections || []).map((s) => s.heading).filter(Boolean)].filter((l) => l != null).join('\n');
  return { blob, extra: { outline } };
}

// ------------------------------------------------------------------ Excel
async function xlsx(ExcelJS, spec) {
  const wb = new ExcelJS.Workbook();
  wb.creator = 'BYTESTEIN';
  const FMT = { currency: '"$"#,##0.00', number: '#,##0.00', integer: '#,##0', percent: '0.0%', date: 'yyyy-mm-dd', text: '@' };
  const thin = { style: 'thin', color: { argb: 'FFD5DAE1' } };
  let charts = 0;
  (spec.sheets || []).forEach((sh, si) => {
    const ws = wb.addWorksheet(str(sh.name || `Sheet${si + 1}`).replace(/[[\]:*?/\\]/g, '').slice(0, 31) || `Sheet${si + 1}`);
    const cols = sh.columns || [], rows = sh.rows || [];
    let start = 1;
    if (sh.title) {
      Object.assign(ws.getCell(1, 1), { value: sh.title, font: { size: 16, bold: true, color: { argb: 'FF1E2430' } } });
      if (sh.subtitle) Object.assign(ws.getCell(2, 1), { value: sh.subtitle, font: { size: 10, italic: true, color: { argb: 'FF7A8190' } } });
      start = 4;
    }
    (sh.kpis || []).forEach((k, i) => {
      Object.assign(ws.getCell(start, 1 + i * 2), { value: str(k.label), font: { size: 9, bold: true, color: { argb: 'FF7A8190' } } });
      const c = ws.getCell(start + 1, 1 + i * 2);
      c.value = k.value; c.font = { size: 18, bold: true, color: { argb: 'FF1F5FAD' } };
      if (FMT[k.format]) c.numFmt = FMT[k.format];
    });
    if (sh.kpis?.length) start += 3;
    const hdr = start, first = hdr + 1, last = hdr + rows.length;
    cols.forEach((col, i) => {
      const c = ws.getCell(hdr, i + 1);
      c.value = col.header || `Column ${i + 1}`;
      c.font = { bold: true, color: { argb: 'FFFFFFFF' } };
      c.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF2F3A4A' } };
      c.alignment = { horizontal: 'center', vertical: 'middle', wrapText: true };
      ws.getColumn(i + 1).width = col.width || Math.max(12, Math.min(45, str(col.header).length + 6));
    });
    rows.forEach((row, ri) => {
      const r = hdr + 1 + ri;
      (row || []).forEach((v, ci) => {
        const c = ws.getCell(r, ci + 1);
        if (typeof v === 'string' && v.startsWith('=')) c.value = { formula: v.slice(1).replaceAll('{r}', r).replaceAll('{first}', first).replaceAll('{last}', last) };
        else if (typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v)) c.value = new Date(v + 'T00:00:00Z');
        else c.value = v ?? null;
        c.border = { bottom: thin };
        if (ri % 2 === 1) c.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFF4F6F9' } };
        if (FMT[cols[ci]?.format]) c.numFmt = FMT[cols[ci].format];
      });
    });
    if (sh.totals && rows.length && cols.length) {
      const t = last + 1;
      Object.assign(ws.getCell(t, 1), { value: 'Total', font: { bold: true } });
      cols.forEach((col, i) => {
        if (i === 0) return;
        const agg = typeof sh.totals === 'object' ? sh.totals[col.header] : (['currency', 'number', 'integer'].includes(col.format) ? 'SUM' : null); // named columns only, when given
        if (!agg) return;
        const L = ws.getColumn(i + 1).letter, c = ws.getCell(t, i + 1);
        c.value = { formula: `${agg}(${L}${first}:${L}${last})` };
        c.font = { bold: true };
        c.border = { top: { style: 'double', color: { argb: 'FF2F3A4A' } } };
        if (FMT[col.format]) c.numFmt = FMT[col.format];
      });
    }
    if (cols.length && rows.length) ws.autoFilter = { from: { row: hdr, column: 1 }, to: { row: last, column: cols.length } };
    ws.views = [{ state: 'frozen', ySplit: hdr }];
    for (const name of sh.data_bars || []) {
      const ci = cols.findIndex((c) => c.header === name);
      if (ci < 0 || !rows.length) continue;
      const L = ws.getColumn(ci + 1).letter;
      ws.addConditionalFormatting({ ref: `${L}${first}:${L}${last}`, rules: [{ type: 'dataBar', cfvo: [{ type: 'min' }, { type: 'max' }], color: { argb: 'FF7FA7D9' }, gradient: false }] });
    }
    charts += (sh.charts || []).length;
    for (const [ref, val] of Object.entries(sh.cells || {})) ws.getCell(ref).value = typeof val === 'string' && val.startsWith('=') ? { formula: val.slice(1) } : val;
  });
  if (!wb.worksheets.length) wb.addWorksheet('Sheet1');
  const buf = await wb.xlsx.writeBuffer();
  const blob = new Blob([buf], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' });
  const outline = wb.worksheets.map((w) => `${w.name}: ${w.rowCount} rows`).join('\n');
  return { blob, extra: { outline, count: { sheets: wb.worksheets.map((w) => w.name), ...(charts ? { note: 'Charts are not available in spreadsheets made on the headset; tell the user the data is there and they can insert a chart in Excel.' } : {}) } } };
}
