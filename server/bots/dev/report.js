// Text output of the measurement harness (dev/harness.js): one table row per
// run, an optional detail block, a mean row over seeds and the verdict against
// the tuning targets.

const pad = (v, n) => String(v).padEnd(n);
const padL = (v, n) => String(v).padStart(n);

export const HEADER = [
  pad('map', 10), pad('mode', 4), pad('skill', 8), padL('kills/m', 7), padL('acc', 7), padL('stuck s', 7), padL('longest', 8), padL('loiter', 7),
  padL('pathF', 6), padL('unstk', 6), padL('storey %', 9), padL('upst', 6), padL('think us', 8), padL('p99 us', 7), padL('blind', 6),
].join(' ');

/** One table row of a run (or of a mean over runs). */
export function row(r) {
  return [
    pad(r.map, 10), pad(r.mode, 4), pad(r.difficulty, 8), padL(r.killsPerMinute.toFixed(1), 7), padL(`${r.accuracy.toFixed(1)}%`, 7),
    padL(r.stuckSeconds.toFixed(1), 7), padL(r.stuckLongestSeconds.toFixed(1), 8), padL(r.loiterSeconds.toFixed(1), 7),
    padL(r.pathFails ?? r.botStats.pathFails + r.routeStats.failed, 6), padL(r.unsticks ?? r.botStats.unsticks, 6),
    padL(r.storeyShare.map((v) => v.toFixed(0)).join('/'), 9), padL(r.upstairs ?? `${r.botsUpstairs}/${r.bots}`, 6),
    padL(r.thinkUsPerBotTick.toFixed(0), 8), padL(r.thinkP99Us.toFixed(0), 7), padL(r.fireBlind, 6),
  ].join(' ') + (r.seeds ? `   <- mean of ${r.seeds} seeds` : '');
}

/** The lines under a row when the harness is not run with --quiet. */
export function detail(r) {
  const weapons = Object.entries(r.weapons).map(([id, w]) => `${id} ${w.acc}%/${w.shots}/${w.kills}k`).join(', ');
  const lines = [
    `    kills ${r.kills} (${r.headshots} headshots), suicides ${r.suicides}, life ${r.lifeSeconds} s, kill distance median ${r.killDistMedian} m, share <8/8-20/20-40/40+ m ${r.killDistShare.join('/')} %`,
    `    weapons (acc/shots/kills): ${weapons}; other causes ${JSON.stringify(Object.fromEntries(Object.entries(r.causes).filter(([k]) => !r.weapons[k])))}, throws ${JSON.stringify(r.throws)}`,
    `    nav ready at tick ${r.navReadyTick} (${r.navBuildMs} ms in ${r.navSlices} slices, worst ${r.navWorstSliceMs} ms), planner ${r.planner ? `${r.planner.solved} solved / ${r.planner.failed} failed, ${Math.round(r.planner.units / Math.max(1, r.planner.solved + r.planner.failed))} units per route, fails [none, no start, no goal, unreachable, refine, cancelled] ${JSON.stringify(r.planner.fails)}` : 'n/a'}, routes ${JSON.stringify(r.routeStats)}`,
    `    bots ${JSON.stringify(r.botStats)}, penalised clusters ${r.penalisedClusters}, cover found/sought ${JSON.stringify(r.cover)}`,
    `    activity % ${JSON.stringify(r.activity)}, buttons % ${JSON.stringify(r.buttonShare)}`,
    `    fights ${r.fights} begun from ${JSON.stringify(r.fightFrom)}`,
    `    fight ticks % by trigger state ${JSON.stringify(r.fightShare)}`,
    `    walking a route: ${r.walkSlowedShare} % of ticks under half speed; cells of clearance 0/1/2/3+ ${r.walkClearShare.join('/')} %`,
    `    stuck episodes ${r.stuckEpisodes}, loiter episodes ${r.loiterEpisodes}, standing still % by activity ${JSON.stringify(r.stillShare)}`,
    `    think p99.9 ${r.thinkP999Us} us, max ${r.thinkMaxMs} ms, tick mean ${r.tickMsMean} ms, median ${r.tickMsMedian} ms, p99 ${r.tickMsP99} ms, worst ${r.tickMsWorst} ms, wall ${r.wallMs} ms${r.endedEarly ? ', MATCH ENDED EARLY' : ''}`,
  ];
  for (const e of r.stuckLog) lines.push(`    STUCK ${JSON.stringify(e)}`);
  if (r.faults || r.errors.length) lines.push(`    FAULTS ${r.faults}: ${r.errors.join('\n      ')}`);
  return lines.join('\n');
}

