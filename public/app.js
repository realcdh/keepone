import { findBrackets, keepOne } from './bracket.js';
import { runStaggered, plainWord } from './stagger.js';
import { srgbToLab, deltaE00, productColour, garmentColourFromDiff, pairVerdict, identityPreserved, tileReading } from './colour.js';
import { answer, suggest, preflight, offerFor, tileLine, wardrobeCheck, photoReadable, SUGGEST_MIN } from './advice.js';

const $ = (s) => document.querySelector(s);
const state = { catalog: null, config: null, cart: JSON.parse(localStorage.getItem('cart') || '[]'), session: null, photoUrl: null, demo: null };
const save = () => { localStorage.setItem('cart', JSON.stringify(state.cart)); $('#cart-count').textContent = state.cart.length; };
// Served by server.mjs at '/', or as static files (GitHub Pages) at …/public/ — then the API is absent and the
// app plays back the recorded real Clothsy results in replay/manifest.json for the two demo models.
const R = location.pathname.includes('/public/') ? '../' : '';
const asset = (p) => (/^(https?:|blob:|data:|\/)/.test(p) ? p : R + p);
let manifest = null;
const variantById = (id) => { for (const p of state.catalog.products) for (const v of p.variants) if (v.id === id) return { p, v }; };

async function boot() {
  state.catalog = await fetch(R + 'catalog/catalog.json').then((r) => r.json());
  state.config = await fetch(R + 'api/config').then((r) => (r.ok ? r.json() : null)).catch(() => null);
  if (!state.config) {
    manifest = await fetch(R + 'replay/manifest.json').then((r) => (r.ok ? r.json() : null)).catch(() => null);
    state.config = { mode: manifest ? 'replay' : 'off', recorded: manifest?.recorded, static: true };
    $('.drop').hidden = true;   // no server here, so no upload: recorded demo models only
    $('#k-file').disabled = true;
    $('.who').insertAdjacentHTML('afterend', '<p class="fine" id="k-ownnote">Own photo needs live mode with a key — this page replays the two recorded models.</p>');
  }
  const m = state.config.mode;
  $('#mode').innerHTML = m === 'live' ? `Clothsy try-on: <b>live</b>${state.config.credits != null ? ` · ${state.config.credits} credits left` : ''}`
    : m === 'replay' ? `Clothsy try-on: <b>recorded</b> real results from ${state.config.recorded}` : 'Clothsy try-on: <b>not configured</b>';
  $('#band').hidden = m !== 'replay';
  renderShop(); save();
  if (location.hash === '#cart') show('cart'); else if (location.hash === '#seller') show('seller');
}

function show(which) {
  $('#shop').hidden = which !== 'shop'; $('#cart').hidden = which !== 'cart'; $('#seller').hidden = which !== 'seller';
  if (which === 'cart') renderCart();
  if (which === 'seller') renderSeller();
  history.replaceState(null, '', which === 'shop' ? '#' : '#' + which);
}
$('#nav-shop').onclick = () => show('shop');
$('#nav-cart').onclick = () => show('cart');
$('#nav-seller').onclick = () => show('seller');

function renderShop() {
  $('#products').innerHTML = '';
  for (const p of state.catalog.products) {
    let cur = p.variants[0];
    const el = document.createElement('div'); el.className = 'card';
    el.innerHTML = `<img alt=""><h3>${p.name}</h3><div class="price">$${p.price} · <span class="cname"></span></div>
      <div class="swatches">${p.variants.map((v) => `<button class="sw" title="${v.colour}" data-v="${v.id}" style="background:${v.hex}"></button>`).join('')}</div>
      <div class="row-ctl"><select>${p.sizes.map((s) => `<option${s === 'M' ? ' selected' : ''}>${s}</option>`).join('')}</select>
      <button class="btn add">Add to cart</button></div>`;
    const paint = () => {
      el.querySelector('img').src = asset(cur.image); el.querySelector('img').alt = `${p.name} in ${cur.colour}`;
      el.querySelector('.cname').textContent = cur.colour;
      el.querySelectorAll('.sw').forEach((b) => b.setAttribute('aria-pressed', b.dataset.v === cur.id));
    };
    el.querySelectorAll('.sw').forEach((b) => (b.onclick = () => { cur = p.variants.find((v) => v.id === b.dataset.v); paint(); }));
    el.querySelector('.add').onclick = () => { state.cart.push({ variantId: cur.id, size: el.querySelector('select').value }); save(); };
    paint(); $('#products').append(el);
  }
}

