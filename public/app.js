import { findBrackets, keepOne } from './bracket.js';
import { runStaggered, plainWord } from './stagger.js';
import { srgbToLab, deltaE00, productColour, garmentColourFromDiff, pairVerdict, identityPreserved } from './colour.js';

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
  }
  const m = state.config.mode;
  $('#mode').innerHTML = m === 'live' ? `Clothsy try-on: <b>live</b>${state.config.credits != null ? ` · ${state.config.credits} credits left` : ''}`
    : m === 'replay' ? `Clothsy try-on: <b>recorded</b> real results from ${state.config.recorded}` : 'Clothsy try-on: <b>not configured</b>';
  renderShop(); save();
  if (location.hash === '#cart') show('cart');
}

function show(which) {
  $('#shop').hidden = which !== 'shop'; $('#cart').hidden = which !== 'cart';
  if (which === 'cart') renderCart();
  history.replaceState(null, '', which === 'cart' ? '#cart' : '#');
}
$('#nav-shop').onclick = () => show('shop');
$('#nav-cart').onclick = () => show('cart');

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
      <div class="grow"><b>${b.variants.length} colours of the ${b.product.name}.</b> Can't decide? See them all on you, then keep one.</div>
      <button class="primary">Try them on me</button>`;
    d.querySelector('button').onclick = () => openKeepOne(b);
    $('#brackets').append(d);
  }
  $('#size-note').innerHTML = size.map((s) => `<div class="note"><b>${s.product.name}: ${s.lines.length} sizes.</b> A try-on image can't tell you which size fits, so KeepOne leaves this one to the size chart.</div>`).join('');
  const total = state.cart.reduce((a, l) => a + variantById(l.variantId).p.price, 0);
  $('#total').textContent = state.cart.length ? `Total $${total}` : '';
}

// ---------- KeepOne dialog ----------
let current = null;
function openKeepOne(bracket) {
  current = bracket;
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
  const f = e.target.files[0]; if (!f) return;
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
  if (state.config.static) { state.session = 'static'; state.photoUrl = asset(state.catalog.demo_people.find((d) => d.id === state.demo).image); return runAll(current); }
  const q = `consent=yes${state.demo ? `&demo=${state.demo}` : ''}`;
  const r = await fetch(R + `api/session?${q}`, { method: 'POST', body: state.demo ? null : state.file, headers: { 'Content-Type': 'image/jpeg' } });
  const j = await r.json();
  if (!r.ok) { $('#k-err').textContent = j.message; $('#k-go').disabled = false; return; }
  state.session = j.session;
  state.photoUrl = state.demo ? asset(state.catalog.demo_people.find((d) => d.id === state.demo).image) : URL.createObjectURL(state.file);
  runAll(current);
};

async function runAll(b) {
  $('#k-step-photo').hidden = true; $('#k-step-results').hidden = false;
  $('#k-title2').textContent = `${b.product.name} — on you`;
  $('#k-verdicts').innerHTML = '';
  const row = $('#k-row'); row.innerHTML = '';
  const tiles = b.variants.map((v) => {
    const t = document.createElement('div'); t.className = 'tile wait';
    t.innerHTML = `<img src="${state.photoUrl}" alt="Waiting for ${v.colour}"><div class="name"><i class="sw" style="background:${v.hex}"></i>${v.colour}</div><div class="meta">Dressing you…</div>`;
    row.append(t); return t;
  });
  const t0 = performance.now();
  // Colours start one after another (not all at once) and each tile fills in as soon as its result returns. The server's
  // limiter still counts every start and retry against the API's 12-a-minute limit; staggering only avoids a 3-at-once burst.
  const START_FAILED = 'This colour could not be started, so no try-on was made. It costs nothing — please try it again.';
  const gapMs = state.config.static ? 400 : 1500;
  const results = await runStaggered(b.variants, async (v) => (state.config.static ? staticTryOn(v)
      : await fetch(R + 'api/tryon', { method: 'POST', body: JSON.stringify({ session: state.session, variantId: v.id }) }).then((r) => r.json())),
    { gapMs, onDone: (j, v, i) => {
    const t = tiles[i]; t.classList.remove('wait');
    if (j.status !== 'success') { t.innerHTML = `<div class="name"><i class="sw" style="background:${v.hex}"></i>${v.colour}</div><div class="fail">${j.code === 'START_FAILED' || !j.message ? START_FAILED : j.message}</div>`; return; }
    const img = t.querySelector('img');
    img.src = asset(j.result); img.alt = `AI-generated preview of you wearing the ${v.colour} ${b.product.name}`;
    if (!t.querySelector('.ai')) t.querySelector('.meta').insertAdjacentHTML('afterend', '<div class="ai">AI-generated try-on — the real fit may differ</div>');
    t.querySelector('.meta').textContent = j.recorded ? `recorded ${j.ms ? (j.ms / 1000).toFixed(1) + ' s' : ''}` : j.cached ? 'from this session' : `${(j.ms / 1000).toFixed(1)} s`;
    const sw = t.querySelector('.name'); if (!sw.querySelector('.sw')) sw.insertAdjacentHTML('afterbegin', `<i class="sw" style="background:${v.hex}"></i>`);
    t.querySelector('.name').title = `Swatch = the product colour (${v.hex}); compare it with the garment on you.`;
    const keep = document.createElement('button'); keep.className = 'primary'; keep.textContent = `Keep ${v.colour}`;
    keep.onclick = () => finish(b, v); t.append(keep);
  } }).then((js) => js.map((j, i) => (j.status === 'success' ? { v: b.variants[i], url: asset(j.result) } : null)));
  console.log('keepone total ms', Math.round(performance.now() - t0));
  measure(b, results.filter(Boolean));
}

