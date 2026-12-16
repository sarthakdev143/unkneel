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
      env: { ...process.env, BL_REQUIRE_SIM: '1' },
      encoding: 'utf8',
      timeout: 600000,
    });
    killed = r.status !== 0;
    detail = killed ? `suite exit ${r.status}` : 'suite stayed green';
  } finally {
    writeFileSync(path, original);
    if (readFileSync(path, 'utf8') !== original) throw new Error(`${m.name}: restore failed for ${m.file}`);
  }
  console.log(`${killed ? 'KILLED  ' : 'SURVIVED'} ${m.name} (${detail})`);
  return killed;
}

const isMain = process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url);
const args = isMain ? process.argv.slice(2) : [];
if (isMain && args.includes('--list')) {
  for (const m of MUTATIONS) {
    checkAnchor(m);
    console.log(`${m.name}\n  ${m.file} -> ${m.tests.join(', ')}`);
  }
  process.exit(0);
}
if (isMain) {
  const wanted = args[0];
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
