// The binary snapshot (CONTRACT 4.5): a frame per recipient, a delta against the newest frame that
// recipient acknowledged. What a client reconstructs must be exactly what the full JSON frame of
// protocol 16 decoded to (the oracle here): self bit for bit, everybody else in cm / mrad, events
// once, scores when fresh. Loss, reordering and late or bogus acks may cost bytes, never correctness.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ByteWriter, ByteReader } from '../shared/wire.js';
import {
  HOT, S2C, decode, decodeSnapshot, encodeSnapshot, encodeInput, createSnapshotReader, writeSnapshot, encodeEvents,
  packPlayerState, packPublicPlayer, packProjectile, packSmoke, packScoreRow, packEvent, packBombInfo, SNAPSHOT_HISTORY, SNAPSHOT_KEEP,
  PUBLIC_ROW, PROJECTILE_ROW, SMOKE_ROW, SCORE_ROW, EVENT_TYPES,
} from '../shared/protocol.js';
import { PHASE, PFLAG, SNAPSHOT_EVERY, MAX_CMDS_PER_MESSAGE } from '../shared/constants.js';
import { PLAYER_STATE_FIELDS, createPlayerState } from '../shared/playerState.js';
import { WEAPON_IDS } from '../shared/weapons.js';
import { mulberry32 } from '../shared/math.js';

// ------------------------------------------------------------- byte codec ---
test('varints round trip from 0 to 2^53 - 1, signed ones too; a truncated read throws', () => {
  const values = [0, 1, 63, 64, 127, 128, 255, 16383, 16384, 2 ** 31 - 1, 2 ** 31, 2 ** 32 + 5, 2 ** 48 + 3, 2 ** 53 - 1];
  const w = new ByteWriter(4);
  for (const v of values) w.uv(v);
  const signed = values.filter((v) => v < 2 ** 52); // zigzag doubles them
  for (const v of signed) w.sv(v), w.sv(-v);
  const r = new ByteReader(w.toBytes());
  for (const v of values) assert.equal(r.uv(), v, `uv ${v}`);
  for (const v of signed) {
    assert.equal(r.sv(), v, `sv ${v}`);
    assert.ok(Object.is(r.sv(), -v === 0 ? 0 : -v), `sv ${-v}`);
  }
  assert.equal(r.pos, w.len, 'everything read');
  assert.throws(() => r.u8(), RangeError);
  w.reset();
  w.uv(2 ** 40);
  assert.throws(() => new ByteReader(w.toBytes().subarray(0, 2)).uv(), RangeError);
  assert.equal(new ByteWriter(1).len, 0);
});

test('num() is exact for every double (integers, cents, 5-decimal angles, raw floats); -0 travels as 0, as in JSON', () => {
  const rng = mulberry32(77);
  const values = [0, -0, 1, -1, 15, 16, -17, 2 ** 31, -(2 ** 31) - 5, 2 ** 48, -(2 ** 48), 2 ** 48 + 1, 2 ** 53 - 1, -(2 ** 53),
    0.25, -12.34, 1.23457, -3.14159, 0.016666666666666666, Math.PI, 1e-300, 1e300, 5e-324, 1e21, NaN, Infinity, -Infinity];
  for (let i = 0; i < 4000; i++) {
    const k = rng();
    values.push(k < 0.25 ? (rng() - 0.5) * 1e4 : k < 0.5 ? Math.round((rng() - 0.5) * 1e7) / 100 : k < 0.75 ? Math.round((rng() - 0.5) * 7e5) / 1e5 : (rng() - 0.5) * 2 ** (Math.floor(rng() * 120) - 60));
  }
  const w = new ByteWriter();
  for (const v of values) w.num(v);
  const r = new ByteReader(w.toBytes());
  for (const v of values) {
    const back = r.num();
    assert.ok(Object.is(back, v === 0 ? 0 : v), `${v} came back as ${back}`);
  }
  // Small integers and the client's 5-decimal angles are short; everything else costs 9 bytes at most.
  const size = (v) => {
    const one = new ByteWriter();
    one.num(v);
    return one.len;
  };
  assert.equal(size(5), 1);
  assert.equal(size(-12), 1);
  assert.ok(size(1.23457) <= 4);
  assert.equal(size(0.016666666666666666), 9);
});

