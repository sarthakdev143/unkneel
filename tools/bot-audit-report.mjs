// The verdict of tools/bot-audit.mjs runs: the bots-2 targets (what a newcomer notices about recruit
// bots in RISE) and the guards that must hold, for one output folder or two side by side (before, after).
//
//   node tools/bot-audit-report.mjs <dir> [<dir2>]
//
// Units: /bm = per bot-minute (a bot alive and on its feet, the probe left out). "Recruit cells" are the
// RISE cells whose bots are recruits (7 or 8 of them, with or without a probe).
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

const dirs = process.argv.slice(2).filter((a) => !a.startsWith('--'));
if (dirs.length === 0) {
  console.error('usage: node tools/bot-audit-report.mjs <dir> [<dir2>]');
  process.exit(2);
}
// Audit cells only (a rise-rate.json may share the folder).
const load = (dir) => readdirSync(dir).filter((f) => f.endsWith('.json')).map((f) => JSON.parse(readFileSync(join(dir, f), 'utf8'))).filter((r) => r.per);
const sets = dirs.map(load);

const q = (arr, p) => {
  if (!arr.length) return NaN;
  const s = [...arr].sort((a, b) => a - b);
  return s[Math.min(s.length - 1, Math.floor(p * s.length))];
};
const TIERS = ['recruit', 'regular', 'veteran'];
const botMin = (r, label) => r.per.filter((p) => (label ? p.label === label : TIERS.includes(p.label))).reduce((a, p) => a + p.aliveMin - p.downedMin, 0);
const sum = (rs, f) => rs.reduce((a, r) => a + f(r), 0);
const pct = (a, b) => (b ? (100 * a) / b : NaN);
const fmt = (v, d = 1) => (typeof v === 'string' ? v : Number.isFinite(v) ? v.toFixed(d) : '-');

/** Every measure, as [name, (runs) => value or string, decimals, target text]. */
const rows = [];
const section = (title) => rows.push([title]);
const m = (name, f, d, target = '') => rows.push([name, f, d, target]);

const recruitCells = (runs) => runs.filter((r) => r.mode === 'rise' && r.tier === 'recruit');
const recruitBm = (runs) => sum(recruitCells(runs), (r) => botMin(r));
const recruitDowns = (runs) => recruitCells(runs).flatMap((r) => r.downs).filter((d) => d.end !== 'open');

// ---------------------------------------------------------------------------- bots-3 measures
const MAPS = ['drydock', 'sandhaven', 'railyard'];
const v4 = (rs) => rs.filter((r) => r.v >= 4);
const bandOf = (g, x) => { const u = (x - g.ax) / (g.bx - g.ax); return u < 0.12 ? 0 : u < 0.4 ? 1 : u < 0.6 ? 2 : u < 0.88 ? 3 : 4; };
const laneOf = (g, z) => { const v = (z - g.zmin) / (g.zmax - g.zmin); return v < 1 / 3 ? 0 : v < 2 / 3 ? 1 : 2; };
/** A map's lanes outside the spawn yards: bot time share / walkable area share (nodes), north / middle / south. */
function laneRatios(rs, m) {
  const r2 = rs.filter((r) => r.map === m && r.clusters.length);
  if (!r2.length) return null;
  const g = r2[0].geometry;
  const area = [0, 0, 0];
  for (const c of r2[0].clusters) { const b = bandOf(g, c[1]); if (b >= 1 && b <= 3) area[laneOf(g, c[3])] += c[4]; }
  const time = [0, 1, 2].map((l) => sum(r2, (r) => r.area[1][l] + r.area[2][l] + r.area[3][l]));
  const ta = time.reduce((a, b) => a + b, 0);
  const aa = area.reduce((a, b) => a + b, 0);
  return [0, 1, 2].map((l) => (time[l] / ta) / (area[l] / aa));
}
/** A map's 4 m cells (by storey) outside the spawn yards: share never entered, and the share of cells holding half the bot time. */
function cellCoverage(rs, m) {
  const r2 = rs.filter((r) => r.map === m && r.clusters.length);
  if (!r2.length) return null;
  const g = r2[0].geometry;
  const cells = new Map();
  for (const r of r2) {
    for (const c of r.clusters) {
      const ix = Math.floor(c[1] / 4);
      if (bandOf(g, (ix + 0.5) * 4) % 4 === 0) continue; // a spawn yard (band 0 or 4)
      const key = `${ix},${Math.floor(c[3] / 4)},${c[2] > 1.5 ? 1 : 0}`;
      const e = cells.get(key) || { v: 0, n: 0 };
      e.v += c[5];
      e.n += c[4] / r2.length;
      cells.set(key, e);
    }
  }
  const all = [...cells.values()].filter((e) => e.n >= 4);
  const visits = all.map((e) => e.v).sort((a, b) => a - b);
  const tot = visits.reduce((a, b) => a + b, 0);
  let acc = 0;
  let half = 0;
  for (let i = visits.length - 1; i >= 0; i--) { acc += visits[i]; if (acc >= tot / 2) { half = visits.length - i; break; } }
  return { dead: all.filter((e) => e.v === 0).length, all: all.length, half: pct(half, all.length), min: sum(r2, (r) => r.liveMin) };
}
const riseCells = (rs) => v4(rs).filter((r) => r.mode === 'rise');
const riseBm = (rs) => sum(riseCells(rs), (r) => botMin(r));
const passiveEp = (runs) => sum(runs, (r) => TIERS.reduce((a, t) => a + (r.passiveEp[t] || 0), 0));
/** RISE downs whose finisher was first assigned 15 m or more away (optionally: of one finisher tier). */
const farDowns = (rs, tier) => riseCells(rs).flatMap((r) => r.downs).filter((d) => d.end !== 'open' && d.assignD >= 15 && (!tier || d.assignTier === tier));

