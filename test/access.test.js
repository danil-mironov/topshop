import assert from 'node:assert/strict';
import { hostname } from 'node:os';
import { test } from 'node:test';
import { addressKind, cookieValue, fromThisComputer, gate, isAllowedHost, lanAddresses } from '../src/access.js';

const key = 'k'.repeat(24);
const url = (path) => new URL(path, 'http://localhost');

test('this computer never needs the key', async () => {
  assert.deepEqual(await gate({ remoteAddress: '127.0.0.1', hostHeader: 'localhost:3030', url: url('/'), key }), { allow: true });
  assert.deepEqual(await gate({ remoteAddress: '::1', hostHeader: '[::1]:3030', url: url('/'), key }), { allow: true });
  assert.deepEqual(await gate({ remoteAddress: '::ffff:127.0.0.1', hostHeader: '127.0.0.1:3030', url: url('/'), key }), { allow: true });
});

test('a phone gets in with the link once, then by cookie', async () => {
  const phone = { remoteAddress: '192.168.1.7', hostHeader: '192.168.1.5:3030', key };
  const first = await gate({ ...phone, url: url(`/?q=молоко&key=${key}`) });
  assert.equal(first.redirect, `/?q=${encodeURIComponent('молоко')}`);
  assert.match(first.cookie, /HttpOnly/);

  const cookieHeader = first.cookie.split(';')[0];
  assert.deepEqual(await gate({ ...phone, url: url('/api/search?q=x'), cookieHeader }), { allow: true });
  assert.deepEqual(await gate({ ...phone, url: url('/') }), { deny: true });
  assert.deepEqual(await gate({ ...phone, url: url('/?key=wrong') }), { deny: true });
  assert.deepEqual(await gate({ ...phone, url: url('/'), cookieHeader: 'topshop_key=wrong' }), { deny: true });
});

test('what a proxy on this computer passes on (tailscale serve) needs the key, too', async () => {
  const proxied = { remoteAddress: '127.0.0.1', hostHeader: 'my-mac.tail1234.ts.net', key };
  assert.equal(fromThisComputer(proxied.remoteAddress, proxied.hostHeader), false);
  assert.deepEqual(await gate({ ...proxied, url: url('/') }), { deny: true });
  assert.ok((await gate({ ...proxied, url: url(`/?key=${key}`) })).redirect);
  // a page of another site that points its own name at 127.0.0.1
  assert.deepEqual(await gate({ remoteAddress: '127.0.0.1', hostHeader: 'evil.example', url: url('/'), key }), { deny: true });
});

test('tells Tailscale from the home network, and leaves out what no phone reaches', () => {
  for (const ip of ['100.64.0.1', '100.101.102.103', '100.127.255.254']) assert.equal(addressKind(ip), 'tailscale', ip);
  for (const ip of ['192.168.0.29', '10.0.0.2', '172.16.5.4', '172.31.255.1']) assert.equal(addressKind(ip), 'wifi', ip);
  // a VPN's own interface (198.18.0.1), link-local, and around the Tailscale range
  for (const ip of ['198.18.0.1', '169.254.3.4', '100.63.255.255', '100.128.0.1', '172.32.0.1']) assert.equal(addressKind(ip), null, ip);
});

test('answers only to its own host names', () => {
  assert.ok(isAllowedHost('localhost:3030', false));
  assert.ok(isAllowedHost('127.0.0.1:3030', false));
  assert.ok(!isAllowedHost('evil.example:3030', false));
  assert.ok(!isAllowedHost('evil.example:3030', true));
  // names in Tailscale: through tailscale serve, or directly with --lan
  assert.ok(isAllowedHost('my-mac.tail1234.ts.net', false));
  assert.ok(isAllowedHost('my-mac.tail1234.ts.net:3030', true));
  assert.ok(!isAllowedHost('my-mac.ts.net.evil.example', true));
  const name = hostname().toLowerCase().replace(/\.local$/, '');
  assert.ok(isAllowedHost(`${name}:3030`, true));
  assert.ok(isAllowedHost(`${name}.local:3030`, true));
  assert.ok(!isAllowedHost(`${name}.local:3030`, false));
  const [ip] = lanAddresses();
  if (ip) {
    assert.ok(!isAllowedHost(`${ip}:3030`, false));
    assert.ok(isAllowedHost(`${ip}:3030`, true));
  }
});

test('reads cookies', () => {
  assert.equal(cookieValue('a=1; topshop_key=abc; b=2', 'topshop_key'), 'abc');
  assert.equal(cookieValue(undefined, 'topshop_key'), null);
});
