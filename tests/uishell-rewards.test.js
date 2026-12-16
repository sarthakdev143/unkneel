// The post-match reward loop (client/src/ui/shell/rewardTimeline.js): one pure
// timeline the screen samples every frame, the PLAY AGAIN state machine, and
// what the rewards column says when no progress comes (Review Focus 1-3).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { TIMING, SKIP_GRACE_MS, buildTimeline, sampleTimeline, soundsBetween, rewardsState, createAgainButton, createPlayAgainSender, againWords, factorNote, createSkipGate, sequenceFrame } from '../client/src/ui/shell/rewardTimeline.js';
import { makeProgress } from '../client/src/ui/shell/dev/fixtures.js';
import { levelInfo } from '../shared/progression.js';

const steps = (tl, kind) => tl.steps.filter((s) => s.kind === kind);
const gained = (p) => p.lines.reduce((n, l) => n + (l.held ? 0 : l.xp), 0);

test('timeline: lines start LINE_GAP apart and count to their xp; the total ends at xpAfter − xpBefore', () => {
  const p = makeProgress({ level: 13, frac: 0.2, kills: 6, assists: 2, challenges: [] });
  const tl = buildTimeline(p);
  const lines = steps(tl, 'line');
  assert.equal(lines.length, p.lines.length);
  for (let i = 0; i < lines.length; i++) {
    assert.equal(lines[i].at, i * TIMING.LINE_GAP * tl.scale);
    assert.equal(lines[i].dur, TIMING.LINE_COUNT * tl.scale);
    assert.equal(lines[i].sound, 'xp');
  }
  const mid = sampleTimeline(tl, p, lines[1].at + lines[1].dur / 2);
  assert.ok(mid.lines[1].shown && mid.lines[1].value > 0 && mid.lines[1].value < p.lines[1].xp, 'counting');
  assert.equal(mid.lines[2].shown, false);
  const end = sampleTimeline(tl, p, tl.total);
  assert.deepEqual(end.lines.map((l) => l.value), p.lines.map((l) => l.xp));
  assert.equal(end.total, p.xpAfter - p.xpBefore);
  assert.equal(end.total, gained(p));
});

test('timeline: a two-level climb gives two bursts and lands at levelInfo(xpAfter) with its fraction', () => {
  // The flattened curve: the default fixture (6,540 XP) now climbs four levels; this one climbs two (13 -> 15).
  const p = makeProgress({ challenges: [], kills: 8, assists: 2, streakDays: 1 });
  assert.equal(p.levelAfter - p.levelBefore, 2, 'the fixture climbs two levels');
  const tl = buildTimeline(p);
  assert.equal(steps(tl, 'burst').length, 2);
  for (const b of steps(tl, 'burst')) assert.equal(b.sound, 'levelup');
  const before = sampleTimeline(tl, p, steps(tl, 'bar')[0].at);
  assert.equal(before.level, p.levelBefore);
  const end = sampleTimeline(tl, p, tl.total);
  const info = levelInfo(p.xpAfter);
  assert.equal(end.level, info.level);
  assert.equal(end.level, p.levelAfter);
  assert.ok(Math.abs(end.fraction - info.into / info.need) < 1e-9);
  assert.equal(end.bursts, 2);
  // Bursts come after the bar reached each new level, before the unlocks.
  const firstUnlock = steps(tl, 'unlock')[0];
  for (const b of steps(tl, 'burst')) assert.ok(b.at < firstUnlock.at);
});

test('timeline: 5 levels and 6 unlocks fit in SEQUENCE_MAX, with 3 bursts, 4 unlock cards and more = 2', () => {
  const p = makeProgress({ level: 1, frac: 0, kills: 24, assists: 6, challenges: [[0, 17, 25], [1, 3, 8]] });
  assert.equal(p.levelAfter - p.levelBefore, 5);
  assert.equal(p.unlocked.length, 6);
  const tl = buildTimeline(p);
  assert.ok(tl.total <= TIMING.SEQUENCE_MAX, `total ${tl.total}`);
  assert.ok(tl.scale < 1, 'the natural sequence was longer and was scaled down');
  for (const s of tl.steps) assert.ok(s.at + s.dur <= TIMING.SEQUENCE_MAX + 1e-6, `${s.kind} ${s.index} ends inside`);
  assert.equal(steps(tl, 'burst').length, TIMING.MAX_BURSTS);
  assert.equal(steps(tl, 'unlock').length, TIMING.MAX_UNLOCK_CARDS);
  const end = sampleTimeline(tl, p, tl.total);
  assert.equal(end.level, p.levelAfter, 'the right final level, bursts or not');
  assert.equal(end.bursts, 3);
  assert.equal(end.unlocks, 4);
  assert.equal(end.more, 2);
  assert.equal(end.finished, true);
});

