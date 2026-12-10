// Пятёрочка and Перекрёсток share X5's catalog API. Their sites answer requests from outside
// a browser with a bot check, so the app never calls them itself: the TopShop extension asks
// them from the user's own Chrome (see extension/) and the page hands the answer over here.
// This module only checks that answer and turns it into products.

import { parseAmount } from '../units.js';

const MAX_PRODUCTS = 60;

const text = (v, max = 200) => (typeof v === 'string' || typeof v === 'number' ? String(v).trim().slice(0, max) : null);
const money = (v) => {
  const n = Number(v);
  return Number.isFinite(n) && n > 0 && n < 1e6 ? n : null;
};
const rub = (n) => `${String(n).replace('.', ',')} ₽`;

export function parseProducts(products, { chain, site }) {
  if (!Array.isArray(products)) return [];
  return products
    .slice(0, MAX_PRODUCTS)
    .map((p) => toItem(p, chain, site))
    .filter(Boolean);
}

function toItem(p, chain, site) {
  if (!p || typeof p !== 'object') return null;
  const plu = text(p.plu, 20);
  const name = text(p.name);
  const regular = money(p.prices?.regular);
  if (!plu || !/^\d+$/.test(plu) || !name || !regular) return null;
  const discount = money(p.prices?.discount);
  const onSale = Boolean(discount && discount < regular);
  const image = text(p.image, 400);
  const labels = Array.isArray(p.labels) ? p.labels.map((l) => text(l, 40)).filter(Boolean) : [];
  const weighed = p.uom === 'кг';
  const per = weighed ? text(p.price_unit_label, 20) || 'кг' : null;

  const item = {
    id: `${chain}:${plu}`,
    name,
    price: onSale ? discount : regular,
    oldPrice: onSale ? regular : null,
    promo: onSale,
    cardPrice: false,
    tags: [],
    image: image?.startsWith('https://') ? image : null,
    url: `${site}product/${plu}/`,
    inStock: typeof p.is_available === 'boolean' ? p.is_available : null,
    size: text(p.package_quantity, 40),
  };

  // Sold by weight: the price is for 1 kg or 100 g, as on the shelf label.
  if (weighed) {
    item.amount = parseAmount(/^\d/.test(per) ? per : `1 ${per}`) ?? { base: 'kg', qty: 1 };
    item.size = null;
    item.tags.push(`цена за ${per}`);
  }

  // A lower price that needs a bigger purchase ("% от 2 шт", "% от 1 кг"): the price of
  // one pack stays the main one, the offer goes into a tag.
  const bulk = money(p.prices?.cpd_promo_price);
  if (bulk && bulk < item.price) {
    const when = labels.map((l) => l.replace(/^%\s*/, '')).find((l) => /^от\s/.test(l)) ?? 'при покупке нескольких';
    item.tags.push(`${when} — ${rub(bulk)}${weighed ? ` за ${per}` : ''}`);
  }
  return item;
}

// What the extension says about the store it searched in: { sap, address }.
function storeInfo(store) {
  if (!store || typeof store !== 'object') return null;
  return { sap: text(store.sap, 20), address: text(store.address, 200) };
}

function makeChain({ id, name, color, site }) {
  return {
    id,
    name,
    color,
    bridge: 'x5',
    delivery: true, // the prices are those of delivery from the store
    parse: (products) => parseProducts(products, { chain: id, site }),
    shopLabelFor(store) {
      const s = storeInfo(store);
      // without the city: "г Москва, ул …" and "Москва г, ул …" both come
      return s?.address ? `цены доставки из магазина: ${s.address.replace(/^(г\.?\s+[^,]+|[^,]+\s+г\.?),\s*/i, '')}` : 'цены доставки по вашему адресу';
    },
    // no coordinates here: the map looks the store up by its address
    placeFor(store) {
      const s = storeInfo(store);
      return s?.address ? { address: s.address, query: `${name}, ${s.address}` } : null;
    },
  };
}

export const pyaterochka = makeChain({ id: 'pyaterochka', name: 'Пятёрочка', color: '#e52322', site: 'https://5ka.ru/' });
export const perekrestok = makeChain({ id: 'perekrestok', name: 'Перекрёсток', color: '#1e8f3e', site: 'https://www.perekrestok.ru/' });
