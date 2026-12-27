// Snapshot bytes (CONTRACT 4.5): the size of the frames one recipient is sent in a 12-player
// Deathmatch, measured from the reader's own per-section counts — the measurement the first
// byte ceilings are set from. Two caveats ride with every number this prints:
//
// - PVS: production forces PVS_CULL on (server/index.js, the Workers host's vars), which culls
//   the `players` rows and coarsens events; the harness does not force it, so unless the
//   environment sets PVS_CULL=1 this measures the no-cull worst case. The recipient's own
//   `self` section is sent whole either way, so self bytes are unaffected by the cull; only the
//   others-table and events shrink under it.
// - Script: the two humans are backed by the seeded script below (run / turn / crouch / sprint /
//   fire / throw), which exercises the motion and weapon timers of `self` (crouchT, stamina and
//   its delay, fireCooldown, bloom, cycleTimer, burstTimer, equipTimer) and the firing flag on
//   the others rows. Timers the script never drives — reload (reloadTimer, reloadPhase), melee,
//   ADS, sliding, mantling, leaning — stay at rest in these numbers, so a reader comparing a
//   real match against this one should expect those sections to move.
import { test, before } from 'node:test';
import assert from 'node:assert/strict';
import { createHarness } from '../server/testkit.js';
import * as bots from '../server/bots/index.js';
import { initMaps } from '../shared/maps/index.js';
import { createSnapshotReader, HOT } from '../shared/protocol.js';
import { PHASE, BUTTON, PREROUND_MS, SPAWN_PROTECTION } from '../shared/constants.js';
import { mulberry32 } from '../shared/math.js';

before(async () => {
  await initMaps({ build: true });
});

const LIVE_AFTER = PREROUND_MS / 1000 + SPAWN_PROTECTION + 0.3;
const SETTLE_TICKS = 300; // 5 s at 60 Hz: past spawn protection and the acks' first full exchange

const isSnapshotFrame = (f) => typeof f !== 'string' && f[0] === HOT.SNAPSHOT;
/** Frame number and baseline distance of a binary frame (its first two varints after the code). */
function frameHead(f) {
  let pos = 1;
  const uv = () => {
    let out = 0;
    let scale = 1;
    for (;;) {
      const b = f[pos++];
      out += (b & 0x7f) * scale;
      if (b < 0x80) return out;
      scale *= 128;
    }
  };
  const seq = uv();
  return { seq, back: uv() };
}

const SECTIONS = ['header', 'self', 'players', 'projectiles', 'smokes', 'scores', 'bomb', 'revives', 'control', 'zombies', 'events'];

function summarise(values) {
  if (!values.length) return { n: 0, mean: 0, p50: 0, p95: 0, max: 0 };
  const sorted = [...values].sort((x, y) => x - y);
  const at = (p) => sorted[Math.min(sorted.length - 1, Math.floor(p * sorted.length))];
  return {
    n: values.length,
    mean: Math.round((values.reduce((s, v) => s + v, 0) / values.length) * 10) / 10,
    p50: at(0.5),
    p95: at(0.95),
    max: sorted.at(-1),
  };
}

// Byte ceilings for the 12-player Deathmatch, set at measured x~1.5 rounded up from the worse
// of the two CI diagnostics (run 52128037400, test job): delta total mean 117.1 / p95 181,
// self mean 48.2 / p95 91, players mean 36.8, events p95 46, header mean 15.
// Ceilings apply to the delta class only. The measured window had fulls=0 (all 1854 frames
// were deltas); if a full frame appears, the structural assert below still bounds how many,
// but these byte ceilings do not judge the full class.
const CEILINGS = {
  delta: {
    total: { mean: 180, p95: 275 },
    self: { mean: 75, p95: 140 },
    players: { mean: 60 },
    events: { p95: 75 },
    header: { mean: 20 },
  },
};

