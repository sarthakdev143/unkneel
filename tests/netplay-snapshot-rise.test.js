// The snapshot diet end to end, in a RISE match on the real server (CONTRACT 4.5, 6.4): every frame a
// client rebuilds from its deltas is the server's own world at the moment that frame was sent. Self
// is the server's PlayerState bit for bit (downed and the slot included); every other player's row
// carries exactly the server's flags (DOWNED, ALIVE ...), held weapon and health, with its position
// and angles to the wire's centimetre and milliradian; the events are the server's, once; the
// scores travel when fresh. And all of that through a link that loses and reorders frames and whose
// acks come late or not at all, a second link whose acks are a second late, a socket that drops
// while its player is on its knees and a reconnect on a fresh socket, a weapon switch, drops,
// rises and finishes.
import { test, before } from 'node:test';
import assert from 'node:assert/strict';
import { createHarness } from '../server/testkit.js';
import { applyDamage } from '../server/combat.js';
import { initMaps } from '../shared/maps/index.js';
import * as bots from '../server/bots/index.js';
import {
  decode, decodeSnapshot, createSnapshotReader, packPlayerState, packPublicFromState, packProjectile, packSmoke, packScoreRow, packEvent,
  HOT, S2C, SNAPSHOT_HISTORY,
} from '../shared/protocol.js';
import { playerFlags, playerStatesEqual, clonePlayerState, heldWeaponId } from '../shared/playerState.js';
import { heldWeaponWireIndex, KNIFE_WIRE_INDEX } from '../shared/weapons.js';
import { PHASE, PFLAG, ZONE, BUTTON, PREROUND_MS, SPAWN_PROTECTION, RISE, TICK_RATE, KNIFE_SLOT } from '../shared/constants.js';
import { mulberry32, wrapAngle } from '../shared/math.js';

before(async () => {
  await initMaps({ build: true });
});

const LIVE_AFTER = PREROUND_MS / 1000 + SPAWN_PROTECTION + 0.3;
const sec = (s) => Math.round(s * TICK_RATE);

const isSnapshotFrame = (f) => typeof f !== 'string' && f[0] === HOT.SNAPSHOT;
/** Frame number and baseline distance of a binary frame (its first two varints after the code). */
function frameHead(f) {
  let pos = 1;
  const uv = () => {
    let out = 0;
    let scale = 1;
    for (;;) {
      const b = f[pos++];
      out += (b & 0x7f) * scale;
      if (b < 0x80) return out;
      scale *= 128;
    }
  };
  const seq = uv();
  return { seq, back: uv() };
}

/**
 * The server's world for `recipient` right now, as it sends the frame: its own full state, every other
 * player as the server holds them, the events, the scores when this snapshot refreshed them, and the
 * full JSON frame of protocol 16 through decodeSnapshot (what a client decoded before the diet).
 */
function truthOf(match, recipient) {
  const time = match.time;
  const others = [];
  const rows = [];
  for (const p of match.order) {
    if (!p.hasEntity || p === recipient) continue;
    const s = p.state;
    const firing = time < p.firingUntil;
    others.push({
      id: p.id, flags: playerFlags(s, firing), alive: s.alive, downed: s.downed, weapon: heldWeaponWireIndex(heldWeaponId(s)), health: Math.ceil(s.health),
      x: s.x, y: s.y, z: s.z, yaw: s.yaw, pitch: s.pitch, lean: s.lean,
    });
    rows.push(packPublicFromState(s, playerFlags(s, firing)));
  }
  const fresh = match.lastScoresTick === match.tick && match.order.length > 0;
  const self = recipient.hasEntity ? clonePlayerState(recipient.state) : null;
  const timeLeft = match.phaseEndsAt > 0 ? Math.max(0, Math.round(match.phaseEndsAt - time)) : 0;
  const projectiles = match.projectiles.map((p) => packProjectile({ id: p.id, kind: p.kindIndex, x: p.x, y: p.y, z: p.z, owner: p.owner }));
  const arr = [HOT.SNAPSHOT, match.tick, Math.round(time), self ? self.lastSeq : 0, match.phase, timeLeft, match.teamScores[0], match.teamScores[1], match.round,
    self ? packPlayerState(self) : 0, rows, projectiles, match.smokes.map(packSmoke), match.events.map((ev) => packEvent(ev, match.tick)),
    fresh ? match.order.map((p) => packScoreRow(p.score)) : 0];
  return {
    tick: match.tick, time: Math.round(time), phase: match.phase, teamScores: [...match.teamScores], self, others,
    events: match.events.map((ev) => ({ ...ev })),
    scores: fresh ? match.order.map((p) => ({ ...p.score })) : null,
    oracle: decodeSnapshot(JSON.parse(JSON.stringify(arr))),
  };
}

