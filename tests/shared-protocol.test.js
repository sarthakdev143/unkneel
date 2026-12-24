import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  PROTOCOL_VERSION, C2S, S2C, HOT, encode, decode, encodePing, encodePong, encodeInput, readCmd,
  packPlayerState, unpackPlayerState, PLAYER_STATE_WIRE_LENGTH, packPublicPlayer, unpackPublicPlayer, packPublicFromState,
  packEvent, unpackEvent, EVENT_TYPES, EVENT_CODES, EVENT_WIRE, EVENT_HEADER_LENGTH, encodeSnapshot, decodeSnapshot, packProjectile, packSmoke, packScoreRow,
  sanitizeName, sanitizeChat, normalizeRoomCode, generateRoomCode, inviteUrl, defaultRoomSettings, applyRoomSettings, validateClientMessage, cmdSlot,
} from '../shared/protocol.js';
import { BUTTON, BUTTON_MASK, PITCH_LIMIT, PFLAG, PHASE, ROOM_CODE_ALPHABET, ROOM_CODE_LENGTH, MAX_CMDS_PER_MESSAGE, MAX_SEQ, ANGLE_DECIMALS, TICK_MS, SNAPSHOT_EVERY, KNIFE_SLOT, MELEE_KIND } from '../shared/constants.js';
import { PLAYER_STATE_FIELDS, createPlayerState, playerStatesEqual, resetForSpawn, playerFlags } from '../shared/playerState.js';
import { mulberry32, roundTo } from '../shared/math.js';
import { WEAPON_IDS, KNIFE_WIRE_INDEX, heldWeaponFromWire, meleeParams } from '../shared/weapons.js';
import { createInterpolation } from '../client/src/game/interp.js';

function randomState(seed) {
  const rng = mulberry32(seed);
  const s = createPlayerState(1 + (seed % 200));
  for (const [name, kind] of PLAYER_STATE_FIELDS) {
    if (kind === 'n') s[name] = (rng() - 0.5) * 200;
    else if (kind === 'b') s[name] = rng() > 0.5;
    else if (kind === 'n2') s[name] = [Math.floor(rng() * 100), Math.floor(rng() * 300)];
    else if (kind === 'w2') s[name] = [WEAPON_IDS[Math.floor(rng() * 6)], WEAPON_IDS[6 + Math.floor(rng() * 2)]];
    else if (kind === 'e') s[name] = rng() > 0.5 ? 'flash' : 'smoke';
  }
  return s;
}

test('cold messages round trip and malformed frames decode to null', () => {
  const raw = encode(C2S.JOIN_ROOM, { code: 'ABCDE', name: 'Rook' });
  assert.deepEqual(decode(raw), { t: 'joinRoom', code: 'ABCDE', name: 'Rook' });
  assert.deepEqual(decode(encode(C2S.LEAVE_ROOM)), { t: 'leaveRoom' });
  assert.deepEqual(decode(Buffer.from(encode(S2C.ERROR, { code: 'ROOM_FULL', message: 'x' }))), { t: 'error', code: 'ROOM_FULL', message: 'x' });
  for (const bad of ['', '{', 'null', '42', '"str"', '{"x":1}', '[99,1]', '[]', '[3]', `[${HOT.INPUT}]`, `[${HOT.PING},"a"]`]) {
    assert.equal(decode(bad), null, `should reject ${bad}`);
  }
  assert.equal(PROTOCOL_VERSION, 46, '46: hit.nominal (mitigation feedback); 45: roomState.botsJoining; 44: shells on the reload event (CONTRACT 4.5); 43 was absorbed on the hit event');
  for (const t of ['profile', 'progress', 'challenge']) assert.ok(Object.values(S2C).includes(t), `S2C has ${t}`);
  assert.equal(S2C.PROFILE, 'profile');
  assert.equal(S2C.PROGRESS, 'progress');
  assert.equal(S2C.CHALLENGE, 'challenge');
  assert.equal(S2C.IDLE_WARNING, 'idleWarning', '13: the warning of the idle kick');
  assert.deepEqual(decode(encode(S2C.IDLE_WARNING, { ms: 15000 })), { t: 'idleWarning', ms: 15000 });
  assert.equal(S2C.SPAWN_SWAP, 'spawnSwap', '18: the spawn swap window, to its player alone');
  assert.deepEqual(decode(encode(S2C.SPAWN_SWAP, { ms: 0 })), { t: 'spawnSwap', ms: 0 });
  assert.equal(validateClientMessage({ t: 'hello', v: PROTOCOL_VERSION, build: 'b', guest: 'g.x' }), null);
  assert.ok(validateClientMessage({ t: 'hello', v: PROTOCOL_VERSION, build: 'b', guest: 7 }), 'guest must be a string');
});

