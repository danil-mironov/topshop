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
