// The post-match reward loop (client/src/ui/shell/rewardTimeline.js): one pure
// timeline the screen samples every frame, the PLAY AGAIN state machine, and
// what the rewards column says when no progress comes (Review Focus 1-3).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { TIMING, SKIP_GRACE_MS, buildTimeline, sampleTimeline, soundsBetween, rewardsState, createRequeue, createPlayAgainSender, againWords, factorNote, createSkipGate, sequenceFrame } from '../client/src/ui/shell/rewardTimeline.js';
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
  const p = makeProgress();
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

test('requeue: counts REQUEUE down to 0, tick sends exactly once, left stays 0', () => {
  const r = createRequeue({ auto: true });
  assert.equal(r.state, 'idle');
  assert.equal(r.tick(0), false, 'nothing before start');
  r.start(1000);
  assert.equal(r.state, 'counting');
  assert.equal(r.left(1000), TIMING.REQUEUE);
  assert.equal(r.left(4000), TIMING.REQUEUE - 3000);
  assert.equal(r.tick(1000 + TIMING.REQUEUE - 1), false);
  assert.equal(r.tick(1000 + TIMING.REQUEUE), true, 'fires at 0');
  assert.equal(r.state, 'sent');
  assert.equal(r.tick(1000 + TIMING.REQUEUE + 500), false, 'once');
  assert.equal(r.left(99999), 0);
  r.start(20000);
  assert.equal(r.state, 'sent', 'start only from idle');
});

test('requeue: press twice sends once; cancel while counting is consumed and nothing is sent at 0; cancel when idle or sent is not consumed; press after cancel sends; auto false never counts', () => {
  const a = createRequeue({ auto: true });
  assert.equal(a.cancel(), false, 'idle: Esc is not consumed');
  a.start(0);
  assert.equal(a.press(100), true);
  assert.equal(a.press(200), false, 'the second press sends nothing');
  assert.equal(a.state, 'sent');
  assert.equal(a.cancel(), false, 'sent: not consumed');
  assert.equal(a.tick(TIMING.REQUEUE + 1), false, 'the countdown does not send again');

  const b = createRequeue({ auto: true });
  b.start(0);
  assert.equal(b.cancel(), true, 'counting: Esc cancels and is consumed');
  assert.equal(b.state, 'cancelled');
  assert.equal(b.cancel(), false, 'once');
  assert.equal(b.tick(TIMING.REQUEUE), false, 'nothing at 0');
  assert.equal(b.left(TIMING.REQUEUE / 2), 0);
  assert.equal(b.press(TIMING.REQUEUE + 10), true, 'a press after cancel still sends');
  assert.equal(b.press(TIMING.REQUEUE + 20), false);

  const c = createRequeue({ auto: false });
  c.start(0);
  assert.equal(c.state, 'idle', 'a private room never counts');
  assert.equal(c.tick(TIMING.REQUEUE * 2), false);
  assert.equal(c.cancel(), false);
  assert.equal(c.press(5), true);
  assert.equal(c.press(6), false);
});

test('PLAY AGAIN runs ads only for a press and starts the refusal window after a long ad', async () => {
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

  send(false); // automatic requeue
  assert.equal(adCalls, 0);
  assert.equal(submitCalls, 1);

  send(true); // user press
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

test('againWords (L1): after a Cancel the label says what a press does: PLAY AGAIN like everyone while the room is on the end screen, JOIN MATCH once it plays a match this player sits out', () => {
  const w = { label: '', sub: '' };
  const words = (role, state, { ready = false, refused = false, left = 0, sittingOut = false } = {}) => {
    againWords(w, role, state, ready, refused, left, sittingOut);
    return [w.label, w.sub];
  };
  const everyone = words('public', 'idle');
  assert.deepEqual(everyone, ['Play again', 'Same room, next map']);
  // Cancelled on the end screen: a press is a PLAY AGAIN (it moves the whole public room on).
  const [label, sub] = words('public', 'cancelled');
  assert.equal(label, everyone[0], 'the same label as everyone else');
  assert.notEqual(label, 'Join next match');
  assert.match(sub, /sit the next one out/, 'and the sub-line says the Cancel stands until then');
  // The room moved on without them: a press seats them in that match.
  assert.equal(words('public', 'cancelled', { sittingOut: true })[0], 'Join match');
  assert.equal(words('public', 'idle', { sittingOut: true })[0], 'Join match');
  assert.deepEqual(words('public', 'sent', { sittingOut: true }), ['Joining', 'The next match is loading'], 'sent: joining');
  // The other states keep their words.
  assert.deepEqual(words('public', 'counting', { left: 4200 }), ['Play again', 'Next match in 5']);
  assert.deepEqual(words('host', 'sent'), ['Starting', 'The next match is loading']);
  assert.deepEqual(words('host', 'idle', { refused: true }), ['Play again', "Couldn't start. Try again."]);
  assert.deepEqual(words('host', 'idle'), ['Play again', 'Start the next match']);
  assert.deepEqual(words('member', 'idle'), ['Ready up', 'Tell the host you are in']);
  assert.deepEqual(words('member', 'idle', { ready: true }), ['Ready', 'Ready, waiting for the host']);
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
  assert.equal(gate.allow({ key: 'Escape', code: 'Escape' }, 9000, move), false, 'Esc cancels the countdown instead');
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

test('sequence clock (I3): under reduced motion the first frame is the end and the PLAY AGAIN countdown starts then, at the full REQUEUE; a late frame starts it at the sequence end; a second start does not move it', () => {
  const tl = buildTimeline(makeProgress());
  const seqStart = 5000;
  const first = sequenceFrame(tl, seqStart, seqStart + 16, true);
  assert.equal(first.t, tl.total, 'reduced motion: the final state at once');
  assert.equal(first.countFrom, seqStart + 16, 'the countdown starts now, not when the skipped sequence would have ended');
  const r = createRequeue({ auto: true });
  r.start(first.countFrom);
  assert.equal(r.left(seqStart + 16), TIMING.REQUEUE, 'Next match in 8, a full bar');
  r.start(seqStart + tl.total);
  assert.equal(r.left(seqStart + 16), TIMING.REQUEUE, 'the next frame (finished again) does not move it');
  assert.equal(sequenceFrame(tl, seqStart, seqStart + tl.total + 40, false).countFrom, seqStart + tl.total, 'a frame after the end: from the end');
  assert.equal(sequenceFrame(tl, seqStart, seqStart + 100, false).countFrom, -1, 'still playing: no countdown');
  assert.equal(sequenceFrame(tl, seqStart, seqStart + 100, false).t, 100);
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
