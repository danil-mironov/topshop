import { qrSvg } from '/qr.js';
import { MODES, planTrip, routeUrl } from '/trip.js';

const $ = (sel, root = document) => root.querySelector(sel);

const esc = (s) =>
  String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);

// Product data comes from store websites: only allow real http(s) links and images.
const safeUrl = (u) => {
  try {
    const url = new URL(u);
    return url.protocol === 'https:' || url.protocol === 'http:' ? url.href : null;
  } catch {
    return null;
  }
};

const money = new Intl.NumberFormat('ru-RU', { maximumFractionDigits: 2 });
const rub = (v) => `${money.format(v)} ₽`;
const UNIT = { kg: 'кг', l: 'л', pcs: 'шт' };
const UNIT_WORD = { kg: 'килограмм', l: 'литр', pcs: 'штуку' };
const unitText = (u) => (u ? `${money.format(u.value)} ₽/${UNIT[u.base]}` : '');
const group = (base) => (base === 'pcs' ? 'pcs' : 'mass');
const distanceText = (km) => (km < 1 ? `${Math.round(km * 1000)} м` : `${money.format(+km.toFixed(1))} км`);
// A pin in Yandex Maps (opens the app on a phone, the website on a computer);
// without coordinates, a search for the store's address.
const mapUrl = (p) => {
  const [lat, lon] = [p.lat, p.lon].map((v) => (v == null || v === '' ? NaN : Number(v)));
  return Number.isFinite(lat) && Number.isFinite(lon)
    ? `https://yandex.ru/maps/?pt=${lon},${lat}&z=17&l=map`
    : `https://yandex.ru/maps/?text=${encodeURIComponent(p.query ?? p.address ?? '')}`;
};
const mapLink = (p, text) =>
  `<a class="map-link" href="${esc(mapUrl(p))}" target="_blank" rel="noopener noreferrer" title="Открыть в Яндекс Картах">${text}</a>`;
const plural = (n, one, few, many) => {
  const m10 = n % 10;
  const m100 = n % 100;
  if (m10 === 1 && m100 !== 11) return one;
  if (m10 >= 2 && m10 <= 4 && (m100 < 12 || m100 > 14)) return few;
  return many;
};

// the app runs on this computer (not opened from a phone over Wi-Fi)
const onThisComputer = ['localhost', '127.0.0.1', '[::1]'].includes(location.hostname);

const state = {
  settings: null,
  data: null, // { query, stores, items, tookMs }: filled in chain by chain, as they answer
  pending: new Set(), // chains that have not answered yet
  error: null,
  lastQuery: '',
  extension: null, // { version } once the TopShop extension for Chrome says hello
  extensionInfo: null, // { version, dir } of the extension folder that comes with the app
  sort: localStorage.getItem('sortBy') || 'price', // the price of a pack first; per kg / l is the second choice
  maxKm: Number(localStorage.getItem('maxKm')) || null, // only shops this close to home
  onlyPrimary: localStorage.getItem('onlyPrimary') !== '0',
  onlyStock: localStorage.getItem('onlyStock') !== '0',
  only: null, // the store picked on its card: the list shows only its products
  cart: [], // products put in the cart, as the app's server keeps them (the same on the phone)
  cartError: null,
};

