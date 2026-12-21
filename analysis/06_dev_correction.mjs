// Light-neutral correction factors from the two real Chalk-tee try-ons only. Usage: node analysis/06_dev_correction.mjs <temp folder printed by 06_dev_detection.py>
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import * as C from '../public/colour.js';
const tmp = process.argv[2], HERE = path.dirname(fileURLToPath(import.meta.url)), raw = (f) => new Uint8Array(fs.readFileSync(`${tmp}/${f}.raw`));
const product = C.productColour(raw('tee-chalk'), 240, 320).lab, out = { garment: 'tee-chalk (#E2DCD0, off catalogue)', product, rows: [] };
for (const m of ['model_a', 'model_b']) {
  const g = C.garmentColourFromDiff(raw(m), raw(m + '__chalk'), 240, 320);
  out.rows.push({ person: m, rendered: g.lab, method: g.method, share: g.share, ratio: C.lightRatio(product, g.lab), brightness: C.brightnessShift(product, g.lab) });
}
out.factor = [0, 1, 2].map((k) => +Math.sqrt(out.rows[0].ratio[k] * out.rows[1].ratio[k]).toFixed(4));
fs.writeFileSync(path.join(HERE, 'dev', 'dev_correction.json'), JSON.stringify(out, null, 1));
console.log(JSON.stringify(out, null, 1));
