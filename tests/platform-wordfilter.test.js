// The portal chat and callsign filter (client/src/platform/wordFilter.js, CONTRACT 9.14): CrazyGames
// requires chat moderation, at least a profanity filter. A word it knows is masked whole, with the
// text's length and every other character kept; ordinary words that merely contain one are not.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { maskProfanity } from '../client/src/platform/wordFilter.js';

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

test('ordinary words that contain a short one stay as they are', () => {
  for (const clean of ['Scunthorpe', 'class', 'assassin', 'cockpit', 'grape', 'therapist', 'raccoon', 'cumulative', 'passage', 'Dickens', 'Sussex', 'analysis', 'as', 'hello']) {
    assert.equal(maskProfanity(clean), clean, clean);
  }
});

test('callsigns and numbers stay as they are: only words with a letter are spelled out', () => {
  assert.equal(maskProfanity('Operator-0042'), 'Operator-0042');
  assert.equal(maskProfanity('455 kills'), '455 kills');
  assert.equal(maskProfanity('GG 1v1 me'), 'GG 1v1 me');
  assert.equal(maskProfanity(''), '');
  assert.equal(maskProfanity(null), '');
});

test('slurs are masked, also with a suffix', () => {
  // The list holds them; the test names two by their masked length only.
  const masked = maskProfanity('faggots retarded');
  assert.equal(masked, '******* ********');
});
