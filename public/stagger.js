// Start jobs one after another, `gapMs` apart, instead of all at once. Each job's result is handed to onDone the moment it
// returns (a tile appears as soon as its colour is ready). The server's 12-starts-a-minute limiter still gates every start
// and every retry; this only keeps three starts from landing on it in the same instant.
export async function runStaggered(items, start, { gapMs = 0, sleep = (ms) => new Promise((r) => setTimeout(r, ms)), onDone = () => {} } = {}) {
  const jobs = items.map(async (item, i) => {
    if (i > 0 && gapMs > 0) await sleep(gapMs * i);
    let out;
    try { out = await start(item, i); } catch (e) { out = { status: 'failed', code: 'START_FAILED', message: e?.message || null }; }
    onDone(out, item, i);
    return out;
  });
  return Promise.all(jobs);
}

// Shopper-facing wording for a distance (no numbers).
export function plainWord(verdict) {
  return verdict === 'look-alike' ? 'look alike' : verdict === 'subtle' ? 'only slightly different' : 'clearly different';
}
