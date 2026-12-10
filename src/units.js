// Pack size parsing and unit prices, so "0,9 л за 79 ₽" and "1 л за 89 ₽" can be compared.

const NUM = String.raw`(\d+(?:[.,]\d+)?)`;
const MASS_UNIT = String.raw`(кг|гр|г|мл|л)`;
const END = String.raw`(?![а-яa-z])`; // \b does not work with Cyrillic

const UNITS = {
  кг: { base: 'kg', k: 1 },
  гр: { base: 'kg', k: 0.001 },
  г: { base: 'kg', k: 0.001 },
  л: { base: 'l', k: 1 },
  мл: { base: 'l', k: 0.001 },
  шт: { base: 'pcs', k: 1 },
};

const RE_MULTIPACK = new RegExp(String.raw`(\d+)\s*[xх×*]\s*${NUM}\s*${MASS_UNIT}${END}`);
const RE_PIECES_OF = new RegExp(String.raw`(\d+)\s*шт\.?\s*(?:по|[xх×*])\s*${NUM}\s*${MASS_UNIT}${END}`);
const RE_AMOUNT = new RegExp(String.raw`${NUM}\s*${MASS_UNIT}${END}`, 'g');
const RE_PIECES = new RegExp(String.raw`(\d+)\s*шт${END}`);

const toNumber = (s) => parseFloat(String(s).replace(',', '.'));

export function normalizeText(s) {
  return String(s ?? '')
    .replace(/&amp;/g, '&')
    .replace(/&nbsp;|&thinsp;/g, ' ')
    .replace(/[   ]/g, ' ')
    .toLowerCase()
    .replace(/ё/g, 'е');
}

function amount(value, unit) {
  const u = UNITS[unit];
  if (!u || !(value > 0)) return null;
  return { base: u.base, qty: +(value * u.k).toFixed(4) };
}

// Returns { base: 'kg' | 'l' | 'pcs', qty } or null.
// "Молоко 2,5% 900 мл" → { base: 'l', qty: 0.9 }; "Крупа 4х80 г" → { base: 'kg', qty: 0.32 }
export function parseAmount(text) {
  const s = normalizeText(text);
  let m = s.match(RE_MULTIPACK) ?? s.match(RE_PIECES_OF);
  if (m) return amount(toNumber(m[1]) * toNumber(m[2]), m[3]);
  const all = [...s.matchAll(RE_AMOUNT)];
  if (all.length) {
    const last = all[all.length - 1]; // the pack size is usually at the end of the name
    return amount(toNumber(last[1]), last[2]);
  }
  m = s.match(RE_PIECES);
  if (m) return amount(toNumber(m[1]), 'шт');
  return null;
}

export function unitPrice(price, amt) {
  if (!amt || !(price > 0) || !(amt.qty > 0)) return null;
  return { value: Math.round((price / amt.qty) * 100) / 100, base: amt.base };
}

// Kilograms and litres are compared with each other (milk is sold both ways); pieces are separate.
export const comparableGroup = (base) => (base === 'pcs' ? 'pcs' : 'mass');
