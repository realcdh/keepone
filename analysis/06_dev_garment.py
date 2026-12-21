#!/usr/bin/env python3
"""One development garment that is NOT in the catalogue and NOT in the 18 evaluated try-ons: the tee in Chalk (#E2DCD0),
a light neutral. Recoloured from the same grey shot with the same function as the catalogue (02_catalog.py).
Used only to set the light-neutral lighting correction and to look at real try-on noise (06_dev_tryon.mjs)."""
import importlib.util, os
import numpy as np
from PIL import Image
HERE = os.path.dirname(os.path.abspath(__file__))
spec = importlib.util.spec_from_file_location('cat', os.path.join(HERE, '02_catalog.py')); cat = importlib.util.module_from_spec(spec); spec.loader.exec_module(cat)
src = Image.open(os.path.join(cat.RAW, 'tee.jpg')).convert('RGB').resize((800, 1069), Image.LANCZOS)
small = np.asarray(src).astype(np.float64) / 255
mask, lab, alpha = cat.garment_mask(small)
out = cat.recolour(small, mask | (alpha > 0.01), lab, '#E2DCD0')
out = out * alpha[..., None] + small * (1 - alpha[..., None])
print(cat.save_jpg(out, os.path.join(HERE, 'dev', 'tee-chalk.jpg')))
