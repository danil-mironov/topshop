// TopShop: a local web app that compares grocery prices across nearby stores.
// Run: npm start  →  http://localhost:3030

import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { extname, join, normalize, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { getContext, magnitNearby, setLocation, setMagnitStore } from './src/context.js';
import { geocode } from './src/geo.js';
import { searchAll } from './src/search.js';
import { STORES } from './src/stores/index.js';

const PUBLIC_DIR = fileURLToPath(new URL('./public/', import.meta.url));
const PORT = Number(process.env.PORT) || 3030;
const HOST = process.env.HOST || '127.0.0.1';
const LOOPBACK = ['127.0.0.1', 'localhost', '::1'].includes(HOST);

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
};

const httpError = (status, message) => Object.assign(new Error(message), { status });

function sendJson(res, status, data) {
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
  res.end(JSON.stringify(data));
}

async function readJsonBody(req) {
  let size = 0;
  const chunks = [];
  for await (const chunk of req) {
    size += chunk.length;
    if (size > 64 * 1024) throw httpError(413, 'Слишком большой запрос');
    chunks.push(chunk);
  }
  try {
    return JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}');
  } catch {
    throw httpError(400, 'Тело запроса — не JSON');
  }
}

function publicSettings(ctx) {
  return {
    location: ctx.location,
    stores: ctx.stores,
    errors: ctx.errors,
    chains: STORES.map((s) => ({
      id: s.id,
      name: s.name,
      color: s.color,
      unavailable: s.unavailable ?? null,
      shop: s.shopLabel?.(ctx) ?? null,
    })),
  };
}

const routes = {
  'GET /api/search': async (req, res, url) => {
    const q = (url.searchParams.get('q') ?? '').trim().replace(/\s+/g, ' ');
    if (!q) throw httpError(400, 'Напишите, что ищем');
    if (q.length > 80) throw httpError(400, 'Слишком длинный запрос');
    sendJson(res, 200, await searchAll(q));
  },
  'GET /api/settings': async (req, res) => sendJson(res, 200, publicSettings(await getContext())),
  'POST /api/location': async (req, res) => sendJson(res, 200, publicSettings(await setLocation(await readJsonBody(req)))),
  'GET /api/geocode': async (req, res, url) => {
    const q = (url.searchParams.get('q') ?? '').trim();
    if (q.length < 3) throw httpError(400, 'Введите адрес подробнее');
    sendJson(res, 200, await geocode(q.slice(0, 200)));
  },
  'GET /api/stores/magnit': async (req, res) => sendJson(res, 200, await magnitNearby()),
  'POST /api/stores/magnit': async (req, res) => {
    const { code } = await readJsonBody(req);
    sendJson(res, 200, publicSettings(await setMagnitStore(code)));
  },
};

async function serveStatic(res, pathname) {
  const rel = pathname === '/' ? 'index.html' : decodeURIComponent(pathname).replace(/^\/+/, '');
  const file = normalize(join(PUBLIC_DIR, rel));
  if (!file.startsWith(PUBLIC_DIR.endsWith(sep) ? PUBLIC_DIR : PUBLIC_DIR + sep)) throw httpError(404, 'Not found');
  let body;
  try {
    body = await readFile(file);
  } catch {
    throw httpError(404, 'Not found');
  }
  res.writeHead(200, { 'Content-Type': MIME[extname(file)] ?? 'application/octet-stream', 'Cache-Control': 'no-cache' });
  res.end(body);
}

// Only answer pages served from this app (blocks other sites in your browser
// from calling the local API, and DNS-rebinding tricks).
function checkOrigin(req) {
  const host = req.headers.host ?? '';
  if (LOOPBACK && !/^(localhost|127\.0\.0\.1|\[::1\])(:\d+)?$/.test(host)) throw httpError(403, 'Forbidden host');
  const origin = req.headers.origin;
  if (req.method !== 'GET' && origin && new URL(origin).host !== host) throw httpError(403, 'Forbidden origin');
}

const server = createServer(async (req, res) => {
  const url = new URL(req.url ?? '/', 'http://localhost');
  try {
    checkOrigin(req);
    const route = routes[`${req.method} ${url.pathname}`];
    if (route) return await route(req, res, url);
    if (req.method === 'GET' && !url.pathname.startsWith('/api/')) return await serveStatic(res, url.pathname);
    throw httpError(404, 'Not found');
  } catch (e) {
    if (!e.status) console.error(e);
    sendJson(res, e.status ?? 500, { error: e.status ? e.message : `Внутренняя ошибка: ${e.message}` });
  }
});

server.listen(PORT, HOST, () => {
  console.log(`TopShop запущен: http://localhost:${PORT}`);
});
