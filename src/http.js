// Small HTTP helpers shared by the store adapters: an honest User-Agent,
// timeouts, JSON parsing with readable errors, and a tiny in-memory TTL cache.

export const USER_AGENT = 'TopShop/0.1 (personal grocery price comparison)';

export class HttpError extends Error {
  constructor(message, { status, body } = {}) {
    super(message);
    this.status = status;
    this.body = body;
  }
}

export async function http(url, { method = 'GET', headers = {}, json, timeout = 12000 } = {}) {
  const init = {
    method,
    headers: { 'User-Agent': USER_AGENT, 'Accept-Language': 'ru-RU,ru;q=0.9', ...headers },
    signal: AbortSignal.timeout(timeout),
  };
  if (json !== undefined) {
    init.body = JSON.stringify(json);
    init.headers['Content-Type'] = 'application/json';
  }
  try {
    return await fetch(url, init);
  } catch (e) {
    if (e.name === 'TimeoutError') throw new HttpError('сайт не ответил вовремя');
    throw new HttpError(`нет связи с сайтом (${e.cause?.code ?? e.message})`);
  }
}

export async function getJson(url, opts = {}) {
  const res = await http(url, { ...opts, headers: { Accept: 'application/json', ...opts.headers } });
  const text = await res.text();
  if (!res.ok) throw new HttpError(`сайт ответил ошибкой ${res.status}`, { status: res.status, body: text.slice(0, 500) });
  try {
    return { data: JSON.parse(text), res };
  } catch {
    throw new HttpError('сайт вернул не то, что ожидалось (не JSON)', { status: res.status, body: text.slice(0, 200) });
  }
}

export class TtlCache {
  constructor(ttlMs, max = 300) {
    this.ttl = ttlMs;
    this.max = max;
    this.map = new Map();
  }

  get(key) {
    const hit = this.map.get(key);
    if (!hit) return undefined;
    if (Date.now() > hit.expires) {
      this.map.delete(key);
      return undefined;
    }
    return hit.value;
  }

  set(key, value) {
    if (this.map.size >= this.max) this.map.delete(this.map.keys().next().value);
    this.map.set(key, { value, expires: Date.now() + this.ttl });
    return value;
  }

  // Caches the promise itself, so identical concurrent requests share one fetch.
  // Failed requests are not cached.
  wrap(key, fn) {
    const hit = this.get(key);
    if (hit !== undefined) return hit;
    const promise = Promise.resolve().then(fn);
    this.set(key, promise);
    promise.catch(() => this.map.delete(key));
    return promise;
  }
}

export function withTimeout(promise, ms, message = 'сайт отвечает слишком долго') {
  let timer;
  return Promise.race([
    promise,
    new Promise((_, reject) => {
      timer = setTimeout(() => reject(new HttpError(message)), ms);
    }),
  ]).finally(() => clearTimeout(timer));
}

// Runs fn over items with at most `limit` calls at a time; results keep the input order.
export async function mapLimit(items, limit, fn) {
  const results = new Array(items.length);
  let next = 0;
  const worker = async () => {
    while (next < items.length) {
      const i = next++;
      results[i] = await fn(items[i], i);
    }
  };
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, worker));
  return results;
}
