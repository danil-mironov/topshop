// TopShop: a local web app that compares grocery prices across nearby stores.
// Run: npm start  →  http://localhost:3030
// From a phone, at home over Wi-Fi or anywhere through Tailscale: npm run lan, then scan the
// QR code it prints (it is in the address settings, too).

import { spawn } from 'node:child_process';
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { extname, join, normalize, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { qrText } from './public/qr.js';
import { accessKey, addressKind, fromThisComputer, gate, isAllowedHost, lanAddresses } from './src/access.js';
import { cart } from './src/cart.js';
import { getContext, locate, magnitNearby, placeOf, setLocation, setMagnitStore } from './src/context.js';
import { relay } from './src/relay.js';
import { geocode } from './src/geo.js';
import { searchAll, searchStore } from './src/search.js';
import { getSettings } from './src/settings.js';
import { STORES } from './src/stores/index.js';

const PUBLIC_DIR = fileURLToPath(new URL('./public/', import.meta.url));
const EXTENSION_DIR = fileURLToPath(new URL('./extension/', import.meta.url));
const PORT = Number(process.env.PORT) || 3030;
const LAN = process.argv.includes('--lan') || !['127.0.0.1', 'localhost', '::1', undefined].includes(process.env.HOST);
const HOST = process.env.HOST || (LAN ? '0.0.0.0' : '127.0.0.1');

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
  '.webmanifest': 'application/manifest+json; charset=utf-8',
};

const httpError = (status, message) => Object.assign(new Error(message), { status });

function sendJson(res, status, data) {
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
  res.end(JSON.stringify(data));
}

async function readJsonBody(req, limit = 64 * 1024) {
  let size = 0;
  const chunks = [];
  for await (const chunk of req) {
    size += chunk.length;
    if (size > limit) throw httpError(413, 'Слишком большой запрос');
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
    // Chrome with the extension runs on this computer: Пятёрочка and Перекрёсток work for the phone, too
    relay: relay.ready(),
    chains: STORES.map((s) => ({
      id: s.id,
      name: s.name,
      color: s.color,
      unavailable: s.unavailable ?? null,
      bridge: s.bridge ?? null,
      delivery: Boolean(s.delivery),
      shop: s.shopLabel?.(ctx) ?? null,
      place: placeOf(ctx.stores[s.id], ctx.location),
    })),
  };
}

// Links that open the app on a phone: through Tailscale (from anywhere) first, then Wi-Fi.
async function phoneLinks() {
  if (!LAN) return [];
  const key = await accessKey();
  const links = lanAddresses().map((ip) => ({ url: `http://${ip}:${PORT}/?key=${key}`, via: addressKind(ip) }));
  return [...links.filter((l) => l.via === 'tailscale'), ...links.filter((l) => l.via === 'wifi')];
}

function cleanQuery(value) {
  const q = String(value ?? '').trim().replace(/\s+/g, ' ');
  if (!q) throw httpError(400, 'Напишите, что ищем');
  if (q.length > 80) throw httpError(400, 'Слишком длинный запрос');
  return q;
}

async function oneStore(storeId, q, ext) {
  const result = await searchStore(String(storeId ?? ''), q, ext);
  if (!result) throw httpError(404, 'Нет такой сети');
  return result;
}

