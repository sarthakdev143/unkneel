// The simulated particle pool: one dense Float32Array of records, integrated
// on the CPU each frame and written straight into a sprite batch. Emitting and
// updating allocate nothing; a full pool recycles its most worn-out particle.

import { rand, randInt } from './rng.js';
import { STRIDE } from './spriteBatch.js';

const REC = 24;
const PX = 0;
const PY = 1;
const PZ = 2;
const VX = 3;
const VY = 4;
const VZ = 5;
const AGE = 6;
const LIFE = 7;
const SIZE = 8;
const GROW = 9;
const ROT = 10;
const SPIN = 11;
const CR = 12;
const CG = 13;
const CB = 14;
const ALPHA = 15;
const HEAT = 16;
const KIND_ID = 17;
const CELL_ID = 18;
const SUN = 19;
const SKY = 20;
const GROUND = 21;
const LAMP = 22;
const PHASE = 23;

const G = 9.81;
const NO_GROUND = -1e4;
const STEAL_PROBES = 6;

/**
 * @param {ReturnType<import('./spriteBatch.js').createSpriteBatch>} batch
 * @param {number} capacity records preallocated (the batch must hold as many)
 */
export function createParticles(batch, capacity) {
  const P = new Float32Array(capacity * REC);
  /** @type {import('./kinds.js').ParticleKind[]} */
  const kinds = [];
  let count = 0;
  let limit = capacity;
  // Light and ground of the burst being emitted (set once per effect, not per particle).
  // shortcut: sampled once per burst at its emit point and never re-probed, so a later shadow move or a lightPool flash does not relight it, upgrade if update() ever runs a light probe per particle.
  let envSun = 1;
  let envSky = 1;
  let envGround = NO_GROUND;
  let envLamp = 0;

  function kindId(kind) {
    let id = kinds.indexOf(kind);
    if (id < 0) {
      id = kinds.length;
      kinds.push(kind);
    }
    return id;
  }

  /** The most worn-out of a few random particles makes room when the pool is full. */
  function steal() {
    let pick = 0;
    let worst = -1;
    for (let k = 0; k < STEAL_PROBES; k++) {
      const i = randInt(count);
      const wear = P[i * REC + AGE] / P[i * REC + LIFE];
      if (wear > worst) {
        worst = wear;
        pick = i;
      }
    }
    return pick;
  }

  return {
    get count() {
      return count;
    },
    capacity,

    /** Live particle budget (quality). Extra particles die off on their own. */
    setLimit(n) {
      limit = Math.max(16, Math.min(capacity, n | 0));
    },

    /** Register every kind up front so emit() never grows the table mid-match. */
    registerKinds(table) {
      for (const name of Object.keys(table)) kindId(table[name]);
    },

    /**
     * Light and ground shared by the particles emitted next.
     * @param {number} sun 0..1 direct sun reaching the effect
     * @param {number} sky 0..1 sky visibility
     * @param {number} ground height of the ground under it (NO_GROUND: none)
     * @param {number} lamp baked lamp light
     */
    setEnv(sun, sky, ground, lamp) {
      envSun = sun;
      envSky = sky;
      envGround = ground;
      envLamp = lamp;
    },
    NO_GROUND,

    /**
     * @param {import('./kinds.js').ParticleKind} kind
     * @param {number} size start diameter in metres @param {number} grow end size / start size
     * @param {number} life seconds @param {number} r linear albedo @param {number} g @param {number} b
     * @param {number} alpha peak opacity @param {number} heat 0 = lit by the scene, above 0 = glowing
     */
    emit(kind, x, y, z, vx, vy, vz, size, grow, life, r, g, b, alpha, heat) {
      const i = count < limit ? count++ : steal();
      const o = i * REC;
      P[o + PX] = x;
      P[o + PY] = y;
      P[o + PZ] = z;
      P[o + VX] = vx;
      P[o + VY] = vy;
      P[o + VZ] = vz;
      P[o + AGE] = 0;
      P[o + LIFE] = life > 0.001 ? life : 0.001;
      P[o + SIZE] = size;
      P[o + GROW] = grow;
      P[o + ROT] = rand() * 6.2832;
      P[o + SPIN] = (rand() * 2 - 1) * kind.spin;
      P[o + CR] = r;
      P[o + CG] = g;
      P[o + CB] = b;
      P[o + ALPHA] = alpha;
      P[o + HEAT] = heat;
      P[o + KIND_ID] = kindId(kind);
      P[o + CELL_ID] = kind.cell + (kind.cells > 1 ? randInt(kind.cells) : 0);
      P[o + SUN] = envSun;
      P[o + SKY] = envSky;
      P[o + GROUND] = envGround;
      P[o + LAMP] = envLamp;
      P[o + PHASE] = rand() * 6.2832;
      return i;
    },

    /** Override the atlas cell emit() picked for particle i. */
    setCell(i, cell) {
      if (i >= 0 && i < count) P[i * REC + CELL_ID] = cell;
    },

    /**
     * Integrate, then write and commit the batch.
     * @param {number} dt @param {number} time seconds (turbulence clock)
     * @param {{x: number, y: number, z: number}} eye camera position
     * @param {{x: number, y: number, z: number}} fwd camera forward (unit)
     * @param {number} windX m/s @param {number} windZ m/s
     */
    update(dt, time, eye, fwd, windX, windZ) {
      const S = batch.stage;
      const key = batch.key;
      let i = 0;
      while (i < count) {
        const o = i * REC;
        const age = P[o + AGE] + dt;
        const life = P[o + LIFE];
        if (age >= life) {
          count--;
          if (i !== count) {
            const from = count * REC;
            for (let k = 0; k < REC; k++) P[o + k] = P[from + k];
          }
          continue;
        }
        P[o + AGE] = age;
        const kind = kinds[P[o + KIND_ID]];
        const t = age / life;

        let vx = P[o + VX];
        let vy = P[o + VY];
        let vz = P[o + VZ];
        let px = P[o + PX];
        let py = P[o + PY];
        let pz = P[o + PZ];
        if (kind.drag > 0) {
          const keep = Math.max(0, 1 - kind.drag * dt);
          vx *= keep;
          vy *= keep;
          vz *= keep;
        }
        vy -= G * kind.gravity * dt;
        if (kind.turbulence > 0) {
          const a = kind.turbulence * dt;
          const ph = P[o + PHASE];
          vx += a * Math.sin(py * 1.3 + time * 1.7 + ph);
          vy += a * 0.4 * Math.sin(px * 1.1 + time * 1.3 + ph * 1.7);
          vz += a * Math.cos(py * 1.7 - time * 1.1 + ph * 2.3);
        }
        px += (vx + windX * kind.wind) * dt;
        py += vy * dt;
        pz += (vz + windZ * kind.wind) * dt;

        const u = 1 - t;
        const size = P[o + SIZE] * (1 + (P[o + GROW] - 1) * (1 - (kind.growPow === 3 ? u * u * u : u * u)));
        const ground = P[o + GROUND];
        if (kind.bounce > 0 && vy < 0 && py < ground + size * 0.35) {
          py = ground + size * 0.35;
          if (vy > -0.9) {
            // Came to rest: lie still for what is left of the life.
            vx = vy = vz = 0;
            P[o + SPIN] = 0;
          } else {
            vy = -vy * kind.bounce;
            vx *= 0.62;
            vz *= 0.62;
            P[o + SPIN] *= 0.5;
          }
        }
        P[o + PX] = px;
        P[o + PY] = py;
        P[o + PZ] = pz;
        P[o + VX] = vx;
        P[o + VY] = vy;
        P[o + VZ] = vz;
        const rot = P[o + ROT] + P[o + SPIN] * dt;
        P[o + ROT] = rot;
        let heat = P[o + HEAT];
        if (kind.cool > 0 && heat > 0) {
          heat *= Math.max(0, 1 - kind.cool * dt);
          P[o + HEAT] = heat;
        }

        let alpha = P[o + ALPHA];
        if (t < kind.fadeIn) alpha *= t / kind.fadeIn;
        if (t > kind.fadeOut) {
          const f = u / (1 - kind.fadeOut);
          alpha *= f * f * (3 - 2 * f);
        }

        const w = i * STRIDE;
        S[w] = px;
        S[w + 1] = py;
        S[w + 2] = pz;
        S[w + 3] = size;
        S[w + 4] = P[o + CR];
        S[w + 5] = P[o + CG];
        S[w + 6] = P[o + CB];
        S[w + 7] = alpha;
        S[w + 8] = rot;
        S[w + 9] = P[o + CELL_ID];
        S[w + 10] = heat;
        S[w + 11] = kind.volume;
        if (kind.stretch > 0) {
          S[w + 12] = vx * kind.stretch;
          S[w + 13] = vy * kind.stretch;
          S[w + 14] = vz * kind.stretch;
        } else {
          S[w + 12] = 0;
          S[w + 13] = 0;
          S[w + 14] = 0;
        }
        S[w + 15] = 0;
        S[w + 16] = P[o + SUN];
        S[w + 17] = P[o + SKY];
        S[w + 18] = ground;
        S[w + 19] = P[o + LAMP];
        key[i] = (px - eye.x) * fwd.x + (py - eye.y) * fwd.y + (pz - eye.z) * fwd.z;
        i++;
      }
      batch.commit(count);
    },

    clear() {
      count = 0;
      batch.commit(0);
    },
  };
}