const near = (a, b, step) => Math.abs(a - b) <= step / 2 + 1e-9;
const nearAngle = (a, b) => Math.abs(wrapAngle(a - b)) <= 0.0005 + 1e-9;

/** What the client rebuilt is the server's world (`truth`): every field, the way the wire carries it. */
function assertWorld(snap, truth, label) {
  assert.deepEqual(snap, truth.oracle, `${label}: the full frame of protocol 16`);
  assert.equal(snap.tick, truth.tick, `${label}: tick`);
  assert.equal(snap.time, truth.time, `${label}: time`);
  assert.equal(snap.phase, truth.phase, `${label}: phase`);
  assert.deepEqual(snap.teamScores, truth.teamScores, `${label}: team scores`);
  if (truth.self) {
    assert.ok(snap.self && playerStatesEqual(snap.self, truth.self), `${label}: self is the server's PlayerState, bit for bit`);
    assert.equal(snap.self.downed, truth.self.downed, `${label}: self on its knees or not`);
    assert.equal(snap.self.slot, truth.self.slot, `${label}: the slot in the hands`);
    assert.equal(snap.ack, truth.self.lastSeq, `${label}: the cmd acknowledged`);
  } else {
    assert.equal(snap.self, null, `${label}: no body, no self`);
  }
  assert.deepEqual(snap.players.map((r) => r.id), truth.others.map((o) => o.id), `${label}: the same people, in the server's order`);
  snap.players.forEach((r, i) => {
    const o = truth.others[i];
    const who = `${label}, player ${o.id}`;
    assert.equal(r.flags, o.flags, `${who}: flags`);
    assert.equal((r.flags & PFLAG.DOWNED) !== 0, o.downed, `${who}: DOWNED is the server's downed`);
    assert.equal((r.flags & PFLAG.ALIVE) !== 0, o.alive, `${who}: ALIVE`);
    assert.equal(r.weapon, o.weapon, `${who}: the weapon in the hands`);
    assert.equal(r.health, o.health, `${who}: health`);
    assert.ok(near(r.x, o.x, 0.01) && near(r.y, o.y, 0.01) && near(r.z, o.z, 0.01), `${who}: position to the centimetre`);
    assert.ok(nearAngle(r.yaw, o.yaw) && nearAngle(r.pitch, o.pitch), `${who}: angles to the milliradian`);
    assert.ok(near(r.lean, o.lean, 0.01), `${who}: lean`);
  });
  assert.deepEqual(snap.events.map((e) => e.type), truth.events.map((e) => e.type), `${label}: the server's events, in order`);
  snap.events.forEach((e, i) => {
    const t = truth.events[i];
    assert.equal(e.tick, t.tick, `${label}: event ${t.type} keeps its tick`);
    if (t.type === 'down') assert.deepEqual([e.id, e.by, e.ms], [t.id, t.by, t.ms], `${label}: down`);
    if (t.type === 'finish') assert.deepEqual([e.id, e.by, e.bleed], [t.id, t.by, t.bleed], `${label}: finish`);
    if (t.type === 'rise') assert.deepEqual([e.id, e.by, e.hp], [t.id, t.by, t.hp], `${label}: rise`);
  });
  if (truth.scores) {
    const keys = ['id', 'kills', 'deaths', 'assists', 'score', 'ping', 'streak'];
    assert.deepEqual(snap.scores, truth.scores.map((r) => Object.fromEntries(keys.map((k) => [k, k === 'ping' ? Math.round(r.ping) : r[k]]))), `${label}: scores`);
  } else {
    assert.equal(snap.scores, null, `${label}: no scores between fresh ones`);
  }
}

/**
 * One client's end of a socket: the server's frames reach its reader after `delay()` ticks (or never:
 * `drop`), out of order when delays differ; its acks reach the server `ackLag` ticks later, a share
 * `ackLoss` never. Every frame the server sends is recorded with the server's world at that moment.
 */
