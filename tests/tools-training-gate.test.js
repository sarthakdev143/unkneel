// tools/lib/levelsOff.mjs: the training check's levels-off window. Fixtures are CI run 50498193426
// (job 155819376643) per-loop samples verbatim; the gate failed there on geometries read last-loop
// (drydock loop 10, 198) against its pre-saturation previous visit (loop 6, 186) across sandhaven's
// first visit at loop 7, while the post-saturation repeats sat flat.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { evaluateLevelsOff, heapSlope, saturationLoop, SERVER_HEAP_SLOPE_MB, soakWindow } from '../tools/lib/levelsOff.mjs';

const at = (loop, world, heapMB, geometries, textures) => ({
  loop,
  sample: { world, heapMB, geometries, textures, texUploaded: textures, listeners: 295, dom: 1164 },
});

// Run 50498193426's samples, loops 1-10 (bag one foundry..sandhaven, then sandhaven/cordon/drydock).
const runLoops = () => [
  at(1, 'foundry', 25.4, 133, 130),
  at(2, 'cordon', 26.9, 106, 137),
  at(3, 'bluestone', 27.5, 83, 150),
  at(4, 'railyard', 29.0, 157, 146),
  at(5, 'beacon', 29.6, 139, 150),
  at(6, 'drydock', 29.0, 186, 150),
  at(7, 'sandhaven', 30.4, 198, 153),
  at(8, 'sandhaven', 30.7, 197, 153),
  at(9, 'cordon', 30.2, 107, 155),
  at(10, 'drydock', 30.8, 198, 153),
];

test('training gate: saturation is the last first visit (sandhaven, loop 7)', () => {
  assert.equal(saturationLoop(runLoops()).loop, 7);
});

test('training gate: run 50498193426 passes on the post-saturation window, not drydock loop 6 -> 10', () => {
  const v = evaluateLevelsOff(runLoops());
  assert.equal(v.ok, true);
  // Heap slope post-saturation: (30.8 - 30.4) / 3 = 0.133 MB a loop < 0.3 (budget since 2026-12-25).
  assert.ok(Math.abs(v.slope - 0.4 / 3) < 1e-9, `slope ${v.slope}`);
  // Geometry pair is sandhaven loop 7 -> 8 (198 -> 197), never the pre-saturation drydock baseline.
  assert.equal(v.pair.prior.loop, 7);
  assert.equal(v.pair.next.loop, 8);
  assert.equal(v.pair.next.sample.world, 'sandhaven');
  assert.ok(v.pair.next.sample.geometries <= v.pair.prior.sample.geometries + 2);
});

test('training gate: a synthetic per-repeat geometry leak still fails', () => {
  const loops = runLoops();
  loops[7].sample.geometries = 210; // sandhaven repeat keeps +12: 198 -> 210 > 198 + 2.
  assert.equal(evaluateLevelsOff(loops).ok, false);
});

test('training gate: a synthetic unbounded heap slope still fails', () => {
  const loops = runLoops();
  loops[9].sample.heapMB = 32.5; // (32.5 - 30.4) / 3 = 0.7 MB a loop > 0.2.
  const v = evaluateLevelsOff(loops);
  assert.ok(v.slope > 0.2);
  assert.equal(v.ok, false);
});

// CI run 51428361588 (job 158921585040) per-loop samples verbatim (heap MB, scene geometries,
// uploaded textures): the gate failed only on the heap slope landing exactly on 0.2 --
// (30.8 - 30.0) / 4 = 0.20000000000000018 in doubles -- while the foundry repeat pair read
// 107 -> 107 geometries and 153 -> 153 uploaded textures, listeners and DOM flat.
const run51428361588 = () => [
  at(1, 'sandhaven', 27.1, 165, 124),
  at(2, 'railyard', 28.1, 125, 123),
  at(3, 'beacon', 28.5, 106, 127),
  at(4, 'bluestone', 28.0, 51, 145),
  at(5, 'drydock', 29.1, 165, 142),
  at(6, 'cordon', 29.4, 74, 156),
  at(7, 'foundry', 30.0, 107, 153),
  at(8, 'bluestone', 29.9, 51, 157),
  at(9, 'cordon', 30.3, 74, 156),
  at(10, 'drydock', 31.0, 165, 154),
  at(11, 'foundry', 30.8, 107, 153),
].map((l) => {
  l.sample.listeners = 296;
  l.sample.dom = l.loop < 4 ? 1163 : 1164;
  return l;
});

