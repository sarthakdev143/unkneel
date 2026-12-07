// What a public match on its summary (PHASE.POST) costs the machine that hosts it: N public
// rooms (one human, seven real bots each, as Quick Play opens them) are played to LIVE, timed for a while, then ended and
// timed again on their summaries. In process on a synthetic clock, with no sockets.
//   node tools/post-cost.mjs [--rooms 8] [--seconds 10] [--root <a checkout to measure, e.g. main>]
// The same script measures another checkout (--root) so a before / after needs no second copy.
import { pathToFileURL } from 'node:url';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { endMatchNow } from './lib/endMatch.mjs';

const arg = (name, fallback) => {
  const at = process.argv.indexOf(`--${name}`);
  return at > 0 ? process.argv[at + 1] : fallback;
};
const ROOT = resolve(arg('root', resolve(dirname(fileURLToPath(import.meta.url)), '..')));
const ROOMS = Number(arg('rooms', 8));
const SECONDS = Number(arg('seconds', 10));
const load = (rel) => import(pathToFileURL(resolve(ROOT, rel)).href);

const { RoomManager } = await load('server/roomManager.js');
const { fakeConn } = await load('server/testkit.js');
const { initMaps } = await load('shared/maps/index.js');
const { C2S } = await load('shared/protocol.js');
const { TICK_MS, PHASE, PREROUND_MS } = await load('shared/constants.js');
const bots = await load('server/bots/index.js');
await initMaps({ build: true });

const clock = { t: 1000 };
const manager = new RoomManager({ now: () => clock.t, bots });
const conns = [];
for (let i = 0; i < ROOMS; i++) {
  const c = fakeConn(`198.51.100.${i + 1}`);
  // A public room like Quick Play's (a Quick Play would join the first one), started at once.
  manager.handle(c, { t: C2S.CREATE_ROOM, name: `Bench ${i + 1}`, settings: { isPublic: true, botCount: 7 } });
  manager.handle(c, { t: C2S.START_MATCH });
  manager.handle(c, { t: C2S.LOADED });
  conns.push(c);
}
const rooms = [...new Set(conns.map((c) => manager.get(c.roomCode)))];
if (rooms.length !== ROOMS) throw new Error(`expected ${ROOMS} rooms, got ${rooms.length}`);

/** Pump `ms` of server time tick by tick; the CPU it took, in ms. */
function pump(ms) {
  for (const c of conns) {
    c.frames.length = 0;
    c.cursor = 0;
  }
  const cpu0 = process.cpuUsage();
  const t0 = performance.now();
  for (let t = 0; t < ms; t += TICK_MS) {
    clock.t += TICK_MS;
    manager.pump(clock.t);
  }
  const cpu = process.cpuUsage(cpu0);
  const frames = conns.reduce((n, c) => n + c.frames.length, 0);
  return { cpuMs: (cpu.user + cpu.system) / 1000, wallMs: performance.now() - t0, frames };
}

pump(PREROUND_MS + 2000);
if (!rooms.every((r) => r.match && r.match.phase === PHASE.LIVE)) throw new Error('not every match went live');
const live = pump(SECONDS * 1000);
for (const r of rooms) endMatchNow(r.match, TICK_MS);
pump(200);
if (!rooms.every((r) => r.match && r.match.phase === PHASE.POST)) throw new Error('not every match reached its summary');
const post = pump(SECONDS * 1000);
const row = (label, m) => `${label.padEnd(16)} cpu ${m.cpuMs.toFixed(1).padStart(8)} ms   (${(m.cpuMs / SECONDS).toFixed(2)} ms per second)   frames sent ${m.frames}`;
console.log(`${ROOMS} public rooms (1 human + 7 bots each), ${SECONDS} s of server time, ${ROOT}`);
console.log(row('live', live));
console.log(row('on the summary', post));
console.log(`summary / live: ${((post.cpuMs / live.cpuMs) * 100).toFixed(1)} %`);
