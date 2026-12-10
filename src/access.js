// Access from other devices, e.g. a phone on the same Wi-Fi (npm run lan). They need the
// secret link once; a cookie keeps them in afterwards. This computer itself never needs it.

import { randomBytes, timingSafeEqual } from 'node:crypto';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { hostname, networkInterfaces } from 'node:os';

const DATA_DIR = new URL('../data/', import.meta.url);
const KEY_FILE = new URL('access-key', DATA_DIR);
export const COOKIE = 'topshop_key';

let key = null;

// Kept in data/ so the link on the phone keeps working after a restart.
export async function accessKey() {
  if (key) return key;
  try {
    key = (await readFile(KEY_FILE, 'utf8')).trim();
  } catch {
    key = null;
  }
  if (!key || key.length < 20) {
    key = randomBytes(18).toString('base64url');
    await mkdir(DATA_DIR, { recursive: true });
    await writeFile(KEY_FILE, `${key}\n`, { mode: 0o600 });
  }
  return key;
}

export function sameKey(given, expected) {
  const a = Buffer.from(String(given ?? ''));
  const b = Buffer.from(String(expected ?? ''));
  return a.length === b.length && timingSafeEqual(a, b);
}

export const isLoopbackAddress = (addr) => addr === '127.0.0.1' || addr === '::1' || addr === '::ffff:127.0.0.1';

// This computer's addresses in the local network: for the phone link and the Host check.
export function lanAddresses() {
  return Object.values(networkInterfaces())
    .flat()
    .filter((i) => i && i.family === 'IPv4' && !i.internal)
    .map((i) => i.address);
}

// Host names the app answers to: anything else is another site trying to reach it (DNS rebinding).
export function isAllowedHost(hostHeader, lan) {
  const host = String(hostHeader ?? '').toLowerCase().replace(/:\d+$/, '');
  if (['localhost', '127.0.0.1', '[::1]'].includes(host)) return true;
  if (!lan) return false;
  return lanAddresses().includes(host) || host === `${hostname().toLowerCase().replace(/\.local$/, '')}.local`;
}

// What to do with a request: let it in, turn the secret link into a cookie, or refuse.
export async function gate({ lan, remoteAddress, url, cookieHeader, key }) {
  if (!lan || isLoopbackAddress(remoteAddress)) return { allow: true };
  key ??= await accessKey();
  const fromLink = url.searchParams.get('key');
  if (fromLink && sameKey(fromLink, key)) {
    const clean = new URL(url);
    clean.searchParams.delete('key'); // keep the key out of the address bar and history
    return { redirect: clean.pathname + clean.search, cookie: `${COOKIE}=${key}; Path=/; Max-Age=31536000; HttpOnly; SameSite=Lax` };
  }
  return sameKey(cookieValue(cookieHeader, COOKIE), key) ? { allow: true } : { deny: true };
}

export function cookieValue(cookieHeader, name) {
  for (const part of (cookieHeader ?? '').split(';')) {
    const [k, ...v] = part.trim().split('=');
    if (k === name) {
      try {
        return decodeURIComponent(v.join('='));
      } catch {
        return null;
      }
    }
  }
  return null;
}
