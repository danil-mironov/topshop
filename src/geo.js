// Address ↔ coordinates via OpenStreetMap Nominatim (free, no key; max ~1 request/second,
// which is fine for a personal app that geocodes only when you change the address).

import { getJson, TtlCache } from './http.js';

const NOMINATIM = 'https://nominatim.openstreetmap.org';
const cache = new TtlCache(24 * 60 * 60 * 1000);

function cityOf(address = {}) {
  return address.city || address.town || address.village || address.municipality || address.state || '';
}

function shortLabel(address = {}, fallback = '') {
  const street = [address.road, address.house_number].filter(Boolean).join(', ');
  const city = cityOf(address);
  const label = [city, street].filter(Boolean).join(', ');
  return label || fallback;
}

export function geocode(query) {
  const params = new URLSearchParams({
    format: 'jsonv2',
    addressdetails: '1',
    limit: '6',
    countrycodes: 'ru',
    'accept-language': 'ru',
    q: query,
  });
  return cache.wrap(`fwd:${query.toLowerCase()}`, async () => {
    const { data } = await getJson(`${NOMINATIM}/search?${params}`);
    const seen = new Set();
    return data
      .map((r) => ({
        lat: Number(r.lat),
        lon: Number(r.lon),
        label: shortLabel(r.address, r.display_name),
        details: r.display_name,
        city: cityOf(r.address),
      }))
      .filter((r) => {
        // one building often comes back several times (the house, shops inside it, entrances)
        const key = r.label.toLowerCase();
        if (seen.has(key)) return false;
        seen.add(key);
        return true;
      });
  });
}

export function reverseGeocode(lat, lon) {
  const params = new URLSearchParams({
    format: 'jsonv2',
    addressdetails: '1',
    'accept-language': 'ru',
    lat: String(lat),
    lon: String(lon),
  });
  return cache.wrap(`rev:${lat.toFixed(5)},${lon.toFixed(5)}`, async () => {
    const { data } = await getJson(`${NOMINATIM}/reverse?${params}`);
    return { label: shortLabel(data.address, data.display_name), city: cityOf(data.address) };
  });
}

export function distanceKm(a, b) {
  const rad = (d) => (d * Math.PI) / 180;
  const dLat = rad(b.lat - a.lat);
  const dLon = rad(b.lon - a.lon);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.sin(dLon / 2) ** 2;
  return 2 * 6371 * Math.asin(Math.sqrt(h));
}

/* ---------- a shop by its address ---------- */
// Пятёрочка and Перекрёсток name their shop only by its address, written the way the chains
// write it: "г Москва, ул Матвеевская, д 8", "Москва г, Аминьевское ш, Дом 6". Nominatim finds
// the street in that, not the house, so the address is spelled out the way the map names
// things ("8 Матвеевская улица") and only that very house is taken.

const STREET_TYPES = new Map(
  Object.entries({
    улица: ['ул', 'улица'],
    шоссе: ['ш', 'шоссе'],
    проспект: ['пр-кт', 'пр-т', 'просп', 'проспект'],
    переулок: ['пер', 'переулок'],
    бульвар: ['б-р', 'бул', 'бульв', 'бульвар'],
    набережная: ['наб', 'набережная'],
    площадь: ['пл', 'площадь'],
    проезд: ['пр-д', 'проезд'],
    тупик: ['туп', 'тупик'],
    аллея: ['ал', 'аллея'],
    линия: ['линия'],
    микрорайон: ['мкр', 'микрорайон'],
    квартал: ['кв-л', 'квартал'],
  }).flatMap(([full, forms]) => forms.map((form) => [form, full])),
);
// "Матвеевская улица", "Ленинский проспект", but "улица Маршала Тимошенко"
const ADJECTIVE = /(?:ая|яя|ое|ее|ий|ый|ой|ие|ые)$/i;
const BUILDING = '\\d+[а-яё]?(?:\\/\\d+[а-яё]?)?';
const HOUSE = new RegExp(`^(?:(?:д|дом|вл|влд|владение|зд|здание)\\.?\\s*)?(${BUILDING}(?:\\s*\\S.*)?)$`, 'i');
const HOUSE_PARTS = new RegExp(
  `^(${BUILDING})(?:\\s*(?:к|корп|корпус)\\.?\\s*(\\d+[а-яё]?))?(?:\\s*(?:с|стр|строение)\\.?\\s*(\\d+[а-яё]?))?$`,
  'i',
);

