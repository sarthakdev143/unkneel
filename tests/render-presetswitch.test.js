// A quality preset change is incremental and never blocks a frame (CONTRACT 9.4): the program queue
// (client/src/render/programQueue.js) compiles a few units a frame with one program linking at a
// time, and the preset switch (presetSwitch.js) keeps the old preset in force until every program
// the new one draws with is linked. Fake units, programs and clock: no WebGL needed.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createProgramQueue, compileAside, COMPILE_BUDGET_MS, LINKS_IN_FLIGHT } from '../client/src/render/programQueue.js';
import { createPresetSwitch, PREP_PASSES, canStage } from '../client/src/render/presetSwitch.js';

/** A program that links after `frames` readiness checks (three's isReady polls COMPLETION_STATUS_KHR). */
function fakeProgram(frames = 2) {
  let left = frames;
  return {
    linked: false,
    isReady() {
      if (left > 0) left -= 1;
      this.linked = left === 0;
      return this.linked;
    },
  };
}

/** A clock that only moves when a unit runs: each compile call costs `costMs`. */
function fakeClock() {
  const c = { t: 0, now: () => c.t };
  return c;
}

/** Units that each make one program; `log` records which ran in which step. */
function units(n, { clock, costMs = 1, frames = 2, log, step }) {
  const programs = [];
  const list = [];
  for (let i = 0; i < n; i++) {
    list.push(() => {
      clock.t += costMs;
      log?.push(step.n);
      const p = fakeProgram(frames);
      programs.push(p);
      return [p];
    });
  }
  return { list, programs };
}

const flush = () => new Promise((r) => setImmediate(r));

test('program queue: queuing compiles nothing; each step links one program at a time, and the run resolves once all are linked', async () => {
  assert.equal(LINKS_IN_FLIGHT, 1);
  const clock = fakeClock();
  const step = { n: 0 };
  const log = [];
  const q = createProgramQueue({ now: clock.now });
  const { list, programs } = units(5, { clock, log, step });
  let done = null;
  q.run(list).then((ok) => (done = ok));
  assert.equal(log.length, 0, 'run() compiles nothing in the caller\'s task');
  assert.equal(q.busy(), true);
  let maxInFlight = 0;
  while (done === null && step.n < 100) {
    step.n += 1;
    q.step();
    maxInFlight = Math.max(maxInFlight, q.inFlight());
    await flush();
  }
  assert.equal(done, true);
  assert.equal(maxInFlight, 1, 'never two programs linking at once');
  assert.ok(programs.every((p) => p.linked), 'resolved only with every program linked');
  // One unit a step at most: the next waits for the link before it.
  assert.equal(new Set(log).size, log.length, `one compile a step (${log})`);
  assert.equal(q.busy(), false);
});

test('program queue: units that make no program run back to back within the frame budget, then wait for the next frame', () => {
  assert.ok(COMPILE_BUDGET_MS > 0 && COMPILE_BUDGET_MS <= 8);
  const clock = fakeClock();
  const q = createProgramQueue({ now: clock.now, budgetMs: 4 });
  let ran = 0;
  const cached = Array.from({ length: 10 }, () => () => {
    clock.t += 1.5;
    ran += 1;
    return [];
  });
  q.run(cached);
  q.step();
  // 1.5, 3.0 under budget; the third crosses 4 ms and ends the frame's share.
  assert.equal(ran, 3);
  q.step();
  assert.equal(ran, 6);
});

test('program queue: behind a loading screen the link limit lifts; a dropped program never holds the queue; a throwing unit is reported', async () => {
  const clock = fakeClock();
  const reported = [];
  const dropped = new Set();
  const q = createProgramQueue({ now: clock.now, budgetMs: 100, alive: (p) => !dropped.has(p), report: (e) => reported.push(e) });
  q.setLimit(Infinity);
  const { list, programs } = units(4, { clock, frames: 1000, step: { n: 0 } });
  list.splice(1, 0, () => {
    throw new Error('boom');
  });
  let done = null;
  q.run(list).then((ok) => (done = ok));
  q.step();
  assert.equal(q.inFlight(), 4, 'every program linking at once while loading');
  assert.equal(reported.length, 1);
  for (const p of programs) dropped.add(p);
  q.step();
  await flush();
  assert.equal(done, true, 'programs whose material went away do not block the run');
});

