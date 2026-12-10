// Магнит: the public API behind magnit.ru. Prices and stock differ per store,
// so we search in a specific store (by default the nearest one to your address).

import { distanceKm } from '../geo.js';
import { getJson, TtlCache } from '../http.js';
import { parseAmount } from '../units.js';

export const id = 'magnit';
export const name = 'Магнит';
export const color = '#e4002b';

const BASE = 'https://magnit.ru/webgate';

// Store formats that sell groceries, and the catalog code the search API expects
// for each of them (taken from the magnit.ru frontend).
export const FORMATS = {
  MM: { catalog: '1', title: 'Магнит у дома' },
  MM_MINI: { catalog: '13', title: 'Магнит Мини' },
  GM: { catalog: '2', title: 'Магнит Семейный' },
  ME: { catalog: '6', title: 'Магнит Экстра' },
  MC: { catalog: '9', title: 'Моя цена' },
  V1: { catalog: '8', title: 'В1 дискаунтер' },
  ZARYAD: { catalog: '16', title: 'Заряд' },
};

const storesCache = new TtlCache(6 * 60 * 60 * 1000);

const cleanAddress = (a = '') => a.replace(/^г\.?\s+[^,]+,\s*/, '');

function boxAround(lat, lon, radiusKm) {
  const dLat = radiusKm / 111;
  const dLon = radiusKm / (111 * Math.cos((lat * Math.PI) / 180));
  return {
    typeName: 'box',
    leftTopPoint: { latitude: lat + dLat, longitude: lon - dLon },
    rightBottomPoint: { latitude: lat - dLat, longitude: lon + dLon },
  };
}

async function storesInRadius(lat, lon, radiusKm) {
  const { data } = await getJson(`${BASE}/v1/stores-facade/search/detail`, {
    method: 'POST',
    json: {
      filters: { geo: boxAround(lat, lon, radiusKm), storeTypeListV2: Object.keys(FORMATS) },
      pagination: { offset: 0, size: 50 },
      sorting: { sortBy: 'SORT_BY_CITY', sortType: 'SORT_TYPE_ASC' },
    },
  });
  return (data.data ?? [])
    .filter((s) => s.externalId?.owner === 'OWNER_MAGNIT' && FORMATS[s.storeTypeV2] && s.isActive !== false && s.coordinates)
    .map((s) => ({
      code: s.externalId.storeCode,
      format: s.storeTypeV2,
      title: FORMATS[s.storeTypeV2].title,
      address: cleanAddress(s.address),
      lat: s.coordinates.latitude,
      lon: s.coordinates.longitude,
      distanceKm: +distanceKm({ lat, lon }, { lat: s.coordinates.latitude, lon: s.coordinates.longitude }).toFixed(2),
    }))
    .sort((a, b) => a.distanceKm - b.distanceKm);
}

// Nearest Magnit grocery stores, closest first. Widens the search if nothing is close by.
export function nearbyStores(lat, lon, limit = 12) {
  return storesCache.wrap(`${lat.toFixed(4)},${lon.toFixed(4)}`, async () => {
    for (const radiusKm of [1.5, 4, 12]) {
      const stores = await storesInRadius(lat, lon, radiusKm);
      if (stores.length) return stores.slice(0, limit);
    }
    return [];
  });
}

// The nearest store by default; the user can pick another one in the settings.
export async function resolve(location, current) {
  const stores = await nearbyStores(location.lat, location.lon);
  // keep the user's pick, only fill in what settings saved by an older version lack
  return (current?.code && stores.find((s) => s.code === current.code)) || stores[0] || { none: true };
}
export const isStale = (current) => Boolean(current.code) && current.lat == null;

export async function search(query, ctx) {
  const store = ctx.stores.magnit;
  if (!store?.code) throw new Error('рядом с вашим адресом не нашлось магазинов Магнит');
  const fmt = FORMATS[store.format] ?? FORMATS.MM;
  const { data } = await getJson(`${BASE}/v2/goods/search`, {
    method: 'POST',
    json: {
      term: query,
      pagination: { limit: 36, offset: 0 },
      sort: { order: 'desc', type: 'popularity' },
      includeAdultGoods: true,
      storeCode: store.code,
      storeType: fmt.catalog,
      catalogType: '1',
    },
  });

  const productQuery = new URLSearchParams({ shopCode: store.code, shopType: fmt.catalog, catalogType: '1' });
  return (data.items ?? []).map((it) => {
    // keep useful badges ("По карте", "Товар недели"), drop loyalty-game ones ("+1 попытка …")
    const tags = (it.badges ?? []).map((b) => b.text).filter((t) => t && !/^\+|попытк/i.test(t));
    const item = {
      id: `magnit:${it.id}`,
      name: it.name,
      price: it.price / 100,
      oldPrice: it.promotion?.oldPrice ? it.promotion.oldPrice / 100 : null,
      promo: Boolean(it.promotion?.isPromotion),
      cardPrice: tags.some((t) => /по карте/i.test(t)),
      tags,
      image: it.gallery?.find((g) => g.type === 'IMAGE')?.url ?? null,
      url: `https://magnit.ru/product/${it.id}-${it.seoCode}?${productQuery}`,
      inStock: typeof it.quantity === 'number' ? it.quantity > 0 : null,
    };
    // Weighted goods (fruit, cheese by weight): price is for a typical piece, unitPrice is per kg.
    const w = it.weighted?.isWeighted ? it.weighted : null;
    if (w) {
      item.size = w.shelfLabel ?? null;
      if (w.shelfWeight) item.amount = { base: 'kg', qty: w.shelfWeight / 1000 };
      const per = parseAmount(w.unitLabel ?? '1кг');
      if (w.unitPrice && per) item.unitPrice = { value: +(w.unitPrice / 100 / per.qty).toFixed(2), base: per.base };
    }
    return item;
  });
}

export const shopLabel = (ctx) => {
  const s = ctx.stores.magnit;
  return s?.code ? `${s.title}, ${s.address}` : null;
};

export const cacheKey = (ctx) => ctx.stores.magnit?.code ?? '';