test('hot message types are rejected in object form (every cmd must pass readCmd)', () => {
  // A cold frame may not smuggle unvalidated cmds, an oversized batch or fake hot messages.
  const hostile = [
    '{"t":"input","cmds":[{"seq":"x","yaw":null,"slot":7},5,null]}',
    JSON.stringify({ t: 'input', cmds: new Array(5000).fill({ seq: 1, buttons: 0, yaw: 0, pitch: 0, slot: 0, rt: 0 }) }),
    '{"t":"ping","clientTime":1}',
    '{"t":"pong","clientTime":1,"serverTime":2}',
    '{"t":"snapshot","snap":{}}',
  ];
  for (const raw of hostile) assert.equal(decode(raw), null, raw.slice(0, 60));
  // Even if such an object reached the validator directly, it is refused — except an
  // ack-only input (0 cmds), which queues nothing and only refreshes the baseline (DS274).
  assert.equal(validateClientMessage({ t: 'input', cmds: [] }), null, 'an ack-only input is valid');
  assert.notEqual(validateClientMessage({ t: 'input', cmds: new Array(9).fill({}) }), null);
});

test('ping / pong', () => {
  assert.deepEqual(decode(encodePing(1234.6)), { t: 'ping', clientTime: 1235 });
  assert.deepEqual(decode(encodePong(1235, 99887.2)), { t: 'pong', clientTime: 1235, serverTime: 99887 });
});

test('input round trip is exact for quantised angles and clamps hostile values', () => {
  const cmds = [];
  for (let i = 0; i < 4; i++) {
    cmds.push({ seq: 10 + i, buttons: BUTTON.FORWARD | BUTTON.FIRE | (i % 2 ? BUTTON.ADS : 0), yaw: roundTo(-3.1 + i * 1.7, ANGLE_DECIMALS), pitch: roundTo(-0.5 + i * 0.3, ANGLE_DECIMALS), slot: i % 2, rt: 500000 + i * 16 });
  }
  const msg = decode(encodeInput(cmds));
  assert.equal(msg.t, 'input');
  assert.deepEqual(msg.cmds, cmds);
  assert.equal(decode(encodeInput(cmds, 2)).cmds.length, 2);
  // hostile
  const out = { seq: 0, buttons: 0, yaw: 0, pitch: 0, slot: 0, rt: 0 };
  assert.equal(readCmd([5, 0xfffff, 100, 9, 7, 12.6], out), true);
  assert.equal(out.buttons, BUTTON_MASK);
  assert.ok(out.yaw > -Math.PI && out.yaw <= Math.PI);
  assert.equal(out.pitch, PITCH_LIMIT);
  assert.equal(out.slot, 0);
  assert.equal(out.rt, 13);
  assert.equal(readCmd([0, 0, 0, 0, 0, 0], out), false, 'seq must be >= 1');
  assert.equal(readCmd([1.5, 0, 0, 0, 0, 0], out), false);
  assert.equal(readCmd([MAX_SEQ, 0, 0, 0, 0, 0], out), true);
  assert.equal(readCmd([MAX_SEQ + 1, 0, 0, 0, 0, 0], out), false, 'seq is a positive int32');
  assert.equal(readCmd([1e300, 0, 0, 0, 0, 0], out), false);
  assert.equal(readCmd([1, 0, NaN, 0, 0, 0], out), false);
  assert.equal(readCmd([1, 0, 0], out), false);
  assert.equal(readCmd('x', out), false);
  const many = [];
  for (let i = 0; i < MAX_CMDS_PER_MESSAGE + 1; i++) many.push(cmds[0]);
  assert.equal(decode(encodeInput(many)), null, 'too many cmds');
  const badTail = many.slice(0, MAX_CMDS_PER_MESSAGE).map((c) => ({ ...c }));
  badTail[badTail.length - 1] = { ...cmds[0], seq: 0 }; // the last cmd is malformed
  assert.equal(decode(encodeInput(badTail, badTail.length, 7)), null, 'one malformed cmd rejects the whole message, its ack too');
});

test('cmd slot: 0, 1 and 2 survive the wire; 3, -1 and junk decode as 0', () => {
  // Review Focus 4: never an index past the inventory (two guns and the knife).
  const cmds = [0, 1, KNIFE_SLOT, 1, 0].map((slot, i) => ({ seq: 40 + i, buttons: 0, yaw: 0, pitch: 0, slot, rt: 1000 + i }));
  assert.deepEqual(decode(encodeInput(cmds)).cmds.map((c) => c.slot), [0, 1, 2, 1, 0]);
  const out = { seq: 0, buttons: 0, yaw: 0, pitch: 0, slot: 1, rt: 0 };
  for (const junk of [3, -1, 7, 2.5, 1.5, 2 + 1e-9, 1e9, -2]) {
    out.slot = 1;
    assert.equal(readCmd([1, 0, 0, 0, junk, 0], out), true, `slot ${junk}: the cmd itself is fine`);
    assert.equal(out.slot, 0, `slot ${junk} decodes as 0`);
    assert.deepEqual(decode(encodeInput([{ seq: 9, buttons: 0, yaw: 0, pitch: 0, slot: junk, rt: 0 }])).cmds[0].slot, 0, `slot ${junk} over the wire`);
  }
  // A slot that is not a finite number makes the whole cmd malformed, like any other field.
  for (const junk of [NaN, Infinity, '2', null, [2]]) assert.equal(readCmd([1, 0, 0, 0, junk, 0], out), false, `slot ${junk}`);
  // The rule itself, which the server's bot path applies too.
  for (const [v, want] of [[0, 0], [1, 1], [2, 2], [3, 0], [-1, 0], [2.5, 0], [NaN, 0], [undefined, 0], ['2', 0], [null, 0], [true, 0]]) {
    assert.equal(cmdSlot(v), want, `cmdSlot(${v})`);
  }
});