function renderCart() {
  const lines = $('#lines'); lines.innerHTML = '';
  if (!state.cart.length) lines.innerHTML = '<p>Your cart is empty.</p>';
  state.cart.forEach((l, i) => {
    const { p, v } = variantById(l.variantId);
    const d = document.createElement('div'); d.className = 'line';
    d.innerHTML = `<img src="${asset(v.image)}" alt=""><div class="grow"><b>${p.name}</b><br>${v.colour} · size ${l.size}</div><div>$${p.price}</div><button class="btn">Remove</button>`;
    d.querySelector('button').onclick = () => { state.cart.splice(i, 1); save(); renderCart(); };
    lines.append(d);
  });
  const { colour, size } = findBrackets(state.cart, state.catalog);
  $('#brackets').innerHTML = '';
  for (const b of colour) {
    const d = document.createElement('div'); d.className = 'bracket';
    d.innerHTML = `<div class="chips">${b.variants.map((v) => `<span class="chip" style="background:${v.hex}"></span>`).join('')}</div>
      <div class="grow"><b>${b.variants.length} colours of the ${b.product.name}.</b> <span class="bmsg">Checking what a photo can tell you about these colours…</span></div>
      <button class="primary" disabled>…</button>`;
    $('#brackets').append(d);
    storeCheck(b.product).then((pre) => {
      const worn = !state.preflightOn || offerFor(pre, b.variants.map((v) => v.id));
      d.querySelector('.bmsg').textContent = worn ? "Can't decide? See them all on you, then keep one." : "A try-on image can't separate these colours, so the store shows them as swatches instead.";
      const btn = d.querySelector('button'); btn.disabled = false; btn.textContent = worn ? 'Try them on me' : 'Compare colours';
      btn.onclick = () => (worn ? openKeepOne(b) : openSwatches(b));
    });
  }
  $('#size-note').innerHTML = size.map((s) => `<div class="note"><b>${s.product.name}: ${s.lines.length} sizes.</b> A try-on image can't tell you which size fits, so KeepOne leaves this one to the size chart.</div>`).join('');
  const total = state.cart.reduce((a, l) => a + variantById(l.variantId).p.price, 0);
  $('#total').textContent = state.cart.length ? `Total $${total}` : '';
}

// ---------- Store check (Preflight): the same colour reading, run on the product photos before the button is shown ----------
let readsP = null;
function productReads() {
  readsP = readsP || (async () => {
    const out = {};
    for (const p of state.catalog.products) for (const v of p.variants) out[v.id] = productColour(await pixels(asset(v.image)), 240, 320);
    return out;
  })();
  return readsP;
}
const pre = {};
async function storeCheck(product) {
  if (!pre[product.id]) { const r = await productReads(); pre[product.id] = preflight(product.variants.map((v) => ({ id: v.id, lab: r[v.id].lab, read: r[v.id] }))); }
  return pre[product.id];
}
const productLabs = async (product) => { const r = await productReads(); return product.variants.map((v) => ({ id: v.id, lab: r[v.id].lab })); };
state.preflightOn = localStorage.getItem('preflightOn') !== 'no';