// --------------------------------------------------------------- the oracle ---
/** The protocol 16 frame of a Snapshot, as JSON, decoded the way protocol 16 did: the reference. */
function oracle(s) {
  const arr = [HOT.SNAPSHOT, s.tick, Math.round(s.time), s.ack, s.phase, Math.round(s.timeLeft), s.teamScores[0], s.teamScores[1], s.round || 0,
    s.self ? packPlayerState(s.self) : 0, s.players.map(packPublicPlayer), s.projectiles.map(packProjectile), s.smokes.map(packSmoke),
    s.events.map((e) => packEvent(e, s.tick)), s.scores ? s.scores.map(packScoreRow) : 0, s.bomb ? packBombInfo(s.bomb) : 0];
  return decodeSnapshot(JSON.parse(JSON.stringify(arr)));
}

function randomSelf(rng, id) {
  const s = createPlayerState(id);
  for (const [name, kind] of PLAYER_STATE_FIELDS) {
    if (name === 'id') continue;
    if (kind === 'n') s[name] = rng() < 0.3 ? 0 : rng() < 0.5 ? Math.round(rng() * 100) : (rng() - 0.5) * 200;
    else if (kind === 'b') s[name] = rng() > 0.5;
    else if (kind === 'n2') s[name] = [Math.floor(rng() * 100), Math.floor(rng() * 300)];
    else if (kind === 'w2') s[name] = [WEAPON_IDS[Math.floor(rng() * 6)], WEAPON_IDS[6 + Math.floor(rng() * 2)]];
    else if (kind === 'e') s[name] = rng() > 0.5 ? 'flash' : 'smoke';
  }
  return s;
}

const EVENT_SAMPLES = [
  { type: 'fire', id: 3, w: 2, seq: 812, ox: 1.234, oy: 1.62, oz: -7.891, ends: [10.12, 1.5, -3.3, 1, 11.9, 1.4, -3.1, 2] },
  { type: 'hit', victim: 5, attacker: 3, dmg: 31, zone: 1, x: 2.5, y: 1.4, z: -1.25, hp: 69, fatal: false, cause: 4, sx: 1.1, sy: 1.62, sz: 0.4, absorbed: false, nominal: 31 },
  { type: 'kill', killer: 3, victim: 5, cause: 4, headshot: true, assists: [5, 6], dist: 23.47, medals: 9, streak: 3, score: 175, killerHp: 64, x: 2, y: 0, z: -1, dx: 0.71, dz: -0.71, lag: 120 },
  { type: 'spawn', id: 9, x: -12.5, y: 0, z: 30.25, yaw: 1.5708, w0: 0, w1: 6, tac: 1 },
  { type: 'throw', id: 3, kind: 0, projId: 17, x: 1, y: 1.6, z: 2, vx: 3.21, vy: 4.5, vz: -2.75, fuse: 2.2 },
  { type: 'explode', kind: 0, x: 4, y: 0.2, z: -6, owner: 3, projId: 17 },
  { type: 'melee', id: 3, hit: 1, x: 2.2, y: 1.3, z: -0.5, surface: 0, victim: 5, kill: true, kind: 1 },
  { type: 'reload', id: 3, w: 2, empty: true, shells: 0 },
  { type: 'announce', code: 2, team: 0, id: 0 },
  { type: 'streak', id: 3, count: 3, team: 1, sweepUntil: 123456 },
  { type: 'bounce', projId: 17, kind: 0, x: 2.5, y: 0.06, z: 3.5, speed: 6.3, surface: 2 },
  { type: 'rung', id: 3, rung: 4, up: true },
  { type: 'ammo', id: 7, x: 1.25, y: 0.12, z: -3.5 },
  { type: 'ammotake', id: 7, by: 3, slot: 0, rounds: 30 },
  { type: 'ammoend', id: 8 },
  // MOST WANTED (6.4 "Bounty"): a holder's bounty ended by an elimination, a successor taking it.
  { type: 'bounty', id: 4, prev: 3, by: 6, score: 150 },
  // The props that burn (6.4b): the prop that went up, where, and who set it off.
  { type: 'propblown', prop: 12, x: 1.5, y: 0.8, z: -3.25, by: 3 },
  // The bomb (Demolition, 6.10): the carrier, the drop, the pickup, the plant, the clock, the defuse, the blast.
  { type: 'bombcarry', by: 3 },
  { type: 'bombdrop', x: 1.25, y: 0.12, z: -3.5 },
  { type: 'bombpickup', by: 5 },
  { type: 'bombplant', by: 3 },
  { type: 'bombplanted', by: 3, x: 2.5, y: 0.12, z: -1.25, endsAt: 260000 },
  { type: 'bombdefuse', by: 7 },
  { type: 'bombdefused', by: 7 },
  { type: 'bombexplode', x: 2.5, y: 0.12, z: -1.25 },
  // Stronghold's rotating hill (6.11, protocol 33) and teammate revive (6.4, protocol 34).
  { type: 'sitechange', site: 1, next: 2, warn: true, rotatesAt: 260000 },
  { type: 'down', id: 5, by: 3, bleedEndsAt: 260000 },
  { type: 'revived', id: 5, by: 3 },
];

