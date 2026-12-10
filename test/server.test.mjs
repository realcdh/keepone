// End-to-end through our HTTP server against the documented-contract test double (no real try-on).
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { startFake } from './fake-clothsy.mjs';

test('server: consent gate, one person upload reused across colours, results cached per key', async () => {
  const fake = await startFake();
  process.env.CLOTHSY_API_KEY = 'clothsy_test_key';
  process.env.CLOTHSY_BASE = fake.base;
  process.env.KEEPONE_RUNS = fs.mkdtempSync(path.join(os.tmpdir(), 'keepone-'));
  const { server } = await import('../server.mjs');
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${server.address().port}`;

  const noConsent = await fetch(`${base}/api/session?demo=model_a`, { method: 'POST' });
  assert.equal(noConsent.status, 403);
  assert.equal((await noConsent.json()).code, 'CONSENT_REQUIRED');

  const { session, mode } = await (await fetch(`${base}/api/session?consent=yes&demo=model_a`, { method: 'POST' })).json();
  assert.equal(mode, 'live');
  const ids = ['overshirt-sage', 'overshirt-sand', 'overshirt-navy'];
  const outs = await Promise.all(ids.map((variantId) => fetch(`${base}/api/tryon`, { method: 'POST', body: JSON.stringify({ session, variantId }) }).then((r) => r.json())));
  assert.ok(outs.every((o) => o.status === "success"), JSON.stringify(outs));
  assert.equal(fake.seen.starts, 3);
  assert.equal(fake.seen.uploads, 1 + 3, 'one shopper upload + one per garment');
  assert.ok(fake.seen.bodies.every((b) => b.personImageId === fake.seen.bodies[0].personImageId));
  assert.ok(fake.seen.bodies.every((b) => / Twill Overshirt$|Cotton twill overshirt$/.test(b.title)));

  const again = await (await fetch(`${base}/api/tryon`, { method: 'POST', body: JSON.stringify({ session, variantId: ids[0] }) })).json();
  assert.equal(again.cached, true); assert.equal(fake.seen.starts, 3, 'no second charge');

  const img = await fetch(base + outs[0].result);
  assert.equal(img.status, 200);
  const blocked = await fetch(`${base}/.env`);
  assert.equal(blocked.status, 404);
  const log = fs.readFileSync(path.join(process.env.KEEPONE_RUNS, 'tryon_log.jsonl'), 'utf8').trim().split('\n');
  assert.ok(log.some((l) => JSON.parse(l).event === 'tryon'));
  server.closeAllConnections(); server.close(); fake.srv.closeAllConnections(); fake.srv.close();
});