/** Mean of several runs of one (map, mode, difficulty), in the shape row() prints. */
export function meanRow(group) {
  const n = group.length;
  const mean = (f) => group.reduce((a, r) => a + f(r), 0) / n;
  const shots = group.reduce((a, r) => a + r.shots, 0);
  const hits = group.reduce((a, r) => a + r.hits, 0);
  const first = group[0];
  return {
    map: first.map, mode: first.mode, difficulty: first.difficulty, bots: first.bots, seeds: n,
    killsPerMinute: mean((r) => r.killsPerMinute),
    accuracy: shots ? (hits / shots) * 100 : 0,
    stuckSeconds: mean((r) => r.stuckSeconds),
    stuckLongestSeconds: Math.max(...group.map((r) => r.stuckLongestSeconds)),
    loiterSeconds: mean((r) => r.loiterSeconds),
    pathFails: group.reduce((a, r) => a + r.botStats.pathFails + r.routeStats.failed, 0),
    unsticks: group.reduce((a, r) => a + r.botStats.unsticks, 0),
    storeyShare: [0, 1, 2].map((k) => mean((r) => r.storeyShare[k])),
    upstairs: `${mean((r) => r.botsUpstairs).toFixed(1)}/${first.bots}`,
    thinkUsPerBotTick: mean((r) => r.thinkUsPerBotTick),
    thinkP99Us: mean((r) => r.thinkP99Us),
    fireBlind: group.reduce((a, r) => a + r.fireBlind, 0),
  };
}

const ACCURACY_BAND = { recruit: [6, 12], regular: [12, 22], veteran: [22, 35] };

// CONTRACT bots rule: a bot may not block the tick for more than 0.3 ms on average.
export const THINK_MEAN_US = 300;
// A single bot's tail call (p99) must stay inside the 2 ms twelve-player Match.step budget (CONTRACT 6.3).
export const THINK_P99_US = 2000;

/** Mean and p99 of think samples in ms, in microseconds (the same floor(n * q) p99 index as the harness). */
export function thinkStats(samplesMs) {
  const sorted = [...samplesMs].sort((a, b) => a - b);
  const meanUs = (samplesMs.reduce((a, b) => a + b, 0) / (samplesMs.length || 1)) * 1000;
  const p99Us = (sorted[Math.floor(sorted.length * 0.99)] || 0) * 1000;
  return { meanUs, p99Us };
}

/** Which think-time targets (mean and p99, in microseconds) a run meets. */
export function thinkBudget(meanUs, p99Us) {
  return { mean: meanUs < THINK_MEAN_US, p99: p99Us < THINK_P99_US };
}

/** Verdict of the (mean) rows against the tuning targets. */
export function targets(rows) {
  const out = ['', 'targets:'];
  const say = (ok, text) => out.push(`  ${ok ? 'ok  ' : 'MISS'} ${text}`);
  for (const r of rows) {
    const tag = `${r.map} ${r.mode} ${r.difficulty}`;
    const band = ACCURACY_BAND[r.difficulty];
    if (band) say(r.accuracy >= band[0] && r.accuracy <= band[1], `${tag}: accuracy ${r.accuracy.toFixed(1)} % (band ${band[0]}-${band[1]})`);
    if (r.difficulty === 'regular' && r.mode === 'tdm' && r.bots === 8) say(r.killsPerMinute >= 6 && r.killsPerMinute <= 14, `${tag}: ${r.killsPerMinute.toFixed(1)} kills per minute (6-14)`);
    say(r.stuckLongestSeconds === 0, `${tag}: longest stuck ${r.stuckLongestSeconds.toFixed(1)} s (none over 5 s)`);
    say(r.storeyShare[1] + r.storeyShare[2] >= 2, `${tag}: ${(r.storeyShare[1] + r.storeyShare[2]).toFixed(1)} % of bot time on upper floors`);
    const think = thinkBudget(r.thinkUsPerBotTick, r.thinkP99Us);
    say(think.mean, `${tag}: think ${r.thinkUsPerBotTick.toFixed(0)} us per bot per tick (< ${THINK_MEAN_US})`);
    say(think.p99, `${tag}: think p99 ${r.thinkP99Us.toFixed(0)} us per bot per tick (< ${THINK_P99_US})`);
    say(r.fireBlind === 0, `${tag}: ${r.fireBlind} trigger ticks without line of sight`);
  }
  return out.join('\n');
}