/**
 * A world that keeps changing the way a match does: players join, leave, move, die and respawn, the
 * recipient loads (no self) and then plays, grenades fly, smoke pops, scores move. One Snapshot per call.
 */
function createWorld(seed) {
  const rng = mulberry32(seed);
  const people = new Map();
  let nextId = 2;
  let tick = 600;
  let time = 120000.25;
  let self = null;
  let selfLoadsAt = 4;
  let frame = 0;
  const projectiles = [];
  let smokes = [];
  let scores = [{ id: 1, kills: 0, deaths: 0, assists: 0, score: 0, ping: 30, streak: 0 }];
  let lastFresh = -99;
  const add = () => {
    const id = nextId++;
    people.set(id, { id, flags: PFLAG.ALIVE | PFLAG.ON_GROUND, x: (rng() - 0.5) * 80, y: rng() < 0.8 ? 0 : rng() * 6, z: (rng() - 0.5) * 80, yaw: (rng() - 0.5) * 6.28, pitch: (rng() - 0.5), weapon: Math.floor(rng() * 9), health: 100, lean: 0, vx: (rng() - 0.5) * 12, vz: (rng() - 0.5) * 12 });
    scores.push({ id, kills: 0, deaths: 0, assists: 0, score: 0, ping: Math.round(rng() * 200), streak: 0 });
  };
  for (let i = 0; i < 8; i++) add();
  return function next() {
    frame++;
    tick += SNAPSHOT_EVERY;
    time += 33.333333333333336;
    if (frame === selfLoadsAt) self = randomSelf(rng, 1);
    if (self && rng() < 0.01) self = null; // the server forgot it (never happens; still a legal frame)
    if (!self && frame > selfLoadsAt && rng() < 0.2) self = randomSelf(rng, 1);
    if (self) {
      // A few fields change per snapshot, like a moving player's.
      for (let k = 0; k < 7; k++) {
        const [name, kind] = PLAYER_STATE_FIELDS[1 + Math.floor(rng() * (PLAYER_STATE_FIELDS.length - 1))];
        if (kind === 'n') self[name] = rng() < 0.5 ? self[name] + 1 / 60 : Math.round(rng() * 1e5) / 1e5;
        else if (kind === 'b') self[name] = !self[name];
      }
      self.lastSeq += 2;
      if (rng() < 0.05) self.vx = -0;
    }
    for (const p of people.values()) {
      if (rng() < 0.85) {
        p.x += p.vx / 30;
        p.z += p.vz / 30;
        p.yaw = ((p.yaw + 3.14159 + (rng() - 0.5) * 0.4) % 6.28318) - 3.14159;
      }
      if (rng() < 0.1) p.pitch = (rng() - 0.5) * 1.4;
      if (rng() < 0.05) p.flags ^= PFLAG.CROUCHED;
      if (p.flags & PFLAG.ALIVE && rng() < 0.03) p.flags ^= PFLAG.CROUCHED;
      if (rng() < 0.02) p.weapon = Math.floor(rng() * 9);
      if (rng() < 0.01) p.health = 0, p.flags = 0;
      else if (!p.flags && rng() < 0.1) p.health = 100, p.flags = PFLAG.ALIVE, p.x = (rng() - 0.5) * 80;
      if (rng() < 0.04) p.lean = Math.round((rng() - 0.5) * 200) / 100;
    }
    if (rng() < 0.03 && people.size > 1) {
      const gone = [...people.keys()][Math.floor(rng() * people.size)];
      people.delete(gone);
      scores = scores.filter((r) => r.id !== gone);
    }
    if (rng() < 0.03 && people.size < 11) add();
    if (rng() < 0.05) projectiles.push({ id: 1000 + frame, kind: Math.floor(rng() * 3), x: rng() * 10, y: 1.5, z: rng() * 10, owner: 2 });
    for (const pr of projectiles) pr.x += 0.3, pr.y -= 0.05;
    if (projectiles.length && rng() < 0.08) projectiles.shift();
    if (rng() < 0.02) smokes = [...smokes, { id: 500 + frame, x: rng() * 20, y: 0.1, z: rng() * 20, radius: 5, until: time + 15000 }];
    if (smokes.length && rng() < 0.02) smokes = smokes.slice(1);
    let fresh = frame - lastFresh >= 30;
    if (rng() < 0.05) {
      const row = scores[Math.floor(rng() * scores.length)];
      row.kills++;
      row.score += 100;
      fresh = true;
    }
    if (fresh) lastFresh = frame;
    const events = [];
    if (rng() < 0.3) for (let k = Math.floor(rng() * 4); k >= 0; k--) events.push({ ...EVENT_SAMPLES[Math.floor(rng() * EVENT_SAMPLES.length)], tick: tick - Math.floor(rng() * SNAPSHOT_EVERY) });
    const mine = [...people.values()].map((p) => ({ id: p.id, flags: p.flags, x: p.x, y: p.y, z: p.z, yaw: p.yaw, pitch: p.pitch, weapon: p.weapon, health: p.health, lean: p.lean }));
    return {
      tick, time, ack: self ? self.lastSeq : 0, phase: frame < 10 ? PHASE.PREROUND : PHASE.LIVE, timeLeft: Math.max(0, 600000 - frame * 33.3),
      teamScores: [Math.floor(frame / 50), Math.floor(frame / 70)],
      // The round in play (6.8): it moves, so the head's delta path is walked with it.
      round: frame < 10 ? 0 : 1 + Math.floor(frame / 50),
      self: self ? { ...self, ammo: [...self.ammo], reserve: [...self.reserve], weapons: [...self.weapons] } : null,
      players: mine, projectiles: projectiles.map((p) => ({ ...p })), smokes, events, scores: fresh ? scores.map((r) => ({ ...r })) : null,
      // Demolition's bomb (protocol 32): planted, its defuse walking up a kit defuser's time.
      bomb: { state: 'planted', carrierId: 0, x: 2.5, y: 0.12, z: -1.25, plantMs: 0, plantMaxMs: 4000, defuseMs: (frame * 33) % 3500, defuseMaxMs: 3500, defuseBy: 7, defuseKitMs: 3500, endsAt: time + 30000 },
      // What the table holds even when it does not travel as fresh.
      table: scores.map((r) => ({ ...r })),
    };
  };
}

