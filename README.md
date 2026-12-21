# KeepOne

**A shopper who can't choose between two colours has one way to see both on herself: order both and send one back.**

KeepOne is a cart-stage fitting room for online clothing stores, built on the
[Clothsy AI try-on API](https://clothsyai.fabricvton.com/docs/api). It puts both colours on one photo of the shopper, and when
a try-on image cannot tell two colours apart it says so and offers something that works instead. Built for HackTheFashion Global'26, track **Try-On Commerce**.

## The cart

The scene is the cart itself: the same cardigan in Burgundy and Plum, two parcels that would leave the store and one that
comes back. Brands absorb the cost of returns. One count from our own tally of Amazon reviews (Amazon Review Data 2018):
among reviewers who bought the same item in more than one colour, 94 % of the pairs differ by colour, not by size. The share of pairs that keep both colours is 0.18 %, a lower bound, because
only reviews that name the colour count (`analysis/01_bracketing.py`).

## What it does

1. The cart finds the same item in two or more colours and offers **Try them on me**.
2. One photo is uploaded once; each colour is tried on it, started 1.5 s apart and shown as each one finishes.
3. The result is one of three answers, each with a next step (see "Three answers").

## What is real, what is not

- Real: 18 recorded Clothsy try-ons (2 AI-generated adult models, 3 garments, 9 colours), 2026-12-20. The public demo replays these 18; nothing is generated while you click.
- Pre-fixed bar 90 %: missed. Colour identity kept: 15 of 18 (tees 3 of 6). The reading-corrected figure is 18 of 18, from the same images re-read (not a new test); with another model's coefficients it is 15 of 18.
- Pairs clearly different in the product photos that stayed clearly different on the body: 10 of 12. Burgundy against Plum falls below the line on both models (10.2 ΔE00 apart in the product photos, 9.3 and 9.4 on the body).
- Garment colour moved by a median of 4.4 ΔE00 from the product photo; 16 of 18 came out darker; no readings fell back to a torso box.
- Credits are used up (0), so the staggered start and the polling path are not re-measured; only two staggered runs succeeded.
- Shopper tests: none. No one outside the team has used it.

## Why measure the render

Each try-on looked fine on its own; measured side by side, the colour differences had shrunk. The tee pairs read as the same colour once worn. That miss became a rule: a pair the image cannot separate is not shown as a choice. Measuring also found our own reading error on light colours (14.37 ΔE00 on a tee), which the reading correction fixes. The API itself is not at fault; the point is to use it where it can answer.

## Three answers, each with a next step

Pair verdicts use thresholds fixed before any try-on was run: ΔE00 < 5 look-alike, 5 to 10 subtle, 10 or more clear.

- **A, clearly different on your photo.** One line plus "Keep …" buttons; the others leave the cart. Each tile says whether the colour came out darker than the product photo and pins a product swatch when it did. The pair table is under "See the measurements".
- **B, cannot be separated.** Swatches side by side instead of try-on tiles ("Show the try-on anyway" stays), a clearly different colour of the same product (product photos at least 17 ΔE00 apart; "See X on me" in live mode costs one credit), or keep one anyway.
- **Already own something in these colours?** Pick a colour chip or add a photo of the garment; KeepOne warns when it is almost the same colour (ΔE00 < 5) or close (< 10). It compares colour only, not whether items go together; light neutrals are measured less reliably.

Check of these three rules on the recorded 18 try-ons, no new call (`analysis/08_rules_eval.py`, `analysis/results/rules_eval_v1.json`; protocol written before the run): the suggested colour was clearly different on the body in 4 of 4 cases; Preflight's on-body decisions were clearly different on the body in 8 of 8; wardrobe: the same colour was flagged in 9 of 9. Caveats: the 17 line was set after the pair values were seen (in-sample), Sage and Sand sit at 16.98, just under it, so those two clear pairs are sent to swatches (clear pairs lost to swatches: 2 of 10), and the wardrobe check is arithmetic on the same instrument, not shopper evidence.

## Preflight for the store

The Seller tab runs the same measurement once per product, from the product photos, with no credit: for each colour pair it decides **try-on on the shopper's photo**, **swatches instead**, or **cannot be read** (a photo whose garment is not found is rejected, like `GARMENT_REJECTED`). The decision sets which button the shopper sees: **Try them on me** or **Compare colours**. The shopper never spends a credit and 20 seconds on a pair the photo cannot separate. A switch turns Preflight off.

## How it is built

One upload is reused for every colour, an idempotency key stops a second charge, a queue holds 12 starts a minute, retries reuse the key, and each result is re-measured before the verdict. The polling path has had zero real uses.

### Run it

```sh
cp .env.example .env          # add CLOTHSY_API_KEY=… (server-side only, never shipped to the browser)
npm start                     # http://localhost:8787 — Node 18+, no dependencies
npm test                      # 27 tests: API contract against a local test double, colour maths, cart logic, server, the new advice rules
```

The server runs in one of three modes, and the header badge shows which one is active:

| mode | when | what the try-on button does |
|---|---|---|
| `live` | `CLOTHSY_API_KEY` set | calls Clothsy for real; works with your own photo or the two demo models |
| `replay` | no key, `replay/manifest.json` present | plays back real Clothsy results recorded by `npm run experiment` (demo models only, record date shown) |
| `off` | neither | says live try-on is not configured; nothing is faked |

Opened as static files (for example on GitHub Pages at `/public/`), the app finds no API and uses replay mode.

### How it uses the Clothsy API

| Clothsy feature | KeepOne |
|---|---|
| `POST /images` | The shopper photo is uploaded **once per session**, and the `img_…` id is reused for every colour. Each garment image is uploaded once and cached for 24 h. Concurrent requests share one in-flight upload (`server.mjs`). |
| `POST /tryons/sync`, then `GET /tryons/{id}` | Sync first, with a 75 s client timeout. A 202 response falls back to polling every 2.5 s, within the documented limit of 30 polls a minute (`lib/clothsy.mjs`). |
| `Idempotency-Key` | `k1-` + sha256(photo hash : variant id). A retry or a page reload never charges a second credit for the same colour on the same photo. |
| Rate limits | Two token buckets: 12 starts a minute and 30 uploads a minute. 429/500/502/503 are retried with the same key at 1, 2 and 4 s, honouring `Retry-After`; every retry takes a token from the same bucket first. Starting three colours together failed for 6 of 18 try-ons on the first pass, so the app now starts them 1.5 s apart (`public/stagger.js`). Only two staggered runs have succeeded since, which is too few for a rate; the staggered start is not re-measured because the credits are used up (0 left). |
| Error codes | Each code maps to a sentence a shopper can act on, for example `PERSON_PHOTO_REJECTED`: "We need a clear photo of just you — one adult, facing the camera…" |
| AI content label | Result bytes are stored and served exactly as downloaded, so the label in their metadata survives. Every result tile carries the line "AI-generated try-on — the real fit may differ" under the image, and the results screen repeats it. |
| `consent: true` | Sent only after the shopper ticks the consent box. Without it the server refuses the photo with a 403. KeepOne keeps the photo only in memory and drops it when the shopper finishes, or after 30 minutes. The consent text also tells the shopper what the Clothsy docs ask apps to say: uploads are deleted automatically within 35 days. |

### The colour check

`public/colour.js` runs in the browser and contains:

- sRGB to CIELAB conversion and CIEDE2000 (Sharma et al. 2005), tested against the published reference pairs;
- `productColour`, which reads the garment colour from a product shot on a plain background;
- `tileReading`, which compares a try-on tile with its product photo (shift, lighter or darker, reading-corrected value);
- `public/advice.js`, the rules above (answer, suggestion, Preflight, wardrobe) as pure functions;
- `garmentColourFromDiff`, which reads the garment colour in a try-on result from the pixels that changed against the shopper photo.

`analysis/` holds the measurements behind the numbers in our write-up:

- `01_bracketing.py`: how often reviewers on Amazon bought one item in several colours (Amazon Review Data 2018, Clothing, Shoes & Jewelry).
- `03_instrument.py`: checks the colour instrument against the catalogue's declared colours in Chromium.
- `04_tryon_eval.py`, `07_tryon_eval_v2.py`: colour identity and latency of real Clothsy results (v2 re-reads the same images);
- `08_rules_eval.py`: the check of the three new rules (above); `09_screens.py`: end-to-end run of the app in replay mode and the screenshots.

## Limits and next

- 18 try-ons, two models, three garments: a small sample.
- The first thing to measure with credits: the first-attempt rate of the staggered start, then the tees again. The organiser issues 100-call keys per team; ours is a self-registered account.
- The review count 0.18 % is a lower bound; 94 % of multi-variant purchases differ by colour, not size.
- Not built: size advice (a try-on image cannot show fit, so KeepOne points to the size chart), outfit matching.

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
