#!/usr/bin/env python3
"""Check of the three new rules (public/advice.js) on the SAME 18 recorded try-ons and the 9 product photos. No API call, no credit.

Protocol, written and committed on 2026-12-21 before this script was run once:
  Rules under test (all in public/advice.js):
    S  "other colour" suggestion: offered only if its product-photo ΔE00 is >= SUGGEST_MIN (17) from every colour of the unresolved pair.
    P  Preflight pair decision: 'on-body' if the product-photo ΔE00 of the pair is >= 17, else 'swatch'; 'rejected' if a product photo is unreadable.
    W  wardrobe overlap warning: ΔE00 < 5 'same', < 10 'close' between an owned colour and the candidate's product colour.
  Known beforehand (stated, not hidden): the 17 line was written into the design (근거/재구성안.md) after the 18 recorded pair values had been
  seen, so S and P are IN-SAMPLE checks of a line set on these very 9 product pairs (the two models share the same product photos). The
  design text says "10/10"; that count included Sage–Sand, whose product ΔE is 16.976, just under 17. The line stays 17.0; the count is what it is.
  Criteria, fixed now, each at 90 % as in every earlier check:
    S  among the 18 (cart, pair, remaining colour) cases, every offered suggestion must be clearly different on the body from BOTH colours
       of the pair: >= 90 % of offered ones. Primary subset: the cases whose pair is unresolved on the body (not 'clear').
    P  of the pair decisions 'on-body', >= 90 % must be 'clear' on the body. Also reported, no criterion: unresolved pairs caught
       (decision 'swatch') and clear pairs lost (decision 'swatch' although clear on the body).
       Product photos readable: 9 of 9 expected; a photo that is not readable must be flagged (synthetic case in test/advice.test.mjs).
    W  every colour compared with its own product photo read as a wardrobe photo: 'same' 9 of 9; no pair with product ΔE >= 10 warned.
       This one is arithmetic on the same instrument; no real wardrobe photo exists, so it is not evidence about shoppers.
  A criterion missed is reported as missed. Refuses to overwrite its result.
Usage: python3 analysis/08_rules_eval.py [output.json]"""
import json, os, socket, subprocess, sys, time
from playwright.sync_api import sync_playwright
HERE = os.path.dirname(os.path.abspath(__file__)); PROTO = os.path.dirname(HERE)
OUT = sys.argv[1] if len(sys.argv) > 1 else os.path.join(HERE, 'results', 'rules_eval_v1.json')
if os.path.exists(OUT): sys.exit(f'{OUT} exists; not overwriting')
EVAL = '''async () => {
  const C = await import('/colour.js'), A = await import('/advice.js');
  const cat = await (await fetch('/catalog/catalog.json')).json(), v2 = await (await fetch('/analysis/results/tryon_eval_v2b.json')).json();
  const px = async (src) => { const i = new Image(); i.src = src; await i.decode(); const c = new OffscreenCanvas(240, 320), g = c.getContext('2d', { willReadFrequently: true }); g.drawImage(i, 0, 0, 240, 320); return g.getImageData(0, 0, 240, 320).data; };
  const prod = {}, products = {};
  for (const p of cat.products) { products[p.id] = []; for (const v of p.variants) { const r = C.productColour(await px('/' + v.image), 240, 320); prod[v.id] = r; products[p.id].push({ id: v.id, lab: r.lab, read: r }); } }
  const readable = Object.fromEntries(Object.entries(prod).map(([k, r]) => [k, { share: r.share, tol: r.tol, ok: A.photoReadable(r) }]));
  const body = new Map(); for (const r of v2.rows) body.set(r.person + '|' + r.variant, r.onBody);
  const S = [], P = [];
  for (const c of v2.carts) {
    const ids = c.variants, all = products[c.product];
    for (const p of c.pairs) {
      const on = A.answer([{ id: p.a, lab: body.get(c.person + '|' + p.a) }, { id: p.b, lab: body.get(c.person + '|' + p.b) }]).pairs[0];
      const pre = A.preflight(all).pairs.find((x) => [x.a, x.b].sort().join() === [p.a, p.b].sort().join());
      P.push({ person: c.person, a: p.a, b: p.b, productDE: pre.dE, decision: pre.decision, bodyDE: on.dE, bodyVerdict: on.verdict });
      const cand = ids.find((i) => i !== p.a && i !== p.b), sug = A.suggest([p.a, p.b], [p.a, p.b], all);
      const row = { person: c.person, pair: [p.a, p.b], candidate: cand, pairBodyVerdict: on.verdict, offered: !!sug && sug.id === cand, minProductDE: sug ? sug.minDE : null };
      if (row.offered) { const d = [p.a, p.b].map((x) => C.deltaE00(body.get(c.person + '|' + cand), body.get(c.person + '|' + x))); row.candBodyDE = d; row.clearOnBody = d.every((x) => C.pairVerdict(x) === 'clear'); }
      S.push(row);
    }
  }
  const W = [];
  for (const [i, a] of Object.entries(prod)) for (const [j, b] of Object.entries(prod)) {
    if (cat.products.find((p) => p.variants.some((v) => v.id === i)).id !== cat.products.find((p) => p.variants.some((v) => v.id === j)).id) continue;
    const w = A.wardrobeCheck(a.lab, b.lab); W.push({ owned: i, candidate: j, dE: w.dE, level: w.level });
  }
  return { readable, S, P, W };
}'''


