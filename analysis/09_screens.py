#!/usr/bin/env python3
"""End-to-end run of the app in replay mode (recorded results only, no API call) with assertions, and the three screenshots.
Usage: python3 analysis/09_screens.py <out_dir>   → screenshot_1.png (cart, Preflight decisions), screenshot_2.png (answer A, Cardigan Burgundy/Rust on Model B),
screenshot_3.png (answer B, Burgundy/Plum on Model A with the other-colour suggestion), 1920 x 1500 like the earlier set."""
import os, socket, subprocess, sys, tempfile, time
from playwright.sync_api import sync_playwright
HERE = os.path.dirname(os.path.abspath(__file__)); PROTO = os.path.dirname(HERE)


def add(pg, card, colours, size='M'):
    c = pg.locator('.card').nth(card)
    for k in colours:
        c.locator('.sw').nth(k).click(); c.locator('select').select_option(size); c.locator('.add').click()


def go(pg, idx, person):
    pg.locator('.bracket .primary').nth(idx).click(); pg.locator('.demo').nth(person).click()
    pg.check('#k-consent'); pg.click('#k-go'); pg.wait_for_selector('.oneline.A, .oneline.B', timeout=60000); pg.wait_for_timeout(700)


def static_check(b, errs):
    # GitHub Pages mode (no API): the own-photo option must be hidden, noted, and the demo must not crash
    s = socket.socket(); s.bind(('127.0.0.1', 0)); port = s.getsockname()[1]; s.close()
    h = subprocess.Popen([sys.executable, '-m', 'http.server', str(port)], cwd=PROTO, stdout=subprocess.DEVNULL, stderr=subprocess.STDOUT); time.sleep(1)
    try:
        pg = b.new_page(); pe = []; pg.on('pageerror', lambda e: pe.append(str(e)))
        pg.goto(f'http://127.0.0.1:{port}/public/index.html'); pg.wait_for_timeout(1000)
        add(pg, 1, [0, 1]); pg.click('#nav-cart'); pg.wait_for_selector('.bracket .primary'); pg.locator('.bracket .primary').first.click()
        assert not pg.locator('.drop').is_visible() and 'needs live mode' in pg.inner_text('#k-ownnote') and pg.locator('#k-file').is_disabled()
        pg.check('#k-consent'); assert pg.locator('#k-go').is_disabled()
        pg.locator('.demo').nth(0).click(); pg.click('#k-go'); pg.wait_for_selector('.oneline.A, .oneline.B', timeout=60000)
        assert not pe, pe; pg.close()
    finally:
        h.terminate()


