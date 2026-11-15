// URL parameter parsing (CONTRACT 11.1).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseParams, parseCam } from '../client/src/core/params.js';

test('absent parameters are null, false or 0', () => {
  assert.deepEqual(parseParams(''), {
    room: null, autoplay: false, map: null, mode: null, bots: null, botplay: false, cam: null, quality: null,
    mute: false, nohud: false, time: null, offline: false, dummies: 0, moving: false, hostile: false, classicSoldier: false, debug: false,
    devlogin: null, stage: null,
  });
});

test('stage: the lobby or the podium stage in the menu (dev), else null', () => {
  assert.equal(parseParams('?stage=lobby').stage, 'lobby');
  assert.equal(parseParams('?stage=podium&quality=low').stage, 'podium');
  for (const junk of ['?stage=', '?stage=1', '?stage=LOBBY', '?stage=arena']) assert.equal(parseParams(junk).stage, null, junk);
});

test('the practice recipe parses: offline, the range, targets that move', () => {
  const p = parseParams('?offline=1&map=testrange&dummies=5&moving=1&hostile=1');
  assert.deepEqual([p.offline, p.map, p.dummies, p.moving, p.hostile], [true, 'testrange', 5, true, true]);
});

test('the autoplay recipe parses', () => {
  const p = parseParams('?autoplay=1&map=testrange&mode=tdm&bots=3&mute=1&quality=low');
  assert.equal(p.autoplay, true);
  assert.equal(p.map, 'testrange');
  assert.equal(p.mode, 'tdm');
  assert.equal(p.bots, 3);
  assert.equal(p.mute, true);
  assert.equal(p.quality, 'low');
});

test('cam is given in degrees and stored in radians', () => {
  const cam = parseParams('?cam=0,6,14,90,-20').cam;
  assert.deepEqual([cam.x, cam.y, cam.z], [0, 6, 14]);
  assert.ok(Math.abs(cam.yaw - Math.PI / 2) < 1e-9);
  assert.ok(Math.abs(cam.pitch + (20 * Math.PI) / 180) < 1e-9);
  assert.deepEqual(parseCam('1,2,3'), { x: 1, y: 2, z: 3, yaw: 0, pitch: 0 });
  assert.ok(Math.abs(parseCam('0,0,0,0,120').pitch) <= (89 * Math.PI) / 180 + 1e-9, 'pitch is clamped');
  for (const bad of ['', '1,2', '1,2,x', '1,2,3,4,5,6', '1,,3']) assert.equal(parseCam(bad), null, `"${bad}" is invalid`);
});

test('invalid values are treated as absent', () => {
  const p = parseParams('?map=nowhere&mode=ctf&bots=40&quality=insane&time=-3&dummies=x&room=abc');
  assert.equal(p.map, null);
  assert.equal(p.mode, null);
  assert.equal(p.bots, null);
  assert.equal(p.quality, null);
  assert.equal(p.time, null);
  assert.equal(p.dummies, 0);
  assert.equal(p.room, null);
});

test('room codes are normalised, flags accept bare and explicit forms', () => {
  assert.equal(parseParams('?room=k7m2p').room, 'K7M2P');
  assert.equal(parseParams('?debug').debug, true);
  assert.equal(parseParams('?debug=0').debug, false);
  assert.equal(parseParams('?offline=1&dummies=4&time=2.5').dummies, 4);
  assert.equal(parseParams('?time=2.5').time, 2.5);
  assert.equal(parseParams('?bots=0').bots, 0);
});

test('classicsoldier: the procedural soldier instead of the scan (comparisons, a weak machine)', () => {
  assert.equal(parseParams('?classicsoldier=1').classicSoldier, true);
  assert.equal(parseParams('').classicSoldier, false);
});

test('devlogin: a dev sign-in name, cleaned like a callsign, or null', () => {
  assert.equal(parseParams('?devlogin=Ann').devlogin, 'Ann');
  assert.equal(parseParams('?devlogin=%3Cx%3EAnn%3C%2Fx%3E').devlogin, 'xAnnx', 'markup characters are dropped');
  assert.equal(parseParams('?devlogin=%3C%3E').devlogin, null, 'nothing usable left');
  assert.equal(parseParams('?devlogin=').devlogin, null);
  assert.equal(parseParams('').devlogin, null);
});