const routes = {
  'GET /api/search': async (req, res, url) => sendJson(res, 200, await searchAll(cleanQuery(url.searchParams.get('q')))),
  // one chain: the page asks all of them in parallel and shows each as soon as it answers
  'GET /api/search/store': async (req, res, url) =>
    sendJson(res, 200, await oneStore(url.searchParams.get('store'), cleanQuery(url.searchParams.get('q')))),
  // what the Chrome extension found in a chain the app cannot ask itself (Пятёрочка, Перекрёсток)
  'POST /api/search/store': async (req, res) => {
    const body = await readJsonBody(req, 512 * 1024);
    const chain = STORES.find((s) => s.id === body.store);
    if (!chain?.bridge) throw httpError(400, 'Эта сеть не работает через расширение');
    sendJson(res, 200, await oneStore(chain.id, cleanQuery(body.q), body.ext));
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
  // the cart: the same on the computer and on the phone
  'GET /api/cart': async (req, res) => sendJson(res, 200, await cart.list()),
  'POST /api/cart/add': async (req, res) => {
    const item = await readJsonBody(req);
    if (!STORES.some((s) => s.id === item?.storeId && !s.unavailable)) throw httpError(400, 'Нет такой сети');
    // Пятёрочка and Перекрёсток give only the shop's address: find it on the map for the route
    const place = await locate(item.place, (await getSettings()).location);
    sendJson(res, 200, await cart.add({ ...item, place }));
  },
  'POST /api/cart/update': async (req, res) => sendJson(res, 200, await cart.update(await readJsonBody(req))),
  'POST /api/cart/clear': async (req, res) => sendJson(res, 200, await cart.clear(await readJsonBody(req))),
  // the links for the phone, shown only on this computer
  'GET /api/access': async (req, res) => {
    const local = fromThisComputer(req.socket.remoteAddress, req.headers.host);
    sendJson(res, 200, { lan: LAN, links: local ? await phoneLinks() : [] });
  },
  // the extension in Chrome on this computer takes the searches of other devices here…
  'GET /api/bridge/next': async (req, res) => {
    thisComputerOnly(req);
    relay.next(req, res);
  },
  // …and brings back what it found
  'POST /api/bridge/result': async (req, res) => {
    thisComputerOnly(req);
    sendJson(res, 200, { taken: relay.done(await readJsonBody(req, 512 * 1024)) });
  },
  // the version of the Chrome extension in this folder, and the folder itself (on this computer only)
  'GET /api/extension': async (req, res) => {
    const manifest = JSON.parse(await readFile(join(EXTENSION_DIR, 'manifest.json'), 'utf8'));
    const local = fromThisComputer(req.socket.remoteAddress, req.headers.host);
    sendJson(res, 200, { version: manifest.version, dir: local ? EXTENSION_DIR.replace(/[\\/]$/, '') : null });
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
function checkOrigin(req, url) {
  if (!isAllowedHost(req.headers.host, LAN)) throw httpError(403, 'Forbidden host');
  const origin = req.headers.origin;
  if (req.method === 'GET' || !origin) return;
  // the extension brings its answers from its own origin
  if (url.pathname.startsWith('/api/bridge/') && origin.startsWith('chrome-extension://')) return;
  if (URL.parse(origin)?.host !== req.headers.host) throw httpError(403, 'Forbidden origin');
}

function thisComputerOnly(req) {
  if (!fromThisComputer(req.socket.remoteAddress, req.headers.host)) throw httpError(403, 'Только с этого компьютера');
}

// Other devices get in with the secret link once, then by cookie.
// Returns false when it has already answered (the redirect that sets the cookie).
async function checkAccess(req, res, url) {
  const verdict = await gate({
    remoteAddress: req.socket.remoteAddress,
    hostHeader: req.headers.host,
    url,
    cookieHeader: req.headers.cookie,
  });
  if (verdict.allow) return true;
  if (verdict.redirect) {
    res.writeHead(302, { 'Set-Cookie': verdict.cookie, Location: verdict.redirect, 'Cache-Control': 'no-store' });
    res.end();
    return false;
  }
  throw httpError(401, 'Нужна ссылка с ключом: её и QR-код показывает приложение на компьютере (в терминале и в настройках адреса).');
}

function sendError(res, url, status, message) {
  if (url.pathname.startsWith('/api/')) return sendJson(res, status, { error: message });
  res.writeHead(status, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' });
  const safe = message.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);
  res.end(`<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>TopShop</title><body style="font:16px/1.5 system-ui,sans-serif;padding:24px;max-width:480px;margin:auto">
<h1 style="font-size:20px">🛒 TopShop</h1><p>${safe}</p></body>`);
}

const server = createServer(async (req, res) => {
  const url = new URL(req.url ?? '/', 'http://localhost');
  try {
    checkOrigin(req, url);
    if (!(await checkAccess(req, res, url))) return;
    const route = routes[`${req.method} ${url.pathname}`];
    if (route) return await route(req, res, url);
    if (req.method === 'GET' && !url.pathname.startsWith('/api/')) return await serveStatic(res, url.pathname);
    throw httpError(404, 'Not found');
  } catch (e) {
    if (!e.status) console.error(e);
    sendError(res, url, e.status ?? 500, e.status ? e.message : `Внутренняя ошибка: ${e.message}`);
  }
});

server.on('error', (e) => {
  if (e.code !== 'EADDRINUSE') throw e;
  console.error(`Порт ${PORT} занят: TopShop уже запущен — в другом терминале или в фоне (остановить фоновый: npm run background:stop).`);
  process.exit(1);
});

server.listen(PORT, HOST, async () => {
  console.log(`TopShop запущен: http://localhost:${PORT}`);
  if (!LAN) return;
  // links with the key go to the terminal only, not to the log of npm run background
  console.log(process.stdout.isTTY ? phoneHelp(await phoneLinks()) : 'Ссылка и QR-код для телефона — в настройках TopShop на этом компьютере.');
  stayAwake();
});

// What npm run lan prints: where the phone can open the app, and a QR code of the first link.
function phoneHelp(links) {
  if (!links.length) return 'Компьютер не подключён ни к Wi-Fi, ни к Tailscale: с телефона приложение не открыть.';
  const lines = [];
  const section = (via, title) => {
    const own = links.filter((l) => l.via === via);
    if (own.length) lines.push(title, ...own.map((l) => `  ${l.url}`));
  };
  section('tailscale', 'С телефона откуда угодно, через Tailscale:');
  section('wifi', 'С телефона в той же Wi-Fi сети:');
  if (!links.some((l) => l.via === 'tailscale')) {
    lines.push('Чтобы открывать не только дома, включите Tailscale на компьютере и на телефоне и перезапустите приложение.');
  }
  lines.push('Или наведите камеру телефона на код:', qrText(links[0].url));
  lines.push('(в ссылках ключ — не пересылайте их чужим)');
  return lines.join('\n');
}

// The phone reaches the app only while the Mac is awake: keep it from sleeping while the app
// runs and the Mac is on the charger. The screen still turns off; a closed lid still sleeps.
function stayAwake() {
  if (process.platform !== 'darwin') return;
  spawn('caffeinate', ['-s', '-w', String(process.pid)], { stdio: 'ignore' })
    .on('error', () => {})
    .unref();
  console.log('Пока приложение запущено и Mac на зарядке, он не уснёт (крышку не закрывайте).');
}
