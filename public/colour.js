// Colour measurement shared by the browser and the Node tests. No model decides a colour: pixels → CIELAB → CIEDE2000.

export function srgbToLab(r, g, b) {
  const lin = (c) => { c /= 255; return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4; };
  const R = lin(r), G = lin(g), B = lin(b);
  let X = (0.4124564 * R + 0.3575761 * G + 0.1804375 * B) / 0.95047;
  let Y = (0.2126729 * R + 0.7151522 * G + 0.0721750 * B);
  let Z = (0.0193339 * R + 0.1191920 * G + 0.9503041 * B) / 1.08883;
  const f = (t) => (t > 216 / 24389 ? Math.cbrt(t) : (24389 / 27 * t + 16) / 116);
  X = f(X); Y = f(Y); Z = f(Z);
  return [116 * Y - 16, 500 * (X - Y), 200 * (Y - Z)];
}

// CIEDE2000 (Sharma, Wu & Dalal 2005).
export function deltaE00([L1, a1, b1], [L2, a2, b2]) {
  const rad = Math.PI / 180, deg = 180 / Math.PI;
  const C1 = Math.hypot(a1, b1), C2 = Math.hypot(a2, b2), Cb = (C1 + C2) / 2;
  const G = 0.5 * (1 - Math.sqrt(Cb ** 7 / (Cb ** 7 + 25 ** 7)));
  const a1p = (1 + G) * a1, a2p = (1 + G) * a2;
  const C1p = Math.hypot(a1p, b1), C2p = Math.hypot(a2p, b2);
  const h = (a, b) => { if (a === 0 && b === 0) return 0; const t = Math.atan2(b, a) * deg; return t < 0 ? t + 360 : t; };
  const h1p = h(a1p, b1), h2p = h(a2p, b2);
  const dLp = L2 - L1, dCp = C2p - C1p;
  let dhp = 0;
  if (C1p * C2p !== 0) { dhp = h2p - h1p; if (dhp > 180) dhp -= 360; else if (dhp < -180) dhp += 360; }
  const dHp = 2 * Math.sqrt(C1p * C2p) * Math.sin((dhp / 2) * rad);
  const Lbp = (L1 + L2) / 2, Cbp = (C1p + C2p) / 2;
  let hbp = h1p + h2p;
  if (C1p * C2p !== 0) { hbp = Math.abs(h1p - h2p) > 180 ? (h1p + h2p + 360) / 2 : (h1p + h2p) / 2; if (hbp >= 360) hbp -= 360; }
  const T = 1 - 0.17 * Math.cos((hbp - 30) * rad) + 0.24 * Math.cos(2 * hbp * rad) + 0.32 * Math.cos((3 * hbp + 6) * rad) - 0.20 * Math.cos((4 * hbp - 63) * rad);
  const dTheta = 30 * Math.exp(-(((hbp - 275) / 25) ** 2));
  const Rc = 2 * Math.sqrt(Cbp ** 7 / (Cbp ** 7 + 25 ** 7));
  const Sl = 1 + (0.015 * (Lbp - 50) ** 2) / Math.sqrt(20 + (Lbp - 50) ** 2);
  const Sc = 1 + 0.045 * Cbp, Sh = 1 + 0.015 * Cbp * T;
  const Rt = -Math.sin(2 * dTheta * rad) * Rc;
  return Math.sqrt((dLp / Sl) ** 2 + (dCp / Sc) ** 2 + (dHp / Sh) ** 2 + Rt * (dCp / Sc) * (dHp / Sh));
}

const median = (xs) => { const s = [...xs].sort((a, b) => a - b); return s.length ? s[s.length >> 1] : NaN; };
// Lab → XYZ relative to the white point (each channel 0–1), and back.
const labToXyz = ([L, a, b]) => { const f = [(L + 16) / 116 + a / 500, (L + 16) / 116, (L + 16) / 116 - b / 200]; return f.map((t) => (t ** 3 > 216 / 24389 ? t ** 3 : (116 * t - 16) / (24389 / 27))); };
const xyzToLab = (xyz) => { const [x, y, z] = xyz.map((t) => (t > 216 / 24389 ? Math.cbrt(t) : (24389 / 27 * t + 16) / 116)); return [116 * y - 16, 500 * (x - y), 200 * (y - z)]; };
export const lightRatio = (productLab, renderedLab) => { const p = labToXyz(productLab), r = labToXyz(renderedLab); return r.map((v, i) => v / p[i]); };
const labMedian = (labs) => [0, 1, 2].map((k) => median(labs.map((l) => l[k])));

