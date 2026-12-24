// Viewer previews for the `fx` kind (CONTRACT 11.3). Each id builds a small
// private set with a real collision world and plays the effect on a loop.
//
//   impact:<class>      stone plaster metal wood glass dirt sand rubber soft
//   explosion:<kind>    frag flash smoke          (&surface=dirt for the ground)
//   smoke               a smoke-grenade cloud with soldier-sized posts inside (&inside=1: the view from within)
//   tracer              tracer fire across the stage
//   muzzle:<weapon>     the flash seen from the side;  muzzle:<weapon>:fp  through the sights
//   blood  shell:<type>  dust  nearmiss  fire  motes  decals  atlas  stress
//
// Time: &speed=0.25 slows the effect, &step=0.02 advances a fixed time per
// rendered frame, &freeze=0.35 plays to that moment and holds it (repeatable
// stills of a fast effect), &seed=7 changes the random stream.

import { createBulletTrace } from '../../../shared/sim/world.js';
import { EQUIPMENT, WEAPONS, WEAPON_IDS } from '../../../shared/weapons.js';
import { createFx } from './index.js';
import { seedRandom } from './rng.js';
import { SCENES, sceneIds } from '../../dev/scenes.js';

const STEP = 1 / 120;

export const previews = {
  fx: {
    list: () => sceneIds(),

    async build(id, stage) {
      const THREE = stage.THREE;
      const parts = id.split(':');
      const make = SCENES[parts[0]];
      if (!make) throw new Error(`unknown fx preview "${id}" (try &list=1)`);
      const q = stage.params;
      const num = (name) => (q.get(name) !== null && Number.isFinite(Number(q.get(name))) ? Number(q.get(name)) : null);
      const speed = num('speed') ?? 1;
      const step = num('step');
      const freeze = num('freeze');
      seedRandom(0x5eed + (num('seed') ?? 0) * 7919);

      const fx = createFx();
      /** The stage ctx with this preview's own world (and, for first-person shots, a stand-in viewmodel). */
      const ctx = { ...stage.ctx, fx };
      const tools = { THREE, stage, ctx, fx, parts, params: q, trace: createBulletTrace(), WEAPONS, WEAPON_IDS, EQUIPMENT };
      const scene = make(tools);
      if (scene.set) {
        ctx.world = scene.set.world;
        ctx.mapDef = scene.set.mapDef;
      }
      if (scene.viewmodel) ctx.viewmodel = scene.viewmodel;
      const stageGround = stage.scene.getObjectByName('stage-ground');
      if (stageGround && scene.set) stageGround.visible = false;
      await fx.init(ctx);
      scene.start?.();
      // Dev handle for --eval checks from tools/shot.mjs.
      window.__fx = { fx, ctx, stats: () => ctx.debug.exec('fx.stats') };

      const frame = { ...stage.ctx.debug.frame };
      let t = 0;
      let cursor = 0;
      let lap = 0;
      let held = false;

      function advance(dt) {
        frame.dt = dt;
        frame.time = t;
        frame.serverTime = scene.serverTime ? scene.serverTime(t) : 0;
        const events = scene.events || [];
        const period = scene.period || 0;
        const local = period > 0 ? t - lap * period : t;
        while (cursor < events.length && events[cursor][0] <= local) events[cursor++][1](t);
        if (period > 0 && local >= period) {
          lap++;
          cursor = 0;
        }
        scene.tick?.(dt, t);
        fx.update(dt, frame);
        t += dt;
      }

      return {
        object: scene.set ? scene.set.object : scene.object,
        camera: scene.camera,
        update(dt) {
          if (freeze !== null) {
            if (!held) {
              held = true;
              while (t < freeze) advance(Math.min(STEP, freeze - t + 1e-9));
            }
            advance(0);
            return;
          }
          let left = step !== null ? step : dt * speed;
          // Sub-step so a slow software frame cannot skip a two-frame flash.
          while (left > 1e-6) {
            const h = Math.min(left, 1 / 30);
            advance(h);
            left -= h;
          }
        },
        dispose() {
          fx.dispose();
          scene.dispose?.();
          scene.set?.dispose();
          if (stageGround) stageGround.visible = true;
        },
      };
    },
  },
};
