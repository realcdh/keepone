import test from 'node:test';
import assert from 'node:assert/strict';
import { srgbToLab, deltaE00, garmentColourFromDiff, garmentColourFromDiffV1, garmentRegion, brightnessShift, correctedReading, isLightNeutral, lightRatio, tileReading, LIGHT_FACTOR } from '../public/colour.js';

// A 120×160 photo: grey wall, skin-coloured arms, a white top. The try-on paints a cream tee over top and sleeves.
const W = 120, H = 160;
function photo(paint) {
  const px = new Uint8ClampedArray(W * H * 4);
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    const n = ((x * 7 + y * 13) % 3) - 1, c = paint(x, y), i = (y * W + x) * 4;
    px[i] = c[0] + n; px[i + 1] = c[1] + n; px[i + 2] = c[2] + n; px[i + 3] = 255;
  }
  return px;
}
const box = (x, y, x0, x1, y0, y1) => x >= x0 && x < x1 && y >= y0 && y < y1;
const wall = [150, 146, 140], skin = [170, 105, 75], white = [240, 240, 243], cream = [226, 218, 200], shaded = [160, 150, 132];
const person = photo((x, y) => box(x, y, 40, 80, 40, 90) ? white : box(x, y, 30, 90, 40, 80) ? skin : wall);
const worn = photo((x, y) => box(x, y, 40, 80, 40, 90) ? cream : box(x, y, 30, 90, 40, 60) ? shaded : box(x, y, 30, 90, 40, 80) ? skin : wall);

test('garment reading: a light tee over a light top is read from its body, not from the shaded sleeves', () => {
  const truth = srgbToLab(...cream), v2 = garmentColourFromDiff(person, worn, W, H), v1 = garmentColourFromDiffV1(person, worn, W, H);
  assert.equal(v2.method, 'changed-region'); assert.ok(deltaE00(v2.lab, truth) < 1, `v2 ${deltaE00(v2.lab, truth)}`);
  assert.ok(deltaE00(v1.lab, truth) > 5, `v1 ${deltaE00(v1.lab, truth)}`);
});

test('garment reading: an open garment is read from both halves, not from the larger one', () => {
  const light = [150, 60, 50], dark = [70, 25, 22];
  const open = photo((x, y) => box(x, y, 20, 50, 40, 100) ? dark : box(x, y, 72, 100, 40, 100) ? light : box(x, y, 40, 80, 40, 90) ? white : box(x, y, 30, 90, 40, 80) ? skin : wall);
  const both = garmentRegion(person, open, W, H).region, one = garmentRegion(person, open, W, H, { keepParts: 1 }).region;
  const right = (r) => r.filter((i) => i % W >= 72).length;
  assert.ok(right(both) > 0.4 * both.length); assert.equal(right(one), 0);
});

test('garment reading: no visible change falls back to the torso box and is flagged as unreliable', () => {
  const g = garmentColourFromDiff(person, person, W, H);
  assert.equal(g.method, 'torso-box'); assert.equal(tileReading([90, 0, 5], g).reliable, false);
  assert.ok(garmentRegion(person, person, W, H).region.length > 0);
});

test('brightness shift: darker, similar, lighter, with size and reflected-light percentage', () => {
  assert.deepEqual(brightnessShift([60, 0, 0], [50, 0, 0]), { dL: -10, pct: -35, verdict: 'darker', size: 'large' });
  assert.equal(brightnessShift([60, 0, 0], [55, 0, 0]).size, 'slight');
  assert.equal(brightnessShift([60, 0, 0], [58, 0, 0]).verdict, 'similar');
  assert.ok(Object.is(brightnessShift([60, 0, 0], [59.999, 0, 0]).pct, 0));
  assert.equal(brightnessShift([60, 0, 0], [64, 0, 0]).verdict, 'lighter');
  assert.equal(brightnessShift([60, 0, 0], [57, 0, 0]).verdict, 'darker');      // exactly 3 is already a step
});

test('light-neutral correction: undoes its own factor, leaves other garments alone', () => {
  const ecru = [89, -0.6, 9.7], navy = [24, 3, -18];
  assert.ok(isLightNeutral(ecru)); assert.ok(!isLightNeutral(navy)); assert.ok(!isLightNeutral([74, 1.3, 16.7]));
  assert.deepEqual(correctedReading(navy, [20, 3, -17]), [20, 3, -17]);
  const same = correctedReading(ecru, [84, 1, 5], [1, 1, 1]); same.forEach((v, i) => assert.ok(Math.abs(v - [84, 1, 5][i]) < 1e-9));
  const fixed = correctedReading(ecru, [84, 1, 5]); lightRatio(fixed, [84, 1, 5]).forEach((v, i) => assert.ok(Math.abs(v - LIGHT_FACTOR[i]) < 1e-9));
});
