// Cross-module rules added by the contract revision: smoke vision, map id
// policy, decal flags, build identity, and the state fields the sim relies on.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  SOLID, GAME_VERSION, PROTOCOL_VERSION, TEAM_KIT, RENDER_ORDER, DECAL_OFFSET, SMOKE_BLOCK_FRACTION,
  CMD_STARVE_GRACE_TICKS, CMD_CREDIT_PER_TICK, CMD_CREDIT_MAX, CMD_QUEUE_MAX, INTERP_DELAY_MS, INTERP_DELAY_MAX_MS, WS_CLOSE,
} from '../shared/constants.js';
import { segmentBlockedBySmoke, smokeAge, smokeRadiusNow, smokeRadiusAt } from '../shared/ballistics.js';
import { EQUIPMENT, WEAPON_LIST, WEAPON_ANCHORS, WEAPONS } from '../shared/weapons.js';
import { PROPS, PROP_LIST, propWorldBoxes } from '../shared/props.js';
import { MapBuilder } from '../shared/maps/builder.js';
import { loadMap, initMaps, registerMap, selectableMaps, availableMapIds, defaultMapId } from '../shared/maps/index.js';
import { BUILD_ID, RULES_HASH } from '../shared/build.js';
import { createPlayerState, resetForSpawn, killPlayerState, createSimOut, PLAYER_STATE_FIELDS } from '../shared/playerState.js';
import { PLAYER_STATE_WIRE_LENGTH, applyRoomSettings, defaultRoomSettings } from '../shared/protocol.js';

test('segmentBlockedBySmoke: one shared smoke-vision rule', () => {
  const smoke = EQUIPMENT.smoke;
  const popped = 100000;
  const cloud = { id: 1, x: 0, y: 0, z: 0, radius: smoke.radius, until: popped + smoke.duration * 1000 };
  const at = (age) => popped + age * 1000;
  assert.equal(smokeAge(cloud, at(5)), 5);
  assert.equal(smokeRadiusNow(cloud, at(5)), smokeRadiusAt(smoke, 5));
  assert.equal(smokeRadiusNow(cloud, at(5)), smoke.radius, 'full size between growing and fading');
  // straight through the middle
  assert.equal(segmentBlockedBySmoke(-10, 1.5, 0, 10, 1.5, 0, [cloud], at(5)), true);
  // a player standing inside the cloud is hidden from outside
  assert.equal(segmentBlockedBySmoke(-10, 1.5, 0, 1, 1.5, 0, [cloud], at(5)), true);
  // grazing the wispy rim does not hide anything
  const rim = smoke.radius * SMOKE_BLOCK_FRACTION;
  assert.equal(segmentBlockedBySmoke(-10, 0, rim + 0.05, 10, 0, rim + 0.05, [cloud], at(5)), false);
  assert.equal(segmentBlockedBySmoke(-10, 0, rim - 0.05, 10, 0, rim - 0.05, [cloud], at(5)), true);
  // a segment that ends before the cloud is free
  assert.equal(segmentBlockedBySmoke(-20, 1, 0, -8, 1, 0, [cloud], at(5)), false);
  // not yet popped, just popped (tiny), and gone
  assert.equal(segmentBlockedBySmoke(-10, 1, 0, 10, 1, 0, [cloud], at(-1)), false);
  assert.equal(segmentBlockedBySmoke(-10, 0, 2, 10, 0, 2, [cloud], at(0.2)), false);
  assert.equal(segmentBlockedBySmoke(-10, 1, 0, 10, 1, 0, [cloud], at(smoke.duration + 0.1)), false);
  assert.equal(segmentBlockedBySmoke(-10, 1, 0, 10, 1, 0, [], at(5)), false);
  // several clouds: any one blocks
  const far = { ...cloud, id: 2, x: 50 };
  assert.equal(segmentBlockedBySmoke(40, 1, 0, 60, 1, 0, [cloud, far], at(5)), true);
});

