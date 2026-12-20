// Dry run of scripts/experiment.mjs against the local test double: no network, no key, no credits.
// Outputs go to a temp dir (EXPERIMENT_OUT); the repo's replay/ and runs/ stay untouched.
import fs from 'node:fs'; import os from 'node:os'; import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { startFake } from '../test/fake-clothsy.mjs';
const ROOT = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const out = fs.mkdtempSync(path.join(os.tmpdir(), 'keepone-dry-'));
if (process.env.DRY_SEED) fs.cpSync(process.env.DRY_SEED, out, { recursive: true });   // seed with an earlier partial run to test RESUME
const fake = await startFake();
const r = await new Promise((res) => { let so = '', se = ''; const c = spawn('node', [path.join(ROOT, 'scripts', 'experiment.mjs')], { env: { ...process.env, CLOTHSY_API_KEY: 'clothsy_test_key', CLOTHSY_BASE: fake.base, EXPERIMENT_OUT: out, KEEPONE_RUNS: path.join(out, 'srvruns') } }); c.stdout.on('data', (d) => so += d); c.stderr.on('data', (d) => se += d); c.on('close', () => res({ stdout: so, stderr: se })); });
console.log(r.stdout.split('\n').slice(-22).join('\n'), r.stderr);
console.log('fake saw starts', fake.seen.starts, 'uploads', fake.seen.uploads, 'out', out, fs.readdirSync(path.join(out, 'replay')).length, 'replay files');
fake.srv.closeAllConnections(); fake.srv.close();
const want = Number(process.env.DRY_EXPECT_STARTS || 18);
if (fake.seen.starts !== want) { console.error('DRY RUN FAILED: expected ' + want + ' starts'); process.exit(1); }
