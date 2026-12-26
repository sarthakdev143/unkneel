#!/usr/bin/env node
// Targeted mutation checks for the shared sim core (Tier 6.4; AGENTS rule 5 automated).
// Each mutation breaks one load-bearing line, runs its focused suite, and must turn it
// red; the file is restored byte-for-byte afterwards whatever happens. A survivor means
// the suite does not actually pin that behaviour.
//
//   node tools/mutation.mjs            run every mutation
//   node tools/mutation.mjs <name>     run one
//   node tools/mutation.mjs --list     list them (anchors verified, nothing run)
//
// Exit 1 if any mutation survives or an anchor is missing/ambiguous.
import { spawnSync } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseFlags, flag as flagAfter } from './lib/argv.mjs';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');

export const MUTATIONS = Object.freeze([
  {
    name: 'movement: sprint allowed while crouched',
    file: 'shared/sim/movement.js',
    find: 'state.sprinting = !state.downed && sprintReady && !state.winded && !state.crouched && !state.sliding;',
    replace: 'state.sprinting = !state.downed && sprintReady && !state.winded && !state.sliding;',
    tests: ['tests/sim-movement.test.js'],
  },
  {
    name: 'weapons: fire interval halved (double fire rate)',
    file: 'shared/sim/weaponSim.js',
    find: 'state.fireCooldown += fireIntervalFor(def, state.perks || 0);',
    replace: 'state.fireCooldown += fireIntervalFor(def, state.perks || 0) * 0.5;',
    tests: ['tests/sim-weapons.test.js'],
  },
  {
    name: 'hitboxes: prone legs zone reads TORSO not LIMB',
    file: 'shared/sim/hitboxes.js',
    find: "zone = ZONE.LIMB;",
    replace: "zone = ZONE.TORSO;",
    tests: ['tests/sim-hitboxes.test.js'],
  },
  {
    name: 'bomb: plant completes in half PLANT_MS',
    file: 'server/bomb.js',
    find: 'if (bomb.plantMs < PLANT_MS) return;',
    replace: 'if (bomb.plantMs < PLANT_MS * 0.5) return;',
    tests: ['tests/server-demolition.test.js'],
  },
  {
    name: 'bomb: defuse kit uses the long DEFUSE_MS',
    file: 'server/bomb.js',
    find: 'const need = owner.hasDefuseKit ? DEFUSE_KIT_MS : DEFUSE_MS;',
    replace: 'const need = owner.hasDefuseKit ? DEFUSE_MS : DEFUSE_KIT_MS;',
    tests: ['tests/server-bomb-findings.test.js'],
  },
  {
    name: 'revive: bleed-out timer doubled',
    file: 'server/revive.js',
    find: 'victim.bleedAt = match.time + DOWNED_BLEED_MS;',
    replace: 'victim.bleedAt = match.time + DOWNED_BLEED_MS * 2;',
    tests: ['tests/server-revive.test.js'],
  },
  {
    name: 'revive: lethal headshot drops instead of eliminating',
    file: 'server/revive.js',
    find: 'return zone !== ZONE.HEAD;',
    replace: 'return true;',
    tests: ['tests/server-revive.test.js'],
  },
  {
    name: 'combat: spawn protection absorbs fall/world damage',
    file: 'server/combat.js',
    find: 'if (s.spawnProt > 0 && !environmental) {',
    replace: 'if (s.spawnProt > 0) {',
    tests: ['tests/server-scoring.test.js'],
  },
  {
    name: 'economy: long loss streak pays the short bonus',
    file: 'shared/economy.js',
    find: 'if (s >= STREAK_LONG) return ROUND_STREAK_LONG_CREDITS;',
    replace: 'if (s >= STREAK_LONG) return ROUND_STREAK_CREDITS;',
    tests: ['tests/shared-economy.test.js'],
  },
  {
    name: 'economy: swap ignores the credit already paid',
    file: 'shared/economy.js',
    find: 'const cost = price - Math.max(0, paid || 0);',
    replace: 'const cost = price;',
    tests: ['tests/shared-economy.test.js'],
  },
  {
    name: 'projectiles: fuse burns at half rate (explodes at twice the fuse)',
    file: 'shared/sim/projectiles.js',
    find: 'p.fuse -= dt;',
    replace: 'p.fuse -= dt * 0.5;',
    tests: ['tests/shared-projectiles.test.js'],
  },
  {
    name: 'playerSim: attacking keeps spawn protection instead of giving it up at once',
    file: 'shared/sim/playerSim.js',
    find: 'const left = out.fired || out.meleeStart || out.thrown ? 0 : state.spawnProt - dt;',
    replace: 'const left = state.spawnProt - dt;',
    tests: ['tests/sim-determinism.test.js'],
  },
  {
    name: 'world: traceDamageMul starts at zero damage before the first impact',
    file: 'shared/sim/world.js',
    find: 'let mul = 1;',
    replace: 'let mul = 0;',
    tests: ['tests/sim-world.test.js'],
  },
  {
    name: 'boxMove: step-up and ground snap disabled for every move',
    file: 'shared/sim/boxMove.js',
    find: 'const step = stepUp > 0 ? stepUp : 0;',
    replace: 'const step = 0;',
    tests: ['tests/sim-world.test.js'],
  },
  {
    name: 'grid: queryBox ignores the flag mask',
    file: 'shared/sim/grid.js',
    find: 'if (stamp[i] === sid) continue;\n            stamp[i] = sid;\n            if ((flags[i] & mask) !== 0) continue;',
    replace: 'if (stamp[i] === sid) continue;\n            stamp[i] = sid;\n            if (false) continue;',
    tests: ['tests/sim-world.test.js'],
  },
  {
    name: 'throwPreview: lost/exploded landing branches swapped',
    file: 'shared/sim/throwPreview.js',
    find: 'out.hasLanding = !_pOut.lost;',
    replace: 'out.hasLanding = _pOut.lost;',
    tests: ['tests/sim-throw-preview.test.js'],
  },
  {
    // CI-only trial (characters-hitbox-pose imports three, absent on the dev box): the slide
    // sphere's ahead-target zeroed puts it 32 cm ahead of the drawn head for the whole slide.
    // The animator cannot servo to it (slideIn→1 zeroes the head-fix weight), so the absolute
    // head-tracking/recall asserts must kill it; a survivor exits 1 and this entry comes out.
    name: 'posture: slide-ahead target zeroed',
    file: 'shared/sim/posture.js',
    find: '_t[0] = POSTURE_SLIDE[0];',
    replace: '_t[0] = 0;',
    tests: ['tests/characters-hitbox-pose.test.js'],
  },
]);