test('timeline: sample at 0 shows nothing; at total it is finished and equals the final state', () => {
  const p = makeProgress();
  const tl = buildTimeline(p);
  const zero = sampleTimeline(tl, p, 0);
  assert.ok(zero.lines.every((l) => !l.shown || l.value === 0), 'nothing counted yet');
  assert.equal(zero.total, 0);
  assert.equal(zero.level, p.levelBefore);
  assert.equal(zero.bursts, 0);
  assert.equal(zero.unlocks, 0);
  assert.equal(zero.finished, false);
  assert.deepEqual(zero.challenges.map((c) => c.value), p.challenges.map((c) => c.before));
  const end = sampleTimeline(tl, p, tl.total);
  const later = sampleTimeline(tl, p, tl.total + 60000);
  assert.deepEqual(later, end);
  assert.equal(end.finished, true);
  assert.deepEqual(end.challenges.map((c) => [c.value, c.done]), p.challenges.map((c) => [c.after, c.done]));
  assert.equal(end.unlocks, p.unlocked.length);
  assert.equal(end.more, 0);
});

test('timeline: seek to end then sample again plays no sound twice (soundsBetween over the jump is empty)', () => {
  const p = makeProgress();
  const tl = buildTimeline(p);
  const all = soundsBetween(tl, -1, tl.total);
  assert.equal(all.length, tl.steps.filter((s) => s.sound).length, 'every sound once over the whole run');
  assert.ok(all.includes('levelup') && all.includes('unlock') && all.includes('complete') && all.includes('xp'));
  // The screen skips by moving its last-played mark to the end without playing what it jumped over.
  assert.deepEqual(soundsBetween(tl, tl.total, tl.total), []);
  assert.deepEqual(soundsBetween(tl, tl.total, tl.total + 5000), [], 'nothing after the end');
  // A step that starts exactly on a frame boundary plays in exactly one of the two frames.
  const s = tl.steps.find((x) => x.sound && x.at > 0);
  const count = (t0, t1) => soundsBetween(tl, t0, t1).length;
  assert.equal(count(s.at - 16, s.at) + count(s.at, s.at + 16), count(s.at - 16, s.at + 16));
  assert.ok(soundsBetween(tl, s.at - 16, s.at).includes(s.sound));
});

test('timeline: no progress → empty steps, finished at once, no rewards', () => {
  const tl = buildTimeline(null);
  assert.deepEqual(tl.steps, []);
  assert.equal(tl.total, 0);
  const v = sampleTimeline(tl, null, 0);
  assert.equal(v.finished, true);
  assert.deepEqual(v.lines, []);
  assert.equal(v.total, 0);
  assert.deepEqual(soundsBetween(tl, -1, 10000), []);
});

test('rewardsState: pending until 3000 ms, then none, or degraded', () => {
  const p = makeProgress();
  assert.equal(rewardsState(p, null, 0), 'play');
  assert.equal(rewardsState(p, { degraded: true }, 9000), 'play', 'progress wins');
  assert.equal(rewardsState(null, null, 0), 'pending');
  assert.equal(rewardsState(null, { degraded: false }, 2999), 'pending');
  assert.equal(rewardsState(null, { degraded: false }, 3000), 'none');
  assert.equal(rewardsState(null, null, 3000), 'none');
  assert.equal(rewardsState(null, { degraded: true }, 1000), 'pending');
  assert.equal(rewardsState(null, { degraded: true }, 3000), 'degraded');
});

test('the main button sends once per press and nothing ever presses it for the player; a refusal gives it back', () => {
  const b = createAgainButton();
  assert.equal(b.state, 'idle');
  assert.equal(Object.keys(b).some((k) => /start|tick|left|cancel/.test(k)), false, 'no countdown, no timer, nothing to cancel');
  assert.equal(b.press(), true, 'the press sends');
  assert.equal(b.state, 'sent');
  assert.equal(b.press(), false, 'a second press sends nothing');
  b.refuse();
  assert.equal(b.state, 'idle', 'refused: back');
  assert.equal(b.press(), true);
  assert.equal(TIMING.REQUEUE, undefined, 'no requeue countdown any more');
});

