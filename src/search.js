// Asks every store in parallel, keeps only relevant products, adds unit prices.

import { getContext } from './context.js';
import { TtlCache, withTimeout } from './http.js';
import { makeMatcher } from './match.js';
import { STORES } from './stores/index.js';
import { comparableGroup, parseAmount, unitPrice } from './units.js';

const cache = new TtlCache(10 * 60 * 1000); // don't hit the stores again for the same query for 10 minutes
const STORE_TIMEOUT_MS = 15000;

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

async function runStore(store, query, ctx, matcher) {
  const meta = { id: store.id, name: store.name, color: store.color };
  if (store.unavailable) return { ...meta, status: 'unavailable', message: store.unavailable, items: [] };

  const shop = store.shopLabel?.(ctx) ?? null;
  const contextError = ctx.errors?.[store.id];
  try {
    const key = `${store.id}|${store.cacheKey?.(ctx) ?? ''}|${query.toLowerCase()}`;
    const raw = await cache.wrap(key, () => withTimeout(store.search(query, ctx), STORE_TIMEOUT_MS));
    const items = raw.map((it) => enrich(it, store, matcher)).filter((it) => it.relevant);
    return { ...meta, status: 'ok', shop, found: raw.length, items };
  } catch (e) {
    const message = contextError ? `${e.message} (${contextError})` : e.message;
    console.warn(`[${store.id}] ${query}: ${message}${e.status ? ` [HTTP ${e.status}]` : ''}`);
    return { ...meta, status: 'error', shop, message, items: [] };
  }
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

export async function searchAll(query) {
  const started = Date.now();
  const ctx = await getContext();
  const matcher = makeMatcher(query);
  const perStore = await Promise.all(STORES.map((store) => runStore(store, query, ctx, matcher)));
  const items = perStore.flatMap((r) => r.items);
  return {
    query,
    tookMs: Date.now() - started,
    location: ctx.location,
    stores: perStore.map(({ items: storeItems, ...meta }) => ({ ...meta, count: storeItems.length })),
    items,
    best: pickBest(items),
  };
}