test('program queue: cancel and reset end a run with false and drop its links', async () => {
  const clock = fakeClock();
  const q = createProgramQueue({ now: clock.now });
  const a = units(3, { clock, frames: 1000, step: { n: 0 } });
  const b = units(3, { clock, frames: 1000, step: { n: 0 } });
  const runA = q.run(a.list);
  const runB = q.run(b.list);
  const results = [];
  runA.then((ok) => results.push(['a', ok]));
  runB.then((ok) => results.push(['b', ok]));
  q.step();
  assert.equal(q.inFlight(), 1);
  runA.cancel();
  assert.equal(q.inFlight(), 0, 'the cancelled run\'s link no longer holds the queue');
  q.reset();
  await flush();
  assert.deepEqual(results, [['a', false], ['b', false]]);
  assert.equal(q.busy(), false);
});

/** An engine stand-in: a scene of `count` new programs for the preset asked, a queue driven by frames. */
function rig({ count = 6, staged = true, frames = 2 } = {}) {
  const clock = fakeClock();
  const queue = createProgramQueue({ now: clock.now });
  const commits = [];
  const plans = [];
  const compiledFor = new Map();
  let inForce = 'low';
  const sw = createPresetSwitch({
    queue,
    staged: (p) => staged && p !== inForce,
    commit: (p, auto) => {
      inForce = p;
      commits.push([p, auto]);
    },
    plan: (preset) => {
      plans.push(preset);
      // A unit makes its program once per preset; later passes find it cached.
      const have = compiledFor.get(preset) || new Set();
      compiledFor.set(preset, have);
      return Array.from({ length: count }, (_, i) => () => {
        clock.t += 1;
        if (have.has(i)) return [];
        have.add(i);
        return [fakeProgram(frames)];
      });
    },
  });
  const frame = async () => {
    queue.step();
    await flush();
  };
  return { sw, queue, commits, plans, frame, inForce: () => inForce };
}

test('preset switch: the request returns at once and the old preset stays in force until every program of the new one is linked', async () => {
  const r = rig({ count: 6, frames: 2 });
  r.sw.request('ultra', false);
  assert.equal(r.sw.pending(), 'ultra');
  assert.equal(r.inForce(), 'low', 'nothing changes in the task that asked');
  assert.equal(r.queue.compiled(), 0, 'and nothing compiled in it either');
  let frames = 0;
  while (r.commits.length === 0 && frames < 200) {
    frames += 1;
    await r.frame();
    assert.ok(r.queue.inFlight() <= 1, 'one link at a time in every frame');
  }
  assert.deepEqual(r.commits, [['ultra', false]]);
  assert.equal(r.sw.pending(), null);
  // Six programs, one linking at a time: spread over at least six frames, never one.
  assert.ok(frames >= 6, `incremental: ${frames} frames`);
  // A second pass found every program made and the preset went in.
  assert.deepEqual(r.plans, ['ultra', 'ultra']);
});

test('preset switch: a pass that still made programs is followed by another, at most PREP_PASSES', async () => {
  assert.ok(PREP_PASSES >= 3);
  const clock = fakeClock();
  const queue = createProgramQueue({ now: clock.now });
  const commits = [];
  let passes = 0;
  const sw = createPresetSwitch({
    queue,
    staged: () => true,
    commit: (p) => commits.push(p),
    // Every pass finds something new (effects spawning all the time): the preset still goes in.
    plan: () => {
      passes += 1;
      return [() => [fakeProgram(1)]];
    },
  });
  sw.request('high', false);
  for (let i = 0; i < 50 && commits.length === 0; i++) {
    queue.step();
    await flush();
  }
  assert.equal(passes, PREP_PASSES);
  assert.deepEqual(commits, ['high']);
});