async function pixels(src, w = 240, h = 320) {
  const img = new Image(); img.crossOrigin = 'anonymous'; img.src = src; await img.decode();
  const c = new OffscreenCanvas(w, h); const g = c.getContext('2d', { willReadFrequently: true });
  g.drawImage(img, 0, 0, w, h); return g.getImageData(0, 0, w, h).data;
}

// Measure what the shopper actually sees: garment colour in each result, then every pair's CIEDE2000 distance.
async function measure(b, ok) {
  if (ok.length < 2) return;
  const person = await pixels(state.photoUrl);
  const rendered = [], products = [];
  for (const r of ok) {
    rendered.push((garmentColourFromDiff(person, await pixels(r.url), 240, 320)).lab);
    products.push(productColour(await pixels(asset(r.v.image)), 240, 320).lab);
  }
  const out = [], dbg = [];
  for (let i = 0; i < ok.length; i++) for (let j = i + 1; j < ok.length; j++) {
    const dE = deltaE00(rendered[i], rendered[j]); const verdict = pairVerdict(dE);
    const dP = deltaE00(products[i], products[j]); const vp = pairVerdict(dP);
    const a = ok[i].v.colour, c = ok[j].v.colour;
    out.push(`<div class="v ${verdict}"><b>${a} vs ${c}</b>: on you they ${verdict === 'look-alike' ? '' : 'are '}${plainWord(verdict)}${verdict === 'look-alike' ? '. A photo can\'t settle this pair — compare the swatches in daylight, or keep the one you like for other reasons.' : verdict === 'subtle' ? '. Check the swatches too.' : '.'}
      <div class="sbs"><span>Product photos: <b>${plainWord(vp)}</b></span><span>On you: <b>${plainWord(verdict)}</b></span></div></div>`);
    dbg.push(`${a} vs ${c}: product photos ΔE ${dP.toFixed(1)} (${vp}), on you ΔE ${dE.toFixed(1)} (${verdict})`);
  }
  const id = identityPreserved(products, rendered);
  out.push(`<div class="v">Each colour stayed closest to its own product photo in ${id.ok} of ${id.n} results.</div>`);
  out.push(`<details class="v debug"><summary>Measurements (CIEDE2000)</summary>${dbg.map((x) => `<div>${x}</div>`).join('')}</details>`);
  $('#k-verdicts').innerHTML = out.join('');
  window.__keepone = { rendered, products, identity: id };
}

function staticTryOn(v) {
  const rec = manifest?.results.find((x) => x.person === state.demo && x.variant === v.id);
  return rec ? { status: 'success', result: rec.file, ms: rec.ms, recorded: rec.t } : { status: 'failed', message: 'No recorded try-on for this model and colour.' };
}

function finish(b, v) {
  const before = state.cart.length;
  state.cart = keepOne(state.cart, state.catalog, b.product.id, v.id); save();
  if (!state.config.static) fetch(R + `api/session?session=${state.session}`, { method: 'DELETE' });
  $('#keepone').close(); renderCart();
  const d = document.createElement('div'); d.className = 'done';
  d.innerHTML = `Kept <b>${v.colour}</b>. ${before - state.cart.length} other colour${before - state.cart.length === 1 ? '' : 's'} left your cart before anything shipped.`;
  $('#brackets').prepend(d);
}

boot();
