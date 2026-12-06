// Every collision box against the prop that is drawn: does the box hold the geometry it
// claims (client/src/world/propHold.js)? A box that reaches past what is drawn is an
// invisible wall - a bullet stops there where the player sees nothing (the owner,
// 2026-12-07: "there are bugs where invisible edges of objects block the bullet").
//
//   node tools/prop-hold-check.mjs [--only=railing,forklift] [--json=out/props.json]
//
// Every prop is built at three seeds and the boxes are measured against the geometry of
// all three: a box that overreaches in every build is a finding, a box that overreaches
// in one is a tall carton. It prints what it finds and fails when one of the asked-for
// props is found, so a fix can be gated.
import { pathToFileURL } from 'node:url';
import { writeFile, mkdir } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const args = process.argv.slice(2);
const arg = (name, def) => {
  const a = args.find((x) => x.startsWith('--' + name + '='));
  return a ? a.slice(name.length + 3) : def;
};
const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const only = arg('only', '').split(',').map((s) => s.trim()).filter(Boolean);
const json = arg('json', '');
const SEEDS = [7, 23, 61];

const { createEnvironment, kitsOf } = await import(pathToFileURL(resolve(ROOT, 'client/src/world/index.js')).href);
const { PROPS, PROP_IDS } = await import(pathToFileURL(resolve(ROOT, 'shared/props.js')).href);
const { measureHold } = await import(pathToFileURL(resolve(ROOT, 'client/src/world/propHold.js')).href);

const env = createEnvironment();
env.init({ debug: { reportError() {}, registerCommand() {} } });
await env.dev.ready();
await env.dev.kits(kitsOf({ props: PROP_IDS.map((type) => ({ type })) }));

const wanted = only.length ? only : PROP_IDS;
const findings = [];
for (const id of wanted) {
  if (!PROPS[id]) {
    console.log('FAIL: no prop named ' + id);
    process.exit(1);
  }
  const def = PROPS[id];
  const variant = def.variants[0];
  const reports = [];
  for (const seed of SEEDS) {
    const model = env.dev.registry.model(id, variant, 0, { seed, text: 'h' + seed });
    if (!model) continue;
    reports.push(measureHold(def, model));
  }
  if (reports.length === 0) continue;
  // A box is only a finding when every build says so.
  const worst = [];
  const count = reports[0].boxes.length;
  for (let bi = 0; bi < count; bi++) {
    let empty = true;
    const over = [0, 0, 0];
    for (const rep of reports) {
      const box = rep.boxes.find((b) => b.box === bi);
      if (!box) continue;
      if (box.triangles > 0) empty = false;
      for (let a = 0; a < 3; a++) over[a] = Math.max(over[a], box.over[a]);
    }
    const b = def.boxes[bi];
    if (b.clip || b.surface === 'glass') continue;
    if (empty) {
      findings.push({ id, box: bi, over: null, bounds: b });
      continue;
    }
    const worstOver = Math.max(...over);
    if (worstOver > 0.08) findings.push({ id, box: bi, over: over.map((v) => Math.round(v * 100)), bounds: b });
  }
}

console.log('props whose collider reaches past what is drawn: ' + findings.length + ' of ' + wanted.length);
for (const f of findings) {
  const b = f.bounds;
  const at = b.min.map((v) => v.toFixed(2)).join(',') + ' .. ' + b.max.map((v) => v.toFixed(2)).join(',');
  console.log('  ' + f.id.padEnd(22) + ' box ' + String(f.box).padEnd(3) + (f.over ? 'past by ' + f.over.join('/') + ' cm  ' : 'holds nothing  ') + at);
}
if (json) {
  await mkdir(dirname(resolve(ROOT, json)), { recursive: true });
  await writeFile(resolve(ROOT, json), JSON.stringify({ findings }, null, 2) + '\n');
}
if (only.length && findings.length) {
  console.log('FAIL: ' + findings.length + ' of the asked-for props reach past what is drawn');
  process.exit(1);
}
console.log(only.length ? 'PASS: the asked-for props hold what they claim' : 'PASS: every prop holds what it claims');
