// Relevance filter: store searches are fuzzy ("молоко" in Fix Price also returns paper towels),
// so every word of the query must be in the product name. A word counts as it is, in the other
// alphabet ("кола" — "Cola", "cola" — «Кола»), or as shops say the same thing ("газировка" —
// "напиток газированный"); "без сахара" also counts as "Zero" or "на стевии".

import { fromTranslit, readLatin, simplify, spellLatin } from './spelling.js';
import { normalizeText } from './units.js';

// Very rough Russian stemming: cut the ending so "молоко" also matches "молока", "яйца" — "яйцо".
function stem(token) {
  if (/^\d/.test(token)) return token;
  const n = token.length;
  if (n <= 3) return token;
  if (n <= 5) return token.slice(0, n - 1);
  if (n <= 7) return token.slice(0, n - 2);
  return token.slice(0, n - 3);
}

export function tokenize(s) {
  return normalizeText(s)
    .replace(/(\d),(\d)/g, '$1.$2')
    .split(/[^a-zа-я0-9.%]+/)
    .map((t) => t.replace(/^\.+|\.+$/g, ''))
    .filter(Boolean);
}

// Adjective endings: "Молочный коктейль" is not milk, "Банановые чипсы" are not bananas.
const ADJECTIVE = /(ый|ий|ой|ая|яя|ое|ее|ые|ие|ого|его|ую|юю)$/;
// Generic words that, next to the query word, still name the product: "Крупа гречневая", "Куриное филе".
const GENERIC_HEADS = new Set([
  'крупа', 'филе', 'тушка', 'фарш', 'хлопья', 'мука', 'мясо', 'грудка', 'бедро', 'бедра', 'голень', 'крылья', 'окорочка', 'печень',
]);
// Adjectives that turn the product into something else: "Шоколадное яйцо", "Пластиковое яйцо".
const DIFFERENT_PRODUCT = /^(шоколадн|пластиков|декоративн|сувенирн|игрушечн|мармеладн|жевательн|фигурн|ароматическ)/;
// Special kinds that should not win "cheapest" against the regular product:
// quail eggs are cheaper per piece than chicken eggs, but that comparison is meaningless.
const SPECIAL_VARIETY = /перепел|детск|для детей|с \d+ ?(?:мес|лет)|безлактоз|lactose free|растительн|кокосов|миндальн|соев/;
// Drinks are named after their kind first: "Напиток Черноголовка Кола", "Лимонад Тархун".
const DRINK_HEADS = new Set(['напиток', 'напитки', 'лимонад']);
// Words in Latin letters are brand names in Russian shops: "Monster", "Milka", "Coca-Cola".
const isLatin = (word) => /^[a-z]/.test(word);
const isNumber = (word) => /^\d/.test(word);

// How people say it, and what shops write for the same kind of product instead. A word of a
// form counts as it is or, from four letters on, by its beginning ("цыпл" — "цыплёнок"); with
// a dot, only with a short ending ("батон." — "батона", but not "батончик").
const SAME_KIND = [
  {
    ask: ['газировк'],
    say: [
      'газирован', 'сильногазирован', 'среднегазирован', 'слабогазирован', 'лимонад', 'кола', 'cola', 'pepsi', 'пепси',
      'fanta', 'фанта', 'sprite', 'спрайт', 'тоник', 'tonic', 'ситро', 'дюшес', 'тархун', 'байкал.', 'буратино', 'крем сода',
    ],
  },
  { ask: ['минералк'], say: ['минеральн'] },
  { ask: ['кола', 'колы', 'колу', 'колой'], say: ['pepsi', 'пепси'] },
  { ask: ['курица', 'курицу', 'курицы', 'курочк'], say: ['цыпл', 'бройлер'] },
  { ask: ['говядин'], say: ['говяж'] },
  { ask: ['свинин'], say: ['свин'] },
  { ask: ['памперс'], say: ['подгузник'] },
  { ask: ['жвачк'], say: ['жевательн резинк', 'резинк жевательн'] },
  { ask: ['макарон'], say: ['спагетти', 'spaghetti', 'фузилли', 'пенне', 'penne', 'рожки', 'перья'] },
  { ask: ['хлеб'], say: ['батон.', 'багет', 'буханк'] },
  { ask: ['мороженк'], say: ['морожен', 'пломбир', 'эскимо'] },
  { ask: ['семечк'], say: ['семена подсолнечник'] },
  { ask: ['энергетик'], say: ['energy'] },
];

