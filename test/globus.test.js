import assert from 'node:assert/strict';
import { test } from 'node:test';
import { toItem } from '../src/stores/globus.js';

// Trimmed products from a real catalog/search:result answer (prices in kopecks).
const cardDiscount = {
  id: '000000000000579120_ST',
  name_optional: 'Молоко для капучино Вкуснотеево Barista 3,5%,',
  name_required: '920мл',
  active: true,
  package_type: 'piece',
  price: 14499,
  cost: 18599,
  order_price: 14499,
  quantity_max: 61,
  price_representation: { style: 'special', main_value: 14499, additional_value: 18599, comments: ['без карты'] },
  promotions: [{ type: 1, discount_percent: 22 }],
  badges: [{ type: 4, display_text: '-22%', text: null, additional_text: 'по карте' }],
  preview_image: { url: 'https://image.globus.ru/mobile/27/16/4682716.jpg' },
  url: '/products/moloko-dlya-kapuchino-579120_ST/',
};

const byPiece = {
  id: '000000000000000015_KG',
  name_optional: 'Банан 1 штука',
  name_required: '120-280г',
  active: true,
  package_type: 'weight-by-piece',
  weight_text: '1 шт ~0.2 кг',
  price: 13999,
  order_price: 2800,
  cost: null,
  quantity_max: 5051,
  price_representation: { style: 'regular', main_value: 13999, additional_value: null, comments: [] },
  promotions: [],
  badges: [],
  url: '/products/banan-1-shtuka-120-280g-15_KG/',
};

const byKg = {
  id: '000000000000123456_KG',
  name_optional: 'Бананы мини,',
  name_required: 'вес',
  active: false,
  active_text: 'Привезем 10 декабря',
  package_type: 'weight',
  price: 47999,
  cost: null,
  quantity_max: 4.996,
  price_representation: { style: 'regular', main_value: 47999, additional_value: null, comments: [] },
  promotions: [],
  badges: [{ type: 3, text: 'Наша марка' }, { type: 3, text: 'Продукт не содержит лактозу' }],
  url: '/products/banany-mini-123456_KG/',
};

test('reads a card discount', () => {
  assert.deepEqual(toItem(cardDiscount), {
    id: 'globus:579120_ST',
    name: 'Молоко для капучино Вкуснотеево Barista 3,5%, 920мл',
    price: 144.99,
    oldPrice: 185.99,
    promo: true,
    cardPrice: true,
    tags: ['-22%'],
    image: 'https://image.globus.ru/mobile/27/16/4682716.jpg',
    url: 'https://www.globus.ru/products/moloko-dlya-kapuchino-579120_ST/',
    inStock: true,
    size: null,
  });
});

test('goods sold by the piece with an estimated weight: price per piece, unit price per kg', () => {
  const item = toItem(byPiece);
  assert.equal(item.price, 28);
  assert.equal(item.oldPrice, null);
  assert.equal(item.cardPrice, false);
  assert.deepEqual(item.amount, { base: 'kg', qty: 0.2 });
  assert.deepEqual(item.unitPrice, { value: 139.99, base: 'kg' });
  assert.equal(item.size, '1 шт ~0.2 кг');
  assert.equal(item.image, null);
});

test('goods sold per kg, out of stock, long badges dropped', () => {
  const item = toItem(byKg);
  assert.equal(item.name, 'Бананы мини');
  assert.equal(item.price, 479.99);
  assert.deepEqual(item.unitPrice, { value: 479.99, base: 'kg' });
  assert.deepEqual(item.amount, { base: 'kg', qty: 1 });
  assert.equal(item.inStock, false);
  assert.deepEqual(item.tags, ['Наша марка', 'цена за кг']);
});
