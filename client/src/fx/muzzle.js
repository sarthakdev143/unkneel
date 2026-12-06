// Muzzle flashes. Other players' flashes are ordinary particles in the world
// scene; the local player's flash is a tiny batch in engine.viewScene that is
// re-posed on the viewmodel's muzzle every frame it lives (CONTRACT 9.10), so
// it stays on the barrel while the view turns.

import { CELL } from './atlas.js';
import { STRIDE } from './spriteBatch.js';
import { rand, randRange, randInt } from './rng.js';

/** Two frames at 60 Hz. */
const LIFE = 0.03;
/** Glow, bore jet, end-on star, two brake-port jets. */
export const VIEW_FLASH_SPRITES = 5;

/** Flash size, light and smoke by WeaponDef.soundClass. `ports`: a brake that throws side jets. */
export const MUZZLE = Object.freeze({
  ar: { k: 1, light: 13, range: 7, ports: true },
  br: { k: 1.2, light: 17, range: 8, ports: true },
  smg: { k: 0.78, light: 9, range: 6, ports: false },
  shotgun: { k: 1.45, light: 22, range: 9, ports: false },
  sniper: { k: 1.6, light: 26, range: 10, ports: true },
  dmr: { k: 1.35, light: 21, range: 9, ports: true },
  lmg: { k: 1.15, light: 16, range: 8, ports: false },
  pistol: { k: 0.62, light: 7, range: 5, ports: false },
  revolver: { k: 0.9, light: 12, range: 6.5, ports: false },
});
export const MUZZLE_LIGHT_COLOR = 0xffc27a;
export const MUZZLE_LIGHT_SECONDS = 0.06;

const side = { x: 1, y: 0, z: 0 };

/**
 * A unit vector across `dir`, turned by `turn` radians about it, into `side`. Brakes vent
 * roughly level, so the turn only tilts the pair a little.
 * @param {{x: number, y: number, z: number}} dir unit (overwritten by dx, dy, dz when those are given)
 * @param {number} turn @param {number} [dx] @param {number} [dy] @param {number} [dz]
 */
export function sideOf(dir, turn, dx, dy, dz) {
  if (dx !== undefined) {
    dir.x = dx;
    dir.y = dy;
    dir.z = dz;
  }
  // Level vector across the bore (falls back to +X when the bore points straight up or down).
  let sx = -dir.z;
  let sz = dir.x;
  const l = Math.hypot(sx, sz);
  if (l < 1e-4) {
    sx = 1;
    sz = 0;
  } else {
    sx /= l;
    sz /= l;
  }
  // The third axis (dir x side): square to both, so the tilt stays across the bore.
  const ux = dir.y * sz;
  const uy = dir.z * sx - dir.x * sz;
  const uz = -dir.y * sx;
  const tilt = Math.sin(turn) * 0.35;
  const c = Math.cos(tilt);
  const s = Math.sin(tilt);
  side.x = sx * c + ux * s;
  side.y = uy * s;
  side.z = sz * c + uz * s;
  return side;
}

/**
 * @param {ReturnType<import('./peers.js').createPeers>} peers
 * @param {ReturnType<import('./spriteBatch.js').createSpriteBatch>} batch unsorted, in engine.viewScene, VIEW_FLASH_SPRITES sprites
 */
export function createViewFlash(peers, batch) {
  const pos = { x: 0, y: 0, z: 0 };
  const dir = { x: 0, y: 0, z: -1 };
  let age = LIFE;
  let k = 1;
  let rot = 0;
  let star = CELL.STAR0;
  let ports = false;
  let portTurn = 0;
  let portLen = 1;
  let stretch = 1;

  function sprite(w, x, y, z, size, alpha, turn, cell, heat, ax, ay, az) {
    const S = batch.stage;
    S[w] = x;
    S[w + 1] = y;
    S[w + 2] = z;
    S[w + 3] = size;
    S[w + 4] = 1;
    S[w + 5] = 1;
    S[w + 6] = 1;
    S[w + 7] = alpha;
    S[w + 8] = turn;
    S[w + 9] = cell;
    S[w + 10] = heat;
    S[w + 11] = 0;
    S[w + 12] = ax;
    S[w + 13] = ay;
    S[w + 14] = az;
    S[w + 15] = -1;
    S[w + 16] = 1;
    S[w + 17] = 1;
    S[w + 18] = -1e4;
    S[w + 19] = 0;
  }

  return {
    get active() {
      return age < LIFE;
    },

    /**
     * Start a flash for one shot.
     * @param {{k: number, ports: boolean}} look entry of MUZZLE @param {number} aim 0 hip .. 1 aiming (a flash in the sight picture is kept small)
     */
    trigger(look, aim) {
      age = 0;
      k = look.k * randRange(0.8, 1.15) * (1 - 0.4 * aim);
      rot = rand() * 6.2832;
      star = CELL.STAR0 + randInt(3);
      ports = !!look.ports;
      portTurn = rand() * 6.2832;
      portLen = randRange(0.7, 1.2);
      stretch = randRange(0.8, 1.25);
    },

    update(dt) {
      if (age >= LIFE) {
        if (batch.mesh.visible) batch.commit(0);
        return;
      }
      const ok = peers.muzzleView(pos, dir);
      if (!ok) {
        age = LIFE;
        batch.commit(0);
        return;
      }
      const t = age / LIFE;
      age += dt;
      // First frame: tight and white. Second: swollen, cooler, half gone.
      const heat = 1.4 - 0.5 * t;
      const alpha = 1 - t * t * 0.75;
      const swell = 1 + 0.7 * t;
      const len = 0.32 * k * stretch * swell;
      sprite(0, pos.x + dir.x * 0.015, pos.y + dir.y * 0.015, pos.z + dir.z * 0.015, 0.46 * k * swell, alpha * 0.4, 0, CELL.GLOW, heat * 0.75, 0, 0, 0);
      sprite(STRIDE, pos.x + dir.x * len * 0.5, pos.y + dir.y * len * 0.5, pos.z + dir.z * len * 0.5, 0.14 * k * swell, alpha, 0, CELL.JET0, heat, dir.x * len, dir.y * len, dir.z * len);
      sprite(STRIDE * 2, pos.x + dir.x * 0.03, pos.y + dir.y * 0.03, pos.z + dir.z * 0.03, 0.21 * k * swell, alpha, rot, star, heat, 0, 0, 0);
      if (!ports) {
        batch.commit(3);
        return;
      }
      // A brake vents sideways: two short jets across the bore, raked a little forward.
      sideOf(dir, portTurn);
      const pl = 0.14 * k * portLen * swell;
      for (let i = 0; i < 2; i++) {
        const sign = i === 0 ? 1 : -1;
        const jx = side.x * sign + dir.x * 0.45;
        const jy = side.y * sign + dir.y * 0.45;
        const jz = side.z * sign + dir.z * 0.45;
        sprite(STRIDE * (3 + i), pos.x + jx * pl * 0.5, pos.y + jy * pl * 0.5, pos.z + jz * pl * 0.5, 0.065 * k * swell, alpha * 0.9, 0, CELL.JET0, heat * 0.9, jx * pl, jy * pl, jz * pl);
      }
      batch.commit(5);
    },

    clear() {
      age = LIFE;
      batch.commit(0);
    },
  };
}
