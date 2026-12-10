// Глобус: the API behind globus.ru. Prices and stock differ per hypermarket. The site
// keeps the chosen store in a "context" on its side, tied to an anonymous device id
// (the X-App-Id header), so we make one the same way and put the hypermarket nearest
// to your address in it, in the "in the hypermarket" mode (shelf prices, not delivery).

import { randomUUID } from 'node:crypto';
import { distanceKm } from '../geo.js';
import { getJson, TtlCache } from '../http.js';

export const id = 'globus';
export const name = 'Глобус';
export const color = '#f47920';

const API = 'https://digitalone.globus.ru/d1-front-bff/api-web/v1';
const SITE = 'https://www.globus.ru';
const IN_STORE = 1; // purchase_method: 1 in the hypermarket, 2 delivery, 3 pickup
const MAX_KM = 50; // hypermarkets are out of town; farther than this is not "near you"
const PAGE_SIZE = 40;

const storesCache = new TtlCache(6 * 60 * 60 * 1000);
const contextHash = new Map(); // appId -> hash of the context we last set

const cleanAddress = (a = '') => a.replace(/^г\.?\s+[^,]+,\s*/, '');

async function api(path, appId, opts = {}) {
  const { data } = await getJson(`${API}/${path}`, { ...opts, headers: { 'X-App-Id': appId, ...opts.headers } });
  return data;
}

function hypermarkets(appId) {
  return storesCache.wrap('stores', async () => {
    const data = await api('directories/stores', appId);
    // "Глобус Лавка" shops are small city stores without an online catalog: search there finds nothing.
    return (data.data?.stores ?? []).filter((s) => s.location && !/лавка/i.test(s.name ?? ''));
  });
}

async function setStore(appId, storeId) {
  const data = await api('context', appId, {
    method: 'PATCH',
    json: { context: { purchase_method: IN_STORE, store_id: storeId, is_default: false } },
  });
  contextHash.set(appId, data.context_hash);
  return data.context_hash ?? null;
}

export async function resolve(location, current) {
  const appId = current?.appId ?? randomUUID();
  const here = { lat: location.lat, lon: location.lon };
  const [nearest] = (await hypermarkets(appId))
    .map((s) => ({ s, km: distanceKm(here, { lat: s.location.latitude, lon: s.location.longitude }) }))
    .sort((a, b) => a.km - b.km);
  if (!nearest || nearest.km > MAX_KM) return { none: true };
  const { s, km } = nearest;
  return {
    storeId: s.id,
    name: s.name,
    address: cleanAddress(s.full_addr),
    lat: s.location.latitude,
    lon: s.location.longitude,
    distanceKm: +km.toFixed(2),
    appId,
    contextHash: await setStore(appId, s.id),
  };
}

// The context lives on Globus's side. If it is gone (422) or no longer the one we set
// (another hash), put our store back and ask once more, so prices never silently
// come from some other hypermarket.
async function searchInStore(query, store) {
  const json = { query, sort: 'default', include: ['products'], pagination: { per_page: PAGE_SIZE, page: 1 } };
  for (let attempt = 0; ; attempt++) {
    try {
      const data = await api('catalog/search:result', store.appId, { method: 'POST', json });
      const expected = contextHash.get(store.appId) ?? store.contextHash;
      if (attempt > 0 || !expected || !data.context_hash || data.context_hash === expected) return data.data;
    } catch (e) {
      if (attempt > 0 || !(e.status === 422 && /context/i.test(e.body ?? ''))) throw e;
    }
    await setStore(store.appId, store.storeId);
  }
}

const rub = (kopecks) => (Number.isFinite(kopecks) && kopecks > 0 ? Math.round(kopecks) / 100 : null);

export function toItem(it) {
  const pr = it.price_representation ?? {};
  const badges = it.badges ?? [];
  // "144,99 ₽ / 185,99 ₽ без карты": the lower price needs the Globus card
  const cardPrice = (pr.comments ?? []).some((c) => /без карты/i.test(c)) || badges.some((b) => /по карте/i.test(b.additional_text ?? ''));
  const tags = badges
    .map((b) => (b.type === 4 ? b.display_text : b.text))
    .filter((t) => t && t.length <= 24);

  const base = (it.name_optional ?? '').trim().replace(/,$/, '');
  const required = (it.name_required ?? '').trim();
  const price = rub(it.price);
  const old = rub(it.cost ?? pr.additional_value);
  const item = {
    id: `globus:${String(it.id).replace(/^0+/, '')}`,
    name: required && required !== 'вес' ? `${base}, ${required}` : base,
    price,
    oldPrice: old > price ? old : null,
    promo: old > price || (it.promotions ?? []).length > 0,
    cardPrice,
    tags,
    image: it.preview_image?.url ?? null,
    url: it.url ? SITE + it.url : null,
    inStock: it.active === false ? false : typeof it.quantity_max === 'number' ? it.quantity_max > 0 : null,
    size: null,
  };

  // Weighted goods: "price" is per kg. Bananas and the like are sold by the piece with
  // an estimated weight, so the price is for a typical piece and unitPrice is per kg.
  if (it.package_type === 'weight-by-piece' && it.order_price > 0 && price) {
    const k = it.order_price / it.price;
    item.price = rub(it.order_price);
    if (item.oldPrice) item.oldPrice = +(item.oldPrice * k).toFixed(2);
    item.amount = { base: 'kg', qty: +k.toFixed(3) };
    item.unitPrice = { value: price, base: 'kg' };
    item.size = it.weight_text || null;
  } else if (it.package_type === 'weight' && price) {
    item.amount = { base: 'kg', qty: 1 };
    item.unitPrice = { value: price, base: 'kg' };
    item.tags.push('цена за кг');
  }
  return item;
}

export async function search(query, ctx) {
  const store = ctx.stores.globus;
  if (!store?.storeId) throw new Error(store?.none ? 'рядом с вашим адресом нет гипермаркетов Глобус' : 'гипермаркет Глобус не выбран');
  const data = await searchInStore(query, store);
  return (data?.products?.items ?? []).map(toItem).filter((it) => it.price > 0);
}

export const shopLabel = (ctx) => {
  const s = ctx.stores.globus;
  if (!s?.storeId) return null;
  const km = s.distanceKm >= 1 ? ` (${String(Math.round(s.distanceKm * 10) / 10).replace('.', ',')} км)` : '';
  return `${s.name}, ${s.address}${km}`;
};

export const cacheKey = (ctx) => String(ctx.stores.globus?.storeId ?? '');
