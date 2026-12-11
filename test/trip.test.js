import assert from 'node:assert/strict';
import test from 'node:test';
import { orderStops, planTrip, routeUrl, shopsOf } from '../public/trip.js';

const home = { lat: 55.7, lon: 37.5 };
const at = (lat, lon, extra = {}) => ({ place: { lat, lon, ...extra } });

test('products go by the shop to buy them in; delivery and city-wide prices need no walk', () => {
  const items = [
    { id: 'magnit:1', storeId: 'magnit', storeName: 'Магнит', price: 50, qty: 2, place: { address: 'M', lat: 55.7, lon: 37.52, distanceKm: 1.3 }, shop: 'Магнит у дома' },
    { id: 'fixprice:1', storeId: 'fixprice', storeName: 'Fix Price', price: 99, qty: 1, place: { address: 'F1', lat: 55.72, lon: 37.5 } },
    { id: 'fixprice:2', storeId: 'fixprice', storeName: 'Fix Price', price: 49.5, qty: 1, place: { address: 'F2', lat: 55.72, lon: 37.52 } },
    { id: 'magnit:2', storeId: 'magnit', storeName: 'Магнит', price: 10.1, qty: 3, place: { address: 'M', lat: 55.7, lon: 37.52 } },
    { id: 'lavka:1', storeId: 'lavka', storeName: 'Яндекс Лавка', price: 200, qty: 1, place: null, shop: 'доставка по вашему адресу' },
  ];
  const trip = planTrip(items, home);
  assert.equal(trip.total, 478.8);
  // a square round home: it ends at Магнит, the shop nearest home
  assert.deepEqual(
    trip.stops.map((g) => [g.storeId, g.items.map((i) => i.id), g.total]),
    [
      ['fixprice', ['fixprice:1'], 99],
      ['fixprice', ['fixprice:2'], 49.5],
      ['magnit', ['magnit:1', 'magnit:2'], 130.3],
    ],
  );
  assert.deepEqual(
    trip.rest.map((g) => [g.storeId, g.shop]),
    [['lavka', 'доставка по вашему адресу']],
  );
});

test('a shop known by its address first and found on the map later is still one shop', () => {
  const groups = shopsOf([
    { id: 'pyaterochka:1', storeId: 'pyaterochka', price: 10, qty: 1, place: { address: 'г Москва, ул Примерная, д 8' } },
    { id: 'pyaterochka:2', storeId: 'pyaterochka', price: 20, qty: 1, place: { address: 'г Москва, ул Примерная, д 8', lat: 55.71, lon: 37.49 } },
  ]);
  assert.equal(groups.length, 1);
  assert.deepEqual([groups[0].place.lat, groups[0].total], [55.71, 30]);
});

test('the way round the shops does not cross itself', () => {
  const ring = ['N', 'E', 'S', 'W'];
  const shops = { N: at(55.71, 37.5), E: at(55.7, 37.518), S: at(55.69, 37.5), W: at(55.7, 37.482) };
  const stops = ['S', 'N', 'W', 'E'].map((name) => ({ name, ...shops[name] }));
  const order = orderStops(home, stops).map((s) => s.name);
  for (let k = 1; k < order.length; k++) {
    const gap = Math.abs(ring.indexOf(order[k]) - ring.indexOf(order[k - 1]));
    assert.ok(gap === 1 || gap === 3, `${order.join('→')}: ${order[k - 1]} and ${order[k]} are not next to each other`);
  }
});

test('many shops: still round, not back and forth', () => {
  const stops = Array.from({ length: 9 }, (_, k) => {
    const a = (2 * Math.PI * k) / 9;
    return { k, ...at(55.7 + 0.01 * Math.cos(a), 37.5 + 0.018 * Math.sin(a)) };
  });
  const shuffled = [4, 0, 7, 2, 8, 5, 1, 6, 3].map((k) => stops[k]);
  const order = orderStops(home, shuffled).map((s) => s.k);
  for (let k = 1; k < order.length; k++) {
    const gap = Math.abs(order[k] - order[k - 1]);
    assert.ok(gap === 1 || gap === 8, `${order.join('→')}`);
  }
});

test('shops known only by their address go first; without a home address, the nearest first', () => {
  const byAddress = { name: 'X5', place: { address: 'г Москва, ул Примерная, д 8' } };
  const far = { name: 'far', ...at(55.75, 37.6, { distanceKm: 8 }) };
  const near = { name: 'near', ...at(55.701, 37.5, { distanceKm: 0.1 }) };
  assert.deepEqual(
    orderStops(home, [far, byAddress, near]).map((s) => s.name),
    ['X5', 'far', 'near'],
  );
  assert.deepEqual(
    orderStops(null, [far, byAddress, near]).map((s) => s.name),
    ['X5', 'near', 'far'],
  );
});

test('the route in Yandex Maps: from home round the shops and back, or from where you are', () => {
  const stops = [at(55.71, 37.52), { place: { address: 'г Москва, ул Примерная, д 8' } }];
  assert.equal(
    routeUrl(home, stops, 'mt'),
    `https://yandex.ru/maps/?rtext=55.7%2C37.5~55.71%2C37.52~${encodeURIComponent('г Москва, ул Примерная, д 8')}~55.7%2C37.5&rtt=mt`,
  );
  assert.equal(routeUrl(null, [at(55.7123456789, 37.52)]), 'https://yandex.ru/maps/?rtext=~55.712346%2C37.52&rtt=pd');
});
