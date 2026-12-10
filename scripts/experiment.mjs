// E3 — real Clothsy try-ons for every colour of every demo product on both AI-generated demo models
// (2 × 9 = 18 credits), through our own server, so the run also exercises upload reuse, idempotency and the
// 12-a-minute limiter. Writes replay/manifest.json + replay/*.img (bytes as served, AI label intact) and
// runs/e3_latency.json. Needs CLOTHSY_API_KEY in .env. Usage: npm run experiment
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const { server } = await import('../server.mjs');
await new Promise((r) => server.listen(0, '127.0.0.1', r));
const base = `http://127.0.0.1:${server.address().port}`;
const cfg = await (await fetch(base + '/api/config')).json();
if (cfg.mode !== 'live') { console.error('Set CLOTHSY_API_KEY in proto/.env first (mode is', cfg.mode + ')'); process.exit(2); }
console.log('credits before', cfg.credits);
const cat = await (await fetch(base + '/api/catalog')).json();
fs.mkdirSync(path.join(ROOT, 'replay'), { recursive: true });
const results = [], t0 = Date.now();
for (const person of cat.demo_people) {
  const { session } = await (await fetch(`${base}/api/session?consent=yes&demo=${person.id}`, { method: 'POST' })).json();
  for (const p of cat.products) {
    const tb = Date.now();
    const outs = await Promise.all(p.variants.map((v) => fetch(base + '/api/tryon', { method: 'POST', body: JSON.stringify({ session, variantId: v.id }) }).then((r) => r.json())));
    const bracketMs = Date.now() - tb;
    for (const [i, o] of outs.entries()) {
      const v = p.variants[i];
      const rec = { person: person.id, product: p.id, variant: v.id, status: o.status, ms: o.ms ?? null, path: o.path || null, bracketMs, message: o.message || null, code: o.code || null };
      if (o.status === 'success') {
        const bytes = Buffer.from(await (await fetch(base + o.result)).arrayBuffer());
        rec.file = `replay/${person.id}__${v.id}${bytes[0] === 0x89 ? '.png' : '.jpg'}`;
        fs.writeFileSync(path.join(ROOT, rec.file), bytes);
      }
      results.push(rec); console.log(JSON.stringify(rec));
    }
  }
}
const after = await (await fetch(base + '/api/config')).json();
const ok = results.filter((r) => r.status === 'success' && r.ms > 0).map((r) => r.ms).sort((a, b) => a - b);
const q = (k) => ok.length ? ok[Math.min(ok.length - 1, Math.floor(k * ok.length))] : null;
const summary = { started: results.length, success: results.filter((r) => r.status === 'success').length, failed: results.filter((r) => r.status !== 'success').length,
  p50_ms: q(0.5), p95_ms: q(0.95), max_ms: ok.at(-1) ?? null, sync_path: results.filter((r) => r.path === 'sync').length, poll_path: results.filter((r) => r.path === 'poll').length,
  bracket_wall_ms: [...new Set(results.map((r) => r.person + r.product))].map((k) => results.find((r) => r.person + r.product === k).bracketMs),
  credits_before: cfg.credits, credits_after: after.credits, total_wall_ms: Date.now() - t0 };
const recorded = new Date().toISOString().slice(0, 10);
fs.writeFileSync(path.join(ROOT, 'replay', 'manifest.json'), JSON.stringify({ recorded, note: 'Real Clothsy AI try-on results recorded by scripts/experiment.mjs; served unchanged in replay mode.', results: results.filter((r) => r.file).map((r) => ({ ...r, t: recorded })), summary }, null, 2));
fs.writeFileSync(path.join(ROOT, 'runs', 'e3_latency.json'), JSON.stringify({ summary, results }, null, 2));
console.log(JSON.stringify(summary, null, 2));
server.closeAllConnections(); server.close();
