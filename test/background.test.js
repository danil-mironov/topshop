import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { plist, stableNode } from '../scripts/background.js';

const root = '/Users/me/Shop & Co/topshop/';
const xml = plist({ node: '/opt/homebrew/bin/node', root, log: `${root}data/topshop.log` });

function inTempDir(fn) {
  const dir = mkdtempSync(join(tmpdir(), 'topshop-'));
  try {
    return fn(dir);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

test('launchd runs the app for the phone from its folder, at login and again when it stops', () => {
  assert.match(xml, /<key>Label<\/key><string>local\.topshop<\/string>/);
  assert.match(xml, /<key>RunAtLoad<\/key><true\/>/);
  assert.match(xml, /<key>KeepAlive<\/key><true\/>/);
  assert.match(xml, /Shop &amp; Co/);
  assert.doesNotMatch(xml, /Shop & Co/);
});

test('macOS reads it', { skip: process.platform !== 'darwin' }, () =>
  inTempDir((dir) => {
    const file = join(dir, 'local.topshop.plist');
    writeFileSync(file, xml);
    const read = JSON.parse(execFileSync('/usr/bin/plutil', ['-convert', 'json', '-o', '-', file], { encoding: 'utf8' }));
    assert.deepEqual(read.ProgramArguments, ['/opt/homebrew/bin/node', `${root}server.js`, '--lan']);
    assert.equal(read.WorkingDirectory, root);
    assert.equal(read.StandardOutPath, `${root}data/topshop.log`);
    assert.equal(read.KeepAlive, true);
  }));

test('runs node by the link that stays when Homebrew updates it', () =>
  inTempDir((dir) => {
    const link = join(dir, 'node');
    symlinkSync(process.execPath, link);
    assert.equal(stableNode(process.execPath, [join(dir, 'missing'), link]), link);
    assert.equal(stableNode(process.execPath, [join(dir, 'missing')]), process.execPath);
  }));