// ---------- KeepOne dialog ----------
let current = null;
const nameOf = (id) => variantById(id).v.colour;
const list = (xs) => (xs.length < 2 ? xs.join('') : xs.slice(0, -1).join(', ') + ' and ' + xs[xs.length - 1]);
function resetResults() {
  for (const id of ['k-verdict', 'k-sugg', 'k-row', 'k-ward', 'k-meas']) $('#' + id).innerHTML = '';
}
function openKeepOne(bracket) {
  current = bracket; state.swatchOnly = false; state.own = null; state.rows = null;
  $('#k-title').textContent = `${bracket.variants.map((v) => v.colour).join(', ')} — which ${bracket.product.name}?`;
  $('#k-step-photo').hidden = false; $('#k-step-results').hidden = true; $('#k-err').textContent = '';
  $('#k-demo').innerHTML = state.catalog.demo_people.map((d) => `<button class="demo" data-id="${d.id}" aria-pressed="false"><img src="${asset(d.image)}" alt="${d.note}">${d.name}<br><small>AI-generated model</small></button>`).join('');
  $('#k-demo').querySelectorAll('.demo').forEach((b) => (b.onclick = () => pickDemo(b.dataset.id)));
  state.file = null; state.demo = null; $('#k-consent').checked = false; ready();
  $('#keepone').showModal();
}
function pickDemo(id) {
  state.demo = id; state.file = null; $('.drop').classList.remove('on');
  $('#k-demo').querySelectorAll('.demo').forEach((b) => b.setAttribute('aria-pressed', b.dataset.id === id)); ready();
}
$('#k-file').onchange = async (e) => {
  const f = e.target.files[0]; if (!f || state.config.static) return;
  state.file = await toJpeg(f, 1600); state.demo = null; $('.drop').classList.add('on');
  $('#k-demo').querySelectorAll('.demo').forEach((b) => b.setAttribute('aria-pressed', false)); ready();
};
$('#k-consent').onchange = ready;
function ready() { $('#k-go').disabled = !($('#k-consent').checked && (state.file || state.demo)); }

// Resize on the device: ≤ 1600 px JPEG keeps every photo well under the API's 4 MB limit.
async function toJpeg(file, max) {
  const bmp = await createImageBitmap(file);
  const k = Math.min(1, max / Math.max(bmp.width, bmp.height));
  const c = new OffscreenCanvas(Math.round(bmp.width * k), Math.round(bmp.height * k));
  c.getContext('2d').drawImage(bmp, 0, 0, c.width, c.height);
  return c.convertToBlob({ type: 'image/jpeg', quality: 0.9 });
}

$('#k-go').onclick = async () => {
  $('#k-go').disabled = true; $('#k-err').textContent = '';
  if (state.config.static && !state.demo) { $('#k-err').textContent = 'Pick one of the two recorded models: own photo needs live mode with a key.'; $('#k-go').disabled = false; return; }
  if (state.config.static) { state.session = 'static'; state.photoUrl = asset(state.catalog.demo_people.find((d) => d.id === state.demo).image); return runAll(current); }
  const q = `consent=yes${state.demo ? `&demo=${state.demo}` : ''}`;
  const r = await fetch(R + `api/session?${q}`, { method: 'POST', body: state.demo ? null : state.file, headers: { 'Content-Type': 'image/jpeg' } });
  const j = await r.json();
  if (!r.ok) { $('#k-err').textContent = j.message; $('#k-go').disabled = false; return; }
  state.session = j.session;
  state.photoUrl = state.demo ? asset(state.catalog.demo_people.find((d) => d.id === state.demo).image) : URL.createObjectURL(state.file);
  runAll(current);
};

const START_FAILED = 'This colour could not be started, so no try-on was made. It costs nothing — please try it again.';
const tryOne = (v) => (state.config.static ? staticTryOn(v)
  : fetch(R + 'api/tryon', { method: 'POST', body: JSON.stringify({ session: state.session, variantId: v.id }) }).then((r) => r.json()));
