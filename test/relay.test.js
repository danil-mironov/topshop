import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { test } from 'node:test';
import { createRelay } from '../src/relay.js';

// the response to the extension's request, which waits for a search
class Res extends EventEmitter {
  destroyed = false;
  writeHead(status) {
    this.status = status;
    return this;
  }
  end(body = '') {
    this.body = body;
    this.emit('close');
    return this;
  }
}

const job = { chain: 'pyaterochka', q: 'молоко', lat: 55.75, lon: 37.62 };
const extensionWaits = (relay) => {
  const res = new Res();
  relay.next({}, res);
  return res;
};

test('hands a search to the waiting extension and returns its answer', async () => {
  const relay = createRelay();
  assert.equal(relay.ready(), false);
  const res = extensionWaits(relay);
  assert.equal(relay.ready(), true);
  const answer = relay.search(job);
  assert.equal(res.status, 200);
  const taken = JSON.parse(res.body);
  assert.deepEqual({ ...taken, id: undefined }, { ...job, op: 'search', id: undefined });
  assert.equal(relay.done({ id: taken.id, ok: true, data: { store: { sap: '3CEX' }, products: [] } }), true);
  assert.deepEqual(await answer, { store: { sap: '3CEX' }, products: [] });
});

test('keeps a search until the extension asks, and asks once for the same thing', async () => {
  const relay = createRelay();
  const first = relay.search(job);
  const second = relay.search({ ...job, q: 'Молоко' });
  const taken = JSON.parse(extensionWaits(relay).body);
  const next = extensionWaits(relay);
  assert.equal(next.status, undefined, 'nothing else to do');
  relay.done({ id: taken.id, ok: false, error: '5ka.ru просит пройти проверку' });
  await assert.rejects(first, /проверку/);
  await assert.rejects(second, /проверку/);
  next.emit('close');
});

test('answers the waiting extension with nothing after a while, and it is still there', async () => {
  const relay = createRelay({ waitMs: 5 });
  const res = extensionWaits(relay);
  await new Promise((resolve) => setTimeout(resolve, 30));
  assert.equal(res.status, 204);
  assert.equal(relay.ready(), true, 'it asks again at once');
});

test('a search nobody takes fails after a while and is not handed out later', async () => {
  const relay = createRelay({ answerMs: 5 });
  await assert.rejects(relay.search(job), /Chrome на компьютере не ответил/);
  const res = extensionWaits(relay);
  assert.equal(res.status, undefined);
  res.emit('close');
});

test('an extension that went away is not waited for, nor its late answers', () => {
  const relay = createRelay({ reconnectMs: 0 });
  extensionWaits(relay).emit('close');
  assert.equal(relay.ready(), false);
  assert.equal(relay.done({ id: '42', ok: true, data: {} }), false);
});
