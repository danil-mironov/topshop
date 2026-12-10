import assert from 'node:assert/strict';
import { test } from 'node:test';
import { parseResults, search } from '../src/stores/winelab.js';

// Trimmed products from winelab.ru /search/results (only the fields the adapter reads).
const price = (priceTagColor, value, minQuantity = 1) => ({ priceTagColor, value, minQuantity });
const FIXTURE = {
  results: [
    {
      code: '1021453',
      name: 'Вино Mogzauri Алазанская Долина красное полусладкое 0,75 л',
      url: '/product/1021453',
      stock: { stockLevel: 15 },
      price: price('GOLD', 549.99),
      volumePrices: [price('BASE', 777.76), price('GOLD', 549.99)],
      images: [
        { format: 'catalog', url: 'https://jmrkpxyvei.a.trbcdn.net/medias/1021453-300Wx300H-avif?context=a' },
        { format: 'product', url: 'https://jmrkpxyvei.a.trbcdn.net/medias/1021453-300Wx300H?context=b' },
      ],
    },
    {
      code: '1031628',
      name: 'Пиво Gallagher Lager светлое 0,45 л ж/б',
      url: '/product/1031628',
      stock: { stockLevel: 11 },
      price: price('GREEN3X', 98.53),
      volumePrices: [price('BASE', 109.48), price('PURPLE', 98.53), price('GREEN3X', 72.99, 3)],
      images: [],
    },
    {
      code: '1026828',
      name: 'Пиво Spaten Munchen Hell светлое 0,5 л ж/б',
      url: '/product/1026828',
      stock: { stockLevel: 0 },
      isPreorder: true,
      price: price('BASE', 299.99),
      volumePrices: [price('BASE', 299.99), price('PERSONAL', 199.99)],
    },
    { code: '1', name: 'Подарочный сертификат', url: '/product/1', price: null, volumePrices: [] },
  ],
};

test('reads WineLab search results', () => {
  const [gold, card, out, ...rest] = parseResults(FIXTURE);
  assert.equal(rest.length, 0, 'products without a price are skipped');

  assert.deepEqual(gold, {
    id: 'winelab:1021453',
    name: 'Вино Mogzauri Алазанская Долина красное полусладкое 0,75 л',
    price: 549.99,
    oldPrice: 777.76,
    promo: true,
    cardPrice: false,
    tags: [],
    image: 'https://jmrkpxyvei.a.trbcdn.net/medias/1021453-300Wx300H?context=b',
    url: 'https://www.winelab.ru/product/1021453',
    inStock: true,
    size: null,
  });

  // the loyalty-card price counts for one bottle, "3 for 2" only as a tag
  assert.equal(card.price, 98.53);
  assert.equal(card.oldPrice, 109.48);
  assert.equal(card.cardPrice, true);
  assert.deepEqual(card.tags, ['3 по цене 2']);
  assert.equal(card.image, null);

  // personal prices need a signed-in customer
  assert.equal(out.price, 299.99);
  assert.equal(out.oldPrice, null);
  assert.equal(out.promo, false);
  assert.equal(out.inStock, false);
  assert.deepEqual(out.tags, ['под заказ со склада']);
});

test('an empty answer gives no products', () => {
  assert.deepEqual(parseResults({ results: [], pagination: {} }), []);
  assert.deepEqual(parseResults(null), []);
});

// Offline: replaces fetch for one test, records the requests.
async function withFetch(respond, fn) {
  const original = globalThis.fetch;
  const calls = [];
  globalThis.fetch = async (url, init) => {
    calls.push({ url: String(url), headers: init.headers });
    return respond(String(url));
  };
  try {
    await fn(calls);
  } finally {
    globalThis.fetch = original;
  }
}

const json = (body, setCookies = []) =>
  new Response(JSON.stringify(body), {
    headers: [['content-type', 'application/json'], ...setCookies.map((c) => ['set-cookie', `${c}; Path=/`])],
  });
const ctx = { stores: { winelab: { code: 'O719', region: 'RU-MOW', address: 'бул. Цветной, д. 16/1' } } };

test('searches two pages in the chosen store', async () => {
  await withFetch(
    (url) => json({ results: url.includes('page=1') ? FIXTURE.results.slice(0, 2) : FIXTURE.results.slice(1, 3) }),
    async (calls) => {
      const items = await search('пиво', ctx);
      assert.deepEqual(items.map((i) => i.id), ['winelab:1021453', 'winelab:1031628', 'winelab:1026828']);
      assert.deepEqual(calls.map((c) => new URL(c.url).searchParams.get('page')).sort(), ['1', '2']);
      assert.equal(calls[0].headers.Cookie, 'currentRegion=RU-MOW; currentPOS=O719');
    },
  );
});

test('says so when the site falls back to its default store', async () => {
  await withFetch(
    () => json({ results: FIXTURE.results }, ['currentRegion=RU-MOW', 'currentPOS=M273']),
    () => assert.rejects(search('вино', ctx), /не принял выбранный магазин/),
  );
});

test('pauses after an anti-bot check instead of retrying', async () => {
  const challenge = '<html><head><script src="/__qrator/qauth.js"></script></head></html>';
  await withFetch(
    () => new Response(challenge, { status: 401, headers: { 'content-type': 'text/html' } }),
    async (calls) => {
      await assert.rejects(search('вино', ctx), /Qrator/);
      const sent = calls.length;
      await assert.rejects(search('пиво', ctx), /Qrator/);
      assert.equal(calls.length, sent, 'no new requests during the pause');
    },
  );
});
