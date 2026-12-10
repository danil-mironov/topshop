// ВкусВилл: has no open JSON API for search, but the search page is plain HTML
// with prices in it, so we read the product cards from the page.
// Prices are the default (Moscow) ones from the website.

import { http, HttpError } from '../http.js';

export const id = 'vkusvill';
export const name = 'ВкусВилл';
export const color = '#2e9d48';

const SITE = 'https://vkusvill.ru';

const ENTITIES = { '&quot;': '"', '&laquo;': '«', '&raquo;': '»', '&ndash;': '–', '&mdash;': '—', '&#39;': "'", '&#039;': "'" };

function decode(s = '') {
  return s
    .replace(/&amp;/g, '&')
    .replace(/&nbsp;|&thinsp;/g, ' ')
    .replace(/&quot;|&laquo;|&raquo;|&ndash;|&mdash;|&#0?39;/g, (e) => ENTITIES[e] ?? e)
    .replace(/\s+/g, ' ')
    .trim();
}

export function parseSearchPage(html) {
  const starts = [...html.matchAll(/<div class="ProductCard\b[^"]*js-product-v-tizer[^"]*"/g)].map((m) => m.index);
  const items = [];
  starts.forEach((start, i) => {
    const card = html.slice(start, starts[i + 1] ?? start + 30000);
    const pick = (re) => card.match(re)?.[1];

    const price = Number(pick(/js-datalayer-catalog-list-price hidden">\s*([\d.]+)/));
    if (!(price > 0)) return;
    const old = Number(pick(/js-datalayer-catalog-list-price-old hidden">\s*([\d.]+)/));
    const name = decode(
      pick(/js-datalayer-catalog-list-name[^"]*"\s+title="([^"]+)"/) ?? pick(/js-product-v-tizer__title-text">([^<]+)</) ?? '',
    );
    if (!name) return;
    const href = pick(/href="(\/goods\/[^"]+)"/);
    const per = pick(/CurrencyIcon--rub[\s\S]{0,200}?<\/span><\/span>\s*\/\s*(шт|кг)/);

    const item = {
      id: `vkusvill:${pick(/data-id="(\d+)"/) ?? href ?? name}`,
      name,
      price,
      oldPrice: old > price ? old : null,
      promo: old > price,
      cardPrice: false,
      tags: [],
      size: decode(pick(/js-product-v-tizer__title-weight">([^<]+)</) ?? '') || null,
      image: pick(/class="ProductCard__imageImg"[^>]*?\ssrc="([^"]+)"/) ?? null,
      url: href ? `${SITE}${href}` : null,
      inStock: null,
    };
    if (per === 'кг') {
      item.amount = { base: 'kg', qty: 1 };
      item.unitPrice = { value: price, base: 'kg' };
      item.tags.push('цена за кг');
    }
    items.push(item);
  });
  return items;
}

export async function search(query) {
  const res = await http(`${SITE}/search/?${new URLSearchParams({ type: 'products', q: query })}`, {
    headers: { Accept: 'text/html' },
  });
  if (!res.ok) throw new HttpError(`сайт ответил ошибкой ${res.status}`, { status: res.status });
  return parseSearchPage(await res.text());
}

export const shopLabel = () => 'цены сайта (Москва)';