function createLink(h, client, { rng, drop = 0, maxDelay = 0, ackLag = 0, ackLoss = 0 }) {
  const conn = client.conn;
  const truths = new Map();
  const send = conn.send;
  conn.send = (data) => {
    if (isSnapshotFrame(data)) truths.set(conn.snapSeq, truthOf(h.match, h.match.players.get(conn.playerId)));
    send.call(conn, data);
  };
  assert.equal(conn.frames.filter(isSnapshotFrame).length, 0, 'watched from the first frame');
  const reader = createSnapshotReader();
  const down = [];
  const up = [];
  let serverAck = 0;
  let cursor = 0;
  let newest = 0;
  const link = {
    reader, truths, open: true, stale: null,
    stats: { sent: 0, lost: 0, rebuilt: 0, deltas: 0, whole: 0, reordered: 0, firstWhole: null },
    /** The rebuilt frames, in arrival order: { seq, back, snap }. */
    got: [],
    /** Acks that have reached the server: what the next input carries (`stale` overrides it). */
    ack: () => (link.stale !== null ? link.stale : serverAck),
    beforeTick(t) {
      while (up.length && up[0].at <= t) serverAck = up.shift().ack;
    },
    afterTick(t) {
      if (!link.open) return;
      for (; cursor < conn.frames.length; cursor++) {
        const f = conn.frames[cursor];
        if (!isSnapshotFrame(f)) continue;
        link.stats.sent++;
        if (rng() < drop) {
          link.stats.lost++;
          continue;
        }
        down.push({ at: t + Math.floor(rng() * (maxDelay + 1)), f });
      }
      down.sort((x, y) => x.at - y.at);
      while (down.length && down[0].at <= t) {
        const { f } = down.shift();
        const { seq, back } = frameHead(f);
        const msg = decode(f, reader);
        assert.ok(msg, `${client.name}: frame ${seq} rebuilds (its baseline ${seq - back} was acknowledged, so it is here)`);
        assertWorld(msg.snap, truths.get(seq), `${client.name}, frame ${seq} (tick ${msg.snap.tick}, against ${back ? seq - back : 'nothing'})`);
        if (link.stats.firstWhole === null) link.stats.firstWhole = back === 0;
        if (seq < newest) link.stats.reordered++;
        newest = Math.max(newest, seq);
        link.stats.rebuilt++;
        if (back > 0) link.stats.deltas++;
        else link.stats.whole++;
        link.got.push({ seq, back, snap: msg.snap });
      }
      if (rng() >= ackLoss) up.push({ at: t + ackLag, ack: reader.ack() });
    },
  };
  client.ackFrom = link.ack;
  return link;
}