const swatchLabel = (v) => `<i class="sw" style="background:${v.hex}"></i>${v.colour}`;

function newTile(v, b, suggested) {
  const t = document.createElement('div'); t.className = 'tile wait'; t.dataset.v = v.id;
  t.innerHTML = `<div class="imgbox"><img src="${state.photoUrl}" alt="Waiting for ${v.colour}"><div class="bigsw" style="background:${v.hex}"></div></div>
    <div class="name">${swatchLabel(v)}${suggested ? ' <small>(suggested)</small>' : ''}</div><div class="meta">Dressing you…</div>`;
  $('#k-row').append(t); return t;
}

function fillTile(t, j, v, b) {
  t.classList.remove('wait');
  if (j.status !== 'success') { t.innerHTML = `<div class="name">${swatchLabel(v)}</div><div class="fail">${j.code === 'START_FAILED' || !j.message ? START_FAILED : j.message}</div>`; return; }
  const img = t.querySelector('img');
  img.src = asset(j.result); img.alt = `AI-generated preview of you wearing the ${v.colour} ${b.product.name}`;
  t.querySelector('.meta').insertAdjacentHTML('afterend', '<div class="ai">AI-generated try-on — the real fit may differ</div>');
  t.querySelector('.meta').textContent = j.recorded ? `recorded ${j.ms ? (j.ms / 1000).toFixed(1) + ' s' : ''}` : j.cached ? 'from this session' : `${(j.ms / 1000).toFixed(1)} s`;
  t.querySelector('.name').title = `Swatch = the product colour (${v.hex}); compare it with the garment on you.`;
}

async function runAll(b) {
  $('#k-step-photo').hidden = true; $('#k-step-results').hidden = false; resetResults();
  $('#k-title2').textContent = `${b.product.name} — on you`;
  $('#k-verdict').innerHTML = '<div class="oneline">Dressing you in each colour…</div>';
  state.ok = [];
  const tiles = b.variants.map((v) => newTile(v, b));
  const t0 = performance.now();
  // Colours start one after another (not all at once) and each tile fills in as soon as its result returns. The server's
  // limiter still counts every start and retry against the API's 12-a-minute limit; staggering only avoids a 3-at-once burst.
  const gapMs = state.config.static ? 400 : 1500;
  const results = await runStaggered(b.variants, (v) => tryOne(v), { gapMs, onDone: (j, v, i) => fillTile(tiles[i], j, v, b) });
  console.log('keepone total ms', Math.round(performance.now() - t0));
  state.ok = results.map((j, i) => (j.status === 'success' ? { v: b.variants[i], url: asset(j.result) } : null)).filter(Boolean);
  await measure(b);
}

async function pixels(src, w = 240, h = 320) {
  const img = new Image(); img.crossOrigin = 'anonymous'; img.src = src; await img.decode();
  const c = new OffscreenCanvas(w, h); const g = c.getContext('2d', { willReadFrequently: true });
  g.drawImage(img, 0, 0, w, h); return g.getImageData(0, 0, w, h).data;
}

const keepButtons = (ids, anyway = []) => `<div class="keepbtns">${ids.map((id) => `<button class="primary" data-keep="${id}">Keep ${nameOf(id)}${anyway.includes(id) ? ' anyway' : ''}</button>`).join('')}</div>`;
function wireKeep(b) { $('#k-verdict').querySelectorAll('[data-keep]').forEach((x) => (x.onclick = () => finish(b, variantById(x.dataset.keep).v))); }