async function api(path, options = {}) {
  const res = await fetch(path, {
    ...options,
    headers: options.body ? { 'Content-Type': 'application/json' } : undefined,
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || `Ошибка ${res.status}`);
  return data;
}

/* ---------- filtering & sorting ---------- */

function dominantGroup(items) {
  const counts = {};
  for (const i of items) if (i.unitPrice) counts[group(i.unitPrice.base)] = (counts[group(i.unitPrice.base)] || 0) + 1;
  return Object.entries(counts).sort((a, b) => b[1] - a[1])[0]?.[0] ?? null;
}

function sortItems(items, how = state.sort) {
  // special kinds (baby milk, quail eggs) after the usual ones, as in the per-kg sort
  if (how === 'price') return [...items].sort((a, b) => Boolean(a.variety) - Boolean(b.variety) || a.price - b.price);
  const g = dominantGroup(items);
  const comparable = (i) => (i.unitPrice && group(i.unitPrice.base) === g ? 0 : 1);
  return [...items].sort((a, b) => {
    const ca = comparable(a);
    const cb = comparable(b);
    if (ca !== cb) return ca - cb;
    if (Boolean(a.variety) !== Boolean(b.variety)) return a.variety ? 1 : -1; // quail eggs after chicken eggs
    return ca === 0 ? a.unitPrice.value - b.unitPrice.value : a.price - b.price;
  });
}

// When nothing found looks like exactly what was asked for (a brand, say), every relevant product counts.
function primaryTest() {
  const any = (state.data?.items ?? []).some((i) => i.primary);
  return (i) => !any || i.primary;
}

// How far from home you can buy the product, in km: the shop its prices come from, or for
// Fix Price the nearest shop that has it. null: delivery, or prices for the whole city.
function distanceOf(i) {
  if (i.stock) return i.stock.none ? Infinity : i.stock.distanceKm;
  const km = state.data?.stores.find((s) => s.id === i.storeId)?.place?.distanceKm;
  return Number.isFinite(km) ? km : null;
}

function filteredItems({ ignoreHidden = false, ignoreDistance = false } = {}) {
  let items = state.data?.items ?? [];
  if (!ignoreHidden && state.only) items = items.filter((i) => i.storeId === state.only);
  if (!ignoreDistance && state.maxKm) items = items.filter((i) => (distanceOf(i) ?? 0) <= state.maxKm);
  if (state.onlyPrimary) items = items.filter(primaryTest());
  if (state.onlyStock) items = items.filter((i) => i.inStock !== false);
  return items;
}

// Items that may compete for "cheapest": in stock and not a special kind
// (quail eggs vs chicken eggs). Falls back to everything if nothing is left.
function comparablePool(items) {
  const inStock = items.filter((i) => i.inStock !== false);
  const regular = inStock.filter((i) => !i.variety);
  return regular.length ? regular : inStock.length ? inStock : items;
}

/* ---------- rendering ---------- */

function priceBlock(i) {
  return `<div class="price">
    ${i.oldPrice ? `<s>${rub(i.oldPrice)}</s>` : ''}<b>${rub(i.price)}</b>
    ${i.unitPrice ? `<small>${unitText(i.unitPrice)}</small>` : ''}
  </div>`;
}

function thumb(i) {
  const src = safeUrl(i.image);
  return src
    ? `<img class="thumb" src="${esc(src)}" alt="" loading="lazy" referrerpolicy="no-referrer">`
    : `<div class="thumb thumb--empty">🛍️</div>`;
}

function chainColor(id) {
  return state.settings?.chains.find((c) => c.id === id)?.color ?? '#888';
}

const chainName = (id) => state.settings?.chains.find((c) => c.id === id)?.name ?? id;

function itemTags(i) {
  const tags = [`<span class="tag tag--store" style="background:${esc(chainColor(i.storeId))}">${esc(i.storeName)}</span>`];
  if (i.size) tags.push(`<span>${esc(i.size)}</span>`);
  if (i.inStock === false) tags.push('<span class="tag tag--out">нет в наличии</span>');
  if (i.cardPrice) tags.push('<span class="tag tag--promo">по карте</span>');
  else if (i.oldPrice) tags.push('<span class="tag tag--promo">акция</span>');
  if (i.variety) {
    tags.push(
      '<span class="tag" title="Особый вид товара (перепелиные, детские, безлактозные…) — не участвует в выборе самого выгодного">вне сравнения</span>',
    );
  }
  for (const t of i.tags ?? []) if (!/по карте|спеццена/i.test(t)) tags.push(`<span class="tag">${esc(t)}</span>`);
  return tags.join('');
}

// Fix Price: the nearest store that has the product in stock.
function stockLine(i) {
  const s = i.stock;
  if (!s) return '';
  if (s.none) return '<div class="item__stock muted">нет ни в одном магазине города</div>';
  const more = s.nearby > 1 ? ` · ещё ${s.nearby - 1} ${plural(s.nearby - 1, 'магазин', 'магазина', 'магазинов')} рядом` : '';
  return `<div class="item__stock">Есть в магазине ${mapLink(s, `📍 ${esc(s.address)}`)}
    <span class="muted">· ${distanceText(s.distanceKm)} · ${esc(s.count)} шт${more}</span></div>`;
}

// Where to buy it: the nearest store that has it, or the store the chain's prices come from.
function whereLine(i) {
  if (i.stock) return stockLine(i);
  const place = state.data?.stores.find((s) => s.id === i.storeId)?.place;
  if (!place) return '';
  const km = Number.isFinite(place.distanceKm) ? ` <span class="muted">· ${distanceText(place.distanceKm)}</span>` : '';
  return `<div class="item__stock">В магазине ${mapLink(place, `📍 ${esc(place.address ?? 'на карте')}`)}${km}</div>`;
}

// Пятёрочка and Перекрёсток answer through the TopShop extension: the one in this Chrome, or,
// on the phone, the one in Chrome on the computer the app runs on (the app asks it).
const bridgeReady = () => Boolean(state.extension || state.settings?.relay);
// The extension knows the app only at this port (see extension/manifest.json): another copy of
// the app on this computer, on another port, has neither the extension nor the phone's searches.
const EXTENSION_PORT = '3030';

// Chains without a card: those that need the extension, and those whose prices we cannot get.
function renderChainNotes(chains) {
  const notes = [];
  const bridged = chains.filter((c) => c.bridge);
  if (bridged.length && !bridgeReady()) {
    const names = bridged.map((c) => esc(c.name)).join(' и ');
    const usual = `http://localhost:${EXTENSION_PORT}/${location.search}`;
    notes.push(
      !onThisComputer
        ? `<p>${names} — когда на компьютере запущен Chrome с расширением TopShop.</p>`
        : location.port !== EXTENSION_PORT
          ? `<p>${names} — только в TopShop по адресу <a href="${esc(usual)}">localhost:${EXTENSION_PORT}</a>: расширение работает с ним, а не с этой копией приложения.</p>`
          : `<p>${names} — через расширение для Chrome. <button type="button" class="link-btn" data-open-settings="extension">Как подключить</button></p>`,
    );
  }
  const blocked = chains.filter((c) => c.unavailable);
  if (blocked.length) {
    notes.push(`<details><summary>Нет цен: ${blocked.map((c) => esc(c.name)).join(', ')}</summary>
      <ul>${blocked.map((c) => `<li><b>${esc(c.name)}</b> — ${esc(c.unavailable)}</li>`).join('')}</ul></details>`);
  }
  const box = $('#chainNotes');
  const open = box.querySelector('details')?.open; // keep the list open across re-renders
  box.innerHTML = notes.join('');
  if (open) box.querySelector('details').open = true;
}

function renderStores() {
  const box = $('#stores');
  const chains = state.settings?.chains ?? [];
  const byId = Object.fromEntries((state.data?.stores ?? []).map((s) => [s.id, s]));
  const visible = filteredItems({ ignoreHidden: true });
  const g = dominantGroup(comparablePool(visible));
  const bestPerStore = {};
  for (const c of chains) {
    const own = visible.filter((i) => i.storeId === c.id);
    if (own.length) bestPerStore[c.id] = sortItems(comparablePool(own), state.sort)[0];
  }

  // which store has the cheapest product overall: by the pack, or per kg / l, as the list is sorted
  const bests = Object.values(bestPerStore);
  const winner = (
    state.sort === 'price'
      ? bests.sort((a, b) => a.price - b.price)
      : bests.filter((i) => i.unitPrice && group(i.unitPrice.base) === g).sort((a, b) => a.unitPrice.value - b.unitPrice.value)
  )[0]?.storeId;

  renderChainNotes(chains);

  box.innerHTML = chains
    .filter((c) => !c.unavailable && (!c.bridge || bridgeReady()))
    .map((c) => {
      const r = byId[c.id];
      const shop = r?.shop ?? c.shop;
      const place = r?.place ?? c.place;
      const solo = state.only === c.id;
      const km = place?.distanceKm;
      const far = Boolean(state.maxKm) && Number.isFinite(km) && km > state.maxKm;
      const off = (Boolean(state.only) && !solo) || far;
      const distance = Number.isFinite(km) ? distanceText(km) : c.delivery ? 'доставка' : '';
      let line = shop ? '' : '&nbsp;';
      let cls = '';
      let found = '';
      if (state.pending.has(c.id)) line = 'ищу…';
      else if (r?.status === 'error') {
        cls = 'store--error';
        line = `ошибка: ${esc(r.message)}`;
      } else if (far) line = `дальше ${state.maxKm} км от дома`;
      else if (r?.status === 'ok') {
        // the package price of this store's best buy; price per kg/l next to it for comparison
        const best = bestPerStore[c.id];
        const n = visible.filter((i) => i.storeId === c.id).length;
        found = n ? `${n} ${plural(n, 'товар', 'товара', 'товаров')} · ` : '';
        line = best
          ? `<span class="store__price">${esc(rub(best.price))}</span>${best.unitPrice && group(best.unitPrice.base) === g ? ` <span class="muted">· ${esc(unitText(best.unitPrice))}</span>` : ''}`
          : 'ничего не нашлось';
      }
      const isWinner = !state.pending.size && winner === c.id && !off;
      // the whole card picks the store (the button stretches over it); the address opens the map
      return `<div class="store ${cls} ${off ? 'store--off' : ''} ${solo ? 'store--solo' : ''} ${isWinner ? 'store--winner' : ''}">
        ${isWinner ? '<span class="store__badge">дешевле всех</span>' : ''}
        <div class="store__name"><span class="store__dot" style="background:${esc(c.color)}"></span><button type="button"
          class="store__toggle" data-store="${esc(c.id)}" aria-pressed="${solo}"
          title="${solo ? 'Показать все магазины' : 'Показать товары только этого магазина'}">${esc(c.name)}</button>${distance ? `<span class="store__dist">${distance}</span>` : ''}</div>
        <div class="store__line">${line}</div>
        <div class="store__shop" title="${esc(shop ?? '')}">${esc(found)}${place ? mapLink(place, esc(shop ?? place.address ?? 'на карте')) : esc(shop ?? '')}</div>
      </div>`;
    })
    .join('');
}

// The top pick follows the sort: the cheapest pack, or the lowest price per kg / l.
// The other one goes into the line under it.
function renderBest(items) {
  const box = $('#best');
  const pool = comparablePool(items);
  const byPrice = sortItems(pool, 'price')[0];
  const byUnit = sortItems(pool, 'unit').find((i) => i.unitPrice);
  const [top, other] = state.sort === 'price' ? [byPrice, byUnit] : [byUnit, byPrice];
  if (!top) {
    box.hidden = true;
    return null;
  }
  const link = safeUrl(top.url);
  const label = state.sort === 'price' ? 'Дешевле всего · за упаковку' : `Выгоднее всего · по цене за ${UNIT_WORD[top.unitPrice.base]}`;
  let extra = '';
  if (other && other.id !== top.id) {
    extra =
      state.sort === 'price'
        ? `Выгоднее всего за ${UNIT_WORD[other.unitPrice.base]}: <b>${unitText(other.unitPrice)}</b> —
            ${esc(other.name)} (${esc(other.storeName)}, ${rub(other.price)})`
        : `Самая низкая цена за упаковку: <b>${rub(other.price)}</b> —
            ${esc(other.name)} (${esc(other.storeName)}${other.unitPrice ? `, ${unitText(other.unitPrice)}` : ''})`;
  }
  box.hidden = false;
  box.innerHTML = `
    ${thumb(top)}
    <div>
      <div class="best__label">${label}</div>
      <div class="best__name">${link ? `<a href="${esc(link)}" target="_blank" rel="noopener noreferrer">${esc(top.name)}</a>` : esc(top.name)}</div>
      <div class="item__meta">${itemTags(top)}</div>
      ${whereLine(top)}
    </div>
    <div class="best__price">
      <b>${rub(top.price)}</b>
      <span class="muted">${top.oldPrice ? `<s>${rub(top.oldPrice)}</s>${top.unitPrice ? ' · ' : ''}` : ''}${unitText(top.unitPrice)}</span>
      <div class="best__buy">${buyControl(top)}</div>
    </div>
    ${extra ? `<div class="best__extra muted">${extra}</div>` : ''}`;
  return top;
}

function renderResults() {
  const box = $('#results');
  const controls = $('#controls');

  if (state.error) {
    controls.hidden = true;
    $('#best').hidden = true;
    box.innerHTML = `<div class="empty"><b>Не получилось найти</b><br>${esc(state.error)}</div>`;
    return;
  }
  if (!state.data) {
    controls.hidden = true;
    $('#best').hidden = true;
    box.innerHTML = `<div class="empty"><b>Напишите, что хотите купить</b><br>
      Сравню цены в магазинах рядом с вами и покажу, где выгоднее — с пересчётом на килограмм или литр.</div>`;
    return;
  }

  const items = sortItems(filteredItems());
  if (!items.length && state.pending.size) {
    controls.hidden = true;
    $('#best').hidden = true;
    box.innerHTML = '<p class="hint">Спрашиваю магазины…</p>' + '<div class="skeleton"></div>'.repeat(5);
    return;
  }
  const best = renderBest(items);
  controls.hidden = false;
  $('#sort').value = state.sort;
  $('#maxKm').value = state.maxKm ? String(state.maxKm) : '';
  $('#onlyPrimary').checked = state.onlyPrimary;
  $('#onlyStock').checked = state.onlyStock;

  const inStore = (i) => !state.only || i.storeId === state.only;
  const total = state.data.items.filter(inStore).length;
  $('#storeFilter').hidden = !state.only;
  $('#storeFilter').innerHTML = state.only
    ? `только ${esc(chainName(state.only))} · <button type="button" class="link-btn" data-show-all>все магазины</button>`
    : '';
  const waiting = [...state.pending].map(chainName);
  // stores that did not understand a query in Latin letters were asked in Russian ones
  const asRussian = [...new Set(state.data.stores.map((s) => s.searchedAs).filter(Boolean))];
  $('#countText').textContent =
    `${items.length} из ${total} ${plural(total, 'товара', 'товаров', 'товаров')} · ${(state.data.tookMs / 1000).toFixed(1)} с` +
    (asRussian.length ? ` · также искал «${asRussian.join('», «')}»` : '') +
    (waiting.length ? ` · ещё ищу: ${waiting.join(', ')}` : '');

  if (!items.length) {
    const farther = state.maxKm ? filteredItems({ ignoreDistance: true }).length : 0;
    const hiddenBySimilar = state.onlyPrimary && total > 0;
    box.innerHTML = `<div class="empty"><b>Ничего не нашлось</b><br>
      ${
        farther
          ? `Ближе ${state.maxKm} км от дома нет, дальше есть ${farther} — <button type="button" class="link-btn" data-any-distance>показать</button>`
          : hiddenBySimilar
            ? `Есть ${total} похожих — <button type="button" class="link-btn" data-show-similar>показать</button>`
            : 'Попробуйте написать иначе, например без марки или процента жирности.'
      }</div>`;
    return;
  }

  const rows = items.map((i) => {
    const link = safeUrl(i.url);
    const cls = ['item', best && i.id === best.id ? 'item--winner' : '', i.inStock === false ? 'item--out' : ''].join(' ');
    // the product link stretches over the whole row; the store address inside opens the map
    const name = link
      ? `<a class="item__link" href="${esc(link)}" target="_blank" rel="noopener noreferrer">${esc(i.name)}</a>`
      : esc(i.name);
    return `<div class="${cls}">
      ${thumb(i)}
      <div class="item__body"><div class="item__name">${name}</div><div class="item__meta">${itemTags(i)}</div>${whereLine(i)}</div>
      <div class="item__side">${priceBlock(i)}${buyControl(i)}</div>
    </div>`;
  });

  const isPrimary = primaryTest();
  const similar = state.data.items.filter((i) => inStore(i) && !isPrimary(i)).length;
  if (state.onlyPrimary && similar) {
    rows.push(`<p class="hint">Скрыто похожих товаров: ${similar} (например, «молочный коктейль» при поиске «молоко»).
      <button type="button" class="link-btn" data-show-similar>Показать</button></p>`);
  }
  box.innerHTML = rows.join('');
}

function renderRecent() {
  const recent = JSON.parse(localStorage.getItem('recent') || '[]');
  const examples = ['молоко', 'гречка', 'яйца', 'бананы', 'сыр', 'масло сливочное'];
  const list = recent.length ? recent : examples;
  $('#recent').innerHTML = list.map((q) => `<button type="button" class="chip" data-q="${esc(q)}">${esc(q)}</button>`).join('');
}

function renderLocation() {
  const loc = state.settings?.location;
  if (!loc) return;
  $('#locationText').textContent = loc.isDefault ? 'Указать адрес' : loc.label;
  $('#defaultBanner').hidden = !loc.isDefault;
}

function render() {
  renderLocation();
  renderCartButton();
  renderStores();
  renderResults();
}

/* ---------- the TopShop extension for Chrome: Пятёрочка and Перекрёсток ---------- */
// Their sites do not answer programs, only browsers. The extension asks them from this
// Chrome and passes the products here through window messages (see extension/bridge.js).

const bridge = { waiting: new Map(), seq: 0 };

window.addEventListener('message', (e) => {
  if (e.source !== window || e.origin !== location.origin) return;
  const m = e.data;
  if (m?.topshop === 'hello') {
    const first = !state.extension;
    state.extension = { version: String(m.version ?? '') };
    if (first) onExtension();
  } else if (m?.topshop === 'response' && bridge.waiting.has(m.id)) {
    bridge.waiting.get(m.id)(m);
    bridge.waiting.delete(m.id);
  }
});
window.postMessage({ topshop: 'ping' }, location.origin);

function askExtension(chain, q, timeoutMs = 45000) {
  const { lat, lon } = state.settings.location;
  return new Promise((resolve, reject) => {
    const id = `${Date.now()}-${++bridge.seq}`;
    const timer = setTimeout(() => {
      bridge.waiting.delete(id);
      reject(new Error('расширение не ответило вовремя'));
    }, timeoutMs);
    bridge.waiting.set(id, (m) => {
      clearTimeout(timer);
      m.ok ? resolve(m.data) : reject(new Error(m.error || 'ошибка расширения'));
    });
    window.postMessage({ topshop: 'request', id, op: 'search', chain: chain.id, q, lat, lon }, location.origin);
  });
}

// What the extension found goes to the app's server, which reads it like any other chain's answer.
async function searchViaExtension(chain, q) {
  let ext;
  try {
    ext = await askExtension(chain, q);
  } catch (e) {
    ext = { error: e.message };
  }
  return api('/api/search/store', { method: 'POST', body: JSON.stringify({ store: chain.id, q, ext }) });
}

// The extension said hello after the page had already searched: ask its chains now.
function onExtension() {
  render();
  if (dialog.open) loadExtensionInfo();
  if (!state.data || state.error) return;
  const chains = (state.settings?.chains ?? []).filter(
    (c) => c.bridge && !state.pending.has(c.id) && !state.data.stores.some((s) => s.id === c.id && s.status !== 'bridge'),
  );
  if (chains.length) searchChains(searchSeq, state.lastQuery, chains);
}

/* ---------- actions ---------- */

let searchSeq = 0; // a newer search makes the answers to an older one stale

function runSearch(q) {
  q = q.trim().replace(/\s+/g, ' ');
  if (!q) return;
  const seq = ++searchSeq;
  if (q !== state.lastQuery) state.only = null; // a new product: every store again
  state.lastQuery = q;
  state.error = null;
  state.data = { query: q, stores: [], items: [], tookMs: 0, started: performance.now() };
  state.pending = new Set();
  $('#q').value = q;
  syncClear();
  history.replaceState(null, '', `?q=${encodeURIComponent(q)}`);
  const recent = [q, ...JSON.parse(localStorage.getItem('recent') || '[]').filter((x) => x !== q)].slice(0, 8);
  localStorage.setItem('recent', JSON.stringify(recent));
  renderRecent();
  // without the extension here the app asks the one on the computer, or says it is not there
  const chains = (state.settings?.chains ?? []).filter((c) => !c.unavailable);
  searchChains(seq, q, chains);
}

// Asks every chain separately and shows each one as soon as it answers:
// some answer in a second, some take ten.
async function searchChains(seq, q, chains) {
  for (const c of chains) state.pending.add(c.id);
  render();
  let failed = 0;
  let lastError = null;
  await Promise.all(
    chains.map(async (c) => {
      let result;
      try {
        result =
          c.bridge && state.extension
            ? await searchViaExtension(c, q)
            : await api(`/api/search/store?store=${encodeURIComponent(c.id)}&q=${encodeURIComponent(q)}`);
        // the extension here said hello while the app was looking for one on the computer
        if (c.bridge && state.extension && result.store?.status === 'bridge' && seq === searchSeq) result = await searchViaExtension(c, q);
        // little for a query in Latin letters: the server suggests asking again in Russian letters
        const exact = (r) => r.items?.filter((i) => i.primary).length ?? 0;
        for (const alt of (c.bridge && state.extension && result.store?.retry) || []) {
          if (seq !== searchSeq || exact(result) >= 5) break;
          const again = await searchViaExtension(c, alt);
          if (again.store?.status === 'ok' && exact(again) > exact(result)) result = { ...again, store: { ...again.store, searchedAs: alt } };
        }
      } catch (e) {
        failed++;
        lastError = e;
        result = { store: { id: c.id, name: c.name, color: c.color, status: 'error', message: e.message, count: 0 }, items: [] };
      }
      if (seq !== searchSeq) return;
      if (c.bridge && !state.extension && state.settings) state.settings.relay = result.store.status !== 'bridge';
      state.data.stores = [...state.data.stores.filter((s) => s.id !== c.id), result.store];
      state.data.items = [...state.data.items.filter((i) => i.storeId !== c.id), ...result.items];
      state.data.tookMs = performance.now() - state.data.started;
      state.pending.delete(c.id);
      render();
    }),
  );
  // not a single answer: the app's own server is not running
  if (seq === searchSeq && chains.length && failed === chains.length && !state.data.items.length) {
    state.error = lastError?.message ?? 'сервер приложения не отвечает';
    render();
  }
}

async function loadSettings() {
  state.settings = await api('/api/settings');
  render();
  renderCart(); // the route starts from home
}

/* ---------- settings dialog ---------- */

const dialog = $('#settings');

function renderSettingsInfo() {
  const s = state.settings;
  if (!s) return;
  $('#currentAddr').innerHTML = s.location.isDefault
    ? '<span class="muted">Сейчас: центр Москвы (адрес не указан)</span>'
    : `Сейчас: <b>${esc(s.location.label)}</b>`;
  $('#otherChains').innerHTML = s.chains
    .filter((c) => c.id !== 'magnit' && !c.unavailable)
    .map((c) => {
      const shop = c.bridge
        ? state.extension
          ? 'магазин по вашему адресу подбирает расширение'
          : state.settings.relay
            ? 'через расширение в Chrome на компьютере'
            : onThisComputer
              ? 'нужно расширение для Chrome (ниже)'
              : 'нужен Chrome с расширением на компьютере'
        : (c.shop ?? '');
      const km = Number.isFinite(c.place?.distanceKm) ? `${distanceText(c.place.distanceKm)}, ` : '';
      return `<div><b>${esc(c.name)}</b> — <span class="muted">${esc(shop)}</span>${c.place ? ` · ${km}${mapLink(c.place, 'на карте')}` : ''}</div>`;
    })
    .join('');
}

async function loadMagnitStores() {
  const box = $('#magnitStores');
  box.innerHTML = '<span class="muted">Ищу магазины рядом…</span>';
  try {
    const stores = await api('/api/stores/magnit');
    const current = state.settings?.stores?.magnit?.code;
    box.innerHTML = stores.length
      ? stores
          .map(
            (s) => `<div class="list__row">
              <button type="button" data-magnit="${esc(s.code)}" aria-pressed="${s.code === current}">
                ${esc(s.address)} <small>${esc(s.title)} · ${distanceText(s.distanceKm)}</small>
              </button>
              ${Number.isFinite(s.lat) ? mapLink(s, 'карта') : ''}
            </div>`,
          )
          .join('')
      : '<span class="muted">Рядом магазинов Магнит не нашлось.</span>';
  } catch (e) {
    box.innerHTML = `<span class="error">${esc(e.message)}</span>`;
  }
}

// Links for opening the app on a phone, and a QR code of the first one (Tailscale if it is on).
// Shown only on the computer the app runs on.
const PHONE_VIA = {
  tailscale: 'Откуда угодно — через Tailscale',
  wifi: 'Дома — в той же Wi-Fi сети',
};

async function loadPhoneLinks() {
  const section = $('#phoneSection');
  section.hidden = !onThisComputer;
  if (section.hidden) return;
  try {
    const { lan, links } = await api('/api/access');
    const tailscale = links.some((l) => l.via === 'tailscale');
    $('#phoneLinks').innerHTML = links.length
      ? `<div class="phone-qr">${qrSvg(links[0].url)}
          <p>Наведите камеру телефона на код — откроется TopShop.
          ${
            tailscale
              ? 'Работает откуда угодно, пока на телефоне включён Tailscale (тот же аккаунт), а этот компьютер не спит.'
              : 'Работает в той же Wi-Fi сети.'
          }</p></div>
        ${links
          .map(
            (l) => `<div class="phone-link__via">${PHONE_VIA[l.via]}</div>
              <div class="phone-link"><code>${esc(l.url)}</code><button type="button" class="btn btn--small" data-copy="${esc(l.url)}">Скопировать</button></div>`,
          )
          .join('')}
        ${tailscale ? '' : '<p class="muted">Чтобы открывать не только дома, включите Tailscale на этом компьютере и на телефоне (один аккаунт) — здесь появится ссылка, которая работает откуда угодно.</p>'}
        <p class="muted">В ссылках ключ: без него приложение на других устройствах не откроется. Не пересылайте их чужим.</p>`
      : lan
        ? '<p class="muted">Компьютер не подключён ни к Wi-Fi, ни к Tailscale.</p>'
        : '<p class="muted">Запустите приложение командой <code>npm run lan</code> — здесь появится QR-код для телефона: дома по Wi-Fi, а с Tailscale — откуда угодно.</p>';
  } catch (e) {
    $('#phoneLinks').innerHTML = `<span class="error">${esc(e.message)}</span>`;
  }
}

// How to add the extension, or that it is there.
async function loadExtensionInfo() {
  const box = $('#extensionInfo');
  if (!state.extensionInfo && onThisComputer) state.extensionInfo = await api('/api/extension').catch(() => null);
  const latest = state.extensionInfo?.version;
  if (state.extension) {
    const outdated = latest && state.extension.version && latest !== state.extension.version;
    box.innerHTML = `<p>✅ Расширение подключено: цены Пятёрочки и Перекрёстка приходят из вашего Chrome${
      state.settings?.relay ? ', и на телефон тоже, пока Chrome запущен' : ''
    }.</p>
      ${outdated ? `<p class="muted">Есть новая версия (${esc(latest)}): на странице <code>chrome://extensions</code> нажмите ↻ у «TopShop» и обновите эту страницу.</p>` : ''}`;
    return;
  }
  if (!onThisComputer) {
    box.innerHTML = state.settings?.relay
      ? '<p>✅ Цены Пятёрочки и Перекрёстка приходят через Chrome на компьютере.</p>'
      : '<p class="muted">Их цены приходят через Chrome с расширением TopShop на компьютере. Сейчас он не отвечает: запустите Chrome на компьютере.</p>';
    return;
  }
  const dir = state.extensionInfo?.dir;
  box.innerHTML = `<p class="muted">Их сайты отвечают только браузеру, а не программам. Расширение спрашивает их из вашего Chrome,
      как будто вы открыли сайт сами, и передаёт сюда только найденные товары.</p>
    <ol class="steps">
      <li>Откройте в Chrome адрес <code>chrome://extensions</code> и включите «Режим разработчика» (справа вверху).</li>
      <li>Нажмите «Загрузить распакованное расширение» и выберите папку
        ${dir ? `<span class="phone-link"><code>${esc(dir)}</code><button type="button" class="btn btn--small" data-copy="${esc(dir)}">Скопировать</button></span>
          <span class="muted">На Mac в окне выбора нажмите ⌘⇧G и вставьте путь.</span>` : '<code>extension</code> в папке TopShop.'}</li>
      <li>Обновите эту страницу.</li>
    </ol>
    <p class="muted">Если сайт попросит пройти проверку, откройте его в Chrome и пройдите её сами: расширение проверки не обходит.</p>`;
}

function openSettings(section) {
  renderSettingsInfo();
  $('#addrResults').innerHTML = '';
  dialog.showModal();
  const loading = Promise.all([loadMagnitStores(), loadPhoneLinks(), loadExtensionInfo()]);
  // scroll once the lists above have their final height
  if (section) loading.then(() => $(`#${section}Section`)?.scrollIntoView({ block: 'start', behavior: 'smooth' }));
}

async function applyLocation(body) {
  $('#addrResults').innerHTML = '<span class="muted">Сохраняю и ищу ближайшие магазины…</span>';
  try {
    state.settings = await api('/api/location', { method: 'POST', body: JSON.stringify(body) });
    $('#addrResults').innerHTML = '';
    renderSettingsInfo();
    render();
    await loadMagnitStores();
    if (state.lastQuery) runSearch(state.lastQuery);
  } catch (e) {
    $('#addrResults').innerHTML = `<span class="error">${esc(e.message)}</span>`;
  }
}

let geocodeResults = [];

$('#addrForm').addEventListener('submit', async (e) => {
  e.preventDefault();
  const q = $('#addr').value.trim();
  const box = $('#addrResults');
  box.innerHTML = '<span class="muted">Ищу адрес…</span>';
  try {
    geocodeResults = await api(`/api/geocode?q=${encodeURIComponent(q)}`);
    box.innerHTML = geocodeResults.length
      ? geocodeResults
          .map((r, idx) => `<button type="button" data-addr="${idx}">${esc(r.label)}<small>${esc(r.details)}</small></button>`)
          .join('')
      : '<span class="muted">Адрес не нашёлся. Попробуйте «Москва, Тверская 7» — город, улица, дом.</span>';
  } catch (err) {
    box.innerHTML = `<span class="error">${esc(err.message)}</span>`;
  }
});

$('#geoBtn').addEventListener('click', () => {
  if (!navigator.geolocation) {
    $('#addrResults').innerHTML = '<span class="error">Браузер не умеет определять местоположение.</span>';
    return;
  }
  $('#addrResults').innerHTML = '<span class="muted">Жду разрешения браузера…</span>';
  navigator.geolocation.getCurrentPosition(
    (pos) => applyLocation({ lat: pos.coords.latitude, lon: pos.coords.longitude }),
    (err) => {
      $('#addrResults').innerHTML = `<span class="error">Не удалось определить местоположение (${esc(err.message)}). Введите адрес вручную.</span>`;
    },
    { enableHighAccuracy: false, timeout: 15000 },
  );
});

dialog.addEventListener('click', async (e) => {
  if (e.target.closest('[data-close]')) return dialog.close();
  if (e.target === dialog) {
    if (outside(dialog, e)) dialog.close();
    return;
  }
  const copy = e.target.closest('[data-copy]');
  if (copy) {
    navigator.clipboard
      .writeText(copy.dataset.copy)
      .then(() => (copy.textContent = 'Скопировано'))
      .catch(() => (copy.textContent = 'Не вышло — выделите и скопируйте'));
    return;
  }
  const addr = e.target.closest('[data-addr]');
  if (addr) {
    const r = geocodeResults[Number(addr.dataset.addr)];
    if (r) applyLocation({ lat: r.lat, lon: r.lon, label: r.label, city: r.city });
    return;
  }
  const shop = e.target.closest('[data-magnit]');
  if (shop) {
    try {
      state.settings = await api('/api/stores/magnit', { method: 'POST', body: JSON.stringify({ code: shop.dataset.magnit }) });
      for (const b of dialog.querySelectorAll('[data-magnit]')) b.setAttribute('aria-pressed', String(b === shop));
      renderSettingsInfo();
      render();
      if (state.lastQuery) runSearch(state.lastQuery);
    } catch (err) {
      $('#magnitStores').insertAdjacentHTML('afterbegin', `<span class="error">${esc(err.message)}</span>`);
    }
  }
});

/* ---------- the cart ---------- */
// Products picked in particular shops. The app's server keeps the cart, so the computer and the
// phone see the same one. A change shows at once; the changes go to the server one by one.

const cartDialog = $('#cart');
const inCart = (id) => state.cart.find((i) => i.id === id);

// What goes into the cart with a product: its price now and the shop to buy it in.
function cartEntry(i) {
  const store = state.data?.stores.find((s) => s.id === i.storeId);
  const chain = state.settings?.chains.find((c) => c.id === i.storeId);
  const stock = i.stock && !i.stock.none ? i.stock : null; // Fix Price: the nearest shop that has it
  return {
    id: i.id,
    storeId: i.storeId,
    storeName: i.storeName,
    name: i.name,
    price: i.price,
    oldPrice: i.oldPrice ?? null,
    cardPrice: Boolean(i.cardPrice),
    unitPrice: i.unitPrice ?? null,
    size: i.size ?? null,
    image: i.image ?? null,
    url: i.url ?? null,
    place: stock
      ? { address: stock.address, lat: stock.lat, lon: stock.lon, distanceKm: stock.distanceKm }
      : (store?.place ?? chain?.place ?? null),
    shop: stock ? null : (store?.shop ?? chain?.shop ?? null),
    qty: 1,
  };
}

function stepper(item, plus = `data-cart-qty="${item.qty + 1}" data-id="${esc(item.id)}"`) {
  return `<span class="qty" role="group" aria-label="В корзине: ${item.qty}">
    <button type="button" data-cart-qty="${item.qty - 1}" data-id="${esc(item.id)}" title="${item.qty > 1 ? 'Меньше' : 'Убрать из корзины'}">−</button>
    <span>${item.qty}</span>
    <button type="button" ${plus} title="Больше"${item.qty >= 99 ? ' disabled' : ''}>+</button>
  </span>`;
}

// In the search results "+" puts the product in once more, at the price it has now.
function buyControl(i) {
  const had = inCart(i.id);
  return had ? stepper(had, `data-buy="${esc(i.id)}"`) : `<button type="button" class="buy" data-buy="${esc(i.id)}">В корзину</button>`;
}

function renderCartButton() {
  const n = state.cart.length;
  $('#cartCount').hidden = !n;
  $('#cartCount').textContent = String(n);
  $('#cartBtn').setAttribute('aria-label', n ? `Корзина: ${n} ${plural(n, 'товар', 'товара', 'товаров')}` : 'Корзина');
}

let cartQueue = Promise.resolve();
let cartWaiting = 0; // changes the server has not answered yet

function showCart() {
  render();
  renderCart();
}

// `guess` shows the change at once; the server's answer to the last change is what stays.
function changeCart(path, body, guess) {
  state.cart = guess(state.cart.map((i) => ({ ...i })));
  state.cartError = null;
  showCart();
  cartWaiting++;
  cartQueue = cartQueue.then(async () => {
    let answer = null;
    try {
      answer = await api(path, { method: 'POST', body: JSON.stringify(body) });
    } catch (e) {
      state.cartError = `Корзина не сохранилась: ${e.message}`;
    }
    if (--cartWaiting) return;
    if (answer) state.cart = answer.items;
    else await loadCart();
    showCart();
  });
}

async function loadCart() {
  try {
    const { items } = await api('/api/cart');
    if (!cartWaiting) state.cart = items;
  } catch (e) {
    state.cartError = `Корзина не загрузилась: ${e.message}`;
  }
  showCart();
}

function putInCart(id) {
  const item = state.data?.items.find((i) => i.id === id);
  if (!item) return;
  const entry = cartEntry(item);
  changeCart('/api/cart/add', entry, (cart) => {
    const same = cart.find((i) => i.id === id);
    if (same) Object.assign(same, entry, { qty: Math.min(99, same.qty + 1), done: false });
    else cart.push({ ...entry, done: false, addedAt: Date.now() });
    return cart;
  });
}

function setQty(id, qty) {
  changeCart('/api/cart/update', { id, qty }, (cart) =>
    qty > 0 ? cart.map((i) => (i.id === id ? { ...i, qty } : i)) : cart.filter((i) => i.id !== id),
  );
}

function cartRow(i) {
  const link = safeUrl(i.url);
  const name = link ? `<a href="${esc(link)}" target="_blank" rel="noopener noreferrer">${esc(i.name)}</a>` : esc(i.name);
  const price = i.qty > 1 ? `${rub(i.price)} × ${i.qty} = <b>${rub(i.price * i.qty)}</b>` : `<b>${rub(i.price)}</b>`;
  return `<li class="cart-item${i.done ? ' cart-item--done' : ''}">
    <input type="checkbox" class="cart-item__check" data-cart-done="${esc(i.id)}"${i.done ? ' checked' : ''} title="Уже взял" aria-label="Уже взял: ${esc(i.name)}">
    ${thumb(i)}
    <div class="cart-item__body">
      <div class="cart-item__name">${name}</div>
      <div class="cart-item__price">${i.size ? `<span class="muted">${esc(i.size)}</span> · ` : ''}${price}${i.cardPrice ? ' <span class="tag tag--promo">по карте</span>' : ''}</div>
    </div>
    ${stepper(i)}
  </li>`;
}

// One shop (a number on the route), or a chain that needs no walk: delivery, prices of the city.
function cartShop(g, n) {
  const p = g.place;
  const km = Number.isFinite(p?.distanceKm) ? ` <span class="muted">· ${distanceText(p.distanceKm)}</span>` : '';
  const where = p
    ? `${mapLink(p, `📍 ${esc(g.shop ?? p.address ?? 'на карте')}`)}${km}`
    : `<span class="muted">${esc(g.shop ?? 'магазин не известен')}</span>`;
  return `<section class="cart-shop">
    <div class="cart-shop__head">
      ${n ? `<span class="cart-shop__n" title="${n}-й на маршруте">${n}</span>` : ''}
      <span class="store__dot" style="background:${esc(chainColor(g.storeId))}"></span>
      <b class="cart-shop__name">${esc(g.storeName)}</b>
      <span class="cart-shop__sum">${rub(g.total)}</span>
    </div>
    <div class="cart-shop__where">${where}</div>
    <ul class="cart-items">${g.items.map(cartRow).join('')}</ul>
  </section>`;
}

let clearAsked = 0; // "Очистить корзину" asks once more before it empties the cart
const askingToClear = () => Date.now() - clearAsked < 4000;

function renderCart() {
  if (!cartDialog.open) return;
  const box = $('#cartBody');
  const error = state.cartError ? `<p class="error">${esc(state.cartError)}</p>` : '';
  if (!state.cart.length) {
    box.innerHTML = `${error}<div class="empty"><b>Корзина пуста</b><br>
      Нажмите «В корзину» у товара в поиске — он появится здесь вместе с магазином, где его купить.</div>`;
    return;
  }
  const loc = state.settings?.location;
  const home = loc && !loc.isDefault ? loc : null;
  const { stops, rest, total } = planTrip(state.cart, home);
  const n = state.cart.length;
  const taken = state.cart.filter((i) => i.done).length;
  const shops = stops.length ? ` · ${stops.length} ${plural(stops.length, 'магазин', 'магазина', 'магазинов')}` : '';
  const along = stops.length === 1 ? 'до магазина' : `по ${stops.length} магазинам`;
  const route = stops.length
    ? `<div class="route">
        <div class="route__title">${home ? `Маршрут из дома ${along} и обратно` : `Маршрут ${along} от того места, где вы сейчас`}</div>
        <div class="route__modes">${MODES.map(
          (m) => `<a class="route__mode" href="${esc(routeUrl(home, stops, m.id))}" target="_blank" rel="noopener noreferrer"><span aria-hidden="true">${m.icon}</span>${m.label}</a>`,
        ).join('')}</div>
      </div>`
    : '';
  box.innerHTML = `${error}
    <p class="cart__sum"><b>${rub(total)}</b> · ${n} ${plural(n, 'товар', 'товара', 'товаров')}${shops}${taken ? ` · взято ${taken}` : ''}</p>
    ${route}
    ${stops.map((g, k) => cartShop(g, k + 1)).join('')}
    ${rest.length ? `<h3>Не в маршруте</h3>${rest.map((g) => cartShop(g, 0)).join('')}` : ''}
    <div class="cart__actions">
      ${taken ? `<button type="button" class="link-btn" data-cart-clear="done">Убрать отмеченные (${taken})</button>` : ''}
      <button type="button" class="link-btn link-btn--danger" data-cart-clear="all">${askingToClear() ? 'Точно очистить? Нажмите ещё раз' : 'Очистить корзину'}</button>
    </div>
    <p class="cart__note muted">Цены — те, что были, когда товар попал в корзину. Галочкой отмечайте, что уже взяли:
      корзина одна на компьютере и на телефоне.</p>`;
}

function openCart() {
  state.cartError = null;
  cartDialog.showModal();
  renderCart();
  loadCart(); // it may have changed on the phone
}

// a click on the dimmed backdrop closes a dialog; a click on its own padding does not
function outside(el, e) {
  const r = el.getBoundingClientRect();
  return e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom;
}

$('#cartBtn').addEventListener('click', openCart);

cartDialog.addEventListener('click', (e) => {
  if (e.target.closest('[data-close]') || (e.target === cartDialog && outside(cartDialog, e))) return cartDialog.close();
  const clear = e.target.closest('[data-cart-clear]');
  if (!clear) return;
  if (clear.dataset.cartClear === 'done') {
    changeCart('/api/cart/clear', { done: true }, (cart) => cart.filter((i) => !i.done));
  } else if (askingToClear()) {
    clearAsked = 0;
    changeCart('/api/cart/clear', {}, () => []);
  } else {
    clearAsked = Date.now();
    renderCart();
    setTimeout(renderCart, 4100);
  }
});

// a tick: already picked up in the shop
cartDialog.addEventListener('change', (e) => {
  const box = e.target.closest('[data-cart-done]');
  if (!box) return;
  const { cartDone: id } = box.dataset;
  const done = box.checked;
  changeCart('/api/cart/update', { id, done }, (cart) => cart.map((i) => (i.id === id ? { ...i, done } : i)));
});

// back to the app after a while: the cart may have changed on the other device
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'visible') loadCart();
});