test('a held knife is KNIFE_WIRE_INDEX on the wire and knife on the far side', () => {
  assert.equal(KNIFE_WIRE_INDEX, WEAPON_IDS.length, 'one past the guns: never a gun, never -1');
  const s = resetForSpawn(createPlayerState(9), 1, 2, 3, 0.5, { primary: 'hammer', secondary: 'judge', tactical: 'smoke' });
  const wire = () => unpackPublicPlayer(JSON.parse(JSON.stringify(packPublicFromState(s, playerFlags(s, false)))));
  assert.equal(wire().weapon, WEAPON_IDS.indexOf('hammer'));
  s.slot = 1;
  assert.equal(wire().weapon, WEAPON_IDS.indexOf('judge'));
  s.slot = KNIFE_SLOT;
  const pub = wire();
  assert.equal(pub.weapon, KNIFE_WIRE_INDEX);
  // The far side names what the index means.
  assert.equal(heldWeaponFromWire(KNIFE_WIRE_INDEX), 'knife');
  assert.equal(heldWeaponFromWire(WEAPON_IDS.indexOf('judge')), 'judge');
  for (const junk of [-1, KNIFE_WIRE_INDEX + 1, 2.5, undefined]) assert.equal(heldWeaponFromWire(junk), WEAPON_IDS[0], `index ${junk}`);
  // ... and so does the remote view a snapshot builds (client interpolation).
  const interp = createInterpolation({ isEnemy: () => true, getPlayerInfo: () => ({ name: 'Rook', team: 2, isBot: false }) });
  const snap = (tick, time) => ({ tick, time, ack: 0, phase: PHASE.LIVE, timeLeft: 0, teamScores: [0, 0], self: null, players: [{ ...pub }], projectiles: [], smokes: [], events: [], scores: null });
  interp.push(snap(2, 1000), 1005);
  interp.push(snap(4, 1033), 1038);
  const views = interp.update(1010, 0.016);
  assert.equal(views.length, 1);
  assert.equal(views[0].weaponId, 'knife');
});

test('a stab in progress is PFLAG.STAB in the public flags, from its first tick to the end of its cooldown', () => {
  const s = resetForSpawn(createPlayerState(4), 0, 0, 0, 0, { primary: 'kr7', secondary: 'p9', tactical: 'flash' });
  s.spawnProt = 0;
  const flags = () => unpackPublicPlayer(packPublicFromState(s, playerFlags(s, false))).flags;
  assert.ok(PFLAG.STAB > 0 && (PFLAG.STAB & (PFLAG.STAB - 1)) === 0, 'one bit');
  for (const v of Object.values(PFLAG)) if (v !== PFLAG.STAB) assert.equal(v & PFLAG.STAB, 0, 'of its own');
  assert.equal(flags() & (PFLAG.MELEE | PFLAG.STAB), 0, 'no swing');
  s.slot = KNIFE_SLOT;
  for (const [kind, want] of [[MELEE_KIND.STAB, PFLAG.MELEE | PFLAG.STAB], [MELEE_KIND.SLASH, PFLAG.MELEE], [MELEE_KIND.QUICK, PFLAG.MELEE]]) {
    s.meleeKind = kind;
    s.meleeTimer = meleeParams(kind).cooldown;
    assert.equal(flags() & (PFLAG.MELEE | PFLAG.STAB), want, `kind ${kind}, swing start`);
    s.meleeTimer = 0;
    assert.equal(flags() & (PFLAG.MELEE | PFLAG.STAB), 0, `kind ${kind}, over`);
  }
});

test('a crouch begun from a run is PFLAG.CROUCH_DOWN (bit 14), carried in the public flags', () => {
  const s = resetForSpawn(createPlayerState(4), 0, 0, 0, 0, { primary: 'kr7', secondary: 'p9', tactical: 'flash' });
  const flags = () => unpackPublicPlayer(packPublicFromState(s, playerFlags(s, false))).flags;
  assert.equal(PFLAG.CROUCH_DOWN, 16384);
  assert.equal(flags() & PFLAG.CROUCH_DOWN, 0, 'not crouched down');
  s.crouchDown = true;
  assert.equal(flags() & PFLAG.CROUCH_DOWN, PFLAG.CROUCH_DOWN);
  for (const [k, v] of Object.entries(PFLAG)) if (k !== 'CROUCH_DOWN') assert.equal(v & PFLAG.CROUCH_DOWN, 0, `of its own (${k})`);
});