// Measure what the shopper actually sees: garment colour in each result against the product photo and against the other colours.
async function measure(b) {
  const ok = state.ok;
  if (ok.length < 2) {   // nothing to compare: plain keep buttons, no claim about the colours
    $('#k-verdict').innerHTML = `<div class="oneline">Fewer than two try-ons came back, so there is nothing to compare. ${ok.length ? 'You can still keep the one you have.' : ''}</div>${keepButtons(ok.map((r) => r.v.id))}`;
    wireKeep(b); return;
  }
  const person = await pixels(state.photoUrl);
  const rows = [];
  for (const r of ok) {
    const g = garmentColourFromDiff(person, await pixels(r.url), 240, 320);
    rows.push({ v: r.v, reading: tileReading(productColour(await pixels(asset(r.v.image)), 240, 320).lab, g) });
  }
  state.rows = rows;
  const ans = answer(rows.map((r) => ({ id: r.v.id, lab: r.reading.onBody })));
  const prodDE = (a, c) => deltaE00(rows.find((r) => r.v.id === a).reading.product, rows.find((r) => r.v.id === c).reading.product);
  rows.forEach((r) => annotateTile(r));
  await renderOutcome(b, { mode: 'worn', ids: rows.map((r) => r.v.id), ans });
  const dbg = ans.pairs.map((p) => `${nameOf(p.a)} vs ${nameOf(p.b)}: product photos ΔE ${prodDE(p.a, p.b).toFixed(1)} (${pairVerdict(prodDE(p.a, p.b))}), on you ΔE ${p.dE.toFixed(1)} (${p.verdict})`);
  const one = rows.map((r) => `${r.v.colour}: lightness ${r.reading.brightness.dL >= 0 ? '+' : '−'}${Math.abs(r.reading.brightness.dL).toFixed(1)} L* against the product photo, colour moved ΔE ${r.reading.shift.toFixed(1)}${r.reading.reliable ? '' : ' (not read reliably: torso box)'}`);
  const id = identityPreserved(rows.map((r) => r.reading.product), rows.map((r) => r.reading.onBody));
  $('#k-meas').innerHTML = `<details class="v debug"><summary>See the measurements (CIEDE2000)</summary>${dbg.concat(one).map((x) => `<div>${x}</div>`).join('')}<div>Each colour stayed closest to its own product photo in ${id.ok} of ${id.n} results.</div></details>`;
  window.__keepone = { rows, answer: ans, identity: id };
}

function annotateTile(r) {
  const t = $(`#k-row .tile[data-v="${r.v.id}"]`); if (!t || t.querySelector('.read')) return;
  const line = tileLine(r.reading);
  t.insertAdjacentHTML('beforeend', `<div class="read">${line.text}${line.pin ? `<div class="pin"><i style="background:${r.v.hex}"></i><span>Product swatch, for comparison</span></div>` : ''}</div>`);
}