test('room map ids: dev maps stay startable, only the lobby picker hides them', async () => {
  await initMaps();
  assert.deepEqual(selectableMaps().map((m) => m.id).includes('testrange'), !selectableMaps().some((m) => !m.devOnly));
  assert.ok(availableMapIds().includes('testrange'));
  // The moment a real map exists, testrange leaves the picker but remains valid for createRoom.
  registerMap({ id: 'arena_real', name: 'Arena', devOnly: false }, () => {
    const b = new MapBuilder({ id: 'arena_real', name: 'Arena' });
    b.bounds([-5, -0.5, -5], [5, 6, 5]);
    b.ground('concrete');
    b.seal();
    return b.finish({ minTeamSpawns: 0, minFfaSpawns: 0 });
  });
  assert.ok(!selectableMaps().some((m) => m.id === 'testrange'), 'picker: real maps only');
  assert.ok(selectableMaps().some((m) => m.id === 'arena_real'));
  assert.notEqual(defaultMapId(), 'testrange');
  const allowed = availableMapIds();
  assert.ok(allowed.includes('testrange') && allowed.includes('arena_real'));
  const r = applyRoomSettings(defaultRoomSettings(defaultMapId()), { mapId: 'testrange' }, allowed);
  assert.ok(r.ok, '?autoplay=1&map=testrange keeps working');
  assert.equal(applyRoomSettings(defaultRoomSettings(defaultMapId()), { mapId: 'nowhere' }, allowed).ok, false);
});

test('bullet-hole decals: NO_DECAL marks every solid whose faces are not what the player sees', async () => {
  const withDecals = PROP_LIST.filter((p) => p.decals).map((p) => p.id).sort();
  assert.deepEqual(withDecals, [
    'ac_unit', 'ammo_crate', 'cargo_truck', 'concrete_block', 'container_20', 'container_20_open', 'container_40', 'crate_wood_l', 'crate_wood_m',
    'crate_wood_s', 'dumpster', 'fence_metal', 'generator', 'hesco', 'hesco_row', 'locker_row',
  ]);
  for (const p of PROP_LIST) {
    for (const b of p.boxes) assert.equal(typeof b.decals, 'boolean', `${p.id} box.decals`);
    if (!p.collide) assert.equal(p.decals, false, `${p.id}: no boxes, no decals`);
  }
  assert.deepEqual(PROPS.cargo_truck.boxes.filter((b) => !b.clip).map((b) => b.decals), [false, true], 'only the boxy cargo body, not the cab');
  assert.deepEqual(propWorldBoxes(PROPS.barrel, 0, 0, 0, 0).map((b) => b.decals), [false]);
  const def = await loadMap('testrange');
  const flagsOfProp = (type) => def.solids.filter((s) => s.prop >= 0 && def.props[s.prop].type === type).map((s) => s.flags);
  for (const f of flagsOfProp('crate_wood_m')) assert.equal(f & SOLID.NO_DECAL, 0, 'crate faces take holes');
  for (const f of flagsOfProp('barrel')) assert.ok(f & SOLID.NO_DECAL, 'round barrel: debris only');
  for (const f of flagsOfProp('sedan')) assert.ok(f & SOLID.NO_DECAL);
  const rampSteps = def.solids.filter((s) => s.kind === 'step' && s.flags & SOLID.NO_RENDER);
  assert.ok(rampSteps.length > 0 && rampSteps.every((s) => s.flags & SOLID.NO_DECAL), 'hidden ramp steps');
  const stairs = def.solids.filter((s) => s.kind === 'step' && !(s.flags & SOLID.NO_RENDER));
  assert.ok(stairs.length > 0 && stairs.every((s) => !(s.flags & SOLID.NO_DECAL)), 'visible stairs take holes');
  assert.ok(def.solids.filter((s) => s.kind === 'barrier').every((s) => s.flags & SOLID.NO_DECAL));
  assert.ok(def.solids.filter((s) => s.kind === 'wall').every((s) => !(s.flags & SOLID.NO_DECAL)));
  // Rule for fx: a NO_RENDER solid always carries NO_DECAL unless it is a prop box that promised decals.
  for (const s of def.solids) {
    if ((s.flags & SOLID.NO_RENDER) && !(s.flags & SOLID.NO_DECAL)) assert.ok(s.flags & SOLID.PROP, 'only decal-ready prop boxes');
  }
});

