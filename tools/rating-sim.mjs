// The skill curve, simulated end to end through the real server (CONTRACT 6.7 "Skill rating"): a
// brand-new guest plays Quick Play after Quick Play on an in-process RoomManager with an in-memory
// accounts store. Each match's bots are whatever the server gives (Match.botDifficultyFor), its
// fights are settled by a duel model (a fight between ratings a and b goes to a with the Elo
// probability), every kill goes through scoring.killPlayer, and the match ends and is recorded as a
// real one (buildMatchReport -> accounts.recordMatch). The player is strong for a stretch, then
// weak: the table shows the hidden rating and the bot mix rise, then fall back.
//   node tools/rating-sim.mjs [--strong 11] [--weak 10] [--skill 1500] [--low 650] [--seed 7] [--out file.txt]
// No sockets, no port, no browser.
import { writeFileSync } from 'node:fs';
import { RoomManager } from '../server/roomManager.js';
import { fakeConn } from '../server/testkit.js';
import { testAccounts } from '../server/accounts/testkit.js';
import { BOT_RATING, RATING } from '../server/accounts/rating.js';
import { killPlayer } from '../server/scoring.js';
import { initMaps } from '../shared/maps/index.js';
import { C2S } from '../shared/protocol.js';
import { PHASE, PREROUND_MS, TICK_MS } from '../shared/constants.js';
import { endMatchNow } from './lib/endMatch.mjs';
import { mulberry32 } from '../shared/math.js';

const arg = (name, fallback) => {
  const at = process.argv.indexOf(`--${name}`);
  return at > 0 ? process.argv[at + 1] : fallback;
};
const STRONG = Number(arg('strong', 11));
const WEAK = Number(arg('weak', 10));
const SKILL = Number(arg('skill', 1500));
const LOW = Number(arg('low', 650));
const FIGHTS = 70;
const rnd = mulberry32(Number(arg('seed', 7)));

await initMaps({ build: true });
const t = await testAccounts();
const clock = { t: 5000.01 };
const manager = new RoomManager({ now: () => clock.t, random: mulberry32(11), accounts: t.accounts });
const pump = (seconds) => {
  for (let i = 0, n = Math.round((seconds * 1000) / TICK_MS); i < n; i++) {
    clock.t += TICK_MS;
    manager.pump(clock.t);
  }
};
const settle = () => new Promise((r) => setImmediate(r));

const conn = fakeConn();
t.accounts.bindHello(conn);
const rows = [];

async function playOne(n, skill) {
  manager.handle(conn, { t: C2S.QUICK_PLAY, name: 'Newcomer' });
  const room = manager.get(conn.roomCode);
  manager.handle(conn, { t: C2S.LOADED });
  pump(PREROUND_MS / 1000 + 0.5);
  const m = room.match;
  const people = [...m.players.values()].filter((p) => p.hasEntity);
  const me = m.players.get(conn.playerId);
  const strength = (p) => (p === me ? skill : BOT_RATING[p.botDifficulty]);
  const mix = { recruit: 0, regular: 0, veteran: 0 };
  for (const p of people) if (p !== me) mix[p.botDifficulty]++;
  const before = conn.skill;
  for (let f = 0; f < FIGHTS; f++) {
    const a = people[Math.floor(rnd() * people.length)];
    const foes = people.filter((p) => p.room.team !== a.room.team);
    const b = foes[Math.floor(rnd() * foes.length)];
    const pa = 1 / (1 + 10 ** ((strength(b) - strength(a)) / 400));
    const [winner, loser] = rnd() < pa ? [a, b] : [b, a];
    killPlayer(m, loser, winner.id, 'kr7', false, loser.state.x, loser.state.y, loser.state.z);
  }
  // Ten counted minutes, then the end of the match and its record.
  m.liveStartedAt -= 600000;
  for (const p of m.players.values()) p.joinedAt -= 600000;
  endMatchNow(m, 20);
  for (let i = 0; i < 20 && m.phase !== PHASE.POST; i++) pump(0.1);
  await settle();
  const after = conn.skill;
  rows.push({
    n, guided: m.guided, form: skill >= 1000 ? 'strong' : 'weak', kd: `${me.score.kills}/${me.score.deaths}`,
    from: before.rating, to: after.rating, rd: after.rd, mix,
  });
  manager.handle(conn, { t: C2S.LEAVE_ROOM });
  // A minute on the Debrief and Home before the next PLAY (the join and room budgets are per 30 s).
  clock.t += 60000;
  manager.pump(clock.t);
}

let n = 0;
for (let i = 0; i < STRONG + 1; i++) await playOne(++n, SKILL);
for (let i = 0; i < WEAK; i++) await playOne(++n, LOW);

const tierWord = (mix) => `R${mix.recruit} G${mix.regular} V${mix.veteran}`;
const lines = [
  `Skill curve simulation: a new guest (rating ${RATING.START}, rd ${RATING.START_RD}) plays ${STRONG + 1} matches at true skill ${SKILL}, then ${WEAK} at ${LOW}.`,
  `Bot marks: recruit ${BOT_RATING.recruit}, regular ${BOT_RATING.regular}, veteran ${BOT_RATING.veteran}. Bots: R recruit, G regular, V veteran (7 a match).`,
  '',
  ' #  form    K/D    rating before -> after   rd    bots this match',
  ...rows.map((r) => `${String(r.n).padStart(2)}  ${(r.guided ? 'guided' : r.form).padEnd(6)}  ${r.kd.padEnd(5)}  ${r.from.toFixed(0).padStart(5)} -> ${r.to.toFixed(0).padStart(5)}        ${r.rd.toFixed(0).padStart(3)}   ${tierWord(r.mix)}`),
];
const text = lines.join('\n');
console.log(text);
const out = arg('out', '');
if (out) writeFileSync(out, `${text}\n`);
t.accounts.close();
process.exit(0);
