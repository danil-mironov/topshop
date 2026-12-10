// TopShop bridge. Пятёрочка and Перекрёсток answer requests from outside a browser with a
// bot check instead of prices, so the TopShop app on this computer asks this extension,
// and the extension asks the sites from your own Chrome, the way their pages do.
// It can make only the two catalog requests below: find the store for an address, search it.
// Searches come from the TopShop page in this Chrome, and from your other devices (the phone)
// through the app, which keeps them for this extension (see "relay" at the end).

const CHAINS = {
  pyaterochka: { api: 'https://5d.5ka.ru/api', site: 'https://5ka.ru/' },
  perekrestok: { api: 'https://x5m.x5.ru/tcx/api', site: 'https://www.perekrestok.ru/' },
};
// only the TopShop page on this computer may ask (see "matches" in manifest.json)
const APP_ORIGIN = /^http:\/\/(localhost|127\.0\.0\.1):3030$/;
const APP = 'http://127.0.0.1:3030';
// what the app needs from each product; the rest of the answer stays here
const PRODUCT_FIELDS = ['plu', 'name', 'prices', 'package_quantity', 'uom', 'is_available', 'price_unit_label'];
const STORE_TTL_MS = 6 * 60 * 60 * 1000;
const CLOSE_OUR_TAB_AFTER_MIN = 10;
// A site tab that has just opened may still be running the site's own check
// (the browser does it by itself in a few seconds): ask again a few times.
const TAB_ATTEMPTS = 4;
const TAB_RETRY_MS = 2500;

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  handle(msg, sender).then(
    (data) => sendResponse({ ok: true, data }),
    (e) => sendResponse({ ok: false, error: e.message }),
  );
  return true; // answers asynchronously
});

async function handle(msg, sender) {
  if (sender.id !== chrome.runtime.id || !sender.tab || !APP_ORIGIN.test(sender.origin ?? '')) {
    throw new Error('запрос не от страницы TopShop');
  }
  return search(msg);
}

// One search: the chain's store that serves the address, and what it has.
async function search(msg) {
  if (msg?.op !== 'search') throw new Error('неизвестная команда');
  const chain = CHAINS[msg.chain];
  if (!chain) throw new Error('неизвестная сеть');
  const q = String(msg.q ?? '').trim().slice(0, 80);
  const lat = Number(msg.lat);
  const lon = Number(msg.lon);
  if (!q || !Number.isFinite(lat) || !Number.isFinite(lon) || Math.abs(lat) > 90 || Math.abs(lon) > 180) {
    throw new Error('неверный запрос');
  }

  const store = await storeFor(msg.chain, lat, lon);
  if (!store) return { store: null, products: [], none: true };
  const params = new URLSearchParams({ mode: 'delivery', include_restrict: 'true', q, limit: '40' });
  const data = await getJson(msg.chain, `${chain.api}/catalog/v3/stores/${encodeURIComponent(store.sap)}/search?${params}`);
  const products = (Array.isArray(data?.products) ? data.products : []).slice(0, 60).map((p) => ({
    ...Object.fromEntries(PRODUCT_FIELDS.map((f) => [f, p[f] ?? null])),
    image: p.image_links?.small?.[0] ?? null,
    labels: (Array.isArray(p.labels) ? p.labels : []).map((l) => l?.label).filter((l) => typeof l === 'string'),
  }));
  return { store, products };
}

// The store that serves the address, as the site picks it when you enter a delivery address.
async function storeFor(chainId, lat, lon) {
  const key = `store:${chainId}:${lat.toFixed(4)},${lon.toFixed(4)}`;
  const saved = (await chrome.storage.session.get(key))[key];
  if (saved && Date.now() - saved.at < STORE_TTL_MS) return saved.store;

  let store = null;
  try {
    const params = new URLSearchParams({ lon: String(lon), lat: String(lat) });
    const data = await getJson(chainId, `${CHAINS[chainId].api}/orders/v1/orders/stores/?${params}`);
    if (data?.sap_code) store = { sap: String(data.sap_code), address: data.shop_address ?? null };
  } catch (e) {
    if (e.status !== 400) throw e; // 400: no store of the chain delivers to this address
  }
  await chrome.storage.session.set({ [key]: { store, at: Date.now() } });
  return store;
}

// First straight from the extension. If the site answers with its bot check instead of data,
// run the same request inside a tab of the site, exactly as the site's own page makes it.
// Nothing here solves or skips a check: if the site wants one, you pass it yourself.
async function getJson(chainId, url) {
  let answer = await fetchText(url).catch(() => null);
  for (let attempt = 0; !settled(answer) && attempt < TAB_ATTEMPTS; attempt++) {
    if (attempt > 0) await sleep(TAB_RETRY_MS);
    answer = await fetchInSiteTab(chainId, url).catch(() => null); // the tab may be reloading
  }
  if (settled(answer) && answer.status === 200) return JSON.parse(answer.text);
  if (settled(answer)) throw Object.assign(new Error('сайт отклонил запрос'), { status: answer.status });
  const host = new URL(CHAINS[chainId].site).host;
  throw new Error(`${host} просит пройти проверку: откройте сайт в Chrome, пройдите её и повторите поиск`);
}