// One line, then the buttons. A: the colours are different on this photo. B: they are not, so swatches, another colour, or keep one anyway.
async function renderOutcome(b, { mode, ids, ans }) {
  const verdict = $('#k-verdict'), unres = ans.unresolvedIds, res = ids.filter((i) => !unres.includes(i));
  let html;
  if (ans.kind === 'A') {
    html = `<div class="oneline A"><b>${ids.length === 2 ? 'The two colours are' : `The ${ids.length} colours are`} clearly different on your photo.</b> Pick the one to keep; the others leave your cart.</div>${keepButtons(ids)}`;
  } else {
    const why = mode === 'swatch' ? 'The store did not switch on the photo comparison for these colours, because a try-on image cannot tell them apart.' : 'A try-on image cannot separate them on your photo.';
    html = `<div class="oneline B"><b>${list(unres.map(nameOf))} look too close to choose between.</b> ${why} Compare the swatches in daylight, or keep the one you like for other reasons.${res.length ? ` ${list(res.map(nameOf))} ${res.length === 1 ? 'is' : 'are'} clearly different on your photo.` : ''}</div>`;
    html += keepButtons(ids, unres);
  }
  verdict.innerHTML = html; wireKeep(b);
  // tiles of colours the photo cannot separate show the swatch large instead of the try-on (the try-on stays one click away)
  $('#k-row').querySelectorAll('.tile').forEach((t) => {
    const swatched = unres.includes(t.dataset.v) || mode === 'swatch'; t.classList.toggle('swatched', swatched);
    let tg = t.querySelector('.toggle');
    if (swatched && mode === 'worn' && !tg && t.querySelector('.imgbox img') && !t.classList.contains('wait')) {
      t.insertAdjacentHTML('beforeend', '<button class="link toggle">Show the try-on anyway</button>'); tg = t.querySelector('.toggle');
      tg.onclick = () => { const on = t.classList.toggle('swatched'); tg.textContent = on ? 'Show the try-on anyway' : 'Show the swatch'; };
    }
  });
  // another colour of this product, clearly different from the unresolved ones
  const sg = $('#k-sugg'); sg.innerHTML = '';
  if (ans.kind === 'B') {
    const taken = current.variants.map((v) => v.id).concat(ids), all = await productLabs(b.product), hit = suggest(unres, taken, all);
    if (all.every((c) => taken.includes(c.id))) { /* every colour of this item is already on screen */ } else if (hit) {
      const v = variantById(hit.id).v;
      sg.innerHTML = `<div class="sugg"><i class="big" style="background:${v.hex}"></i><div class="grow"><b>${v.colour} is clearly different</b> from ${list(unres.map(nameOf))} in the product photos (${Math.round(hit.minDE)} ΔE00 or more apart; pairs this far apart stayed clearly different when worn in our recorded tests).</div>
        <button class="primary">${mode === 'worn' ? `See ${v.colour} on me` : `Keep ${v.colour} instead`}</button></div>`;
      sg.querySelector('button').onclick = () => (mode === 'worn' ? addSuggested(b, v) : finish(b, v));
    } else sg.innerHTML = `<div class="sugg none">No other colour of this item is clearly different from ${list(unres.map(nameOf))} (we only suggest colours at least ${SUGGEST_MIN} ΔE00 away in the product photos). Keep the one you like for other reasons.</div>`;
  }
  renderWardrobe(b);
}

async function addSuggested(b, v) {
  const btn = $('#k-sugg button'); btn.disabled = true; btn.textContent = `Dressing you in ${v.colour}…`;
  const t = newTile(v, b, true);
  const j = await tryOne(v); fillTile(t, j, v, b);
  if (j.status === 'success') state.ok.push({ v, url: asset(j.result) });
  await measure(b);
}

// ---------- Colours you already own: colour overlap only, no styling verdict ----------
const OWN = [['Black', '#1b1b1d'], ['Charcoal', '#44474c'], ['Grey', '#8d8f93'], ['White', '#f3f2ef'], ['Cream', '#ece4d0'], ['Beige', '#cdbd9f'], ['Brown', '#6b4a34'], ['Navy', '#26324f'],
  ['Blue', '#3f6fb0'], ['Green', '#4d7a52'], ['Olive', '#6f6a3a'], ['Red', '#b3262e'], ['Burgundy', '#6a1f30'], ['Rust', '#a2512f'], ['Plum', '#5c2b4b'], ['Pink', '#d99aa8']];