test('a 12-player Deathmatch: the bytes of one recipient\'s snapshots, by section and class', (t) => {
  const h = createHarness({ humans: 2, bots, settings: { mapId: 'drydock', mode: 'ffa', botCount: 10, scoreLimit: 50 }, seed: 4242 });
  const [a] = h.clients;
  const match = h.match;
  assert.equal(match.players.size, 12, 'two humans and ten bots: the worst case');

  // The seeded human script of server-snapshot.test.js, run past the preround (+5 s settle),
  // then 60 simulated seconds measured.
  const rng = mulberry32(9);
  const script = (c, t) => {
    if (t % 20 === 0) {
      c.buttons = (rng() < 0.7 ? BUTTON.FORWARD : 0) | (rng() < 0.4 ? BUTTON.FIRE : 0) | (rng() < 0.2 ? BUTTON.CROUCH : 0) | (rng() < 0.3 ? BUTTON.SPRINT : 0) | (rng() < 0.05 ? BUTTON.LETHAL : 0);
      c.yaw = (rng() - 0.5) * 6;
      c.pitch = Math.round((rng() - 0.5) * 50) / 100;
    }
  };
  const totalTicks = Math.round((LIVE_AFTER + 5 + 60) * 60);
  for (let t = 0; t < totalTicks; t++) {
    for (const c of h.clients) script(c, t);
    h.tick();
  }

  // Replay every frame the recipient was sent through a fresh reader of its own (testkit.js
  // ack()s from the conn's own reader; this one's is only for measuring). `reader.last` is one
  // reused object, so each frame's counts are copied at once.
  const reader = createSnapshotReader();
  const frames = a.conn.frames.filter(isSnapshotFrame);
  const rows = [];
  let undecodable = 0;
  for (const f of frames) {
    const { seq, back } = frameHead(f);
    const snap = reader.read(f);
    if (!snap) {
      undecodable++;
      continue;
    }
    rows.push({ seq, back, full: reader.last.full, last: { ...reader.last }, ack: snap.ack, phase: snap.phase, self: snap.self !== null, tick: snap.tick });
  }
  const live = rows.find((r) => r.phase === PHASE.LIVE && r.self);
  assert.ok(live, 'the match went live with a body');
  const liveStart = live.tick;
  const measured = rows.filter((r) => r.phase === PHASE.LIVE && r.self && r.tick >= liveStart + SETTLE_TICKS);
  const deltas = measured.filter((r) => !r.last.full);
  const fulls = measured.filter((r) => r.last.full);

  const byClass = (cls) => {
    const out = { total: summarise(cls.map((r) => r.last.bytes)) };
    for (const s of SECTIONS) out[s] = summarise(cls.map((r) => r.last[s]));
    return out;
  };
  const backHistogram = {};
  for (const r of measured) backHistogram[r.back] = (backHistogram[r.back] || 0) + 1;
  const kbPerSec = (cls) => Math.round((cls.reduce((s, r) => s + r.last.bytes, 0) / 60 / 1024) * 10) / 10;
  const diag = {
    players: 12,
    frames: measured.length,
    deltas: deltas.length,
    fulls: fulls.length,
    undecodable,
    delta: byClass(deltas),
    full: byClass(fulls),
    backHistogram,
    kbPerSec: { delta: kbPerSec(deltas), full: kbPerSec(fulls), all: kbPerSec(measured) },
    ceilings: CEILINGS,
  };
  t.diagnostic(JSON.stringify(diag));

  assert.equal(undecodable, 0, 'every frame the recipient was sent rebuilds from its own');
  // 60 simulated seconds at 30 Hz: the same floor integration-botmatch.test.js proves for its
  // 60 s (there, >1700 snapshots for one human across the whole run; here only the measured
  // live window counts, so a little slack).
  assert.ok(measured.length >= 1700, `snapshots kept flowing in the measured minute (${measured.length})`);
  // Nearly all of them deltas, as in server-snapshot.test.js: the first ones, before an ack,
  // are whole.
  assert.ok(deltas.length >= measured.length - 3, `${deltas.length} of ${measured.length} frames are deltas`);

  // Byte ceilings (delta class only; see CEILINGS above), judged from the summarise() output.
  const d = diag.delta;
  assert.ok(d.total.mean <= CEILINGS.delta.total.mean, `delta total mean ${d.total.mean} <= ${CEILINGS.delta.total.mean}`);
  assert.ok(d.total.p95 <= CEILINGS.delta.total.p95, `delta total p95 ${d.total.p95} <= ${CEILINGS.delta.total.p95}`);
  assert.ok(d.self.mean <= CEILINGS.delta.self.mean, `delta self mean ${d.self.mean} <= ${CEILINGS.delta.self.mean}`);
  assert.ok(d.self.p95 <= CEILINGS.delta.self.p95, `delta self p95 ${d.self.p95} <= ${CEILINGS.delta.self.p95}`);
  assert.ok(d.players.mean <= CEILINGS.delta.players.mean, `delta players mean ${d.players.mean} <= ${CEILINGS.delta.players.mean}`);
  assert.ok(d.events.p95 <= CEILINGS.delta.events.p95, `delta events p95 ${d.events.p95} <= ${CEILINGS.delta.events.p95}`);
  assert.ok(d.header.mean <= CEILINGS.delta.header.mean, `delta header mean ${d.header.mean} <= ${CEILINGS.delta.header.mean}`);
});
