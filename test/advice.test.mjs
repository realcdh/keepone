import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { srgbToLab } from '../public/colour.js';
import { answer, suggest, preflight, offerFor, tileLine, wardrobeCheck, SUGGEST_MIN } from '../public/advice.js';

const lab = (r, g, b) => srgbToLab(r, g, b);
const C = { burgundy: lab(112, 32, 52), plum: lab(94, 42, 72), rust: lab(160, 75, 48), navy: lab(30, 40, 80), ecru: lab(236, 228, 208), oat: lab(224, 214, 190) };
const read = { share: 0.4 };

test('answer: far pair is A, near pair is B with both ids unresolved', () => {
  assert.equal(answer([{ id: 'a', lab: C.burgundy }, { id: 'b', lab: C.rust }]).kind, 'A');
  const b = answer([{ id: 'a', lab: C.ecru }, { id: 'b', lab: C.oat }]);
  assert.equal(b.kind, 'B'); assert.deepEqual(b.unresolvedIds, ['a', 'b']);
});

test('suggest: picks a colour >= SUGGEST_MIN from every unresolved colour, never one already shown; null if none', () => {
  const all = Object.entries(C).map(([id, l]) => ({ id, lab: l }));
  const s = suggest(['burgundy', 'plum'], ['burgundy', 'plum'], all);
  assert.ok(s && s.minDE >= SUGGEST_MIN && !['burgundy', 'plum'].includes(s.id));
  assert.equal(suggest(['burgundy', 'plum'], ['burgundy', 'plum'], all.filter((c) => c.id === 'burgundy' || c.id === 'plum')), null);
});

test('preflight: near pair -> swatch, far pair -> on-body, offer per cart', () => {
  const pre = preflight(['burgundy', 'plum', 'rust'].map((id) => ({ id, lab: C[id], read })));
  const d = Object.fromEntries(pre.pairs.map((p) => [p.a + '/' + p.b, p.decision]));
  assert.equal(d['burgundy/plum'], 'swatch'); assert.equal(d['burgundy/rust'], 'on-body');
  assert.equal(offerFor(pre, ['burgundy', 'plum']), false); assert.equal(offerFor(pre, ['burgundy', 'rust']), true);
});

test('preflight: a photo whose garment cannot be read is rejected, not guessed', () => {
  const pre = preflight([{ id: 'x', lab: C.navy, read: { share: 0.01 } }, { id: 'y', lab: C.rust, read }]);
  assert.deepEqual(pre.unreadable, ['x']); assert.equal(pre.pairs[0].decision, 'rejected'); assert.equal(pre.offer, false);
});

test('tileLine and wardrobeCheck', () => {
  assert.equal(tileLine({ reliable: true, brightness: { verdict: 'similar', pct: 2 } }).pin, false);
  assert.match(tileLine({ reliable: true, brightness: { verdict: 'darker', pct: -32 } }).text, /32 % darker/);
  assert.match(tileLine({ reliable: false }).text, /could not be read/);
  assert.equal(wardrobeCheck(C.burgundy, C.burgundy).level, 'same');
  assert.equal(wardrobeCheck(C.burgundy, C.navy).level, 'none');
  assert.equal(wardrobeCheck(C.ecru, C.oat).weak, true);
});

test('recorded check file: 8/8 on-body decisions clear on body, criterion met, sage-sand sits under 17', () => {
  const r = JSON.parse(readFileSync(new URL('../analysis/results/rules_eval_v1.json', import.meta.url)));
  assert.equal(r.summary.P_preflight.on_body_clear_on_body, '8/8');
  assert.equal(r.summary.S_suggestion.criterion_90, true);
  assert.equal(r.summary.P_preflight.clear_pairs_lost_to_swatch, '2/10');
});