section('bots-3: lanes, coverage, the non-finishers, far finishes, pace');
for (const mp of MAPS) {
  m(`${mp}: lane time / area share outside the yards, N / M / S`, (rs) => { const l = laneRatios(rs, mp); return l ? l.map((v) => fmt(v, 2)).join(' / ') : '-'; }, 0, 'M <= 1.3, S >= 0.75');
  m(`${mp}: 4 m cells outside the yards never entered (half the time in % of cells)`, (rs) => { const c = cellCoverage(rs, mp); return c ? `${c.dead}/${c.all} ${fmt(pct(c.dead, c.all))}% (${fmt(c.half)}%)` : '-'; }, 0, 'never entered halved');
}
m('passive near a downed enemy (no fight, no errand, >= 2 s) /bm, Rise', (rs) => passiveEp(riseCells(rs)) / riseBm(rs), 3, '<= 0.02');
m('  of which recruit cells /bm', (rs) => passiveEp(recruitCells(v4(rs))) / recruitBm(v4(rs)), 3);
m('  cross-check: standing still near one, no fight, >= 2 s, any errand /bm, Rise', (rs) => sum(riseCells(rs), (r) => Object.entries(r.standNearDowned || {}).filter(([k]) => TIERS.includes(k.split(':')[0])).reduce((a, [, v]) => a + v, 0)) / riseBm(rs), 3);
m('  near a team-mate\'s finish, nobody to fight: eyes on the kneeling body %, in cover / otherwise', (rs) => {
  const f = {};
  for (const r of riseCells(rs)) for (const [k, v] of Object.entries(r.nearFace || {})) if (TIERS.includes(k.split(':')[0])) f[k.slice(k.indexOf(':') + 1)] = (f[k.slice(k.indexOf(':') + 1)] || 0) + v;
  const share = (c) => pct(f[`${c}:body`] || 0, (f[`${c}:body`] || 0) + (f[`${c}:away`] || 0));
  return `${fmt(share('cover'), 0)} / ${fmt(share('other'), 0)} (hold ${fmt(share('hold'), 0)})`;
});
for (const t of ['', ...TIERS]) {
  m(`far downs${t ? ` (${t} finisher)` : ''}: n / median first finish shot m / bled out while assigned`, (rs) => {
    const d = farDowns(rs, t);
    const fired = d.filter((x) => x.finFireD >= 0).map((x) => x.finFireD);
    return `${d.length} / ${fmt(q(fired, 0.5))} / ${d.filter((x) => x.end === 'bleed' && x.assignedEnd).length}`;
  }, 0, t ? '' : 'median <= 7, bleeds halved');
}
m('first contact after the pre-round, median s: first notice / first shot', (rs) => `${fmt(q(v4(rs).map((r) => r.firstNotice).filter((x) => x >= 0), 0.5) / 1000)} / ${fmt(q(v4(rs).map((r) => r.firstFire).filter((x) => x >= 0), 0.5) / 1000)}`, 0, '<= +15%');
m('spawn to first contact, s: p25 / p50 / p75 (lives)', (rs) => { // (A contact on the spawn tick itself is the last life's, not yet forgotten: the brain resets its senses on its next think.)
  const l = v4(rs).flatMap((r) => r.lifeContact).filter((x) => TIERS.includes(x[0]) && x[1] > 100).map((x) => x[1] / 1000); return `${fmt(q(l, 0.25))} / ${fmt(q(l, 0.5))} / ${fmt(q(l, 0.75))} (n=${l.length})`; }, 0, 'p50 <= +15%');

