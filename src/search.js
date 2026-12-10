// Asks every store in parallel, keeps only relevant products, adds unit prices.

import { getContext, placeOf } from './context.js';
import { TtlCache, withTimeout } from './http.js';
import { makeMatcher, primaryFallback } from './match.js';
import { relay } from './relay.js';
import { russianQueries } from './spelling.js';
import { STORES } from './stores/index.js';
import { comparableGroup, parseAmount, unitPrice } from './units.js';

const cache = new TtlCache(10 * 60 * 1000); // don't hit the stores again for the same query for 10 minutes
const STORE_TIMEOUT_MS = 15000;
const ANNOTATE_TIMEOUT_MS = 6000; // extras such as stock in nearby stores must not hold the answer up for long

function enrich(item, store, matcher) {
  const amount = item.amount ?? parseAmount(`${item.name} ${item.size ?? ''}`);
  return {
    ...item,
    storeId: store.id,
    storeName: store.name,
    amount,
    unitPrice: item.unitPrice ?? unitPrice(item.price, amount),
    relevant: matcher.matches(item.name),
    primary: matcher.isPrimary(item.name),
    variety: matcher.isSpecialVariety(item.name),
  };
}

async function runStore(store, query, ctx, matcher, ext) {
  const meta = { id: store.id, name: store.name, color: store.color };
  if (store.unavailable) return { ...meta, status: 'unavailable', message: store.unavailable, items: [] };
  if (store.bridge) return runBridgeStore(store, meta, query, ctx, matcher, ext);
  const result = await askStore(store, meta, query, ctx, matcher);
  return inRussian(result, query, (q) => askStore(store, meta, q, ctx, makeMatcher(q)));
}

// A query in Latin letters ("moloko", "vjkjrj") may be Russian typed in translit or with the
// keyboard in the English layout. When the store found little of the product itself, it is
// asked again in Russian letters, and the answer with more of it wins.
const FEW = 5;
const exactCount = (result) => result.items.filter((i) => i.primary).length;
const littleFound = (result) => result.status === 'ok' && exactCount(result) < FEW;

async function inRussian(result, query, ask) {
  let best = result;
  for (const q of littleFound(result) ? russianQueries(query) : []) {
    const again = await ask(q);
    if (again.status === 'ok' && exactCount(again) > exactCount(best)) best = { ...again, searchedAs: q };
    if (exactCount(best) >= FEW) break;
  }
  return best;
}

async function askStore(store, meta, query, ctx, matcher) {
  const shop = store.shopLabel?.(ctx) ?? null;
  const place = placeOf(ctx.stores?.[store.id], ctx.location);
  const contextError = ctx.errors?.[store.id];
  try {
    const key = `${store.id}|${store.cacheKey?.(ctx) ?? ''}|${query.toLowerCase()}`;
    const raw = await cache.wrap(key, () => withTimeout(store.search(query, ctx), STORE_TIMEOUT_MS));
    const items = raw.map((it) => enrich(it, store, matcher)).filter((it) => it.relevant);
    if (store.annotate && items.length) {
      await withTimeout(store.annotate(items, ctx), ANNOTATE_TIMEOUT_MS).catch((e) =>
        console.warn(`[${store.id}] ${query}: наличие не проверено: ${e.message}`),
      );
    }
    return { ...meta, status: 'ok', shop, place, found: raw.length, items };
  } catch (e) {
    const message = contextError ? `${e.message} (${contextError})` : e.message;
    console.warn(`[${store.id}] ${query}: ${message}${e.status ? ` [HTTP ${e.status}]` : ''}`);
    return { ...meta, status: 'error', shop, place, message, items: [] };
  }
}

// Chains the app cannot ask itself (Пятёрочка, Перекрёсток): the page on this computer gets
// their answer from the browser extension and hands it over as `ext` = { store, products } or
// { error }. For other devices (the phone) the app asks the extension itself, see relay.js.
export const BRIDGE_NEEDED = 'цены приходят через расширение TopShop в Chrome на компьютере';

