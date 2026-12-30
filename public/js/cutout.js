// Cuts a person (or people) out of a picture, on the headset itself: Google's MediaPipe image segmenter
// (DeepLab v3, the "person" class). Loaded only the first time it is needed (about 17 MB, then cached).
let seg = null;
async function segmenter() {
  if (!seg) seg = (async () => {
    const base = new URL('../vendor/mediapipe/', import.meta.url).href;
    const { FilesetResolver, ImageSegmenter } = await import(base + 'vision_bundle.mjs');
    const files = await FilesetResolver.forVisionTasks(base + 'wasm');
    return ImageSegmenter.createFromOptions(files, { baseOptions: { modelAssetPath: base + 'deeplab_v3.tflite', delegate: 'CPU' }, runningMode: 'IMAGE', outputCategoryMask: true, outputConfidenceMasks: false });
  })().catch((e) => { seg = null; throw e; });
  return seg;
}

const PERSON = 15; // DeepLab v3 (PASCAL VOC) label for "person"

/**
 * The person in a picture: a mask W×H (1 = person) over the picture drawn at W×H, cropped to the person.
 * Returns null if no person is found (or the cut-out can't run).
 */
export async function cutPerson(img, maxSide = 512) {
  const s = await segmenter();
  const k = Math.min(1, maxSide / Math.max(img.naturalWidth, img.naturalHeight));
  const W = Math.round(img.naturalWidth * k), H = Math.round(img.naturalHeight * k);
  const cv = document.createElement('canvas'); cv.width = W; cv.height = H;
  cv.getContext('2d').drawImage(img, 0, 0, W, H);
  const res = s.segment(cv);
  const cm = res.categoryMask; const mw = cm.width, mh = cm.height, m = cm.getAsUint8Array();
  const mask = new Uint8Array(W * H);
  let n = 0, x0 = W, y0 = H, x1 = -1, y1 = -1;
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    const v = m[Math.min(mh - 1, Math.floor(y * mh / H)) * mw + Math.min(mw - 1, Math.floor(x * mw / W))];
    if (v === PERSON) { mask[y * W + x] = 1; n++; if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y; }
  }
  res.close?.();
  if (n < W * H * 0.02) return null; // no one there
  // how much of the body is in the picture: a whole person is about 10½ head-widths tall
  const rowW = (y) => { let a = -1, b = -1; for (let x = 0; x < W; x++) if (mask[y * W + x]) { if (a < 0) a = x; b = x; } return a < 0 ? 0 : b - a + 1; };
  // the head: widest point above the neck (where the outline narrows, then widens into the shoulders)
  let headW = 0, neck = false, found = false;
  for (let y = y0; y <= y1 && y < y0 + (y1 - y0) * 0.45; y++) {
    const w = rowW(y);
    if (!neck) { if (w > headW) headW = w; else if (y > y0 + 4 && w < headW * 0.85) neck = true; }
    else if (w > headW * 1.4) { found = true; break; }
  }
  const cutOff = y1 >= H - 3; // the picture stops before their feet
  const whole = !cutOff ? 1 : found ? Math.min(1, Math.max(0.3, (y1 - y0 + 1) / (headW * 10.5))) : 0.55; // no clear neck (hair, a hood): about half of them
  return { canvas: cv, mask, W, H, box: { x0, y0, x1, y1 }, cutOff, whole };
}