test('build identity and the state fields the revised rules need', () => {
  assert.match(BUILD_ID, /^\d+\.\d+\.\d+\+[0-9a-f]{8}$/);
  assert.ok(BUILD_ID.startsWith(`${GAME_VERSION}+`) && BUILD_ID.endsWith(RULES_HASH));
  assert.equal(PROTOCOL_VERSION, 40); // 40: Graveyard (the zombies snapshot block, the vending buy/result messages, PlayerState.perks appended (75 wire elements), the Hydra launcher as gun 11 and the zombie kill cause); 39: teammate revive returns (SNAP_REVIVES rows after bomb, the down bit in History); 38: team voice chat (4.2 `voice`) - WebRTC signalling frames relayed between room teammates; 37: the contextual ping (contextPing, relayed to the sender's team, clamped server-side); 36: party squads (6.1): quickPlay and playAgain gain the optional squad code, kept on the connection and seated together through Quick Play; 35: the economy message gains hasDefuseKit (6.9); 34: teammate revive (6.4 Revive): PlayerState.downed returns at the end of `self` (74 wire elements), PFLAG.DOWNED, and the `down` (33) and `revived` (34) events; 33: Stronghold's rotating hardpoint (6.11): MatchInfo.site (the active hill, its next and when it rotates) in Stronghold and `site: null` elsewhere, and the `sitechange` event (code 32: the warning ten seconds out, and the switch itself); 32: MatchInfo.bomb (Demolition state every tick) - the snapshot frame carries the bomb (state, carrier, position, plant/defuse progress kit-aware, endsAt) and MatchInfo.bomb tells a joiner; null outside Demolition (6.10); 31: the RISE purge (6.4): downed/PFLAG.DOWNED, the down/finish/rise events, ResultRow downs/drops/finishes/rises, the dog tags, SCORE.CONFIRM/DENY and POTM CLEANUP/RISE are gone; 30: the four match types (6.4): Classic, Deathmatch, Demolition and Stronghold - the mode ids are tdm, ffa, bomb and sitehold, the bomb messages carry the plant, the defuse and the blast, and the rounds of a Demolition room (5 or 11) set its score limit; 29: the economy (6.9): the buy client message and the economy server message (the credits, the loss streak, the kit and what was paid for each slot); 28: a match is a series of rounds (6.8): a frame carries the round in play (0 in a mode that is not played in rounds), and the score a side holds is the rounds it has won - the score limit counts them; 27: every ResultRow carries Kill Confirmed's confirms and denies (the dog tags taken and denied for a teammate), so the board's C column reads the real numbers and a team's total is the sum of its rows' confirms; 26: the Mantis .45, a machine pistol (an eleventh gun: the guns keep their wire indices, the knife moves to KNIFE_WIRE_INDEX 11 and the kill-cause table gains the Mantis as row 10) and One in the Chamber (the seventh mode: quickPlay.mode and the room mode); 25: the Cinder-12, a semi-automatic 12 gauge and the eighth primary (the guns keep their wire indices, the knife moves to KNIFE_WIRE_INDEX 10 and the kill-cause table gains the Cinder-12 as row 9); 24: the props that burn (the propblown event, and a burnt-out prop's solid no longer stops a bullet); 23: the medal catalogue (the new MEDAL bits, the life streak on the kill event, ResultRow medals); 22: the Meridian .300, the game's marksman rifle (a seventh primary; the knife's moves to KNIFE_WIRE_INDEX 9, the kill-cause table gains the Meridian as row 8); 21: MOST WANTED (the bounty event, MatchInfo.bounty); 20: lag at the end of kill and down (the killcam rewind); 19: ammo drops from a kill (ammo, ammotake, ammoend, matchStart.ammoDrops); 18: spawnSwap, the spawn swap window; 17: the binary delta snapshot and the input's ack; 16: the match report (ResultRow damage, damageTaken, aliveMs, downs, drops, bleedOuts, weapons); 15: RISE (downed, PFLAG.DOWNED, down / finish / rise, rises / finishes, quickPlay.mode); 14: ResultRow shots and hits; 13: idleWarning; 12: holdRespawn; 11: the match flow (no returnAt, onSummary, kicked summary, backToRoom); 10: gameplay is free (no roomState.lean, no ProfileView.access); 9: Kill Confirmed dog tags (tag, tagtake, tagend); 8: Gun Game rung event; 7: lean (in self after crouchT, LEAN_LEFT / LEAN_RIGHT, lean in players); 6 accounts (hello.guest, welcome.accounts / guestToken, profile, progress, challenge); 5 the stamina pool
  const names = PLAYER_STATE_FIELDS.map((f) => f[0]);
  assert.ok(names.includes('aiming') && names.indexOf('aiming') === names.indexOf('adsProgress') + 1);
  // The stamina pool (CONTRACT 5.2 rule 13) replaces the tactical charge, right after tacSprinting.
  assert.ok(names.includes('stamina') && names.includes('staminaDelay') && names.includes('winded'));
  assert.ok(!names.includes('tacCharge'));
  assert.equal(names.indexOf('stamina'), names.indexOf('tacSprinting') + 1);
  assert.deepEqual(names.slice(names.indexOf('stamina'), names.indexOf('stamina') + 3), ['stamina', 'staminaDelay', 'winded']);
  // The landing slow-down's airtime (CONTRACT 5.2 rule 9), right after fallPeakY.
  assert.equal(names.indexOf('airTime'), names.indexOf('fallPeakY') + 1);
  assert.equal(PLAYER_STATE_WIRE_LENGTH, 75); // + meleeKind (the knife slot), + meleeBuffer (the melee press buffer), tacCharge -> stamina, staminaDelay, winded, + airTime, + lean, + downed (teammate revive, protocol 34), + perks (Graveyard, protocol 40, appended last)
  assert.equal(names[names.length - 1], 'perks');
  assert.equal(names[names.length - 2], 'downed');
  // The lean (CONTRACT 5.2 rule 14), right after crouchT.
  assert.equal(names.indexOf('lean'), names.indexOf('crouchT') + 1);
  // The mantle (CONTRACT 5.2 rule 12) lives entirely in networked fields, right after the slide's.
  assert.deepEqual(names.slice(names.indexOf('slideDirZ') + 1, names.indexOf('slideDirZ') + 9), ['mantleTimer', 'mantleTotal', 'mantleX0', 'mantleY0', 'mantleZ0', 'mantleX1', 'mantleY1', 'mantleZ1']);
  const s = resetForSpawn(createPlayerState(1), 0, 0, 0, 0, { primary: 'kr7', secondary: 'p9', tactical: 'flash' });
  assert.equal(s.aiming, false);
  s.aiming = true;
  assert.equal(killPlayerState(s).aiming, false);
  const out = createSimOut();
  assert.equal(out.stepY, 0);
  assert.equal(out.shot.subTick, 0);
  for (const w of WEAPON_LIST) {
    for (const a of WEAPON_ANCHORS) assert.ok(w.anchors.includes(a), `${w.id} anchor ${a}`);
  }
  assert.ok(WEAPONS.hammer.anchors.includes('port') && WEAPONS.judge.anchors.includes('load'));
  assert.equal(WEAPONS.kr7.anchors.length, WEAPON_ANCHORS.length);
});