test('preset switch: a later pick supersedes one still preparing; the preset in force goes in at once; flush puts a pending one in now', async () => {
  const r = rig({ count: 4, frames: 3 });
  r.sw.request('ultra', false);
  await r.frame();
  r.sw.request('medium', false);
  for (let i = 0; i < 200 && r.commits.length === 0; i++) await r.frame();
  for (let i = 0; i < 20; i++) await r.frame();
  assert.deepEqual(r.commits, [['medium', false]], 'the superseded ultra never goes in');

  // Asking for what is in force: no staging, no frames.
  r.sw.request('medium', true);
  assert.deepEqual(r.commits.at(-1), ['medium', true]);

  r.sw.request('high', false);
  assert.equal(r.sw.pending(), 'high');
  r.sw.flush();
  assert.deepEqual(r.commits.at(-1), ['high', false]);
  assert.equal(r.sw.pending(), null);
});

test('preset switch: a run that finished in the frame a new pick arrives never puts its preset in', async () => {
  const r = rig({ count: 1, frames: 1 });
  r.sw.request('ultra', false);
  // Steps with no microtask between them: the first pass's run resolves inside a step, and its
  // callback has not run when the new pick arrives.
  for (let i = 0; i < 20 && r.queue.busy(); i++) r.queue.step();
  r.sw.request('medium', false);
  for (let i = 0; i < 100 && r.commits.length === 0; i++) await r.frame();
  for (let i = 0; i < 10; i++) await r.frame();
  assert.deepEqual(r.plans, ['ultra', 'medium', 'medium'], 'the superseded preset plans no further pass');
  assert.deepEqual(r.commits, [['medium', false]]);
});

test('canStage: only a change, with a renderer that drew the world, a live context and parallel shader compile', () => {
  const ok = { preset: 'ultra', inForce: 'low', renderer: true, contextLost: false, parallel: true, framesDrawn: 3 };
  assert.equal(canStage(ok), true);
  assert.equal(canStage({ ...ok, inForce: 'ultra' }), false, 'the preset in force goes in at once');
  assert.equal(canStage({ ...ok, renderer: false }), false);
  assert.equal(canStage({ ...ok, contextLost: true }), false);
  assert.equal(canStage({ ...ok, parallel: false }), false, 'no KHR_parallel_shader_compile');
  assert.equal(canStage({ ...ok, framesDrawn: 0 }), false, 'nothing drawn yet: nothing to keep on screen');
});

test('preset switch: where nothing can be staged (no frame yet, a lost context, no parallel compile) the preset goes in at once', () => {
  const r = rig({ staged: false });
  r.sw.request('ultra', false);
  assert.deepEqual(r.commits, [['ultra', false]]);
  assert.equal(r.sw.pending(), null);
});

/** three's per-material state, as renderer.compile leaves it: `fresh` makes a new program and uniforms, else it rewires the cached ones. */
function fakeThree() {
  const props = new Map();
  const properties = { get: (m) => (props.has(m) ? props.get(m) : props.set(m, {}).get(m)) };
  const compileFor = (m, preset, fresh, stand) => {
    const p = properties.get(m);
    if (fresh) p.uniforms = { spotLights: { value: stand }, extra: { value: preset } };
    else p.uniforms.spotLights.value = stand;
    p.currentProgram = { key: `${m.name}:${preset}` };
    p.lightsStateVersion = preset === 'low' ? 7 : 999;
    p.uniformsList = 'built';
  };
  return { properties, compileFor };
}

test('compileAside: the frame keeps drawing the program in force; the stand-in lights do not stick to a lit material', () => {
  const { properties, compileFor } = fakeThree();
  const lit = { name: 'wall' };
  const basic = { name: 'decal' };
  const never = { name: 'new' };
  const root = { traverse: (fn) => [{ material: lit }, { material: [basic] }, { material: never }, {}].forEach(fn) };
  const real = [{ position: 1 }, { position: 2 }];
  const standIn = Array.from({ length: 9 }, (_, i) => ({ position: i }));
  compileFor(lit, 'low', true, real);
  compileFor(basic, 'low', true, real);
  const litUniforms = properties.get(lit).uniforms;

  // First pass: new programs (new uniforms objects).
  compileAside(properties, root, () => {
    compileFor(lit, 'ultra', true, standIn);
    compileFor(basic, 'ultra', true, standIn);
    compileFor(never, 'ultra', true, standIn);
  });
  assert.equal(properties.get(lit).currentProgram.key, 'wall:low', 'a lit material draws its program in force');
  assert.equal(properties.get(basic).currentProgram.key, 'decal:low', 'and so does an unlit one (never re-checked by three)');
  assert.equal(properties.get(lit).uniforms, litUniforms, 'with its own uniforms');
  assert.equal(properties.get(lit).uniformsList, null, 'its uniform list rebuilt');
  assert.equal(properties.get(lit).lightsStateVersion, 7, 'and its light stamp: nothing to look up next frame');
  assert.equal(properties.get(never).currentProgram.key, 'new:ultra', 'a material never drawn keeps what three made (its first draw picks its own)');

  // A later pass finds the program cached and rewires the uniforms in place: the next frame must rewire them back.
  compileAside(properties, root, () => compileFor(lit, 'ultra', false, standIn));
  assert.equal(properties.get(lit).currentProgram.key, 'wall:low');
  assert.equal(properties.get(lit).lightsStateVersion, 7, 'the stamp the frame checks is the one it had');
  assert.equal(properties.get(lit).uniforms.spotLights.value, real, 'and the values are the real lights already');
});

