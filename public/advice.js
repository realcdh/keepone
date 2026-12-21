// What the app says and offers once the colours are measured. Pure functions (no DOM), so the Node tests run them on the 18 recorded try-ons.
import { deltaE00, isLightNeutral, LOOK_ALIKE, SUBTLE, pairVerdict } from './colour.js';

// Product-photo ΔE00 at or above which a pair stayed clearly different on the body in the 18 recorded try-ons (4 of the 9 product pairs,
// on two models: 8 of 8). Set from those same pairs, so it is an in-sample line, not a validated one (analysis/results/rules_eval_v1.json).
export const SUGGEST_MIN = 17;
// A product photo is readable when the garment covers a fair part of the frame (colour.js productColour: at least 15 %).
export const READ_MIN_SHARE = 0.15, READ_MAX_SHARE = 0.9;
export const photoReadable = (read) => !!read && read.share >= READ_MIN_SHARE && read.share <= READ_MAX_SHARE;

const pairsOf = (xs) => xs.flatMap((a, i) => xs.slice(i + 1).map((b) => [a, b]));

// Answer for the colours in one cart, from the garment colours measured on the shopper's own photo.
// items: [{ id, lab }]. kind 'A' = every pair clearly different; 'B' = at least one pair the photo cannot separate.
export function answer(items) {
  const pairs = pairsOf(items).map(([a, b]) => { const dE = deltaE00(a.lab, b.lab); return { a: a.id, b: b.id, dE, verdict: pairVerdict(dE) }; });
  const unresolved = pairs.filter((p) => p.verdict !== 'clear');
  return { kind: unresolved.length ? 'B' : 'A', pairs, unresolved, unresolvedIds: [...new Set(unresolved.flatMap((p) => [p.a, p.b]))] };
}

// Another colour of the same product that is clearly different from every colour in the unresolved pair(s).
// all: [{ id, lab }] product-photo colours of every colour the store sells for this product.
export function suggest(unresolvedIds, bracketIds, all) {
  const labOf = new Map(all.map((c) => [c.id, c.lab]));
  const hits = all.filter((c) => !bracketIds.includes(c.id))
    .map((c) => ({ id: c.id, minDE: Math.min(...unresolvedIds.map((u) => deltaE00(c.lab, labOf.get(u)))) }))
    .filter((c) => c.minDE >= SUGGEST_MIN).sort((x, y) => y.minDE - x.minDE);
  return hits[0] || null;
}

// Store side. photos: [{ id, lab, read }] (product photo readings of one product).
// decision per pair: 'on-body' (offer the comparison on the shopper's photo), 'swatch' (swatches only), 'rejected' (a photo cannot be read).
export function preflight(photos) {
  const ok = (p) => photoReadable(p.read);
  const pairs = pairsOf(photos).map(([a, b]) => {
    const dE = deltaE00(a.lab, b.lab);
    return { a: a.id, b: b.id, dE, decision: !ok(a) || !ok(b) ? 'rejected' : dE >= SUGGEST_MIN ? 'on-body' : 'swatch' };
  });
  return { pairs, unreadable: photos.filter((p) => !ok(p)).map((p) => p.id), offer: pairs.some((p) => p.decision === 'on-body') };
}
// A shopper's cart (ids of the colours in it) → is the comparison on a photo of them offered?
export function offerFor(pre, ids) { return pre.pairs.some((p) => p.decision === 'on-body' && ids.includes(p.a) && ids.includes(p.b)); }

// What a tile says about the colour of the garment as it came out compared with the product photo.
export function tileLine(reading) {
  if (!reading.reliable) return { text: 'The colour could not be read on this image, so the swatch is the better guide.', pin: true };
  const { verdict, pct } = reading.brightness;
  if (verdict === 'similar') return { text: 'About as light as the product photo.', pin: false };
  return { text: `Looks ${Math.abs(pct)} % ${verdict} than the product photo.`, pin: true };
}

// Colour overlap with something the shopper already owns: reads the colour distance only, never whether it suits.
export function wardrobeCheck(ownLab, candLab) {
  const dE = deltaE00(ownLab, candLab);
  return { dE, level: dE < LOOK_ALIKE ? 'same' : dE < SUBTLE ? 'close' : 'none', weak: isLightNeutral(ownLab) || isLightNeutral(candLab) };
}
