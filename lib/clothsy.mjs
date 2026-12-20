// Server-side client for the Clothsy AI try-on API (https://clothsyai.fabricvton.com/docs/api).
// The key is read from the environment and never leaves this process.
import crypto from 'node:crypto';
import { TokenBucket } from './ratelimit.mjs';

export const DEFAULT_BASE = 'https://api.clothsyai.fabricvton.com';

export class ClothsyError extends Error {
  constructor(status, code, message, retryAfter) {
    super(message || code || `HTTP ${status}`);
    this.status = status; this.code = code || `HTTP_${status}`; this.retryAfter = retryAfter;
  }
}

const RETRYABLE = new Set([429, 500, 502, 503]);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// One key per (photo, garment variant): a double click or a retry returns the original try-on and never
// charges twice (docs: Create try-on → Idempotency-Key).
export function idempotencyKey(photoSha, variantId) {
  return 'k1-' + crypto.createHash('sha256').update(`${photoSha}:${variantId}`).digest('hex').slice(0, 60);
}

export class Clothsy {
  constructor({ apiKey = process.env.CLOTHSY_API_KEY, base = process.env.CLOTHSY_BASE || DEFAULT_BASE,
    startsPerMinute = 12, fetchImpl = fetch, log = () => {}, pollMs = 2500, giveUpMs = 180000 } = {}) {
    if (!apiKey) throw new Error('CLOTHSY_API_KEY is not set');
    this.apiKey = apiKey; this.base = base.replace(/\/$/, ''); this.fetch = fetchImpl; this.log = log;
    this.pollMs = pollMs; this.giveUpMs = giveUpMs;
    this.starts = new TokenBucket(startsPerMinute, 60000);   // shared by POST /tryons and /tryons/sync
    this.uploads = new TokenBucket(30, 60000);
  }

  async #req(method, path, { body, headers = {}, timeoutMs = 30000 } = {}) {
    const ac = new AbortController();
    const t = setTimeout(() => ac.abort(), timeoutMs);
    try {
      const res = await this.fetch(this.base + path, {
        method, body, signal: ac.signal,
        headers: { Authorization: `Bearer ${this.apiKey}`, ...headers },
      });
      const text = await res.text();
      let json = null; try { json = text ? JSON.parse(text) : null; } catch { /* non-JSON */ }
      if (!res.ok) {
        throw new ClothsyError(res.status, json?.code, json?.error || json?.message || text.slice(0, 200),
          Number(res.headers.get('retry-after')) || undefined);
      }
      return { status: res.status, json };
    } finally { clearTimeout(t); }
  }

  // Retry 429/500/502/503 and network errors with the SAME idempotency key: 1 s, 2 s, 4 s (docs: Retrying safely).
  // `gate` (optional) runs before every retry, so a retried start or upload takes a token from the same limiter as the first one.
  async #withRetry(fn, attempts = 4, gate = null) {
    let wait = 1000;
    for (let i = 0; ; i++) {
      try { return await fn(); } catch (e) {
        const retry = e instanceof ClothsyError ? RETRYABLE.has(e.status) : (e.name === 'AbortError' || e.name === 'TypeError');
        if (!retry || i >= attempts - 1) throw e;
        await sleep(e.retryAfter ? e.retryAfter * 1000 : wait); wait *= 2;
        if (gate) await gate();
      }
    }
  }

  async account() { return (await this.#req('GET', '/api/v1/account')).json; }

  // POST /api/v1/images — multipart, one field 「file」. Returns { id: 'img_…', expiresAt }.
  async upload(bytes, contentType = 'image/jpeg', filename = 'photo.jpg') {
    await this.uploads.take();
    return this.#withRetry(async () => {
      const fd = new FormData();
      fd.append('file', new Blob([bytes], { type: contentType }), filename);
      return (await this.#req('POST', '/api/v1/images', { body: fd })).json;
    }, 4, () => this.uploads.take());
  }

  // Start with the sync endpoint (waits ~45 s); on 202 fall back to polling GET /tryons/{id}.
  // Returns { id, status, resultUrl, message, ms, path: 'sync'|'poll', polls }.
  async tryOn({ person, garment, title, idemKey }) {
    const body = { consent: true };
    if (person.imageId) body.personImageId = person.imageId; else body.personImageUrl = person.url;
    if (garment.imageId) body.garmentImageId = garment.imageId; else body.garmentImageUrl = garment.url;
    if (title) body.title = String(title).slice(0, 120);
    await this.starts.take();
    const t0 = Date.now();                       // latency counts from the actual request, not from our own limiter queue
    const first = await this.#withRetry(() => this.#req('POST', '/api/v1/tryons/sync', {
      body: JSON.stringify(body), timeoutMs: 75000,
      headers: { 'Content-Type': 'application/json', 'Idempotency-Key': idemKey },
    }), 4, () => this.starts.take());
    let j = first.json, polls = 0;
    this.log({ event: 'started', id: j.id, status: j.status, idemKey });
    const path = first.status === 202 ? 'poll' : 'sync';
    while (j.status === 'pending') {
      if (Date.now() - t0 > this.giveUpMs) throw new ClothsyError(504, 'TIMEOUT', 'Try-on took too long');
      await sleep(this.pollMs); polls++;
      j = (await this.#withRetry(() => this.#req('GET', `/api/v1/tryons/${encodeURIComponent(j.id)}`))).json;
    }
    const out = { id: j.id, status: j.status, resultUrl: j.resultUrl || null, message: j.message || null,
      ms: Date.now() - t0, path, polls };
    this.log({ event: 'tryon', ...out, idemKey });
    return out;
  }

  // Download the result bytes exactly as served, so the AI content label in the metadata survives (docs: AI content label).
  async download(url) {
    const res = await this.fetch(url);
    if (!res.ok) throw new ClothsyError(res.status, 'RESULT_DOWNLOAD_FAILED', `result ${res.status}`);
    return { bytes: Buffer.from(await res.arrayBuffer()), contentType: res.headers.get('content-type') || 'image/jpeg' };
  }
}

// Error code → sentence a shopper can act on (docs: Errors & limits).
export const SHOPPER_MESSAGES = {
  PERSON_PHOTO_REJECTED: 'We need a clear photo of just you — one adult, facing the camera, ideally full-length.',
  IMAGE_REJECTED: "That photo can't be used for a try-on. Please try a different one.",
  GARMENT_REJECTED: "This colour isn't available for virtual try-on, so we left it out of the comparison.",
  CONSENT_REQUIRED: 'Please tick the consent box first.',
  IMAGE_TOO_LARGE: 'That photo is over 4 MB. We resize photos automatically — please try again.',
  UNSUPPORTED_IMAGE: 'Please use a JPEG or PNG photo.',
  INVALID_IMAGE_ID: 'Your photo expired after 24 hours. Please add it again.',
  INSUFFICIENT_CREDITS: 'Try-on is paused for this store right now. Your cart is unchanged.',
  RATE_LIMITED: 'Too many try-ons were running at once, so this colour did not start. It costs nothing — please try it again.',
  TIMEOUT: 'This one is taking too long. Please try again in a minute.',
  UNAVAILABLE: 'Try-on is briefly unavailable. Please try again shortly.',
  START_FAILED: "This colour could not be started, so no try-on was made. It costs nothing — please try it again.",
};
export const shopperMessage = (code) => SHOPPER_MESSAGES[code] || 'Something went wrong with this try-on. Your cart is unchanged.';