test('PLAY AGAIN (always a press) waits for the portal\'s break and starts the refusal window after a long ad; without one it sends at once', async () => {
  let now = 0;
  let sentAt = -Infinity;
  let adCalls = 0;
  let submitCalls = 0;
  let finishAd;
  const send = createPlayAgainSender({
    commercialBreak: () => {
      adCalls++;
      return new Promise((resolve) => (finishAd = resolve));
    },
    onSent: () => (sentAt = now),
    submit: () => submitCalls++,
  });

  const plain = createPlayAgainSender({ commercialBreak: null, onSent: () => {}, submit: () => submitCalls++ });
  plain('Vik');
  assert.equal(submitCalls, 1, 'no portal: at once');

  send('Vik');
  assert.equal(adCalls, 1);
  assert.equal(submitCalls, 1, 'wait for the commercial break before submitting');
  now = 40000;
  finishAd();
  await Promise.resolve();
  await Promise.resolve();
  assert.equal(submitCalls, 2);
  assert.equal(sentAt, 40000, 'the refusal window starts when the request is submitted, after the ad');
  assert.ok(40001 - sentAt <= 5000, 'a refusal immediately after the delayed submit is still in-window');
});

test('againWords (L1): the label says what a press does: PLAY AGAIN on a public summary; BACK TO ROOM on a private one (host and members alike), with the room as it is now on its right', () => {
  const w = { label: '', sub: '' };
  const words = (role, state, refused = false, room = {}) => {
    againWords(w, role, state, refused, room);
    return [w.label, w.sub];
  };
  assert.deepEqual(words('public', 'idle'), ['Play again', 'Straight into the next match']);
  assert.deepEqual(words('public', 'sent'), ['Finding match', 'Joining the next match']);
  assert.deepEqual(words('public', 'idle', true), ['Play again', "Couldn't join. Try again."]);
  assert.deepEqual(words('private', 'idle', false, { back: 0 }), ['Back to room', 'Your room is in its lobby']);
  assert.deepEqual(words('private', 'idle', false, { back: 1 }), ['Back to room', '1 player is back']);
  assert.deepEqual(words('private', 'idle', false, { back: 3 }), ['Back to room', '3 players are back']);
  assert.deepEqual(words('private', 'idle', false, { playing: true }), ['Back to room', 'Your room is playing: join its match'], 'says the press joins the match');
  assert.deepEqual(words('private', 'sent', false, { playing: true }), ['Back to room', 'Joining the match']);
  assert.deepEqual(words('private', 'sent'), ['Back to room', 'Going back']);
  assert.deepEqual(words('private', 'idle', true), ['Back to room', "Couldn't go back. Try again."]);
  for (const [label] of [words('public', 'idle'), words('private', 'idle')]) assert.ok(!/ready|cancel|join match|next match in/i.test(label), `no READY, no countdown (${label})`);
});

test('factorNote: the bots-only note follows xpFactor (an exempt first match has botsOnly but xpFactor 1); an older server without xpFactor falls back to botsOnly', () => {
  assert.equal(factorNote({ botsOnly: true, xpFactor: 0.25 }), 'Bots only: XP ×0.25');
  assert.equal(factorNote({ botsOnly: true, xpFactor: 1 }), '', 'one of the first 3 counted matches: full XP');
  assert.equal(factorNote({ botsOnly: false, xpFactor: 1 }), '');
  assert.equal(factorNote({ botsOnly: true }), 'Bots only: XP ×0.25');
  assert.equal(factorNote({ botsOnly: false }), '');
  assert.equal(factorNote(null), '');
});

