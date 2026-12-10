#!/usr/bin/env python3
"""E2 — Does KeepOne's own colour instrument (proto/public/colour.js, run in a real browser) read the catalog
colours correctly? Ground truth = the declared hex each variant was recoloured to (02_catalog.py).

For each variant: productColour() on the 240×320 canvas → ΔE00 to the declared colour.
For each pair inside a product: measured ΔE00 between variants vs declared ΔE00, and whether the pair's
verdict (look-alike < 5 · subtle < 10 · clear) is the same as the declared pair's verdict.
Also a stress case: the same measurement after the product shot is JPEG re-encoded at quality 60 and
downscaled to 400 px (what a CDN does) — the instrument should not move by more than the look-alike margin.
Run: python3 03_instrument.py   (starts proto/server.mjs on a free port in 'off' mode, Playwright Chromium)
"""
import json, os, socket, subprocess, sys, time, io, base64
from playwright.sync_api import sync_playwright
from PIL import Image

HERE = os.path.dirname(os.path.abspath(__file__))
_UP = os.path.dirname(HERE)
PROTO = _UP if os.path.exists(os.path.join(_UP, 'server.mjs')) else os.path.join(_UP, 'proto')   # repo: analysis/ sits inside proto/
OUT = os.path.join(HERE, 'results', 'instrument.json')


def free_port():
    s = socket.socket(); s.bind(('127.0.0.1', 0)); p = s.getsockname()[1]; s.close(); return p


def degrade(path):
    im = Image.open(path).convert('RGB'); im.thumbnail((400, 400))
    b = io.BytesIO(); im.save(b, 'JPEG', quality=60)
    return 'data:image/jpeg;base64,' + base64.b64encode(b.getvalue()).decode()


def main():
    port = free_port()
    env = dict(os.environ, PORT=str(port), CLOTHSY_API_KEY='', KEEPONE_RUNS='/tmp/keepone-instrument')
    srv = subprocess.Popen(['node', 'server.mjs'], cwd=PROTO, env=env, stdout=subprocess.PIPE, stderr=subprocess.STDOUT)
    try:
        time.sleep(1.0)
        cat = json.load(open(os.path.join(PROTO, 'catalog', 'catalog.json')))
        with sync_playwright() as pw:
            b = pw.chromium.launch(); pg = b.new_page()
            pg.goto(f'http://127.0.0.1:{port}/')
            res = {'variants': [], 'pairs': []}
            for p in cat['products']:
                meas = {}
                for v in p['variants']:
                    for label, src in (('clean', '/' + v['image']), ('cdn', degrade(os.path.join(PROTO, v['image'])))):
                        r = pg.evaluate('''async ([src, hex]) => {
                          const C = await import('/colour.js');
                          const img = new Image(); img.src = src; await img.decode();
                          const c = new OffscreenCanvas(240, 320), g = c.getContext('2d'); g.drawImage(img, 0, 0, 240, 320);
                          const m = C.productColour(g.getImageData(0, 0, 240, 320).data, 240, 320);
                          const t = C.srgbToLab(parseInt(hex.slice(1,3),16), parseInt(hex.slice(3,5),16), parseInt(hex.slice(5,7),16));
                          return { lab: m.lab, share: m.share, truth: t, dE: C.deltaE00(m.lab, t) };
                        }''', [src, v['hex']])
                        r.update(variant=v['id'], copy=label); res['variants'].append(r)
                        meas[(v['id'], label)] = r
                vs = p['variants']
                for i in range(len(vs)):
                    for j in range(i + 1, len(vs)):
                        for label in ('clean', 'cdn'):
                            a, c = meas[(vs[i]['id'], label)], meas[(vs[j]['id'], label)]
                            r = pg.evaluate('''([a, b, ta, tb]) => import('/colour.js').then((C) => {
                              const m = C.deltaE00(a, b), t = C.deltaE00(ta, tb);
                              return { measured: m, declared: t, vm: C.pairVerdict(m), vt: C.pairVerdict(t) };
                            })''', [a['lab'], c['lab'], a['truth'], c['truth']])
                            r.update(pair=f"{vs[i]['id']}|{vs[j]['id']}", copy=label); res['pairs'].append(r)
            b.close()
    finally:
        srv.terminate()
    for label in ('clean', 'cdn'):
        v = [x['dE'] for x in res['variants'] if x['copy'] == label]
        pr = [x for x in res['pairs'] if x['copy'] == label]
        res[f'summary_{label}'] = {
            'variants': len(v), 'median_dE_to_declared': round(sorted(v)[len(v) // 2], 2), 'max_dE_to_declared': round(max(v), 2),
            'pairs': len(pr), 'pair_verdict_agree': sum(x['vm'] == x['vt'] for x in pr),
            'max_pair_gap': round(max(abs(x['measured'] - x['declared']) for x in pr), 2)}
    os.makedirs(os.path.dirname(OUT), exist_ok=True)
    json.dump(res, open(OUT, 'w'), indent=2)
    print(json.dumps({k: v for k, v in res.items() if k.startswith('summary')}, indent=2))
    for x in res['pairs']:
        if x['copy'] == 'clean': print(x['pair'], round(x['declared'], 1), round(x['measured'], 1), x['vt'], x['vm'])
    for x in res['variants']:
        if x['copy'] == 'clean': print(x['variant'], round(x['dE'], 2), round(x['share'], 3))


if __name__ == '__main__':
    main()
