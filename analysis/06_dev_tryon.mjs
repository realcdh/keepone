// Two real development try-ons (2 credits, one per demo photo) of the off-catalogue Chalk tee. Never part of the 18.
// Also the only live use of the 1.5 s start gap so far: two starts, which says nothing about a success rate.
// Usage: node analysis/06_dev_tryon.mjs   (CLOTHSY_API_KEY in .env; refuses to overwrite an earlier run)
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { Clothsy, idempotencyKey } from '../lib/clothsy.mjs';
import { runStaggered } from '../public/stagger.js';
const HERE = path.dirname(fileURLToPath(import.meta.url)), ROOT = path.dirname(HERE), DEV = path.join(HERE, 'dev');
const OUT = path.join(DEV, 'dev_tryon.json');
if (fs.existsSync(OUT)) { console.error('dev run already recorded:', OUT); process.exit(1); }
const env = fs.readFileSync(path.join(ROOT, '.env'), 'utf8').match(/^\s*CLOTHSY_API_KEY\s*=\s*(.*)\s*$/m);
const api = new Clothsy({ apiKey: env[1].replace(/^["']|["']$/g, '') });
const before = (await api.account()).credits;
if (before < 2) { console.error('credits', before); process.exit(2); }
const garment = (await api.upload(fs.readFileSync(path.join(DEV, 'tee-chalk.jpg')), 'image/jpeg', 'tee-chalk.jpg')).id;
const people = [];
for (const p of ['model_a', 'model_b']) {
  const bytes = fs.readFileSync(path.join(ROOT, 'demo', 'people', p + '.jpg'));
  people.push({ p, sha: crypto.createHash('sha256').update(bytes).digest('hex'), id: (await api.upload(bytes)).id });
}
const t0 = Date.now();
const results = await runStaggered(people, async ({ p, sha, id }) => {
  const startedAt = Date.now() - t0;
  try {
    const r = await api.tryOn({ person: { imageId: id }, garment: { imageId: garment }, title: 'Chalk cotton t-shirt', idemKey: idempotencyKey(sha, 'dev-tee-chalk') });
    if (r.status !== 'success') return { person: p, startedAt, status: r.status, message: r.message };
    const { bytes } = await api.download(r.resultUrl);
    fs.writeFileSync(path.join(DEV, `${p}__tee-chalk.jpg`), bytes);
    return { person: p, startedAt, status: 'success', ms: r.ms, path: r.path, file: `analysis/dev/${p}__tee-chalk.jpg` };
  } catch (e) { return { person: p, startedAt, status: 'failed', code: e.code || e.name }; }
}, { gapMs: 1500 });
const after = (await api.account()).credits;
fs.writeFileSync(OUT, JSON.stringify({ recorded: new Date().toISOString(), gapMs: 1500, credits_before: before, credits_after: after, results }, null, 2));
console.log(fs.readFileSync(OUT, 'utf8'));