test('skip gate (I1): a held key (repeat), a modifier, a movement key or a press inside the grace never skips; a fresh key or click after it does, and re-arms', () => {
  const move = new Set(['KeyW', 'KeyA', 'KeyS', 'KeyD', 'Space', 'ShiftLeft']);
  const gate = createSkipGate();
  gate.arm(1000);
  assert.equal(gate.allow({ key: 'Enter', code: 'Enter' }, 1000 + SKIP_GRACE_MS - 1, move), false, 'inside the grace after show');
  assert.equal(gate.allow({ key: 'Enter', code: 'Enter', repeat: true }, 9000, move), false, 'auto-repeat of a held key');
  for (const key of ['Shift', 'Control', 'Alt', 'Meta']) assert.equal(gate.allow({ key, code: `${key}Left` }, 9000, move), false, key);
  assert.equal(gate.allow({ key: 'w', code: 'KeyW' }, 9000, move), false, 'a movement key (still running when the match ended)');
  assert.equal(gate.allow({ key: ' ', code: 'Space' }, 9000, move), false, 'jump is a movement key too');
  assert.equal(gate.allow({ key: 'Escape', code: 'Escape' }, 9000, move), false, 'Esc closes a door instead');
  assert.equal(gate.allow({ key: 'Tab', code: 'Tab' }, 9000, move), false, 'Tab moves focus');
  assert.equal(gate.allow({ key: 'Enter', code: 'Enter' }, 9000, move), true, 'a fresh key after the grace');
  // An accepted press (it ended the slam) re-arms: a double tap does not also eat the sequence.
  assert.equal(gate.allow({ key: 'Enter', code: 'Enter' }, 9100, move), false, 'the second tap of a double tap');
  assert.equal(gate.allow({}, 9000 + SKIP_GRACE_MS, move), true, 'a click after the new grace');
  // The slam ending by itself re-arms too (the screen calls arm then).
  gate.arm(20000);
  assert.equal(gate.allow({}, 20000 + 100), false, 'a mouse spray into the results');
  assert.equal(gate.allow({ key: 'x', code: 'KeyX' }, 20000 + SKIP_GRACE_MS), true, 'no movement set: any fresh non-modifier key');
});

test('sequence clock (I3): under reduced motion the first frame is the end; otherwise the time since the sequence started', () => {
  const tl = buildTimeline(makeProgress());
  const seqStart = 5000;
  assert.deepEqual(sequenceFrame(tl, seqStart, seqStart + 16, true), { t: tl.total }, 'reduced motion: the final state at once');
  assert.deepEqual(sequenceFrame(tl, seqStart, seqStart + 100, false), { t: 100 });
  assert.deepEqual(sequenceFrame(tl, seqStart, seqStart + tl.total + 40, false), { t: tl.total + 40 }, 'past the end: nothing starts there');
});

test('timeline (B10): a challenge completed this match ticks with its own XP line, so no frame shows the line paid and the card short; the others tick at the end', () => {
  const p = makeProgress({ challenges: [[0, 17, 25], [1, 3, 6], [2, 1, 2]] });
  const tl = buildTimeline(p);
  const lines = steps(tl, 'line');
  const ticks = steps(tl, 'challenge');
  let paired = 0;
  p.challenges.forEach((c, i) => {
    const li = p.lines.findIndex((l) => l.key === 'challenge' && l.label === c.label);
    const tick = ticks.find((s) => s.index === i);
    if (li < 0) {
      assert.ok(tick.at >= lines[lines.length - 1].at, `${c.label}: no line, ticks after the lines`);
      return;
    }
    paired++;
    const line = lines[li];
    assert.equal(tick.at, line.at, `${c.label}: starts with its line`);
    assert.ok(tick.at + tick.dur <= line.at + line.dur + 1e-9, `${c.label}: done when its line is`);
    const paid = sampleTimeline(tl, p, line.at + line.dur);
    assert.equal(paid.lines[li].value, p.lines[li].xp);
    assert.deepEqual([paid.challenges[i].value, paid.challenges[i].done], [c.after, true], `${c.label}: at its target the moment its XP is counted`);
    assert.equal(sampleTimeline(tl, p, line.at - 1).challenges[i].value, c.before);
  });
  assert.equal(paired, 2, 'the fixture completes two of its three challenges');
  // One chime per completion: the line carries it, its tick is silent.
  const all = soundsBetween(tl, -1, tl.total);
  assert.equal(all.filter((s) => s === 'complete').length, 2);
});

test('timeline (M2): a short window (a private room returns to the lobby 10 s after the end) plays the sequence faster, inside it', () => {
  const p = makeProgress({ level: 1, frac: 0, kills: 24, assists: 6, challenges: [[0, 17, 25], [1, 3, 8]] });
  const tl = buildTimeline(p, 6000);
  assert.ok(tl.total <= 6000 + 1e-6, `total ${tl.total}`);
  assert.equal(sampleTimeline(tl, p, tl.total).level, p.levelAfter);
  assert.equal(buildTimeline(p, 60000).total, buildTimeline(p).total, 'never longer than SEQUENCE_MAX');
  assert.ok(buildTimeline(p, 200).total >= 2500 - 1e-6, 'never shorter than a readable minimum');
});
