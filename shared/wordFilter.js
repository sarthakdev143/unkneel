// The profanity filter (CONTRACT 9.14). CrazyGames requires chat moderation, at minimum a
// profanity filter (docs.crazygames.com/requirements/multiplayer/), and the callsigns players see
// are free text too. Enforced server-side (server/room.js chat, server/roomManager.js callsigns,
// server/accounts/http.js profile names) so a raw socket client cannot bypass it the way it could
// the old client-only filter; the CrazyGames chunk (client/src/platform/crazygames.js) also masks
// locally. Deliberately NOT imported by shared/protocol.js: the normal site must not download
// this list in its first-load chunk (tests/build-size.test.js).
//
// A word is a run of letters and digits (with @ and $ as letters). Only a word with a letter is
// read; it is lowercased, its accents dropped and its digit spellings undone (sh1t, a55), and then
// compared three ways: as written, with runs of three or more of a letter cut to one (fuuuck) and to
// two (assss). A match masks the whole word with asterisks of its length;
// everything else in the text stays as it was.

// It runs on every callsign, so a word missed is better than a real name masked: a root goes
// "anywhere" only when no name or ordinary word holds it (shit is in Harshit and Yamashita, nazi in
// Nazir, wank in Wankhede, spic in spices, slut in Slutsky, nigger in snigger), and the whole-word
// list spells out each form (ass, asses; never Asser, Cassidy or Assunta). Names that are also
// slurs or rude words elsewhere (Dick, Coon, Dyke, Jap, Fagotti) are left alone.

/** Roots matched anywhere inside a word: none is part of a name or an ordinary word. */
const ANYWHERE = [
  'fuck', 'asshole', 'arsehole', 'bitch', 'bastard', 'wanker', 'dickhead', 'cocksucker', 'jizz', 'faggot',
  'wetback', 'shemale', 'pedophile', 'paedophile',
];
/** Roots matched at the start of a word (cunt, but not Scunthorpe; nigger, but not snigger). */
const PREFIX = ['cunt', 'nigger', 'molest'];
/** Whole words only, every form spelled out. */
const WORD = [
  'shit', 'shits', 'shitty', 'shitter', 'shitting', 'shithead', 'shitheads', 'shitface', 'shitshow', 'shithole', 'shitholes',
  'shitbag', 'shitbags', 'shitstain', 'shitstains', 'bullshit',
  'horseshit', 'dipshit', 'apeshit', 'ass', 'asses', 'arse', 'arses', 'cock', 'cocks', 'piss', 'pissed', 'pissing',
  'cum', 'tit', 'tits', 'titty', 'titties', 'rape', 'raped', 'rapes', 'raping', 'rapist', 'rapists', 'porn', 'porno',
  'pussy', 'pussies', 'prick', 'pricks', 'slag', 'slags', 'bollocks', 'whore', 'whores', 'whorehouse', 'slut', 'sluts', 'slutty',
  'wank', 'wanks', 'wanked', 'wanking', 'twat', 'twats', 'retard', 'retards', 'retarded', 'nazi', 'nazis', 'nigga',
  'niggas', 'niggaz', 'fag', 'fags', 'spic', 'spics', 'chink', 'chinks', 'gook', 'gooks', 'paki', 'pakis', 'kike',
  'kikes', 'tranny', 'trannies', 'beaner', 'beaners', 'pedo', 'pedos', 'paedo', 'paedos', 'kys', 'kkk', 'negroid',
];

const LEET = { 0: 'o', 1: 'i', 3: 'e', 4: 'a', 5: 's', 7: 't', 8: 'b', 9: 'g', '@': 'a', $: 's' };
const TOKEN = /[\p{L}\p{N}@$]+/gu;
const LETTER = /\p{L}/u;

const WORDS = new Set(WORD);

/** The spellings of one word that are compared with the roots. @param {string} word */
function spellings(word) {
  const plain = word
    .toLowerCase()
    .normalize('NFKD')
    .replace(/\p{M}/gu, '')
    .replace(/[0-9@$]/g, (c) => LEET[c] || c);
  // Stretched words (fuuuck, shiiit, assss): runs of three or more. A double letter is left as it is:
  // names have them (Twatt, Cassidy), stretched swearing rarely stops at two.
  return [plain, plain.replace(/(.)\1{2,}/g, '$1'), plain.replace(/(.)\1{2,}/g, '$1$1')];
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