/* ---------- wiring ---------- */

$('#searchForm').addEventListener('submit', (e) => {
  e.preventDefault();
  runSearch($('#q').value);
});

// × in the search field: phones do not draw one of their own
function syncClear() {
  $('#clearQ').hidden = !$('#q').value;
}
$('#q').addEventListener('input', syncClear);
$('#clearQ').addEventListener('click', () => {
  $('#q').value = '';
  syncClear();
  $('#q').focus();
});

document.addEventListener('click', (e) => {
  const buy = e.target.closest('[data-buy]');
  if (buy) return putInCart(buy.dataset.buy);
  const qty = e.target.closest('[data-cart-qty]');
  if (qty) return setQty(qty.dataset.id, Number(qty.dataset.cartQty));
  const chip = e.target.closest('[data-q]');
  if (chip) return runSearch(chip.dataset.q);
  const opener = e.target.closest('[data-open-settings], #locationBtn');
  if (opener) return openSettings(opener.dataset.openSettings || null);
  if (e.target.closest('[data-show-similar]')) {
    state.onlyPrimary = false;
    localStorage.setItem('onlyPrimary', '0');
    return render();
  }
  // a store's card leaves only its products in the list; the same card again brings back every store
  const store = e.target.closest('[data-store]');
  if (store) {
    state.only = state.only === store.dataset.store ? null : store.dataset.store;
    return render();
  }
  if (e.target.closest('[data-show-all]')) {
    state.only = null;
    return render();
  }
  if (e.target.closest('[data-any-distance]')) {
    state.maxKm = null;
    localStorage.removeItem('maxKm');
    return render();
  }
});

$('#sort').addEventListener('change', (e) => {
  state.sort = e.target.value;
  localStorage.setItem('sortBy', state.sort);
  render();
});
$('#maxKm').addEventListener('change', (e) => {
  state.maxKm = Number(e.target.value) || null;
  state.maxKm ? localStorage.setItem('maxKm', String(state.maxKm)) : localStorage.removeItem('maxKm');
  render();
});
$('#onlyPrimary').addEventListener('change', (e) => {
  state.onlyPrimary = e.target.checked;
  localStorage.setItem('onlyPrimary', state.onlyPrimary ? '1' : '0');
  render();
});
$('#onlyStock').addEventListener('change', (e) => {
  state.onlyStock = e.target.checked;
  localStorage.setItem('onlyStock', state.onlyStock ? '1' : '0');
  render();
});

localStorage.removeItem('hiddenStores'); // the old "hide this store" setting, replaced by state.only
localStorage.removeItem('sort'); // the old sort setting: per kg / l was the default then
renderRecent();
render();
loadCart();
loadSettings()
  .then(() => {
    const q = new URLSearchParams(location.search).get('q');
    if (q) runSearch(q);
  })
  .catch((e) => {
    state.error = `Сервер приложения не отвечает: ${e.message}`;
    render();
  });