def main():
    s = socket.socket(); s.bind(('127.0.0.1', 0)); port = s.getsockname()[1]; s.close()
    srv = subprocess.Popen(['node', 'server.mjs'], cwd=PROTO, env=dict(os.environ, PORT=str(port), CLOTHSY_API_KEY=''), stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
    time.sleep(1.0)
    try:
        with sync_playwright() as pw:
            b = pw.chromium.launch(); pg = b.new_page(); pg.goto(f'http://127.0.0.1:{port}/'); r = pg.evaluate(EVAL); b.close()
    finally: srv.terminate()
    S, P, W = r['S'], r['P'], r['W']
    off = [x for x in S if x['offered']]; prim = [x for x in S if x['pairBodyVerdict'] != 'clear']; prim_off = [x for x in prim if x['offered']]
    onb = [x for x in P if x['decision'] == 'on-body']; sw = [x for x in P if x['decision'] == 'swatch']
    own = [x for x in W if x['owned'] == x['candidate']]; far = [x for x in W if x['owned'] != x['candidate'] and x['dE'] >= 10]
    frac = lambda k, n: f'{k}/{n}'
    summary = {'images': 'replay/manifest.json (18 recorded try-ons, no new call)',
        'S_suggestion': {'cases': len(S), 'offered': len(off), 'offered_clear_on_body': frac(sum(x['clearOnBody'] for x in off), len(off)),
            'unresolved_pair_cases': len(prim), 'unresolved_offered': len(prim_off), 'unresolved_offered_clear_on_body': frac(sum(x['clearOnBody'] for x in prim_off), len(prim_off)),
            'criterion_90': bool(off) and sum(x['clearOnBody'] for x in off) / len(off) >= 0.9},
        'P_preflight': {'pairs': len(P), 'on_body_decisions': len(onb), 'on_body_clear_on_body': frac(sum(x['bodyVerdict'] == 'clear' for x in onb), len(onb)),
            'criterion_90': bool(onb) and sum(x['bodyVerdict'] == 'clear' for x in onb) / len(onb) >= 0.9,
            'unresolved_pairs_sent_to_swatch': frac(sum(x['bodyVerdict'] != 'clear' for x in sw), sum(x['bodyVerdict'] != 'clear' for x in P)),
            'clear_pairs_lost_to_swatch': frac(sum(x['bodyVerdict'] == 'clear' for x in sw), sum(x['bodyVerdict'] == 'clear' for x in P)),
            'photos_readable': frac(sum(v['ok'] for v in r['readable'].values()), len(r['readable']))},
        'W_wardrobe': {'same_colour_flagged_same': frac(sum(x['level'] == 'same' for x in own), len(own)), 'pairs_with_productDE_ge_10_warned': frac(sum(x['level'] != 'none' for x in far), len(far))}}
    json.dump({'summary': summary, **r}, open(OUT, 'w'), indent=1); print(json.dumps(summary, indent=1))


if __name__ == '__main__': main()