test('PlayerState packing is exact (reconciliation depends on it)', () => {
  for (let seed = 1; seed <= 50; seed++) {
    const s = randomState(seed);
    const packed = packPlayerState(s);
    assert.equal(packed.length, PLAYER_STATE_WIRE_LENGTH);
    const back = unpackPlayerState(JSON.parse(JSON.stringify(packed)));
    assert.ok(playerStatesEqual(s, back), `seed ${seed}`);
    assert.deepEqual(Object.keys(back), Object.keys(s));
  }
  // reuse path
  const a = randomState(7);
  const reuse = createPlayerState();
  assert.equal(unpackPlayerState(packPlayerState(a), reuse), reuse);
  assert.ok(playerStatesEqual(a, reuse));
  // every state field is on the wire
  assert.deepEqual(Object.keys(createPlayerState()), PLAYER_STATE_FIELDS.map((f) => f[0]));
  // Protocol 4: the remembered melee press is the last element of `self`, so a reconcile replays a
  // buffered attack exactly as the server runs it. Protocol 5: the stamina pool (3 fields) replaces
  // the tactical charge, and airTime follows fallPeakY (72 in all). Protocol 7: lean after crouchT (73).
  // Protocol 31: RISE's downed (last, 74) is gone (73).
  // Protocol 34: teammate revive's downed returns, last (74).
  // Protocol 40: perks appended after downed (75).
  // Protocol 42: crouchDown appended after perks (76).
  assert.equal(PLAYER_STATE_WIRE_LENGTH, 76);
  const leaned = createPlayerState(4);
  leaned.lean = 0.4375;
  assert.equal(unpackPlayerState(JSON.parse(JSON.stringify(packPlayerState(leaned)))).lean, 0.4375, 'the lean survives the self round trip exactly');
  const buffered = createPlayerState(3);
  buffered.meleeBuffer = MELEE_KIND.STAB + 1;
  const wire = packPlayerState(buffered);
  // meleeBuffer stays where protocol 4 put it; downed is third-to-last since protocol 34, perks second-to-last since 40, crouchDown last since 42.
  assert.equal(wire[PLAYER_STATE_WIRE_LENGTH - 4], MELEE_KIND.STAB + 1);
  assert.equal(wire[PLAYER_STATE_WIRE_LENGTH - 3], 0, 'downed, unset here');
  assert.equal(wire[PLAYER_STATE_WIRE_LENGTH - 2], 0, 'perks, unset here');
  assert.equal(wire[PLAYER_STATE_WIRE_LENGTH - 1], 0, 'crouchDown, unset here');
  assert.equal(unpackPlayerState(JSON.parse(JSON.stringify(wire))).meleeBuffer, MELEE_KIND.STAB + 1);
});

test('public player packing quantises to cm / mrad', () => {
  const p = { id: 7, flags: PFLAG.ALIVE | PFLAG.ADS | PFLAG.FIRING, x: 12.3456, y: 3.2, z: -40.004, yaw: -2.12345, pitch: 0.4567, weapon: 3, health: 62 };
  const back = unpackPublicPlayer(JSON.parse(JSON.stringify(packPublicPlayer(p))));
  assert.equal(back.id, 7);
  assert.equal(back.flags, p.flags);
  assert.equal(back.weapon, 3);
  assert.equal(back.health, 62);
  for (const k of ['x', 'y', 'z']) assert.ok(Math.abs(back[k] - p[k]) <= 0.005 + 1e-9, k);
  for (const k of ['yaw', 'pitch']) assert.ok(Math.abs(back[k] - p[k]) <= 0.0005 + 1e-9, k);
  const s = resetForSpawn(createPlayerState(9), 1, 2, 3, 0.5, { primary: 'hammer', secondary: 'judge', tactical: 'smoke' });
  s.health = 40.2;
  const arr = packPublicFromState(s, playerFlags(s, true));
  const pub = unpackPublicPlayer(arr);
  assert.equal(pub.id, 9);
  assert.equal(pub.weapon, WEAPON_IDS.indexOf('hammer'));
  assert.equal(pub.health, 41, 'health is rounded up so a living player never shows 0');
  assert.ok(pub.flags & PFLAG.ALIVE && pub.flags & PFLAG.FIRING && pub.flags & PFLAG.SPAWN_PROT && pub.flags & PFLAG.SWITCHING);
  // Protocol 7: the lean is the 10th element, × 100 (everyone sees a peek).
  s.lean = 0.374;
  const leaned = packPublicFromState(s, playerFlags(s, false));
  assert.equal(leaned.length, 10);
  assert.equal(leaned[9], 37);
  assert.equal(unpackPublicPlayer(JSON.parse(JSON.stringify(leaned))).lean, 0.37);
  s.lean = -1;
  const left = packPublicFromState(s, playerFlags(s, false));
  assert.equal(left[9], -100);
  assert.equal(unpackPublicPlayer(left).lean, -1);
  assert.equal(packPublicPlayer({ ...p, lean: 0.5 })[9], 50);
  assert.equal(unpackPublicPlayer([1, 0, 0, 0, 0, 0, 0, 0, 100]).lean, 0, 'a 9-element row has no lean');
});

