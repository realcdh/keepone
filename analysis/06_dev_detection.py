#!/usr/bin/env python3
"""Development set for the garment reading (colour.js v2) and the light-neutral correction. None of the 18 evaluated
try-ons is opened here. Base = the two real Chalk-tee try-ons (06_dev_tryon.mjs), so background, skin and trousers carry the
API's own changes. The tee inside a hand-drawn outline is recoloured to ten off-catalogue colours, and the truth is the
median colour of the garment inside that outline (hair and other dark overlaps excluded). Pixels go through Chromium's canvas at
240×320, exactly as in the app; tuning is done by 06_dev_detection.mjs on the raw pixels written to a temp folder.
Usage: python3 analysis/06_dev_detection.py [--open]"""
import base64, json, os, subprocess, sys, tempfile
import numpy as np
from PIL import Image, ImageDraw
from skimage import color
from playwright.sync_api import sync_playwright
HERE = os.path.dirname(os.path.abspath(__file__)); PROTO = os.path.dirname(HERE)
# outlines drawn on a 480×640 view of the crop (300,250)–(900,1050) of the 1197×1600 result
OUTLINE = {
 'model_a': [(190,62),(100,95),(62,208),(134,232),(120,380),(114,400),(170,366),(240,357),(290,365),(334,403),(328,213),(400,198),(370,90),(310,55),(270,66),(235,72),(205,66)],
 'model_b': [(195,72),(115,100),(70,228),(145,240),(135,443),(240,450),(345,450),(343,250),(412,240),(385,115),(300,72),(285,96),(240,103),(205,92)]}
COLOURS = {'ivory': '#F0EBDD', 'pearl': '#DADADA', 'blush': '#EBD6D0', 'powder': '#D3DDE6', 'greige': '#D5CCBF',
           'forest': '#2F4A3A', 'mustard': '#C49A3A', 'charcoal': '#3D3D40', 'denim': '#5C7896', 'coral': '#D9725F'}
CHALK = '#E2DCD0'
lin = lambda c: np.where(c <= .04045, c / 12.92, ((c + .055) / 1.055) ** 2.4)
enc = lambda c: np.where(c <= .0031308, c * 12.92, 1.055 * np.clip(c, 0, None) ** (1 / 2.4) - .055)
rgb = lambda h: np.array([int(h[i:i + 2], 16) / 255 for i in (1, 3, 5)])
tmp = tempfile.mkdtemp(prefix='keepone_dev_'); jobs = []
for m, poly in OUTLINE.items():
    base = np.asarray(Image.open(f'{HERE}/dev/{m}__tee-chalk.jpg').convert('RGB')) / 255
    pm = Image.new('L', (base.shape[1], base.shape[0])); ImageDraw.Draw(pm).polygon([(300 + x * 1.25, 250 + y * 1.25) for x, y in poly], fill=255)
    inside = np.asarray(pm) > 0; cloth = inside & (color.rgb2lab(base)[..., 0] > 55)
    for name, hx in {'chalk': CHALK, **COLOURS}.items():
        img = base if name == 'chalk' else np.where(cloth[..., None], np.clip(enc(lin(base) * lin(rgb(hx)) / lin(rgb(CHALK))), 0, 1), base)
        f = f'{tmp}/{m}__{name}.jpg'; im = Image.fromarray((img * 255).round().astype(np.uint8))
        im.save(f, quality=90); arr = np.asarray(Image.open(f).resize((240, 320), Image.BILINEAR)) / 255
        cl = np.asarray(Image.fromarray(cloth.astype(np.uint8) * 255).resize((240, 320), Image.BOX)) > 250
        jobs.append(dict(person=m, colour=name, file=f, truth=np.median(color.rgb2lab(arr)[cl], axis=0).tolist(), cloth_share=float(cl.mean())))
# Second development step (added after the first re-reading of the 18 showed that v2 read open cardigans from one half only):
# the same garments worn open. A strip down the middle shows the shopper's own top again, and one side is in shade.
OPEN = '--open' in sys.argv
if OPEN:
    jobs = []
    for m, poly in OUTLINE.items():
        base = np.asarray(Image.open(f'{HERE}/dev/{m}__tee-chalk.jpg').convert('RGB')) / 255; own = np.asarray(Image.open(f'{PROTO}/demo/people/{m}.jpg').convert('RGB')) / 255
        H, Wd = base.shape[:2]; pm = Image.new('L', (Wd, H)); ImageDraw.Draw(pm).polygon([(300 + x * 1.25, 250 + y * 1.25) for x, y in poly], fill=255)
        xs = [300 + x * 1.25 for x, _ in poly]; x0, x1 = min(xs), max(xs); t = np.clip((np.arange(Wd) - x0) / (x1 - x0), 0, 1); mid = (np.arange(Wd) > x0 + .42 * (x1 - x0)) & (np.arange(Wd) < x0 + .58 * (x1 - x0))
        cloth = (np.asarray(pm) > 0) & (color.rgb2lab(base)[..., 0] > 55) & ~mid[None, :]
        for name, hx in COLOURS.items():
            for side in ('left', 'right'):
                shade = .65 + .35 * (t if side == 'left' else 1 - t)
                img = np.where(cloth[..., None], np.clip(enc(lin(base) * lin(rgb(hx)) / lin(rgb(CHALK)) * shade[None, :, None]), 0, 1), base)
                img = np.where(mid[None, :, None], own, img)          # own photo down the whole strip, so collar and hem do not bridge the halves
                f = f'{tmp}/{m}__{name}_open_{side}.jpg'; Image.fromarray((img * 255).round().astype(np.uint8)).save(f, quality=90)
                arr = np.asarray(Image.open(f).resize((240, 320), Image.BILINEAR)) / 255; cl = np.asarray(Image.fromarray(cloth.astype(np.uint8) * 255).resize((240, 320), Image.BOX)) > 250
                jobs.append(dict(person=m, colour=f'{name}_{side}', file=f, truth=np.median(color.rgb2lab(arr)[cl], axis=0).tolist(), cloth_share=float(cl.mean())))
url = lambda p: 'data:image/jpeg;base64,' + base64.b64encode(open(p, 'rb').read()).decode()
JS = '''async (src) => { const i = new Image(); i.src = src; await i.decode(); const c = new OffscreenCanvas(240, 320), g = c.getContext('2d');
  g.drawImage(i, 0, 0, 240, 320); let s = ''; for (const b of g.getImageData(0, 0, 240, 320).data) s += String.fromCharCode(b); return btoa(s); }'''
with sync_playwright() as pw:
    b = pw.chromium.launch(); pg = b.new_page()
    def raw(src, out): open(out, 'wb').write(base64.b64decode(pg.evaluate(JS, url(src))))
    for m in OUTLINE: raw(f'{PROTO}/demo/people/{m}.jpg', f'{tmp}/{m}.raw')
    raw(f'{HERE}/dev/tee-chalk.jpg', f'{tmp}/tee-chalk.raw')
    for j in jobs: j['raw'] = j['file'][:-4] + '.raw'; raw(j['file'], j['raw'])
    b.close()
json.dump(jobs, open(f'{tmp}/jobs.json', 'w'))
print(tmp)
subprocess.run(['node', f'{HERE}/06_dev_detection.mjs', tmp] + (['--open'] if OPEN else []), check=True)
