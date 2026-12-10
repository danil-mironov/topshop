import assert from 'node:assert/strict';
import { test } from 'node:test';
import { parseProducts } from '../src/stores/metro.js';

// Trimmed from a real supergraph.metro-cc.ru search answer.
const stock = (prices, value = 100) => [{ value, prices }];
const PRODUCTS = [
  {
    id: 566126,
    article: 74207,
    name: 'Молоко Parmalat Comfort ультрапастеризованное безлактозное 1.8%, 1л',
    url: '/products/moloko-parmalat-comfort-bezlaktoznoye-ultrapasterizovannoye-1-8-1l-74207',
    images: ['https://cdn.metro-cc.ru/ru/ru_pim_63633001001_01.png'],
    packing: { size: 1, type: 'шт' },
    icons: [{ caption_settings: [{ text: 'Всегда выгодный' }] }],
    stocks: stock({
      price: 169,
      old_price: 184,
      is_promo: true,
      offline: { price: 159.01 },
      levels: [{ count: 3, price: 149 }, { count: 12, price: 139 }],
    }),
  },
  {
    id: 1,
    article: 413001,
    name: 'Сыр Ламбер Классический полутвердый 50%, ~1кг',
    url: '/products/syr-lamber',
    images: [],
    packing: { size: 1, type: 'кг' },
    icons: [],
    stocks: stock({ price: 1099, old_price: null, is_promo: false, offline: { price: 1099 }, levels: null }, 3720.51),
  },
  {
    id: 2,
    article: 2,
    name: 'Молоко без цены',
    packing: { size: 1, type: 'шт' },
    stocks: stock({ price: 0 }),
  },
  {
    id: 3,
    article: 3,
    name: 'Молоко раскупили 1л',
    url: '/products/x',
    packing: { size: 1, type: 'шт' },
    stocks: stock({ price: 99.9, old_price: null, is_promo: false, offline: { price: 99.9 } }, 0),
  },
];

test('reads online price, discount, in-store price and wholesale step', () => {
  const [milk] = parseProducts(PRODUCTS);
  assert.equal(milk.id, 'metro:74207');
  assert.equal(milk.price, 169);
  assert.equal(milk.oldPrice, 184);
  assert.equal(milk.promo, true);
  assert.equal(milk.cardPrice, false);
  assert.deepEqual(milk.tags, ['Всегда выгодный', 'в ТЦ 159,01 ₽', 'от 3 шт — 149 ₽']);
  assert.equal(milk.url, 'https://online.metro-cc.ru/products/moloko-parmalat-comfort-bezlaktoznoye-ultrapasterizovannoye-1-8-1l-74207');
  assert.equal(milk.image, 'https://cdn.metro-cc.ru/ru/ru_pim_63633001001_01.png');
  assert.equal(milk.inStock, true);
});

test('goods sold by weight are priced per kg', () => {
  const cheese = parseProducts(PRODUCTS)[1];
  assert.deepEqual(cheese.amount, { base: 'kg', qty: 1 });
  assert.deepEqual(cheese.unitPrice, { value: 1099, base: 'kg' });
  assert.ok(cheese.tags.includes('цена за кг'));
  assert.equal(cheese.oldPrice, null);
  assert.equal(cheese.image, null);
});

test('skips products without a price and marks sold-out ones', () => {
  const items = parseProducts(PRODUCTS);
  assert.equal(items.length, 3);
  assert.equal(items[2].inStock, false);
});