section('1 Finishing a downed player (recruit cells)');
m('downs resolved / bled out', (rs) => { const d = recruitDowns(rs); return `${d.length} / ${d.filter((x) => x.end === 'bleed').length}`; });
m('sprayed >= 3 s and bled out /bm', (rs) => recruitDowns(rs).filter((d) => d.end === 'bleed' && d.targetedTicks >= 180).length / recruitBm(rs), 3, '<= 0.04');
m('  their median shots', (rs) => q(recruitDowns(rs).filter((d) => d.end === 'bleed' && d.targetedTicks >= 180).map((d) => d.shots), 0.5), 0);
m('median shots per finish (recruit victims)', (rs) => q(recruitDowns(rs).filter((d) => d.end === 'finish' && d.label === 'recruit').map((d) => d.shots), 0.5), 0, '<= 6');
m('finishes with 3+ shooters %', (rs) => { const f = recruitDowns(rs).filter((d) => d.end === 'finish'); return pct(f.filter((d) => d.shooters >= 3).length, f.length); }, 1, '<= 5');
m('third-party drops while finishing /bm', (rs) => sum(recruitCells(rs), (r) => (r.finDropWho ? Object.entries(r.finDropWho).filter(([k]) => k.endsWith('byOther')).reduce((a, [, v]) => a + v, 0) : 0)) / recruitBm(rs), 3, '< 0.07');
m('  dropped by a third party within 2 s of finishing /bm', (rs) => sum(recruitCells(rs), (r) => Object.values(r.finDropRecent || {}).reduce((a, v) => a + v, 0)) / recruitBm(rs), 3);
m('all drops while finishing /bm', (rs) => sum(recruitCells(rs), (r) => r.finishingDropped) / recruitBm(rs), 3);
m('bots dropped or killed from the knees /bm: closing / finishing / other', (rs) => {
  const v = recruitCells(rs).flatMap((r) => r.kneelerVictims || []);
  const bm = recruitBm(rs);
  return `${fmt(v.filter((x) => x.closing && x.d > 6).length / bm, 3)} / ${fmt(v.filter((x) => x.onIt && !(x.closing && x.d > 6)).length / bm, 3)} / ${fmt(v.filter((x) => !x.onIt).length / bm, 3)}`;
});
m('recruit victims: finish / bleed / rise %', (rs) => {
  const d = recruitDowns(rs).filter((x) => x.label === 'recruit');
  const share = (e) => fmt(pct(d.filter((x) => x.end === e).length, d.length), 0);
  return `${share('finish')} / ${share('bleed')} / ${share('rise')}`;
});

section('2 Headshots that skip the down (recruit cells)');
const lethal = (rs) => {
  const runs = recruitCells(rs);
  const kills = runs.flatMap((r) => r.kills);
  const direct = kills.filter((k) => k[8] === 'direct');
  return { moments: runs.reduce((a, r) => a + r.downs.length, 0) + direct.length, hs: direct.filter((k) => k[5]).length };
};
m('headshot eliminations, % of lethal moments', (rs) => { const l = lethal(rs); return pct(l.hs, l.moments); }, 1, '<= 10');
m('weak-human model: direct headshots % of its eliminations', (rs) => {
  const k = rs.filter((r) => r.mode === 'rise').flatMap((r) => r.kills).filter((x) => x[0] === 'proxy');
  return pct(k.filter((x) => x[8] === 'direct' && x[5]).length, k.length);
}, 1);
const recruitHits = (rs) => recruitCells(rs).flatMap((r) => r.shots).filter((s) => s.label === 'recruit' && !s.sDowned && s.hit);
m('head share of recruit hits on standing targets %', (rs) => { const h = recruitHits(rs).filter((s) => !s.tDowned); return pct(h.filter((s) => s.head).length, h.length); }, 1);
m('  head hits aimed at the chest / all head hits', (rs) => { const h = recruitHits(rs).filter((s) => s.head); return `${h.filter((s) => s.aimZone === 1).length} / ${h.length}`; });
m('  head share, first shot of a burst / later shots %', (rs) => {
  const h = recruitHits(rs).filter((s) => !s.tDowned && s.burst !== undefined);
  const a = h.filter((s) => s.burst <= 1);
  const b = h.filter((s) => s.burst > 1);
  return `${fmt(pct(a.filter((s) => s.head).length, a.length))} / ${fmt(pct(b.filter((s) => s.head).length, b.length))}`;
});

