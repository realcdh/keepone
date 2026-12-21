#!/usr/bin/env python3
"""Re-reading of the SAME 18 recorded try-ons (2026-12-20) with colour.js v2. No new API call: the images are the ones in replay/.

Protocol, written and committed on 2026-12-21 before this script was run once:
  · Frozen beforehand on development images only (analysis/dev/, none of the 18): the garment-detection options (DETECT), the
    light-neutral correction factors (LIGHT_FACTOR, from two try-ons of an off-catalogue Chalk tee), the lightness cut-offs.
  · Known beforehand: the v1 readings of these 18 images (14/18, tees 2/6). They are why v2 exists, so this is a re-analysis with a
    better instrument, not a fresh test. The development tee was tried on by the same two demo models.
  · Bar unchanged: identity in ≥ 90 % of results (17 of 18) AND every pair the product photos call clear still clear on the body.
  · Primary A: v2 detection, no correction. Primary B: the same readings with the light-neutral correction.
    Pair verdicts always use the uncorrected reading, because that is what the shopper sees.
  · Secondary, reported whatever they show: S1 the factor taken from the OTHER model's photo; S2 the factor from the same photo.
Second reading, added after the first (results/tryon_eval_v2.json, kept): the per-image shares showed that v2 read the open
cardigans from one half only (share 0.046 against 0.099), so their lightness shift was the shift of the shaded side. keepParts
was then chosen on new development composites of open garments (analysis/dev/dev_detection_open.json) and frozen; the factors
came out identical. The second reading is results/tryon_eval_v2b.json. Both are reported. The second was run after the first
had been seen, for that stated defect only; no other option changed.
Refuses to overwrite its result. Usage: python3 analysis/07_tryon_eval_v2.py [output.json]"""
import json, os, socket, statistics, subprocess, sys, time
from playwright.sync_api import sync_playwright
HERE = os.path.dirname(os.path.abspath(__file__)); PROTO = os.path.dirname(HERE)
OUT = sys.argv[1] if len(sys.argv) > 1 else os.path.join(HERE, 'results', 'tryon_eval_v2.json')
if os.path.exists(OUT): sys.exit(f'{OUT} exists; not overwriting')
MANIFEST = os.environ.get('MANIFEST', 'replay/manifest.json')
READ = '''async ([person, result, product, factors]) => {
  const C = await import('/colour.js');
  const px = async (src) => { const i = new Image(); i.src = src; await i.decode(); const c = new OffscreenCanvas(240, 320), g = c.getContext('2d'); g.drawImage(i, 0, 0, 240, 320); return g.getImageData(0, 0, 240, 320).data; };
  const a = await px(person), b = await px(result), p = C.productColour(await px(product), 240, 320).lab, g = C.garmentColourFromDiff(a, b, 240, 320);
  const o = C.garmentColourFromDiffV1(a, b, 240, 320);
  return { method: g.method, share: g.share, tol: g.tol, noise: g.noise, ...C.tileReading(p, g), v1: { lab: o.lab, method: o.method },
    s1: C.correctedReading(p, g.lab, factors.other), s2: C.correctedReading(p, g.lab, factors.same) };
}'''
CART = '''(ms) => import('/colour.js').then((C) => {
  const P = ms.map((m) => m.product), near = (key) => ms.map((m) => { const d = P.map((p) => C.deltaE00(key(m), p)); return ms[d.indexOf(Math.min(...d))].variant; });
  const id = { v1: near((m) => m.v1.lab), A: near((m) => m.onBody), B: near((m) => m.corrected), S1: near((m) => m.s1), S2: near((m) => m.s2) }, pairs = [];
  for (let i = 0; i < ms.length; i++) for (let j = i + 1; j < ms.length; j++) { const r = C.deltaE00(ms[i].onBody, ms[j].onBody), p = C.deltaE00(P[i], P[j]);
    pairs.push({ a: ms[i].variant, b: ms[j].variant, onBody: r, product: p, vr: C.pairVerdict(r), vp: C.pairVerdict(p) }); }
  return { nearest: id, pairs };
})'''


