// The portal profanity filter (CONTRACT 9.14). CrazyGames requires chat moderation, at minimum a
// profanity filter (docs.crazygames.com/requirements/multiplayer/), and the callsigns players see
// are free text too. Loaded only by a portal page (`import()` from platform/portal.js), so the
// normal site never downloads this list.
//
// A word is a run of letters and digits (with @ and $ as letters). Only a word with a letter is
// read; it is lowercased, its accents dropped and its digit spellings undone (sh1t, a55), and then
// compared three ways: as written, with every run of a letter cut to one (fuuuck), and with runs of
// three or more cut to two (assss). A match masks the whole word with asterisks of its length;
// everything else in the text stays as it was.

/** Roots matched anywhere inside a word: none is part of an ordinary English word. */
const ANYWHERE = [
  'fuck', 'shit', 'asshole', 'arsehole', 'bitch', 'bastard', 'whore', 'slut', 'wanker', 'dickhead',
  'cocksucker', 'jizz', 'nigger', 'nigga', 'faggot', 'fagot', 'wetback', 'beaner', 'shemale',
];
/** Roots matched at the start of a word (cunt, but not Scunthorpe; rapist, but not therapist). */
const PREFIX = ['cunt', 'retard', 'twat', 'wank', 'rapist', 'nazi', 'kike', 'tranny', 'dyke', 'molest', 'pedo', 'paedo'];
/** Roots matched only as the whole word or with a plain ending (ass, but not class or assassin). */
const WORD = [
  'ass', 'arse', 'dick', 'cock', 'piss', 'cum', 'tit', 'tits', 'titty', 'rape', 'raping', 'porn',
  'pussy', 'pussies', 'prick', 'slag', 'bollocks', 'fag', 'coon', 'spic', 'chink', 'gook', 'paki',
  'kys', 'kkk', 'negroid', 'jap', 'homo',
];
const ENDINGS = ['', 's', 'es', 'ed', 'er', 'ers', 'ing'];

const LEET = { 0: 'o', 1: 'i', 3: 'e', 4: 'a', 5: 's', 7: 't', 8: 'b', 9: 'g', '@': 'a', $: 's' };
const TOKEN = /[\p{L}\p{N}@$]+/gu;
const LETTER = /\p{L}/u;

const WORDS = new Set();
for (const root of WORD) for (const end of ENDINGS) WORDS.add(root + end);

/** The spellings of one word that are compared with the roots. @param {string} word */
function spellings(word) {
  const plain = word
    .toLowerCase()
    .normalize('NFKD')
    .replace(/\p{M}/gu, '')
    .replace(/[0-9@$]/g, (c) => LEET[c] || c);
  return [plain, plain.replace(/(.)\1+/g, '$1'), plain.replace(/(.)\1{2,}/g, '$1$1')];
}

/** Whether one word (letters and digits) is profane. @param {string} word */
function profane(word) {
  if (!LETTER.test(word)) return false;
  for (const s of spellings(word)) {
    if (WORDS.has(s)) return true;
    for (const root of PREFIX) if (s.startsWith(root)) return true;
    for (const root of ANYWHERE) if (s.includes(root)) return true;
  }
  return false;
}

/**
 * The text with every profane word masked whole ('*' a character); anything else is untouched.
 * @param {unknown} text @returns {string}
 */
export function maskProfanity(text) {
  if (typeof text !== 'string' || text === '') return '';
  return text.replace(TOKEN, (word) => (profane(word) ? '*'.repeat(word.length) : word));
}