section('3 Footwork');
const allBm = (rs) => sum(rs, (r) => botMin(r));
m('strafe reversals (>3 flips in 2 s) in fights /bm, all', (rs) => sum(rs, (r) => r.oscEp.fight) / allBm(rs), 3, '<= 0.05');
const stillAiming = (rs, tier, style) => sum(rs, (r) => Object.entries(r.stillEp).filter(([k]) => k.startsWith(`${tier}|aiming:${style}`)).reduce((a, [, v]) => a + v, 0));
m('recruit standing still >= 3 s in a fight (STAND) /bm, recruit cells', (rs) => stillAiming(recruitCells(rs), 'recruit', 'STAND') / recruitBm(rs), 3, '~0.39 (halved)');
m('  of which behind a scope / on a finish /bm', (rs) => { const e = (suffix) => sum(recruitCells(rs), (r) => Object.entries(r.stillEp).filter(([k]) => k.startsWith('recruit|aiming:STAND') && k.endsWith(suffix)).reduce((a, [, v]) => a + v, 0)) / recruitBm(rs); return `${fmt(e(':scoped'), 3)} / ${fmt(e(':finish'), 3)}`; });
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
  const recs = rs.flatMap((r) => r.frag).flat().filter((x) => x.enemy === 1 && !x.out && !x.downed);
  return `${recs.filter((x) => x.fleeing).length} / ${recs.length}`;
});

section('Guards: tier table (all-bot cells)');
for (const t of TIERS) {
  m(`${t}: notice p50 ms (free)`, (rs) => q(rs.flatMap((r) => r.react).filter((x) => x[0] === t && !x[6] && x[2] && x[3] >= 0).map((x) => x[3]), 0.5), 0);
  m(`${t}: first shot p50 ms (free)`, (rs) => q(rs.flatMap((r) => r.react).filter((x) => x[0] === t && !x[6] && x[2] && x[4] >= 0).map((x) => x[4]), 0.5), 0);
  m(`${t}: accuracy % at standing targets`, (rs) => { const s = rs.flatMap((r) => r.shots).filter((x) => x.label === t && !x.sDowned && !x.tDowned); return pct(s.filter((x) => x.hit).length, s.length); }, 1);
  m(`${t}: accuracy % (standing shooter, all shots)`, (rs) => { const s = rs.flatMap((r) => r.shots).filter((x) => x.label === t && !x.sDowned); return pct(s.filter((x) => x.hit).length, s.length); }, 1,
    { recruit: '6-12', regular: '12-22', veteran: '22-35' }[t]);
  for (const mode of ['rise', 'tdm']) {
    m(`${t}: ${mode} eliminations per live minute`, (rs) => { const r2 = rs.filter((r) => r.probe === 'none' && r.mode === mode && r.tier === t); return sum(r2, (r) => r.kills.length) / sum(r2, (r) => r.liveMin); }, 1);
  }
}
m('RISE downs rose % by cell tier (rec / reg / vet)', (rs) => TIERS.map((t) => {
  const d = rs.filter((r) => r.mode === 'rise' && r.tier === t).flatMap((r) => r.downs).filter((x) => x.end !== 'open');
  return fmt(pct(d.filter((x) => x.end === 'rise').length, d.length), 0);
}).join(' / '));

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