// a real answer of the API (data, or "no store here"), not a bot check page
const settled = (r) =>
  Boolean(r) && (r.status === 200 || r.status === 400) && /json/.test(r.type) && /^\s*[{[]/.test(r.text);

async function fetchText(url) {
  const res = await fetch(url, { credentials: 'include', headers: { Accept: 'application/json' } });
  return { status: res.status, type: res.headers.get('content-type') ?? '', text: await res.text() };
}

async function fetchInSiteTab(chainId, url) {
  const tabId = await siteTab(chainId);
  const [injection] = await chrome.scripting.executeScript({
    target: { tabId },
    world: 'MAIN',
    args: [url],
    func: async (u) => {
      try {
        const res = await fetch(u, { credentials: 'include', headers: { Accept: 'application/json' } });
        return { status: res.status, type: res.headers.get('content-type') ?? '', text: await res.text() };
      } catch (e) {
        return { status: 0, type: '', text: String(e) };
      }
    },
  });
  return injection?.result ?? null;
}

// A tab of the site: yours if one is open, otherwise one opened in the background,
// which is closed again after some minutes without searches.
async function siteTab(chainId) {
  const site = CHAINS[chainId].site;
  const [open] = await chrome.tabs.query({ url: `${site}*`, status: 'complete' });
  if (open) {
    await keepOurTab(open.id);
    return open.id;
  }
  const tab = await chrome.tabs.create({ url: site, active: false });
  const { ourTabs = [] } = await chrome.storage.session.get('ourTabs');
  await chrome.storage.session.set({ ourTabs: [...ourTabs, tab.id] });
  await keepOurTab(tab.id);
  await waitLoaded(tab.id);
  return tab.id;
}

async function keepOurTab(tabId) {
  const { ourTabs = [] } = await chrome.storage.session.get('ourTabs');
  if (ourTabs.includes(tabId)) await chrome.alarms.create(`close:${tabId}`, { delayInMinutes: CLOSE_OUR_TAB_AFTER_MIN });
}

chrome.alarms.onAlarm.addListener(async (alarm) => {
  if (alarm.name === 'relay') return relay();
  if (!alarm.name.startsWith('close:')) return;
  const tabId = Number(alarm.name.slice('close:'.length));
  const { ourTabs = [] } = await chrome.storage.session.get('ourTabs');
  await chrome.storage.session.set({ ourTabs: ourTabs.filter((id) => id !== tabId) });
  try {
    const tab = await chrome.tabs.get(tabId);
    const stillOurs = Object.values(CHAINS).some((c) => tab.url?.startsWith(c.site));
    if (stillOurs && !tab.active) await chrome.tabs.remove(tabId); // never close a tab you are looking at
  } catch {
    // already closed
  }
});

function waitLoaded(tabId, timeoutMs = 25000) {
  return new Promise((resolve, reject) => {
    const done = (error) => {
      clearTimeout(timer);
      chrome.tabs.onUpdated.removeListener(onUpdated);
      error ? reject(error) : resolve();
    };
    const timer = setTimeout(() => done(new Error('сайт долго открывается')), timeoutMs);
    function onUpdated(id, info) {
      if (id === tabId && info.status === 'complete') done();
    }
    chrome.tabs.onUpdated.addListener(onUpdated);
    // it may have finished loading before we started listening
    chrome.tabs.get(tabId).then(
      (tab) => tab.status === 'complete' && done(),
      () => done(new Error('вкладка сайта закрылась')),
    );
  });
}

/* Searches of your other devices, such as the phone, which has no extension. The TopShop app
   on this computer keeps them for this extension: it waits for them in a request to the app,
   searches from this Chrome and brings the answers back. While the app runs, it keeps waiting;
   when the app is not running, it looks again every half a minute. */

let relaying = false;

async function relay() {
  if (relaying) return;
  relaying = true;
  // a call to Chrome now and then keeps it from stopping this script while it waits
  const keepAwake = setInterval(() => chrome.runtime.getPlatformInfo(), 20000);
  try {
    for (;;) {
      const asked = Date.now();
      const res = await fetch(`${APP}/api/bridge/next`, { cache: 'no-store' });
      if (res.status === 204 && Date.now() - asked > 1000) continue; // nothing for a while: wait again
      if (res.status !== 200) break; // not the TopShop app
      answer(await res.json()); // not awaited: the next search may come meanwhile
    }
  } catch {
    // the app is not running
  } finally {
    clearInterval(keepAwake);
    relaying = false;
  }
}

async function answer(job) {
  let reply;
  try {
    reply = { id: job?.id, ok: true, data: await search(job) };
  } catch (e) {
    reply = { id: job?.id, ok: false, error: e.message };
  }
  await fetch(`${APP}/api/bridge/result`, {
    method: 'POST',
    headers: { 'Content-Type': 'text/plain' }, // a simple request, without a preflight
    body: JSON.stringify(reply),
  }).catch(() => {});
}

chrome.alarms.create('relay', { periodInMinutes: 0.5 });
chrome.runtime.onStartup.addListener(relay);
relay();