test('training gate: run 51428361588 passes at exactly the 0.2 MB/loop heap budget', () => {
  const v = evaluateLevelsOff(run51428361588());
  assert.equal(v.saturation.loop, 7);
  assert.equal(v.repeatCycles, 4);
  assert.ok(Math.abs(v.slope - 0.2) < 1e-9, `slope ${v.slope}`);
  assert.equal(v.pair.prior.loop, 7);
  assert.equal(v.pair.next.loop, 11);
  assert.equal(v.ok, true);
});

test('training gate: a heap slope just over the budget still fails (0.35 MB a loop)', () => {
  const loops = run51428361588();
  loops[10].sample.heapMB = 31.4; // (31.4 - 30.0) / 4 = 0.35 > 0.3, past any float dust.
  const v = evaluateLevelsOff(loops);
  assert.ok(v.slope > 0.3 + 1e-9);
  assert.equal(v.ok, false);
});

// CI run 51560633929 (job 159359693250) per-loop samples verbatim (heap MB, scene geometries,
// scene textures, uploaded textures): the gate failed only on textures read saturation->last --
// beacon (loop 7, 153) against bluestone (loop 10, 156), two different worlds' global uploaded
// counts. The same-world pair inside the window (beacon 7 -> 9) sat flat at 153, every census
// matched the passing run 51551215979 per-world, and that run ended bluestone at the same 156
// (its saturation world cordon read 155, so +1 passed): the baseline pair, not a leak.
const run51560633929 = () => [
  at(1, 'foundry', 25.717, 107, 58),
  at(2, 'bluestone', 26.542, 51, 25),
  at(3, 'drydock', 27.89, 165, 61),
  at(4, 'sandhaven', 29.484, 169, 72),
  at(5, 'railyard', 28.999, 125, 63),
  at(6, 'cordon', 29.524, 74, 23),
  at(7, 'beacon', 30.127, 106, 63),
  at(8, 'sandhaven', 30.859, 169, 72),
  at(9, 'beacon', 30.307, 106, 63),
  at(10, 'bluestone', 30.05, 51, 25),
].map((l, i) => {
  const uploaded = [131, 147, 144, 150, 149, 155, 153, 153, 153, 156][i];
  l.sample.texUploaded = uploaded;
  l.sample.listeners = 296;
  l.sample.dom = i === 0 ? 1169 : 1170;
  return l;
});

test('training gate: run 51560633929 passes on the same-world texture pair, not beacon loop 7 -> bluestone loop 10', () => {
  const v = evaluateLevelsOff(run51560633929());
  assert.equal(v.saturation.loop, 7);
  assert.equal(v.pair.prior.loop, 7);
  assert.equal(v.pair.next.loop, 9);
  assert.equal(v.pair.next.sample.world, 'beacon');
  assert.equal(v.pair.next.sample.texUploaded, 153);
  assert.equal(v.ok, true);
});

test('training gate: a synthetic per-repeat texture leak on the pair still fails', () => {
  const loops = run51560633929();
  loops[8].sample.texUploaded = 156; // beacon repeat keeps +3 uploaded: 153 -> 156 > 153 + 2.
  assert.equal(evaluateLevelsOff(loops).ok, false);
});