// ---------------------------------------------------------------------------- bots-3 diagnostics (--diag)
if (process.argv.includes('--diag')) {
  sets.forEach((rs, i) => {
    const runs = v4(rs);
    console.log(`\n== diagnostics ${i === 0 ? 'A' : 'B'} (${runs.length} v4 runs)`);
    const near = {};
    for (const r of riseCells(rs)) for (const [k, v] of Object.entries(r.nearDowned)) near[k] = (near[k] || 0) + v;
    const tot = Object.values(near).reduce((a, b) => a + b, 0);
    console.log(`near (< 12 m) a downed enemy, not finishing it: ${fmt(tot / 3600, 1)} bot-min; ` + Object.entries(near).sort((a, b) => b[1] - a[1]).slice(0, 14).map(([k, v]) => `${k} ${fmt(pct(v, tot))}%`).join(', '));
    for (const t of TIERS) {
      const d = farDowns(rs, t);
      const why = {};
      for (const x of d) why[x.finFireWhy || 'never'] = (why[x.finFireWhy || 'never'] || 0) + 1;
      const fired = d.filter((x) => x.finFireD >= 0);
      console.log(`far downs, ${t} finisher: n=${d.length}; assigned at m p50 ${fmt(q(d.map((x) => x.assignD), 0.5))}; first finish shot m p25/p50/p75 ${fmt(q(fired.map((x) => x.finFireD), 0.25))}/${fmt(q(fired.map((x) => x.finFireD), 0.5))}/${fmt(q(fired.map((x) => x.finFireD), 0.75))}; nearest p50 ${fmt(q(d.map((x) => x.finMinD), 0.5))}; why ${JSON.stringify(why)}; ends ${JSON.stringify(d.reduce((a, x) => ((a[x.end] = (a[x.end] || 0) + 1), a), {}))}`);
    }
    const all = riseCells(rs).flatMap((r) => r.downs).filter((d) => d.end !== 'open' && d.assignD >= 0);
    console.log(`all assigned downs: n=${all.length}; assigned at m p25/p50/p75 ${fmt(q(all.map((x) => x.assignD), 0.25))}/${fmt(q(all.map((x) => x.assignD), 0.5))}/${fmt(q(all.map((x) => x.assignD), 0.75))}`);
    const logs = riseCells(rs).flatMap((r) => r.passiveLog.map((x) => ({ map: r.map, tier: r.tier, seed: r.seed, ...x })));
    for (const x of logs.slice(0, 12)) console.log(`  passive: ${JSON.stringify(x)}`);
    const stand = {};
    for (const r of riseCells(rs)) for (const [k, v] of Object.entries(r.standNearDowned || {})) stand[k] = (stand[k] || 0) + v;
    console.log(`standing still near a downed enemy >= 2 s, by errand: ${JSON.stringify(stand)}`);
    const pk = {};
    for (const r of runs) for (const [k, v] of Object.entries(r.pushKind || {})) { const kind = k.split(':')[1]; pk[kind] = (pk[kind] || 0) + v; }
    const pkt = Object.values(pk).reduce((a, b) => a + b, 0);
    console.log(`push ticks by kind: ${Object.entries(pk).map(([k, v]) => `${k} ${fmt(pct(v, pkt))}%`).join(', ')}`);
    for (const mp of MAPS) {
      const la = {};
      for (const r of runs.filter((x) => x.map === mp)) for (const [k, v] of Object.entries(r.laneAct || {})) { const a = (la[k] ||= [0, 0, 0]); v.forEach((n, j) => { a[j] += n; }); }
      const tot2 = Object.values(la).reduce((a, v) => a + v[0] + v[1] + v[2], 0);
      console.log(`${mp} lane time outside the yards by activity (share of all; N/M/S within it): ` + Object.entries(la).sort((a, b) => (b[1][0] + b[1][1] + b[1][2]) - (a[1][0] + a[1][1] + a[1][2])).map(([k, v]) => { const n = v[0] + v[1] + v[2]; return `${k} ${fmt(pct(n, tot2), 0)}% (${v.map((x) => fmt(pct(x, n), 0)).join('/')})`; }).join(', '));
    }
    const tally = (key) => {
      const o = {};
      for (const r of runs) for (const [k, v] of Object.entries(r[key] || {})) o[k] = (o[k] || 0) + v;
      return o;
    };
    const fs0 = tally('fightStart');
    const fsTot = Object.values(fs0).reduce((a, b) => a + b, 0);
    if (fsTot) {
      const byLane = { north: 0, middle: 0, south: 0 };
      const byErrand = {};
      for (const [k, v] of Object.entries(fs0)) {
        const [b, l, e] = k.split('|');
        if (b === 'alphaYard' || b === 'bravoYard') continue;
        byLane[l] += v;
        byErrand[e] = (byErrand[e] || 0) + v;
      }
      const inner = byLane.north + byLane.middle + byLane.south;
      console.log(`fight starts outside the yards: ${inner} (of ${fsTot}); N/M/S ${['north', 'middle', 'south'].map((l) => fmt(pct(byLane[l], inner), 0)).join('/')}%; by errand in hand ${Object.entries(byErrand).sort((a, b) => b[1] - a[1]).map(([k, v]) => `${k} ${fmt(pct(v, inner), 0)}%`).join(', ')}`);
    }
    console.log(`push starts (lane:waypoint): ${JSON.stringify(tally('pushStart'))}`);
    console.log(`guard facing: ${JSON.stringify(tally('guardFace'))}; cover watch near a team-mate's finish: ${JSON.stringify(tally('coverWatch'))}`);
    const far = riseCells(rs).flatMap((r) => (r.farFireLog || []).map((x) => ({ map: r.map, tier: r.tier, seed: r.seed, ...x })));
    for (const x of far.slice(0, 10)) console.log(`  far first shot: ${JSON.stringify(x)}`);
  });
}
