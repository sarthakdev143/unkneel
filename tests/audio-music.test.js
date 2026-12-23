// Drop-in music: the build manifest (tools/music.mjs), its validation and the
// streaming player (client/src/audio/musicFiles.js) against fakes.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { scanMusic } from '../tools/music.mjs';
import { createMusicFiles, parseManifest, MUSIC_SLOTS, MUSIC_FILE_GAIN, REACTIVE_SLOTS, STING_SLOTS } from '../client/src/audio/musicFiles.js';

test('the manifest lists one file per known slot, preferring the better codec', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'unkneel-music-'));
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
  // a file that fails to load keeps its one retry for a later selection
  f.made[1].listeners.error();
  assert.equal(music.playing(), null);
  assert.equal(music.has('victory'), true, 'one failure leaves the slot one retry');
});

test('the victory sting plays once and hands back to the menu bed; the beds still loop', async () => {
  const f = fakeAudio();
  const music = createMusicFiles({
    ac: f.ac,
    bus: f.bus,
    createElement: f.createElement,
    fetchImpl: async () => ({ ok: true, json: async () => ({ menu: 'menu.ogg', victory: 'victory.ogg', defeat: 'defeat.ogg' }) }),
  });
  music.start();
  await new Promise((r) => setTimeout(r, 0));
  assert.deepEqual(STING_SLOTS, ['victory'], 'only the 4.4 s victory sting plays once; defeat (40 s, tools/music/measured.json) is a bed and loops');

  music.play('defeat', 1);
  assert.equal(f.made[0].loop, true, 'defeat is a long bed: it loops under the results');
  music.play('victory', 1);
  assert.equal(music.playing(), 'victory');
  assert.equal(f.made[1].loop, false, 'the victory sting does not loop');
  assert.equal(f.made[1].played, 1);

  // The sting ends: it hands off to the menu bed through the slot transition.
  f.made[1].listeners.ended();
  assert.equal(music.playing(), 'menu', 'a finished sting hands back to the menu bed');
  assert.equal(f.made.length, 3);
  assert.equal(f.made[2].loop, true, 'the menu bed loops');
  assert.equal(f.made[2].played, 1);

  // The scene still names the outcome while the podium shows: re-asking for the spent sting
  // must not replay it over the menu bed.
  music.play('victory', 1);
  assert.equal(music.playing(), 'menu');
  assert.equal(f.made.length, 3, 'a spent sting is not restarted');

  // Leaving the moment (any other selection) clears the spent sting: the next win plays it again.
  music.play('match', 1);
  assert.equal(music.playing(), null);
  music.play('victory', 1);
  assert.equal(music.playing(), 'victory');
  assert.equal(f.made.length, 4);
  assert.equal(f.made[3].loop, false);
});

test('a music file that fails once is retried on a later selection, then left to the fallback', async () => {
  const f = fakeAudio();
  const errors = [];
  const music = createMusicFiles({
    ac: f.ac,
    bus: f.bus,
    createElement: f.createElement,
    fetchImpl: async () => ({ ok: true, json: async () => ({ menu: 'menu.ogg', victory: 'victory.ogg' }) }),
    onError: (err) => errors.push(err),
  });
  music.start();
  await new Promise((r) => setTimeout(r, 0));
  music.play('victory', 0);
  assert.equal(music.playing(), 'victory');
  f.made[0].listeners.error();
  assert.equal(music.playing(), null);
  assert.equal(music.has('victory'), true, 'one transient failure leaves the slot one retry');
  assert.equal(errors.length, 1);

  // A later selection change re-enters through the existing load path: one retry, a new element.
  music.play('menu', 0);
  music.play('victory', 0);
  assert.equal(music.playing(), 'victory');
  assert.equal(f.made.length, 3, 'the retry loads the file again');
  assert.equal(f.made[2].played, 1);

  // A second failure is final: the slot is left to the synthesised fallback, with no further attempts.
  f.made[2].listeners.error();
  assert.equal(music.playing(), null);
  assert.equal(music.has('victory'), false, 'after the one retry a broken slot is not tried again');
  assert.equal(errors.length, 2);
  const made = f.made.length;
  music.play('victory', 0);
  music.play('victory', 0);
  assert.equal(music.playing(), null);
  assert.equal(f.made.length, made, 'no retry loop and no new element after the second failure');
});

