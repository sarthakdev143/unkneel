// Viewer previews for the `prop` and `map` kinds (CONTRACT 11.3).
//
//   prop:<id>            one prop on the stage; prop:<id>:<variant> picks a variant
//   prop:<id>&text=...   the instance text of sign-like props (&seed=<n> the instance seed)
//   prop:all             every catalogue prop on a grid (contact sheet)
//   map:<id>             the whole environment build of a map; frame it with cam=
//
// window.__envPreview is a small hook for this owner's own screenshot script
// (dev/shots.mjs): switch prop or camera without reloading the page.

import * as THREE from 'three';
import { PROPS, PROP_IDS } from '../../../shared/props.js';
import { MAP_IDS, loadMap } from '../../../shared/maps/index.js';
import { createEnvironment, kitsOf } from './index.js';

async function ready(stage) {
  const env = createEnvironment();
  env.init(stage.ctx);
  await env.dev.ready();
  // Kit props are their packs' meshes (CONTRACT 9.7): every kit's pack, for the viewer's preset.
  await env.dev.kits(kitsOf({ props: PROP_IDS.map((type) => ({ type })) })).catch((err) => console.error('kit packs', err));
  return env;
}

function hook(api) {
  if (typeof window !== 'undefined') /** @type {any} */ (window).__envPreview = api;
}

export const previews = {
  prop: {
    list: () => [...PROP_IDS, 'all'],
    async build(id, stage) {
      const env = await ready(stage);
      const text = stage.params.get('text') || undefined;
      const seed = Number(stage.params.get('seed')) || undefined;
      const holder = new THREE.Group();
      holder.name = 'prop-preview';
      let centre = [0, 0.5, 0];
      let radius = 1;
      const show = (spec) => {
        const [propId, variant] = spec.split(':');
        holder.clear();
        holder.position.set(0, 0, 0);
        holder.updateMatrixWorld(true);
        if (propId === 'all') {
          // Contact sheet: rows of props in catalogue order, spaced by their own size.
          let x = 0;
          let z = 0;
          let rowDepth = 0;
          for (const pid of PROP_IDS) {
            const def = PROPS[pid];
            if (x > 34) {
              x = 0;
              z += rowDepth + 2.5;
              rowDepth = 0;
            }
            const object = env.buildProp(pid, { variant: def.variants[0], text: 'SECTOR 7' });
            // Hanging props (awning, clothesline, pipe run) are shown at the height they would be mounted.
            const low = new THREE.Box3().setFromObject(object).min.y;
            object.position.set(x + def.size[0] / 2, low < -0.02 ? 0.9 - low : 0, z + def.size[2] / 2);
            holder.add(object);
            x += def.size[0] + 2;
            rowDepth = Math.max(rowDepth, def.size[2]);
          }
          centre = [20, 1, (z + rowDepth) / 2];
          radius = 26;
          return { props: PROP_IDS.length };
        }
        const def = PROPS[propId];
        const object = env.buildProp(propId, { variant, text, seed });
        object.traverse((o) => {
          if (/** @type {any} */ (o).isMesh) o.receiveShadow = true;
        });
        holder.add(object);
        if (def) {
          centre = [0, def.size[1] / 2, 0];
          radius = Math.hypot(def.size[0], def.size[1], def.size[2]) / 2;
          // Wall- and line-mounted props (awning, clothesline, pipe run) hang BELOW their origin:
          // lift them clear of the stage floor and frame what is actually there.
          const box = new THREE.Box3().setFromObject(object);
          if (!box.isEmpty() && box.min.y < -0.02) {
            const lift = 0.9 - box.min.y;
            holder.position.y = lift;
            holder.updateMatrixWorld(true);
            const size = box.getSize(new THREE.Vector3());
            const mid = box.getCenter(new THREE.Vector3());
            centre = [mid.x, mid.y + lift, mid.z];
            radius = Math.max(0.5, size.length() / 2);
          }
        }
        const report = env.dev.registry.fitReport().find((f) => f.id === propId);
        const info = report ? { source: report.source, triangles: report.triangles, fit: report.ok ? 'ok' : report.problems, bounds: report.bounds } : {};
        console.log(`PROP ${spec} ${JSON.stringify(info)}`);
        return info;
      };
      show(id);
      hook({
        show(spec) {
          const info = show(spec);
          holder.traverse((o) => {
            if (/** @type {any} */ (o).isMesh) o.castShadow = true;
          });
          return info;
        },
        /** Look at the current prop from `deg` round the Y axis (0 = from +Z), a little above. */
        orbit(deg) {
          const a = (deg * Math.PI) / 180;
          const dist = (radius / Math.sin((stage.camera.fov * Math.PI) / 360)) * 1.12;
          stage.setCamera([centre[0] + Math.sin(a) * dist * 0.9, centre[1] + dist * 0.36, centre[2] + Math.cos(a) * dist * 0.9], centre);
        },
      });
      return { object: holder, dispose: () => env.dispose() };
    },
  },
  map: {
    list: () => [...MAP_IDS],
    async build(id, stage) {
      const mapDef = stage.ctx.mapDef && stage.ctx.mapDef.id === id ? stage.ctx.mapDef : await loadMap(id);
      const env = await ready(stage);
      stage.ctx.environment = env;
      const handle = await env.buildMap(mapDef);
      console.log(`MAP ${id} ${JSON.stringify(env.dev.stats())}`);
      const b = mapDef.bounds;
      const cx = (b.min[0] + b.max[0]) / 2;
      const cz = (b.min[2] + b.max[2]) / 2;
      const span = Math.max(b.max[0] - b.min[0], b.max[2] - b.min[2]);
      // The stage sun only shadows a small disc by default: widen it to the map.
      const sun = stage.ctx.engine?.sun;
      if (sun?.shadow?.camera) {
        const r = span * 0.75;
        const dir = sun.position.clone().sub(sun.target.position).normalize();
        sun.target.position.set(cx, 0, cz);
        sun.position.copy(sun.target.position).addScaledVector(dir, r * 2);
        Object.assign(sun.shadow.camera, { left: -r, right: r, top: r, bottom: -r, near: 1, far: r * 4.5 });
        sun.shadow.camera.updateProjectionMatrix();
        sun.shadow.mapSize.set(4096, 4096);
        sun.shadow.normalBias = 0.06;
        sun.shadow.bias = -0.0004;
        sun.target.updateMatrixWorld();
      }
      hook({
        stats: () => env.dev.stats(),
        frame: () => stage.ctx.engine?.getStats?.(),
        /** Camera pose as cam= takes it: position, yaw and pitch in degrees. */
        pose(x, y, z, yawDeg, pitchDeg) {
          const yaw = (yawDeg * Math.PI) / 180;
          const pitch = (pitchDeg * Math.PI) / 180;
          stage.setCamera([x, y, z], [x - Math.sin(yaw) * Math.cos(pitch) * 10, y + Math.sin(pitch) * 10, z - Math.cos(yaw) * Math.cos(pitch) * 10]);
        },
        sky: (x, y, z) => env.getSkyVisibility(x, y, z),
      });
      return {
        update: (dt, time) => env.update(dt, { time, dt }),
        dispose: () => {
          handle?.dispose();
          env.dispose();
        },
        camera: { pos: [cx + span * 0.45, span * 0.5, cz + span * 0.6], target: [cx, 0, cz] },
      };
    },
  },
};