test('shared tuning tables used by several owners', () => {
  for (const team of [0, 1, 2]) {
    for (const k of ['fabric', 'gear', 'glove', 'armband']) assert.ok(Number.isInteger(TEAM_KIT[team][k]) && TEAM_KIT[team][k] <= 0xffffff, `TEAM_KIT[${team}].${k}`);
  }
  const order = [RENDER_ORDER.STATIC_DECAL, RENDER_ORDER.FX_DECAL, RENDER_ORDER.WATER, RENDER_ORDER.PARTICLES, RENDER_ORDER.SMOKE, RENDER_ORDER.NAME_TAG, RENDER_ORDER.VIEW_FLASH];
  assert.deepEqual(order, [...order].sort((a, b) => a - b), 'strictly layered');
  assert.equal(new Set(order).size, order.length);
  assert.ok(DECAL_OFFSET.FX > DECAL_OFFSET.STATIC && DECAL_OFFSET.STATIC > 0);
  assert.ok(CMD_CREDIT_PER_TICK > 1 && CMD_CREDIT_PER_TICK <= 1.1, 'a little more than one step per tick');
  assert.ok(CMD_CREDIT_MAX >= 5 && CMD_CREDIT_MAX < CMD_QUEUE_MAX);
  assert.ok(CMD_STARVE_GRACE_TICKS >= 2);
  assert.ok(INTERP_DELAY_MAX_MS > INTERP_DELAY_MS);
  assert.deepEqual([WS_CLOSE.VERSION, WS_CLOSE.ABUSE, WS_CLOSE.SHUTDOWN], [4001, 4008, 4009]);
});