const hexLab = (h) => srgbToLab(parseInt(h.slice(1, 3), 16), parseInt(h.slice(3, 5), 16), parseInt(h.slice(5, 7), 16));
function renderWardrobe(b) {
  const el = $('#k-ward');
  if (!el.querySelector('details')) {
    el.innerHTML = `<details class="ward"><summary>Already own something in one of these colours?</summary>
      <p class="fine">Pick a colour you own, or add a photo of the garment on a plain background. KeepOne compares colours only; it does not judge whether they go together.</p>
      <div class="owns">${OWN.map(([n, h]) => `<button class="own" title="${n}" data-n="${n}" data-h="${h}" style="background:${h}" aria-label="${n}"></button>`).join('')}
      <label class="ownfile link">Add a photo<input id="k-own-file" type="file" accept="image/jpeg,image/png" hidden></label></div><div id="k-own-out" class="ownout" aria-live="polite"></div></details>`;
    el.querySelectorAll('.own').forEach((x) => (x.onclick = () => { state.own = { label: `${x.dataset.n.toLowerCase()} one you own`, lab: hexLab(x.dataset.h) }; showOwn(); }));
    $('#k-own-file').onchange = async (e) => {
      const f = e.target.files[0]; if (!f || state.config.static) return;
      const url = URL.createObjectURL(f), r = productColour(await pixels(url), 240, 320);
      if (!photoReadable(r)) { state.own = null; $('#k-own-out').textContent = "We couldn't read a colour from that photo. Use a plain background, or pick a colour chip above."; return; }
      state.own = { label: 'garment in your photo', lab: r.lab }; showOwn();
    };
  }
  if (state.own) showOwn();
}
async function showOwn() {
  const out = $('#k-own-out'); if (!state.own) return;
  const labs = state.swatchOnly || !state.rows ? await productLabs(current.product) : state.rows.map((r) => ({ id: r.v.id, lab: r.reading.product }));
  const hits = labs.map((c) => ({ id: c.id, ...wardrobeCheck(state.own.lab, c.lab) })).filter((h) => h.level !== 'none');
  out.innerHTML = hits.length ? hits.map((h) => `<div class="warn">${nameOf(h.id)} is ${h.level === 'same' ? 'almost the same colour as' : 'close to'} the ${state.own.label} (ΔE ${h.dE.toFixed(1)}).${h.weak ? ' Light neutrals are measured less reliably.' : ''}</div>`).join('')
    : `<div class="fine">None of these colours is close to the ${state.own.label}.</div>`;
}

// ---------- Swatches only: the store's Preflight did not offer the comparison on a photo ----------
async function openSwatches(b) {
  current = b; state.swatchOnly = true; state.rows = null; state.own = null; resetResults();
  $('#k-step-photo').hidden = true; $('#k-step-results').hidden = false;
  $('#k-title2').textContent = `${b.product.name} — the colours side by side`;
  const labs = (await productLabs(b.product)).filter((c) => b.variants.some((v) => v.id === c.id));
  for (const v of b.variants) newTile(v, b).classList.remove('wait');
  $('#k-row').querySelectorAll('.tile').forEach((t) => { t.querySelector('.meta').textContent = 'swatch from the product photo'; });
  $('#keepone').showModal();
  const ans = answer(labs);   // the store sent these to swatches, so whatever the product-photo distance, the answer here is 'cannot be separated on a photo'
  await renderOutcome(b, { mode: 'swatch', ids: b.variants.map((v) => v.id), ans: { ...ans, kind: 'B', unresolved: ans.pairs, unresolvedIds: b.variants.map((v) => v.id) } });
}

function staticTryOn(v) {
  const rec = manifest?.results.find((x) => x.person === state.demo && x.variant === v.id);
  return rec ? { status: 'success', result: rec.file, ms: rec.ms, recorded: rec.t } : { status: 'failed', message: 'No recorded try-on for this model and colour.' };
}

function finish(b, v) {
  const mine = state.cart.filter((l) => variantById(l.variantId)?.p.id === b.product.id), size = mine[0]?.size || 'M', wasIn = mine.some((l) => l.variantId === v.id);
  state.cart = keepOne(state.cart, state.catalog, b.product.id, v.id);
  if (!state.cart.some((l) => l.variantId === v.id)) state.cart.push({ variantId: v.id, size });   // a suggested colour that was not in the cart yet
  save();
  if (!state.config.static && state.session) fetch(R + `api/session?session=${state.session}`, { method: 'DELETE' });
  $('#keepone').close(); renderCart();
  const left = wasIn ? mine.length - 1 : mine.length;
  const d = document.createElement('div'); d.className = 'done';
  d.innerHTML = `Kept <b>${v.colour}</b>. ${left} other colour${left === 1 ? '' : 's'} left your cart before anything shipped.`;
  $('#brackets').prepend(d);
}

