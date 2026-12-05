// Drop-in music: the build manifest (tools/music.mjs), its validation and the
// streaming player (client/src/audio/musicFiles.js) against fakes.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { scanMusic } from '../tools/music.mjs';
import { createMusicFiles, parseManifest, MUSIC_SLOTS, MUSIC_FILE_GAIN } from '../client/src/audio/musicFiles.js';

test('the manifest lists one file per known slot, preferring the better codec', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'breachline-music-'));
  try {
    assert.deepEqual(scanMusic(join(dir, 'missing')), {}, 'no folder, no music');
    for (const f of ['Menu.MP3', 'menu.ogg', 'victory.m4a', 'defeat.wav', 'lobby.mp3', 'match.txt', 'notes.md']) await writeFile(join(dir, f), 'x');
    const found = scanMusic(dir);
    assert.deepEqual({ menu: found.menu, victory: found.victory, defeat: found.defeat, match: found.match }, { menu: 'menu.ogg', victory: 'victory.m4a', defeat: 'defeat.wav', match: undefined });
    assert.deepEqual(Object.keys(found.v).sort(), ['defeat', 'menu', 'victory'], 'each file carries a version stamp');
    // a new take under the same name gets a new stamp (size and time), so no browser keeps the old one
    const before = found.v.menu;
    await new Promise((r) => setTimeout(r, 20));
    await writeFile(join(dir, 'menu.ogg'), 'a longer take');
    assert.notEqual(scanMusic(dir).v.menu, before);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test('a manifest from the network is trusted only for plain file names of known slots', () => {
  assert.deepEqual(parseManifest(null), {});
  assert.deepEqual(parseManifest('menu.mp3'), {});
  assert.deepEqual(
    parseManifest({ menu: 'menu.mp3', match: '../../etc/passwd.mp3', victory: 'https://x.test/a.mp3', defeat: 'defeat.exe', extra: 'x.mp3' }),
    { menu: 'menu.mp3' },
  );
  assert.deepEqual(parseManifest({ menu: 'menu theme.mp3', v: { menu: 'k2x9' } }), { menu: 'menu%20theme.mp3?v=k2x9' }, 'stamped and URL-safe');
  assert.deepEqual(parseManifest({ menu: 'menu.mp3', v: { menu: '../x' } }), { menu: 'menu.mp3' }, 'a bad stamp is dropped');
  assert.deepEqual(MUSIC_SLOTS, ['menu', 'match', 'victory', 'defeat', 'calm', 'lift', 'final'], 'the moments, then the reactive in-match slots (9.11)');
  for (const s of MUSIC_SLOTS) assert.ok(MUSIC_FILE_GAIN[s] > 0 && MUSIC_FILE_GAIN[s] <= 1, s);
  assert.ok(MUSIC_FILE_GAIN.match < MUSIC_FILE_GAIN.menu, 'music under a match sits below the menu level');
});

function fakeAudio() {
  const made = [];
  const param = () => ({ value: 0, setValueAtTime(v) { this.value = v; }, setTargetAtTime(v) { this.value = v; }, cancelScheduledValues() {} });
  const node = () => ({ connected: [], connect(n) { this.connected.push(n); }, disconnect() { this.connected = []; } });
  const ac = {
    currentTime: 0,
    createGain: () => ({ ...node(), gain: param() }),
    createMediaElementSource: (el) => ({ ...node(), el }),
  };
  const createElement = () => {
    const el = {
      src: '', loop: false, preload: '', played: 0, paused: false, listeners: {},
      play() { this.played++; return Promise.resolve(); },
      pause() { this.paused = true; },
      load() {},
      removeAttribute(k) { if (k === 'src') this.src = ''; },
      addEventListener(t, fn) { this.listeners[t] = fn; },
    };
    made.push(el);
    return el;
  };
  return { ac, createElement, made, bus: node() };
}

test('the player waits for the manifest, streams the slot it is asked for and fades between slots', async () => {
  const f = fakeAudio();
  let asked = '';
  const music = createMusicFiles({
    ac: f.ac,
    bus: f.bus,
    createElement: f.createElement,
    fetchImpl: async (url) => {
      asked = url;
      return { ok: true, json: async () => ({ menu: 'menu theme.mp3', victory: 'victory.ogg' }) };
    },
  });
  assert.equal(music.known(), false);
  let told = 0;
  music.onKnown(() => told++);
  music.start();
  music.start();
  await new Promise((r) => setTimeout(r, 0));
  assert.equal(asked, 'music/manifest.json');
  assert.equal(music.known(), true);
  assert.equal(told, 1);
  assert.equal(music.has('menu'), true);
  assert.equal(music.has('match'), false);

  music.play('menu', 1);
  assert.equal(music.playing(), 'menu');
  assert.equal(f.made.length, 1);
  assert.equal(f.made[0].src, 'music/menu%20theme.mp3', 'the file name is URL-encoded');
  assert.equal(f.made[0].loop, true);
  assert.equal(f.made[0].played, 1);
  music.play('menu', 1);
  assert.equal(f.made.length, 1, 'asking for the slot that plays changes nothing');

  music.play('match', 1);
  assert.equal(music.playing(), null, 'no file for the slot: the music stops');
  music.play('victory', 1);
  assert.equal(music.playing(), 'victory');
  // a file that fails to load is not tried again
  f.made[1].listeners.error();
  assert.equal(music.playing(), null);
  assert.equal(music.has('victory'), false);
});

test('no manifest, or a failing fetch, means no files', async () => {
  const f = fakeAudio();
  const a = createMusicFiles({ ac: f.ac, bus: f.bus, createElement: f.createElement, fetchImpl: async () => ({ ok: false }) });
  a.start();
  const b = createMusicFiles({ ac: f.ac, bus: f.bus, createElement: f.createElement, fetchImpl: async () => { throw new Error('offline'); } });
  b.start();
  await new Promise((r) => setTimeout(r, 0));
  for (const m of [a, b]) {
    assert.equal(m.known(), true);
    for (const s of MUSIC_SLOTS) assert.equal(m.has(s), false);
    m.play('menu');
    assert.equal(m.playing(), null);
  }
});
