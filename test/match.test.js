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

test('finds a word written in the other alphabet', () => {
  const cola = makeMatcher('кола');
  assert.ok(cola.matches('Напиток Coca-Cola Zero без кофеина газированный, 330мл'));
  assert.ok(cola.matches('Напиток Cola «Добрый» газированный'));
  assert.ok(!makeMatcher('молоко').matches('Напиток Nemoloko овсяный классический'));
  assert.ok(!cola.matches('Напиток газированный Sprite 0,33 л'));
  assert.ok(makeMatcher('монстр').matches('Энергетический напиток Monster Energy Ultra White'));
  assert.ok(!makeMatcher('монстр').matches('Виски Moonshine Runners 0,7 л'));
  assert.ok(makeMatcher('лейс').matches("Чипсы Lay's Сметана и лук"));
  assert.ok(!makeMatcher('лейс').matches("Напиток кофейный Lotte Let's Be Латте"));
  assert.ok(makeMatcher('спрайт').matches('Напиток газированный Sprite 0,33 л'));
  assert.ok(makeMatcher('швепс').matches('Напиток Schweppes Индиан тоник 1 л'));
  assert.ok(makeMatcher('нескафе').matches('Кофе Nescafe Gold растворимый 190 г'));
  assert.ok(makeMatcher('cola').matches('Напиток Черноголовка Кола 1л'));
  assert.ok(!makeMatcher('cola').matches('Колбаса Докторская 400 г'));
  assert.ok(makeMatcher('moloko').matches('Молоко Простоквашино 2,5%'));
  assert.ok(makeMatcher('chai').matches('Чай черный Greenfield 100 пак'));
  // a longer word is a different one, whatever the alphabet
  assert.ok(!makeMatcher('вода').matches('Absolut Vodka 0,7 л'));
  assert.ok(!makeMatcher('сыр').matches('Сироп Monin Syrup Карамель 1 л'));
  assert.ok(!makeMatcher('кола').matches('Зубная паста Colgate 100 мл'));
});

test('a brand in Latin letters is the product asked for, wherever it is in the name', () => {
  assert.ok(makeMatcher('кола').isPrimary('Напиток Coca-Cola Zero газированный'));
  assert.ok(makeMatcher('монстр').isPrimary('Энергетический напиток Monster Energy'));
  const chips = makeMatcher('чипсы лейс');
  assert.ok(chips.isPrimary("Чипсы Lay's Сыр 140 г"));
  assert.ok(!chips.isPrimary("Сухарики Lay's Сыр"));
  // a Russian word typed in Latin letters is still the kind of product
  assert.ok(makeMatcher('moloko').isPrimary('Молоко Простоквашино 2,5%'));
  assert.ok(!makeMatcher('moloko').isPrimary('Молочный коктейль, 0,2 л'));
});

test('a drink is named after its kind first', () => {
  const cola = makeMatcher('кола');
  assert.ok(cola.isPrimary('Напиток Черноголовка Кола 1л'));
  assert.ok(cola.isPrimary('Газированный напиток Кола Evervess 330мл'));
  assert.ok(cola.isPrimary('Лимонад Черноголовка Кола сильногазированный'));
  assert.ok(!cola.isPrimary('Лимонад Колокольчик 0,5 л'));
  assert.ok(!cola.isPrimary('Напиток со вкусом колы'));
  assert.ok(!makeMatcher('апельсин').isPrimary('Напиток апельсиновый 1 л'));
});

test('understands words people say and shops write differently', () => {
  const soda = makeMatcher('газировка');
  assert.ok(soda.matches('Напиток Добрый Cola 1.5л'));
  assert.ok(soda.isPrimary('Напиток Добрый Cola 1.5л'));
  assert.ok(soda.matches('Напиток сильногазированный безалкогольный "Байкал"'));
  assert.ok(soda.isPrimary('Лимонад Черноголовка Дюшес 2 л'));
  assert.ok(soda.isPrimary('Напиток Волчок Персик газированный, 450мл'));
  assert.ok(!soda.matches('Ароматическая свеча в стакане'));
  assert.ok(!soda.matches('Вода питьевая негазированная 5 л'));
  assert.ok(!soda.matches('Напиток кисломолочный Имунеле 100 г'));
  assert.ok(!makeMatcher('хлеб').matches('Батончик мюсли 25 г'));
  assert.ok(makeMatcher('жвачка').isPrimary('Жевательная резинка Orbit мята'));
  assert.ok(!makeMatcher('жвачка').matches('Мармелад жевательный 100 г'));
  assert.ok(makeMatcher('минералка').isPrimary('Вода минеральная Ессентуки №17 0,5 л'));
  assert.ok(makeMatcher('курица').isPrimary('Тушка цыпленка-бройлера охлаждённая'));
  assert.ok(makeMatcher('хлеб').isPrimary('Батон нарезной 400 г'));
});

test('"без сахара" is also Zero, sweeteners and stevia', () => {
  const cola = makeMatcher('кола без сахара');
  assert.ok(cola.matches('Напиток Coca-Cola Zero газированный'));
  assert.ok(cola.matches('Напиток Добрый Cola без сахара 1л'));
  assert.ok(cola.isPrimary('Напиток Черноголовка Кола без сахара 2л'));
  assert.ok(!cola.matches('Напиток Coca-Cola Classic газированный'));
  const chocolate = makeMatcher('шоколад без сахара');
  assert.ok(chocolate.matches('Шоколад горький на стевии 90 г'));
  assert.ok(chocolate.matches('Шоколад молочный с подсластителем'));
  assert.ok(chocolate.matches('Шоколад без добавления сахара'));
  assert.ok(chocolate.matches('Шоколад горький без глютена и сахара'));
  assert.ok(makeMatcher('йогурт без сахара').matches('Йогурт питьевой с черникой без доб. сахара 2,5%'));
  assert.ok(!chocolate.matches('Шоколад без ГМО с сахаром'));
  assert.ok(chocolate.isPrimary('Шоколад горький на стевии 90 г'));
  assert.ok(!chocolate.matches('Шоколад молочный 90 г'));
  assert.ok(makeMatcher('кола зеро').matches('Напиток Кола без сахара 1 л'));
  // not every "без" or "зер…" is about sugar
  assert.ok(!makeMatcher('без сахара').matches('Безе сахарное 100 г'));
  assert.ok(makeMatcher('хлеб зерновой').matches('Хлеб зерновой 300 г'));
  assert.ok(!makeMatcher('молоко без лактозы').isSpecialVariety('Молоко безлактозное 1,5%'));
  assert.ok(makeMatcher('молоко').isSpecialVariety('Молоко 1,8% Parmalat Comfort Lactose Free'));
  assert.ok(!makeMatcher('молоко без лактозы').isSpecialVariety('Молоко 1,8% Parmalat Comfort Lactose Free'));
});
