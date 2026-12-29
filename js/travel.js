// Immersive city views: real 360° photos from Wikimedia Commons, wrapped all around you.
// No key or account: Commons' search and photos are open to web pages. Every photo shown is a real photo with its
// photographer and licence, never a generated picture.
import * as THREE from 'three';

const API = 'https://commons.wikimedia.org/w/api.php';
// titles that are 2:1 but not places you can stand in
const NOT_A_PLACE = /\b(map|karte|carte|mapa|world|earth|globe|projection|planet|moon|mars|venus|jupiter|texture|diagram|chart|sky ?map|star ?map|milky|hdri studio|test ?pattern|grid)\b/i;

const clean = (s) => String(s || '').replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim();

/** A readable name for a photo: "File:Place_de_la_Concorde_360°_(2).jpg" → "Place de la Concorde". */
export function photoName(title) {
  return clean(String(title).replace(/^File:/, '').replace(/\.[a-z0-9]+$/i, '').replace(/_/g, ' ').replace(/360\s*°|°/g, ' ')
    .replace(/\b(360|360°|equirectangular|equirectangle|spherical|panorama|panoramic|pano|vr|photosphere|photo sphere)\b/gi, ' ')
    .replace(/\(\s*\d*\s*\)|\b(IMG|DSC|PANO|R\d{4,})[\s_-]*\d+\b/gi, ' ').replace(/\s*[-–,]\s*$/, ''));
}

/** Search Commons for real 360° photos of a place. Returns the best few, most relevant first. */
export async function findViews(place, { width = 4096, fetchFn = fetch } = {}) {
  const q = place.replace(/["]/g, '').trim();
  const queries = [
    `"${q}" incategory:"360°_panoramas_with_equirectangular_projection" filew:>2999`,
    `"${q}" deepcat:"360°_panoramas" filew:>2999`,
    `${q} 360 panorama filew:>2999`,
    `${q} equirectangular filew:>2999`,
    `${q} spherical panorama filew:>2999`,
  ];
  const seen = new Map();
  for (const s of queries) {
    const url = `${API}?${new URLSearchParams({
      action: 'query', format: 'json', origin: '*', generator: 'search', gsrnamespace: '6', gsrlimit: '40', gsrsearch: s,
      prop: 'imageinfo', iiprop: 'size|url|extmetadata', iiurlwidth: String(width),
      iiextmetadatafilter: 'Artist|LicenseShortName|ImageDescription|ObjectName',
    })}`;
    let d;
    try { const r = await fetchFn(url); if (!r.ok) { if (r.status === 429) throw new Error('busy'); continue; } d = await r.json(); }
    catch (e) { if (e.message === 'busy') throw new Error('Wikimedia is busy right now. Try again in a minute.'); throw new Error('Could not reach Wikimedia Commons.'); }
    for (const p of Object.values(d?.query?.pages || {})) {
      const ii = p.imageinfo?.[0];
      if (!ii || seen.has(p.title)) continue;
      const ratio = ii.width / ii.height;
      if (ratio < 1.96 || ratio > 2.04 || ii.width < 3000) continue; // a full 360° x 180° photo is exactly 2:1
      if (!/\.(jpe?g|png|webp|tiff?)$/i.test(p.title)) continue;
      const meta = ii.extmetadata || {};
      const words = clean(meta.ImageDescription?.value) + ' ' + p.title;
      if (NOT_A_PLACE.test(p.title) || NOT_A_PLACE.test(clean(meta.ObjectName?.value))) continue;
      const nameHit = new RegExp(q.split(/\s+/).map((w) => w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('.*'), 'i').test(words);
      seen.set(p.title, {
        title: p.title, name: photoName(p.title) || q, url: ii.thumburl || ii.url, page: ii.descriptionurl,
        artist: clean(meta.Artist?.value).slice(0, 60) || 'Unknown', license: clean(meta.LicenseShortName?.value) || 'see Commons',
        score: (nameHit ? 2 : 0) + (p.index != null ? 1 / (1 + p.index) : 0) + Math.min(1, ii.width / 8000),
      });
    }
    if (seen.size >= 6) break;
  }
  return [...seen.values()].sort((a, b) => b.score - a.score).slice(0, 12);
}

/** The photo sphere around you. It stays centred on your head, so the city is always all around you. */
export class PhotoSphere {
  constructor(renderer) {
    this.renderer = renderer;
    this.material = new THREE.MeshBasicMaterial({ side: THREE.BackSide, transparent: true, opacity: 0, depthWrite: false, depthTest: false, toneMapped: false });
    this.mesh = new THREE.Mesh(new THREE.SphereGeometry(30, 96, 48), this.material);
    this.mesh.renderOrder = -10; // behind every panel
    this.mesh.visible = false;
    this.loader = new THREE.TextureLoader();
    this.loader.setCrossOrigin('anonymous');
    this.target = 0;
    this.token = 0;
  }

  /** Load a photo; resolves when it's on screen. `yaw` turns the photo's middle to face where you look. */
  async show(url, yaw = 0) {
    const token = ++this.token;
    const tex = await this.loader.loadAsync(url);
    if (token !== this.token) { tex.dispose(); return false; } // a newer photo was asked for meanwhile
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.anisotropy = Math.min(8, this.renderer.capabilities.getMaxAnisotropy());
    tex.generateMipmaps = true;
    tex.minFilter = THREE.LinearMipmapLinearFilter;
    // BackSide shows the inside mirrored, so flip it back; then put the photo's centre straight ahead of you
    tex.wrapS = THREE.RepeatWrapping; tex.repeat.x = -1; tex.offset.x = 1;
    const old = this.material.map;
    this.material.map = tex; this.material.needsUpdate = true;
    if (old) old.dispose();
    this.mesh.rotation.set(0, yaw + Math.PI / 2, 0);
    this.mesh.visible = true;
    this.material.opacity = 0;
    this.target = 1;
    return true;
  }

  hide() { this.token++; this.target = 0; }

  update(dt, eye) {
    if (eye) this.mesh.position.copy(eye);
    const o = this.material.opacity;
    if (o !== this.target) {
      this.material.opacity = THREE.MathUtils.clamp(o + Math.sign(this.target - o) * dt * 1.6, 0, 1);
      if (this.material.opacity === 0 && this.target === 0) {
        this.mesh.visible = false;
        this.material.map?.dispose(); this.material.map = null;
      }
    }
  }
}
