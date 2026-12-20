import test from 'node:test';
import assert from 'node:assert/strict';
import { Clothsy, ClothsyError, idempotencyKey, shopperMessage } from '../lib/clothsy.mjs';
import { TokenBucket } from '../lib/ratelimit.mjs';
import { findBrackets, keepOne } from '../public/bracket.js';
import { srgbToLab, deltaE00, pairVerdict, identityPreserved } from '../public/colour.js';
import { startFake } from './fake-clothsy.mjs';

const KEY = 'clothsy_test_key';

test('idempotency key is stable, distinct per variant, within the documented 8–128 [A-Za-z0-9_-]', () => {
  const a = idempotencyKey('abc', 'tee-oat'), b = idempotencyKey('abc', 'tee-oat'), c = idempotencyKey('abc', 'tee-ecru');
  assert.equal(a, b); assert.notEqual(a, c);
  assert.match(a, /^[A-Za-z0-9_-]{8,128}$/);
});

test('token bucket: 13th start in a minute waits for the window', async () => {
  let now = 0; const waits = [];
  const tb = new TokenBucket(12, 60000, () => now, async (ms) => { waits.push(ms); now += ms; });
  for (let i = 0; i < 12; i++) await tb.take();
  assert.equal(waits.length, 0);
  await tb.take();
  assert.equal(waits.length, 1); assert.ok(waits[0] >= 60000);
});

test('CIEDE2000 matches Sharma et al. (2005) test pairs', () => {
  const pairs = [[[50, 2.6772, -79.7751], [50, 0, -82.7485], 2.0425], [[50, 0, 0], [50, -1, 2], 2.3669],
    [[50, 2.5, 0], [73, 25, -18], 27.1492]];
  for (const [a, b, want] of pairs) assert.ok(Math.abs(deltaE00(a, b) - want) < 1e-3, `${deltaE00(a, b)} vs ${want}`);
  const w = srgbToLab(255, 255, 255); assert.ok(Math.abs(w[0] - 100) < 0.01 && Math.abs(w[1]) < 0.01);
  assert.equal(pairVerdict(3), 'look-alike'); assert.equal(pairVerdict(7), 'subtle'); assert.equal(pairVerdict(20), 'clear');
  assert.deepEqual(identityPreserved([[30, 0, 0], [70, 0, 0]], [[32, 1, 0], [68, 0, 1]]), { ok: 2, n: 2 });
  assert.deepEqual(identityPreserved([[30, 0, 0], [70, 0, 0]], [[68, 0, 1], [32, 1, 0]]), { ok: 0, n: 2 });
});

const catalog = { products: [
  { id: 'tee', variants: [{ id: 'tee-ecru', colour: 'Ecru' }, { id: 'tee-oat', colour: 'Oat' }] },
  { id: 'cardigan', variants: [{ id: 'cardigan-rust', colour: 'Rust' }] }] };

test('colour bracket found, size bracket reported separately, keepOne leaves one colour', () => {
  const cart = [{ variantId: 'tee-ecru', size: 'M' }, { variantId: 'tee-oat', size: 'M' }, { variantId: 'cardigan-rust', size: 'S' }, { variantId: 'cardigan-rust', size: 'M' }];
  const b = findBrackets(cart, catalog);
  assert.equal(b.colour.length, 1); assert.equal(b.colour[0].variants.length, 2);
  assert.equal(b.size.length, 1); assert.equal(b.size[0].product.id, 'cardigan');
  const after = keepOne(cart, catalog, 'tee', 'tee-oat');
  assert.deepEqual(after.map((l) => l.variantId), ['tee-oat', 'cardigan-rust', 'cardigan-rust']);
});

test('client: upload once, sync success, documented body and headers', async () => {
  const { srv, seen, base } = await startFake();
  const c = new Clothsy({ apiKey: KEY, base, pollMs: 5 });
  const up = await c.upload(Buffer.from([0xff, 0xd8, 0xff]), 'image/jpeg');
  assert.match(up.id, /^img_/);
  const r = await c.tryOn({ person: { imageId: up.id }, garment: { imageId: 'img_g' }, title: 'Oat Heavy Tee', idemKey: idempotencyKey('p', 'tee-oat') });
  assert.equal(r.status, 'success'); assert.equal(r.path, 'sync');
  assert.deepEqual(seen.bodies[0], { consent: true, personImageId: up.id, garmentImageId: 'img_g', title: 'Oat Heavy Tee' });
  assert.deepEqual([...seen.auth], ['Bearer ' + KEY]);
  srv.close();
});

test('client: sync 202 falls back to polling GET /tryons/{id}', async () => {
  const { srv, seen, base } = await startFake({ syncPending: true });
  const c = new Clothsy({ apiKey: KEY, base, pollMs: 5 });
  const r = await c.tryOn({ person: { url: 'https://x/p.jpg' }, garment: { url: 'https://x/g.jpg' }, idemKey: 'k1-abcdefgh' });
  assert.equal(r.status, 'success'); assert.equal(r.path, 'poll'); assert.equal(r.polls, 3); assert.equal(seen.polls, 3);
  srv.close();
});

