#!/usr/bin/env python3
"""Screenshots (and an optional screen recording) of the real app in replay mode — recorded real Clothsy
results only, never placeholders. Run after `npm run experiment`.
Usage: python3 05_screens.py <out_dir> [--video]
Writes screenshot_1.png (cart with the colour bracket), screenshot_2.png (three colours on Model A with the
measured colour verdicts), screenshot_3.png (the cardigan: Burgundy vs Plum, product photos vs on you), and with --video a .webm walk-through.
"""
import os, socket, subprocess, sys, time
from playwright.sync_api import sync_playwright

HERE = os.path.dirname(os.path.abspath(__file__))
_UP = os.path.dirname(HERE)
PROTO = _UP if os.path.exists(os.path.join(_UP, 'server.mjs')) else os.path.join(_UP, 'proto')


def free_port():
    s = socket.socket(); s.bind(('127.0.0.1', 0)); p = s.getsockname()[1]; s.close(); return p


def add(pg, card, colours, size='M'):
    c = pg.locator('.card').nth(card)
    for k in colours:
        c.locator('.sw').nth(k).click(); c.locator('select').select_option(size); c.locator('.add').click(); pg.wait_for_timeout(250)


def bracket(pg, idx, person=0, shot=None, hold=2500):
    pg.locator('.bracket .primary').nth(idx).click(); pg.wait_for_timeout(600)
    pg.locator('.demo').nth(person).click(); pg.wait_for_timeout(300)
    pg.check('#k-consent'); pg.wait_for_timeout(300); pg.click('#k-go')
    pg.wait_for_selector('.v', timeout=60000); pg.wait_for_timeout(hold)
    if shot: pg.screenshot(path=shot)


def main(out, video):
    os.makedirs(out, exist_ok=True)
    port = free_port()
    srv = subprocess.Popen(['node', 'server.mjs'], cwd=PROTO, env=dict(os.environ, PORT=str(port), CLOTHSY_API_KEY='', KEEPONE_RUNS='/tmp/keepone-screens'),
                           stdout=subprocess.DEVNULL, stderr=subprocess.STDOUT)
    time.sleep(1)
    try:
        with sync_playwright() as pw:
            b = pw.chromium.launch()
            ctx = b.new_context(viewport={'width': 1280, 'height': 1000}, device_scale_factor=1.5,
                                record_video_dir=out if video else None, record_video_size={'width': 1280, 'height': 1000} if video else None)
            pg = ctx.new_page(); pg.goto(f'http://127.0.0.1:{port}/'); pg.wait_for_timeout(1500)
            add(pg, 0, [0, 1, 2]); add(pg, 1, [0, 1, 2])
            pg.click('#nav-cart'); pg.wait_for_timeout(1500)
            pg.screenshot(path=os.path.join(out, 'screenshot_1.png'))
            bracket(pg, 0, 0, os.path.join(out, 'screenshot_2.png'), hold=4000)
            pg.locator('.tile .primary').nth(1).click(); pg.wait_for_timeout(2000)  # Keep Sand (sage, sand, navy order)
            bracket(pg, 0, 1, os.path.join(out, 'screenshot_3.png'), hold=4000)
            pg.locator('.tile .primary').nth(0).click(); pg.wait_for_timeout(2500)
            ctx.close(); b.close()
    finally:
        srv.terminate()


if __name__ == '__main__':
    main(sys.argv[1], '--video' in sys.argv)
