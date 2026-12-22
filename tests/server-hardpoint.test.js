// Stronghold as COD-style Hardpoint (CONTRACT 6.11, PROTOCOL 33): the active hill cycles every
// 60 s through the map's declared hardpoints (3-4 zones), the next hill is announced 10 s early
// (`sitechange`, warn), scoring is 1 pt/s for sole presence in the ACTIVE hill only, and the
// first side to the limit (60/120/180, 120 by default) wins. MatchInfo.site tells a joiner
// where the hill is; the minimap, the HUD line and the world ring show it to both sides.
import { canStubCss } from './support/cssStub.js';
import { test, before } from 'node:test';
import assert from 'node:assert/strict';


import { createHarness } from '../server/testkit.js';
import { initMaps, getMap, MAP_IDS } from '../shared/maps/index.js';
import { validateMap } from '../shared/maps/validate.js';
import { createBotApi } from '../server/botApi.js';
import { siteInfo, activeHardpoint } from '../server/modes/stronghold.js';
import {
  PHASE, TEAM, PREROUND_MS, SPAWN_PROTECTION, PROTOCOL_VERSION, SCORE_LIMITS,
  DEFAULT_SCORE_LIMIT, HARDPOINT_MS, HARDPOINT_WARN_MS,
} from '../shared/constants.js';
import { packEvent, unpackEvent, EVENT_CODES } from '../shared/protocol.js';

before(async () => { await initMaps({ build: true }); });
const LIVE_AFTER = PREROUND_MS / 1000 + SPAWN_PROTECTION + 0.3;

const centre = (r) => ({ x: (r.min[0] + r.max[0]) / 2, z: (r.min[1] + r.max[1]) / 2 });
const inside = (r, x, z) => x >= r.min[0] && x <= r.max[0] && z >= r.min[1] && z <= r.max[1];

function start(seed) {
  const h = createHarness({ humans: 2, settings: { mode: 'sitehold', botCount: 0 }, seed });
  h.run(LIVE_AFTER);
  assert.equal(h.match.phase, PHASE.LIVE);
  return h;
}

function sides(h) {
  const out = { [TEAM.ALPHA]: [], [TEAM.BRAVO]: [] };
  for (const c of h.clients) {
    const p = h.player(c);
    if (p && out[p.state.team]) out[p.state.team].push(p);
  }
  return out;
}

function place(p, x, z) {
  Object.assign(p.state, { x, y: 0, z, vx: 0, vy: 0, vz: 0, onGround: true });
}

/** Record every sitechange the match emits (snapshot delivery consumes match.events). */
function tapSitechanges(h) {
  const seen = [];
  const emit = h.match.emit.bind(h.match);
  h.match.emit = (ev) => {
    if (ev.type === 'sitechange') seen.push({ ...ev });
    emit(ev);
  };
  return seen;
}

/** A point of the first hill (the active one for the harness's seed order may differ: place by info). */
function activeCentre(h) {
  return centre(activeHardpoint(h.match));
}

test('every shipped map declares 3-4 hardpoints that are its zones, in bounds', () => {
  for (const id of MAP_IDS) {
    const def = getMap(id);
    const hills = def.hardpoints || [];
    assert.ok(hills.length >= 3 && hills.length <= 4, `${id}: ${hills.length} hardpoints`);
    const ids = new Set(hills.map((s) => s.id));
    assert.equal(ids.size, hills.length, `${id}: hardpoint ids unique`);
    for (const hill of hills) {
      const zone = def.zones.find((z) => z.id === hill.id);
      assert.ok(zone, `${id}: hardpoint ${hill.id} is a zone of the map`);
      assert.deepEqual([hill.min, hill.max], [zone.min, zone.max], `${id}: ${hill.id} rect is the zone rect`);
      assert.ok(hill.min[0] >= def.bounds.min[0] && hill.max[0] <= def.bounds.max[0]
        && hill.min[1] >= def.bounds.min[2] && hill.max[1] <= def.bounds.max[2], `${id}: ${hill.id} in bounds`);
    }
    assert.ok(def.sites[0], `${id}: Demolition site unchanged`);
  }
});

test('validateMap: hardpoints, when declared, need at least 3 in-bounds unique rects', () => {
  const def = getMap('testrange');
  const two = { ...def, hardpoints: def.hardpoints.slice(0, 2) };
  assert.ok(validateMap(two).some((p) => /hardpoint/.test(p)), 'two hardpoints is a problem');
  const out = { ...def, hardpoints: [...def.hardpoints.slice(0, 3), { id: 'x', name: 'X', min: [9999, 9999], max: [10001, 10001] }] };
  assert.ok(validateMap(out).some((p) => /hardpoint/.test(p)), 'an out-of-bounds hardpoint is a problem');
  const dup = { ...def, hardpoints: [...def.hardpoints.slice(0, 3), def.hardpoints[0]] };
  assert.ok(validateMap(dup).some((p) => /hardpoint/.test(p)), 'a duplicate hardpoint id is a problem');
  assert.ok(!validateMap(def).some((p) => /hardpoint/.test(p)), 'the shipped map is clean');
  const none = { ...def, hardpoints: [] };
  assert.ok(!validateMap(none).some((p) => /hardpoint/.test(p)), 'a pad with none declared is left alone');
});