// The server side of the stream, as server/snapshot.js keeps it: a frame state per frame sent,
// a ring of SNAPSHOT_HISTORY of them, the baseline picked from the latest ack received.
function createSender() {
  const ring = new Array(SNAPSHOT_HISTORY).fill(null);
  const w = new ByteWriter();
  let seq = 0;
  return {
    ring,
    send(s, ack) {
      seq += 1;
      const base = ack > 0 && ack < seq && ring[ack % SNAPSHOT_HISTORY]?.seq === ack ? ring[ack % SNAPSHOT_HISTORY] : null;
      const cur = {
        seq, tick: s.tick, time: Math.round(s.time), ack: s.ack, phase: s.phase, timeLeft: Math.round(s.timeLeft), scoreA: s.teamScores[0], scoreB: s.teamScores[1], round: s.round || 0,
        fresh: !!s.scores, self: s.self ? packPlayerState(s.self) : null, players: s.players.flatMap(packPublicPlayer), skip: -1,
        projectiles: s.projectiles.flatMap(packProjectile), smokes: s.smokes.flatMap(packSmoke), scores: s.table.flatMap(packScoreRow),
        bomb: s.bomb ? packBombInfo(s.bomb) : null,
      };
      w.reset();
      writeSnapshot(w, cur, base, encodeEvents(s.events, s.tick));
      ring[seq % SNAPSHOT_HISTORY] = cur;
      return { seq, bytes: w.toBytes(), base: base ? base.seq : 0 };
    },
  };
}

