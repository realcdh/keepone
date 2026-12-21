// Tunes DETECT on the development set and sets the light-neutral correction from the two real Chalk try-ons. See 06_dev_detection.py.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import * as C from '../public/colour.js';
const tmp = process.argv[2], W = 240, H = 320, HERE = path.dirname(fileURLToPath(import.meta.url));
const jobs = JSON.parse(fs.readFileSync(tmp + '/jobs.json')), raw = (f) => new Uint8Array(fs.readFileSync(f));
const people = { model_a: raw(tmp + '/model_a.raw'), model_b: raw(tmp + '/model_b.raw') };
for (const j of jobs) j.px = raw(j.raw);
const med = (x) => { const s = [...x].sort((a, b) => a - b), n = s.length; return n % 2 ? s[n >> 1] : (s[n / 2 - 1] + s[n / 2]) / 2; };
const score = (read) => { const e = jobs.map((j) => { const g = read(j); return { person: j.person, colour: j.colour, err: C.deltaE00(g.lab, j.truth), method: g.method, share: +g.share.toFixed(3), cloth: +j.cloth_share.toFixed(3), tol: g.tol, noise: g.noise }; });
  return { median: med(e.map((x) => x.err)), max: Math.max(...e.map((x) => x.err)), fallbacks: e.filter((x) => x.method === 'torso-box').length, e }; };
const v1 = score((j) => C.garmentColourFromDiffV1(people[j.person], j.px, W, H));
if (process.argv[3] === '--open') {       // second step: only keepParts is chosen, every other option stays as frozen
  const parts = [1, 0.5, 0.25, 0.1].map((keepParts) => ({ keepParts, s: score((j) => C.garmentColourFromDiff(people[j.person], j.px, W, H, { keepParts })) }));
  const line = (o) => ({ median: +o.median.toFixed(2), max: +o.max.toFixed(2), fallbacks: o.fallbacks });
  const out = { set: `${jobs.length} recoloured composites worn open with one side in shade; none of the 18 evaluated try-ons`, v1: line(v1), keepParts: parts.map((p) => ({ keepParts: p.keepParts, ...line(p.s) })) };
  console.log(JSON.stringify(out, null, 1));
  fs.writeFileSync(path.join(HERE, 'dev', 'dev_detection_open.json'), JSON.stringify({ ...out, rows: parts.map((p) => ({ keepParts: p.keepParts, rows: p.s.e })) }, null, 1));
  process.exit(0);
}
const grid = [];
for (const minTol of [2, 3, 4, 6]) for (const noiseMult of [1, 1.5, 2, 3]) for (const erode of [0, 1, 2, 3])
  grid.push({ minTol, noiseMult, erode, s: score((j) => C.garmentColourFromDiff(people[j.person], j.px, W, H, { minTol, noiseMult, erode })) });
grid.sort((a, b) => a.s.max - b.s.max);                       // the worst case decides, the median breaks no ties here
const r = (o) => ({ median: +o.median.toFixed(2), max: +o.max.toFixed(2), fallbacks: o.fallbacks });
console.log('v1', r(v1)); for (const g of grid.slice(0, 8)) console.log(g.minTol, g.noiseMult, g.erode, r(g.s));
const best = grid[0], opt = { minTol: best.minTol, noiseMult: best.noiseMult, erode: best.erode };
for (const [a, b] of v1.e.map((x, i) => [x, best.s.e[i]])) console.log(a.person, a.colour.padEnd(9), 'v1', a.err.toFixed(1), a.method, '| v2', b.err.toFixed(1), b.method, b.share, 'cloth', b.cloth, 'tol', b.tol.toFixed(1), 'noise', b.noise.toFixed(1));
fs.writeFileSync(process.env.DEV_OUT || path.join(HERE, 'dev', 'dev_detection.json'), JSON.stringify({ set: '22 images: 2 real Chalk try-ons + 20 recoloured composites; none of the 18 evaluated try-ons', v1: { ...r(v1), rows: v1.e }, v2: { options: opt, ...r(best.s), rows: best.s.e }, grid: grid.map((g) => ({ minTol: g.minTol, noiseMult: g.noiseMult, erode: g.erode, ...r(g.s) })) }, null, 1));
