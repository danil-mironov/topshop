import assert from 'node:assert/strict';
import { test } from 'node:test';
import { parseProducts } from '../src/stores/lavka.js';

// Trimmed from a real lavka.yandex.ru search answer (names carry soft hyphens and zero-width spaces).
const PRODUCTS = [
  {
    type: 'good',
    id: 'c6d535a8d64041f6879dc3c82b4642a8000100010001',
    deepLink: 'moloko-25percent-prostokvashino-pasterizovannoe-930-millilitre',
    title: 'Моло­ко 2,5% Про­сто­ква­ши­но',
    longTitle: 'Молоко 2,5% «Простоквашино» пастеризованное​​',
    stickersV2: [{ stickerId: 'discount', text: '−3%' }],
    amount: '930 мл',
    snippetImage: { url: 'https://avatars.mds.yandex.net/get-grocery-goods/2750890/2406b126/{w}x{h}' },
    currentPrice: 105,
    oldPrice: 109,
    available: true,
    isMarkdown: false,
  },
  {
    type: 'good',
    id: 'ec53ac692504429cb60e2f608dfe8700000100010001',
    deepLink: 'zelyonyj-banan-1-unit',
    title: 'Зелёный банан',
    stickersV2: [],
    amount: '1 шт.',
    currentPrice: 19,
    available: false,
    isMarkdown: true,
  },
  { type: 'category', id: 'x', currentPrice: 1 },
];

test('reads price, discount, size and links', () => {
  const [milk] = parseProducts(PRODUCTS, 'regular');
  assert.equal(milk.id, 'lavka:c6d535a8d64041f6879dc3c82b4642a8000100010001');
  assert.equal(milk.name, 'Молоко 2,5% «Простоквашино» пастеризованное');
  assert.equal(milk.price, 105);
  assert.equal(milk.oldPrice, 109);
  assert.equal(milk.promo, true);
  assert.deepEqual(milk.tags, []);
  assert.equal(milk.size, '930 мл');
  assert.equal(milk.url, 'https://lavka.yandex.ru/good/moloko-25percent-prostokvashino-pasterizovannoe-930-millilitre');
  assert.equal(milk.image, 'https://avatars.mds.yandex.net/get-grocery-goods/2750890/2406b126/400x400');
});

test('falls back to the short title, keeps stock and markdowns, skips non-products', () => {
  const items = parseProducts(PRODUCTS, 'supermarket');
  assert.equal(items.length, 2);
  const banana = items[1];
  assert.equal(banana.name, 'Зелёный банан');
  assert.equal(banana.oldPrice, null);
  assert.equal(banana.promo, false);
  assert.equal(banana.inStock, false);
  assert.deepEqual(banana.tags, ['уценка']);
  assert.equal(banana.image, null);
  assert.equal(banana.url, 'https://lavka.yandex.ru/supermarket/good/zelyonyj-banan-1-unit');
});
