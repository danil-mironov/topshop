// Turns "where you live" into what each store needs (the nearest Magnit store, the
// Fix Price city, …). Every store module may export resolve(location, current) and
// isStale(current, location); the answers are saved to settings as ctx.stores[id].

import { distanceKm, locateShop, reverseGeocode } from './geo.js';
import { getSettings, saveSettings } from './settings.js';
import * as magnit from './stores/magnit.js';
import { STORES } from './stores/index.js';

let pending = null;

async function resolveMissing() {
  const s = await getSettings();
  const errors = {};
  let changed = false;

  await Promise.all(
    STORES.filter((store) => store.resolve && !store.unavailable).map(async (store) => {
      const current = s.stores[store.id];
      if (current && !store.isStale?.(current, s.location)) return;
      try {
        s.stores[store.id] = await store.resolve(s.location, current);
        changed = true;
      } catch (e) {
        errors[store.id] = e.message;
      }
    }),
  );

  if (changed) await saveSettings();
  return errors;
}

export async function getContext() {
  pending ??= resolveMissing().finally(() => {
    pending = null;
  });
  const errors = await pending;
  return { ...(await getSettings()), errors };
}

// The physical store a chain's prices come from, for a map link: { address, lat, lon } or null.
// A shop you can walk into, and how far it is from home (in a straight line).
// Delivery-only chains (Лавка) have a zone, not an address.
export function placeOf(storeCtx, location) {
  if (!storeCtx?.address || !Number.isFinite(storeCtx.lat) || !Number.isFinite(storeCtx.lon)) return null;
  const place = { address: storeCtx.address, lat: storeCtx.lat, lon: storeCtx.lon, distanceKm: null };
  if (Number.isFinite(location?.lat) && Number.isFinite(location?.lon)) place.distanceKm = +distanceKm(location, place).toFixed(2);
  return place;
}

// Пятёрочка and Перекрёсток name their shop by its address only. For the route round the
// shops it is looked up on the map; a house of that number far from home is another town's.
const SAME_TOWN_KM = 30;

export async function locate(place, home) {
  if (!place || typeof place.address !== 'string' || Number.isFinite(place.lat)) return place;
  const spot = await locateShop(place.address).catch(() => null);
  const km = spot ? distanceKm(home, spot) : NaN;
  if (!(km <= SAME_TOWN_KM)) return place;
  return { ...place, lat: spot.lat, lon: spot.lon, distanceKm: +km.toFixed(2) };
}

export async function setLocation({ lat, lon, label, city }) {
  lat = Number(lat);
  lon = Number(lon);
  if (!Number.isFinite(lat) || !Number.isFinite(lon) || Math.abs(lat) > 90 || Math.abs(lon) > 180) {
    throw Object.assign(new Error('Некорректные координаты'), { status: 400 });
  }
  if (!city || !label) {
    try {
      const found = await reverseGeocode(lat, lon);
      city ||= found.city;
      label ||= found.label;
    } catch {
      // keep going without a street name; the stores only need coordinates and the city
    }
  }
  const s = await getSettings();
  s.location = {
    lat,
    lon,
    label: String(label || `${lat.toFixed(4)}, ${lon.toFixed(4)}`).slice(0, 200),
    city: String(city || s.location.city || 'Москва').slice(0, 100),
    isDefault: false,
  };
  s.stores = {}; // re-pick the nearest stores for the new address
  await saveSettings();
  return getContext();
}

export async function setMagnitStore(code) {
  const s = await getSettings();
  const stores = await magnit.nearbyStores(s.location.lat, s.location.lon);
  const store = stores.find((x) => x.code === String(code));
  if (!store) throw Object.assign(new Error('Такого магазина нет среди ближайших'), { status: 400 });
  s.stores.magnit = store;
  await saveSettings();
  return getContext();
}

export async function magnitNearby() {
  const s = await getSettings();
  return magnit.nearbyStores(s.location.lat, s.location.lon);
}
