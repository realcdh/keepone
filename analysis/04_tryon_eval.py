#!/usr/bin/env python3
"""E3 evaluation — run AFTER `npm run experiment` (needs the user's Clothsy key; not runnable before).
For every recorded real try-on: garment colour in the result (colour.js garmentColourFromDiffV1, in Chromium),
then per bracket (person × product):
  · identity preserved — each rendered colour is closest to its own product colour (k of n);
  · pair verdict agreement — look-alike / subtle / clear on the rendered pair vs on the product photos;
  · ΔE00 shift product → rendered per variant.
Pre-fixed reading (written 2026-12-10, before any try-on): the claim 「a side-by-side try-on lets a shopper
choose between colours」 holds if identity is preserved in ≥ 90 % of results AND every pair the product photos
call 「clear」 is still 「clear」 on the body; otherwise the app must lower what it promises (show the product
swatch next to each result, and say which pairs the render blurred).
Baselines: (1) the product photo itself (what shoppers compare today), (2) a flat swatch of the declared hex.
"""
import json, os, socket, statistics, subprocess, time
from playwright.sync_api import sync_playwright

HERE = os.path.dirname(os.path.abspath(__file__))
_UP = os.path.dirname(HERE)
PROTO = _UP if os.path.exists(os.path.join(_UP, 'server.mjs')) else os.path.join(_UP, 'proto')   # repo: analysis/ sits inside proto/
OUT = os.path.join(HERE, 'results', 'tryon_eval.json')


def free_port():
    s = socket.socket(); s.bind(('127.0.0.1', 0)); p = s.getsockname()[1]; s.close(); return p


def main():
    man = json.load(open(os.path.join(PROTO, 'replay', 'manifest.json')))
    cat = json.load(open(os.path.join(PROTO, 'catalog', 'catalog.json')))
    people = {d['id']: d['image'] for d in cat['demo_people']}
    port = free_port()
    srv = subprocess.Popen(['node', 'server.mjs'], cwd=PROTO, env=dict(os.environ, PORT=str(port), CLOTHSY_API_KEY=''),
                           stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
    time.sleep(1.0)
    rows = []
    try:
        with sync_playwright() as pw:
            b = pw.chromium.launch(); pg = b.new_page(); pg.goto(f'http://127.0.0.1:{port}/')
            for r in man['results']:
                v = next(v for p in cat['products'] for v in p['variants'] if v['id'] == r['variant'])
                m = pg.evaluate('''async ([person, result, product, hex]) => {
                  const C = await import('/colour.js');
                  const px = async (src) => { const i = new Image(); i.src = src; await i.decode();
                    const c = new OffscreenCanvas(240, 320), g = c.getContext('2d'); g.drawImage(i, 0, 0, 240, 320); return g.getImageData(0, 0, 240, 320).data; };
                  const g = C.garmentColourFromDiffV1(await px(person), await px(result), 240, 320);
                  const p = C.productColour(await px(product), 240, 320);
                  const t = C.srgbToLab(parseInt(hex.slice(1,3),16), parseInt(hex.slice(3,5),16), parseInt(hex.slice(5,7),16));
                  return { rendered: g.lab, method: g.method, share: g.share, product: p.lab, declared: t, shift: C.deltaE00(g.lab, p.lab) };
                }''', ['/' + people[r['person']], '/' + r['file'], '/' + v['image'], v['hex']])
                m.update(person=r['person'], group=r['product'], variant=r['variant']); rows.append(m)
            groups = {}
            for m in rows: groups.setdefault((m['person'], m['group']), []).append(m)
            brackets = []
            for (person, product), ms in groups.items():
                res = pg.evaluate('''(ms) => import('/colour.js').then((C) => {
                  const id = C.identityPreserved(ms.map((m) => m.product), ms.map((m) => m.rendered));
                  const pairs = [];
                  for (let i = 0; i < ms.length; i++) for (let j = i + 1; j < ms.length; j++) {
                    const r = C.deltaE00(ms[i].rendered, ms[j].rendered), p = C.deltaE00(ms[i].product, ms[j].product), d = C.deltaE00(ms[i].declared, ms[j].declared);
                    pairs.push({ a: ms[i].variant, b: ms[j].variant, rendered: r, product: p, declared: d, vr: C.pairVerdict(r), vp: C.pairVerdict(p), vd: C.pairVerdict(d) });
                  }
                  return { id, pairs };
                })''', ms)
                res.update(person=person, product=product); brackets.append(res)
            b.close()
    finally:
        srv.terminate()
    ok = sum(x['id']['ok'] for x in brackets); n = sum(x['id']['n'] for x in brackets)
    pairs = [p for x in brackets for p in x['pairs']]
    clear_p = [p for p in pairs if p['vp'] == 'clear']
    summary = {'results': len(rows), 'identity_preserved': f'{ok}/{n}', 'identity_rate': round(ok / n, 3) if n else None,
               'pairs': len(pairs), 'verdict_agree_rendered_vs_product': sum(p['vr'] == p['vp'] for p in pairs),
               'clear_pairs_still_clear': f"{sum(p['vr'] == 'clear' for p in clear_p)}/{len(clear_p)}",
               'median_shift_dE': statistics.median(m['shift'] for m in rows) if rows else None,
               'torso_fallbacks': sum(m['method'] == 'torso-box' for m in rows),
               'latency': man.get('summary')}
    summary['claim_holds'] = bool(n) and ok / n >= 0.9 and all(p['vr'] == 'clear' for p in clear_p)
    json.dump({'summary': summary, 'brackets': brackets, 'rows': rows}, open(OUT, 'w'), indent=2)
    print(json.dumps(summary, indent=2))


if __name__ == '__main__':
    main()