// Events as the server holds them: stamped with the tick they happened on.
const SNAP_TICK = 1200;
const SNAP_TIME = 20000;
const SAMPLE_EVENTS = [
  { type: 'fire', id: 3, w: 3, seq: 991, ox: 1.234, oy: 1.62, oz: -7.891, ends: [10.123, 0, -20.456, 1, 9.5, 1.2, -19.75, 2] },
  { type: 'hit', victim: 4, attacker: 3, dmg: 34, zone: 0, x: 9.5, y: 1.2, z: -19.75, hp: 66, fatal: false, cause: 3, sx: 1.23, sy: 1.62, sz: -7.89, absorbed: false, nominal: 34 },
  { type: 'kill', killer: 3, victim: 4, cause: 9, headshot: true, assists: [5, 6], dist: 23.4, medals: 2 | 16, streak: 3, score: 125, killerHp: 80, x: 9.5, y: 0, z: -19.75, dx: 0.6, dz: -0.8, lag: 140 },
  { type: 'spawn', id: 4, x: -20.5, y: 0, z: 6.5, yaw: -1.571, w0: 0, w1: 6, tac: 1 },
  { type: 'throw', id: 3, kind: 0, projId: 17, x: 1.1, y: 1.5, z: -2.25, vx: -12.34, vy: 4.5, vz: 9.87, fuse: 2.45 },
  { type: 'explode', kind: 0, x: 2.5, y: 0.06, z: 3.5, owner: 3, projId: 17 },
  { type: 'melee', id: 3, hit: 2, x: 1, y: 1.4, z: 2, surface: -1, victim: 9, kill: true, kind: 2 },
  { type: 'reload', id: 3, w: 0, empty: true, shells: 5 },
  { type: 'announce', code: 2, team: 0, id: 0 },
  { type: 'streak', id: 3, count: 3, team: 1, sweepUntil: 123456 },
  { type: 'bounce', projId: 17, kind: 0, x: 2.5, y: 0.06, z: 3.5, speed: 6.3, surface: 2 },
  { type: 'rung', id: 3, rung: 4, up: true },
  { type: 'ammo', id: 7, x: 1.25, y: 0.12, z: -3.5 },
  { type: 'ammotake', id: 7, by: 3, slot: 0, rounds: 30 },
  { type: 'ammoend', id: 8 },
  { type: 'bounty', id: 4, prev: 3, by: 5, score: 150 },
  { type: 'propblown', prop: 12, x: 1.25, y: 0.55, z: -3.5, by: 3 },
  { type: 'bombcarry', by: 3 },
  { type: 'bombdrop', x: 1.25, y: 0.12, z: -3.5 },
  { type: 'bombpickup', by: 4 },
  { type: 'bombplant', by: 3 },
  { type: 'bombplanted', by: 3, x: 1.25, y: 0.12, z: -3.5, endsAt: 123456 },
  { type: 'bombdefuse', by: 5 },
  { type: 'bombdefused', by: 5 },
  { type: 'bombexplode', x: 1.25, y: 0.12, z: -3.5 },
  { type: 'sitechange', site: 2, next: 0, warn: true, rotatesAt: 123456 },
  { type: 'down', id: 3, by: 5, bleedEndsAt: 123456 },
  { type: 'revived', id: 3, by: 4 },
].map((ev, i) => ({ ...ev, tick: SNAP_TICK - (i % SNAPSHOT_EVERY) }));

test('every event type packs, unpacks and re-packs identically', () => {
  assert.deepEqual(SAMPLE_EVENTS.map((e) => e.type), EVENT_TYPES);
  for (const ev of SAMPLE_EVENTS) {
    const packed = packEvent(ev, SNAP_TICK);
    assert.equal(packed[0], EVENT_CODES[ev.type]);
    assert.equal(packed[1], SNAP_TICK - ev.tick, 'second element is the age in ticks');
    assert.equal(packed.length, EVENT_HEADER_LENGTH + EVENT_WIRE.find((d) => d[0] === ev.type)[2].length);
    const back = unpackEvent(JSON.parse(JSON.stringify(packed)), SNAP_TICK, SNAP_TIME);
    assert.equal(back.type, ev.type);
    assert.equal(back.tick, ev.tick, 'the tick survives the wire');
    assert.equal(back.time, Math.round(SNAP_TIME - (SNAP_TICK - ev.tick) * TICK_MS), 'time is derived from the snapshot time');
    assert.deepEqual(Object.keys(back).sort(), [...Object.keys(ev), 'time'].sort(), ev.type);
    assert.deepEqual(packEvent(back, SNAP_TICK), packed, `${ev.type} is stable under re-packing`);
    for (const k of Object.keys(ev)) {
      if (typeof ev[k] === 'number') assert.ok(Math.abs(back[k] - ev[k]) <= 0.051, `${ev.type}.${k}: ${back[k]} vs ${ev[k]}`);
      else if (typeof ev[k] === 'boolean' || typeof ev[k] === 'string') assert.equal(back[k], ev[k]);
    }
  }
  // No snapshot tick given (tests, offline): age 0.
  assert.equal(packEvent(SAMPLE_EVENTS[1])[1], 0);
  assert.equal(packEvent({ ...SAMPLE_EVENTS[1], tick: 5 }, 900)[1], 255, 'age is clamped');
  assert.equal(packEvent({ ...SAMPLE_EVENTS[1], tick: 905 }, 900)[1], 0);
  const fire = unpackEvent(packEvent(SAMPLE_EVENTS[0]));
  assert.equal(fire.ends.length, 8);
  assert.equal(fire.ends[3], 1);
  assert.equal(fire.ends[7], 2);
  assert.ok(Math.abs(fire.ends[0] - 10.12) < 1e-9);
  assert.deepEqual(unpackEvent(packEvent(SAMPLE_EVENTS[2])).assists, [5, 6]);
  assert.throws(() => packEvent({ type: 'nope' }));
  assert.throws(() => unpackEvent([999]));
});