test('the drop-in track runs at the world own speed when the time bends (7.5)', async () => {
  const f = fakeAudio();
  const music = createMusicFiles({
    ac: f.ac,
    bus: f.bus,
    createElement: f.createElement,
    fetchImpl: async () => ({ ok: true, json: async () => ({ menu: 'menu.ogg' }) }),
  });
  music.start();
  await new Promise((r) => setTimeout(r, 0));
  music.play('menu', 1);
  const el = f.made[0];
  assert.equal(el.playbackRate, undefined, 'the element is left at its own speed');
  music.setRate(0.32);
  assert.equal(el.playbackRate, 0.32, 'the track runs slow, and therefore low, with the picture');
  music.setRate(1);
  assert.equal(el.playbackRate, 1, 'and it runs on again');
});

test('the music is loud enough to hear: the chain from the file to the speaker', async () => {
  const { busVolume, masterVolume } = await import('../client/src/audio/mix.js');
  const { createSettings } = await import('../client/src/core/settings.js');
  const defaults = createSettings({ storage: null }).defaults;
  // From the file to the speaker: the slot gain, the Music slider and the master (the graph's own
  // trim and the compressor take a little more). The tracks are mastered loud, so the menu track
  // must not lose much on the way: it lost 18 dB to the slider's square law alone and the music was
  // muted (the owner, 2026-12-29: "the music is muted").
  const chain = MUSIC_FILE_GAIN.menu * busVolume('music', defaults) * masterVolume(defaults);
  const db = 20 * Math.log10(chain);
  assert.ok(db > -20 && db < -8, `the menu music is ${db.toFixed(1)} dB from the file to the speaker`);
  // The Music slider is a straight line, the other sliders a square law (CONTRACT 9.11).
  assert.equal(busVolume('music', { volMusic: 0.5 }), 0.5);
  assert.equal(busVolume('music', { volMusic: 0 }), 0, 'zero is silence');
  // The beds of a match sit under the menu, never above it: the music of a match is under the gunfire.
  for (const s of REACTIVE_SLOTS) assert.ok(MUSIC_FILE_GAIN[s] <= MUSIC_FILE_GAIN.menu, s);
  assert.ok(MUSIC_FILE_GAIN.menu >= 0.8, 'the menu track is the reference of the balance');
});

test('a play the browser refuses is tried again, not left silent', async () => {
  const f = fakeAudio();
  let refuse = true;
  const createElement = () => {
    const el = {
      src: '', loop: false, preload: '', played: 0, paused: false, listeners: {},
      play() { this.played++; return refuse ? Promise.reject(new Error('NotAllowedError')) : Promise.resolve(); },
      pause() { this.paused = true; },
      load() {},
      removeAttribute(k) { if (k === 'src') this.src = ''; },
      addEventListener(t, fn) { this.listeners[t] = fn; },
    };
    f.made.push(el);
    return el;
  };
  const errors = [];
  const music = createMusicFiles({
    ac: f.ac,
    bus: f.bus,
    createElement,
    fetchImpl: async () => ({ ok: true, json: async () => ({ menu: 'menu.ogg' }) }),
    onError: (err) => errors.push(err),
  });
  music.start();
  await new Promise((r) => setTimeout(r, 0));
  music.play('menu', 0.1);
  await new Promise((r) => setTimeout(r, 700));
  assert.ok(errors.length >= 1, 'the refusal is reported, not swallowed');
  assert.ok(f.made[0].played >= 2, 'the track is tried again');
  refuse = false;
  await new Promise((r) => setTimeout(r, 700));
  assert.ok(f.made[0].played >= 3, 'and again until it plays');
  assert.equal(music.has('menu'), true, 'a refused play is not a broken file');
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
