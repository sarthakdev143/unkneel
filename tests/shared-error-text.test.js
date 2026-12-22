// The error copy map (CONTRACT 4.5): one shared table for the server's `error` message and
// for the client when a code arrives without one (CRITIQUE 15.11/19.6: the grouping).

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ERR } from '../shared/constants.js';
import { ERROR_TEXT, errorText } from '../shared/errorText.js';
import { joinFieldError } from '../client/src/ui/shell/model.js';

test('every ERR code has player copy, and it is never the raw code', () => {
  for (const code of Object.values(ERR)) {
    assert.equal(typeof ERROR_TEXT[code], 'string', code);
    assert.ok(ERROR_TEXT[code].length > 8, `${code}: a sentence, not a token`);
    assert.notEqual(ERROR_TEXT[code], code, code);
    assert.equal(errorText(code), ERROR_TEXT[code], code);
  }
});

test('a message the server wrote wins over the code copy', () => {
  const specific = 'The host removed you from this room. Try again in a few minutes.';
  assert.equal(errorText(ERR.NOT_ALLOWED, specific), specific);
  assert.equal(errorText(ERR.ROOM_FULL, 'That room is full.'), 'That room is full.');
});

test('the flagged refusals still read as a sentence when no message comes', () => {
  assert.equal(errorText(ERR.NOT_ALLOWED), 'Not possible right now.');
  assert.equal(errorText(ERR.ROOM_FULL), 'That room is full.');
  assert.equal(errorText(ERR.ROOM_NOT_FOUND), 'No room with that code.');
  assert.equal(errorText(ERR.NAME_INVALID), 'Callsign must be 2-16 letters, digits or _ - . [ ].');
  assert.equal(errorText(ERR.RATE_LIMIT), 'Too many messages.');
  assert.equal(errorText(ERR.SERVER_FULL), 'The server has reached its room limit (64 rooms).');
  assert.equal(errorText(ERR.MAP_UNAVAILABLE), 'That map is not available on this server.');
  assert.equal(errorText(ERR.VERSION), 'Client and server builds differ. Reload the page.');
  assert.equal(errorText(ERR.SAVE_DOWN), 'Progress is not being saved right now.');
});

test('an unknown code without a message is a plain refusal, never the raw code', () => {
  assert.equal(errorText('WHATEVER'), 'The server refused that request.');
  assert.equal(errorText('WHATEVER', ''), 'The server refused that request.');
  assert.equal(errorText(ERR.ROOM_FULL, ''), 'That room is full.');
});

test('the join field reads the same mapping', () => {
  assert.equal(joinFieldError({ code: ERR.ROOM_FULL }), 'That room is full.');
  assert.equal(joinFieldError({ code: ERR.ROOM_NOT_FOUND, message: 'No room with that code.' }), 'No room with that code.');
  assert.equal(joinFieldError({ code: ERR.NOT_ALLOWED }), null);
});