test('a full frame decodes to exactly what protocol 16 decoded, for every field and event type', () => {
  const rng = mulberry32(5);
  const snap = {
    tick: 1200, time: 20000.4, ack: 345, phase: PHASE.LIVE, timeLeft: 412000.6, teamScores: [12, 9], self: randomSelf(rng, 1),
    players: [
      { id: 2, flags: PFLAG.ALIVE | PFLAG.ON_GROUND, x: 1.5, y: 0, z: -3.25, yaw: 0.5, pitch: -0.1, weapon: 0, health: 99.2, lean: -0.25 },
      { id: 5, flags: 0, x: -8, y: 3.2, z: 4, yaw: 3.1, pitch: 0, weapon: 6, health: 0, lean: 0 },
      { id: 6, flags: PFLAG.ALIVE | PFLAG.ON_GROUND | PFLAG.CROUCHED, x: 2, y: 0, z: 7.5, yaw: -1.2, pitch: 0.2, weapon: 7, health: 61.5, lean: 0 },
    ],
    projectiles: [{ id: 17, kind: 0, x: 1, y: 2.5, z: 3, owner: 2 }],
    smokes: [{ id: 12, x: 4, y: 0.1, z: -6, radius: 5, until: 31000.2 }],
    events: EVENT_SAMPLES.map((e, i) => ({ ...e, tick: 1200 - (i % SNAPSHOT_EVERY) })),
    scores: [{ id: 1, kills: 3, deaths: 1, assists: 2, score: 400, ping: 23.4, streak: 2 }],
    bomb: { state: 'carried', carrierId: 5, x: 1.5, y: 0, z: -3.25, plantMs: 2000, plantMaxMs: 4000, defuseMs: 0, defuseMaxMs: 7000, defuseBy: 0, defuseKitMs: 7000, endsAt: 0 },
  };
  assert.deepEqual([...new Set(EVENT_SAMPLES.map((e) => e.type))].sort(), [...EVENT_TYPES].sort(), 'a sample of every event type on the wire');
  const frame = encodeSnapshot(snap);
  assert.ok(frame instanceof Uint8Array && frame[0] === HOT.SNAPSHOT, 'a binary frame, first byte HOT.SNAPSHOT');
  const msg = decode(frame);
  assert.equal(msg.t, S2C.SNAPSHOT);
  assert.deepEqual(msg.snap, oracle(snap));
  assert.deepEqual(decode(Buffer.from(frame)).snap, oracle(snap), 'a Node Buffer (ws) decodes the same');
  assert.deepEqual(decode(frame.slice().buffer).snap, oracle(snap), 'and an ArrayBuffer (the browser)');
  const bare = { ...snap, self: null, scores: null, events: [], players: [], projectiles: [], smokes: [] };
  assert.deepEqual(decode(encodeSnapshot(bare)).snap, oracle(bare), 'the loading form: no self, nothing else yet');
  // The JSON array form is not a snapshot any more; garbage and truncation decode to null.
  assert.equal(decode(`[${HOT.SNAPSHOT},1,2,3]`), null);
  assert.equal(decode(JSON.stringify([HOT.SNAPSHOT, 1, 2, 3, 0, 0, 0, 0, 0, [], [], [], [], 0])), null);
  for (let cut = 1; cut < frame.length; cut += 7) assert.equal(decode(frame.subarray(0, cut)), null, `cut at ${cut}`);
  assert.equal(decode(new Uint8Array([HOT.SNAPSHOT])), null);
});

