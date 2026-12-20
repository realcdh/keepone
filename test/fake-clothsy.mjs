// Test double of the Clothsy API built from the public docs (Endpoints · Errors & limits). It returns a fixed
// placeholder image, never a try-on — it only checks that our client speaks the documented contract.
import http from 'node:http';

export function startFake({ syncPending = false, failFirstWith = null } = {}) {
  const seen = { uploads: 0, starts: 0, polls: 0, keys: [], bodies: [], auth: new Set() };
  const tryons = new Map();
  let failed = false;
  const png = Buffer.from('89504e470d0a1a0a0000000d4948445200000001000000010806000000' +
    '1f15c4890000000d49444154789c6360f8cfc0f01f0005000201a5f2f3a40000000049454e44ae426082', 'hex');
  const srv = http.createServer(async (req, res) => {
    const chunks = []; for await (const c of req) chunks.push(c);
    const body = Buffer.concat(chunks);
    seen.auth.add(req.headers.authorization);
    const json = (code, o, h = {}) => { res.writeHead(code, { 'Content-Type': 'application/json', ...h }); res.end(JSON.stringify(o)); };
    if (req.method === 'GET' && req.url.startsWith('/i/')) { res.writeHead(200, { 'Content-Type': 'image/png' }); return res.end(png); }   // public, no key
    if (req.headers.authorization !== 'Bearer clothsy_test_key') return json(401, { error: 'bad key', code: 'INVALID_API_KEY' });
    if (req.method === 'POST' && req.url === '/api/v1/images') {
      seen.uploads++;
      if (!/multipart\/form-data/.test(req.headers['content-type']) || !body.includes('name="file"')) return json(400, { error: 'no file', code: 'UNSUPPORTED_IMAGE' });
      return json(201, { id: `img_${seen.uploads}`, expiresAt: new Date(Date.now() + 864e5).toISOString() });
    }
    if (req.method === 'POST' && (req.url === '/api/v1/tryons' || req.url === '/api/v1/tryons/sync')) {
      const key = req.headers['idempotency-key'];
      if (!key || !/^[A-Za-z0-9_-]{8,128}$/.test(key)) return json(400, { error: 'key', code: 'MISSING_IDEMPOTENCY_KEY' });
      if (failFirstWith && !failed) { failed = true; return json(failFirstWith, { error: 'busy', code: 'RATE_LIMITED' }, { 'Retry-After': '0' }); }
      const b = JSON.parse(body.toString());
      seen.bodies.push(b); seen.keys.push(key);
      if (b.consent !== true) return json(403, { error: 'consent', code: 'CONSENT_REQUIRED' });
      if (tryons.has(key)) return json(200, tryons.get(key).done);
      seen.starts++;
      const id = `t_${seen.starts}`;
      const done = { id, status: 'success', resultUrl: `http://127.0.0.1:${srv.address().port}/i/${id}` };
      tryons.set(key, { done }); tryons.set(id, { done, left: 2 });
      if (syncPending || req.url === '/api/v1/tryons') return json(202, { id, status: 'pending', pollUrl: `/api/v1/tryons/${id}` });
      return json(200, done);
    }
    if (req.method === 'GET' && req.url.startsWith('/api/v1/tryons/')) {
      seen.polls++;
      const t = tryons.get(req.url.split('/').pop());
      if (!t) return json(404, { error: 'nf', code: 'NOT_FOUND' });
      if (t.left-- > 0) return json(200, { id: t.done.id, status: 'pending', resultUrl: null });
      return json(200, t.done);
    }
    if (req.method === 'GET' && req.url === '/api/v1/account') return json(200, { credits: 20 - seen.starts, scope: 'key' });
    if (req.method === 'GET' && req.url.startsWith('/i/')) { res.writeHead(200, { 'Content-Type': 'image/png' }); return res.end(png); }
    json(404, { error: 'nf', code: 'NOT_FOUND' });
  });
  return new Promise((r) => srv.listen(0, '127.0.0.1', () => r({ srv, seen, base: `http://127.0.0.1:${srv.address().port}` })));
}
