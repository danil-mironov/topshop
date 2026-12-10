import assert from 'node:assert/strict';
import { test } from 'node:test';
import { cookieValue, gate, isAllowedHost, lanAddresses } from '../src/access.js';

const key = 'k'.repeat(24);
const url = (path) => new URL(path, 'http://192.168.1.5:3030');

test('this computer never needs the key', async () => {
  assert.deepEqual(await gate({ lan: true, remoteAddress: '127.0.0.1', url: url('/'), key }), { allow: true });
  assert.deepEqual(await gate({ lan: true, remoteAddress: '::1', url: url('/'), key }), { allow: true });
  // without --lan the server listens on this computer only
  assert.deepEqual(await gate({ lan: false, remoteAddress: '192.168.1.7', url: url('/'), key }), { allow: true });
});

test('a phone gets in with the link once, then by cookie', async () => {
  const phone = { lan: true, remoteAddress: '192.168.1.7', key };
  const first = await gate({ ...phone, url: url(`/?q=молоко&key=${key}`) });
  assert.equal(first.redirect, `/?q=${encodeURIComponent('молоко')}`);
  assert.match(first.cookie, /HttpOnly/);

  const cookieHeader = first.cookie.split(';')[0];
  assert.deepEqual(await gate({ ...phone, url: url('/api/search?q=x'), cookieHeader }), { allow: true });
  assert.deepEqual(await gate({ ...phone, url: url('/') }), { deny: true });
  assert.deepEqual(await gate({ ...phone, url: url('/?key=wrong') }), { deny: true });
  assert.deepEqual(await gate({ ...phone, url: url('/'), cookieHeader: 'topshop_key=wrong' }), { deny: true });
});

test('answers only to its own host names', () => {
  assert.ok(isAllowedHost('localhost:3030', false));
  assert.ok(isAllowedHost('127.0.0.1:3030', false));
  assert.ok(!isAllowedHost('evil.example:3030', false));
  assert.ok(!isAllowedHost('evil.example:3030', true));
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