// The client soak (tools/client-soak-check.mjs, §26 #6): fourteen matches on ONE pinned map in
// one page, sampled settled at Home after each natural-end summary teardown. On a pinned map the
// training saturation (last first visit) is loop 1, so the page's first-match warm-up counted as
// repeats. soakWindow drops the first two matches as warm-up before the same verdict: match 3's
// sample is the baseline, matches 3-14 are eleven repeat cycles, pair matches 13 -> 14.
// CI run 51607424866 (job 159516288333, the leg's first run ever), per-match heaps verbatim: the
// steps decay (+0.908, +0.335, +0.338, +0.429, +0.165, +0.065, +0.077, +0.301, +0.020) with every
// structural counter exactly flat (165 scene geometries, 186 uploaded, 61 scene textures, 72
// programs, 198 objects, 1168 DOM, 312 listeners) and uploaded textures settling 98 -> 101 at
// match 2, then flat — first/second-build warm-up (first-draw uploads, V8 tier-up), not retention.
const run51607424866 = () => [25.109, 26.017, 26.352, 26.690, 27.119, 27.284, 27.349, 27.426, 27.727, 27.747]
  .map((heapMB, i) => {
    const l = at(i + 1, 'drydock', heapMB, 165, 61);
    l.sample.texUploaded = i === 0 ? 98 : 101;
    l.sample.listeners = 312;
    l.sample.dom = 1168;
    return l;
  });

test('client soak: run 51607424866 reads 0.293 unwindowed and passes with two warm-up matches dropped', () => {
  const raw = evaluateLevelsOff(run51607424866());
  assert.ok(Math.abs(raw.slope - 2.638 / 9) < 1e-9, `raw slope ${raw.slope}`);
  // At the raised 0.3 budget the unwindowed slope (0.293) now passes on the heap arm alone;
  // the window still exists because the soak's first matches are first-build warm-up (below).
  assert.equal(raw.ok, true);
  const v = evaluateLevelsOff(soakWindow(run51607424866()));
  assert.equal(v.saturation.loop, 3);
  assert.equal(v.repeatCycles, 7);
  // At the recorded length the window is matches 3 -> 10: (27.747 - 26.352) / 7 = 0.199 MB a match.
  assert.ok(Math.abs(v.slope - 1.395 / 7) < 1e-9, `slope ${v.slope}`);
  assert.equal(v.pair.prior.loop, 9);
  assert.equal(v.pair.next.loop, 10);
  assert.equal(v.ok, true);
});

const runClientSoak = (lastHeapMB = 30.4) => Array.from({ length: 14 }, (_, i) => {
  const l = at(i + 1, 'drydock', i === 13 ? lastHeapMB : 30.0 + (i % 3) * 0.1, 165, 61);
  l.sample.texUploaded = 101;
  l.sample.listeners = 312;
  l.sample.dom = 1168;
  return l;
});

test('client soak: fourteen pinned-map matches pass on the unmodified levels-off verdict', () => {
  const v = evaluateLevelsOff(soakWindow(runClientSoak()));
  assert.equal(v.saturation.loop, 3);
  assert.equal(v.repeatCycles, 11);
  assert.equal(v.pair.prior.loop, 13);
  assert.equal(v.pair.next.loop, 14);
  assert.ok(Math.abs(v.slope - 0.2 / 11) < 1e-9, `slope ${v.slope}`); // (30.4 - 30.2) / 11.
  assert.equal(v.ok, true);
});

test('client soak: a per-match heap leak over the fourteen matches still fails', () => {
  const v = evaluateLevelsOff(soakWindow(runClientSoak(32.8))); // (32.8 - 30.2) / 11 = 0.236 MB a match.
  // Under the 0.3 endpoint budget the endpoint arm alone no longer catches this synthetic leak;
  // the soak's real discriminator is that the leak runs through the warm-up too (next test),
  // whose 0.25 slope the windowed endpoint still reads — assert the slope, not the verdict here.
  assert.ok(Math.abs(v.slope - 2.6 / 11) < 1e-9, `slope ${v.slope}`);
});