test('compileAside: light uniforms written in place into a shader material\'s shared object are put back for every material sharing it', () => {
  const { properties } = fakeThree();
  const real = [{ position: 1 }];
  const shared = { spotLights: { value: real }, uTime: { value: 0 } };
  const compiled = { name: 'smoke-a', uniforms: shared };
  const sharer = { name: 'smoke-b', uniforms: shared };
  properties.get(sharer).uniforms = shared;
  properties.get(sharer).currentProgram = { key: 'smoke-b:ultra' };
  const root = { traverse: (fn) => fn({ material: compiled }) };
  const standIn = [{ position: 1 }, { position: 2 }];
  compileAside(properties, root, () => {
    // three's getProgram on a ShaderMaterial: its own uniforms object, wired to the stand-in lights.
    const p = properties.get(compiled);
    p.uniforms = compiled.uniforms;
    p.uniforms.spotLights.value = standIn;
    p.currentProgram = { key: 'smoke-a:low' };
  });
  assert.equal(shared.spotLights.value, real, 'the sharer draws its program with the real lights (a shorter array threw)');
});

test('preset switch: progress is real (the share of units run), only goes up, stays under 1 until the preset is in force, and is null with nothing preparing', async () => {
  const r = rig({ count: 8, frames: 2 });
  assert.equal(r.sw.progress(), null);
  r.sw.request('ultra', false);
  assert.equal(r.sw.progress(), 0, 'nothing run in the asking task');
  const seen = [];
  while (r.commits.length === 0 && seen.length < 300) {
    await r.frame();
    const p = r.sw.progress();
    if (p !== null) seen.push(p);
  }
  assert.ok(seen.length > 4, 'many steps');
  for (let i = 1; i < seen.length; i++) assert.ok(seen[i] >= seen[i - 1], `never back (${seen[i - 1]} -> ${seen[i]})`);
  assert.ok(seen.every((p) => p >= 0 && p < 1));
  assert.ok(seen.some((p) => p > 0.3 && p < 0.9), 'it moves through the first pass');
  assert.ok(seen.at(-1) >= 0.9, 'the last pass reads 90 % and up');
  assert.equal(r.sw.progress(), null, 'in force: nothing preparing');
});

test('program queue: each linked program gets its first use once, at the start of a step (before the next compile); hold runs no unit for a few steps', async () => {
  const clock = fakeClock();
  const warmed = [];
  const q = createProgramQueue({ now: clock.now, warm: (p) => warmed.push(p) });
  const { list, programs } = units(3, { clock, frames: 2, step: { n: 0 } });
  let done = null;
  q.run(list).then((ok) => (done = ok));
  for (let i = 0; i < 30 && done === null; i++) {
    q.step();
    for (const p of warmed) assert.ok(p.linked, 'never before it has linked');
    await flush();
  }
  assert.deepEqual(warmed, programs, 'every program, once, in link order');

  let ran = 0;
  q.run([() => (ran++, [])]);
  q.hold(2);
  q.step();
  q.step();
  assert.equal(ran, 0, 'held');
  q.step();
  assert.equal(ran, 1, 'then it runs');

  // Behind the loading screen (no link limit) nothing is on screen to protect: a hold does not stop the
  // units (load-2: the hold of boot's preset, still counting down in the first frames after Home, kept
  // the match's warm-up from starting for 0.7 s on the HD 4000). It still counts down.
  let behind = 0;
  q.run([() => (behind++, [])]);
  q.hold(3);
  q.setLimit(Infinity);
  q.step();
  assert.equal(behind, 1, 'runs at once behind the loading screen');
  q.setLimit(LINKS_IN_FLIGHT);
  q.run([() => (behind++, [])]);
  q.step();
  q.step();
  assert.equal(behind, 1, 'on screen the rest of the hold still holds');
  q.step();
  assert.equal(behind, 2);
});