test('revive rows (protocol 39): survive a full frame, absent reads empty, unknown flags are refused', () => {
  const snap = {
    tick: 900, time: 15000, ack: 1, phase: PHASE.LIVE, timeLeft: 0, teamScores: [0, 0], round: 0, self: null,
    players: [], projectiles: [], smokes: [], events: [], scores: null, bomb: null,
    revives: [{ id: 3, by: 5, bleedEndsAt: 30000, reviveBy: 2, reviveMs: 1234, blocked: false }, { id: 4, by: 0, bleedEndsAt: 31000, reviveBy: 0, reviveMs: 3500, blocked: true }],
  };
  const out = decode(encodeSnapshot(snap)).snap;
  assert.deepEqual(out.revives, snap.revives);
  const none = decode(encodeSnapshot({ ...snap, revives: [] })).snap;
  assert.deepEqual(none.revives, [], 'no block on the wire reads as nobody down');
  const contested = decode(encodeSnapshot({ ...snap, control: { holder: 0, contested: true } })).snap;
  assert.deepEqual(contested.control, { holder: 0, contested: true }, 'control rides the frame as one byte');
  const held = decode(encodeSnapshot({ ...snap, control: { holder: 2, contested: false } })).snap;
  assert.deepEqual(held.control, { holder: 2, contested: false });
  const frame = encodeSnapshot(snap);
  const mutated = Uint8Array.from(frame);
  mutated[3] |= 32; // an unknown snapshot section bit
  assert.equal(createSnapshotReader().read(mutated), null, 'unknown flags are refused, never guessed at');
});

test('deltas: through loss, reordering and late, lost, bogus or reset acks, every frame a reader decodes equals the full frame', () => {
  for (const seed of [1, 2, 3, 4]) {
    const next = createWorld(seed);
    const rng = mulberry32(seed * 101);
    const sender = createSender();
    let reader = createSnapshotReader();
    const oracles = new Map();
    const down = []; // {at, seq, bytes}
    const up = []; // {at, ack}
    let serverAck = 0;
    let decoded = 0;
    let deltas = 0;
    let fulls = 0;
    let failed = 0;
    const dropDown = seed === 1 ? 0 : 0.08;
    const dropUp = seed === 1 ? 0 : 0.3;
    const lag = [1, 3, 9, 25][seed - 1]; // frames of ack delay: loopback .. a 800 ms round trip
    for (let f = 0; f < 900; f++) {
      // Acks that have reached the server (an input message each).
      while (up.length && up[0].at <= f) serverAck = up.shift().ack;
      if (seed === 3 && f % 97 === 50) serverAck = 1e9; // an ack from the future
      if (seed === 3 && f % 89 === 30) serverAck = 0.5; // nonsense
      const s = next();
      const out = sender.send(s, serverAck);
      oracles.set(out.seq, oracle(s));
      if (out.base) deltas++;
      else fulls++;
      if (rng() >= dropDown) down.push({ at: f + Math.floor(rng() * (seed >= 3 ? 4 : 1)), seq: out.seq, bytes: out.bytes });
      down.sort((a, b) => a.at - b.at || a.seq - b.seq);
      if (seed === 4 && f === 450) reader = createSnapshotReader(); // a page reload: nothing kept
      while (down.length && down[0].at <= f) {
        const item = down.shift();
        const msg = decode(item.bytes, reader);
        if (!msg) {
          failed++;
          assert.equal(reader.ack(), 0, 'a frame that cannot be rebuilt asks for a full one');
          continue;
        }
        decoded++;
        assert.deepEqual(msg.snap, oracles.get(item.seq), `seed ${seed}: frame ${item.seq}`);
      }
      if (rng() >= dropUp) up.push({ at: f + lag, ack: reader.ack() });
    }
    assert.ok(deltas > 700, `seed ${seed}: mostly deltas (${deltas} deltas, ${fulls} full)`);
    if (seed === 4) assert.ok(failed > 0 && failed <= lag + 2, `only the frames in flight at the reset are lost (${failed})`);
    else assert.equal(failed, 0, `seed ${seed}: a baseline the reader acked is never missing`);
    assert.ok(decoded > 700, `seed ${seed}: ${decoded} decoded`);
  }
});

