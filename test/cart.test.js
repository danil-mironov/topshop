import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { cleanItem, openCart } from '../src/cart.js';

const milk = {
  id: 'magnit:1001',
  storeId: 'magnit',
  storeName: 'Магнит',
  name: 'Молоко 2,5% 930 мл',
  price: 89.99,
  oldPrice: 109.99,
  unitPrice: { value: 96.76, base: 'l' },
  size: '930 мл',
  image: 'https://example.com/milk.jpg',
  url: 'https://example.com/milk',
  place: { address: 'ул. Примерная, 1', lat: 55.7, lon: 37.5, distanceKm: 0.34 },
  shop: 'Магнит у дома, ул. Примерная, 1',
};

async function inTempDir(fn) {
  const dir = await mkdtemp(join(tmpdir(), 'topshop-cart-'));
  try {
    await fn(join(dir, 'cart.json'));
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

test('a product from a store website keeps only what the cart shows, with safe links only', () => {
  const item = cleanItem({ ...milk, url: 'javascript:alert(1)', image: 'data:image/png;base64,xx', qty: 3, extra: 'x', price: 89.994 });
  assert.equal(item.url, null);
  assert.equal(item.image, null);
  assert.equal(item.price, 89.99);
  assert.equal(item.qty, 3);
  assert.equal('extra' in item, false);
  assert.deepEqual(item.place, { address: 'ул. Примерная, 1', lat: 55.7, lon: 37.5, distanceKm: 0.34 });
  assert.equal(cleanItem({ ...milk, price: 0 }), null);
  assert.equal(cleanItem({ ...milk, id: '' }), null);
  assert.equal(cleanItem({ ...milk, name: 42 }), null);
  assert.equal(cleanItem(null), null);
  assert.equal(cleanItem({ ...milk, oldPrice: 50 }).oldPrice, null); // lower than the price: not an old price
  assert.equal(cleanItem({ ...milk, place: { lat: 'x' } }).place, null);
  assert.deepEqual(cleanItem({ ...milk, place: { address: 'г Москва, ул Примерная, д 8', query: 'Пятёрочка' } }).place, {
    address: 'г Москва, ул Примерная, д 8',
    distanceKm: null,
  });
  assert.equal(cleanItem({ ...milk, unitPrice: { value: 10, base: 'bucket' } }).unitPrice, null);
  assert.equal(cleanItem({ ...milk, qty: 500 }).qty, 99);
});

test('the cart: the same product again is one more of it, 0 takes it out, ticks stay, clearing', async () => {
  await inTempDir(async (file) => {
    const cart = openCart(file);
    assert.deepEqual(await cart.list(), { items: [] });
    await cart.add(milk);
    let { items } = await cart.add({ ...milk, price: 79.99 });
    assert.equal(items.length, 1);
    assert.equal(items[0].qty, 2);
    assert.equal(items[0].price, 79.99); // the price it has now
    ({ items } = await cart.add({ ...milk, id: 'pyaterochka:7', storeId: 'pyaterochka', storeName: 'Пятёрочка', place: null }));
    assert.equal(items.length, 2);
    ({ items } = await cart.update({ id: 'magnit:1001', done: true }));
    assert.equal(items[0].done, true);
    ({ items } = await cart.update({ id: 'magnit:1001', qty: 5 }));
    assert.equal(items[0].qty, 5);
    ({ items } = await cart.update({ id: 'gone:1', qty: 1 })); // taken out on the phone meanwhile
    assert.equal(items.length, 2);
    await assert.rejects(cart.update({ id: 'magnit:1001', qty: -1 }), { status: 400 });
    await assert.rejects(cart.add({ name: 'без цены' }), { status: 400 });

    // the app started again reads the same cart
    assert.deepEqual(
      (await openCart(file).list()).items.map((i) => [i.id, i.qty, i.done]),
      [
        ['magnit:1001', 5, true],
        ['pyaterochka:7', 1, false],
      ],
    );

    ({ items } = await cart.clear({ done: true }));
    assert.deepEqual(
      items.map((i) => i.id),
      ['pyaterochka:7'],
    );
    ({ items } = await cart.update({ id: 'pyaterochka:7', qty: 0 }));
    assert.deepEqual(items, []);
    await cart.add(milk);
    assert.deepEqual((await cart.clear(null)).items, []);
    assert.deepEqual(JSON.parse(await readFile(file, 'utf8')), { items: [] });
  });
});

test('a broken cart file gives an empty cart; changes made at the same moment all stay', async () => {
  await inTempDir(async (file) => {
    await writeFile(file, '{ not json');
    const cart = openCart(file);
    const warn = console.warn;
    console.warn = () => {};
    try {
      assert.deepEqual(await cart.list(), { items: [] });
    } finally {
      console.warn = warn;
    }
    await Promise.all([1, 2, 3].map((n) => cart.add({ ...milk, id: `magnit:${n}` })));
    assert.equal((await openCart(file).list()).items.length, 3);
  });
});
