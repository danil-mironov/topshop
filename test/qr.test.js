import assert from 'node:assert/strict';
import { test } from 'node:test';
import { qrMatrix, qrSvg, qrText, withErrorCorrection } from '../public/qr.js';

const link = 'http://100.101.102.103:3030/?key=abcdefghijklmnopqrstuvwx';

test('error correction matches the worked example of "HELLO WORLD", version 1-M', () => {
  const data = [32, 91, 11, 120, 209, 114, 220, 77, 67, 64, 236, 17, 236, 17, 236, 17];
  assert.deepEqual(withErrorCorrection(data, 1), [...data, 196, 35, 39, 119, 235, 215, 231, 226, 93, 23]);
});

test('picks the smallest version the text fits in', () => {
  const sizes = [14, 15, 62, 63, 122, 123, 213].map((n) => qrMatrix('a'.repeat(n)).length);
  assert.deepEqual(sizes, [21, 25, 33, 37, 45, 49, 57]);
  assert.throws(() => qrMatrix('a'.repeat(214)), /Слишком длинный/);
});

test('draws the finder patterns with their light borders', () => {
  const m = qrMatrix(link);
  const n = m.length;
  for (const [x0, y0] of [[0, 0], [n - 7, 0], [0, n - 7]]) {
    for (let dy = 0; dy < 7; dy++) {
      for (let dx = 0; dx < 7; dx++) {
        const ring = Math.max(Math.abs(dx - 3), Math.abs(dy - 3));
        assert.equal(m[y0 + dy][x0 + dx], ring !== 2, `finder at ${x0},${y0}: ${dx},${dy}`);
      }
    }
  }
  for (let i = 0; i < 8; i++) assert.equal(m[7][i] || m[i][7], false, 'separator');
  for (let i = 8; i < n - 8; i++) assert.equal(m[6][i], i % 2 === 0, 'timing');
});

// Level M with masks 0–7, as the standard tabulates them.
const FORMAT_M = [
  '101010000010010',
  '101000100100101',
  '101111001111100',
  '101101101001011',
  '100010111111001',
  '100000011001110',
  '100111110010111',
  '100101010100000',
];

test('writes both copies of the format information', () => {
  for (let mask = 0; mask < 8; mask++) {
    const m = qrMatrix(link, mask);
    const n = m.length;
    const bit = (row, col) => (m[row][col] ? '1' : '0');
    const first = [0, 1, 2, 3, 4, 5, 7, 8].map((c) => bit(8, c)).join('') + [7, 5, 4, 3, 2, 1, 0].map((r) => bit(r, 8)).join('');
    const second =
      [1, 2, 3, 4, 5, 6, 7].map((i) => bit(n - i, 8)).join('') + [8, 7, 6, 5, 4, 3, 2, 1].map((i) => bit(8, n - i)).join('');
    assert.equal(first, FORMAT_M[mask], `mask ${mask}`);
    assert.equal(second, FORMAT_M[mask], `mask ${mask}, copy`);
    assert.equal(m[n - 8][8], true, 'the dark module');
  }
});

test('draws it as SVG and for a terminal', () => {
  const n = qrMatrix(link).length;
  assert.match(qrSvg(link), new RegExp(`^<svg [^>]*viewBox="0 0 ${n + 8} ${n + 8}"`));
  assert.equal(qrText(link).split('\n').length, Math.ceil((n + 8) / 2));
});
