// Dev tool: run one all-bot match and draw where the bots walked on the map
// plan (shared/maps/plan.js), one SVG per storey. Ground-level tracks on the
// ground plan, upper-floor tracks on the upper plan; ALPHA warm, BRAVO cool
// (free-for-all: one hue per bot); a ring where a bot died, a dot wherever a
// bot spent a second without moving. Shows at a glance whether routes keep to
// the middle of corridors, whether a team spreads over the lanes, and whether
// the upper floors are used.
//
//   node server/bots/dev/tracemap.js <mapId> [--minutes=3] [--difficulty=regular] [--mode=tdm]
//        [--bots=8] [--seed=1] [--out=.shots/bots]
//   node tools/shot.mjs "file://$PWD/.shots/bots/trace-<mapId>-y0.svg" .shots/bots/trace-<mapId>-y0.png --width=1400 --height=1200 --wait=300
import { mkdirSync, writeFileSync } from 'node:fs';
import { initMaps, loadMap } from '../../../shared/maps/index.js';
import { mapPlanSvg } from '../../../shared/maps/plan.js';
import { runMatch } from './harness.js';
import { storeyOf } from '../nav/grid.js';

const args = { minutes: 3, difficulty: 'regular', mode: 'tdm', bots: 8, seed: 1, out: '.shots/bots' };
let mapId = 'testrange';
for (const a of process.argv.slice(2)) {
  const m = /^--([a-z]+)=(.*)$/.exec(a);
  if (!m) mapId = a;
  else if (m[1] in args) args[m[1]] = typeof args[m[1]] === 'number' ? Number(m[2]) : m[2];
}

await initMaps({ build: true });
const mapDef = await loadMap(mapId);
const { result, trace } = await runMatch({ mapDef, mode: args.mode, difficulty: args.difficulty, bots: args.bots, minutes: args.minutes, seed: args.seed, trace: true, coldNav: true });

const SCALE = 14;
const PAD = 2.5;
const HEAD = 34;
const b = mapDef.bounds;
const X = (x) => ((x - (b.min[0] - PAD)) * SCALE).toFixed(1);
const Z = (z) => ((z - (b.min[2] - PAD)) * SCALE + HEAD).toFixed(1);

function colour(id) {
  if (args.mode !== 'tdm') return `hsl(${(id * 47) % 360} 85% 62%)`;
  // Odd ids are ALPHA in the harness.
  return id % 2 === 1 ? `hsl(${18 + (id % 5) * 9} 95% ${52 + (id % 3) * 8}%)` : `hsl(${190 + (id % 5) * 11} 90% ${55 + (id % 3) * 8}%)`;
}

mkdirSync(args.out, { recursive: true });
for (const storey of [0, 1]) {
  const y = storey === 0 ? 0 : 3.2;
  const overlay = [];
  /** @type {Map<number, {pts: string[], last: number[]|null, still: number}>} */
  const tracks = new Map();
  let samples = 0;
  for (const [tick, id, x, py, z] of trace) {
    let t = tracks.get(id);
    if (!t) tracks.set(id, (t = { pts: [], last: null, still: 0, tick: 0 }));
    const here = storeyOf(py) === storey || (storey === 1 && storeyOf(py) === 2);
    // A gap in time is a death and a respawn; a change of storey ends the stroke on this plan.
    const jump = t.last && (tick - t.tick > 12 || Math.hypot(x - t.last[0], z - t.last[1]) > 3);
    if ((jump || !here) && t.pts.length > 1) overlay.push(`<polyline points="${t.pts.join(' ')}" fill="none" stroke="${colour(id)}" stroke-width="1.3" stroke-opacity="0.55" stroke-linejoin="round"/>`);
    if (jump && t.last && here && tick - t.tick > 12) overlay.push(`<circle cx="${X(t.last[0])}" cy="${Z(t.last[1])}" r="4.5" fill="none" stroke="${colour(id)}" stroke-width="1.6"/>`);
    if (jump || !here) t.pts = [];
    if (here) {
      t.pts.push(`${X(x)},${Z(z)}`);
      samples++;
      if (t.last && Math.hypot(x - t.last[0], z - t.last[1]) < 0.02) {
        if (++t.still === 10) overlay.push(`<circle cx="${X(x)}" cy="${Z(z)}" r="2.2" fill="${colour(id)}" fill-opacity="0.9"/>`);
      } else t.still = 0;
    }
    t.last = [x, z];
    t.tick = tick;
  }
  for (const [id, t] of tracks) if (t.pts.length > 1) overlay.push(`<polyline points="${t.pts.join(' ')}" fill="none" stroke="${colour(id)}" stroke-width="1.3" stroke-opacity="0.55" stroke-linejoin="round"/>`);
  const title = `${mapDef.name} ${storey === 0 ? 'ground' : 'upper floor'}: ${args.bots} ${args.difficulty} bots, ${args.mode}, ${result.liveMinutes} min, ${result.kills} kills, ${samples} samples here`;
  const svg = mapPlanSvg(mapDef, { y, scale: SCALE, labels: false, title }).replace('</svg>', `${overlay.join('\n')}\n</svg>`);
  const file = `${args.out}/trace-${mapId}-y${storey === 0 ? 0 : 3}.svg`;
  writeFileSync(file, svg);
  console.log(`${file}: ${samples} samples`);
}
console.log(`kills/min ${result.killsPerMinute}, accuracy ${result.accuracy} %, storey share ${result.storeyShare.join('/')} %, stuck ${result.stuckSeconds} s`);
