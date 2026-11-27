// Run by tests/characters-gait-lab.test.js under `node --max-semi-space-size=1`: 12 soldiers strafing, going
// diagonally and backing off (views fed directly), an ADS toggled every 0.9 s on some, `frames` frames each
// after a warm-up; prints the minor GCs counted over them (PerformanceObserver 'gc') as JSON. A soldier's frame
// that boxes one float makes a minor GC every 80 000 or so soldier-frames at this young generation's size.
import { PerformanceObserver, constants } from 'node:perf_hooks';
import { PFLAG, TEAM } from '../../shared/constants.js';
import { createSoldier } from '../../client/src/models/character/soldier.js';
import { createKitMaterials } from '../../client/src/models/character/kitMaterial.js';
import { createWeaponRack } from '../../client/src/models/character/weaponRack.js';

const frames = Number(process.argv[2] || 20000);
const env = { ctx: null, materials: createKitMaterials(null), weapons: createWeaponRack(null) };
const BASE = PFLAG.ALIVE | PFLAG.ON_GROUND;
const HEAD = [90, -90, 45, 135, -119, 119, 180, 0, 60, -60, 100, -135];
const soldiers = [];
for (let i = 0; i < 12; i++) {
  const s = createSoldier(env, { team: TEAM.ALPHA, weaponId: ['kr7', 'warden', 'p9', 'bulwark'][i % 4] });
  const view = { x: 0, y: 0, z: 0, yaw: 0, pitch: 0, vx: 0, vy: 0, vz: 0, flags: BASE, weaponId: s.animator.weaponId, lean: 0 };
  s.animator.setPose(view);
  s.animator.reset();
  soldiers.push({ s, view, h: (HEAD[i] * Math.PI) / 180, sp: 3 + (i % 3) * 0.5, ads: i % 3 === 0 });
}
const dt = 1 / 60;
let t = 0;
const run = (n) => {
  for (let k = 0; k < n; k++) {
    t += dt;
    for (const o of soldiers) {
      // A strafe that reverses every 1.3 s.
      const h = o.h * (Math.floor(t / 1.3) % 2 === 0 ? 1 : -1);
      o.view.vx = Math.sin(h) * o.sp;
      o.view.vz = -Math.cos(h) * o.sp;
      o.view.x += o.view.vx * dt;
      o.view.z += o.view.vz * dt;
      o.view.flags = BASE | (o.ads && Math.floor(t / 0.9) % 2 === 0 ? PFLAG.ADS : 0);
      o.s.animator.setPose(o.view);
      o.s.animator.update(dt);
    }
  }
};
run(4000);
let minor = 0;
const obs = new PerformanceObserver((list) => {
  for (const e of list.getEntries()) if ((e.detail?.kind ?? e.kind) === constants.NODE_PERFORMANCE_GC_MINOR) minor++;
});
obs.observe({ entryTypes: ['gc'] });
run(frames);
await new Promise((r) => setTimeout(r, 50));
obs.disconnect();
for (const o of soldiers) o.s.dispose();
console.log(JSON.stringify({ soldierFrames: frames * 12, minorGCs: minor }));
