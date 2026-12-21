# KeepOne

**Three colours in the cart. One photo. Keep one.**

KeepOne is a cart-stage fitting room for online clothing stores, built on the
[Clothsy AI try-on API](https://clothsyai.fabricvton.com/docs/api). When a shopper's cart holds the same item in
two or more colours, the cart offers **Try them on me**. One photo is uploaded once, the colours are
started 1.5 seconds apart and shown side by side as each one finishes (the first version started all three at once and 12 of 18 first attempts succeeded; the staggered start is built but not yet re-measured), and the shopper keeps one colour. The other colours leave the cart before
anything ships.

KeepOne also measures the try-on images. For each pair of colours it computes the CIEDE2000 colour distance
between the garments as rendered and says the result in plain words (clearly different, only slightly different, look alike), with the product-photo verdict next to the on-body one. The distances sit in a fold-out measurements panel. If two colours look the same on screen, it says so plainly and does not
pretend the photo can settle the choice.

Built for HackTheFashion Global'26, track **Try-On Commerce**.

## Run it

```sh
cp .env.example .env          # add CLOTHSY_API_KEY=… (server-side only, never shipped to the browser)
npm start                     # http://localhost:8787 — Node 18+, no dependencies
npm test                      # 16 tests: API contract against a local test double, colour maths, cart logic, server
```

The server runs in one of three modes, and the header badge shows which one is active:

| mode | when | what the try-on button does |
|---|---|---|
| `live` | `CLOTHSY_API_KEY` set | calls Clothsy for real; works with your own photo or the two demo models |
| `replay` | no key, `replay/manifest.json` present | plays back real Clothsy results recorded by `npm run experiment` (demo models only, record date shown) |
| `off` | neither | says live try-on is not configured; nothing is faked |

Opened as static files (for example on GitHub Pages at `/public/`), the app finds no API and uses replay mode.

## How it uses the Clothsy API

| Clothsy feature | KeepOne |
|---|---|
| `POST /images` | The shopper photo is uploaded **once per session**, and the `img_…` id is reused for every colour. Each garment image is uploaded once and cached for 24 h. Concurrent requests share one in-flight upload (`server.mjs`). |
| `POST /tryons/sync`, then `GET /tryons/{id}` | Sync first, with a 75 s client timeout. A 202 response falls back to polling every 2.5 s, within the documented limit of 30 polls a minute (`lib/clothsy.mjs`). |
| `Idempotency-Key` | `k1-` + sha256(photo hash : variant id). A retry or a page reload never charges a second credit for the same colour on the same photo. |
| Rate limits | Two token buckets: 12 starts a minute and 30 uploads a minute. 429/500/502/503 are retried with the same key at 1, 2 and 4 s, honouring `Retry-After`; every retry takes a token from the same bucket first. Starting three colours together failed for 6 of 18 try-ons on the first pass, so the app now starts them 1.5 s apart (`public/stagger.js`). That version has not been re-measured: we had 2 credits left. |
| Error codes | Each code maps to a sentence a shopper can act on, for example `PERSON_PHOTO_REJECTED`: "We need a clear photo of just you — one adult, facing the camera…" |
| AI content label | Result bytes are stored and served exactly as downloaded, so the label in their metadata survives. Every result tile carries the line "AI-generated try-on — the real fit may differ" under the image, and the results screen repeats it. |
| `consent: true` | Sent only after the shopper ticks the consent box. Without it the server refuses the photo with a 403. KeepOne keeps the photo only in memory and drops it when the shopper finishes, or after 30 minutes. The consent text also tells the shopper what the Clothsy docs ask apps to say: uploads are deleted automatically within 35 days. |

## The colour check

`public/colour.js` runs in the browser and contains:

- sRGB to CIELAB conversion and CIEDE2000 (Sharma et al. 2005), tested against the published reference pairs;
- `productColour`, which reads the garment colour from a product shot on a plain background;
- `garmentColourFromDiff`, which reads the garment colour in a try-on result from the pixels that changed against the shopper photo.

Pair verdicts use thresholds fixed before any try-on was run: ΔE00 < 5 look-alike, 5–10 subtle, ≥ 10 clear.

`analysis/` holds the measurements behind the numbers in our write-up:

- `01_bracketing.py`: how often reviewers on Amazon bought one item in several colours (Amazon Review Data 2018, Clothing, Shoes & Jewelry).
- `03_instrument.py`: checks the colour instrument against the catalogue's declared colours in Chromium.
- `04_tryon_eval.py`: colour identity and latency of real Clothsy results.

## Measured results (18 real try-ons, two AI-generated models, nine colours)

Reproduce offline: `python3 analysis/04_tryon_eval.py` (replayed images, no API call) writes `analysis/results/tryon_eval.json`.

- Colour identity kept: 14 of 18 (78 %). The pre-fixed bar was 90 %, so the bar was missed. Overshirts and cardigans 12 of 12; ecru, oat and stone tees 2 of 6.
- Pairs clearly different in the product photos that stayed clearly different on the body: 10 of 12. Burgundy against Plum fell below the line on both models: 10.2 ΔE00 apart in the product photos, 9.3 and 9.4 on the body.
- Pair label on the body matched the product-photo label in 12 of 18 pairs; all six tee pairs read as the same colour once worn.
- Garment colour moved by a median of 4.9 ΔE00 from the product photo; 17 of 18 came out darker. Three tee readings fell back to a torso box.
- Latency: median 20.5 s, fastest 15.1 s, slowest 59.2 s; all results arrived on the sync path.
- First pass: 12 of 18 try-ons succeeded (`runs/e3_latency_first_pass.json`); the six failures were rerun one at a time. The staggered start has no first-pass rate yet.

## What it does not do

It does not choose a size. A try-on image cannot show fit, so when the cart holds one item in several sizes,
KeepOne points the shopper to the size chart and stays out of the choice.

## Credits and disclosure

- Demo models and product photos were generated with Higgsfield (`seedream_5_5`). They show no real people
  and no real brands. "Northfold" is a fictional store. The product colours were made by recolouring those
  photos in CIELAB (`analysis/02_catalog.py`).
- Try-on images come from the Clothsy AI try-on API.
- Review data: Jianmo Ni, Jiacheng Li, Julian McAuley, *Justifying recommendations using distantly-labeled
  reviews and fine-grained aspects*, EMNLP 2019.
- Development: written with the help of an AI coding assistant (Claude). The design, the measurements and
  every number in the write-up come from code in this repository.

MIT licence.