// ---------- Seller: Preflight ----------
let pfProduct = null, evalRec = null, evalRules = null;
async function renderSeller() {
  pfProduct = pfProduct || state.catalog.products[0].id;
  $('#pf-on').checked = state.preflightOn; $('#pf-on').onchange = (e) => { state.preflightOn = e.target.checked; localStorage.setItem('preflightOn', e.target.checked ? 'yes' : 'no'); renderSeller(); };
  $('#pf-products').innerHTML = state.catalog.products.map((p) => `<button class="link tab" aria-pressed="${p.id === pfProduct}" data-p="${p.id}">${p.name}</button>`).join('');
  $('#pf-products').querySelectorAll('.tab').forEach((x) => (x.onclick = () => { pfProduct = x.dataset.p; renderSeller(); }));
  evalRec = evalRec || await fetch(R + 'analysis/results/tryon_eval_v2b.json').then((r) => (r.ok ? r.json() : null)).catch(() => null);
  evalRules = evalRules || await fetch(R + 'analysis/results/rules_eval_v1.json').then((r) => (r.ok ? r.json() : null)).catch(() => null);
  const p = state.catalog.products.find((x) => x.id === pfProduct), res = await storeCheck(p), reads = await productReads();
  const key = (a, c) => [a, c].sort().join('|');
  const recorded = (a, c) => (evalRec?.carts || []).filter((x) => x.product === pfProduct).map((x) => x.pairs.find((q) => key(q.a, q.b) === key(a, c))).filter(Boolean);
  const label = { 'on-body': 'Offer the comparison on the shopper’s photo', swatch: 'Swatches instead of a try-on', rejected: 'Cannot be tried on: a photo is not readable' };
  const rows = res.pairs.map((q) => {
    const rec = recorded(q.a, q.b);
    return `<tr><td>${swatchLabel(variantById(q.a).v)} – ${swatchLabel(variantById(q.b).v)}</td><td>${q.dE.toFixed(1)}</td><td><span class="dec ${q.decision}">${label[q.decision]}</span></td>
      <td>${rec.length ? rec.map((x) => x.onBody.toFixed(1)).join(' / ') + ` <small>(${pairVerdict(rec[0].onBody)})</small>` : '—'}</td></tr>`;
  }).join('');
  const unread = p.variants.filter((v) => !photoReadable(reads[v.id])).map((v) => v.colour);
  const worn = !state.preflightOn || res.offer;
  $('#pf-body').innerHTML = `<table class="pf"><thead><tr><th>Colour pair</th><th>Product photos ΔE00</th><th>Decision</th><th>Recorded on-body ΔE00 (Model A / B)</th></tr></thead><tbody>${rows}</tbody></table>
    ${unread.length ? `<p class="warn">Photo not readable for ${list(unread)}: it needs a plain background and the garment filling a fair part of the frame.</p>` : '<p class="fine">All product photos of this item are readable.</p>'}
    <div class="shopper">On the shopper’s cart this item shows the button <b>${worn ? 'Try them on me' : 'Compare colours'}</b>${state.preflightOn ? '' : ' (Preflight switched off: the button is always shown)'}.</div>
    ${evalRules ? `<p class="fine">Recorded check of this rule on the 18 recorded try-ons (no new call): ${evalRules.summary.P_preflight.on_body_clear_on_body} of the pairs sent to the shopper’s photo were clearly different on the body; ${evalRules.summary.P_preflight.unresolved_pairs_sent_to_swatch} of the pairs a photo could not separate were sent to swatches; ${evalRules.summary.P_preflight.clear_pairs_lost_to_swatch} of the clearly different pairs went to swatches as well. The ${SUGGEST_MIN} ΔE00 line was set from these same pairs.</p>` : ''}`;
}

boot();
