// The other alphabet. Shops write brands in Latin letters ("Coca-Cola", "Lay's") and people
// type them in Russian ("кола", "лейс"). People also type Russian words in Latin letters: in
// translit ("moloko") or with the keyboard left in the English layout ("vjkjrj").

const rewrite = (text, rules) => rules.reduce((s, [from, to]) => s.replace(from, to), text);
const spell = (text, letters) => [...text].map((ch) => letters[ch] ?? ch).join('');

// Letters that sound as one: "sch" in "Schweppes", "ck" in "Snickers".
const LETTER_GROUPS = [
  [/sch/g, 'ш'],
  [/t?ch/g, 'ч'],
  [/sh/g, 'ш'],
  [/zh/g, 'ж'],
  [/kh/g, 'х'],
  [/wh/g, 'в'],
  [/ph/g, 'ф'],
  [/th/g, 'т'],
  [/ck/g, 'к'],
  [/qu/g, 'кв'],
  [/c(?=[eiy])/g, 'с'],
];
// English vowels: "Sprite" — «спрайт», "Lay's" — «лейс», "Cheetos" — «читос».
const ENGLISH_VOWELS = [
  [/(^|[^aeiouy])i([bdfgklmnprstvz])e$/, '$1ай$2'], // Sprite, Tide, Lime
  [/(^|[^aeiouy])ice$/, '$1айс'], // Ice
  [/(^|[^aeiouy])a([bdfgklmnprstvz])e$/, '$1ей$2'], // Colgate
  [/igh/g, 'ай'], // Light
  [/ee/g, 'и'],
  [/oo/g, 'у'],
  [/ou/g, 'ау'], // Bounty
  [/[ae][iy]/g, 'ей'], // Lay's, Fairy
  [/^y(?=[aeiou])/, 'й'], // Yogurt
];
const LATIN_LETTERS = {
  a: 'а', b: 'б', c: 'к', d: 'д', e: 'е', f: 'ф', g: 'г', h: 'х', i: 'и', j: 'дж', k: 'к', l: 'л', m: 'м',
  n: 'н', o: 'о', p: 'п', q: 'к', r: 'р', s: 'с', t: 'т', u: 'у', v: 'в', w: 'в', x: 'кс', y: 'и', z: 'з',
};

// How a brand in Latin letters is said in Russian: the English way ("Sprite" — «спрайт»,
// "Coca-Cola" — «кока-кола») or letter by letter ("Nescafe" — «нескафе»).
const lower = (word) => String(word).toLowerCase();
export const readLatin = (word) => spell(rewrite(rewrite(lower(word), ENGLISH_VOWELS), LETTER_GROUPS), LATIN_LETTERS);
export const spellLatin = (word) => spell(rewrite(lower(word), LETTER_GROUPS), LATIN_LETTERS);

// Spellings that differ while the word stays the same: «эвервесс» — «евервес», «лейс» — «леис».
export const simplify = (word) =>
  rewrite(word, [
    [/[ьъ]/g, ''],
    [/[эё]/g, 'е'],
    [/[йы]/g, 'и'],
    [/щ/g, 'ш'],
    [/я/g, 'а'],
    [/ю/g, 'у'],
    [/(.)\1+/g, '$1'],
  ]);

// Russian in translit: "moloko" — «молоко», "kola bez sahara" — «кола без сахара».
const TRANSLIT = [
  [/shch|sch/g, 'щ'],
  [/sh/g, 'ш'],
  [/ch/g, 'ч'],
  [/zh/g, 'ж'],
  [/kh/g, 'х'],
  [/ts/g, 'ц'],
  [/([aeiou])[yj](?![aeiou])/g, '$1й'], // "chay" — «чай», "yaytsa" — «яйца»
  [/([aeo])i(?![a-zа-яё])/g, '$1й'], // "chai" — «чай»
  [/[yj]a/g, 'я'],
  [/[yj]u/g, 'ю'],
  [/[yj]o/g, 'йо'],
  [/[yj]e/g, 'е'],
  [/'/g, 'ь'],
];
const TRANSLIT_LETTERS = {
  a: 'а', b: 'б', c: 'ц', d: 'д', e: 'е', f: 'ф', g: 'г', h: 'х', i: 'и', j: 'й', k: 'к', l: 'л', m: 'м',
  n: 'н', o: 'о', p: 'п', q: 'к', r: 'р', s: 'с', t: 'т', u: 'у', v: 'в', w: 'в', x: 'кс', y: 'ы', z: 'з',
};

export const fromTranslit = (text) => spell(rewrite(String(text).toLowerCase(), TRANSLIT), TRANSLIT_LETTERS);

// Russian typed with the keyboard in the English layout: "vjkjrj" — «молоко», "[kt," — «хлеб».
const EN = "qwertyuiop[]asdfghjkl;'zxcvbnm,.`";
const RU = 'йцукенгшщзхъфывапролджэячсмитьбюё';
const LAYOUT = Object.fromEntries([...EN].map((ch, i) => [ch, RU[i]]));

export const fromLayout = (text) => spell(String(text).toLowerCase(), LAYOUT);

// Reads like Russian: a vowel at least every fourth letter, not all vowels, and nothing Russian
// words do not have: «ь» or «ы» first, «ы» or «ь» after a vowel, «й» after a consonant.
const NOT_RUSSIAN = /^[ьъы]|[аеёиоуыэюя][ыьъ]|[бвгджзклмнпрстфхцчшщ]й/;
function readsRussian(text) {
  const words = text.match(/[а-яё]+/g) ?? [];
  return (
    words.length > 0 &&
    words.every((w) => {
      if (NOT_RUSSIAN.test(w)) return false;
      if (w.length < 2) return true;
      const vowels = (w.match(/[аеёиоуыэюя]/g) ?? []).length / w.length;
      return vowels >= 0.25 && (w.length < 3 || vowels <= 0.8);
    })
  );
}

// A query in Latin letters may be Russian typed in translit or in the English layout: the
// Russian spellings worth trying, the likelier first. None for a query in Russian letters.
export function russianQueries(query) {
  const q = String(query).toLowerCase();
  if (/[а-яё]/.test(q) || !/[a-z]/.test(q)) return [];
  const letters = q.replace(/[^a-z]/g, '');
  // Russian vowels are mostly consonant keys in the English layout ("vjkjrj"), and translit has
  // about as many vowels as Russian ("moloko")
  const vowels = (letters.match(/[aeiouy]/g) ?? []).length / letters.length;
  const keys = /[a-z][[\];',.`]|[[\]`]/.test(q);
  const layout = keys || vowels <= 0.3 ? fromLayout(q) : null;
  const translit = vowels >= 0.15 ? fromTranslit(q) : null;
  const tries = keys || vowels < 0.25 ? [layout, translit] : [translit, layout];
  return [...new Set(tries)].filter((t) => t && readsRussian(t));
}
