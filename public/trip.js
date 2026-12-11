// The shopping trip: the cart's products by the shop to buy them in, the order to go round
// those shops from home and back, and the route in Yandex Maps.

const rad = (d) => (d * Math.PI) / 180;

export function distanceKm(a, b) {
  const dLat = rad(b.lat - a.lat);
  const dLon = rad(b.lon - a.lon);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.sin(dLon / 2) ** 2;
  return 2 * 6371 * Math.asin(Math.sqrt(h));
}

export const hasSpot = (p) => Number.isFinite(p?.lat) && Number.isFinite(p?.lon);
const cents = (v) => Math.round(v * 100) / 100;

// Products of one chain from one shop go together. Delivery and city-wide prices have no shop
// to go to: all such products of a chain are one group without a place.
export function shopsOf(items) {
  const groups = new Map();
  for (const item of items) {
    const p = item.place;
    const key = `${item.storeId}|${p?.address ?? (hasSpot(p) ? `${p.lat},${p.lon}` : '')}`;
    let g = groups.get(key);
    if (!g) {
      g = { key, storeId: item.storeId, storeName: item.storeName, place: p ?? null, shop: item.shop ?? null, items: [], total: 0 };
      groups.set(key, g);
    }
    if (!hasSpot(g.place) && hasSpot(p)) g.place = p; // the same shop, found on the map later
    g.items.push(item);
    g.total = cents(g.total + item.price * item.qty);
  }
  return [...groups.values()];
}

function loopKm(home, order) {
  let km = 0;
  let at = home;
  for (const stop of order) {
    km += distanceKm(at, stop.place);
    at = stop.place;
  }
  return km + distanceKm(at, home);
}

function permutations(list) {
  if (list.length <= 1) return [list];
  return list.flatMap((x, k) => permutations([...list.slice(0, k), ...list.slice(k + 1)]).map((rest) => [x, ...rest]));
}

const EVERY_ORDER_UP_TO = 7; // 5040 orders

function shortestLoop(home, stops) {
  if (stops.length <= EVERY_ORDER_UP_TO) {
    let best = stops;
    let bestKm = Infinity;
    for (const order of permutations(stops)) {
      const km = loopKm(home, order);
      if (km < bestKm - 1e-9) [best, bestKm] = [order, km];
    }
    return best;
  }
  // many shops: the nearest one next each time, then turn round parts of the way while that is shorter
  const left = [...stops];
  let order = [];
  let at = home;
  while (left.length) {
    left.sort((a, b) => distanceKm(at, a.place) - distanceKm(at, b.place));
    order.push(left.shift());
    at = order.at(-1).place;
  }
  for (let better = true; better; ) {
    better = false;
    for (let i = 0; i < order.length - 1; i++) {
      for (let j = i + 1; j < order.length; j++) {
        const turned = [...order.slice(0, i), ...order.slice(i, j + 1).reverse(), ...order.slice(j + 1)];
        if (loopKm(home, turned) < loopKm(home, order) - 1e-9) [order, better] = [turned, true];
      }
    }
  }
  return order;
}

// The shortest way from home round all the shops and back, as the crow flies. Of its two
// directions, the one that ends at the shop nearer home: the bags are carried less.
// Shops known only by their address go first (the chain's shop for your address is near home);
// without a home address, the nearest shops first.
export function orderStops(home, stops) {
  const known = stops.filter((s) => hasSpot(s.place));
  const unknown = stops.filter((s) => !hasSpot(s.place));
  if (!hasSpot(home)) return [...unknown, ...known.sort((a, b) => (a.place.distanceKm ?? 0) - (b.place.distanceKm ?? 0))];
  const loop = shortestLoop(home, known);
  const backwards = loop.length > 1 && distanceKm(home, loop.at(-1).place) > distanceKm(home, loop[0].place);
  return [...unknown, ...(backwards ? [...loop].reverse() : loop)];
}

// The cart as a trip: the shops to go round, in that order, and the rest (delivery, prices of a
// whole city) that needs no walk.
export function planTrip(items, home) {
  const groups = shopsOf(items);
  return {
    stops: orderStops(home, groups.filter((g) => g.place)),
    rest: groups.filter((g) => !g.place),
    total: cents(items.reduce((sum, i) => sum + i.price * i.qty, 0)),
  };
}

export const MODES = [
  { id: 'pd', label: 'пешком', icon: '🚶' },
  { id: 'mt', label: 'на транспорте', icon: '🚌' },
  { id: 'auto', label: 'на машине', icon: '🚗' },
];

// Yandex Maps builds the route: from home round the shops and back. Without a home address,
// from where you are now to the last shop. A shop without coordinates goes by its address.
export function routeUrl(home, stops, mode = 'pd') {
  const point = (p) => (hasSpot(p) ? `${+p.lat.toFixed(6)},${+p.lon.toFixed(6)}` : (p.address ?? ''));
  const way = stops.map((s) => point(s.place));
  const points = hasSpot(home) ? [point(home), ...way, point(home)] : ['', ...way];
  return `https://yandex.ru/maps/?rtext=${points.map(encodeURIComponent).join('~')}&rtt=${encodeURIComponent(mode)}`;
}