test('the hit event carries whether spawn protection absorbed it, as its last field (PROTOCOL 43)', () => {
  const base = { type: 'hit', victim: 4, attacker: 3, dmg: 30, zone: 1, x: 0, y: 1, z: 0, hp: 100, fatal: false, cause: 3, sx: 1, sy: 1.6, sz: -2 };
  const normal = unpackEvent(packEvent({ ...base, absorbed: false }));
  assert.equal(normal.absorbed, false, 'a real hit says it was not absorbed');
  const absorbed = unpackEvent(packEvent({ ...base, dmg: 0, absorbed: true }));
  assert.equal(absorbed.absorbed, true);
  assert.equal(absorbed.dmg, 0, 'an absorbed hit dealt nothing');
  const def = EVENT_WIRE.find((d) => d[0] === 'hit');
  assert.deepEqual(def[2].at(-2), ['absorbed', 'b'], 'the flag is appended after sz');
  assert.deepEqual(def[2].at(-1), ['nominal', 'i'], 'nominal is appended last (PROTOCOL 46)');
  assert.equal(unpackEvent(packEvent({ ...base, absorbed: false, dmg: 12, nominal: 30 })).nominal, 30, 'the nominal survives the wire');
});

test('snapshot round trip', () => {
  const self = randomState(11);
  const snap = {
    tick: 1200,
    time: 20000,
    ack: 345,
    phase: PHASE.LIVE,
    timeLeft: 412000,
    teamScores: [12, 9],
    round: 3,
    self,
    players: [
      { id: 2, flags: PFLAG.ALIVE | PFLAG.ON_GROUND, x: 1.5, y: 0, z: -3.25, yaw: 0.5, pitch: -0.1, weapon: 0, health: 100, lean: -0.25 },
      { id: 5, flags: 0, x: -8, y: 3.2, z: 4, yaw: 3.1, pitch: 0, weapon: 6, health: 0, lean: 0 },
    ],
    projectiles: [{ id: 17, kind: 0, x: 1, y: 2.5, z: 3, owner: 2 }],
    smokes: [{ id: 12, x: 4, y: 0.1, z: -6, radius: 5, until: 31000 }],
    events: SAMPLE_EVENTS,
    scores: [{ id: 1, kills: 3, deaths: 1, assists: 2, score: 400, ping: 23, streak: 2 }],
  };
  const msg = decode(encodeSnapshot(snap));
  assert.equal(msg.t, 'snapshot');
  const d = msg.snap;
  assert.equal(d.tick, 1200);
  assert.equal(d.time, 20000);
  assert.equal(d.ack, 345);
  assert.equal(d.phase, PHASE.LIVE);
  assert.equal(d.timeLeft, 412000);
  assert.deepEqual(d.teamScores, [12, 9]);
  assert.equal(d.round, 3, 'the round in play rides in the header (6.8)');
  assert.ok(playerStatesEqual(d.self, self));
  assert.deepEqual(d.players, snap.players);
  assert.deepEqual(d.projectiles, snap.projectiles);
  assert.deepEqual(d.smokes, snap.smokes);
  assert.deepEqual(d.scores, snap.scores);
  assert.equal(d.events.length, SAMPLE_EVENTS.length);
  assert.deepEqual(d.events.map((e) => e.type), EVENT_TYPES);
  assert.deepEqual(d.events.map((e) => e.tick), SAMPLE_EVENTS.map((e) => e.tick), 'events keep their own tick inside a snapshot');
  assert.ok(d.events.every((e) => e.time === Math.round(20000 - (1200 - e.tick) * TICK_MS)));
  // spectator / not-yet-loaded form
  const bare = decode(encodeSnapshot({ ...snap, self: null, scores: null, events: [], players: [], projectiles: [], smokes: [] })).snap;
  assert.equal(bare.self, null);
  assert.equal(bare.scores, null);
  assert.deepEqual(bare.events, []);
  // The array form (protocol 16's JSON) is what every frame decodes through: the same objects.
  const arr = [HOT.SNAPSHOT, 1200, 20000, 345, PHASE.LIVE, 412000, 12, 9, 3, packPlayerState(self), snap.players.map(packPublicPlayer), snap.projectiles.map(packProjectile),
    snap.smokes.map(packSmoke), SAMPLE_EVENTS.map((e) => packEvent(e, 1200)), snap.scores.map(packScoreRow)];
  assert.equal(arr.length, 15, 'the snapshot is an array of 15 elements (6.8)');
  assert.deepEqual(d, decodeSnapshot(JSON.parse(JSON.stringify(arr))));
  assert.equal(decode(`[${HOT.SNAPSHOT},1,2,3]`), null, 'the JSON form is not a frame any more');
  assert.equal(decode(encodeSnapshot(snap).subarray(0, 12)), null, 'truncated snapshot');
});

