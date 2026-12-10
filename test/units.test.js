import assert from 'node:assert/strict';
import { test } from 'node:test';
import { parseAmount, unitPrice } from '../src/units.js';

test('parses volume and weight from product names', () => {
  assert.deepEqual(parseAmount('Молоко Простоквашино 2,5% 930мл'), { base: 'l', qty: 0.93 });
  assert.deepEqual(parseAmount('Молоко 3,2%, 1 л'), { base: 'l', qty: 1 });
  assert.deepEqual(parseAmount('Сыр Ламбер 50% 230 г'), { base: 'kg', qty: 0.23 });
  assert.deepEqual(parseAmount('Греча ядрица 900г'), { base: 'kg', qty: 0.9 });
  assert.deepEqual(parseAmount('Мука пшеничная 2 кг'), { base: 'kg', qty: 2 });
  assert.deepEqual(parseAmount('Масло подсолнечное рафинированное, Миладора, 0,9 л'), { base: 'l', qty: 0.9 });
});

test('handles multipacks and pieces', () => {
  assert.deepEqual(parseAmount('Крупа гречневая, Увелка, в пакетиках для варки, 4х80 г'), { base: 'kg', qty: 0.32 });
  assert.deepEqual(parseAmount('Вода питьевая 6 шт по 1,5 л'), { base: 'l', qty: 9 });
  assert.deepEqual(parseAmount('Яйцо куриное С1 10 шт'), { base: 'pcs', qty: 10 });
});

test('ignores percentages and names without a size', () => {
  assert.deepEqual(parseAmount('Молоко отборное 3,4-6% 900мл'), { base: 'l', qty: 0.9 });
  assert.equal(parseAmount('Бананы'), null);
  assert.equal(parseAmount('Шоколад 70%'), null);
});

test('computes price per kg / l', () => {
  assert.deepEqual(unitPrice(79, { base: 'l', qty: 0.9 }), { value: 87.78, base: 'l' });
  assert.equal(unitPrice(79, null), null);
});
