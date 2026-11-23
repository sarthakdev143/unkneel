// The portal chat and callsign filter (client/src/platform/wordFilter.js, CONTRACT 9.14): CrazyGames
// requires chat moderation, at least a profanity filter. A word it knows is masked whole, with the
// text's length and every other character kept; ordinary words and real names that merely contain
// one are not. It runs on every callsign, so a missed word is better than a masked name.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { maskProfanity } from '../client/src/platform/wordFilter.js';

const masked = (word) => '*'.repeat(word.length);

test('profanity is masked whole, keeping the length and the rest of the line', () => {
  assert.equal(maskProfanity('fuck you'), '**** you');
  assert.equal(maskProfanity('what the shit, rook?'), 'what the ****, rook?');
  assert.equal(maskProfanity('Nice shot, asshole!'), 'Nice shot, *******!');
  assert.equal(maskProfanity('motherfucker'), '************');
});

test('case, stretched letters and digit spellings do not slip through', () => {
  assert.equal(maskProfanity('FuUuCK'), '******');
  assert.equal(maskProfanity('sh1t'), '****');
  assert.equal(maskProfanity('a55'), '***');
  assert.equal(maskProfanity('b1tch3s'), '*******');
  assert.equal(maskProfanity('assss'), '*****');
});

test('the dirty list: obscenities and slurs are masked, with their usual endings and compounds', () => {
  const dirty = [
    'fuck', 'fucking', 'fucked', 'motherfucker', 'shit', 'shits', 'shitty', 'shithead', 'bullshit', 'dipshit', 'sh1t',
    'shithole', 'shitbag', 'shitstain', 'asshole', 'a55', 'ass', 'arse', 'bitch', 'bitches', 'b1tch3s', 'bastard', 'cunt', 'cunts', 'twat', 'wank', 'wanker',
    'wanking', 'cock', 'cocksucker', 'dickhead', 'pussy', 'piss', 'pissed', 'cum', 'jizz', 'tits', 'titty', 'porn', 'whore',
    'whores', 'whorehouse', 'slut', 'sluts', 'rape', 'rapist', 'nigger', 'niggers', 'nigga', 'niggas', 'faggot', 'fag', 'fags', 'spic',
    'spics', 'chink', 'kike', 'tranny', 'retard', 'retarded', 'nazi', 'nazis', 'pedo', 'kys', 'kkk', 'wetback', 'shemale',
  ];
  for (const word of dirty) assert.equal(maskProfanity(word), masked(word), word);
  for (const word of ['Fuck', 'SHIT', 'NaZi', 'WaNkEr']) assert.equal(maskProfanity(word), masked(word), word);
});

test('the clean list: real names and ordinary words that contain a short word stay as they are', () => {
  const names = [
    // South Asian
    'Harshit', 'Akshit', 'Rakshit', 'Kshitij', 'Akshita', 'Harshita', 'Harshitha', 'Rakshitha', 'Harsh1t', 'Wankhede',
    'Kumar', 'Kumari', 'Pooja', 'Ashit', 'Moksh',
    // Japanese
    'Yamashita', 'Kinoshita', 'Matsushita', 'Shitara', 'Fukuda', 'Fukushima', 'Takeshita', 'Hoshino',
    // Arabic, Persian, Turkish
    'Nazir', 'Nazia', 'Nazim', 'Nazish', 'Nazira', 'Nazeer', 'Shahid', 'Hussain', 'Fakhri',
    // African
    'Kikelomo', 'Shittu',
    // Slavic, Central European
    'Slutsky', 'Slutskaya', 'Dikov', 'Kuntz', 'Fagotti',
    // Spanish, Italian, Portuguese
    'Assunta', 'Massimo', 'Concepcion', 'Pajares', 'Cassio',
    // English and others
    'Scunthorpe', 'Essex', 'Sussex', 'Middlesex', 'Dickens', 'Dick', 'Dickson', 'Dickinson', 'Cassidy', 'Hancock', 'Cockburn',
    'Hitchcock', 'Babcock', 'Peacock', 'Analise', 'Asser', 'Bassett', 'Lassiter', 'Cassandra', 'Cumming', 'Cumberbatch',
    'Titus', 'Dyke', 'Dykes', 'Coon', 'Jap', 'Twatt', 'Pissarro', 'Shitaki', 'Shiitake', 'Spicer', 'Raper',
  ];
  const words = [
    'spices', 'spiced', 'spicy', 'class', 'assassin', 'cockpit', 'grape', 'therapist', 'raccoon', 'cumulative', 'passage',
    'analysis', 'snigger', 'sniggered', 'niggardly', 'as', 'hello', 'Operator-0042', 'shuttlecock', 'scrapes',
  ];
  for (const clean of [...names, ...words]) assert.equal(maskProfanity(clean), clean, clean);
});

test('callsigns and numbers stay as they are: only words with a letter are spelled out', () => {
  assert.equal(maskProfanity('Operator-0042'), 'Operator-0042');
  assert.equal(maskProfanity('455 kills'), '455 kills');
  assert.equal(maskProfanity('GG 1v1 me'), 'GG 1v1 me');
  assert.equal(maskProfanity(''), '');
  assert.equal(maskProfanity(null), '');
});
