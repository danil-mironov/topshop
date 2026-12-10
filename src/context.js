// Turns "where you live" into what each store needs: the nearest Magnit store,
// the Fix Price city. Resolved lazily and saved to settings.

import { reverseGeocode } from './geo.js';
import { getSettings, saveSettings } from './settings.js';
import * as fixprice from './stores/fixprice.js';
import * as magnit from './stores/magnit.js';

let pending = null;

async function resolveMissing() {
  const s = await getSettings();
  const errors = {};
  let changed = false;

  if (!s.stores.magnit) {
    try {
      const [nearest] = await magnit.nearbyStores(s.location.lat, s.location.lon);
      s.stores.magnit = nearest ?? { none: true };
      changed = true;
    } catch (e) {
      errors.magnit = e.message;
    }
  }

  const city = s.location.city || 'Москва';
  if (!s.stores.fixprice || s.stores.fixprice.query !== city) {
    try {
      s.stores.fixprice = { ...(await fixprice.resolveCity(city)), query: city };
      changed = true;
    } catch (e) {
      errors.fixprice = e.message;
    }
  }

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