async function viaRelay(store, query, ctx) {
  if (!ctx?.location || !relay.ready()) return null;
  const { lat, lon } = ctx.location;
  const key = `${store.id}|${lat},${lon}|${query.toLowerCase()}`;
  try {
    return await cache.wrap(key, () => relay.search({ chain: store.id, q: query, lat, lon }));
  } catch (e) {
    return { error: e.message };
  }
}

async function runBridgeStore(store, meta, query, ctx, matcher, ext) {
  if (ext) {
    // what the extension of the page found: the page asks it again in Russian letters if needed
    const result = runBridge(store, meta, matcher, ext);
    const retry = littleFound(result) ? russianQueries(query) : [];
    return retry.length ? { ...result, retry } : result;
  }
  const result = runBridge(store, meta, matcher, await viaRelay(store, query, ctx));
  return inRussian(result, query, async (q) => runBridge(store, meta, makeMatcher(q), await viaRelay(store, q, ctx)));
}

function runBridge(store, meta, matcher, ext) {
  if (!ext || typeof ext !== 'object') return { ...meta, status: 'bridge', message: BRIDGE_NEEDED, items: [] };
  const shop = store.shopLabelFor(ext.store);
  const place = store.placeFor(ext.store);
  if (ext.none) return { ...meta, status: 'error', shop: null, place: null, message: 'не доставляет по вашему адресу', items: [] };
  if (ext.error != null) return { ...meta, status: 'error', shop, place, message: String(ext.error).slice(0, 200), items: [] };
  const raw = store.parse(ext.products);
  const items = raw.map((it) => enrich(it, store, matcher)).filter((it) => it.relevant);
  return { ...meta, status: 'ok', shop, place, found: raw.length, items };
}

// The cheapest product per kg/l (or per piece, if most results are sold by the piece),
// among products that are clearly what was asked for.
export function pickBest(items) {
  const candidates = items.filter((i) => i.primary && !i.variety && i.inStock !== false);
  const pool = candidates.length ? candidates : items.filter((i) => i.inStock !== false);
  const withUnit = pool.filter((i) => i.unitPrice);
  const counts = {};
  for (const i of withUnit) counts[comparableGroup(i.unitPrice.base)] = (counts[comparableGroup(i.unitPrice.base)] ?? 0) + 1;
  const group = Object.entries(counts).sort((a, b) => b[1] - a[1])[0]?.[0];
  const byUnit = withUnit
    .filter((i) => comparableGroup(i.unitPrice.base) === group)
    .sort((a, b) => a.unitPrice.value - b.unitPrice.value)[0];
  const byPrice = [...pool].sort((a, b) => a.price - b.price)[0];
  return { byUnit: byUnit?.id ?? null, byPrice: byPrice?.id ?? null, group: group ?? null };
}

export async function searchAll(query, { external } = {}) {
  const started = Date.now();
  const ctx = await getContext();
  const matcher = makeMatcher(query);
  const perStore = await Promise.all(STORES.map((store) => runStore(store, query, ctx, matcher, external?.[store.id])));
  const items = primaryFallback(perStore.flatMap((r) => r.items));
  return {
    query,
    tookMs: Date.now() - started,
    location: ctx.location,
    stores: perStore.map(({ items: storeItems, ...meta }) => ({ ...meta, count: storeItems.length })),
    items,
    best: pickBest(items),
  };
}

// One chain at a time, so the page can show each chain as soon as it answers
// (some take a second, some ten). `ext` is what the extension found, for bridge chains.
export async function searchStore(storeId, query, ext) {
  const store = STORES.find((s) => s.id === storeId);
  if (!store) return null;
  // the extension's chains need the address only when the app asks the extension itself
  const ctx = store.bridge && (ext || !relay.ready()) ? null : await getContext();
  const { items, ...meta } = await runStore(store, query, ctx, makeMatcher(query), ext);
  return { store: { ...meta, count: items.length }, items };
}
