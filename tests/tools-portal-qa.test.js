// tools/portal-qa.mjs's server (tools/portal-qa-server.mjs): the in-process server a CrazyGames QA or
// timing run plays against. With --accounts it runs with the accounts service on a temporary data
// folder (never data/), deleted when it stops, so a fresh browser profile is a newcomer and its
// Quick Play is the guided first match on the default map, as a portal newcomer's is (6.1).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import WebSocket from 'ws';
import { C2S, S2C, decode, encode, PROTOCOL_VERSION } from '../shared/protocol.js';
import { BUILD_ID } from '../shared/build.js';
import { defaultMapId, selectableMaps } from '../shared/maps/index.js';
import { startQaServer, playersOn } from '../tools/portal-qa-server.mjs';

const ROOT = fileURLToPath(new URL('..', import.meta.url));

/** A page-less dist: the server only needs an index.html to serve. */
function emptyDist() {
  const dir = mkdtempSync(join(tmpdir(), 'unkneel-qa-dist-'));
  writeFileSync(join(dir, 'index.html'), '<!doctype html><title>x</title>');
  return dir;
}

/** A browser's first visit, as the game's client speaks: hello, then PLAY's Quick Play. The room it lands in. */
async function quickPlay(qa) {
  const ws = new WebSocket(`ws://127.0.0.1:${qa.port}/ws`);
  try {
    return await new Promise((done, fail) => {
      const timer = setTimeout(() => fail(new Error('no room after a Quick Play')), 8000);
      ws.on('open', () => ws.send(encode(C2S.HELLO, { v: PROTOCOL_VERSION, build: BUILD_ID })));
      ws.on('message', (data) => {
        const msg = decode(data);
        if (msg?.t === S2C.WELCOME) ws.send(encode(C2S.QUICK_PLAY, { name: 'Newcomer' }));
        if (msg?.t === S2C.ROOM_STATE && msg.room?.code) {
          clearTimeout(timer);
          done(qa.rooms.rooms.get(msg.room.code));
        }
      });
      ws.on('error', fail);
    });
  } finally {
    ws.close();
  }
}

test('--accounts: accounts on a temporary data folder, so a fresh profile gets the guided first match on the default map; the folder is gone after the run', async () => {
  const dist = emptyDist();
  const qa = await startQaServer({ port: 0, accounts: true, distDir: dist });
  try {
    assert.ok(qa.dataDir && existsSync(qa.dataDir), 'a data folder of its own while it runs');
    assert.notEqual(resolve(qa.dataDir), resolve(ROOT, 'data'), 'never the repo\'s data/');
    const room = await quickPlay(qa);
    assert.equal(room?.match?.guided, true, 'the newcomer\'s match is the guided one');
    assert.equal(room.settings.mapId, defaultMapId(), 'on the default map');
  } finally {
    await qa.close();
    rmSync(dist, { recursive: true, force: true });
  }
  assert.equal(existsSync(qa.dataDir), false, 'the data folder is deleted');
});

/** A browser that keeps `guest` (a returning player's token): hello with it, then PLAY's Quick Play. */
async function quickPlayAs(qa, guest) {
  const ws = new WebSocket(`ws://127.0.0.1:${qa.port}/ws`);
  try {
    return await new Promise((done, fail) => {
      const timer = setTimeout(() => fail(new Error('no room after a Quick Play')), 8000);
      ws.on('open', () => ws.send(encode(C2S.HELLO, { v: PROTOCOL_VERSION, build: BUILD_ID, guest })));
      ws.on('message', (data) => {
        const msg = decode(data);
        if (msg?.t === S2C.WELCOME) ws.send(encode(C2S.QUICK_PLAY, { name: 'Returning' }));
        if (msg?.t === S2C.ROOM_STATE && msg.room?.code) {
          clearTimeout(timer);
          done(qa.rooms.rooms.get(msg.room.code));
        }
      });
      ws.on('error', fail);
    });
  } finally {
    ws.close();
  }
}

test('--returning: a guest profile with one finished match, made in the own data folder of the run: its Quick Play is the ordinary one, on the map the rotation is set to (--map)', async () => {
  const dist = emptyDist();
  const qa = await startQaServer({ port: 0, accounts: true, distDir: dist });
  try {
    const token = await qa.returningGuest();
    assert.equal(typeof token, 'string');
    qa.rooms._mapTurn = selectableMaps().findIndex((m) => m.id === 'sandhaven');
    const room = await quickPlayAs(qa, token);
    assert.equal(room?.match?.guided, false, 'not the guided first match: the profile has finished one');
    assert.equal(room.settings.mapId, 'sandhaven', 'the map of the rotation');
  } finally {
    await qa.close();
    rmSync(dist, { recursive: true, force: true });
  }
  const none = await startQaServer({ port: 0, accounts: false, distDir: emptyDist() });
  try {
    await assert.rejects(() => none.returningGuest(), /--accounts/);
  } finally {
    await none.close();
  }
});

test('without --accounts: no data folder, and the Quick Play is an ordinary public match', async () => {
  const dist = emptyDist();
  const qa = await startQaServer({ port: 0, accounts: false, distDir: dist });
  try {
    assert.equal(qa.dataDir, null);
    const room = await quickPlay(qa);
    assert.ok(room?.match, 'seated in a match');
    assert.equal(room.match.guided, false);
  } finally {
    await qa.close();
    rmSync(dist, { recursive: true, force: true });
  }
});

test('a timing run waits while anyone plays on :3000: the server side of ESTABLISHED sockets on that port only', () => {
  const netstat = [
    '  TCP    0.0.0.0:3000           0.0.0.0:0              LISTENING       13420',
    '  TCP    127.0.0.1:3000         127.0.0.1:52011        ESTABLISHED     13420',
    '  TCP    127.0.0.1:52011        127.0.0.1:3000         ESTABLISHED     777',
    '  TCP    127.0.0.1:30001        1.2.3.4:443            ESTABLISHED     4242',
    '  TCP    [::1]:3000             [::1]:8360             TIME_WAIT       0',
  ].join('\r\n');
  assert.deepEqual(playersOn(netstat, 3000), ['127.0.0.1:3000 127.0.0.1:52011']);
  assert.deepEqual(playersOn('', 3000), []);
});
