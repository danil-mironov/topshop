import assert from 'node:assert/strict';
import { test } from 'node:test';
import { fromLayout, fromTranslit, readLatin, russianQueries, simplify, spellLatin } from '../src/spelling.js';

test('reads brand names in Latin letters the way they are said in Russian', () => {
  const reads = (word, russian) => assert.equal(simplify(readLatin(word)), simplify(russian), word);
  reads('coca', 'кока');
  reads('cola', 'кола');
  reads('lay', 'лей');
  reads('sprite', 'спрайт');
  reads('schweppes', 'швеппес');
  reads('snickers', 'сникерс');
  reads('cheetos', 'читос');
  reads('bounty', 'баунти');
  reads('nutella', 'нутелла');
  reads('evervess', 'эвервесс');
  reads('yogurt', 'йогурт');
  reads('light', 'лайт');
  reads('zero', 'зеро');
  assert.equal(spellLatin('nescafe'), 'нескафе');
});

test('turns Russian typed in Latin letters back into Russian', () => {
  assert.equal(fromTranslit('kola bez sahara'), 'кола без сахара');
  assert.equal(fromTranslit('kartoshka'), 'картошка');
  assert.equal(fromTranslit('chai'), 'чай');
  assert.equal(fromTranslit('syr'), 'сыр');
  assert.equal(fromTranslit('yaytsa'), 'яйца');
  assert.equal(fromTranslit('moya'), 'моя');
  assert.equal(fromLayout('vjkjrj'), 'молоко');
  assert.equal(fromLayout('[kt,'), 'хлеб');
});

test('guesses which: translit, or the keyboard left in the English layout', () => {
  assert.deepEqual(russianQueries('moloko'), ['молоко']);
  assert.deepEqual(russianQueries('vjkjrj'), ['молоко']);
  assert.deepEqual(russianQueries('[kt,'), ['хлеб']);
  assert.deepEqual(russianQueries('kola bez sahara'), ['кола без сахара']);
  assert.equal(russianQueries('rjat').at(-1), 'кофе');
  // brand names do not turn into nonsense from the other layout
  assert.deepEqual(russianQueries('monster'), ['монстер']);
  assert.deepEqual(russianQueries('pepsi'), ['пепси']);
  assert.deepEqual(russianQueries('молоко'), []);
  assert.deepEqual(russianQueries('2,5%'), []);
});