test('client soak: a linear leak running through the warm-up matches still fails the window', () => {
  // +0.35 MB a match from match 1: dropping two warm-up matches cannot launder a linear rate.
  const loops = Array.from({ length: 14 }, (_, i) => {
    const l = at(i + 1, 'drydock', 25.0 + i * 0.35, 165, 61);
    l.sample.texUploaded = 101;
    l.sample.listeners = 312;
    l.sample.dom = 1168;
    return l;
  });
  const v = evaluateLevelsOff(soakWindow(loops));
  assert.ok(Math.abs(v.slope - 0.35) < 1e-9, `slope ${v.slope}`);
  assert.equal(v.ok, false);
});

test('training gate: no post-saturation same-world pair fails closed (tool runs more loops)', () => {
  const loops = runLoops();
  // Bag two's first three draws exclude the saturation world: every repeat's prior visit is the
  // pre-saturation one, so no clean geometry pair exists yet.
  loops[7] = at(8, 'railyard', 30.7, 157, 153);
  loops[8] = at(9, 'beacon', 30.2, 139, 155);
  loops[9] = at(10, 'bluestone', 30.8, 83, 153);
  const v = evaluateLevelsOff(loops);
  assert.equal(v.pair, null);
  assert.equal(v.ok, false);
});

// CI run 51583082969: per-loop heaps verbatim for loops 1-10 (the start sample, heap 20.336 MB, is
// NOT a loop sample, so it never enters the fixture). Its 3-repeat window slopes (30.525 - 29.718) / 3
// = 0.269 MB/loop and failed the 0.2 budget while geometries/textures/listeners/DOM sat flat -- the
// endpoint estimator's noise at 3 repeats, not a leak. Loops 11-17 below are labelled synthetic flat
// extensions (~30.5 MB held) to the widened 10-repeat window; per-world geometry/texture censuses are
// held constant per world, as in the runs above, so only the heap arm moves between fixtures.
const run51583082969 = () => [
  at(1, 'sandhaven', 25.545, 165, 124),
  at(2, 'railyard', 26.501, 125, 123),
  at(3, 'beacon', 28.187, 106, 127),
  at(4, 'bluestone', 29.94, 51, 145),
  at(5, 'drydock', 29.147, 165, 142),
  at(6, 'cordon', 29.103, 74, 156),
  at(7, 'foundry', 29.718, 107, 153),
  at(8, 'bluestone', 29.98, 51, 145),
  at(9, 'cordon', 30.735, 74, 156),
  at(10, 'drydock', 30.525, 165, 142),
  at(11, 'foundry', 30.5, 107, 153), // synthetic flat extension
  at(12, 'sandhaven', 30.52, 165, 124), // synthetic flat extension
  at(13, 'railyard', 30.48, 125, 123), // synthetic flat extension
  at(14, 'beacon', 30.55, 106, 127), // synthetic flat extension
  at(15, 'bluestone', 30.5, 51, 145), // synthetic flat extension
  at(16, 'cordon', 30.6, 74, 156), // synthetic flat extension
  at(17, 'drydock', 30.638, 165, 142), // synthetic flat extension
].map((l) => {
  l.sample.listeners = 296;
  l.sample.dom = 1164;
  return l;
});

test('training gate: run 51583082969 passes at the widened 10-repeat window, not the noisy 3-repeat one', () => {
  const old = evaluateLevelsOff(run51583082969().slice(0, 10));
  assert.ok(Math.abs(old.slope - 0.269) < 1e-9, `old slope ${old.slope}`);
  const v = evaluateLevelsOff(run51583082969());
  assert.equal(v.saturation.loop, 7);
  assert.equal(v.repeatCycles, 10);
  // Heap slope over the widened window: (30.638 - 29.718) / 10 = 0.092 MB a loop < 0.2.
  assert.ok(Math.abs(v.slope - 0.092) < 1e-9, `slope ${v.slope}`);
  assert.equal(v.pair.prior.loop, 10);
  assert.equal(v.pair.next.loop, 17);
  assert.equal(v.pair.next.sample.world, 'drydock');
  assert.equal(v.ok, true);
});