// Product shot on a plain light background: garment = pixels far from the corner background colour.
// v1 used one tolerance (ΔE00 > 12) and read near-white tees from 1–3 % of their pixels (error up to ΔE 14,
// analysis/results/instrument_v1_fixed_tol12.json). v2 lowers the tolerance until the garment covers ≥ 15 % of the frame.
export function productColour(rgba, w, h, { tols = [12, 6, 3], minShare = 0.15, step = 2 } = {}) {
  const px = (x, y) => { const i = (y * w + x) * 4; return [rgba[i], rgba[i + 1], rgba[i + 2]]; };
  const corners = [px(2, 2), px(w - 3, 2), px(2, h - 3), px(w - 3, h - 3)].map((c) => srgbToLab(...c));
  const bg = labMedian(corners);
  const all = [];
  for (let y = 0; y < h; y += step) for (let x = 0; x < w; x += step) { const lab = srgbToLab(...px(x, y)); all.push([lab, deltaE00(lab, bg)]); }
  let pick = null;
  for (const tol of tols) {
    const labs = all.filter(([, d]) => d > tol).map(([l]) => l);
    pick = { lab: labMedian(labs), pixels: labs.length, share: labs.length / all.length, tol };
    if (pick.share >= minShare) break;
  }
  return pick;
}

// v1 of the garment reading (kept for comparison; analysis/results/tryon_eval.json was measured with it).
// Garment = pixels that changed by more than ΔE00 18. On a light tee over a light top only the sleeves and the outline pass
// that bar, so v1 read the shaded edge of the garment instead of the garment, or fell back to a torso box.
// Try-on result vs the shopper photo it was made from (same pose, same size after resizing):
// garment = pixels that changed. If too little or too much changed, fall back to a torso box and say so.
export function garmentColourFromDiffV1(personRgba, resultRgba, w, h, { tol = 18, step = 2 } = {}) {
  const labs = [], torso = [];
  let n = 0;
  for (let y = 0; y < h; y += step) for (let x = 0; x < w; x += step) {
    n++;
    const i = (y * w + x) * 4;
    const a = srgbToLab(personRgba[i], personRgba[i + 1], personRgba[i + 2]);
    const b = srgbToLab(resultRgba[i], resultRgba[i + 1], resultRgba[i + 2]);
    if (deltaE00(a, b) > tol) labs.push(b);
    if (x > w * 0.33 && x < w * 0.67 && y > h * 0.25 && y < h * 0.5) torso.push(b);
  }
  const share = labs.length / n;
  if (share < 0.02 || share > 0.7) return { lab: labMedian(torso), share, method: 'torso-box' };
  return { lab: labMedian(labs), share, method: 'changed-pixels' };
}

// v2: the garment is the largest connected patch that changed at all, not the pixels that changed a lot.
// The bar for "changed" follows the photo: the side margins hold only background, so whatever moved there is generation and
// JPEG noise, and the bar sits above it. The rim of the patch is dropped because it mixes garment and background.
// The options were picked on composites of off-catalogue colours (analysis/06_dev_detection.mjs), never on the 18 try-ons.
export const DETECT = { minTol: 2, noiseMult: 1, erode: 3, keepParts: 0.25, minShare: 0.02, maxShare: 0.7 };
export function garmentRegion(personRgba, resultRgba, w, h, opt = {}) {
  const { minTol, noiseMult, erode, keepParts, minShare, maxShare } = { ...DETECT, ...opt };
  const N = w * h, labs = new Array(N), d = new Float32Array(N), margin = [];
  for (let i = 0; i < N; i++) {
    const k = i * 4, x = i % w;
    labs[i] = srgbToLab(resultRgba[k], resultRgba[k + 1], resultRgba[k + 2]);
    d[i] = deltaE00(srgbToLab(personRgba[k], personRgba[k + 1], personRgba[k + 2]), labs[i]);
    if (x < w * 0.08 || x >= w * 0.92) margin.push(d[i]);
  }
  margin.sort((a, b) => a - b);
  const noise = margin[Math.floor(margin.length * 0.95)] || 0, tol = Math.max(minTol, noiseMult * noise);
  const label = new Int32Array(N); const parts = []; let next = 0;
  for (let s = 0; s < N; s++) {
    if (label[s] || d[s] <= tol) continue;
    const q = [s]; label[s] = ++next;
    for (let n = 0; n < q.length; n++) {
      const i = q[n], x = i % w;
      for (const j of [x > 0 ? i - 1 : -1, x < w - 1 ? i + 1 : -1, i - w, i + w]) if (j >= 0 && j < N && !label[j] && d[j] > tol) { label[j] = next; q.push(j); }
    }
    parts.push(q);
  }
  // An open cardigan is two or three patches with the shopper's own top between them: keep every patch that is a fair
  // fraction of the largest one, otherwise the reading comes from one (often the shaded) side.
  const largest = parts.reduce((m, q) => Math.max(m, q.length), 0), best = parts.filter((q) => q.length >= keepParts * largest).flat();
  let region = best;
  for (let e = 0; e < erode; e++) {
    const inside = new Set(region);
    const inner = region.filter((i) => inside.has(i - 1) && inside.has(i + 1) && inside.has(i - w) && inside.has(i + w));
    if (inner.length < region.length * 0.3) break;            // thin patch: keep the rim rather than lose the garment
    region = inner;
  }
  const share = best.length / N;
  if (share < minShare || share > maxShare) {
    region = [];
    for (let i = 0; i < N; i++) { const x = i % w, y = (i / w) | 0; if (x > w * 0.33 && x < w * 0.67 && y > h * 0.25 && y < h * 0.5) region.push(i); }
    return { region, labs, share, tol, noise, method: 'torso-box' };
  }
  return { region, labs, share, tol, noise, method: 'changed-region' };
}
export function garmentColourFromDiff(personRgba, resultRgba, w, h, opt) {
  const { region, labs, share, tol, noise, method } = garmentRegion(personRgba, resultRgba, w, h, opt);
  return { lab: labMedian(region.map((i) => labs[i])), share, tol, noise, method };
}

