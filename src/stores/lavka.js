// Яндекс Лавка: the JSON API behind lavka.yandex.ru. Lavka delivers from dark stores,
// so prices and stock are those of the delivery zone your address falls into.
// Like the website, we first open the main page: it gives us an anonymous session
// (cookies) and CSRF tokens, which the API expects back on every request.
// If Yandex ever answers with a captcha, we stop asking for a while instead of retrying.

import { http, HttpError, TtlCache } from '../http.js';

export const id = 'lavka';
export const name = 'Яндекс Лавка';
export const color = '#0a8f80';
export const delivery = true; // prices of the delivery zone: no shop to walk into

const SITE = 'https://lavka.yandex.ru';
const SESSION_TTL_MS = 30 * 60 * 1000;
const PAUSE_AFTER_CAPTCHA_MS = 60 * 60 * 1000;

let session = null; // { cookie, csrf, csrfBff, expires }
let opening = null; // one handshake at a time, shared by parallel requests
let pausedUntil = 0;
const zoneCache = new TtlCache(6 * 60 * 60 * 1000);

const isCaptcha = (res) => Boolean(res.headers.get('x-yandex-captcha')) || /captcha/i.test(res.url);

function stopOnCaptcha(res) {
  if (!isCaptcha(res) && res.status !== 403 && res.status !== 429) return;
  session = null;
  pausedUntil = Date.now() + PAUSE_AFTER_CAPTCHA_MS;
  throw new HttpError('Яндекс показал капчу вместо данных, Лавку пока не спрашиваем', { status: res.status });
}

function readScriptJson(html, scriptId) {
  const at = html.indexOf(`id="${scriptId}"`);
  if (at < 0) return null;
  const start = html.indexOf('>', at) + 1;
  try {
    return JSON.parse(html.slice(start, html.indexOf('</script>', start)));
  } catch {
    return null;
  }
}

function openSession() {
  if (session && Date.now() < session.expires) return session;
  opening ??= newSession().finally(() => {
    opening = null;
  });
  return opening;
}

async function newSession() {
  const res = await http(`${SITE}/`, { headers: { Accept: 'text/html' } });
  stopOnCaptcha(res);
  if (!res.ok) throw new HttpError(`сайт ответил ошибкой ${res.status}`, { status: res.status });
  const props = readScriptJson(await res.text(), '__page_props__-data');
  if (!props?.csrfToken) throw new HttpError('не удалось открыть сессию Лавки (сайт изменился?)');
  // Send back the cookies the site has just set for us (a deleted one comes with an empty value).
  const cookie = res.headers
    .getSetCookie()
    .map((c) => c.split(';')[0].trim())
    .filter((kv) => kv.indexOf('=') > 0 && kv.indexOf('=') < kv.length - 1)
    .join('; ');
  session = { cookie, csrf: props.authProxyCsrfToken, csrfBff: props.csrfToken, expires: Date.now() + SESSION_TTL_MS };
  return session;
}

// The site's own API calls go to /api/v1/providers/…
async function api(path, body) {
  if (Date.now() < pausedUntil) throw new HttpError('Яндекс недавно показал капчу, Лавку пока не спрашиваем');
  for (let attempt = 0; attempt < 2; attempt++) {
    const s = await openSession();
    const headers = {
      Accept: 'application/json',
      Cookie: s.cookie,
      'X-Csrf-Token-Bff': s.csrfBff,
      'X-Lavka-Web-Locale': 'ru',
      'X-Requested-With': 'XMLHttpRequest',
    };
    if (s.csrf) headers['X-Csrf-Token'] = s.csrf;
    const res = await http(`${SITE}/api/v1/providers/${path}`, { method: 'POST', headers, json: body });
    stopOnCaptcha(res);
    const text = await res.text();
    // An expired session: open a new one and try once more.
    if (res.status === 401 && attempt === 0) {
      session = null;
      continue;
    }
    let data;
    try {
      data = JSON.parse(text);
    } catch {
      throw new HttpError('сайт вернул не то, что ожидалось (не JSON)', { status: res.status, body: text.slice(0, 200) });
    }
    if (!res.ok) {
      const code = data?.data?.data?.response?.code ?? data?.code;
      throw Object.assign(new HttpError(`сайт ответил ошибкой ${res.status}${code ? ` (${code})` : ''}`, { status: res.status, body: text.slice(0, 300) }), { code });
    }
    return data;
  }
  throw new HttpError('не удалось открыть сессию Лавки');
}

