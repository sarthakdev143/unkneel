// Viewer previews for the `viewmodel` kind (CONTRACT 11.3): the real rig,
// driven by the viewer's mock game.
//
//   viewmodel:kr7            idle
//   viewmodel:kr7:reload     any mock script (fire, reload, ads, sprint, switch, melee, throw, cycle)
//   viewmodel:knife          the knife (weapon 3) looping its combo: draw flip, a slash that lands,
//                            a slash at nothing, a stab that kills (hit-stop, trail, finisher)
//   viewmodel:knife:slash    one knife script looping: draw, idle, slash, stab, kill, slashkill,
//                            miss, quick, combo, walk, sprint, sprintstop, sprintslash, throw,
//                            switch, predicted, hold (FIRE held: slashes back to back), holdair
//                            (the same at nothing)
//                            (the camera kick of a hit is the game camera's, not drawn here)
//
// Private dev parameters (the owner's harness; the scripted player lives in dev/driver.js):
//   vm=<script>&at=<s>[&rate=<x>]    deterministic: run <script> to exactly <s> seconds and hold
//                                    (or keep playing at <x> times real time)
//   vm=<script>&sheet=a:b:n | t,t,t  contact sheet of n poses between a and b seconds (or the listed times);
//                                    sets window.__vmSheet when complete
//   inspect=yaw,pitch,dist[,x,y,z]   orbit the rig with a dev camera (degrees, metres; target in camera space)
//   hip=x,y,z,pitch,yaw,roll         try a hip pose
//   nocull=1                         draw everything, also what the rig hides because it cannot be seen
//   team=1|2                         kit colours (harness only)
// Every contact-sheet tile is labelled with its time and the rig's draw calls in that frame.

import { WEAPON_IDS, WEAPONS } from '../../../shared/weapons.js';
import { createViewmodel } from './index.js';
import { createDriver, SCRIPTS } from './dev/driver.js';

/** The viewer's script names (CONTRACT 11.3) -> the harness scripts, and how long each runs before it loops. */
const MOCK_TO_SCRIPT = { idle: 'idle', walk: 'walk', sprint: 'sprint', fire: 'fire', reload: 'reload_empty', ads: 'ads', switch: 'switch', melee: 'melee', throw: 'throw', cycle: 'tap' };
const LOOP_SECONDS = {
  fire: 2, reload_empty: 3.4, ads: 2.4, switch: 2.4, melee: 1.5, throw: 2.6, tap: 1.6,
  knife_draw: 1.2, knife_idle: 4, knife_slash: 1, knife_stab: 1.3, knife_kill: 1.4, knife_slashkill: 1.1, knife_miss: 2,
  knife_quick: 1.1, knife_combo: 4, knife_walk: 3, knife_sprint: 2.5, knife_sprintstop: 1.8, knife_sprintslash: 1.9,
  knife_throw: 2.6, knife_switch: 2.6, knife_predicted: 1.2, knife_hold: 2.2, knife_holdair: 2.2,
};

function numbers(text) {
  return (text || '').split(',').map(Number);
}

function sheetTimes(text) {
  if (text.includes(':')) {
    const [a, b, n] = text.split(':').map(Number);
    const out = [];
    for (let i = 0; i < n; i++) out.push(a + ((b - a) * i) / Math.max(1, n - 1));
    return out;
  }
  return numbers(text).filter(Number.isFinite);
}