test('program queue: a unit\'s after work (the warm draw) runs once its programs have linked, one a step, and the run waits for it', async () => {
  const clock = fakeClock();
  const q = createProgramQueue({ now: clock.now, budgetMs: 100 });
  const log = [];
  const unit = (name, frames) => () => {
    const made = frames === null ? [] : [fakeProgram(frames)];
    made.after = () => log.push(`${name}${made.every((p) => p.linked) ? '' : ':early'}`);
    return made;
  };
  let done = null;
  q.run([unit('a', 3), unit('cached', null), unit('b', 1)]).then((ok) => (done = ok));
  let steps = 0;
  while (done === null && steps < 50) {
    const before = log.length;
    q.step();
    assert.ok(log.length - before <= 1, 'one after a step');
    steps += 1;
    await flush();
  }
  assert.equal(done, true);
  assert.deepEqual(log.slice().sort(), ['a', 'b', 'cached'], 'each once, never before its link');
  const r = q.run([unit('c', 1000)]);
  q.step();
  r.cancel();
  q.step();
  assert.equal(q.busy(), false, 'a cancelled run leaves no after behind');
});

test('program queue: a run asked for first goes ahead of runs already waiting', async () => {
  const clock = fakeClock();
  const q = createProgramQueue({ now: clock.now, budgetMs: 100 });
  const order = [];
  q.run([() => (order.push('warm-up 1'), []), () => (order.push('warm-up 2'), [])]);
  q.run([() => (order.push('preset'), [])], { first: true });
  q.step();
  assert.equal(order[0], 'preset');
});

test('preset switch: the picked preset is prepared ahead of background warm-ups already queued', async () => {
  const r = rig({ count: 2, frames: 1 });
  const order = [];
  r.queue.run(Array.from({ length: 5 }, (_, i) => () => (order.push(`warm-up ${i}`), [])));
  r.sw.request('ultra', false);
  r.queue.step();
  assert.ok(!order.includes('warm-up 0'), `the preset's units run first (${order})`);
});

/** A switch over a scene that can change: plan() lists one unit per object of the current scene. */
function sceneRig() {
  const clock = fakeClock();
  const queue = createProgramQueue({ now: clock.now });
  const state = { scene: ['a1', 'a2', 'a3'], inForce: 'low', commits: [], plans: [], memos: new Set(), ran: [], discarded: [] };
  const compiled = new Set();
  const sw = createPresetSwitch({
    queue,
    staged: (p) => p !== state.inForce,
    commit: (p) => {
      state.inForce = p;
      state.commits.push({ preset: p, compiledScene: state.scene.every((o) => compiled.has(`${p}:${o}`)) });
    },
    discard: (p) => state.discarded.push(p),
    plan: (preset, memo) => {
      state.plans.push(state.scene.join(','));
      state.memos.add(memo);
      memo.done = memo.done || new Set();
      return state.scene.filter((o) => !memo.done.has(o)).map((o) => () => {
        memo.done.add(o);
        state.ran.push(o);
        if (!state.scene.includes(o)) return []; // gone from the scene: skipped
        if (compiled.has(`${preset}:${o}`)) return [];
        compiled.add(`${preset}:${o}`);
        return [fakeProgram(2)];
      });
    },
  });
  const frame = async () => {
    queue.step();
    await flush();
  };
  return { sw, queue, state, frame };
}

