// The extension's background script, run with a stand-in for Chrome's APIs and the sites.

import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import vm from 'node:vm';

const SOURCE = readFileSync(new URL('../extension/background.js', import.meta.url), 'utf8');
const json = (data, status = 200) => new Response(JSON.stringify(data), { status, headers: { 'content-type': 'application/json' } });
const botCheck = () => new Response('<html><script src="/challenge.js"></script></html>', { status: 403, headers: { 'content-type': 'text/html' } });

const FROM_APP = { id: 'topshop', tab: { id: 1 }, origin: 'http://localhost:3030' };

// sites(url, { inTab }) answers the extension's requests
function loadBackground(sites) {
  let onMessage;
  let inTab = false;
  const calls = [];
  const session = new Map();
  const chrome = {
    runtime: { id: 'topshop', onMessage: { addListener: (fn) => (onMessage = fn) } },
    storage: {
      session: {
        get: async (key) => (session.has(key) ? { [key]: session.get(key) } : {}),
        set: async (values) => Object.entries(values).forEach(([k, v]) => session.set(k, v)),
      },
    },
    alarms: { create: async () => {}, onAlarm: { addListener() {} } },
    tabs: {
      query: async () => [],
      create: async () => ({ id: 7 }),
      get: async () => ({ id: 7, status: 'complete' }),
      onUpdated: { addListener() {}, removeListener() {} },
    },
    scripting: {
      executeScript: async ({ func, args }) => {
        inTab = true;
        try {
          return [{ result: await func(...args) }];
        } finally {
          inTab = false;
        }
      },
    },
  };
  const fetch = async (url) => {
    calls.push({ url: String(url), inTab });
    return sites(String(url), { inTab });
  };
  // short waits (between tries) pass at once; the long guard timers stay real
  const quickTimeout = (fn, ms) => setTimeout(fn, ms >= 10000 ? ms : 0);
  vm.runInNewContext(SOURCE, { chrome, fetch, URL, URLSearchParams, setTimeout: quickTimeout, clearTimeout });
  // Chrome passes messages as JSON, which also gives them this realm's Object prototype
  const ask = (msg, sender = FROM_APP) =>
    new Promise((resolve) => onMessage(msg, sender, (res) => resolve(JSON.parse(JSON.stringify(res)))));
  return { ask, calls };
}

const product = {
  plu: 3684740,
  name: 'Молоко сгущённое',
  prices: { regular: '99.99', discount: null },
  package_quantity: '380 г',
  uom: 'шт',
  is_available: true,
  price_unit_label: null,
  image_links: { small: ['https://catalog-images.x5static.net/product/3684740-main/320x320.jpeg'], normal: [] },
  labels: [{ label: '% от 2 шт', bg_color: '#FFD700' }],
  rating: { rating_average: 4.9 },
  product_advert: { token: 'secret-ish' },
};

const fiveka = (url) => {
  if (url.includes('/orders/stores/')) return json({ sap_code: '3CEX', shop_address: 'г. Москва, ул. Примерная, д. 1' });
  if (url.includes('/stores/3CEX/search')) return json({ products: [product] });
  return json({}, 404);
};

test('searches the store that serves the address and passes on only product fields', async () => {
  const { ask, calls } = loadBackground(fiveka);
  const res = await ask({ op: 'search', chain: 'pyaterochka', q: 'молоко', lat: 55.75, lon: 37.62 });
  assert.equal(res.ok, true, res.error);
  assert.deepEqual(res.data.store, { sap: '3CEX', address: 'г. Москва, ул. Примерная, д. 1' });
  const [p] = res.data.products;
  assert.deepEqual(Object.keys(p).sort(), ['image', 'is_available', 'labels', 'name', 'package_quantity', 'plu', 'price_unit_label', 'prices', 'uom'].sort());
  assert.deepEqual(p.labels, ['% от 2 шт']);
  assert.match(calls[1].url, /^https:\/\/5d\.5ka\.ru\/api\/catalog\/v3\/stores\/3CEX\/search\?.*q=%D0%BC/);

  // the store is remembered for the address
  await ask({ op: 'search', chain: 'pyaterochka', q: 'хлеб', lat: 55.75, lon: 37.62 });
  assert.equal(calls.filter((c) => c.url.includes('/orders/stores/')).length, 1);
});

test('answers only the TopShop page, and only its two kinds of request', async () => {
  const { ask, calls } = loadBackground(fiveka);
  const q = { op: 'search', chain: 'pyaterochka', q: 'молоко', lat: 55.75, lon: 37.62 };
  assert.equal((await ask(q, { ...FROM_APP, origin: 'https://evil.example' })).error, 'запрос не от страницы TopShop');
  assert.equal((await ask(q, { ...FROM_APP, tab: undefined })).ok, false);
  assert.equal((await ask({ ...q, op: 'fetch', url: 'https://5ka.ru/' })).error, 'неизвестная команда');
  assert.equal((await ask({ ...q, chain: 'lenta' })).error, 'неизвестная сеть');
  assert.equal((await ask({ ...q, lat: 'here' })).error, 'неверный запрос');
  assert.equal(calls.length, 0);
});

test('no store for the address is an answer, not an error', async () => {
  const { ask } = loadBackground((url) =>
    url.includes('/orders/stores/') ? json({ detail: { code: 15102, message: 'Магазин не был найден' } }, 400) : json({ products: [product] }),
  );
  const res = await ask({ op: 'search', chain: 'perekrestok', q: 'молоко', lat: 10, lon: 10 });
  assert.deepEqual(res, { ok: true, data: { store: null, products: [], none: true } });
});

test('when the site wants its bot check, asks again from a tab of the site', async () => {
  const { ask, calls } = loadBackground((url, { inTab }) => (inTab ? fiveka(url) : botCheck()));
  const res = await ask({ op: 'search', chain: 'pyaterochka', q: 'молоко', lat: 55.75, lon: 37.62 });
  assert.equal(res.ok, true, res.error);
  assert.equal(res.data.products.length, 1);
  assert.deepEqual(calls.map((c) => c.inTab), [false, true, false, true]);
});

test("a freshly opened tab gets a few seconds to pass the site's own check", async () => {
  let tabTries = 0;
  const { ask } = loadBackground((url, { inTab }) => (inTab && ++tabTries > 2 ? fiveka(url) : botCheck()));
  const res = await ask({ op: 'search', chain: 'pyaterochka', q: 'молоко', lat: 55.75, lon: 37.62 });
  assert.equal(res.ok, true, res.error);
  assert.equal(res.data.products.length, 1);
});

test('a check the browser does not pass by itself is reported after a few tries', async () => {
  const { ask, calls } = loadBackground(() => botCheck());
  const res = await ask({ op: 'search', chain: 'pyaterochka', q: 'молоко', lat: 55.75, lon: 37.62 });
  assert.equal(res.ok, false);
  assert.match(res.error, /^5ka\.ru просит пройти проверку/);
  assert.equal(calls.length, 1 + 4); // straight, then 4 times from the tab
});
