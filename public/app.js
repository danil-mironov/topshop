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
const unitText = (u) => (u ? `${money.format(u.value)} ₽/${UNIT[u.base]}` : '');
const group = (base) => (base === 'pcs' ? 'pcs' : 'mass');
const plural = (n, one, few, many) => {
  const m10 = n % 10;
  const m100 = n % 100;
  if (m10 === 1 && m100 !== 11) return one;
  if (m10 >= 2 && m10 <= 4 && (m100 < 12 || m100 > 14)) return few;
  return many;
};

const state = {
  settings: null,
  data: null,
  loading: false,
  error: null,
  lastQuery: '',
  sort: localStorage.getItem('sort') || 'unit',
  onlyPrimary: localStorage.getItem('onlyPrimary') !== '0',
  onlyStock: localStorage.getItem('onlyStock') !== '0',
  hidden: new Set(JSON.parse(localStorage.getItem('hiddenStores') || '[]')),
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
  if (how === 'price') return [...items].sort((a, b) => a.price - b.price);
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

function filteredItems({ ignoreHidden = false } = {}) {
  let items = state.data?.items ?? [];
  if (!ignoreHidden) items = items.filter((i) => !state.hidden.has(i.storeId));
  if (state.onlyPrimary) items = items.filter((i) => i.primary);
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

function renderStores() {
  const box = $('#stores');
  const chains = state.settings?.chains ?? [];
  const byId = Object.fromEntries((state.data?.stores ?? []).map((s) => [s.id, s]));
  const visible = filteredItems({ ignoreHidden: true });
  const g = dominantGroup(comparablePool(visible));
  const bestPerStore = {};
  for (const c of chains) {
    const own = visible.filter((i) => i.storeId === c.id);
    if (own.length) bestPerStore[c.id] = sortItems(comparablePool(own), 'unit')[0];
  }

  // which store has the cheapest comparable product overall
  const winner = Object.values(bestPerStore)
    .filter((i) => i.unitPrice && group(i.unitPrice.base) === g)
    .sort((a, b) => a.unitPrice.value - b.unitPrice.value)[0]?.storeId;

  box.innerHTML = chains
    .map((c) => {
      const r = byId[c.id];
      const shop = r?.shop ?? c.shop;
      const off = state.hidden.has(c.id);
      if (c.unavailable) {
        return `<div class="store store--unavailable" title="${esc(c.unavailable)}">
          <div class="store__name"><span class="store__dot" style="background:${esc(c.color)}"></span>${esc(c.name)}</div>
          <div class="store__line">нет доступа ⓘ</div>
          <div class="store__shop">сайт закрыт антибот-защитой</div>
        </div>`;
      }
      let line = shop ? '' : '&nbsp;';
      let cls = '';
      if (state.loading) line = 'ищу…';
      else if (r?.status === 'error') {
        cls = 'store--error';
        line = `ошибка: ${esc(r.message)}`;
      } else if (r?.status === 'ok') {
        const best = bestPerStore[c.id];
        const n = visible.filter((i) => i.storeId === c.id).length;
        line = best
          ? `${n} ${plural(n, 'товар', 'товара', 'товаров')} · от <span class="store__price">${esc(best.unitPrice && group(best.unitPrice.base) === g ? unitText(best.unitPrice) : rub(best.price))}</span>`
          : 'ничего не нашлось';
      }
      const isWinner = !state.loading && winner === c.id && !off;
      return `<button type="button" class="store ${cls} ${off ? 'store--off' : ''} ${isWinner ? 'store--winner' : ''}"
          data-store="${esc(c.id)}" title="${off ? 'Показать товары этого магазина' : 'Скрыть товары этого магазина'}">
        ${isWinner ? '<span class="store__badge">дешевле всех</span>' : ''}
        <div class="store__name"><span class="store__dot" style="background:${esc(c.color)}"></span>${esc(c.name)}</div>
        <div class="store__line">${line}</div>
        <div class="store__shop" title="${esc(shop ?? '')}">${esc(shop ?? '')}</div>
      </button>`;
    })
    .join('');
}

function renderBest(items) {
  const box = $('#best');
  const pool = comparablePool(items);
  const byUnit = sortItems(pool, 'unit').find((i) => i.unitPrice);
  if (!byUnit) {
    box.hidden = true;
    return null;
  }
  const byPrice = sortItems(pool, 'price')[0];
  const link = safeUrl(byUnit.url);
  box.hidden = false;
  box.innerHTML = `
    ${thumb(byUnit)}
    <div>
      <div class="best__label">Выгоднее всего</div>
      <div class="best__name">${link ? `<a href="${esc(link)}" target="_blank" rel="noopener noreferrer">${esc(byUnit.name)}</a>` : esc(byUnit.name)}</div>
      <div class="item__meta">${itemTags(byUnit)}</div>
    </div>
    <div class="best__price">
      <b>${unitText(byUnit.unitPrice)}</b>
      <span class="muted">${byUnit.oldPrice ? `<s>${rub(byUnit.oldPrice)}</s> ` : ''}${rub(byUnit.price)} за упаковку</span>
    </div>
    ${
      byPrice && byPrice.id !== byUnit.id
        ? `<div class="best__extra muted">Самая низкая цена за упаковку: <b>${rub(byPrice.price)}</b> —
            ${esc(byPrice.name)} (${esc(byPrice.storeName)}${byPrice.unitPrice ? `, ${unitText(byPrice.unitPrice)}` : ''})</div>`
        : ''
    }`;
  return byUnit;
}

function renderResults() {
  const box = $('#results');
  const controls = $('#controls');

  if (state.loading) {
    controls.hidden = true;
    $('#best').hidden = true;
    box.innerHTML = '<p class="hint">Спрашиваю магазины…</p>' + '<div class="skeleton"></div>'.repeat(5);
    return;
  }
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
  const best = renderBest(items);
  controls.hidden = false;
  $('#sort').value = state.sort;
  $('#onlyPrimary').checked = state.onlyPrimary;
  $('#onlyStock').checked = state.onlyStock;

  const total = state.data.items.filter((i) => !state.hidden.has(i.storeId)).length;
  $('#countText').textContent = `${items.length} из ${total} ${plural(total, 'товара', 'товаров', 'товаров')} · ${(state.data.tookMs / 1000).toFixed(1)} с`;

  if (!items.length) {
    const hiddenBySimilar = state.onlyPrimary && total > 0;
    box.innerHTML = `<div class="empty"><b>Ничего не нашлось</b><br>
      ${hiddenBySimilar ? `Есть ${total} похожих — <button type="button" class="link-btn" data-show-similar>показать</button>` : 'Попробуйте написать иначе, например без марки или процента жирности.'}</div>`;
    return;
  }

  const rows = items.map((i) => {
    const link = safeUrl(i.url);
    const tag = link ? 'a' : 'div';
    const attrs = link ? ` href="${esc(link)}" target="_blank" rel="noopener noreferrer"` : '';
    const cls = ['item', best && i.id === best.id ? 'item--winner' : '', i.inStock === false ? 'item--out' : ''].join(' ');
    return `<${tag} class="${cls}"${attrs}>
      ${thumb(i)}
      <div><div class="item__name">${esc(i.name)}</div><div class="item__meta">${itemTags(i)}</div></div>
      ${priceBlock(i)}
    </${tag}>`;
  });

  const similar = state.data.items.filter((i) => !state.hidden.has(i.storeId) && !i.primary).length;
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
  renderStores();
  renderResults();
}

/* ---------- actions ---------- */

async function runSearch(q) {
  q = q.trim();
  if (!q) return;
  state.lastQuery = q;
  state.loading = true;
  state.error = null;
  $('#q').value = q;
  history.replaceState(null, '', `?q=${encodeURIComponent(q)}`);
  const recent = [q, ...JSON.parse(localStorage.getItem('recent') || '[]').filter((x) => x !== q)].slice(0, 8);
  localStorage.setItem('recent', JSON.stringify(recent));
  renderRecent();
  render();
  try {
    state.data = await api(`/api/search?q=${encodeURIComponent(q)}`);
  } catch (e) {
    state.data = null;
    state.error = e.message;
  } finally {
    state.loading = false;
    render();
  }
}

async function loadSettings() {
  state.settings = await api('/api/settings');
  render();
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
    .filter((c) => c.id !== 'magnit')
    .map((c) => `<div><b>${esc(c.name)}</b> — <span class="muted">${esc(c.unavailable ? 'нет доступа: сайт закрыт антибот-защитой' : c.shop ?? '')}</span></div>`)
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
            (s) => `<button type="button" data-magnit="${esc(s.code)}" aria-pressed="${s.code === current}">
              ${esc(s.address)} <small>${esc(s.title)} · ${s.distanceKm < 1 ? `${Math.round(s.distanceKm * 1000)} м` : `${money.format(s.distanceKm)} км`}</small>
            </button>`,
          )
          .join('')
      : '<span class="muted">Рядом магазинов Магнит не нашлось.</span>';
  } catch (e) {
    box.innerHTML = `<span class="error">${esc(e.message)}</span>`;
  }
}