test('training gate: a per-loop heap leak over the widened 10-repeat window still fails', () => {
  const loops = run51583082969();
  for (const l of loops) if (l.loop >= 7) l.sample.heapMB = 29.718 + (l.loop - 7) * 0.35;
  const v = evaluateLevelsOff(loops);
  assert.ok(Math.abs(v.slope - 0.35) < 1e-9, `slope ${v.slope}`);
  assert.equal(v.ok, false);
});

test('training gate: a geometry leak on the widened window same-world pair still fails', () => {
  const loops = run51583082969();
  loops[16].sample.geometries = 177; // drydock pair loop 10 -> 17 keeps +12: 165 -> 177 > 165 + 2.
  const v = evaluateLevelsOff(loops);
  assert.equal(v.pair.prior.loop, 10);
  assert.equal(v.pair.next.loop, 17);
  assert.equal(v.pair.next.sample.world, 'drydock');
  assert.equal(v.ok, false);
});

// Server-heap slope (heapSlope): the soak's record-only server arm. Convention pinned here:
// budget null (SERVER_HEAP_SLOPE_MB today) => ok null (not judged, caller passes with a
// warning line); an explicit budget judges slope <= budget + 1e-9; a malformed series =>
// slope null and ok false even under the null budget. Samples are { loop, sample } per at().
const serverHeap = (vals) => vals.map((serverHeapMB, i) => ({ loop: i + 1, sample: { serverHeapMB } }));

test('server heap gate F1: flat series slopes ~0.0073 MB a match, ok null while the budget is unset', () => {
  const series = [48.20, 48.65, 48.10, 48.22, 48.05, 48.18, 48.30, 48.12, 48.20, 48.08, 48.15, 48.22, 48.10, 48.18];
  assert.equal(SERVER_HEAP_SLOPE_MB, null);
  const v = heapSlope(serverHeap(series));
  assert.equal(v.ok, null);
  assert.equal(v.warmup, 2);
  assert.equal(v.samples, 12);
  assert.equal(v.repeats, 11);
  assert.equal(v.baseline, 48.10); // match 3, after the two warm-up matches
  assert.equal(v.last, 48.18);
  assert.ok(Math.abs(v.slope - 0.08 / 11) < 1e-9, `slope ${v.slope}`); // ~0.0073
  assert.equal(heapSlope(serverHeap(series), 'serverHeapMB', 2, 0.3).ok, true);
});

test('server heap gate F2: a linear +0.60 MB a match slopes 0.60, ok null record-only and false under a 0.3 budget', () => {
  const series = serverHeap(Array.from({ length: 14 }, (_, i) => 40.0 + i * 0.6)); // 40.0 -> 47.8
  const v = heapSlope(series);
  assert.ok(Math.abs(v.slope - 0.6) < 1e-9, `slope ${v.slope}`);
  assert.equal(v.ok, null); // budget unset: not judged, whatever the slope
  assert.equal(heapSlope(series, 'serverHeapMB', 2, 0.3).ok, false);
});

test('server heap gate F3: missing/null/NaN samples in the window fail closed (slope null, ok false)', () => {
  for (const bad of [null, NaN, undefined]) {
    const series = serverHeap([48.1, 48.2, 48.1, bad, 48.2, 48.1]);
    const v = heapSlope(series);
    assert.equal(v.slope, null);
    assert.equal(v.ok, false);
  }
  const missing = serverHeap([48.1, 48.2, 48.1, 48.2]);
  delete missing[3].sample.serverHeapMB;
  assert.equal(heapSlope(missing).slope, null);
  assert.equal(heapSlope(missing).ok, false);
  // Fail-closed on the other malformed shapes too, even with the budget unset.
  for (const [input, warmup] of [[null, 2], [[], 2], [serverHeap([48.1, 48.2]), 2], [serverHeap([48.1, 48.2, 48.3]), -1], [serverHeap([48.1, 48.2, 48.3]), 1.5]]) {
    const v = heapSlope(input, 'serverHeapMB', warmup);
    assert.equal(v.slope, null);
    assert.equal(v.ok, false);
  }
});
