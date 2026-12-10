// METRO: the GraphQL API behind online.metro-cc.ru. Prices and stock differ per
// store (ТЦ), so we search in the store nearest to your address.
// The site shows the price of an online order as the main one; the price at the
// store's own checkout is often a little different, so it goes into a tag.

import { distanceKm } from '../geo.js';
import { getJson, TtlCache } from '../http.js';

export const id = 'metro';
export const name = 'METRO';
export const color = '#002d72';

const SITE = 'https://online.metro-cc.ru';
const GRAPHQL = 'https://supergraph.metro-cc.ru/graphql';
// The store list is only on the older REST API. The key is the public one the website
// puts into every page (window.__NUXT__.config.API_KEY); searching does not need it.
const STORES_URL = 'https://api.metro-cc.ru/api/v1/C98BB1B547ECCC17D8AEBEC7116D6/tradecenters';
const DEFAULT_STORE = { storeId: 10, name: 'Ленинградское ш., 71Г', city: 'Москва и область' };

// The fields the product cards on the site use, trimmed to what we show.
const SEARCH_QUERY = `query search($storeId: Int!, $text: String, $from: Int!, $size: Int!, $sort: Sort,
  $filters: [FieldFilter], $attributes: [AttributeFilter], $in_stock: Boolean, $eshop_order: Boolean) {
  search(text: $text) {
    products(storeId: $storeId, inStock: $in_stock, eshopAvailability: $eshop_order, attributeFilters: $attributes,
      from: $from, size: $size, sort: $sort, fieldFilters: $filters) {
      total
      products {
        id article name url images
        packing { size type }
        icons(types: ["badge"]) { caption_settings { text } }
        stocks {
          value
          prices { price old_price is_promo offline { price } levels { count price } }
        }
      }
    }
  }
}`;

const storesCache = new TtlCache(6 * 60 * 60 * 1000);

function allStores() {
  return storesCache.wrap('all', async () => {
    const { data } = await getJson(STORES_URL);
    return (data.data ?? []).filter((s) => s.store_id && s.eshop_available && !s.dark_store && s.coordinates?.latitude);
  });
}

// Nearest METRO store. There are ~90 of them, in big cities only, so in a town without
// one this is the closest store in the region, and the label says how far it is.
export async function resolve(location) {
  const here = { lat: location.lat, lon: location.lon };
  const stores = (await allStores())
    .map((s) => ({ s, km: distanceKm(here, { lat: s.coordinates.latitude, lon: s.coordinates.longitude }) }))
    .sort((a, b) => a.km - b.km);
  if (!stores.length) return { ...DEFAULT_STORE, fallback: true };
  const { s, km } = stores[0];
  return {
    storeId: s.store_id,
    name: s.name,
    address: (s.address ?? s.name).replace(/^\d{6},\s*/, ''),
    city: s.city,
    lat: s.coordinates.latitude,
    lon: s.coordinates.longitude,
    distanceKm: +km.toFixed(2),
  };
}

const rub = (n) => `${String(n).replace('.', ',')} ₽`;

export async function search(query, ctx) {
  const store = ctx.stores?.metro?.storeId ? ctx.stores.metro : DEFAULT_STORE;
  const { data } = await getJson(GRAPHQL, {
    method: 'POST',
    json: {
      query: SEARCH_QUERY,
      // the same variables the site's search page sends
      variables: {
        storeId: store.storeId,
        text: query,
        sort: 'relevance',
        from: 0,
        size: 40,
        filters: [{ field: 'main_article', value: '0' }],
        attributes: [],
        in_stock: false,
        eshop_order: false,
      },
    },
  });
  if (data.errors?.length && !data.data?.search) throw new Error(`ошибка API METRO: ${data.errors[0].message}`);
  return parseProducts(data.data?.search?.products?.products ?? []);
}

// Products of the store we asked for: `stocks` holds that one store only.
export function parseProducts(products) {
  const items = [];
  for (const p of products) {
    const stock = p.stocks?.[0];
    const prices = stock?.prices;
    const price = Number(prices?.price);
    if (!(price > 0)) continue;
    const old = Number(prices.old_price);
    const unit = p.packing?.type || 'шт';

    const tags = (p.icons ?? []).flatMap((i) => (i.caption_settings ?? []).map((c) => c.text?.trim())).filter(Boolean);
    const offline = Number(prices.offline?.price);
    if (offline > 0 && offline !== price) tags.push(`в ТЦ ${rub(offline)}`);
    // wholesale steps ("от 3 шт — 149 ₽"); the smallest one is the one a household can use
    const level = (prices.levels ?? []).find((l) => l.price > 0 && l.price < price);
    if (level) tags.push(`от ${level.count} ${unit} — ${rub(level.price)}`);

    const item = {
      id: `metro:${p.article ?? p.id}`,
      name: p.name,
      price,
      oldPrice: old > price ? old : null,
      promo: Boolean(prices.is_promo && old > price),
      cardPrice: false,
      tags,
      image: p.images?.[0] ?? null,
      url: p.url ? `${SITE}${p.url}` : null,
      inStock: typeof stock.value === 'number' ? stock.value > 0 : null,
      size: null,
    };
    // Goods sold by weight ("Сыр Ламбер, ~1кг") are priced per kilogram.
    if (unit === 'кг') {
      const kg = Number(p.packing.size) || 1;
      item.amount = { base: 'kg', qty: kg };
      item.unitPrice = { value: +(price / kg).toFixed(2), base: 'kg' };
      item.tags.push('цена за кг');
    }
    items.push(item);
  }
  return items;
}

export const shopLabel = (ctx) => {
  const s = ctx.stores?.metro;
  if (!s?.storeId) return `ТЦ ${DEFAULT_STORE.name} (Москва), цены онлайн-заказа`;
  const far = s.distanceKm > 30 ? ` (${s.city}, ${Math.round(s.distanceKm)} км)` : '';
  return `ТЦ ${s.name}${far}, цены онлайн-заказа`;
};

export const cacheKey = (ctx) => String(ctx.stores?.metro?.storeId ?? DEFAULT_STORE.storeId);