def main(out):
    os.makedirs(out, exist_ok=True)
    s = socket.socket(); s.bind(('127.0.0.1', 0)); port = s.getsockname()[1]; s.close()
    srv = subprocess.Popen(['node', 'server.mjs'], cwd=PROTO, env=dict(os.environ, PORT=str(port), CLOTHSY_API_KEY='', KEEPONE_RUNS=tempfile.mkdtemp()), stdout=subprocess.DEVNULL, stderr=subprocess.STDOUT)
    time.sleep(1); errs = []
    try:
        with sync_playwright() as pw:
            b = pw.chromium.launch(); ctx = b.new_context(viewport={'width': 1280, 'height': 1000}, device_scale_factor=1.5)
            pg = ctx.new_page(); pg.on('pageerror', lambda e: errs.append(str(e))); pg.on('console', lambda m: m.type == 'error' and errs.append(m.text))
            pg.goto(f'http://127.0.0.1:{port}/'); pg.wait_for_timeout(1200)
            assert pg.locator('#band').is_visible() and 'no new call' in pg.inner_text('#band')
            # cart: cardigan Burgundy + Rust + Plum is not the video scene; use pairs: Burgundy+Rust (A), Burgundy+Plum (B) need separate carts, so two products in turn
            add(pg, 1, [0, 1]); add(pg, 2, [0, 1])           # cardigan burgundy+rust, tee ecru+oat   (variant order: burgundy, rust, plum / ecru, oat, stone)
            pg.click('#nav-cart'); pg.wait_for_function("document.querySelectorAll('.bracket button:not([disabled])').length === 2"); pg.wait_for_timeout(500)
            btn = pg.locator('.bracket button').all_inner_texts(); assert btn == ['Try them on me', 'Compare colours'], btn
            pg.screenshot(path=os.path.join(out, 'screenshot_1.png'))
            static_check(b, errs)
            # A: Burgundy vs Rust on Model B
            go(pg, 0, 1); assert pg.locator('.oneline.A').count() == 1, pg.inner_text('#k-verdict')
            assert pg.locator('[data-keep]').count() == 2 and pg.locator('#k-row .tile .read').count() == 2
            assert 'darker' in pg.inner_text('#k-row') or 'About as light' in pg.inner_text('#k-row')
            pg.screenshot(path=os.path.join(out, 'screenshot_2.png'))
            pg.locator('[data-keep]').first.click(); pg.wait_for_timeout(500)
            assert 'Kept Burgundy' in pg.inner_text('#brackets') and pg.locator('.line').count() == 3, pg.locator('.line').count()
            # swatch-only for the tees (Preflight), with the other-colour message
            pg.locator('.bracket button').last.click(); pg.wait_for_selector('.oneline.B'); t = pg.inner_text('#k-verdict')
            assert 'Ecru and Oat' in t and 'did not switch on' in t, t
            assert pg.locator('#k-row .tile.swatched').count() == 2 and pg.locator('#k-row img:visible').count() == 0
            pg.keyboard.press('Escape')
            # B: Burgundy vs Plum on Model A (re-add: finish() kept Burgundy; add Plum)
            pg.click('#nav-shop'); add(pg, 1, [2]); pg.click('#nav-cart'); pg.wait_for_function("document.querySelectorAll('.bracket button:not([disabled])').length === 2")
            assert pg.locator('.bracket button').first.inner_text() == 'Compare colours'   # Burgundy/Plum: Preflight sends it to swatches
            pg.click('#nav-seller'); pg.wait_for_selector('#pf-on'); pg.uncheck('#pf-on'); pg.click('#nav-cart'); pg.wait_for_timeout(600)
            assert pg.locator('.bracket button').first.inner_text() == 'Try them on me'
            go(pg, 0, 0); assert pg.locator('.oneline.B').count() == 1, pg.inner_text('#k-verdict')
            txt = pg.inner_text('#k-verdict'); assert 'Burgundy and Plum' in txt, txt
            assert 'Rust is clearly different' in pg.inner_text('#k-sugg'), pg.inner_text('#k-sugg')
            assert pg.locator('#k-row .tile.swatched').count() == 2
            pg.evaluate("document.querySelector('dialog').scrollTop = 0")
            pg.screenshot(path=os.path.join(out, 'screenshot_3.png'))
            pg.locator('.own[data-n="Burgundy"]').evaluate('e => e.closest("details").open = true'); pg.click('.own[data-n="Burgundy"]')
            w = pg.inner_text('#k-own-out'); assert 'almost the same colour as the burgundy one you own' in w, w
            pg.click('#k-sugg button'); pg.wait_for_function("document.querySelectorAll('#k-row .tile').length === 3 && !document.querySelector('#k-sugg button')"); pg.wait_for_timeout(700)
            assert 'Rust is clearly different on your photo' in pg.inner_text('#k-verdict'), pg.inner_text('#k-verdict')
            pg.click('[data-keep="cardigan-rust"]'); pg.wait_for_timeout(500)
            assert 'Kept Rust' in pg.inner_text('#brackets') and 'Rust' in pg.inner_text('#lines'), pg.inner_text('#lines')
            # Seller view
            pg.click('#nav-seller'); pg.check('#pf-on'); pg.wait_for_selector('table.pf'); pg.click('.tab >> text=Crew Tee') if pg.locator('.tab >> text=Crew Tee').count() else pg.locator('.tab').nth(2).click()
            pg.wait_for_selector('.dec'); decs = pg.locator('.dec').all_inner_texts(); assert all('Swatches instead' in d for d in decs), decs
            assert 'Compare colours' in pg.inner_text('.shopper')
            pg.locator('.tab').nth(1).click(); pg.wait_for_selector('.dec.on-body'); assert pg.locator('.dec.swatch').count() == 1 and pg.locator('.dec.on-body').count() == 2
            pg.check('#pf-on')
            b.close()
    finally: srv.terminate()
    assert not errs, errs
    print('e2e ok; screenshots in', out)


if __name__ == '__main__': main(sys.argv[1])