function openSettings() {
  renderSettingsInfo();
  $('#addrResults').innerHTML = '';
  dialog.showModal();
  loadMagnitStores();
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
    // a click on the dimmed backdrop closes the dialog; a click on its own padding does not
    const r = dialog.getBoundingClientRect();
    const inside = e.clientX >= r.left && e.clientX <= r.right && e.clientY >= r.top && e.clientY <= r.bottom;
    if (!inside) dialog.close();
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

/* ---------- wiring ---------- */

$('#searchForm').addEventListener('submit', (e) => {
  e.preventDefault();
  runSearch($('#q').value);
});

document.addEventListener('click', (e) => {
  const chip = e.target.closest('[data-q]');
  if (chip) return runSearch(chip.dataset.q);
  if (e.target.closest('[data-open-settings], #locationBtn')) return openSettings();
  if (e.target.closest('[data-show-similar]')) {
    state.onlyPrimary = false;
    localStorage.setItem('onlyPrimary', '0');
    return render();
  }
  const store = e.target.closest('[data-store]');
  if (store) {
    const id = store.dataset.store;
    state.hidden.has(id) ? state.hidden.delete(id) : state.hidden.add(id);
    localStorage.setItem('hiddenStores', JSON.stringify([...state.hidden]));
    render();
  }
});

$('#sort').addEventListener('change', (e) => {
  state.sort = e.target.value;
  localStorage.setItem('sort', state.sort);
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

renderRecent();
render();
loadSettings()
  .then(() => {
    const q = new URLSearchParams(location.search).get('q');
    if (q) runSearch(q);
  })
  .catch((e) => {
    state.error = `Сервер приложения не отвечает: ${e.message}`;
    render();
  });