// Qualities narrow the products down, whatever they are: "без сахара" in the query is also
// "Zero" or "на стевии" in the name.
const SUGAR_FREE = ['без сахар', 'zero', 'зеро', 'sugar free', 'no sugar'];
const same = (forms) => ({ ask: forms, say: forms });
const QUALITIES = [
  {
    ask: SUGAR_FREE,
    say: [...SUGAR_FREE, 'несладк', 'сахарозаменител', 'подсластител', 'стеви', 'сукралоз', 'эритрит', 'diet'],
  },
  same(['без лактоз', 'безлактоз', 'lactose free']),
  same(['без глютен', 'безглютен', 'gluten free']),
  same(['без кофеин', 'decaf', 'декаф', 'caffeine free']),
  same(['безалкогольн', 'без алкогол', 'alcohol free']),
].map(({ ask, say }) => ({ ask: ask.map((f) => f.split(' ')), say: say.map((f) => f.split(' ')) }));
for (const kind of SAME_KIND) kind.say = kind.say.map((f) => f.split(' '));

function fits(word, part) {
  if (word === undefined) return false;
  if (part.endsWith('.')) return word.startsWith(part.slice(0, -1)) && word.length <= part.length + 1;
  return word === part || (part.length >= 4 && word.startsWith(part));
}
const formAt = (words, at, form) => form.every((part, k) => fits(words[at + k], part));
// In a name "без" may be a word or two away: "без доб. сахара", "без глютена и сахара".
function formIn(words, at, form) {
  if (formAt(words, at, form)) return true;
  if (form[0] !== 'без' || words[at] !== 'без') return false;
  const rest = form.slice(1);
  return (/^доб/.test(words[at + 1]) && formAt(words, at + 2, rest)) || (words[at + 2] === 'и' && formAt(words, at + 3, rest));
}
const hasForm = (words, form) => words.some((_, at) => formIn(words, at, form));

function queryWord(token) {
  const latin = isLatin(token);
  // in Russian letters: "cola" — «кола», "chai" — «чай»
  const spellings = latin ? [...new Set([readLatin(token), fromTranslit(token)])] : [token];
  return {
    token,
    number: isNumber(token),
    latin,
    stem: stem(token),
    // the word and its beginning, also as keys to compare with words of the other alphabet
    russian: spellings.map((word) => ({ word, stem: stem(word), key: simplify(word), keyStem: simplify(stem(word)) })),
    also: SAME_KIND.find((k) => k.ask.some((a) => fits(token, a)))?.say ?? [],
  };
}

// The query: its qualities ("без сахара") and its words.
function readQuery(query) {
  const tokens = tokenize(query).filter((t) => t.length >= 2 || /\d/.test(t));
  const qualities = [];
  const words = [];
  for (let at = 0; at < tokens.length; ) {
    let quality = null;
    let length = 0;
    for (const q of QUALITIES)
      for (const form of q.ask)
        if (form.length > length && formAt(tokens, at, form)) [quality, length] = [q, form.length];
    if (quality) {
      qualities.push(quality.say);
      at += length;
    } else words.push(queryWord(tokens[at++]));
  }
  return { words, qualities };
}

function readName(name) {
  const words = tokenize(name);
  return {
    words,
    flat: normalizeText(name).replace(/(\d),(\d)/g, '$1.$2'),
    // each word in Russian letters: "Lay's" — «лей», "Nescafe" — «нескейф» and «нескафе»
    keys: words.map((w) => (isLatin(w) ? [...new Set([readLatin(w), spellLatin(w)].map(simplify))] : [simplify(w)])),
  };
}

const consonants = (key) => key.replace(/[аеиоу]/g, '').length;