test('preset switch: a scene change mid-preparation (Home -> a match) replans on the new scene; the preset never goes in uncompiled for it', async () => {
  const r = sceneRig();
  r.sw.request('ultra', false);
  await r.frame();
  await r.frame();
  // PLAY: the backdrop goes, the match's world comes.
  r.state.scene = ['m1', 'm2', 'm3', 'm4'];
  r.sw.rescan();
  for (let i = 0; i < 200 && r.state.commits.length === 0; i++) await r.frame();
  assert.equal(r.state.commits.length, 1);
  assert.equal(r.state.commits[0].compiledScene, true, 'every object of the scene in force has the preset\'s programs when it goes in');
  assert.ok(r.state.plans.includes('m1,m2,m3,m4'), 'planned again on the new scene');
  assert.equal(r.state.memos.size, 1, 'one memo for the whole job: a later pass plans only what is new');
  assert.ok(!r.state.ran.includes('a3') || r.state.ran.indexOf('a3') < r.state.ran.indexOf('m1'), 'the old plan\'s units stop at the rescan');
});

test('preset switch: a replaced preparation is cancelled (its units stop) and what it made ahead is discarded; picking the preset in force back discards too', async () => {
  const r = sceneRig();
  r.sw.request('ultra', false);
  await r.frame();
  const ranBefore = r.state.ran.length;
  r.sw.request('high', false);
  assert.deepEqual(r.state.discarded, ['ultra']);
  for (let i = 0; i < 200 && r.state.commits.length === 0; i++) await r.frame();
  assert.deepEqual(r.state.commits.map((c) => c.preset), ['high']);
  // ultra's plan had three units; after the replace only high's ran.
  assert.equal(r.state.ran.length - ranBefore, 3, 'the old run ran nothing more');
  r.sw.request('ultra', false);
  r.sw.request('high', false);
  assert.deepEqual(r.state.discarded, ['ultra', 'ultra'], 'back to the preset in force: the preparation is dropped');
  assert.equal(r.sw.pending(), null);
});

test('program queue: a cancelled run\'s waiting after work never runs; a program seen linked at the end of a step gets its first use at the next step\'s start', async () => {
  const clock = fakeClock();
  const warmed = [];
  const q = createProgramQueue({ now: clock.now, budgetMs: 100, warm: (p) => warmed.push(p) });
  const ran = [];
  const cached = () => {
    const made = [];
    made.after = () => ran.push('after');
    return made;
  };
  const r = q.run([cached, cached]);
  // First step: both cached units run, their afters wait (one runs per step from the next).
  q.step();
  r.cancel();
  q.step();
  q.step();
  assert.deepEqual(ran, [], 'cancelled: its afters are gone too');

  const p = fakeProgram(1);
  q.run([() => [p]]);
  q.step();
  assert.equal(p.linked, true, 'seen linked by the end of that step');
  assert.deepEqual(warmed, [], 'but not used in the step its compile was submitted in');
  q.step();
  assert.deepEqual(warmed, [p], 'used at the start of the next');
});

test('program queue: behind the loading screen after work runs as many a step as the budget holds; on screen one a step', () => {
  const clock = fakeClock();
  const q = createProgramQueue({ now: clock.now, budgetMs: 12 });
  let ran = 0;
  const unit = () => {
    const made = [];
    made.after = () => {
      clock.t += 5;
      ran += 1;
    };
    return made;
  };
  q.setLimit(Infinity, 12);
  q.run(Array.from({ length: 10 }, () => unit));
  q.step(); // units run, afters wait
  const before = ran;
  q.step();
  assert.equal(ran - before, 3, 'loading: 5 + 5 under 12 ms, the third crosses it');
  q.setLimit(1, 4);
  const at = ran;
  q.step();
  assert.equal(ran - at, 1, 'on screen: one');
});

test('preset switch: a preparation held for a match load runs nothing until it is taken up, then replans on the match and goes in compiled for it', async () => {
  const r = sceneRig();
  r.sw.request('ultra', false);
  await r.frame();
  r.sw.pause();
  assert.equal(r.sw.paused(), true);
  const ran = r.state.ran.length;
  for (let i = 0; i < 20; i++) await r.frame();
  assert.equal(r.state.ran.length, ran, 'held: nothing of it runs while the match warms up');
  assert.equal(r.state.commits.length, 0, 'and it does not go in');
  assert.equal(r.sw.pending(), 'ultra', 'still the preset asked for');
  r.state.scene = ['m1', 'm2'];
  r.sw.rescan();
  assert.equal(r.sw.paused(), false);
  for (let i = 0; i < 200 && r.state.commits.length === 0; i++) await r.frame();
  assert.deepEqual(r.state.commits.map((c) => [c.preset, c.compiledScene]), [['ultra', true]]);
});

