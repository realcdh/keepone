// KeepOne — cart-stage colour fitting room on the Clothsy AI try-on API.
// node server.mjs   (Node 18+, no dependencies). CLOTHSY_API_KEY in the environment or .env → live mode;
// set CLOTHSY_API_KEY= (empty) to force replay/off even when .env holds a key (screenshot scripts do this).
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { Clothsy, ClothsyError, idempotencyKey, shopperMessage } from './lib/clothsy.mjs';

const ROOT = path.dirname(fileURLToPath(import.meta.url));
const PORT = Number(process.env.PORT || 8787);
const RUNS = process.env.KEEPONE_RUNS || path.join(ROOT, 'runs');
const RESULTS = path.join(RUNS, 'results');
fs.mkdirSync(RESULTS, { recursive: true });
loadDotEnv();

const catalog = JSON.parse(fs.readFileSync(path.join(ROOT, 'catalog', 'catalog.json'), 'utf8'));
const variants = new Map();
for (const p of catalog.products) for (const v of p.variants) variants.set(v.id, { ...v, product: p });

const logPath = path.join(RUNS, 'tryon_log.jsonl');
const log = (rec) => fs.appendFileSync(logPath, JSON.stringify({ t: new Date().toISOString(), ...rec }) + '\n');
const api = process.env.CLOTHSY_API_KEY ? new Clothsy({ log }) : null;
const replay = readReplay();
const MODE = api ? 'live' : replay ? 'replay' : 'off';

const sessions = new Map();          // sid → { photoSha, bytes, imgId, imgExpires, demo }
const garmentIds = new Map();        // variantId → { id, expiresAt }

