// The verdict of tools/bot-audit.mjs runs: the bots-2 targets (what a newcomer notices about recruit
// bots) and the guards that must hold, for one output folder or two side by side (before, after).
//
//   node tools/bot-audit-report.mjs --dirs=<dir>[,<dir2>]
//   node tools/bot-audit-report.mjs <dir> [<dir2>]        (the old positional form)
//
// Units: /bm = per bot-minute (a bot alive and on its feet, the probe left out). "Recruit cells" are the
// cells whose bots are recruits (7 or 8 of them, with or without a probe).
import { readdirSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseFlags, flag as flagAfter } from './lib/argv.mjs';

/**
 * The tool's argv (Tier 5.6: the shared dialect). --dirs=a,b wins over the positional
 * dirs; an empty result is the caller's usage error.
 * @param {string[]} argv @returns {{dirs: string[]}}
 */
export function resolveArgs(argv) {
  const flags = parseFlags(argv);
  const flagged = (typeof flags.dirs === 'string' && flags.dirs) || flagAfter(argv, 'dirs', null);
  if (flagged) return { dirs: String(flagged).split(',').map((s) => s.trim()).filter(Boolean) };
  return { dirs: argv.filter((a) => !a.startsWith('--')) };
}

const isMain = process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  const { dirs } = resolveArgs(process.argv.slice(2));
  if (dirs.length === 0) {
    console.error('usage: node tools/bot-audit-report.mjs --dirs=<dir>[,<dir2>] (or positional <dir> [<dir2>])');
    process.exit(2);
  }
  const load = (dir) => readdirSync(dir).filter((f) => f.endsWith('.json')).map((f) => JSON.parse(readFileSync(join(dir, f), 'utf8')));
  const sets = dirs.map(load);

  const q = (arr, p) => {
    if (!arr.length) return NaN;
    const s = [...arr].sort((a, b) => a - b);
    return s[Math.min(s.length - 1, Math.floor(p * s.length))];
  };
  const TIERS = ['recruit', 'regular', 'veteran'];
  const botMin = (r, label) => r.per.filter((p) => (label ? p.label === label : TIERS.includes(p.label))).reduce((a, p) => a + p.aliveMin, 0);
  const sum = (rs, f) => rs.reduce((a, r) => a + f(r), 0);
  const pct = (a, b) => (b ? (100 * a) / b : NaN);
  const fmt = (v, d = 1) => (typeof v === 'string' ? v : Number.isFinite(v) ? v.toFixed(d) : '-');

  /** Every measure, as [name, (runs) => value or string, decimals, target text]. */
  const rows = [];
  const section = (title) => rows.push([title]);
  const m = (name, f, d, target = '') => rows.push([name, f, d, target]);

  const recruitCells = (runs) => runs.filter((r) => r.mode === 'tdm' && r.tier === 'recruit');
  const recruitBm = (runs) => sum(recruitCells(runs), (r) => botMin(r));

  section('1 Headshots (recruit cells)');
  const lethal = (rs) => {
    const runs = recruitCells(rs);
    const kills = runs.flatMap((r) => r.kills);
    const direct = kills.filter((k) => k[8] === 'direct');
    return { moments: direct.length, hs: direct.filter((k) => k[5]).length };
  };
  m('headshot eliminations, % of lethal moments', (rs) => { const l = lethal(rs); return pct(l.hs, l.moments); }, 1, '<= 10');
  m('weak-human model: direct headshots % of its eliminations', (rs) => {
    const k = rs.filter((r) => r.mode === 'tdm').flatMap((r) => r.kills).filter((x) => x[0] === 'proxy');
    return pct(k.filter((x) => x[8] === 'direct' && x[5]).length, k.length);
  }, 1);
  const recruitHits = (rs) => recruitCells(rs).flatMap((r) => r.shots).filter((s) => s.label === 'recruit' && s.hit);
  m('head share of recruit hits on standing targets %', (rs) => { const h = recruitHits(rs); return pct(h.filter((s) => s.head).length, h.length); }, 1);
  m('  head hits aimed at the chest / all head hits', (rs) => { const h = recruitHits(rs).filter((s) => s.head); return `${h.filter((s) => s.aimZone === 1).length} / ${h.length}`; });
  m('  head share, first shot of a burst / later shots %', (rs) => {
    const h = recruitHits(rs).filter((s) => s.burst !== undefined);
    const a = h.filter((s) => s.burst <= 1);
    const b = h.filter((s) => s.burst > 1);
    return `${fmt(pct(a.filter((s) => s.head).length, a.length))} / ${fmt(pct(b.filter((s) => s.head).length, b.length))}`;
  });

  section('3 Footwork');
  const allBm = (rs) => sum(rs, (r) => botMin(r));
  m('strafe reversals (>3 flips in 2 s) in fights /bm, all', (rs) => sum(rs, (r) => r.oscEp.fight) / allBm(rs), 3, '<= 0.05');
  const stillAiming = (rs, tier, style) => sum(rs, (r) => Object.entries(r.stillEp).filter(([k]) => k.startsWith(`${tier}|aiming:${style}`)).reduce((a, [, v]) => a + v, 0));
  m('recruit standing still >= 3 s in a fight (STAND) /bm, recruit cells', (rs) => stillAiming(recruitCells(rs), 'recruit', 'STAND') / recruitBm(rs), 3, '~0.39 (halved)');
  m('  of which behind a scope /bm', (rs) => sum(recruitCells(rs), (r) => Object.entries(r.stillEp).filter(([k]) => k.startsWith('recruit|aiming:STAND') && k.endsWith(':scoped')).reduce((a, [, v]) => a + v, 0)) / recruitBm(rs), 3);
  for (const t of TIERS) {
    m(`  ${t}: still >= 3 s in a fight, any stance /bm, all`, (rs) => (stillAiming(rs, t, 'style') + stillAiming(rs, t, 'STAND')) / sum(rs, (r) => botMin(r, t)), 3);
  }

  section('4 Awareness');
  for (const t of TIERS) {
    m(`${t} shot from behind, idle: turned % / median ms`, (rs) => {
      const b = rs.flatMap((r) => r.blind).filter((x) => x.label === t && !x.fighting);
      const turned = b.filter((x) => x.turnedAt).map((x) => x.turnedAt - x.t0);
      return `${fmt(pct(turned.length, b.length), 0)} / ${fmt(q(turned, 0.5), 0)} (n=${b.length})`;
    });
  }
  m('frag caught within 6.5 m: fleeing / caught (all tiers)', (rs) => {
    const recs = rs.flatMap((r) => r.frag).flat().filter((x) => x.enemy === 1 && !x.out);
    return `${recs.filter((x) => x.fleeing).length} / ${recs.length}`;
  });

  section('Guards: tier table (all-bot cells)');
  for (const t of TIERS) {
    m(`${t}: notice p50 ms (free)`, (rs) => q(rs.flatMap((r) => r.react).filter((x) => x[0] === t && !x[6] && x[2] && x[3] >= 0).map((x) => x[3]), 0.5), 0);
    m(`${t}: first shot p50 ms (free)`, (rs) => q(rs.flatMap((r) => r.react).filter((x) => x[0] === t && !x[6] && x[2] && x[4] >= 0).map((x) => x[4]), 0.5), 0);
    m(`${t}: accuracy % at standing targets`, (rs) => { const s = rs.flatMap((r) => r.shots).filter((x) => x.label === t); return pct(s.filter((x) => x.hit).length, s.length); }, 1);
    m(`${t}: accuracy % (all shots)`, (rs) => { const s = rs.flatMap((r) => r.shots).filter((x) => x.label === t); return pct(s.filter((x) => x.hit).length, s.length); }, 1,
      { recruit: '6-12', regular: '12-22', veteran: '22-35' }[t]);
    for (const mode of ['tdm']) {
      m(`${t}: ${mode} eliminations per live minute`, (rs) => { const r2 = rs.filter((r) => r.probe === 'none' && r.mode === mode && r.tier === t); return sum(r2, (r) => r.kills.length) / sum(r2, (r) => r.liveMin); }, 1);
    }
  }
  section('Guards: what already holds');
  m('FIRE without sight (ticks)', (rs) => sum(rs, (r) => r.fireBlind), 0, '0');
  m('kills within 3 s of spawn, killer near that spawn', (rs) => rs.flatMap((r) => r.kills).filter((x) => x[2] < 3000 && x[4] >= 0 && x[4] < 15).length, 0, '0');
  m('clumped (3+ mates within 3 m, after 6 s) %', (rs) => pct(sum(rs, (r) => r.clumpedLate), sum(rs, (r) => r.clumpSamplesLate)), 2, '<= 0.4');
  for (const t of TIERS) {
    m(`${t}: idle (no target) / wall-push / orbit (other) /bm`, (rs) => {
      const bm = sum(rs, (r) => botMin(r, t));
      const idle = sum(rs, (r) => Object.entries(r.stillEp).filter(([k]) => k.startsWith(`${t}|`) && !/aiming|holding|in cover/.test(k)).reduce((a, [, v]) => a + v, 0));
      const push = sum(rs, (r) => Object.entries(r.pushEp).filter(([k]) => k.startsWith(`${t}|`)).reduce((a, [, v]) => a + v, 0));
      const orbit = sum(rs, (r) => Object.entries(r.orbitCat || {}).filter(([k]) => k.startsWith(`${t}|`) && k.includes('other')).reduce((a, [, v]) => a + v, 0));
      return `${fmt(idle / bm, 3)} / ${fmt(push / bm, 3)} / ${fmt(orbit / bm, 3)}`;
    });
  }
  m('frozen newcomer at its spawn: deaths (within 3 s of spawning)', (rs) => {
    const k = rs.filter((r) => r.probe === 'idle').flatMap((r) => r.kills.filter((x) => x[0] === 'idle'));
    return `${k.length} (${k.filter((x) => x[2] < 3000).length})`;
  });
  m('frozen newcomer mid-map: deaths per minute / median life s', (rs) => {
    const r2 = rs.filter((r) => r.probe === 'mid');
    const k = r2.flatMap((r) => r.kills.filter((x) => x[0] === 'mid'));
    return `${fmt(k.length / sum(r2, (r) => r.liveMin), 2)} / ${fmt(q(k.map((x) => x[2] / 1000), 0.5), 0)}`;
  });
  m('weak-human model: kills / deaths (K/D)', (rs) => {
    const p = rs.filter((r) => r.probe === 'proxy').map((r) => r.per.find((x) => x.label === 'proxy'));
    const k = p.reduce((a, x) => a + x.kills, 0);
    const d = p.reduce((a, x) => a + x.deaths, 0);
    return `${k} / ${d} (${fmt(k / Math.max(1, d), 2)})`;
  });
  m('brain errors', (rs) => sum(rs, (r) => r.errors.length), 0, '0');

  // ---------------------------------------------------------------------------- print
  const W = 68;
  console.log(`${'measure'.padEnd(W)} ${dirs.map((d, i) => (i === 0 ? 'A' : 'B').padStart(16)).join(' ')}  target`);
  dirs.forEach((d, i) => console.log(`  ${i === 0 ? 'A' : 'B'} = ${d} (${sets[i].length} runs, ${fmt(sum(sets[i], (r) => r.liveMin), 0)} live min)`));
  for (const row of rows) {
    if (row.length === 1) {
      console.log(`\n== ${row[0]}`);
      continue;
    }
    const [name, f, d, target] = row;
    console.log(`${name.padEnd(W)} ${sets.map((rs) => fmt(f(rs), d).padStart(16)).join(' ')}  ${target || ''}`);
  }
}
