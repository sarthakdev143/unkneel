// The killcam's frame (CONTRACT 9.13, 7.5 "Killcam"): whose name the plate carries per shot, and the
// moment's line (the gun, a headshot once, the health left; a bleed-out says so).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { momentLine, plateName } from '../client/src/ui/hud/killcamText.js';

const r = (over = {}) => ({ label: 'killed', weapon: 'KR-7', headshot: false, killerHp: 64, killerName: 'Brandt', dropperName: '', medals: [], ...over });

test('the moment line: the gun, the health they had left', () => {
  assert.equal(momentLine(r()), 'KR-7  ·  64 HP');
  assert.equal(momentLine(r({ killerHp: 0 })), 'KR-7');
});

test('a headshot is said once: on the line, or by its medal when the kill carries one', () => {
  assert.equal(momentLine(r({ headshot: true })), 'KR-7  ·  Headshot  ·  64 HP');
  assert.equal(momentLine(r({ headshot: true, medals: ['First Blood', 'Headshot'] })), 'KR-7  ·  64 HP');
});

test('a two-shot names the dropper, then the finisher; a bleed-out the dropper, and says it', () => {
  assert.equal(plateName(r({ label: 'dropped', dropperName: 'Marlow' })), 'Marlow');
  assert.equal(plateName(r({ label: 'finished', dropperName: 'Marlow' })), 'Brandt');
  assert.equal(plateName(r({ label: 'bled', dropperName: 'Marlow' })), 'Marlow');
  assert.equal(momentLine(r({ label: 'bled' })), 'Bled out');
  assert.equal(momentLine(r({ label: 'dropped' })), '');
});