function spellStreet(part) {
  const words = part.split(/\s+/);
  const at = words.findIndex((w) => STREET_TYPES.has(w.toLowerCase().replace(/\.$/, '')));
  if (at < 0 || words.length < 2) return null;
  const type = STREET_TYPES.get(words[at].toLowerCase().replace(/\.$/, ''));
  const name = words.filter((_, k) => k !== at).join(' ');
  return ADJECTIVE.test(name) ? `${name} ${type}` : `${type} ${name}`;
}

// "17 к 2", "17к2", "17 корп. 2" → "17 к2"; "6 стр 1" → "6 с1"
function spellHouse(text) {
  const m = HOUSE_PARTS.exec(text.trim());
  return m ? [m[1], m[2] && `к${m[2]}`, m[3] && `с${m[3]}`].filter(Boolean).join(' ').toLowerCase() : null;
}

// The same house however it is written: "17 к2", "17к2", "17 корпус 2".
const houseKey = (text) =>
  String(text ?? '')
    .toLowerCase()
    .replace(/корпус|корп\.?/g, 'к')
    .replace(/строение|стр\.?/g, 'с')
    .replace(/\s+/g, '');

// "г Москва, ул Матвеевская, д 8" → { city: 'Москва', street: 'Матвеевская улица', house: '8' }, or null.
export function spellAddress(address) {
  let city = null;
  let street = null;
  let house = null;
  const extra = [];
  for (const part of String(address ?? '').split(',').map((p) => p.trim()).filter(Boolean)) {
    const town = /^(?:г|город)\.?\s+(.+)$/i.exec(part) ?? /^(.+?)\s+г\.?$/i.exec(part);
    const named = !town && spellStreet(part); // before the house: "1-я Владимирская ул" starts with a digit
    if (town) city = town[1];
    else if (named) street ??= named;
    else if (!house && HOUSE.test(part)) house = HOUSE.exec(part)[1];
    else if (house && /^(?:к|корп|корпус|с|стр|строение)\.?\s*\d/i.test(part)) extra.push(part); // "д 14, корп. 1"
  }
  const building = house && spellHouse([house, ...extra].join(' '));
  return street && building ? { city, street, house: building } : null;
}

const shops = new TtlCache(7 * 24 * 60 * 60 * 1000, 100); // shops do not move
const unanswered = new TtlCache(10 * 60 * 1000, 100); // the map did not answer: ask again later
let turn = Promise.resolve();

// Nominatim asks for no more than one request a second.
function oneAtATime(fn) {
  const run = turn.then(fn);
  turn = run.catch(() => {}).then(() => new Promise((resolve) => setTimeout(resolve, 1100)));
  return run;
}

async function findHouse({ city, street, house }) {
  const params = new URLSearchParams({
    format: 'jsonv2',
    addressdetails: '1',
    limit: '5',
    countrycodes: 'ru',
    'accept-language': 'ru',
    street: `${house} ${street}`,
  });
  if (city) params.set('city', city);
  const { data } = await getJson(`${NOMINATIM}/search?${params}`, { timeout: 6000 });
  const hit = (Array.isArray(data) ? data : []).find((r) => houseKey(r.address?.house_number) === houseKey(house));
  const spot = hit && { lat: Number(hit.lat), lon: Number(hit.lon) };
  return spot && Number.isFinite(spot.lat) && Number.isFinite(spot.lon) ? spot : null;
}

// The shop at this address on the map: { lat, lon }, or null if the map does not know that house.
export async function locateShop(address) {
  const spelled = spellAddress(address);
  if (!spelled) return null;
  const key = `${spelled.city ?? ''}|${spelled.house} ${spelled.street}`.toLowerCase();
  if (unanswered.get(key)) return null;
  try {
    return await shops.wrap(key, () => oneAtATime(() => findHouse(spelled)));
  } catch {
    unanswered.set(key, true);
    return null;
  }
}
