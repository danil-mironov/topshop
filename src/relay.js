// Пятёрочка and Перекрёсток for devices without the extension, such as the phone. The
// extension in Chrome on this computer keeps a request open here (GET /api/bridge/next),
// gets each search as soon as there is one, does it from your Chrome and brings back what it
// found (POST /api/bridge/result). The app's page on this computer asks the extension itself.

export function createRelay({ waitMs = 25_000, answerMs = 45_000, reconnectMs = 5_000 } = {}) {
  const queue = []; // searches no request of the extension has taken yet
  const open = new Set(); // the extension's requests waiting for a search
  const asked = new Map(); // id → a search the extension is doing
  const same = new Map(); // one search at a time for the same chain, place and words
  let seenAt = 0; // the extension's last request
  let lastId = 0;

  function send(res, job) {
    seenAt = Date.now();
    res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
    res.end(JSON.stringify(job));
  }

  function hand(job) {
    for (const res of open) {
      open.delete(res);
      if (!res.destroyed) return send(res, job);
    }
    queue.push(job);
  }

  function ask({ chain, q, lat, lon }) {
    return new Promise((resolve, reject) => {
      const job = { id: String(++lastId), op: 'search', chain, q, lat, lon };
      const timer = setTimeout(() => {
        asked.delete(job.id);
        const at = queue.indexOf(job);
        if (at !== -1) queue.splice(at, 1);
        reject(new Error('Chrome на компьютере не ответил: проверьте, что он запущен'));
      }, answerMs);
      asked.set(job.id, { resolve, reject, timer });
      hand(job);
    });
  }

  return {
    // Chrome with the extension runs on this computer and waits for searches.
    ready: () => open.size > 0 || Date.now() - seenAt < reconnectMs,

    // What the extension finds: { store, products }, or { store: null, none: true }.
    search(job) {
      const key = `${job.chain}|${job.lat},${job.lon}|${String(job.q).toLowerCase()}`;
      if (!same.has(key)) same.set(key, ask(job).finally(() => same.delete(key)));
      return same.get(key);
    },

    // GET /api/bridge/next: answered with the next search, or with nothing (204) after a
    // while, and then the extension asks again.
    next(req, res) {
      seenAt = Date.now();
      const job = queue.shift();
      if (job) return send(res, job);
      open.add(res);
      const timer = setTimeout(() => {
        if (!open.delete(res)) return;
        seenAt = Date.now();
        res.writeHead(204, { 'Cache-Control': 'no-store' });
        res.end();
      }, waitMs);
      res.on('close', () => {
        clearTimeout(timer);
        open.delete(res);
      });
    },

    // POST /api/bridge/result: what the extension found. False when nobody waits for it now.
    done({ id, ok, data, error } = {}) {
      seenAt = Date.now();
      const search = asked.get(String(id));
      if (!search) return false;
      asked.delete(String(id));
      clearTimeout(search.timer);
      if (ok && data && typeof data === 'object') search.resolve(data);
      else search.reject(new Error(String(error ?? 'ошибка расширения').slice(0, 200)));
      return true;
    },
  };
}

export const relay = createRelay();