/** Contact sheet: one pose per frame, each copied off the GL canvas into a tile right after it was drawn. */
function createSheet(stage, times, label, stats) {
  const gl = stage.renderer.domElement;
  const canvas = document.createElement('canvas');
  canvas.width = gl.width;
  canvas.height = gl.height;
  canvas.style.cssText = 'position:absolute;left:0;top:0;width:100%;height:100%;z-index:50;display:none';
  stage.overlay.append(canvas);
  const g = canvas.getContext('2d');
  const cols = Math.ceil(Math.sqrt(times.length));
  const rows = cols;
  const tw = canvas.width / cols;
  const th = canvas.height / rows;
  g.fillStyle = '#101214';
  g.fillRect(0, 0, canvas.width, canvas.height);
  return {
    capture(i) {
      const x = (i % cols) * tw;
      const y = Math.floor(i / cols) * th;
      g.drawImage(gl, 0, 0, gl.width, gl.height, x, y, tw, th);
      g.font = `${Math.round(th * 0.06)}px ui-monospace, monospace`;
      g.fillStyle = 'rgba(0,0,0,0.6)';
      const text = `${label} ${times[i].toFixed(2)}s  ${stats().calls} calls`;
      g.fillRect(x, y, g.measureText(text).width + 12, th * 0.085);
      g.fillStyle = '#ffd24a';
      g.fillText(text, x + 6, y + th * 0.062);
      if (i === times.length - 1) {
        canvas.style.display = 'block';
        window.__vmSheet = true;
      }
    },
    dispose: () => canvas.remove(),
  };
}

export const previews = {
  viewmodel: {
    list: () => [...WEAPON_IDS, 'knife'],
    async build(id, stage) {
      const params = stage.params;
      const weapon = WEAPONS[id.split(':')[0]] ? id.split(':')[0] : 'kr7';
      let script = params.get('vm');
      let loop = 0;
      if (!script && id.split(':')[0] === 'knife') {
        // The knife is weapon 3: the scripted player holds it (the mock game only knows the guns).
        const anim = params.get('anim') || id.split(':')[1] || 'combo';
        script = SCRIPTS.includes(`knife_${anim}`) ? `knife_${anim}` : 'knife_combo';
        loop = LOOP_SECONDS[script] || 0;
      } else if (!script && WEAPONS[weapon].slotType === 'secondary') {
        // The viewer's mock game asks for slot 0 in every script, so it holsters a secondary
        // half a second after putting it in the hands. Secondaries are previewed with the
        // owner's scripted player instead, looping the same script names in real time.
        const anim = params.get('anim') || id.split(':')[1] || 'idle';
        script = MOCK_TO_SCRIPT[anim] || 'idle';
        loop = LOOP_SECONDS[script] || 0;
      }
      const driver = script ? createDriver(stage.ctx, { weapon, script, team: params.get('team') }) : null;
      const vm = createViewmodel();
      vm.init(driver ? driver.ctx : stage.ctx);
      stage.ctx.viewmodel = vm;
      const inspect = numbers(params.get('inspect'));
      if (inspect.length >= 3 && inspect.every(Number.isFinite)) {
        vm._dev.inspect(inspect[0], inspect[1], inspect[2], inspect[3] ?? 0.1, inspect[4] ?? -0.16, inspect[5] ?? -0.4);
      }
      const hip = numbers(params.get('hip'));
      if (hip.length === 6 && hip.every(Number.isFinite)) vm._dev.overrides.hip = hip;
      if (params.get('nocull')) vm._dev.overrides.noCull = true;
      window.__vm = { vm, driver, scripts: SCRIPTS };
      if (!driver) {
        return {
          update(dt) {
            vm.update(dt, stage.ctx.debug.frame);
          },
          dispose: () => vm.dispose(),
        };
      }

      const each = (dt, frame) => vm.update(dt, frame);
      const sheetArg = params.get('sheet');
      if (sheetArg) {
        const times = sheetTimes(sheetArg);
        const sheet = createSheet(stage, times, `${weapon} ${script}`, vm._dev.stats);
        let next = 0;
        return {
          update() {
            if (next >= times.length) return;
            const i = next++;
            driver.stepTo(times[i], each);
            vm.update(0, driver.frame);
            // After this frame is drawn (same task, before the buffer is presented), keep it as a tile.
            queueMicrotask(() => sheet.capture(i));
          },
          dispose() {
            sheet.dispose();
            vm.dispose();
          },
        };
      }
      const at = loop ? 0 : Number(params.get('at') ?? 0.5);
      const rate = loop ? 1 : Number(params.get('rate') ?? 0);
      let wall = 0;
      return {
        update(dt) {
          wall += dt;
          if (loop && at + wall * rate > loop) {
            wall = 0;
            driver.restart();
          }
          driver.stepTo(at + wall * rate, each);
          vm.update(0, driver.frame);
        },
        dispose: () => vm.dispose(),
      };
    },
  },
};
