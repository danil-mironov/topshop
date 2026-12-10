// Access from other devices: a phone on the same Wi-Fi, or anywhere through Tailscale
// (npm run lan). They need the secret link once; a cookie keeps them in afterwards.
// This computer itself never needs it.

import { randomBytes, timingSafeEqual } from 'node:crypto';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { hostname, networkInterfaces } from 'node:os';

const DATA_DIR = new URL('../data/', import.meta.url);
const KEY_FILE = new URL('access-key', DATA_DIR);
export const COOKIE = 'topshop_key';
const LOOPBACK_HOSTS = ['localhost', '127.0.0.1', '[::1]'];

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

const hostName = (hostHeader) => String(hostHeader ?? '').toLowerCase().replace(/:\d+$/, '');

// A request made on this computer: from its own address, to localhost. What a proxy on this
// computer passes on (tailscale serve) comes from 127.0.0.1 too, but names another host.
export const fromThisComputer = (remoteAddress, hostHeader) =>
  isLoopbackAddress(remoteAddress) && LOOPBACK_HOSTS.includes(hostName(hostHeader));

// How another device reaches this computer at an address: 'tailscale' from anywhere (Tailscale
// gives every device an address in 100.64.0.0/10), 'wifi' in the home network, or null (a VPN's
// own interface, link-local and the like: no phone gets there).
export function addressKind(ip) {
  const [a, b] = String(ip).split('.').map(Number);
  if (a === 100 && b >= 64 && b < 128) return 'tailscale';
  if (a === 10 || (a === 172 && b >= 16 && b < 32) || (a === 192 && b === 168)) return 'wifi';
  return null;
}

// This computer's addresses other devices can reach: in the home network and in Tailscale.
export function lanAddresses() {
  return Object.values(networkInterfaces())
    .flat()
    .filter((i) => i && i.family === 'IPv4' && !i.internal)
    .map((i) => i.address);
}

// This computer's name: my-mac.local in the home network, my-mac in Tailscale.
const machineName = () => hostname().toLowerCase().replace(/\.local$/, '');

// Host names the app answers to: anything else is another site trying to reach it (DNS rebinding).
export function isAllowedHost(hostHeader, lan) {
  const host = hostName(hostHeader);
  if (LOOPBACK_HOSTS.includes(host)) return true;
  // Tailscale names (my-mac.tail1234.ts.net) resolve only inside your own Tailscale network, so
  // no other site can point one at this computer. They need the key like any other device.
  if (host.endsWith('.ts.net')) return true;
  if (!lan) return false;
  return lanAddresses().includes(host) || host === machineName() || host === `${machineName()}.local`;
}

// What to do with a request: let it in, turn the secret link into a cookie, or refuse.
export async function gate({ remoteAddress, hostHeader, url, cookieHeader, key }) {
  if (fromThisComputer(remoteAddress, hostHeader)) return { allow: true };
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
