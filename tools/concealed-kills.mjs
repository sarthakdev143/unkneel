#!/usr/bin/env node
// Killed by a bot you could not see? Headless: all-bot matches in process (the real server Match,
// the real bots, a synthetic clock), and every gun kill judged from the two bodies as they were the
// tick before it: from the victim's eye to the killer's head, chest and legs.
//
//   unseen     no part of the killer in sight (CollisionWorld.sightLine: solids and sight blockers)
//   concealed  unseen, yet a bullet's line (lineOfSight) reaches a part: only concealment hid him,
//              a bush, cloth, a sign panel (CONTRACT 5.1)
//   blind      the killer could see no part of the victim either (should stay near 0)
//
//   node tools/concealed-kills.mjs [--maps=drydock,sandhaven,railyard] [--seeds=1,2,3,4] [--minutes=6]
//        [--bots=8] [--mode=tdm] [--difficulty=regular] [--see-through] [--list]
//
// --see-through gives the bots the old vision for comparison: sight blockers do not stop their eyes
// (nor the spawn checks); the judging of kills is unchanged. --list prints every unseen kill.
// Dev tool only: it reaches into server/match.js, which the bots module never does.
import { initMaps, loadMap } from '../shared/maps/index.js';
import { TICK_MS, PHASE, TEAM, ZONE } from '../shared/constants.js';
import { CAUSE_IDS, WEAPONS } from '../shared/weapons.js';
import { botLoadout } from '../shared/loadouts.js';
import { getEyePos, zoneCenter } from '../shared/pose.js';
import * as bots from '../server/bots/index.js';
import { ensureNav } from '../server/bots/nav/cache.js';
import { Match } from '../server/match.js';

const flags = Object.fromEntries(process.argv.slice(2).filter((a) => a.startsWith('--')).map((a) => {
  const i = a.indexOf('=');
  return i === -1 ? [a.slice(2), true] : [a.slice(2, i), a.slice(i + 1)];
}));
const maps = String(flags.maps || 'drydock,sandhaven,railyard').split(',');
const seeds = String(flags.seeds || '1,2,3,4').split(',').map(Number);
const minutes = Number(flags.minutes || 6);
const count = Number(flags.bots || 8);
const mode = String(flags.mode || 'tdm');
const difficulty = String(flags.difficulty || 'regular');

await initMaps({ build: true });
const ZONES = [ZONE.HEAD, ZONE.TORSO, ZONE.LIMB];
const eye = { x: 0, y: 0, z: 0 };
const pt = { x: 0, y: 0, z: 0 };
const snap = (s) => ({ x: s.x, y: s.y, z: s.z, yaw: s.yaw, crouchT: s.crouchT, lean: s.lean });

/** Which of `to`'s head, chest and legs the eye of `from` sees: [sightLine count, lineOfSight count]. */
function view(world, from, to) {
  getEyePos(eye, from);
  let sight = 0;
  let bullet = 0;
  for (const z of ZONES) {
    zoneCenter(pt, to.x, to.y, to.z, to.crouchT, z, to.yaw, to.lean);
    if (world.sightLine(eye.x, eye.y, eye.z, pt.x, pt.y, pt.z)) sight++;
    if (world.lineOfSight(eye.x, eye.y, eye.z, pt.x, pt.y, pt.z)) bullet++;
  }
  return [sight, bullet];
}

console.log(`${flags['see-through'] ? 'bots see through sight blockers (old vision)' : 'bots see as players do'}; ${count} ${difficulty} bots, ${mode}, ${minutes} min x seeds ${seeds.join(',')}`);
console.log('map          gun kills   unseen        concealed     blind');
for (const mapId of maps) {
  const mapDef = await loadMap(mapId);
  const row = { gun: 0, unseen: 0, concealed: 0, blind: 0 };
  const listed = [];
  for (const seed of seeds) {
    const settings = { mapId, mode, scoreLimit: 100000, timeLimit: 600, botCount: count, botDifficulty: difficulty, public: false };
    let time = 1000;
    const match = new Match(null, { mapDef, settings, seed, startTime: time, bots });
    const world = match.world;
    // The judge keeps its own eyes when the bots are given the old ones.
    const sightBlocked = world.sightBlocked.bind(world);
    const judge = { sightLine: (...a) => world.lineOfSight(...a) && !sightBlocked(...a), lineOfSight: (...a) => world.lineOfSight(...a) };
    if (flags['see-through']) world.sightBlocked = () => false;
    const players = [];
    for (let i = 1; i <= count; i++) {
      const team = mode === 'tdm' ? (i % 2 === 1 ? TEAM.ALPHA : TEAM.BRAVO) : TEAM.NONE;
      players.push(match.addPlayer({ id: i, name: bots.BOT_NAMES[i - 1], team, isBot: true, loadout: botLoadout(i), conn: null, loaded: true }));
    }
    ensureNav(world, mapDef);
    let prev = new Map();
    const emit = match.emit.bind(match);
    match.emit = (ev) => {
      if (ev.type === 'kill' && ev.killer && ev.killer !== ev.victim && WEAPONS[CAUSE_IDS[ev.cause]]) {
        const k = prev.get(ev.killer);
        const v = prev.get(ev.victim);
        if (k && v) {
          row.gun++;
          const [seen, reach] = view(judge, v, k);
          if (seen === 0) {
            row.unseen++;
            if (reach > 0) row.concealed++;
            if (flags.list) listed.push(`  seed ${seed} tick ${match.tick}: ${ev.killer} -> ${ev.victim} ${CAUSE_IDS[ev.cause]} ${Math.hypot(k.x - v.x, k.z - v.z).toFixed(1)} m${reach > 0 ? ' (concealed)' : ''}, killer at ${[k.x, k.y, k.z].map((n) => n.toFixed(1))} crouch ${k.crouchT.toFixed(1)}`);
          }
          if (view(judge, k, v)[0] === 0) row.blind++;
        }
      }
      emit(ev);
    };
    const want = Math.round((minutes * 60000) / TICK_MS);
    let live = 0;
    for (let guard = want + 4000; live < want && guard-- > 0 && !match.ended; ) {
      time += TICK_MS;
      match.step(time);
      if (match.phase === PHASE.POST) break;
      const next = new Map();
      for (const p of players) next.set(p.id, snap(p.state));
      prev = next;
      if (match.phase === PHASE.LIVE) live++;
    }
    match.dispose();
    // The world is shared by every match on this map (server/match.js): give it its own eyes back.
    delete world.sightBlocked;
  }
  const pct = (n) => `${n} (${((100 * n) / Math.max(1, row.gun)).toFixed(1)}%)`.padEnd(14);
  console.log(`${mapId.padEnd(12)} ${String(row.gun).padStart(9)}   ${pct(row.unseen)}${pct(row.concealed)}${pct(row.blind)}`);
  for (const line of listed) console.log(line);
}
