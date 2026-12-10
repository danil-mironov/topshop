// Relevance filter: store searches are fuzzy ("молоко" in Fix Price also returns
// paper towels), so every word of the query must appear in the product name.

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
const SPECIAL_VARIETY = /перепел|детск|для детей|с \d+ ?(?:мес|лет)|безлактоз|растительн|кокосов|миндальн|соев/;

export function makeMatcher(query) {
  const tokens = tokenize(query).filter((t) => t.length >= 2 || /\d/.test(t));
  const stems = tokens.map(stem);
  const wordStems = stems.filter((s) => !/^\d/.test(s));
  const mainWord = tokens.find((t) => !/^\d/.test(t)) ?? '';

  const hasStem = (words, flatName, s) =>
    /^\d/.test(s) ? flatName.includes(s) : words.some((w) => w.startsWith(s));
  const hitsQuery = (word) => Boolean(word) && wordStems.some((s) => word.startsWith(s));
  // the word is literally the query word: "мороженое" looks like an adjective but is the product
  const isQueryWord = (word) => word === mainWord || (mainWord.length >= 6 && word?.startsWith(mainWord));

  const normalizedQuery = normalizeText(query);

  return {
    stems,
    // a special kind of the product (quail eggs, baby food…) that the query did not ask for
    isSpecialVariety(name) {
      const hit = normalizeText(name).match(SPECIAL_VARIETY);
      return Boolean(hit) && !normalizedQuery.includes(hit[0].slice(0, 5));
    },
    // every query word is somewhere in the name
    matches(name) {
      if (!stems.length) return true;
      const words = tokenize(name);
      const flat = normalizeText(name).replace(/(\d),(\d)/g, '$1.$2');
      return stems.every((s) => hasStem(words, flat, s));
    },
    // the product itself is what was asked for, judging by the first two words of its name:
    // "Молоко …", "Греча ядрица", "Крупа гречневая", "Плавленый сыр" — but not
    // "Молочный коктейль", "Шоколад молочный" or "Шоколадное яйцо"
    isPrimary(name) {
      if (!wordStems.length) return true;
      const [first, second] = tokenize(name).filter((w) => !/^\d/.test(w));
      if (!first) return false;
      const firstHit = hitsQuery(first);
      const secondHit = hitsQuery(second);
      const firstAdj = ADJECTIVE.test(first) && !isQueryWord(first);
      if (firstHit && !firstAdj) return true;
      if (firstHit && (secondHit || GENERIC_HEADS.has(second))) return true;
      if (secondHit && GENERIC_HEADS.has(first)) return true;
      return secondHit && firstAdj && !DIFFERENT_PRODUCT.test(first);
    },
  };
}