function load(file) {
  return readFileSync(join(ROOT, file), 'utf8');
}

function checkAnchor(m) {
  const src = load(m.file);
  const n = src.split(m.find).length - 1;
  if (n !== 1) throw new Error(`${m.name}: anchor occurs ${n}x in ${m.file} (expected exactly 1)`);
  return src;
}

/**
 * Whether a suite run proves the mutation dead: exit 1 with a failing-test count in the
 * output, and no runner error (a timeout or spawn failure is not a kill).
 * @param {{status: number | null, error?: Error}} r @param {string} out
 * @returns {{killed: boolean, detail: string}}
 */
export function classifyRun(r, out) {
  const failedTests = /ℹ fail (\d+)/.exec(out)?.[1];
  // A suite that cannot even load (a syntax break in the mutated file) also exits 1 with a
  // fail count — that proves nothing about the mutation, so it does not count either.
  const killed = !r.error && r.status === 1 && Number(failedTests) >= 1 && !/SyntaxError/.test(out);
  const detail = killed ? `suite exit 1, ${failedTests} failing test(s)`
    : r.error ? `runner error: ${r.error.code || r.error.message}`
    : r.status === 0 ? 'suite stayed green'
    : `exit ${r.status} with no failing-test count (not a kill)`;
  return { killed, detail };
}

function runMutation(m) {
  const original = checkAnchor(m);
  const mutated = original.split(m.find).join(m.replace);
  const path = join(ROOT, m.file);
  let killed = false;
  let detail = '';
  try {
    writeFileSync(path, mutated);
    const r = spawnSync(process.execPath, ['--test', ...m.tests], {
      cwd: ROOT,
      encoding: 'utf8',
      timeout: 600000,
    });
    // A kill needs evidence of failing tests, not just a non-zero exit: a timeout, a spawn
    // error or a suite that cannot even load must not count (critic MEDIUM).
    const out = `${r.stdout ?? ''}${r.stderr ?? ''}`;
    ({ killed, detail } = classifyRun(r, out));
  } finally {
    writeFileSync(path, original);
    if (readFileSync(path, 'utf8') !== original) throw new Error(`${m.name}: restore failed for ${m.file}`);
  }
  console.log(`${killed ? 'KILLED  ' : 'SURVIVED'} ${m.name} (${detail})`);
  return killed;
}

/**
 * The tool's argv (Tier 5.6: the shared dialect; the positional mutation name survives).
 * @param {string[]} argv @returns {{name: string | null, list: boolean}}
 */
export function resolveArgs(argv) {
  const flags = parseFlags(argv);
  const flagged = (typeof flags.name === 'string' && flags.name) || flagAfter(argv, 'name', null) || null;
  const pos = argv.filter((a) => !a.startsWith('--'));
  return { name: flagged || pos[0] || null, list: flags.list === true || argv.includes('--list') };
}

const isMain = process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url);
const { name: wanted, list } = isMain ? resolveArgs(process.argv.slice(2)) : { name: null, list: false };
if (isMain && list) {
  for (const m of MUTATIONS) {
    checkAnchor(m);
    console.log(`${m.name}\n  ${m.file} -> ${m.tests.join(', ')}`);
  }
  process.exit(0);
}
if (isMain) {
  const selected = wanted ? MUTATIONS.filter((m) => m.name.startsWith(wanted)) : MUTATIONS;
  if (!selected.length) {
    console.error(`no mutation named "${wanted}" (try --list)`);
    process.exit(2);
  }
  let survived = 0;
  for (const m of selected) {
    if (!runMutation(m)) survived++;
  }
  console.log(survived ? `mutation: ${survived} survived` : `mutation: all ${selected.length} killed`);
  process.exit(survived ? 1 : 0);
}
