// The cart: products picked in particular shops, the same on the computer and on the phone.
// Kept in data/cart.json on this computer. Each product remembers the price it had and the
// shop to buy it in, as the search showed them when it went into the cart.

import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import { dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const MAX_ITEMS = 200;
const MAX_QTY = 99;
const UNITS = new Set(['kg', 'l', 'pcs']);

const badRequest = (message) => Object.assign(new Error(message), { status: 400 });
const text = (v, max) => (typeof v === 'string' ? v.replace(/\s+/g, ' ').trim().slice(0, max) : '');
const money = (v) => (typeof v === 'number' && Number.isFinite(v) && v > 0 && v < 1e7 ? Math.round(v * 100) / 100 : null);
const count = (v) => (Number.isInteger(v) && v > 0 ? Math.min(v, MAX_QTY) : null);
const between = (v, limit) => (typeof v === 'number' && Number.isFinite(v) && Math.abs(v) <= limit ? v : null);

// Product data comes from store websites: only real http(s) links.
function link(v) {
  if (typeof v !== 'string' || v.length > 2000) return null;
  try {
    const url = new URL(v);
    return url.protocol === 'https:' || url.protocol === 'http:' ? url.href : null;
  } catch {
    return null;
  }
}

function unitOf(u) {
  const value = money(u?.value);
  return value && UNITS.has(u.base) ? { value, base: u.base } : null;
}

// The shop: an address, coordinates, or both; nothing for delivery and city-wide prices.
function placeOf(p) {
  if (!p || typeof p !== 'object') return null;
  const address = text(p.address, 200) || null;
  const lat = between(p.lat, 90);
  const lon = between(p.lon, 180);
  const spot = lat !== null && lon !== null;
  if (!address && !spot) return null;
  const km = between(p.distanceKm, 20000);
  return { address, ...(spot ? { lat, lon } : {}), distanceKm: km !== null && km >= 0 ? km : null };
}

// What may be kept of a product the page sends, or null if it is not a product.
export function cleanItem(raw) {
  if (!raw || typeof raw !== 'object') return null;
  const id = text(raw.id, 200);
  const storeId = text(raw.storeId, 40);
  const name = text(raw.name, 300);
  const price = money(raw.price);
  if (!id || !storeId || !name || !price) return null;
  const oldPrice = money(raw.oldPrice);
  return {
    id,
    storeId,
    storeName: text(raw.storeName, 60) || storeId,
    name,
    price,
    oldPrice: oldPrice > price ? oldPrice : null,
    cardPrice: raw.cardPrice === true,
    unitPrice: unitOf(raw.unitPrice),
    size: text(raw.size, 60) || null,
    image: link(raw.image),
    url: link(raw.url),
    place: placeOf(raw.place),
    shop: text(raw.shop, 200) || null, // how the chain's prices are set: "доставка по вашему адресу", …
    qty: count(raw.qty) ?? 1,
    done: raw.done === true, // already picked up in the shop
    addedAt: Number.isFinite(raw.addedAt) ? raw.addedAt : Date.now(),
  };
}

export function openCart(file = fileURLToPath(new URL('../data/cart.json', import.meta.url))) {
  let items = [];
  let loading = null;
  let saving = Promise.resolve();

  async function read() {
    try {
      const saved = JSON.parse(await readFile(file, 'utf8'));
      items = (Array.isArray(saved.items) ? saved.items : []).map(cleanItem).filter(Boolean);
    } catch (e) {
      if (e.code !== 'ENOENT') console.warn('Не удалось прочитать data/cart.json, корзина пуста:', e.message);
      items = [];
    }
  }
  const ready = () => (loading ??= read());

  // one write at a time, each with the cart as it is when asked
  function save() {
    const data = JSON.stringify({ items }, null, 2);
    saving = saving
      .catch(() => {})
      .then(async () => {
        await mkdir(dirname(file), { recursive: true });
        await writeFile(`${file}.tmp`, data);
        await rename(`${file}.tmp`, file);
      });
    return saving;
  }

  const view = () => ({ items: structuredClone(items) });

  return {
    async list() {
      await ready();
      return view();
    },

    // The same product again: one more of it, at the price and in the shop it has now.
    async add(raw) {
      const item = cleanItem(raw);
      if (!item) throw badRequest('Не понял, какой товар положить в корзину');
      await ready();
      const same = items.find((i) => i.id === item.id);
      if (same) Object.assign(same, item, { qty: Math.min(MAX_QTY, same.qty + item.qty), done: false, addedAt: same.addedAt });
      else if (items.length >= MAX_ITEMS) throw badRequest(`В корзине уже ${MAX_ITEMS} товаров — уберите лишние`);
      else items.push({ ...item, done: false, addedAt: Date.now() });
      await save();
      return view();
    },

    // { id, qty } sets how many (0 takes the product out), { id, done } ticks it off.
    // A product already taken out (on another device) is left alone.
    async update(change) {
      await ready();
      const item = items.find((i) => i.id === text(change?.id, 200));
      if (!item) return view();
      if (change.qty !== undefined) {
        if (!Number.isInteger(change.qty) || change.qty < 0) throw badRequest('Количество — целое число');
        if (change.qty === 0) items = items.filter((i) => i !== item);
        else item.qty = Math.min(MAX_QTY, change.qty);
      }
      if (typeof change.done === 'boolean') item.done = change.done;
      await save();
      return view();
    },

    // everything, or only what is ticked off
    async clear(options) {
      await ready();
      items = options?.done === true ? items.filter((i) => !i.done) : [];
      await save();
      return view();
    },
  };
}

export const cart = openCart();