test('program queue: after work waits while any program is linking (a unit whose program another unit made must not draw it unlinked)', () => {
  const clock = fakeClock();
  const q = createProgramQueue({ now: clock.now, budgetMs: 100 });
  q.setLimit(Infinity, 100);
  const shared = fakeProgram(3);
  const drew = [];
  const first = () => {
    const made = [shared];
    made.after = () => drew.push(['first', shared.linked]);
    return made;
  };
  const second = () => {
    const made = [];
    made.after = () => drew.push(['second', shared.linked]);
    return made;
  };
  q.run([first, second]);
  for (let i = 0; i < 10; i++) q.step();
  assert.ok(drew.length === 2, `both drew (${JSON.stringify(drew)})`);
  assert.ok(drew.every(([, linked]) => linked), 'never with the program still linking');
});

test('program queue: links unlimited with a frame still to protect (the world hidden behind Home): first uses are budgeted, one a step at least, and a run resolves only once its programs are used (home-smooth review)', async () => {
  const clock = fakeClock();
  const used = [];
  // Each first use costs 3 ms of the 4 ms budget: one a step.
  const q = createProgramQueue({ now: clock.now, budgetMs: 4, warm: (p) => (used.push(p), (clock.t += 3)) });
  q.setLimit(Infinity, 4, false);
  const made = [];
  const list = Array.from({ length: 6 }, () => () => {
    const p = fakeProgram(1);
    made.push(p);
    return [p];
  });
  let done = null;
  q.run(list).then((ok) => (done = ok));
  q.step();
  assert.equal(made.length, 6, 'every compile submitted in one step (no link limit)');
  assert.equal(q.linking(), true);
  const perStep = [];
  for (let i = 0; i < 20 && done === null; i++) {
    const before = used.length;
    q.step();
    perStep.push(used.length - before);
    await flush();
    if (done === null) assert.ok(used.length < 6, 'not resolved before every program was used');
  }
  assert.equal(done, true);
  assert.equal(used.length, 6, 'each used once');
  assert.ok(perStep.every((n) => n <= 2), `two first uses a step at most under a 4 ms budget (${perStep})`);
  assert.equal(q.linking(), false);

  // Behind the loading screen: all at once.
  const q2 = createProgramQueue({ now: clock.now, budgetMs: 4, warm: (p) => (used.push(p), (clock.t += 3)) });
  q2.setLimit(Infinity, 4, true);
  const at = used.length;
  q2.run(Array.from({ length: 6 }, () => () => [fakeProgram(1)]));
  q2.step();
  q2.step();
  assert.equal(used.length - at, 6, 'every linked one used at the step\'s start');
});

test('program queue: a dropped run runs no more units and none of its after work, but keeps its links tracked: nothing draws while they link, and it resolves once they have linked (a match load over Home\'s preparation)', async () => {
  const clock = fakeClock();
  const q = createProgramQueue({ now: clock.now, budgetMs: 100 });
  q.setLimit(Infinity, 100, false);
  const ran = [];
  const slow = fakeProgram(4);
  const unit = (name, program) => () => {
    ran.push(name);
    const made = program ? [program] : [];
    made.after = () => ran.push(`${name}:after`);
    return made;
  };
  let done = null;
  const run = q.run([unit('a', slow), unit('b', null)]);
  run.then((ok) => (done = ok));
  q.step();
  assert.deepEqual(ran, ['a', 'b']);
  q.run([() => [], () => []]);
  run.drop();
  assert.equal(q.linking(), true, 'its link is still tracked');
  for (let i = 0; i < 10; i++) {
    q.step();
    await flush();
  }
  assert.equal(done, true, 'resolved once its link was done');
  assert.ok(slow.linked);
  assert.deepEqual(ran, ['a', 'b'], 'no after work after the drop');
  const late = q.run([unit('c', null), unit('d', null)]);
  late.drop();
  q.step();
  assert.ok(!ran.includes('c'), 'a dropped run runs no unit');
  assert.equal(await late, true);
});
