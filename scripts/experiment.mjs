// E3 — real Clothsy try-ons for every colour of every demo product on both AI-generated demo models
// (2 × 9 = 18 credits of the account's 20), through our own server, so the run also exercises upload reuse,
// idempotency and the 12-a-minute limiter. Writes replay/manifest.json + replay/*.img (bytes as served, AI label
// intact) and runs/e3_latency.json after EVERY bracket, so a partial run is still reportable.
// Budget guard: never more than MAX_CALLS (18) try-on requests, stop when the account would drop below the
// reserve, stop on INSUFFICIENT_CREDITS / auth errors. No retry loop at this level; one request per variant.
// Needs CLOTHSY_API_KEY in .env. Usage: npm run experiment
// Dry run: node scripts/dry_run.mjs (local test double, writes to a temp dir, spends nothing).
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const OUT = process.env.EXPERIMENT_OUT || ROOT;          // dry run redirects the outputs
const MAX_CALLS = 18;
const { server } = await import('../server.mjs');
await new Promise((r) => server.listen(0, '127.0.0.1', r));
const base = `http://127.0.0.1:${server.address().port}`;
const cfg = await (await fetch(base + '/api/config')).json();
if (cfg.mode !== 'live') { console.error('Set CLOTHSY_API_KEY in proto/.env first (mode is', cfg.mode + ')'); process.exit(2); }
if (!Number.isFinite(cfg.credits)) { console.error('Could not read the credit balance (GET /account failed) — not spending blind.'); process.exit(2); }
if (cfg.credits < 1) { console.error('No credits.'); process.exit(2); }
console.log('credits before', cfg.credits, '— call cap', MAX_CALLS);
const cat = await (await fetch(base + '/api/catalog')).json();
fs.mkdirSync(path.join(OUT, 'replay'), { recursive: true });
fs.mkdirSync(path.join(OUT, 'runs'), { recursive: true });
// RESUME=1: keep the earlier successes (runs/e3_latency.json), redo ONLY the variants that failed, one request at a
// time (the first pass drew Clothsy 429/502s from three parallel starts). Failed tries were not charged
// (credits dropped by exactly the success count), so the 18-credit cap is counted as successes + new launches.
const RESUME = process.env.RESUME === '1';
const prev = RESUME ? JSON.parse(fs.readFileSync(path.join(OUT, 'runs', 'e3_latency.json'), 'utf8')).results : [];
const results = prev.filter((r) => r.status === 'success' && r.file), t0 = Date.now();
const done = new Set(results.map((r) => r.variant + '|' + r.person));
let launched = results.length, stop = null, creditsNow = cfg.credits;
const recorded = new Date().toISOString().slice(0, 10);

function persist(final) {
  const ok = results.filter((r) => r.status === 'success' && r.ms > 0).map((r) => r.ms).sort((a, b) => a - b);
  const q = (k) => ok.length ? ok[Math.min(ok.length - 1, Math.floor(k * ok.length))] : null;
  const summary = { complete: !!final, stopped: stop, started: results.length, launched, success: results.filter((r) => r.status === 'success').length,
    failed: results.filter((r) => r.status !== 'success').length,
    p50_ms: q(0.5), p95_ms: q(0.95), max_ms: ok.at(-1) ?? null, sync_path: results.filter((r) => r.path === 'sync').length, poll_path: results.filter((r) => r.path === 'poll').length,
    bracket_wall_ms: [...new Set(results.map((r) => r.person + r.product))].map((k) => results.find((r) => r.person + r.product === k).bracketMs),
    credits_before: cfg.credits, credits_after: creditsNow, total_wall_ms: Date.now() - t0 };
  fs.writeFileSync(path.join(OUT, 'replay', 'manifest.json'), JSON.stringify({ recorded, note: 'Real Clothsy AI try-on results recorded by scripts/experiment.mjs; served unchanged in replay mode.', results: results.filter((r) => r.file).map((r) => ({ ...r, t: recorded })), summary }, null, 2));
  fs.writeFileSync(path.join(OUT, 'runs', 'e3_latency.json'), JSON.stringify({ summary, results }, null, 2));
  return summary;
}

outer:
for (const person of cat.demo_people) {
  const { session } = await (await fetch(`${base}/api/session?consent=yes&demo=${person.id}`, { method: 'POST' })).json();
  for (const p of cat.products) {
    const todo = p.variants.filter((v) => !done.has(v.id + '|' + person.id));
    if (!todo.length) continue;
    const n = todo.length;
    if (launched + n > MAX_CALLS) { stop = `call cap ${MAX_CALLS}`; break outer; }
    const cur = (await (await fetch(base + '/api/config')).json()).credits;
    if (Number.isFinite(cur)) creditsNow = cur;
    if (creditsNow < n) { stop = `credits ${creditsNow} < ${n}`; break outer; }
    const tb = Date.now();
    launched += n;
    const one = (v) => fetch(base + '/api/tryon', { method: 'POST', body: JSON.stringify({ session, variantId: v.id }) }).then((r) => r.json()).catch((e) => ({ status: 'failed', code: 'CLIENT_ERROR', message: String(e.message).slice(0, 100) }));
    const outs = [];
    if (RESUME) for (const v of todo) outs.push(await one(v)); else outs.push(...await Promise.all(todo.map(one)));
    const bracketMs = Date.now() - tb;
    for (const [i, o] of outs.entries()) {
      const v = todo[i];
      const rec = { person: person.id, product: p.id, variant: v.id, status: o.status, ms: o.ms ?? null, path: o.path || null, bracketMs, message: o.message || null, code: o.code || null };
      if (o.status === 'success') {
        try {
          const bytes = Buffer.from(await (await fetch(base + o.result)).arrayBuffer());
          rec.file = `replay/${person.id}__${v.id}${bytes[0] === 0x89 ? '.png' : '.jpg'}`;
          fs.writeFileSync(path.join(OUT, rec.file), bytes);
        } catch (e) { rec.status = 'failed'; rec.code = 'SAVE_FAILED'; }
      }
      results.push(rec); console.log(JSON.stringify(rec));
      if (['INSUFFICIENT_CREDITS', 'INVALID_API_KEY', 'UNAUTHORIZED'].includes(rec.code) || rec.code === 'HTTP_401' || rec.code === 'HTTP_402') stop = stop || `fatal ${rec.code}`;
    }
    persist(false);                                       // partial results on disk after every bracket
    if (stop) break outer;
  }
}
const after = await (await fetch(base + '/api/config')).json();
if (Number.isFinite(after.credits)) creditsNow = after.credits;
const summary = persist(true);
console.log(JSON.stringify(summary, null, 2));
server.closeAllConnections(); server.close();
