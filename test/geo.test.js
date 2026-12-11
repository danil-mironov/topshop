import assert from 'node:assert/strict';
import test from 'node:test';
import { locate } from '../src/context.js';
import { locateShop, spellAddress } from '../src/geo.js';

test("a chain's shop address is spelled out the way the map names streets and houses", () => {
  assert.deepEqual(spellAddress('г Москва, ул Матвеевская, д 8'), { city: 'Москва', street: 'Матвеевская улица', house: '8' });
  assert.deepEqual(spellAddress('Москва г, Аминьевское ш, Дом 6'), { city: 'Москва', street: 'Аминьевское шоссе', house: '6' });
  assert.deepEqual(spellAddress('г. Москва, ул. Маршала Тимошенко, д. 17 к 2'), {
    city: 'Москва',
    street: 'улица Маршала Тимошенко',
    house: '17 к2',
  });
  assert.deepEqual(spellAddress('г Москва, пр-кт Вернадского, д. 14, корп. 1, стр. 2'), {
    city: 'Москва',
    street: 'проспект Вернадского',
    house: '14 к1 с2',
  });
  assert.deepEqual(spellAddress('г Москва, 1-я Владимирская ул, д 10А'), { city: 'Москва', street: '1-я Владимирская улица', house: '10а' });
  assert.deepEqual(spellAddress('г Москва, Мичуринский пр-кт, Олимпийская Деревня, д 1/2'), {
    city: 'Москва',
    street: 'Мичуринский проспект',
    house: '1/2',
  });
  assert.equal(spellAddress('г Зеленоград, к 1505'), null); // no street to ask the map about
  assert.equal(spellAddress(''), null);
});

// Offline: the map answers with these places, whatever is asked.
async function withMap(places, fn) {
  const original = globalThis.fetch;
  const asked = [];
  globalThis.fetch = async (url) => {
    asked.push(new URL(String(url)));
    return new Response(JSON.stringify(places(asked.at(-1))), { headers: { 'content-type': 'application/json' } });
  };
  try {
    await fn(asked);
  } finally {
    globalThis.fetch = original;
  }
}

test('only that very house is taken from the map, and each house is asked about once', async () => {
  const answer = (url) =>
    url.searchParams.get('street').startsWith('8 ')
      ? [{ lat: '55.7036', lon: '37.4733', address: { road: 'Примерная улица', house_number: '8' } }]
      : [
          { lat: '55.70', lon: '37.46', address: { road: 'Тестовое шоссе' } }, // the street, not the house
          { lat: '55.71', lon: '37.45', address: { road: 'Тестовое шоссе', house_number: '60' } },
        ];
  await withMap(answer, async (asked) => {
    assert.deepEqual(await locateShop('г Москва, ул Примерная, д 8'), { lat: 55.7036, lon: 37.4733 });
    assert.deepEqual(await locateShop('г. Москва, ул. Примерная, д. 8'), { lat: 55.7036, lon: 37.4733 });
    assert.equal(asked.length, 1);
    assert.equal(asked[0].searchParams.get('street'), '8 Примерная улица');
    assert.equal(asked[0].searchParams.get('city'), 'Москва');
    assert.equal(await locateShop('Москва г, Тестовое ш, Дом 6'), null);
    assert.equal(await locateShop('где-то рядом'), null); // not an address: the map is not asked
    assert.equal(asked.length, 2);
  });
});

test('a shop found on the map gets its distance from home; a house of that number far away is not it', async () => {
  await withMap(
    () => [{ lat: '55.7036', lon: '37.4733', address: { house_number: '5' } }],
    async (asked) => {
      const place = { address: 'г Москва, ул Другая, д 5', query: 'Пятёрочка, г Москва, ул Другая, д 5' };
      const near = await locate(place, { lat: 55.7, lon: 37.47 });
      assert.deepEqual([near.lat, near.lon, near.query], [55.7036, 37.4733, place.query]);
      assert.ok(near.distanceKm > 0.3 && near.distanceKm < 0.6, String(near.distanceKm));
      assert.equal(await locate(place, { lat: 59.93, lon: 30.31 }), place); // home in another city
      assert.equal(asked.length, 1);
      const known = { address: 'ул. Примерная, 1', lat: 55.7, lon: 37.5 };
      assert.equal(await locate(known, { lat: 55.7, lon: 37.47 }), known);
      assert.equal(await locate(null, { lat: 55.7, lon: 37.47 }), null);
    },
  );
});
