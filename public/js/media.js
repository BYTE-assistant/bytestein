// Pictures of people, places and things, for "who is…", "show me pictures of…" and photo holograms.
// They come from Wikipedia and Wikimedia Commons: free to use, no key needed, and they let the headset read the
// pictures (which a hologram made of dots needs). Google Images has no such open service for apps.
const WP = 'https://en.wikipedia.org';
const PERSON = /\b(born|footballer|soccer player|athlete|actor|actress|singer|rapper|musician|composer|player|politician|president|prime minister|king|queen|prince|princess|emperor|sultan|emir|sheikh|imam|ayatollah|cleric|scholar|scientist|physicist|chemist|inventor|engineer|entrepreneur|businessman|businesswoman|billionaire|artist|painter|writer|author|poet|philosopher|director|producer|youtuber|streamer|influencer|boxer|wrestler|driver|chef|journalist|activist|leader|general|commander|astronaut|model|comedian|dancer|coach|manager|anime character|character)\b/i;

async function json(url) {
  const r = await fetch(url, { headers: { Accept: 'application/json' } });
  if (!r.ok) throw new Error(`Wikipedia answered ${r.status}`);
  return r.json();
}

/** The best Wikipedia page for a name or question, with its summary and up to `max` good pictures. */
export async function lookup(query, max = 6) {
  const q = String(query || '').trim();
  if (!q) return null;
  const s = await json(`${WP}/w/api.php?action=query&list=search&srsearch=${encodeURIComponent(q)}&srlimit=1&format=json&origin=*`);
  const title = s.query?.search?.[0]?.title;
  if (!title) return null;
  const sum = await json(`${WP}/api/rest_v1/page/summary/${encodeURIComponent(title.replace(/ /g, '_'))}`).catch(() => ({}));
  const images = [];
  const main = sum.originalimage?.source || sum.thumbnail?.source;
  if (main) images.push({ url: sum.thumbnail?.source && (sum.originalimage?.width || 0) > 1400 ? sum.thumbnail.source.replace(/\/\d+px-/, '/800px-') : main, caption: sum.title || title, main: true });
  try {
    const im = await json(`${WP}/w/api.php?action=query&generator=images&titles=${encodeURIComponent(title)}&gimlimit=40&prop=imageinfo&iiprop=url|mime|size&iiurlwidth=640&format=json&origin=*`);
    const pages = Object.values(im.query?.pages || {});
    for (const p of pages) {
      const ii = p.imageinfo?.[0];
      if (!ii || !/image\/(jpeg|png|webp)/.test(ii.mime) || (ii.width || 0) < 320 || (ii.height || 0) < 240) continue;
      if (/logo|icon|flag|signature|map|coat[_ ]of[_ ]arms|symbol|seal|emblem|commons-|wikidata|disambig|edit-|question_book|ambox|crystal|nuvola|pictogram|svg/i.test(p.title)) continue;
      const url = ii.thumburl || ii.url;
      if (images.some((x) => x.url === url)) continue;
      images.push({ url, caption: p.title.replace(/^File:/, '').replace(/\.[a-z]+$/i, '').replace(/_/g, ' ').slice(0, 80) });
      if (images.length >= max) break;
    }
  } catch { /* the main picture is enough */ }
  const description = sum.description || '';
  const extract = sum.extract || '';
  const person = PERSON.test(description) || /\(born \d|\(\s*\d{1,2} \w+ \d{3,4}\s*[–-]|\bis an? [^.]{0,80}\b(footballer|actor|actress|singer|rapper|politician|businessman|scientist|writer|player)\b/i.test(extract);
  return { title: sum.title || title, description, extract, images, person, url: sum.content_urls?.desktop?.page || `${WP}/wiki/${encodeURIComponent(title)}` };
}

/** Short spec lines from a page summary, used when the AI can't be asked (no key, offline). */
export function factsFrom(info) {
  const out = [];
  if (info.description) out.push(`Known as: ${info.description}`);
  for (const sentence of (info.extract || '').split(/(?<=\.)\s+/).slice(0, 3)) if (sentence.length > 20) out.push(sentence.slice(0, 160));
  return out.slice(0, 5);
}

/** A picture as a small JPEG data address (for Gemini to look at). Null if it can't be read. */
export async function imageData(url, max = 768) {
  try {
    const img = await new Promise((ok, no) => { const i = new Image(); i.crossOrigin = 'anonymous'; i.onload = () => ok(i); i.onerror = no; i.src = url; });
    const k = Math.min(1, max / Math.max(img.naturalWidth, img.naturalHeight));
    const c = document.createElement('canvas'); c.width = Math.round(img.naturalWidth * k); c.height = Math.round(img.naturalHeight * k);
    c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
    return c.toDataURL('image/jpeg', 0.85);
  } catch { return null; }
}