test('limits: Stronghold is first to 120 by default (60/120/180), PROTOCOL 38+', () => {
  assert.deepEqual([...SCORE_LIMITS.sitehold], [60, 120, 180]);
  assert.equal(DEFAULT_SCORE_LIMIT.sitehold, 120);
  assert.ok(PROTOCOL_VERSION >= 38, '38: team voice chat; 37: the contextual ping (contextPing); 36: party squads; 35: the economy message gains hasDefuseKit (6.9); 34: teammate revive');
});

test('players present at the start receive the first hill clock as soon as Stronghold goes live', () => {
  const h = createHarness({ humans: 2, settings: { mode: 'sitehold', botCount: 0 } });
  assert.equal(h.match.getInfo().site.rotatesAt, 0);
  h.run(PREROUND_MS / 1000 + 0.3);
  assert.equal(h.match.phase, PHASE.LIVE);
  const hill = siteInfo(h.match);
  for (const c of h.clients) {
    const events = c.events.filter((e) => e.type === 'sitechange');
    assert.equal(events.length, 1);
    const [e] = events;
    assert.deepEqual([e.site, e.next, e.warn, e.rotatesAt], [hill.index, hill.nextIndex, false, hill.rotatesAt]);
    assert.equal(e.rotatesAt, Math.round(h.match.liveStartedAt + HARDPOINT_MS));
  }
});

test('MatchInfo.site: the active hill for a joiner in Stronghold, null elsewhere', () => {
  const h = start();
  const info = h.match.getInfo();
  const hill = activeHardpoint(h.match);
  assert.ok(info.site, 'sitehold carries its site');
  assert.equal(info.site.id, hill.id);
  assert.deepEqual(info.site.min, hill.min);
  assert.deepEqual(info.site.max, hill.max);
  assert.equal(info.site.index, h.match.mapDef.hardpoints.indexOf(hill));
  assert.ok(info.site.nextId && info.site.nextId !== info.site.id, 'the next hill is named');
  assert.equal(info.site.rotatesAt, Math.round(h.match.siteRot.rotatesAt));
  assert.ok(info.site.rotatesAt > h.match.time, 'the rotation clock is running');
  assert.equal(info.site.inRelocation, false);

  const tdm = createHarness({ humans: 2, settings: { mode: 'tdm', botCount: 0 } });
  assert.equal(tdm.match.getInfo().site, null, 'no site outside Stronghold');
  assert.equal(siteInfo(tdm.match), null);
});

test('dispose empties the Stronghold rotation, keeps its scalars and getInfo still answers', () => {
  const h = start();
  const rot = h.match.siteRot;
  const control = h.match.siteControl;
  assert.ok(rot.order.length > 0);
  h.match.dispose();
  assert.equal(h.match.ended, true);
  assert.equal(rot.order.length, 0, 'the rotation order is emptied');
  assert.equal(h.match.siteRot, rot, 'the rotation object stays');
  assert.equal(h.match.siteControl, control, 'the hold scalars stay');
  assert.ok(h.match.getInfo().site?.id, 'the retained match still answers getInfo');
});

test('rotation is deterministic for the match seed and cycles without repeats', () => {
  const a = start();
  const b = start();
  // The room draws each match's seed from its CSPRNG; pin both matches to one seed and let the
  // rotation be made again from it (siteRot null = not made yet).
  a.match.seed = 777; a.match.siteRot = null;
  b.match.seed = 777; b.match.siteRot = null;
  assert.equal(siteInfo(a.match).id, siteInfo(b.match).id, 'same seed, same first hill');
  assert.deepEqual(a.match.siteRot.order, b.match.siteRot.order, 'and the same whole order');
  const hills = a.match.mapDef.hardpoints;
  const order = a.match.siteRot.order.map((i) => hills[i].id);
  assert.deepEqual(new Set(order).size, hills.length, 'the order visits every hill once');
  assert.equal(order.length, hills.length);
});