function loadDotEnv() {
  const f = path.join(ROOT, '.env');
  if (!fs.existsSync(f)) return;
  for (const line of fs.readFileSync(f, 'utf8').split('\n')) {
    const m = line.match(/^\s*([A-Z_]+)\s*=\s*(.*)\s*$/);
    if (m && !(m[1] in process.env)) process.env[m[1]] = m[2].replace(/^["']|["']$/g, '');
  }
}

function readReplay() {
  const f = path.join(ROOT, 'replay', 'manifest.json');
  return fs.existsSync(f) ? JSON.parse(fs.readFileSync(f, 'utf8')) : null;
}

const fresh = (x) => x && Date.parse(x.expiresAt) - Date.now() > 10 * 60 * 1000;

// One upload per shopper photo, reused for every colour. The in-flight promise is shared: the colours start
// together, and without it each of them uploaded the same photo (caught by test/server.test.mjs).
async function personImageId(s) {
  if (!s.imgP || !fresh(await s.imgP.catch(() => null))) s.imgP = api.upload(s.bytes, 'image/jpeg', 'shopper.jpg');
  return (await s.imgP).id;
}

async function garmentImageId(v) {
  let p = garmentIds.get(v.id);
  if (!p || !fresh(await p.catch(() => null))) {
    p = api.upload(fs.readFileSync(path.join(ROOT, v.image)), 'image/jpeg', `${v.id}.jpg`);
    garmentIds.set(v.id, p);
  }
  return (await p).id;
}

async function tryOnLive(s, v) {
  const idemKey = idempotencyKey(s.photoSha, v.id);
  const cached = path.join(RESULTS, idemKey + '.img');
  if (fs.existsSync(cached)) return { status: 'success', result: `/results/${idemKey}`, cached: true, ms: 0 };
  const [personId, garmentId] = await Promise.all([personImageId(s), garmentImageId(v)]);
  const r = await api.tryOn({ person: { imageId: personId }, garment: { imageId: garmentId },
    title: `${v.colour} ${v.product.title}`, idemKey });
  if (r.status !== 'success') return { status: 'failed', message: r.message || shopperMessage('FAILED'), ms: r.ms };
  log({ event: 'paid', variant: v.id, demo: s.demo || null, id: r.id, resultUrl: r.resultUrl, ms: r.ms });   // credit is spent: keep the URL so a failed download can be recovered
  let dl, lastErr;
  for (let i = 0; i < 3 && !dl; i++) { try { dl = await api.download(r.resultUrl); } catch (e) { lastErr = e; await new Promise((x) => setTimeout(x, 1000 * (i + 1))); } }   // download is free; retrying never re-spends
  if (!dl) throw lastErr;
  const { bytes, contentType } = dl;
  fs.writeFileSync(cached, bytes);                      // bytes as served → AI label kept
  fs.writeFileSync(cached + '.type', contentType);
  log({ event: 'saved', variant: v.id, demo: s.demo || null, idemKey, bytes: bytes.length, ms: r.ms, path: r.path, polls: r.polls });
  return { status: 'success', result: `/results/${idemKey}`, ms: r.ms, path: r.path };
}

// KEEPONE_REPLAY_PACE=0.1 waits 10 % of each recorded try-on time (screen recordings only; default 0 = instant).
const PACE = Number(process.env.KEEPONE_REPLAY_PACE || 0);
async function tryOnReplay(s, v) {
  const rec = replay.results.find((x) => x.person === s.demo && x.variant === v.id);
  if (!rec) return { status: 'failed', message: 'Replay mode only has recorded try-ons for the demo models.' };
  if (PACE > 0 && rec.ms) await new Promise((r) => setTimeout(r, rec.ms * PACE));
  return { status: 'success', result: '/' + rec.file, ms: rec.ms, recorded: rec.t };
}

// ---------- HTTP ----------
const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.mjs': 'text/javascript', '.css': 'text/css',
  '.json': 'application/json', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.png': 'image/png', '.svg': 'image/svg+xml' };

function send(res, code, body, type = 'application/json') {
  res.writeHead(code, { 'Content-Type': type, 'Cache-Control': 'no-store' });
  res.end(typeof body === 'string' || Buffer.isBuffer(body) ? body : JSON.stringify(body));
}

function readBody(req, limit = 6 * 1024 * 1024) {
  return new Promise((resolve, reject) => {
    const chunks = []; let n = 0;
    req.on('data', (c) => { n += c.length; if (n > limit) { reject(new ClothsyError(413, 'IMAGE_TOO_LARGE')); req.destroy(); } else chunks.push(c); });
    req.on('end', () => resolve(Buffer.concat(chunks)));
    req.on('error', reject);
  });
}

function serveFile(res, rel) {
  const safe = path.normalize(rel).replace(/^(\.\.[/\\])+/, '');
  for (const base of [path.join(ROOT, 'public'), ROOT]) {
    const f = path.join(base, safe);
    if (!f.startsWith(base) || /(^|[/\\])(\.env|lib|test|scripts|runs)([/\\]|$)/.test(path.relative(ROOT, f))) continue;
    if (fs.existsSync(f) && fs.statSync(f).isFile()) {
      res.writeHead(200, { 'Content-Type': TYPES[path.extname(f).toLowerCase()] || 'application/octet-stream' });
      return fs.createReadStream(f).pipe(res);
    }
  }
  send(res, 404, { error: 'not found' });
}

export const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, 'http://x');
  try {
    if (req.method === 'GET' && url.pathname === '/api/config') {
      let credits = null;
      if (api) { try { credits = (await api.account()).credits; } catch { credits = null; } }
      return send(res, 200, { mode: MODE, credits, demoPeople: catalog.demo_people, recorded: replay?.recorded || null });
    }
    if (req.method === 'GET' && url.pathname === '/api/catalog') return send(res, 200, catalog);
    if (req.method === 'POST' && url.pathname === '/api/session') {
      if (url.searchParams.get('consent') !== 'yes') throw new ClothsyError(403, 'CONSENT_REQUIRED');
      const demo = url.searchParams.get('demo');
      let bytes;
      if (demo) {
        const d = catalog.demo_people.find((p) => p.id === demo);
        if (!d) throw new ClothsyError(400, 'UNKNOWN_DEMO');
        bytes = fs.readFileSync(path.join(ROOT, d.image));
      } else {
        bytes = await readBody(req);
        if (!(bytes[0] === 0xff && bytes[1] === 0xd8) && !(bytes[0] === 0x89 && bytes[1] === 0x50)) throw new ClothsyError(400, 'UNSUPPORTED_IMAGE');
        if (bytes.length > 4 * 1024 * 1024) throw new ClothsyError(413, 'IMAGE_TOO_LARGE');
      }
      const sid = crypto.randomUUID();
      for (const [k, x] of sessions) if (Date.now() - x.created > 30 * 60 * 1000) sessions.delete(k);   // photos live 30 min at most
      sessions.set(sid, { bytes, demo, photoSha: crypto.createHash('sha256').update(bytes).digest('hex'), created: Date.now() });
      return send(res, 200, { session: sid, mode: MODE });
    }
    if (req.method === 'POST' && url.pathname === '/api/tryon') {
      const { session, variantId } = JSON.parse((await readBody(req, 10000)).toString() || '{}');
      const s = sessions.get(session); const v = variants.get(variantId);
      if (!s) throw new ClothsyError(400, 'INVALID_IMAGE_ID');
      if (!v) throw new ClothsyError(400, 'UNKNOWN_VARIANT');
      if (MODE === 'off') return send(res, 503, { status: 'failed', code: 'NO_KEY', message: 'Live try-on is not configured on this server (no CLOTHSY_API_KEY).' });
      const out = MODE === 'live' ? await tryOnLive(s, v) : await tryOnReplay(s, v);
      return send(res, 200, { variantId, ...out });
    }
    if (req.method === 'DELETE' && url.pathname === '/api/session') {
      sessions.delete(url.searchParams.get('session'));       // shopper photo is dropped from memory
      return send(res, 200, { ok: true });
    }
    if (req.method === 'GET' && url.pathname.startsWith('/results/')) {
      const id = url.pathname.slice(9).replace(/[^A-Za-z0-9_-]/g, '');
      const f = path.join(RESULTS, id + '.img');
      if (!fs.existsSync(f)) return send(res, 404, { error: 'expired' });
      const type = fs.existsSync(f + '.type') ? fs.readFileSync(f + '.type', 'utf8') : 'image/jpeg';
      return send(res, 200, fs.readFileSync(f), type);
    }
    if (req.method === 'GET') return serveFile(res, url.pathname === '/' ? 'index.html' : decodeURIComponent(url.pathname.slice(1)));
    send(res, 405, { error: 'method' });
  } catch (e) {
    const code = e.code || 'INTERNAL_ERROR';
    if (!(e instanceof ClothsyError)) console.error(e);
    log({ event: 'error', path: url.pathname, status: e.status || 500, code });
    send(res, e.status && e.status < 600 ? e.status : 500, { status: 'failed', code, message: shopperMessage(code) });
  }
});

if (process.argv[1] && fileURLToPath(import.meta.url) === path.resolve(process.argv[1])) {
  server.listen(PORT, () => console.log(`KeepOne on http://localhost:${PORT} — mode ${MODE}`));
}