test('a reader keeps more frames than the server may name; a delta whose baseline it lacks is refused, not guessed', () => {
  assert.ok(SNAPSHOT_KEEP > SNAPSHOT_HISTORY, 'every baseline the server can still name is still in the reader');
  const next = createWorld(9);
  const sender = createSender();
  const reader = createSnapshotReader();
  const first = sender.send(next(), 0);
  assert.ok(decode(first.bytes, reader));
  assert.equal(reader.ack(), first.seq);
  const lost = sender.send(next(), first.seq); // never arrives
  const delta = sender.send(next(), lost.seq); // names a baseline the reader never saw
  assert.equal(delta.base, lost.seq);
  assert.equal(decode(delta.bytes, reader), null);
  assert.equal(reader.ack(), 0, 'ack 0: send a full frame');
  const full = sender.send(next(), 0);
  assert.ok(decode(full.bytes, reader));
  assert.equal(reader.ack(), full.seq);
  // A server that keeps only SNAPSHOT_HISTORY frames falls back to a full one for an ack older than that.
  const ack = full.seq;
  let last = null;
  for (let i = 0; i < SNAPSHOT_HISTORY; i++) last = sender.send(next(), ack);
  assert.equal(last.base, ack, `a baseline SNAPSHOT_HISTORY frames back is still named`);
  last = sender.send(next(), ack);
  assert.equal(last.base, 0, 'an evicted baseline is never named');
  reader.reset();
  assert.equal(reader.ack(), 0);

  // A reader's slot that now holds a later frame is not the frame a delta names.
  const s2 = createSender();
  const r2 = createSnapshotReader();
  const sent = [];
  for (let i = 0; i < SNAPSHOT_KEEP + 3; i++) {
    sent.push(s2.send(next(), 0));
    assert.ok(decode(sent.at(-1).bytes, r2));
  }
  const old = sent[2]; // its slot now holds the frame SNAPSHOT_KEEP later
  const w = new ByteWriter();
  const cur = { ...s2.ring[sent.at(-1).seq % SNAPSHOT_HISTORY], seq: sent.at(-1).seq + 1 };
  const base = { ...cur, seq: old.seq, players: [], projectiles: [], smokes: [], scores: [] };
  writeSnapshot(w, cur, base, encodeEvents([], cur.tick));
  assert.equal(decode(w.toBytes(), r2), null, 'refused: frame ' + old.seq + ' is long gone');
  assert.equal(r2.ack(), 0);
});

test('a frame that arrives very late never evicts a newer one the reader kept (and may have acknowledged)', () => {
  const next = createWorld(21);
  const sender = createSender();
  const reader = createSnapshotReader();
  const sent = [];
  for (let i = 0; i < SNAPSHOT_KEEP + 6; i++) sent.push(sender.send(next(), 0));
  // Everything arrives but frame 5, which comes after the frame SNAPSHOT_KEEP later, in the same slot.
  const late = sent[4];
  const newer = sent[4 + SNAPSHOT_KEEP];
  assert.equal(newer.seq % SNAPSHOT_KEEP, late.seq % SNAPSHOT_KEEP);
  for (const out of sent) if (out !== late) assert.ok(decode(out.bytes, reader));
  assert.equal(reader.ack(), sent.at(-1).seq);
  assert.ok(decode(late.bytes, reader), 'the late frame still rebuilds (it is whole)');
  assert.equal(reader.ack(), sent.at(-1).seq, 'the newest frame is still the one acknowledged');
  const delta = sender.send(next(), newer.seq);
  assert.equal(delta.base, newer.seq);
  assert.ok(decode(delta.bytes, reader), 'a delta against the newer frame of that slot still rebuilds');
});