test('the 10 s warning fires with the next hill; the previous hill still scores during it', () => {
  const h = start();
  const rot = h.match.siteRot;
  const first = activeHardpoint(h.match);
  const alpha = sides(h)[TEAM.ALPHA][0];
  const bravo = sides(h)[TEAM.BRAVO][0];
  const at = (r) => centre(r);
  const awayPt = h.match.mapDef.spawns.alpha.find((s) => !h.match.mapDef.hardpoints.some((x) => inside(x, s.x, s.z))) || h.match.mapDef.spawns.alpha[0];
  const seen = tapSitechanges(h);
  place(bravo, awayPt.x, awayPt.z);
  // Run to a second before the warning window opens: nothing yet.
  h.run(Math.max(0, (rot.rotatesAt - HARDPOINT_WARN_MS - 1000 - h.match.time) / 1000));
  assert.equal(seen.length, 0, 'no warning before T-10s');
  place(alpha, at(first).x, at(first).z);
  h.run(7);
  const warns = seen.filter((e) => e.warn);
  assert.equal(warns.length, 1, 'one warning event');
  assert.equal(warns[0].site, h.match.mapDef.hardpoints.indexOf(first), 'warning names the still-active hill');
  assert.notEqual(warns[0].next, warns[0].site, 'and the hill it moves to');
  assert.equal(warns[0].rotatesAt, Math.round(rot.rotatesAt));
  assert.ok(h.match.teamScores[0] >= 4, `the old hill scores through the warning (${h.match.teamScores[0]})`);
  assert.equal(siteInfo(h.match).inRelocation, true);
});

test('at T the hill switches: only the new hill scores, hold progress resets', () => {
  const h = start();
  const rot = h.match.siteRot;
  const first = activeHardpoint(h.match);
  const firstIdx = h.match.mapDef.hardpoints.indexOf(first);
  const alpha = sides(h)[TEAM.ALPHA][0];
  const bravo = sides(h)[TEAM.BRAVO][0];
  const awayPt = h.match.mapDef.spawns.alpha.find((s) => !h.match.mapDef.hardpoints.some((x) => inside(x, s.x, s.z))) || h.match.mapDef.spawns.alpha[0];
  const seen = tapSitechanges(h);
  place(bravo, awayPt.x, awayPt.z);
  place(alpha, centre(first).x, centre(first).z);
  h.run(Math.max(0, (rot.rotatesAt - h.match.time) / 1000) + 0.3);
  const switches = seen.filter((e) => e.warn === false);
  assert.equal(switches.length, 1, 'one switch event');
  assert.notEqual(switches[0].site, firstIdx, 'the site moved');
  assert.equal(switches[0].site, h.match.mapDef.hardpoints.indexOf(activeHardpoint(h.match)));
  assert.equal(switches[0].rotatesAt, Math.round(rot.rotatesAt));
  assert.ok(rot.rotatesAt > h.match.time && rot.rotatesAt <= h.match.time + HARDPOINT_MS + 1000, 'the next rotation is a minute out');
  // Standing in the OLD hill now scores nothing.
  const held = h.match.teamScores[0];
  place(alpha, centre(first).x, centre(first).z);
  h.run(2.5);
  assert.equal(h.match.teamScores[0], held, 'the old hill is dead');
  // Standing in the NEW hill scores again.
  const c = activeCentre(h);
  place(alpha, c.x, c.z);
  h.run(1.5);
  assert.ok(h.match.teamScores[0] > held, 'the new hill scores');
});

test('sitechange wire: code 32, indices + warning + rotatesAt round-trip', () => {
  assert.equal(EVENT_CODES.sitechange, 32);
  const ev = { type: 'sitechange', tick: 100, site: 2, next: 0, warn: true, rotatesAt: 1234567 };
  const packed = packEvent(ev, 100);
  assert.equal(packed[0], 32);
  const back = unpackEvent(packed, 100, 900000);
  assert.equal(back.type, 'sitechange');
  assert.equal(back.site, 2);
  assert.equal(back.next, 0);
  assert.equal(back.warn, true);
  assert.equal(back.rotatesAt, 1234567);
});

test('botApi objective: Stronghold reports the ACTIVE hill, its next and the rotation clock', () => {
  const h = start();
  const api = createBotApi(h.match);
  const o = api.objective();
  const hill = activeHardpoint(h.match);
  assert.equal(o.mode, 'sitehold');
  assert.equal(o.site, hill, 'bots errand to the active hill rect');
  assert.ok(o.nextSite && o.nextSite.id !== hill.id, 'and know the next hill');
  assert.equal(typeof o.rotatesAt, 'number');
  assert.equal(o.rotatesAt, Math.round(h.match.siteRot.rotatesAt));
  assert.equal(typeof o.inRelocation, 'boolean');
});

// ------------------------------------------------------------- client pure --
const { siteLine, hardpointLetter } = await import('../client/src/ui/hud/site.js');

test('HUD site line: HOLD SITE <letter> with the countdown; relocation names the next hill', () => {
  const now = 100000;
  const live = { id: 'b', name: 'BETA', index: 1, nextIndex: 2, rotatesAt: now + 42000, inRelocation: false };
  const line = siteLine(live, now);
  assert.match(line.word, /HOLD SITE B/);
  assert.equal(line.clock, '0:42');
  const moving = { ...live, inRelocation: true, rotatesAt: now + 9000 };
  const warn = siteLine(moving, now);
  assert.match(warn.word, /SITE MOVES TO C IN 9s/);
  assert.equal(hardpointLetter(0), 'A');
  assert.equal(hardpointLetter(3), 'D');
  assert.equal(siteLine(null, now), null);
});