test('name, chat and room code sanitising', () => {
  assert.equal(sanitizeName('  Rook  '), 'Rook');
  assert.equal(sanitizeName('<b>Vik</b>'), 'bVikb');
  assert.equal(sanitizeName('a'), null);
  assert.equal(sanitizeName(42), null);
  assert.equal(sanitizeName('x'.repeat(40)).length, 16);
  assert.equal(sanitizeName('Ghost   of   Tsu'), 'Ghost of Tsu');
  assert.equal(sanitizeName('Zoë_[7]-.'), 'Zoë_[7]-.');
  assert.equal(sanitizeChat('  hello\n\tworld  '), 'hello world');
  assert.equal(sanitizeChat('   '), null);
  assert.equal(sanitizeChat('y'.repeat(500)).length, 120);
  assert.equal(normalizeRoomCode(' abcde '), 'ABCDE');
  assert.equal(normalizeRoomCode('ABCD'), null);
  assert.equal(normalizeRoomCode('ABCD0'), null, '0 is not in the alphabet');
  assert.equal(normalizeRoomCode('ABCDI'), null, 'I is not in the alphabet');
  const rng = mulberry32(5);
  for (let i = 0; i < 50; i++) {
    const code = generateRoomCode(rng);
    assert.equal(code.length, ROOM_CODE_LENGTH);
    assert.equal(normalizeRoomCode(code), code);
    for (const ch of code) assert.ok(ROOM_CODE_ALPHABET.includes(ch));
  }
  // With no rng the codes come from the host CSPRNG (crypto.getRandomValues / randomInt):
  // still well-formed, and not the injected sequence's.
  for (let i = 0; i < 20; i++) {
    const code = generateRoomCode();
    assert.equal(code.length, ROOM_CODE_LENGTH);
    assert.equal(normalizeRoomCode(code), code);
  }
  assert.equal(inviteUrl('http://host:3000', 'ABCDE'), 'http://host:3000/?room=ABCDE');
  assert.equal(inviteUrl('http://host:3000', 'ABCDE', 'poki'), 'http://host:3000/?portal=poki&room=ABCDE');
});

test('room settings patches', () => {
  const base = defaultRoomSettings('testrange');
  assert.deepEqual(base, { mapId: 'testrange', mode: 'tdm', scoreLimit: 50, timeLimit: 10, rounds: 5, botCount: 5, botDifficulty: 'regular', isPublic: false, voiceLink: '' });
  let r = applyRoomSettings(base, { mode: 'ffa' });
  assert.ok(r.ok);
  assert.equal(r.settings.mode, 'ffa');
  assert.equal(r.settings.scoreLimit, 25, 'changing mode resets the score limit to the new default');
  r = applyRoomSettings(base, { mode: 'ffa', scoreLimit: 35 });
  assert.equal(r.settings.scoreLimit, 35, 'an explicit limit wins');
  r = applyRoomSettings(r.settings, { mode: 'tdm' });
  assert.equal(r.settings.scoreLimit, 50);
  r = applyRoomSettings(base, { mode: 'tdm' });
  assert.equal(r.settings.scoreLimit, 50, 'same mode keeps the limit');
  // Demolition (6.10): its rounds set its score limit, and it takes no limit of its own.
  r = applyRoomSettings(base, { mode: 'bomb', rounds: 11 });
  assert.ok(r.ok);
  assert.equal(r.settings.rounds, 11);
  assert.equal(r.settings.scoreLimit, 6, 'eleven rounds: a side takes the match with six of them');
  assert.equal(applyRoomSettings(base, { mode: 'bomb', scoreLimit: 3 }).ok, false, 'the rounds set the limit');
  assert.equal(applyRoomSettings(base, { rounds: 7 }).ok, false, 'five or eleven rounds');
  r = applyRoomSettings(base, { botCount: 11, botDifficulty: 'veteran', isPublic: true, timeLimit: 15, scoreLimit: 75, junk: 1 });
  assert.ok(r.ok);
  assert.deepEqual(r.settings, { mapId: 'testrange', mode: 'tdm', scoreLimit: 75, timeLimit: 15, rounds: 5, botCount: 11, botDifficulty: 'veteran', isPublic: true, voiceLink: '' });
  assert.equal(base.botCount, 5, 'base is not mutated');
  for (const bad of [{ botCount: 12 }, { botCount: -1 }, { botCount: 1.5 }, { mode: 'ctf' }, { scoreLimit: 33 }, { timeLimit: 7 }, { botDifficulty: 'god' }, { isPublic: 'yes' }, { mapId: 5 }]) {
    assert.equal(applyRoomSettings(base, bad).ok, false, JSON.stringify(bad));
  }
  assert.equal(applyRoomSettings(base, { mapId: 'drydock' }, ['testrange']).ok, false);
  assert.equal(applyRoomSettings(base, { mapId: 'drydock' }, ['testrange', 'drydock']).ok, true);
  assert.equal(applyRoomSettings(base, null).ok, false);
});