test('client: 429 is retried with the same Idempotency-Key and charged once', async () => {
  const { srv, seen, base } = await startFake({ failFirstWith: 429 });
  const c = new Clothsy({ apiKey: KEY, base, pollMs: 5 });
  const r = await c.tryOn({ person: { imageId: 'img_1' }, garment: { imageId: 'img_2' }, idemKey: 'k1-samekey123' });
  assert.equal(r.status, 'success'); assert.equal(seen.starts, 1);
  // same key again → the earlier try-on comes back, no new start
  await c.tryOn({ person: { imageId: 'img_1' }, garment: { imageId: 'img_2' }, idemKey: 'k1-samekey123' });
  assert.equal(seen.starts, 1);
  srv.close();
});

test('client: a retried start takes a second token from the 12-a-minute limiter', async () => {
  const { srv, seen, base } = await startFake({ failFirstWith: 429 });
  const c = new Clothsy({ apiKey: KEY, base, pollMs: 5 });
  const r = await c.tryOn({ person: { imageId: 'img_1' }, garment: { imageId: 'img_2' }, idemKey: 'k1-limiter123' });
  assert.equal(r.status, 'success'); assert.equal(seen.starts, 1, 'one credit');
  assert.equal(c.starts.queued(), 2, 'first attempt + retry both counted');
  srv.close();
});

test('client: with the limiter full, a retry waits for the window instead of bursting', async () => {
  const { srv, base } = await startFake({ failFirstWith: 429 });
  const c = new Clothsy({ apiKey: KEY, base, pollMs: 5 });
  let now = 0; const waits = [];
  c.starts = new TokenBucket(1, 60000, () => now, async (ms) => { waits.push(ms); now += ms; });
  await c.tryOn({ person: { imageId: 'img_1' }, garment: { imageId: 'img_2' }, idemKey: 'k1-limiter456' });
  assert.equal(waits.length, 1, 'the retry had to wait for the window'); assert.ok(waits[0] >= 60000 - 1);
  srv.close();
});

test('client: 401 is not retried and maps to an error code', async () => {
  const { srv, base } = await startFake();
  const c = new Clothsy({ apiKey: 'wrong', base });
  await assert.rejects(() => c.account(), (e) => e instanceof ClothsyError && e.code === 'INVALID_API_KEY');
  assert.match(shopperMessage('PERSON_PHOTO_REJECTED'), /one adult/);
  srv.close();
});

test('E3 evaluation file: product-side deltas are numbers and match the re-check (no NaN from the colour/name clash)', async () => {
  const fs = await import('node:fs');
  const src = fs.readFileSync(new URL('../analysis/04_tryon_eval.py', import.meta.url), 'utf8');
  assert.ok(!/product=r\['product'\]/.test(src), 'product name must not overwrite the product colour');
  const d = JSON.parse(fs.readFileSync(new URL('../analysis/results/tryon_eval.json', import.meta.url), 'utf8'));
  const pairs = d.brackets.flatMap((b) => b.pairs);
  assert.ok(pairs.every((p) => Number.isFinite(p.product) && Number.isFinite(p.rendered)), 'NaN in pairs');
  assert.equal(d.summary.identity_preserved, '14/18');
  assert.equal(d.summary.verdict_agree_rendered_vs_product, 12);
  assert.equal(d.summary.clear_pairs_still_clear, '10/12');
  assert.equal(d.summary.median_shift_dE.toFixed(1), '5.0');
});

import { runStaggered, plainWord } from '../public/stagger.js';

test('runStaggered: starts are spaced, never 3 at once, each result surfaces when it returns', async () => {
  let now = 0; const starts = [], done = [];
  const sleep = (ms) => new Promise((r) => { const at = now + ms; setImmediate(() => { now = Math.max(now, at); r(); }); });
  const items = ['a', 'b', 'c'];
  await runStaggered(items, async (x) => { starts.push([x, now]); return { status: 'success', x }; }, { gapMs: 1500, sleep, onDone: (o, x) => done.push(x) });
  assert.deepEqual(starts.map((s) => s[0]), ['a', 'b', 'c']);
  assert.equal(starts[0][1], 0); assert.ok(starts[1][1] >= 1500 && starts[2][1] >= 3000);
  assert.equal(new Set(starts.map((s) => s[1])).size, 3, 'no two starts at the same instant');
  assert.deepEqual(done, ['a', 'b', 'c']);
});

test('runStaggered: a fast later job is shown before a slow earlier one; a throw becomes START_FAILED', async () => {
  const done = [];
  const res = await runStaggered(['slow', 'fast', 'boom'], async (x) => {
    if (x === 'boom') throw new Error('net');
    await new Promise((r) => setTimeout(r, x === 'slow' ? 60 : 1)); return { status: 'success' };
  }, { gapMs: 5, sleep: (ms) => new Promise((r) => setTimeout(r, ms)), onDone: (o, x) => done.push(x) });
  assert.ok(done.indexOf('fast') < done.indexOf('slow'));
  assert.equal(res[2].code, 'START_FAILED');
  assert.match(shopperMessage('START_FAILED'), /could not be started/);
});

test('plainWord gives shopper words, no numbers', () => {
  assert.equal(plainWord('look-alike'), 'look alike'); assert.equal(plainWord('clear'), 'clearly different');
  assert.doesNotMatch(plainWord('subtle'), /\d/);
});

import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
test('public/app.js parses as a module (no duplicate declarations)', () => {
  execFileSync(process.execPath, ['--check', fileURLToPath(new URL('../public/app.js', import.meta.url))], { stdio: 'pipe' });
});