test('the bytes: a moving 11-player frame against a 3-frame-old baseline is under a third of its JSON', () => {
  const next = createWorld(12);
  const sender = createSender();
  let json = 0;
  let bin = 0;
  const acks = [];
  for (let f = 0; f < 300; f++) {
    const s = next();
    const out = sender.send(s, acks.length >= 3 ? acks[acks.length - 3] : 0);
    acks.push(out.seq);
    if (f < 30) continue;
    bin += out.bytes.length;
    const arr = [HOT.SNAPSHOT, s.tick, Math.round(s.time), s.ack, s.phase, Math.round(s.timeLeft), s.teamScores[0], s.teamScores[1], s.round || 0,
      s.self ? packPlayerState(s.self) : 0, s.players.map(packPublicPlayer), s.projectiles.map(packProjectile), s.smokes.map(packSmoke),
      s.events.map((e) => packEvent(e, s.tick)), s.scores ? s.scores.map(packScoreRow) : 0, s.bomb ? packBombInfo(s.bomb) : 0];
    json += JSON.stringify(arr).length;
  }
  assert.ok(bin < json / 3, `binary deltas ${bin} B vs JSON ${json} B`);
});

test('table widths match the packers', () => {
  assert.equal(PUBLIC_ROW, packPublicPlayer({ id: 1, flags: 0, x: 0, y: 0, z: 0, yaw: 0, pitch: 0, weapon: 0, health: 0, lean: 0 }).length);
  assert.equal(PROJECTILE_ROW, packProjectile({ id: 1, kind: 0, x: 0, y: 0, z: 0, owner: 0 }).length);
  assert.equal(SMOKE_ROW, packSmoke({ id: 1, x: 0, y: 0, z: 0, radius: 0, until: 0 }).length);
  assert.equal(SCORE_ROW, packScoreRow({ id: 1, kills: 0, deaths: 0, assists: 0, score: 0, ping: 0, streak: 0 }).length);
});

test('input carries the snapshot ack: [1, ack, cmd, ...]; old callers send 0; a bad ack is a bad message', () => {
  const cmds = [{ seq: 7, buttons: 1, yaw: 0.5, pitch: 0, slot: 0, rt: 900 }, { seq: 8, buttons: 0, yaw: 0.5, pitch: 0, slot: 1, rt: 916 }];
  assert.equal(encodeInput(cmds, 2, 4411), `[${HOT.INPUT},4411,[7,1,0.5,0,0,900],[8,0,0.5,0,1,916]]`);
  assert.equal(decode(encodeInput(cmds, 2, 4411)).ack, 4411);
  assert.equal(decode(encodeInput(cmds)).ack, 0, 'no ack given: 0, a full frame');
  assert.equal(decode(encodeInput(cmds)).cmds.length, 2);
  for (const bad of [-1, 1.5, '3', null]) assert.equal(decode(`[${HOT.INPUT},${JSON.stringify(bad)},[7,1,0.5,0,0,900]]`), null, `ack ${bad}`);
  assert.deepEqual(decode(`[${HOT.INPUT},3]`), { t: 'input', cmds: [], ack: 3 }, 'an ack and no cmd is an ack-only message (DS274)');
  const many = Array.from({ length: MAX_CMDS_PER_MESSAGE }, (_, i) => ({ ...cmds[0], seq: i + 1 }));
  assert.equal(decode(encodeInput(many, many.length, 9)).cmds.length, MAX_CMDS_PER_MESSAGE, 'the ack does not count as a cmd');
  assert.equal(decode(encodeInput([...many, cmds[0]], many.length + 1, 9)), null);
});