test('validateClientMessage accepts every well-formed client message and rejects the rest', () => {
  const good = [
    { t: 'hello', v: PROTOCOL_VERSION, build: '1.0.0+abcdef01' },
    { t: 'hello', v: 1 },
    { t: 'createRoom', name: 'Rook', loadout: {}, settings: {} },
    { t: 'createRoom', name: 'Rook' },
    { t: 'joinRoom', name: 'Rook', code: 'ABCDE' },
    { t: 'quickPlay', name: 'Rook' },
    { t: 'leaveRoom' },
    { t: 'setTeam', team: 2 },
    { t: 'setLoadout', loadout: { primary: 'kr7' } },
    { t: 'updateSettings', settings: { botCount: 2 } },
    { t: 'startMatch' },
    { t: 'kick', id: 4 },
    { t: 'chat', text: 'hi', team: true },
    { t: 'chat', text: 'hi' },
    { t: 'loaded' },
    { t: 'hello', v: 1, build: 'b', guest: 'g.token' },
    { t: 'equip', kind: 'camo', id: 'sand' },
    { t: 'saveLoadout', slot: 1, loadout: { primary: 'kr7' } },
    { t: 'setReady', ready: false },
    { t: 'playAgain', name: 'Rook' },
    { t: 'playAgain', name: 'Rook', loadout: { primary: 'kr7' } },
    { t: 'backToRoom' },
    { t: 'holdRespawn', on: true },
    { t: 'holdRespawn', on: false },
    { t: 'buy', slot: 'primary', id: 'kr7' },
    { t: 'buy', slot: 'tactical', id: 'flash' },
    { t: 'contextPing', x: 1, y: 2, z: 3 },
    { t: 'voice', kind: 'offer', to: 2, data: { type: 'offer', sdp: 'v=0' } },
    { t: 'voice', kind: 'leave', to: 2 },
    { t: 'vendingBuy', matchId: 3, requestId: 1, machineId: 'vending_perks', itemId: 'overclock' },
    decode(encodePing(5)),
    decode(encodeInput([{ seq: 1, buttons: 0, yaw: 0, pitch: 0, slot: 0, rt: 0 }])),
  ];
  for (const m of good) assert.equal(validateClientMessage(m), null, JSON.stringify(m));
  assert.deepEqual(good.map((m) => m.t).filter((t, i, a) => a.indexOf(t) === i).sort(), Object.values(C2S).sort(), 'every C2S type is covered');
  const bad = [null, {}, { t: 'welcome' }, { t: 'hello' }, { t: 'hello', v: PROTOCOL_VERSION, build: 7 }, { t: 'createRoom' }, { t: 'createRoom', name: 'a', settings: 5 }, { t: 'joinRoom', name: 'a' }, { t: 'setTeam', team: 3 }, { t: 'setLoadout' }, { t: 'updateSettings', settings: [] }, { t: 'kick', id: 'x' }, { t: 'chat' }, { t: 'chat', text: 'a', team: 1 }, { t: 'toString' }, { t: 'equip', kind: 'camo' }, { t: 'saveLoadout', slot: 'a', loadout: {} }, { t: 'saveLoadout', slot: 1 }, { t: 'setReady', ready: 1 }, { t: 'playAgain' }, { t: 'playAgain', name: 'a', loadout: 5 }, { t: 'holdRespawn' }, { t: 'holdRespawn', on: 1 }, { t: 'voice', kind: 'offer', to: 2 }, { t: 'voice', kind: 'answer', to: 2, data: { type: 'offer', sdp: 'v=0' } }, { t: 'voice', kind: 'bogus', to: 2, data: {} }, { t: 'buy', id: 'kr7' }, { t: 'buy', slot: 1, id: 'kr7' }, { t: 'buy', slot: 'primary' }, { t: 'buy', slot: 'primary', id: 7 }, { t: 'contextPing', x: NaN, y: 0, z: 0 }, { t: 'contextPing', x: 1, y: 2 }];
  for (const m of bad) assert.notEqual(validateClientMessage(m), null, JSON.stringify(m));
});
