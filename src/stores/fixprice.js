// Fix Price: the public API behind fix-price.com. Prices are set per city; stock is
// per store. The API hands out an anonymous session key in the "x-key" response
// header and expects it back on later requests, the same way the website does.

import { distanceKm } from '../geo.js';
import { http, HttpError, mapLimit, TtlCache } from '../http.js';

export const id = 'fixprice';
export const name = 'Fix Price';
export const color = '#1f63b8';

const BASE = 'https://api.fix-price.com/buyer/v1';
const MOSCOW = { cityId: 3, city: 'Москва' };
const STOCK_CHECKS = 12; // products per search to look up in stores: the site asks once per product
const NEARBY_KM = 2;
const stockCache = new TtlCache(10 * 60 * 1000, 200);

// Fix Price sells a lot besides food. Drop products from non-food departments,
// so "яйца" does not find Easter decorations and "сыр" does not find cheese boxes.
const NON_FOOD =
  /сувенир|игрушк|для дома|декор|канц|красот|косметик|гигиен|одежд|обув|аксессуар|бытов|для тела|для кухни|хоз|зоо|животн|сад|авто|электр|посуд|текстил|спорт|праздник|рукодел|творчеств/i;
const isNonFood = (c) => Boolean(c) && (NON_FOOD.test(c.title ?? '') || NON_FOOD.test(c.parentCategory?.title ?? ''));

let sessionKey = null;

async function call(path, { method = 'GET', json, cityId } = {}) {
  for (let attempt = 0; attempt < 2; attempt++) {
    const headers = { Accept: 'application/json', 'x-language': 'ru' };
    if (sessionKey) headers['X-Key'] = sessionKey;
    if (cityId) headers['x-city'] = String(cityId);
    const res = await http(BASE + path, { method, headers, json });
    const freshKey = res.headers.get('x-key');
    if (freshKey) sessionKey = freshKey;
    const text = await res.text();
    // First request has no key yet: the API refuses but gives us one, so retry once.
    if (res.status === 400 && /x-?key/i.test(text) && freshKey && attempt === 0) continue;
    if (!res.ok) throw new HttpError(`сайт ответил ошибкой ${res.status}`, { status: res.status, body: text.slice(0, 300) });
    return JSON.parse(text);
  }
  throw new HttpError('не удалось получить ключ сессии');
}

export async function resolveCity(cityName) {
  const query = (cityName || MOSCOW.city).trim();
  const list = await call(`/location/city?${new URLSearchParams({ titlePart: query })}`);
  if (!Array.isArray(list) || !list.length) return { ...MOSCOW, fallback: true };
  const exact = list.find((c) => c.name?.toLowerCase() === query.toLowerCase()) ?? list[0];
  return { cityId: exact.id, city: exact.name, region: exact.regionTitle ?? null };
}

// Prices depend on the city only; stores are looked up per product (see annotate).
export async function resolve(location) {
  const city = location.city || MOSCOW.city;
  return { ...(await resolveCity(city)), query: city };
}
export const isStale = (current, location) => current.query !== (location.city || MOSCOW.city);

// Stores of the city that have the product, as the site's "check availability in store" shows
// them. Kept small: the full answer is ~200 KB per product in Moscow.
function storesWithProduct(productId, cityId) {
  return stockCache.wrap(`${cityId}|${productId}`, async () => {
    const list = await call(`/store/balance/${encodeURIComponent(productId)}?inStock=true`, { cityId });
    return (Array.isArray(list) ? list : [])
      .filter((s) => s.count > 0 && s.isActive !== false && !s.temporarilyClosed && Number.isFinite(s.latitude) && Number.isFinite(s.longitude))
      .map((s) => ({
        address: s.shortAddress || s.address,
        lat: s.latitude,
        lon: s.longitude,
        count: s.count,
        workTime: s.workTime || null,
      }));
  });
}

// For the products about to be shown: the nearest store that has each one in stock.
export async function annotate(items, ctx) {
  const cityId = ctx.stores.fixprice?.cityId ?? MOSCOW.cityId;
  const here = ctx.location;
  const exactFirst = [...items].sort((a, b) => Number(b.primary && !b.variety) - Number(a.primary && !a.variety));
  await mapLimit(exactFirst.slice(0, STOCK_CHECKS), 4, async (item) => {
    const stores = await storesWithProduct(item.id.slice(id.length + 1), cityId).catch(() => null);
    if (!stores) return; // keep the city-wide answer
    if (!stores.length) {
      item.inStock = false;
      item.stock = { none: true };
      return;
    }
    let nearest = null;
    let nearby = 0;
    for (const s of stores) {
      const d = distanceKm(here, s);
      if (d <= NEARBY_KM) nearby++;
      if (!nearest || d < nearest.distanceKm) nearest = { ...s, distanceKm: +d.toFixed(2) };
    }
    item.inStock = true;
    item.stock = { ...nearest, nearby };
  });
  return items;
}

export async function search(query, ctx) {
  const cityId = ctx.stores.fixprice?.cityId ?? MOSCOW.cityId;
  const params = new URLSearchParams({ autocomplete: '0', page: '1', limit: '48', sort: 'sold' });
  const data = await call(`/product/search?${params}`, { method: 'POST', json: { searchText: query }, cityId });

  return (data.products ?? []).filter((p) => !isNonFood(p.category)).map((p) => {
    const regular = Number(p.price);
    const special = p.specialPrice?.price ? Number(p.specialPrice.price) : null;
    const withCard = special && special < regular;
    return {
      id: `fixprice:${p.id}`,
      name: p.title,
      price: withCard ? special : regular,
      oldPrice: withCard ? regular : null,
      promo: Boolean(withCard || p.isPromo),
      cardPrice: Boolean(withCard),
      tags: withCard ? ['спеццена по карте'] : [],
      image: p.image?.src ?? null,
      url: `https://fix-price.com/catalog/${p.url}`,
      inStock: typeof p.inStock === 'number' ? p.inStock > 0 : null,
    };
  });
}

export const shopLabel = (ctx) => {
  const c = ctx.stores.fixprice;
  if (!c) return null;
  return c.fallback ? `цены по Москве (ваш город не нашёлся)` : `цены по городу ${c.city}, наличие — в магазинах рядом`;
};

export const cacheKey = (ctx) => String(ctx.stores.fixprice?.cityId ?? MOSCOW.cityId);
