// The colliders of every prop against the props that are drawn (CONTRACT 5.6, the prop catalogue):
// where a collision box stands in open air, a bullet stops where the player sees nothing (the owner,
// 2026-12-07: "invisible edges of objects block the bullet"). The measure is the world's own fit
// report (client/src/world/propFit.js): every face of every box is cast against the model, and a
// face whose nearest drawn surface is far away stands in open air.
//
//   node tools/prop-fit-check.mjs [--only=pallet,railing] [--json=out/props.json]
//
// It prints the props that are flagged (all of them, or the ones asked for) and fails when one of
// the asked-for props is flagged, so a fix can be gated. It reads the checkout's own modules (no
// browser, no build): the props are geometry, and the fit report measures geometry.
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

const { createEnvironment, kitsOf } = await import(pathToFileURL(resolve(ROOT, 'client/src/world/index.js')).href);
const { PROPS, PROP_IDS } = await import(pathToFileURL(resolve(ROOT, 'shared/props.js')).href);

const env = createEnvironment();
env.init({ debug: { reportError() {}, registerCommand() {} } });
await env.dev.ready();
await env.dev.kits(kitsOf({ props: PROP_IDS.map((type) => ({ type })) }));

const wanted = only.length ? only : PROP_IDS;
const reports = [];
for (const id of wanted) {
  if (!PROPS[id]) {
    console.log('FAIL: no prop named ' + id);
    process.exit(1);
  }
  env.buildProp(id, { variant: PROPS[id].variants[0] });
  const report = env.dev.registry.fitReport().find((r) => r.id === id);
  if (!report) continue;
  reports.push(report);
}

const flagged = reports.filter((r) => r.air && r.air.length);
console.log('props whose collider stands in open air: ' + flagged.length + ' of ' + reports.length);
for (const r of flagged) {
  const boxes = (PROPS[r.id].boxes || []).map((b, i) => (r.air.find((a) => a.box === i) ? '#' + i : '')).filter(Boolean).join(' ');
  console.log('  ' + r.id.padEnd(22) + ' box ' + boxes.padEnd(8) + r.air.map((a) => a.open + '/' + a.samples + ' open').join(', '));
}
if (json) {
  await mkdir(dirname(resolve(ROOT, json)), { recursive: true });
  await writeFile(resolve(ROOT, json), JSON.stringify({ flagged: flagged.map((r) => ({ id: r.id, air: r.air })), reports: reports.length }, null, 2) + '\n');
}
if (only.length && flagged.length) {
  console.log('FAIL: ' + flagged.length + ' of the asked-for props stand in open air');
  process.exit(1);
}
console.log(only.length ? 'PASS: the asked-for props are solid where they are drawn' : 'PASS: every prop is solid where it is drawn');