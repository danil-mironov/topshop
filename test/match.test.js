import assert from 'node:assert/strict';
import { test } from 'node:test';
import { makeMatcher, primaryFallback } from '../src/match.js';

test('keeps products that contain every query word', () => {
  const m = makeMatcher('молоко');
  assert.ok(m.matches('Молоко ультрапастеризованное 3,2% 1 л'));
  assert.ok(m.matches('Молоко сгущённое'));
  assert.ok(!m.matches('Пакет "Майка", большой'));
  assert.ok(!m.matches('Бумажные полотенца, 3 рулона'));
});

test('handles word endings and numbers in the query', () => {
  assert.ok(makeMatcher('яйца').matches('Яйцо куриное С1 10 шт'));
  assert.ok(makeMatcher('молоко 2,5').matches('Молоко Домик в деревне 2.5% 900 мл'));
  assert.ok(!makeMatcher('молоко 3,2').matches('Молоко Домик в деревне 2.5% 900 мл'));
  assert.ok(!makeMatcher('масло сливочное').matches('Масло подсолнечное 1 л'));
});

test('tells the product itself from things that only mention it', () => {
  const milk = makeMatcher('молоко');
  assert.ok(milk.isPrimary('Молоко пастеризованное 2.5% 900мл'));
  assert.ok(!milk.isPrimary('Молочный коктейль, карамель, 0,2 л'));
  assert.ok(!milk.isPrimary('Шоколад молочный 90 г'));

  const buckwheat = makeMatcher('гречка');
  assert.ok(buckwheat.isPrimary('Греча ядрица 900г'));
  assert.ok(buckwheat.isPrimary('Крупа гречневая, Увелка, 4х80 г'));

  const bananas = makeMatcher('бананы');
  assert.ok(bananas.isPrimary('Бананы'));
  assert.ok(!bananas.isPrimary('Банановые чипсы, 125 г'));
});

test('adjective + product names count as the product, decorations do not', () => {
  const cheese = makeMatcher('сыр');
  assert.ok(cheese.isPrimary('Плавленый сыр Классический 35% Viola 380г'));
  assert.ok(cheese.isPrimary('Сыр Российский 50% 200 г'));
  assert.ok(!cheese.isPrimary('Сырные палочки 50 г'));

  const butter = makeMatcher('масло сливочное');
  assert.ok(butter.isPrimary('Сливочное масло несоленое Минская Марка 82.5% 180г'));
  assert.ok(butter.isPrimary('Масло сливочное Крестьянское 72.5% 180г'));

  const eggs = makeMatcher('яйца');
  assert.ok(eggs.isPrimary('Яйцо куриное С1 10 шт'));
  assert.ok(eggs.isPrimary('Перепелиные яйца 20 шт'));
  assert.ok(!eggs.isPrimary('Шоколадное яйцо с игрушкой, 20 г'));
  assert.ok(!eggs.isPrimary('Пластиковое яйцо с сюрпризом'));

  assert.ok(makeMatcher('курица').isPrimary('Куриное филе охлаждённое 1 кг'));
  assert.ok(makeMatcher('гречка').isPrimary('Гречневая крупа ядрица 900 г'));
  assert.ok(makeMatcher('мороженое').isPrimary('Мороженое пломбир 80 г'));
});

test('a brand query finds every product of the brand', () => {
  const monster = makeMatcher('Monster');
  const can = 'Энергетический напиток, Monster Energy, без сахара, 500 мл';
  assert.ok(monster.matches(can));
  assert.ok(monster.isPrimary(can));

  // brand + kind of product: the kind still decides
  const milk = makeMatcher('молоко parmalat');
  assert.ok(milk.isPrimary('Молоко Parmalat 3,5% 1 л'));
  assert.ok(!milk.isPrimary('Коктейль молочный Parmalat 0,2 л'));
});

test('counts every relevant product when none looks like the product itself', () => {
  const brandOnly = primaryFallback([{ primary: false }, { primary: false }]);
  assert.ok(brandOnly.every((i) => i.primary));
  const mixed = primaryFallback([{ primary: true }, { primary: false }]);
  assert.deepEqual(mixed.map((i) => i.primary), [true, false]);
});

test('special kinds do not compete with the regular product unless asked for', () => {
  assert.ok(makeMatcher('яйца').isSpecialVariety('Яйца перепелиные 20шт'));
  assert.ok(!makeMatcher('яйца перепелиные').isSpecialVariety('Яйца перепелиные 20шт'));
  assert.ok(!makeMatcher('яйца').isSpecialVariety('Яйцо куриное С1 10шт'));
  assert.ok(makeMatcher('творог').isSpecialVariety('Творог детский 5% 100 г'));
});