// How a query word is in the name: 'same' — as it is or with another ending; 'latin' — in Latin
// letters, typed in Russian ("Cola" for "кола"); 'russian' — the other way round; 'kind' — as
// shops say it ("газированный" for "газировка"); null — not there.
function findWord(w, name) {
  if (w.number) return name.flat.includes(w.token) ? 'same' : null;
  if (name.words.some((x) => x.startsWith(w.stem))) return 'same';
  // "Cola" for "кола". The word must not be longer than the query word but for vowels
  // ("Monster" — «монстр»): "вода" is not "Vodka", "молоко" is not "Nemoloko".
  const sounds = (key) =>
    w.russian.some((r) => r.keyStem.length >= 3 && key.startsWith(r.keyStem) && consonants(key) <= consonants(r.key));
  if (name.words.some((x, k) => isLatin(x) !== w.latin && name.keys[k].some(sounds))) return w.latin ? 'russian' : 'latin';
  if (w.also.some((form) => hasForm(name.words, form))) return 'kind';
  return null;
}

export function makeMatcher(query) {
  const { words, qualities } = readQuery(query);
  const asked = `${normalizeText(query)} ${qualities.flat(2).join(' ')}`;

  return {
    stems: words.map((w) => w.stem),
    // a special kind of the product (quail eggs, baby food…) that the query did not ask for
    isSpecialVariety(name) {
      const hit = normalizeText(name).match(SPECIAL_VARIETY);
      return Boolean(hit) && !asked.includes(hit[0].slice(0, 5));
    },
    // every query word and quality is somewhere in the name
    matches(name) {
      const n = readName(name);
      return words.every((w) => findWord(w, n)) && qualities.every((say) => say.some((form) => hasForm(n.words, form)));
    },
    // the product itself is what was asked for, judging by the first two words of its name:
    // "Молоко …", "Греча ядрица", "Крупа гречневая", "Плавленый сыр" — but not
    // "Молочный коктейль", "Шоколад молочный" or "Шоколадное яйцо".
    // A brand in Latin letters only has to be somewhere in the name: "Monster" and "монстр" are
    // satisfied by any product of the brand, "кола" by "Напиток Coca-Cola".
    isPrimary(name) {
      const n = readName(name);
      const kinds = words.filter((w) => {
        if (w.number) return false;
        const how = findWord(w, n);
        return how !== 'latin' && !(w.latin && how === 'same');
      });
      if (!kinds.length) return true;
      const spellings = kinds.flatMap((w) => w.russian);
      const mainWord = spellings[0].word;
      const hits = (x) => Boolean(x) && spellings.some((r) => x.startsWith(r.stem));
      // the word is literally the query word: "мороженое" looks like an adjective but is the product
      const isQueryWord = (x) => x === mainWord || (mainWord.length >= 6 && x?.startsWith(mainWord));

      const named = n.words.filter((x) => !isNumber(x));
      // as shops say it: "Напиток газированный" for "газировка", "Вода минеральная" for "минералка"
      const saysKindAt = (at) => kinds.some((w) => w.also.some((form) => formAt(named, at, form)));
      const [first, second] = named;
      if (!first) return false;
      if (saysKindAt(0) || saysKindAt(1)) return true;
      const firstHit = hits(first);
      const secondHit = hits(second);
      const firstAdj = ADJECTIVE.test(first) && !isQueryWord(first);
      if (firstHit && !firstAdj) return true;
      if (firstHit && (secondHit || GENERIC_HEADS.has(second))) return true;
      if (secondHit && GENERIC_HEADS.has(first)) return true;
      if (secondHit && firstAdj && !DIFFERENT_PRODUCT.test(first)) return true;

      // "Напиток Черноголовка Кола", "Газированный напиток Кола Evervess" — but not
      // "Лимонад Колокольчик" or "Напиток со вкусом колы"
      const head = named.slice(0, 2).findIndex((x) => DRINK_HEADS.has(x));
      if (head === -1) return false;
      for (let at = head + 1; at < Math.min(named.length, head + 5); at++) {
        const x = named[at];
        if (x === 'со' || /^(вкус|аромат)/.test(x)) return false;
        const isTheDrink =
          spellings.some((r) => x.startsWith(r.stem) && x.length <= r.word.length + 2) && (!ADJECTIVE.test(x) || isQueryWord(x));
        if (isTheDrink || saysKindAt(at)) return true;
      }
      return false;
    },
  };
}

// If nothing found looks like the product itself, the query is most likely a brand or a
// name written in Russian ("Простоквашино", "Чудо"): then every relevant product counts.
export function primaryFallback(items) {
  if (items.length && !items.some((i) => i.primary)) for (const i of items) i.primary = true;
  return items;
}