test('RISE through lossy, reordering, late-acking links and a reconnect: every frame rebuilt is the server\'s world', () => {
  const h = createHarness({ humans: 2, bots, settings: { mode: 'rise', mapId: 'drydock', botCount: 6, timeLimit: 10, scoreLimit: 9 }, seed: 1717 });
  const [a, b] = h.clients;
  const aId = a.id;
  const match = h.match;
  const rng = mulberry32(2026);
  // A: 8% of frames lost, up to 4 ticks late and so out of order, acks 12 ticks late (a 200 ms round
  // trip) and a third of them lost. B: nothing lost, every ack a second late (baselines ~30 frames back).
  const links = new Map([[a, createLink(h, a, { rng, drop: 0.08, maxDelay: 4, ackLag: 12, ackLoss: 0.33 })], [b, createLink(h, b, { rng, ackLag: sec(1) })]]);
  // Every tick through the links from the very first frame (the pre-round too).
  let t = 0;
  const step = () => {
    for (const l of links.values()) l.beforeTick(t);
    h.tick();
    for (const l of links.values()) l.afterTick(t);
    t++;
  };
  while (t < sec(LIVE_AFTER)) step();
  assert.equal(match.phase, PHASE.LIVE);
  assert.equal(match.mode.id, 'rise');

  const P = (c) => h.player(c);
  const enemyOf = (p) => match.order.find((q) => q.hasEntity && q.state.alive && !q.state.downed && q.state.team !== p.state.team);
  const hurt = (victim, attacker, amount, cause, zone) => {
    victim.state.spawnProt = 0;
    const s = attacker.state;
    applyDamage(match, victim, attacker.id, amount, cause, zone, victim.state.x, victim.state.y + 1, victim.state.z, s.x, s.y + 1.6, s.z);
  };
  /** Drop `p` to its knees (lethal body damage from an enemy). */
  const drop = (p) => {
    const by = enemyOf(p);
    if (!by || !p.state.alive || p.state.downed) return false;
    hurt(p, by, p.state.health + 10, 'kr7', ZONE.TORSO);
    return p.state.downed;
  };
  let a2 = null;
  let link2 = null;
  let oldAck = 0;
  // The script: what happens when (each step retried every tick until it can happen).
  const script = [
    { at: sec(1), name: 'A switches to its sidearm', run: () => ((a.slot = 1), true) },
    { at: sec(2.5), name: 'A draws the knife', run: () => ((a.slot = KNIFE_SLOT), true) },
    { at: sec(4), name: 'A back to its primary', run: () => ((a.slot = 0), true) },
    { at: sec(5), name: 'A dropped', run: () => drop(P(a)) },
    {
      at: sec(5 + RISE.GRACE + 0.2), name: 'A, on its knees, drops an enemy: A rises', run: () => {
        const pa = P(a);
        const victim = enemyOf(pa);
        if (!pa.state.downed || !victim) return false;
        hurt(victim, pa, victim.state.health + 10, 'p9', ZONE.TORSO);
        return !pa.state.downed && pa.state.alive;
      },
    },
    { at: sec(9), name: 'B dropped', run: () => drop(P(b)) },
    {
      at: sec(9 + RISE.GRACE + 0.2), name: 'B finished with a headshot', run: () => {
        const pb = P(b);
        const by = enemyOf(pb);
        if (!pb.state.downed || !by) return false;
        hurt(pb, by, 5, 'kr7', ZONE.HEAD);
        return !pb.state.alive;
      },
    },
    { at: sec(13), name: 'A dropped again', run: () => drop(P(a)) },
    {
      at: sec(13.5), name: 'A\'s socket drops while A is on its knees: A bleeds out on the spot', run: () => {
        if (!P(a).state.downed) return false;
        oldAck = links.get(a).reader.ack();
        links.get(a).open = false;
        a.sending = false;
        h.manager.leave(a.conn);
        return true;
      },
    },
    {
      at: sec(14), name: 'A reconnects on a fresh socket (its first inputs carry the old socket\'s ack)', run: () => {
        a2 = h.join('Alpha One');
        link2 = createLink(h, a2, { rng, drop: 0.08, maxDelay: 4, ackLag: 12, ackLoss: 0.33 });
        link2.stale = oldAck;
        links.set(a2, link2);
        return true;
      },
    },
    { at: sec(15), name: 'the stale ack is gone: A acks what it rebuilt', run: () => ((link2.stale = null), true) },
    { at: sec(16), name: 'A2 switches to its sidearm', run: () => ((a2.slot = 1), true) },
    { at: sec(17.5), name: 'A2 back to its primary', run: () => ((a2.slot = 0), true) },
  ];
  const done = [];
  const live = t;
  for (let at = 0; at < sec(20); at++) {
    // Two humans that run, turn, crouch and shoot (fire only now and then: the script keeps its people alive).
    for (const c of [a, b, a2]) {
      if (c && at % 20 === 0) {
        c.buttons = (rng() < 0.7 ? BUTTON.FORWARD : 0) | (rng() < 0.15 ? BUTTON.FIRE : 0) | (rng() < 0.2 ? BUTTON.CROUCH : 0) | (rng() < 0.3 ? BUTTON.SPRINT : 0);
        c.yaw = (rng() - 0.5) * 6;
        c.pitch = Math.round((rng() - 0.5) * 50) / 100;
      }
    }
    while (script.length && script[0].at <= at && script[0].run()) done.push(script.shift().name);
    step();
  }
  assert.equal(t - live, sec(20));
  assert.deepEqual(script.map((s) => s.name), [], `every step of the script ran (done: ${done.join('; ')})`);

  // Not vacuous: the links lost, reordered and delta'd; the match had what this test is about.
  const la = links.get(a);
  const lb = links.get(b);
  for (const [name, l] of [['A', la], ['B', lb], ['A2', link2]]) {
    assert.ok(l.stats.rebuilt > 100, `${name}: ${l.stats.rebuilt} frames rebuilt`);
    assert.equal(l.stats.firstWhole, true, `${name}: the first frame on a socket is whole`);
    assert.ok(l.stats.deltas > l.stats.rebuilt * 0.8, `${name}: ${l.stats.deltas} of ${l.stats.rebuilt} were deltas`);
  }
  assert.ok(la.stats.lost > 5 && la.stats.reordered > 5, `A's link lost ${la.stats.lost} and reordered ${la.stats.reordered}`);
  const deepest = Math.max(...lb.got.map((g) => g.back));
  assert.ok(deepest >= SNAPSHOT_HISTORY - 4, `B's baselines reach ${deepest} frames back`);
  // The reconnect: fresh frame numbers; while its input named the old socket's frame, only whole frames.
  assert.ok(oldAck > 100, `the old socket had acknowledged frame ${oldAck}`);
  const staleUntil = link2.got.findIndex((g) => g.back > 0);
  assert.ok(staleUntil > 10 && link2.got.slice(0, staleUntil).every((g) => g.back === 0), `whole frames while the ack was stale (${staleUntil})`);

  const all = (l) => l.got.map((g) => g.snap);
  const events = (l) => all(l).flatMap((s) => s.events);
  const a2Id = a2.id;
  // A's own view: the slot it switched to, its knees, its rise.
  const aSelf = all(la).filter((s) => s.self).map((s) => s.self);
  assert.deepEqual([...new Set(aSelf.map((s) => s.slot))].sort(), [0, 1, KNIFE_SLOT], 'A held its primary, its sidearm and its knife');
  assert.ok(aSelf.some((s) => s.downed && s.slot === 1), 'A on its knees with the sidearm (self.downed)');
  const roseAt = aSelf.findIndex((s, i) => i > 0 && aSelf[i - 1].downed && !s.downed && s.alive);
  assert.ok(roseAt > 0 && aSelf[roseAt].health >= RISE.RISE_HEALTH, 'A rose: off its knees, alive, at the rise health or above');
  // Events ride in frames A's link may lose; B's link loses nothing, so it saw every one.
  assert.ok(events(lb).some((e) => e.type === 'rise' && e.id === aId), 'B saw A rise');
  assert.ok(events(lb).some((e) => e.type === 'down' && e.id === aId && e.ms === Math.round(RISE.BLEED_OUT * 1000)), 'B saw A drop, with its bleed-out time');
  assert.ok(['down', 'rise', 'finish'].every((type) => [...events(la), ...events(link2)].some((e) => e.type === type)), "A's lossy links carried drops, rises and finishes too");
  // Others' views: DOWNED in the rows, the knife in A's hands, the finish by hand and the bleed-out at the drop.
  assert.ok(all(la).some((s) => s.players.some((r) => r.id === b.id && r.flags & PFLAG.DOWNED)), 'A saw B on its knees (PFLAG.DOWNED)');
  assert.ok(all(lb).some((s) => s.players.some((r) => r.id === aId && r.flags & PFLAG.DOWNED)), 'B saw A on its knees');
  assert.ok(all(lb).some((s) => s.players.some((r) => r.id === aId && r.weapon === KNIFE_WIRE_INDEX)), 'B saw the knife in A\'s hands');
  assert.ok(events(lb).some((e) => e.type === 'finish' && e.id === b.id && !e.bleed), 'B finished by hand');
  assert.ok(events(lb).some((e) => e.type === 'finish' && e.id === aId && e.bleed), 'A bled out when its socket dropped');
  assert.ok(all(lb).some((s) => s.players.some((r) => r.id === a2Id)) && !all(lb).at(-1).players.some((r) => r.id === aId), 'B saw A leave and come back');
  assert.deepEqual([...new Set(all(link2).filter((s) => s.self).map((s) => s.self.slot))].sort(), [0, 1], 'A2 switched weapons');
  const drops = events(lb).filter((e) => e.type === 'down').length;
  const rises = events(lb).filter((e) => e.type === 'rise').length;
  assert.ok(drops >= 3 && rises >= 1, `B saw ${drops} drops and ${rises} rises`);
});
