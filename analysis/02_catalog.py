#!/usr/bin/env python3
"""Build the demo catalog of the fictional store 「Northfold」: three AI-generated grey product shots
(Higgsfield seedream_5_5, 2026-12-10) recoloured into three colours each, plus two AI-generated adult models.

Recolouring keeps the fabric's light/shadow texture: in CIELAB the garment's L* is shifted so its median hits the
target L*, and a*, b* are replaced by the target's (plus the original small a*/b* noise). The garment mask is
「far from the background colour sampled at the corners」 on the grey original, then cleaned.
Outputs: proto/catalog/img/<variant>.jpg (≤ 1600 px, JPEG — Clothsy accepts JPEG/PNG ≤ 4 MB),
         proto/demo/people/<id>.jpg, proto/catalog/catalog.json (declared colours = ground truth for E2).
"""
import json, os, sys
import numpy as np
from PIL import Image, ImageFilter
from skimage import color

HERE = os.path.dirname(os.path.abspath(__file__))
_UP = os.path.dirname(HERE)
PROTO = _UP if os.path.exists(os.path.join(_UP, 'server.mjs')) else os.path.join(_UP, 'proto')   # repo: analysis/ sits inside proto/
RAW = os.path.join(PROTO, 'catalog', 'source')   # the five AI-generated originals (JPEG q92 copies of the 1760×2352 PNGs)

PRODUCTS = [
    ('overshirt', 'Twill Overshirt', 'Cotton twill overshirt', 64, [
        ('sage', 'Sage', '#8A9A7B'), ('sand', 'Sand', '#C8B79A'), ('navy', 'Navy', '#2E3A55')]),
    ('cardigan', 'Rib Cardigan', 'Chunky rib-knit V-neck cardigan', 72, [
        ('burgundy', 'Burgundy', '#6E2233'), ('rust', 'Rust', '#9C4A2F'), ('plum', 'Plum', '#5E2A4A')]),
    ('tee', 'Heavy Tee', 'Heavyweight cotton crew-neck t-shirt', 28, [
        ('ecru', 'Ecru', '#E9E1CF'), ('oat', 'Oat', '#DCD3BF'), ('stone', 'Stone', '#CFCBC2')]),
]
PEOPLE = [('model_a', 'Model A'), ('model_b', 'Model B')]


def hex_lab(h):
    rgb = np.array([[[int(h[i:i + 2], 16) / 255 for i in (1, 3, 5)]]])
    return color.rgb2lab(rgb)[0, 0]


def garment_mask(rgb):
    lab = color.rgb2lab(rgb)
    h, w = lab.shape[:2]
    corners = np.array([lab[5, 5], lab[5, w - 6], lab[h - 6, 5], lab[h - 6, w - 6]])
    bg = np.median(corners, axis=0)
    d = np.sqrt(((lab - bg) ** 2).sum(-1))
    m = Image.fromarray((d > 10).astype(np.uint8) * 255).filter(ImageFilter.MedianFilter(9)).filter(ImageFilter.MinFilter(7))
    alpha = np.asarray(m.filter(ImageFilter.GaussianBlur(2)), dtype=np.float64) / 255   # soft edge, no halo
    return np.array(m) > 127, lab, alpha


def recolour(rgb, mask, lab, target_hex):
    t = hex_lab(target_hex)
    out = lab.copy()
    L = lab[..., 0]
    med = np.median(L[mask])
    scale = 1.0 if t[0] < 80 else 0.6        # light targets: compress shadows so the fabric does not read grey
    out[..., 0] = np.where(mask, np.clip(t[0] + (L - med) * scale, 0, 100), L)
    out[..., 1] = np.where(mask, t[1] + (lab[..., 1] - np.median(lab[..., 1][mask])), lab[..., 1])
    out[..., 2] = np.where(mask, t[2] + (lab[..., 2] - np.median(lab[..., 2][mask])), lab[..., 2])
    return np.clip(color.lab2rgb(out), 0, 1)


def save_jpg(arr, path, max_side=1600):
    im = Image.fromarray((arr * 255).round().astype(np.uint8)) if arr.dtype != np.uint8 else Image.fromarray(arr)
    im.thumbnail((max_side, max_side))
    im.save(path, 'JPEG', quality=90)
    return im.size


def main():
    os.makedirs(os.path.join(PROTO, 'catalog', 'img'), exist_ok=True)
    os.makedirs(os.path.join(PROTO, 'demo', 'people'), exist_ok=True)
    cat = {'store': 'Northfold (fictional demo store)', 'note': 'Product shots and models are AI-generated (Higgsfield seedream_5_5, 2026-12-10); colour variants are recoloured from one grey shot by 02_catalog.py. No real person, no real brand.', 'products': []}
    for pid, name, title, price, variants in PRODUCTS:
        src = np.asarray(Image.open(os.path.join(RAW, pid + '.jpg')).convert('RGB')).astype(np.float64) / 255
        small = np.asarray(Image.fromarray((src * 255).astype(np.uint8)).resize((800, 1069), Image.LANCZOS)).astype(np.float64) / 255
        mask, lab, alpha = garment_mask(small)
        p = {'id': pid, 'name': name, 'title': title, 'price': price, 'sizes': ['S', 'M', 'L', 'XL'], 'variants': []}
        for vid, cname, hx in variants:
            out = recolour(small, mask | (alpha > 0.01), lab, hx)
            out = out * alpha[..., None] + small * (1 - alpha[..., None])
            size = save_jpg(out, os.path.join(PROTO, 'catalog', 'img', f'{pid}-{vid}.jpg'))
            p['variants'].append({'id': f'{pid}-{vid}', 'colour': cname, 'hex': hx, 'image': f'catalog/img/{pid}-{vid}.jpg', 'px': size})
        p['mask_share'] = round(float(mask.mean()), 3)
        cat['products'].append(p)
        print(pid, 'mask share', p['mask_share'])
    for pid, name in PEOPLE:
        im = Image.open(os.path.join(RAW, pid + '.jpg')).convert('RGB')
        im.thumbnail((1200, 1600)); im.save(os.path.join(PROTO, 'demo', 'people', pid + '.jpg'), 'JPEG', quality=90)
    cat['demo_people'] = [{'id': pid, 'name': name, 'image': f'demo/people/{pid}.jpg', 'note': 'AI-generated adult — not a real person'} for pid, name in PEOPLE]
    json.dump(cat, open(os.path.join(PROTO, 'catalog', 'catalog.json'), 'w'), indent=2)


if __name__ == '__main__':
    main()