// How the garment on the shopper compares in lightness with the product photo. dL is CIELAB L* on the body minus L* in the
// product photo; pct is the same change as reflected light (negative = darker). Cut-offs fixed before the 18 try-ons were
// re-read: under 3 L* counts as similar (the instrument itself is off by up to 1.9 ΔE00), 7 or more is a large step.
export const LIGHT_SIMILAR = 3, LIGHT_LARGE = 7;
export function brightnessShift(productLab, renderedLab) {
  const dL = renderedLab[0] - productLab[0], size = Math.abs(dL);
  const pct = Math.round((lightRatio(productLab, renderedLab)[1] - 1) * 100) + 0;   // + 0: no negative zero
  return { dL, pct, verdict: size < LIGHT_SIMILAR ? 'similar' : dL < 0 ? 'darker' : 'lighter', size: size < LIGHT_SIMILAR ? 'none' : size < LIGHT_LARGE ? 'slight' : 'large' };
}

// Lighting correction for light, near-neutral garments (ecru, oat, stone, white-ish), whose colours sit so close together that
// the light of the shopper's photo can move one onto another. The factors are the
// rendered / product XYZ ratios of ONE off-catalogue tee (Chalk) tried on by both demo models, geometric mean of the two
// (analysis/dev/dev_correction.json): mostly a loss of yellow, hardly any darkening. It corrects the READING only: the image the shopper sees is never altered.
export const LIGHT_NEUTRAL = { minL: 75, maxC: 15 };
export const LIGHT_FACTOR = [0.9902, 0.978, 1.0572];
export const isLightNeutral = ([L, a, b]) => L >= LIGHT_NEUTRAL.minL && Math.hypot(a, b) <= LIGHT_NEUTRAL.maxC;
export function correctedReading(productLab, renderedLab, factor = LIGHT_FACTOR) {
  if (!isLightNeutral(productLab)) return renderedLab;
  return xyzToLab(labToXyz(renderedLab).map((v, i) => v / factor[i]));
}

// Everything a result tile needs about one colour, as data (no wording).
export function tileReading(productLab, garment) {
  return { product: productLab, onBody: garment.lab, shift: deltaE00(productLab, garment.lab), brightness: brightnessShift(productLab, garment.lab),
    corrected: correctedReading(productLab, garment.lab), reliable: garment.method !== 'torso-box', method: garment.method };
}

// Thresholds fixed before any try-on was measured (hand-chosen, see README): below 5 the two colours
// read as the same on a phone screen; 5–10 is a subtle difference; 10+ is clearly different.
export const LOOK_ALIKE = 5, SUBTLE = 10;
export function pairVerdict(dE) { return dE < LOOK_ALIKE ? 'look-alike' : dE < SUBTLE ? 'subtle' : 'clear'; }

// Accuracy check for one bracket: did each rendered colour stay closest to its own product colour?
export function identityPreserved(productLabs, renderedLabs) {
  let ok = 0;
  renderedLabs.forEach((r, i) => {
    let best = -1, bestD = Infinity;
    productLabs.forEach((p, j) => { const d = deltaE00(r, p); if (d < bestD) { bestD = d; best = j; } });
    if (best === i) ok++;
  });
  return { ok, n: renderedLabs.length };
}