def main():
    man = json.load(open(os.path.join(PROTO, MANIFEST))); cat = json.load(open(os.path.join(PROTO, 'catalog', 'catalog.json')))
    dev = {r['person']: r['ratio'] for r in json.load(open(os.path.join(HERE, 'dev', 'dev_correction.json')))['rows']}
    people = {d['id']: d['image'] for d in cat['demo_people']}; var = {v['id']: v for p in cat['products'] for v in p['variants']}
    s = socket.socket(); s.bind(('127.0.0.1', 0)); port = s.getsockname()[1]; s.close()
    srv = subprocess.Popen(['node', 'server.mjs'], cwd=PROTO, env=dict(os.environ, PORT=str(port), CLOTHSY_API_KEY=''), stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
    time.sleep(1.0); rows, carts = [], {}
    try:
        with sync_playwright() as pw:
            b = pw.chromium.launch(); pg = b.new_page(); pg.goto(f'http://127.0.0.1:{port}/')
            for r in man['results']:
                other = next(k for k in dev if k != r['person'])
                m = pg.evaluate(READ, ['/' + people[r['person']], '/' + r['file'], '/' + var[r['variant']]['image'], {'other': dev[other], 'same': dev[r['person']]}])
                m.update(person=r['person'], product_id=r['product'], variant=r['variant']); rows.append(m); carts.setdefault((r['person'], r['product']), []).append(m)
            out = [dict(person=k[0], product=k[1], variants=[m['variant'] for m in ms], **pg.evaluate(CART, ms)) for k, ms in carts.items()]
            b.close()
    finally: srv.terminate()
    def identity(key, only=None):
        hits = [n == v for c in out if only is None or (c['product'] == 'tee') == only for n, v in zip(c['nearest'][key], c['variants'])]
        return f'{sum(hits)}/{len(hits)}'
    pairs = [p for c in out for p in c['pairs']]; clear = [p for p in pairs if p['vp'] == 'clear']; med = statistics.median
    kept = sum(p['vr'] == 'clear' for p in clear); dl = [m['brightness']['dL'] for m in rows]
    summary = {'images': MANIFEST, 'results': len(rows),
        'identity': {k: {'all': identity(k), 'tees': identity(k, True), 'others': identity(k, False)} for k in ('v1', 'A', 'B', 'S1', 'S2')},
        'clear_pairs_still_clear': f'{kept}/{len(clear)}', 'pair_verdict_agree': f"{sum(p['vr'] == p['vp'] for p in pairs)}/{len(pairs)}",
        'median_shift_dE': med(m['shift'] for m in rows), 'torso_fallbacks': sum(m['method'] == 'torso-box' for m in rows),
        'dL': {'darker_than_product': sum(x < 0 for x in dl), 'median': med(dl), 'min': min(dl), 'max': max(dl),
               'verdicts': {k: sum(m['brightness']['verdict'] == k for m in rows) for k in ('darker', 'similar', 'lighter')},
               'tee_median': med(m['brightness']['dL'] for m in rows if m['product_id'] == 'tee')}}
    for k in ('A', 'B'):
        ok, n = map(int, summary['identity'][k]['all'].split('/')); summary[f'bar_met_{k}'] = bool(n) and ok / n >= 0.9 and kept == len(clear)
        summary[f'identity_90_{k}'] = bool(n) and ok / n >= 0.9
    json.dump({'summary': summary, 'carts': out, 'rows': rows}, open(OUT, 'w'), indent=1); print(json.dumps(summary, indent=1))
    for m in rows: print(m['person'], m['variant'].ljust(18), m['method'], f"share {m['share']:.3f} dL {m['brightness']['dL']:+.1f} {m['brightness']['pct']:+d}% {m['brightness']['verdict']} shift {m['shift']:.1f}", [round(x, 1) for x in m['product']], [round(x, 1) for x in m['onBody']], [round(x, 1) for x in m['corrected']])


if __name__ == '__main__': main()
