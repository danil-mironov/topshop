import assert from 'node:assert/strict';
import test from 'node:test';
import { searchStore } from '../src/search.js';
import { pyaterochka } from '../src/stores/x5.js';

// Shaped like what the extension passes on from the X5 catalog API.
const milk = {
  plu: 4358516,
  name: 'Молоко Домик в деревне ультрапастеризованное безлактозное 1.8%, 950г',
  prices: { regular: '139.99', discount: '109.99', cpd_promo_price: null, markdown: null },
  package_quantity: '924 мл',
  uom: 'шт',
  is_available: true,
  price_unit_label: null,
  image: 'https://catalog-images.x5static.net/product/4358516-main/320x320.jpeg',
  labels: [],
};
const cheeseByWeight = {
  plu: 78001656,
  name: 'Сыр Ламбер 50% БЗМЖ',
  prices: { regular: '124.90', discount: null, cpd_promo_price: '118.65' },
  package_quantity: null,
  uom: 'кг',
  is_available: true,
  price_unit_label: '100 г',
  image: 'javascript:alert(1)',
  labels: ['% от 1 кг'],
};
const cheeseTwoForLess = {
  plu: 4165208,
  name: 'Сыр полутвердый ЭкоНива Щучанский 50% БЗМЖ 200г',
  prices: { regular: '174.99', discount: null, cpd_promo_price: '158.57' },
  package_quantity: '200 г',
  uom: 'шт',
  is_available: false,
  labels: ['% от 2 шт'],
};

test('reads Пятёрочка products passed on by the extension', () => {
  const [m, byWeight, two] = pyaterochka.parse([milk, cheeseByWeight, cheeseTwoForLess]);

  assert.equal(m.id, 'pyaterochka:4358516');
  assert.equal(m.price, 109.99);
  assert.equal(m.oldPrice, 139.99);
  assert.equal(m.promo, true);
  assert.equal(m.size, '924 мл');
  assert.equal(m.inStock, true);
  assert.equal(m.url, 'https://5ka.ru/product/4358516/');
  assert.match(m.image, /^https:\/\/catalog-images\.x5static\.net\//);

  // sold by weight: the shelf price is per 100 g, and "от 1 кг" is only a tag
  assert.equal(byWeight.price, 124.9);
  assert.deepEqual(byWeight.amount, { base: 'kg', qty: 0.1 });
  assert.deepEqual(byWeight.tags, ['цена за 100 г', 'от 1 кг — 118,65 ₽ за 100 г']);
  assert.equal(byWeight.image, null);

  // "% от 2 шт": one pack still costs the regular price
  assert.equal(two.price, 174.99);
  assert.equal(two.oldPrice, null);
  assert.deepEqual(two.tags, ['от 2 шт — 158,57 ₽']);
  assert.equal(two.inStock, false);
});

test('drops anything that does not look like a product', () => {
  const junk = [null, 'x', { plu: 'abc', name: 'x', prices: { regular: '10' } }, { plu: 1, name: 'x', prices: { regular: '-5' } }, { plu: 2, prices: { regular: '5' } }];
  assert.deepEqual(pyaterochka.parse(junk), []);
  assert.deepEqual(pyaterochka.parse('not a list'), []);
});

test('a chain behind the extension is searched with what the page hands over', async () => {
  const store = { sap: '3CEX', address: 'г. Москва, ул. Примерная, д. 1' };
  const r = await searchStore('pyaterochka', 'молоко', { store, products: [milk, cheeseByWeight] });
  assert.equal(r.store.status, 'ok');
  assert.equal(r.store.shop, 'цены доставки из магазина: ул. Примерная, д. 1');
  assert.deepEqual(r.store.place, { address: store.address, query: `Пятёрочка, ${store.address}` });
  assert.deepEqual(r.items.map((i) => i.id), ['pyaterochka:4358516']); // cheese is not milk
  assert.deepEqual(r.items[0].unitPrice, { value: 119.04, base: 'l' });

  assert.equal((await searchStore('pyaterochka', 'молоко')).store.status, 'bridge');
  const failed = await searchStore('pyaterochka', 'молоко', { error: 'просит пройти проверку' });
  assert.equal(failed.store.status, 'error');
  assert.equal(failed.store.message, 'просит пройти проверку');
  assert.equal((await searchStore('perekrestok', 'молоко', { none: true, store: null, products: [] })).store.message, 'не доставляет по вашему адресу');
  const cityFirst = await searchStore('perekrestok', 'молоко', { store: { sap: 'B424', address: 'Москва г, Примерное ш, Дом 6' }, products: [] });
  assert.equal(cityFirst.store.shop, 'цены доставки из магазина: Примерное ш, Дом 6');
});

test('a query in Latin letters that finds little is asked again in Russian ones', async () => {
  const store = { sap: '3CEX', address: 'г. Москва, ул. Примерная, д. 1' };
  const milks = Array.from({ length: 5 }, (_, k) => ({ ...milk, plu: 4358516 + k }));
  // the store understood "moloko": its products count without asking again
  const understood = await searchStore('pyaterochka', 'moloko', { store, products: milks });
  assert.equal(understood.items.length, 5);
  assert.equal(understood.store.retry, undefined);
  // it found little: the page asks the extension again with «молоко»
  assert.deepEqual((await searchStore('pyaterochka', 'moloko', { store, products: [milk] })).store.retry, ['молоко']);
  const notUnderstood = await searchStore('pyaterochka', 'vjkjrj', { store, products: [cheeseByWeight] });
  assert.equal(notUnderstood.items.length, 0);
  assert.deepEqual(notUnderstood.store.retry, ['молоко']);
  assert.equal((await searchStore('pyaterochka', 'молоко', { store, products: [cheeseByWeight] })).store.retry, undefined);
});
