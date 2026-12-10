// ВинЛаб: the JSON that the winelab.ru search page loads its results from. Prices and
// stock differ per store (even between two Moscow stores), so we search in one store:
// the one the site itself suggests as the nearest to your address.
// The site is behind Qrator. Its JSON endpoints answer plain requests, but product pages
// get Qrator's JavaScript check; if the JSON ever gets it too, we pause instead of retrying.

import { getJson, HttpError } from '../http.js';

export const id = 'winelab';
export const name = 'ВинЛаб';
export const color = '#864696';

const SITE = 'https://www.winelab.ru';
const AJAX = { 'X-Requested-With': 'XMLHttpRequest' }; // sent by the site's own calls to these endpoints
const PAGES = 2; // the site gives 21 products per page
const DAY = 24 * 60 * 60 * 1000;
const PAUSE_MS = 3 * 60 * 60 * 1000;
const BLOCKED = 'сайт ответил антибот-проверкой (Qrator); приложение её не обходит и не обращается к сайту 3 часа';

let pausedUntil = 0;

async function call(url, headers) {
  if (Date.now() < pausedUntil) throw new HttpError(BLOCKED);
  try {
    return await getJson(url, { headers });
  } catch (e) {
    if (e.status === 429 || ([401, 403].includes(e.status) && /qrator/i.test(e.body ?? ''))) {
      pausedUntil = Date.now() + PAUSE_MS;
      throw new HttpError(BLOCKED, { status: e.status });
    }
    throw e;
  }
}

const cleanAddress = (a = '') => a.replace(/^г\.?\s+[^,]+,\s*/, '').replace(/,\s*\d{6}$/, '');

// The last value a response sets for a cookie: the site sets some twice (its default, then the real one).
function setCookie(res, cookie) {
  const values = res.headers.getSetCookie().map((c) => c.match(new RegExp(`^${cookie}=([^;]*)`))?.[1]);
  return values.filter(Boolean).at(-1) ?? null;
}

// The site keeps the chosen store in two plain cookies it sets for every visitor.
// Both are needed: a store without its region is ignored and the site uses its default one.
const storeCookie = (store) => (store?.code && store.region ? `currentRegion=${store.region}; currentPOS=${store.code}` : null);

// Price tags: BASE is the regular price, GOLD a promo price for everyone, PURPLE the price
// with the loyalty card, GREEN3X "3 for 2" (per bottle when buying 3). PERSONAL prices exist
// only for signed-in customers.
function prices(p) {
  const all = (p.volumePrices?.length ? p.volumePrices : [p.price]).filter((v) => v?.value > 0);
  const single = all.filter((v) => v.priceTagColor !== 'PERSONAL' && (v.minQuantity ?? 1) <= 1);
  const best = single.reduce((a, v) => (!a || v.value < a.value ? v : a), null);
  const base = single.find((v) => v.priceTagColor === 'BASE') ?? null;
  const multi = all.filter((v) => (v.minQuantity ?? 1) > 1 && best && v.value < best.value);
  return { best, base, multi };
}

function toItem(p) {
  const { best, base, multi } = prices(p);
  if (!best || !p.code || !p.name) return null;
  const discounted = Boolean(base && base.value > best.value);
  const stock = p.stock?.stockLevel;
  const inStock = typeof stock === 'number' ? stock > 0 : null;
  const tags = multi.map((v) => (v.priceTagColor === 'GREEN3X' ? '3 по цене 2' : `скидка от ${v.minQuantity} шт.`));
  if (inStock === false && p.isPreorder) tags.push('под заказ со склада');
  const image = p.images?.find((i) => i.format === 'product') ?? p.images?.[0];
  return {
    id: `winelab:${p.code}`,
    name: p.name,
    price: best.value,
    oldPrice: discounted ? base.value : null,
    promo: discounted,
    cardPrice: best.priceTagColor === 'PURPLE',
    tags,
    image: image?.url ? new URL(image.url, SITE).href : null,
    url: p.url ? new URL(p.url, SITE).href : null,
    inStock,
    size: null, // the names already end with the volume ("0,75 л")
  };
}

export function parseResults(data) {
  return (data?.results ?? []).map(toItem).filter(Boolean);
}

// The store the site itself picks for these coordinates (its "nearest store" button).
export async function resolve(location) {
  const params = new URLSearchParams({ latitude: String(location.lat), longitude: String(location.lon) });
  const { data, res } = await call(`${SITE}/store-map/getNearestPos?${params}`, AJAX);
  if (!data?.name) return { none: true, resolvedAt: Date.now() };
  // the store's region comes only as a cookie, and search needs it
  const region = setCookie(res, 'currentRegion');
  if (!region) throw new HttpError('ВинЛаб не сообщил регион магазина');
  return {
    code: data.name,
    region,
    address: cleanAddress(data.storeContent || data.address?.formattedAddress),
    lat: data.geoPoint?.latitude ?? null,
    lon: data.geoPoint?.longitude ?? null,
    distanceKm: Number.isFinite(data.distanceKm) ? +data.distanceKm.toFixed(1) : null,
    resolvedAt: Date.now(),
  };
}

// Look again once a day: stores open and close, and the site quietly ignores a closed one.
export const isStale = (current) => !(Date.now() - (current.resolvedAt ?? 0) < DAY);

export async function search(query, ctx) {
  const store = ctx.stores.winelab;
  const cookie = storeCookie(store);
  const headers = cookie ? { ...AJAX, Cookie: cookie } : AJAX;
  // pages of the text search are numbered from 1 (page 0 is the first page again)
  const pages = await Promise.allSettled(
    Array.from({ length: PAGES }, (_, i) =>
      call(`${SITE}/search/results?${new URLSearchParams({ text: query, page: String(i + 1) })}`, headers),
    ),
  );
  if (pages[0].status === 'rejected') throw pages[0].reason;

  // When the site does not accept our store, it answers for its default one and says so in a cookie.
  const served = setCookie(pages[0].value.res, 'currentPOS');
  if (cookie && served && served !== store.code) {
    throw new HttpError('ВинЛаб не принял выбранный магазин (возможно, он закрылся); ближайший подберётся заново в течение суток');
  }

  const seen = new Set();
  return pages
    .flatMap((p) => (p.status === 'fulfilled' ? parseResults(p.value.data) : []))
    .filter((it) => !seen.has(it.id) && seen.add(it.id));
}

export const shopLabel = (ctx) => {
  const s = ctx.stores.winelab;
  if (!s?.code) return 'цены сайта (магазин не выбран)';
  const far = s.distanceKm > 5 ? `, в ${Math.round(s.distanceKm)} км от вас` : '';
  return `магазин на ${s.address}${far}`;
};

export const cacheKey = (ctx) => ctx.stores.winelab?.code ?? '';