// Which Lavka serves the address: the usual one (a dark store nearby) or "Лавка Супермаркет"
// (a bigger range). Where both deliver, prefer the usual one, like the site does.
export async function resolve(location) {
  const { lat, lon } = location;
  return zoneCache.wrap(`${lat.toFixed(4)},${lon.toFixed(4)}`, async () => {
    const data = await api('v2/startup', { longitude: lon, latitude: lat });
    const depots = (data.depots ?? []).filter((d) => d.available && !d.depotCustomTags?.includes('lavka_offline'));
    const depot = depots.find((d) => !d.isSupermarket) ?? depots.find((d) => d.isSupermarket);
    if (!data.exists || !data.available || !depot) return { available: false, lat, lon };
    return {
      available: true,
      depotId: depot.depotId,
      depotType: depot.isSupermarket ? 'supermarket' : 'regular',
      lat,
      lon,
      city: data.cityName ?? null,
    };
  });
}

// Product names come with soft hyphens and zero-width spaces for line breaking.
const clean = (s = '') => s.replace(/[\u00ad\u200b-\u200d\ufeff]/g, '').replace(/\s+/g, ' ').trim();

export async function search(query, ctx) {
  const zone = ctx.stores?.lavka ?? (await resolve(ctx.location));
  if (!zone.available) throw new Error('Яндекс Лавка не доставляет по вашему адресу');
  const data = await api('search/v3/lavka', {
    text: query,
    productsLimit: 40,
    subcategoriesLimit: 0,
    position: { location: [zone.lon, zone.lat] },
    depotType: zone.depotType,
    source: 'manual_input',
    additionalData: {},
    useRetail: false,
    currencySign: '₽',
  });

  return parseProducts(data.cacheProducts ?? [], zone.depotType);
}

export function parseProducts(products, depotType) {
  const prefix = depotType === 'supermarket' ? '/supermarket' : '';
  return products
    .filter((p) => p.type === 'good' && Number(p.currentPrice) > 0)
    .map((p) => {
      const price = Number(p.currentPrice);
      const old = Number(p.oldPrice);
      const tags = (p.stickersV2 ?? []).filter((st) => st.stickerId !== 'discount' && st.text).map((st) => clean(st.text));
      if (p.isMarkdown || p.isExpiring) tags.push('уценка');
      // Lavka sells even fruit by the piece, and "amount" ("930 мл", "1 шт.") gives the size for unit prices.
      return {
        id: `lavka:${p.id}`,
        name: clean(p.longTitle || p.title),
        price,
        oldPrice: old > price ? old : null,
        promo: old > price,
        cardPrice: false,
        tags,
        image: p.snippetImage?.url?.replace('{w}x{h}', '400x400') ?? null,
        url: `${SITE}${prefix}/good/${p.deepLink || p.id}`,
        inStock: typeof p.available === 'boolean' ? p.available : null,
        size: p.amount ? clean(p.amount) : null,
      };
    });
}

export const shopLabel = (ctx) => {
  const z = ctx.stores?.lavka;
  if (!z) return null;
  if (!z.available) return 'не доставляет по вашему адресу';
  return z.depotType === 'supermarket' ? 'Лавка Супермаркет, доставка по вашему адресу' : 'доставка по вашему адресу';
};

export const cacheKey = (ctx) => {
  const z = ctx.stores?.lavka;
  return z?.available ? `${z.depotType}:${z.depotId}` : '';
};
