// Viewer previews for the `character` kind (CONTRACT 11.3).
//
//   character:alpha | bravo | neutral            idle soldier
//   character:<team>:<anim>                      idle, walk, run, sprint, strafe, strafel, back, diag, crouch,
//                                                crouchwalk, aim, aimup, aimdown, fire, reload, reload_empty, reloadswitch,
//                                                melee, throw, jump, slide, switch, turn, stance, dead, tpose,
//                                                knife (the knife hold), slash, stab (the knife's swings), slashchain
//                                                (FIRE held: a slash every cooldown, forehand and backhand in turn),
//                                                leanleft, leanright, leanaim (peek & fire at the sim's rates, 2.8 s loop)
//   character:squad[:<mock script>]              the real RemotePlayers manager over mock dummies (name tags, LOD,
//                                                grenades with :throw); n=<count>, target=<id> (enemy tag)
//
// Without cam= the soldier is framed from its front right (the side the stage sun lights) and
// plays in real time whatever the frame rate. Extra URL params: weapon=<id> (or knife; knife,
// slash and stab hold the knife by default, switch with the knife swaps it with the kr7),
// pitch=<deg>, lod=0|1, freeze=<s> (simulate that long, then hold), lean=<-1..1> (held through a
// scene that sets none, e.g. a reload while leaning; positive leans right),
// phase=<0..1> (hold at that point of the stride), chrono=<n>&every=<s> (n exposures of one moving
// soldier, to check that planted feet do not slide), variant=back|front|side|crumple&mirror=1 (dead),
// fade=<0..1> (corpse stipple), camo=<id> (the held gun in that camo, as animator.setCamo puts it on at a
// spawn), scan=1 (the realistic scan soldier, as in the game, instead of the
// procedural one). The knife swings start 0.4 s into each loop: a stab draws back by 0.54 s and
// strikes at 0.64 s, a slash is cocked at 0.44 s and strikes at 0.5 s (freeze= those).
// reload and reload_empty start 0.5 s into each loop (animator.reload(false | true)) and hold
// RELOADING as long as the sim's reload of the weapon (a shell gun loads 4 shells tactical, a
// full tube empty). sheet=a:b:n | t,t,t: a contact sheet through the viewer's stage.sheet, the
// soldier stepped at 1/60 s to each time and held for its tile, labelled `<weapon> <anim>`.

import * as THREE from 'three';
import { PFLAG, TEAM, MOVE, MELEE_KIND } from '../../../shared/constants.js';
import { WEAPONS, MELEE, meleeParams } from '../../../shared/weapons.js';
import { createSoldier } from '../models/character/soldier.js';
import { loadScanSoldier, scanSoldier, prepareScanTextures } from '../models/character/scanSoldier.js';
import { createKitMaterials } from '../models/character/kitMaterial.js';
import { createWeaponRack } from '../models/character/weaponRack.js';
import { Pose } from '../models/character/pose.js';
import { createCharacters } from './index.js';

const BASE = PFLAG.ALIVE | PFLAG.ON_GROUND;
const STEP = 1 / 60;
const ANIMS = ['idle', 'walk', 'run', 'sprint', 'strafe', 'strafel', 'back', 'diag', 'crouch', 'crouchwalk', 'stance', 'aim', 'aimup', 'aimdown', 'fire', 'reload', 'melee', 'throw', 'jump', 'slide', 'switch', 'turn', 'dead', 'tpose', 'knife', 'slash', 'slashchain', 'stab', 'reload_empty', 'reloadswitch', 'leanleft', 'leanright', 'leanaim'];
/** Scenes that hold the knife unless weapon= says otherwise. */
const KNIFE_ANIMS = new Set(['knife', 'slash', 'slashchain', 'stab']);
/** When a scripted knife swing starts in its loop (seconds). */
const SWING_AT = 0.4;

/**
 * A knife swing every `period` seconds, as a remote player's arrives: the flags from its first
 * tick (PFLAG.MELEE, + PFLAG.STAB) for its whole cooldown, its strike event 0.1 s before the view
 * reaches the strike (the snapshot carrying it lands ahead of the interpolated view: by 0.1 s on a LAN or
 * offline, which is what this script models, and by about 33-66 ms online).
 */
function knifeSwing(v, t, p, kind, period) {
  const attack = meleeParams(kind);
  const u = t % period;
  if (u > SWING_AT && u < SWING_AT + attack.cooldown) v.flags |= kind === MELEE_KIND.STAB ? PFLAG.MELEE | PFLAG.STAB : PFLAG.MELEE;
  p.once(`strike${kind}`, Math.floor(t / period), u > SWING_AT + attack.strikeDelay - 0.1, () => p.animator.melee(kind));
}

/**
 * How long the sim's reload of `def` runs (seconds): a magazine gun's reloadTime or
 * reloadEmptyTime; a shell gun's start, its shells (4 into the 1/3 the tactical script
 * leaves, a full tube when empty, as the first-person driver loads them) and its close.
 */
function reloadLength(def, empty) {
  if (def.reloadType !== 'shell') return empty ? def.reloadEmptyTime : def.reloadTime;
  const shells = empty ? def.magSize : def.magSize - Math.max(1, Math.floor(def.magSize / 3));
  return def.reloadStartTime + shells * def.shellTime + (empty ? def.reloadEndEmptyTime : def.reloadEndTime);
}

/** A reload 0.5 s into each loop, RELOADING for as long as the sim's, then 1.4 s of rest. */
function reloadLoop(v, t, p, empty) {
  const def = WEAPONS[v.weaponId];
  if (!def) return; // (nor reloads)
  const length = reloadLength(def, empty);
  const u = t % (length + 1.4);
  if (u > 0.5 && u < 0.5 + length) v.flags |= PFLAG.RELOADING;
  p.once('reload', Math.floor(t / (length + 1.4)), u > 0.5, () => p.animator.reload(empty));
}

/**
 * A lean at the sim's rates over a 2.8 s loop (CONTRACT 5.2 rule 14): in over LEAN_IN_TIME, held
 * to 1.6 s, back over LEAN_OUT_TIME, then upright. Linear progress, as the wire carries it.
 */
function leanCurve(t) {
  const u = t % 2.8;
  if (u < MOVE.LEAN_IN_TIME) return u / MOVE.LEAN_IN_TIME;
  if (u < 1.6) return 1;
  if (u < 1.6 + MOVE.LEAN_OUT_TIME) return 1 - (u - 1.6) / MOVE.LEAN_OUT_TIME;
  return 0;
}

/**
 * Scripts: (view, t, puppet) mutate the view for time t and trigger the
 * animator's one-shot calls. Velocities are in the soldier's own frame
 * (x right, z back) and turned into world space by the puppet.
 */
const SCRIPTS = {
  idle() {},
  walk: (v) => void (v.mz = -1.7),
  run: (v) => void (v.mz = -MOVE.WALK_SPEED),
  sprint(v) {
    v.mz = -MOVE.SPRINT_SPEED;
    v.flags |= PFLAG.SPRINTING;
  },
  strafe: (v) => void (v.mx = MOVE.WALK_SPEED * MOVE.STRAFE_MULT),
  strafel: (v) => void (v.mx = -MOVE.WALK_SPEED * MOVE.STRAFE_MULT),
  back: (v) => void (v.mz = MOVE.WALK_SPEED * MOVE.BACK_MULT),
  diag(v) {
    v.mx = 3.1;
    v.mz = -3.1;
  },
  crouch: (v) => void (v.flags |= PFLAG.CROUCHED),
  // Stand, drop to a knee, stand again, crouch-walk off and stop: every stance change in one loop.
  stance(v, t) {
    const u = t % 6;
    if (u > 1 && u < 2.6) v.flags |= PFLAG.CROUCHED;
    if (u > 3.4) v.flags |= PFLAG.CROUCHED;
    if (u > 3.4 && u < 4.8) v.mz = -MOVE.CROUCH_SPEED;
  },
  crouchwalk(v) {
    v.flags |= PFLAG.CROUCHED;
    v.mz = -MOVE.CROUCH_SPEED;
  },
  aim: (v) => void (v.flags |= PFLAG.ADS),
  aimup(v) {
    v.flags |= PFLAG.ADS;
    v.pitch = 0.75;
  },
  aimdown(v) {
    v.flags |= PFLAG.ADS;
    v.pitch = -0.65;
  },
  fire(v, t, p) {
    const def = WEAPONS[v.weaponId];
    if (!def) return; // (the knife fires nothing)
    const u = t % 1.8;
    if (u < 1.0) {
      v.flags |= PFLAG.FIRING;
      const every = def.fireMode === 'auto' ? def.fireInterval : Math.max(def.fireInterval, 0.5);
      p.every('fire', t, every, () => p.animator.fire());
    }
  },
  reload: (v, t, p) => reloadLoop(v, t, p, false),
  reload_empty: (v, t, p) => reloadLoop(v, t, p, true),
  // A tactical reload cut by a weapon switch 0.4 of the way to the insert (a revolver's tilt is up
  // then), the other weapon drawn half-way through the switch, and back again in the next loop.
  reloadswitch(v, t, p) {
    const def = WEAPONS[p.weaponId];
    if (!def) return;
    const loop = Math.floor(t / 3.6);
    const u = t % 3.6;
    const cut = 0.5 + 0.4 * def.reloadAmmoAt;
    const other = def.slotType !== 'primary' ? 'kr7' : 'p9';
    if (loop % 2 === 0) {
      if (u > 0.5 && u < cut) v.flags |= PFLAG.RELOADING;
      p.once('reload', loop, u > 0.5, () => p.animator.reload(false));
      if (u > cut && u < cut + 0.6) v.flags |= PFLAG.SWITCHING;
      if (u > cut + 0.3) v.weaponId = other;
    } else {
      if (u < 0.6) v.flags |= PFLAG.SWITCHING;
      v.weaponId = u > 0.3 ? p.weaponId : other;
    }
  },
  melee(v, t, p) {
    const u = t % 1.6;
    if (u > 0.4 && u < 0.4 + MELEE.swingTime) v.flags |= PFLAG.MELEE;
    p.once('melee', Math.floor(t / 1.6), u > 0.4, () => p.animator.melee());
  },
  throw(v, t, p) {
    const u = t % 3;
    if (u > 0.4 && u < 1.3) v.flags |= PFLAG.EQUIP;
    p.once('throw', Math.floor(t / 3), u > 1.3, () => p.animator.throwEquip('frag'));
  },
  jump(v, t) {
    const u = (t % 1.7) - 0.5;
    v.mz = -MOVE.WALK_SPEED;
    const air = (2 * MOVE.JUMP_VELOCITY) / MOVE.GRAVITY;
    if (u > 0 && u < air) {
      v.flags &= ~PFLAG.ON_GROUND;
      v.vy = MOVE.JUMP_VELOCITY - MOVE.GRAVITY * u;
      v.y = MOVE.JUMP_VELOCITY * u - 0.5 * MOVE.GRAVITY * u * u;
    }
  },
  slide(v, t) {
    const u = t % 2.6;
    v.flags |= PFLAG.SPRINTING;
    v.mz = -MOVE.SPRINT_SPEED;
    if (u > 1.1 && u < 1.1 + MOVE.SLIDE_TIME) {
      const k = (u - 1.1) / MOVE.SLIDE_TIME;
      v.flags = (v.flags & ~PFLAG.SPRINTING) | PFLAG.SLIDING | PFLAG.CROUCHED;
      v.mz = -(MOVE.SLIDE_SPEED + (MOVE.SLIDE_END_SPEED - MOVE.SLIDE_SPEED) * k);
    }
  },
  switch(v, t, p) {
    const u = t % 2.4;
    const other = p.weaponId === MELEE.id || WEAPONS[p.weaponId].slotType !== 'primary' ? 'kr7' : 'p9';
    if (u > 0.6 && u < 1.2) v.flags |= PFLAG.SWITCHING;
    v.weaponId = Math.floor(t / 2.4) % 2 === 0 ? (u > 0.9 ? other : p.weaponId) : u > 0.9 ? p.weaponId : other;
  },
  turn: (v, t) => void (v.yaw = t * 1.4),
  knife() {},
  slash: (v, t, p) => knifeSwing(v, t, p, MELEE_KIND.SLASH, 1.4),
  slashchain: (v, t, p) => knifeSwing(v, t, p, MELEE_KIND.SLASH, meleeParams(MELEE_KIND.SLASH).cooldown),
  stab: (v, t, p) => knifeSwing(v, t, p, MELEE_KIND.STAB, 2),
  leanleft: (v, t) => void (v.lean = -leanCurve(t)),
  leanright: (v, t) => void (v.lean = leanCurve(t)),
  leanaim(v, t) {
    v.lean = leanCurve(t);
    v.flags |= PFLAG.ADS;
  },
  dead(v, t, p) {
    p.once('die', 0, t > 0.35, () => p.animator.die(0, 1, p.opts.headshot, p.opts.variant ? { variant: p.opts.variant, mirror: p.opts.mirror } : undefined));
  },
};

/** `sheet=a:b:n` (n times from a to b) or `sheet=t,t,t`. */
function sheetTimes(text) {
  if (text.includes(':')) {
    const [a, b, n] = text.split(':').map(Number);
    const out = [];
    for (let i = 0; i < n; i++) out.push(a + ((b - a) * i) / Math.max(1, n - 1));
    return out;
  }
  return text.split(',').map(Number).filter(Number.isFinite);
}

function makeEnv(ctx) {
  return { ctx, materials: createKitMaterials(ctx), weapons: createWeaponRack(ctx) };
}

/** One scripted soldier. */
function makePuppet(env, team, anim, weaponId, lod, opts) {
  const soldier = createSoldier(env, { team, lod, weaponId });
  if (opts.camo) soldier.animator.setCamo(opts.camo);
  const view = { x: 0, y: 0, z: 0, yaw: 0, pitch: 0, vx: 0, vy: 0, vz: 0, mx: 0, mz: 0, flags: BASE, weaponId, lean: 0 };
  const fired = new Map();
  const puppet = {
    soldier,
    animator: soldier.animator,
    weaponId,
    opts,
    view,
    time: 0,
    travel: !!opts.travel,
    x: 0,
    z: 0,
    every(key, t, period, fn) {
      const n = Math.floor(t / period);
      if (fired.get(key) !== n) {
        fired.set(key, n);
        fn();
      }
    },
    once(key, cycle, when, fn) {
      const id = `${key}:${cycle}`;
      if (when && !fired.has(id)) {
        fired.set(id, 1);
        fn();
      }
    },
    step(dt) {
      puppet.time += dt;
      view.flags = BASE;
      view.mx = 0;
      view.mz = 0;
      view.vy = 0;
      view.y = 0;
      view.yaw = 0;
      view.pitch = opts.pitch;
      view.lean = opts.lean;
      view.weaponId = weaponId;
      (SCRIPTS[anim] || SCRIPTS.idle)(view, puppet.time, puppet);
      const c = Math.cos(view.yaw);
      const s = Math.sin(view.yaw);
      view.vx = view.mx * c + view.mz * s;
      view.vz = -view.mx * s + view.mz * c;
      // The root always moves with its velocity: planted feet hold their spot in the world by the
      // root's own displacement (locomotion.js carry). Not travelling, it is drawn back on its spot
      // (a treadmill), as before.
      puppet.x += view.vx * dt;
      puppet.z += view.vz * dt;
      view.x = puppet.x;
      view.z = puppet.z;
      soldier.animator.setPose(view);
      soldier.animator.update(dt);
      if (!puppet.travel) {
        soldier.object.position.x = 0;
        soldier.object.position.z = 0;
      }
    },
  };
  return puppet;
}

/**
 * Default framing (the viewer's own looks at a model's back, because models face -Z): the
 * soldier's front right, which is the side the stage sun lights. Several exposures of a
 * run are framed side-on to the direction of travel.
 */
function defaultCamera(anim, puppets, ruler) {
  if (puppets.length > 1) {
    let spanX = 0;
    let spanZ = 0;
    for (const p of puppets) {
      spanX = Math.max(spanX, Math.abs(p.soldier.object.position.x));
      spanZ = Math.max(spanZ, Math.abs(p.soldier.object.position.z));
    }
    const back = Math.max(spanX, spanZ) * 1.5 + 3.4;
    return spanZ >= spanX ? { pos: [back, 1.15, 0], target: [0, 0.95, 0] } : { pos: [0, 1.15, -back], target: [0, 0.95, 0] };
  }
  if (anim === 'dead') return { pos: [2.9, 2.0, -2.4], target: [0, 0.35, 0.7] };
  if (anim === 'jump') return { pos: [2.6, 1.6, -3.0], target: [0, 1.25, 0] };
  if (anim === 'slide') return { pos: [2.5, 1.3, -2.7], target: [0, 0.7, -0.2] };
  return ruler ? { pos: [2.3, 1.45, -2.9], target: [-0.45, 0.93, 0] } : { pos: [2.2, 1.45, -2.6], target: [0, 0.95, -0.1] };
}

function teamOf(name) {
  return name === 'bravo' ? TEAM.BRAVO : name === 'alpha' ? TEAM.ALPHA : TEAM.NONE;
}

async function buildSquad(stage) {
  const ctx = stage.ctx;
  const characters = createCharacters();
  await characters.init(ctx);
  ctx.characters = characters;
  const n = Number(stage.params.get('n')) || 6;
  ctx.game?.dev?.setDummies(n);
  // target=<id>: pretend that player is under the crosshair (enemy name tags).
  const target = Number(stage.params.get('target')) || 0;
  if (target && ctx.game) ctx.game.getCrosshairTarget = () => ({ id: target, enemy: true, distance: 5 });
  return {
    camera: { pos: [0, 2.4, 9.5], target: [0, 1.0, 0] },
    update(dt) {
      characters.update(dt, ctx.debug?.frame);
    },
    dispose: () => characters.dispose(),
  };
}

export const previews = {
  character: {
    list: () => ['alpha', 'bravo', 'neutral', 'squad', ...ANIMS.slice(1).map((a) => `alpha:${a}`), 'bravo:run', 'bravo:crouch', 'bravo:aim', 'bravo:dead', 'bravo:stab'],
    async build(id, stage) {
      const [teamName, animFromId] = id.split(':');
      if (teamName === 'squad') return buildSquad(stage);
      const q = stage.params;
      const anim = q.get('anim') || animFromId || 'idle';
      const requested = q.get('weapon');
      const weaponId = requested && (WEAPONS[requested] || requested === MELEE.id) ? requested : KNIFE_ANIMS.has(anim) ? MELEE.id : 'kr7';
      const lod = q.get('lod') === '1' ? 1 : 0;
      // The realistic soldier, as the game shows it (characters.init loads it there; the viewer page
      // is /dev/viewer.html, the asset is under /models/soldier/).
      if (q.get('scan') === '1' && !scanSoldier() && !(await loadScanSoldier({ base: '../models/soldier/' }))) console.warn('character preview: the scan soldier did not load, showing the procedural one');
      // Its maps at the viewer's quality preset, as characters.init sets them in the game.
      const engine = stage.ctx?.engine;
      if (scanSoldier()) prepareScanTextures(Math.min(engine?.getQuality?.()?.params?.anisotropy ?? 1, engine?.getMaxAnisotropy?.() ?? 1), engine?.renderer ?? null);
      const opts = {
        pitch: ((Number(q.get('pitch')) || 0) * Math.PI) / 180,
        variant: q.get('variant') || '',
        mirror: q.get('mirror') === '1',
        headshot: q.get('headshot') === '1',
        // lean=<-1..1>: held through any scene that sets no lean of its own (a reload while leaning).
        lean: Math.max(-1, Math.min(1, Number(q.get('lean')) || 0)),
        travel: false,
        camo: q.get('camo') || '',
      };
      const env = makeEnv(stage.ctx);
      await env.materials.warmup();
      const group = new THREE.Group();
      const team = teamOf(teamName);
      const puppets = [];
      const chrono = Math.max(0, Math.min(12, Number(q.get('chrono')) || 0));
      const freeze = q.has('freeze') ? Number(q.get('freeze')) : -1;
      const phase = q.has('phase') ? Number(q.get('phase')) : -1;

      if (chrono > 0) {
        // Multiple exposures of one soldier crossing the stage: a planted foot must stay on its spot.
        const every = Number(q.get('every')) || 0.1;
        const start = Number(q.get('from')) || 1.2;
        for (let i = 0; i < chrono; i++) {
          const p = makePuppet(env, team, anim, weaponId, lod, { ...opts, travel: true });
          const until = start + i * every;
          while (p.time < until - 1e-6) p.step(Math.min(STEP, until - p.time));
          puppets.push(p);
        }
        // Centre the run on the stage.
        const mid = puppets[Math.floor(chrono / 2)];
        for (const p of puppets) {
          p.soldier.object.position.x -= mid.x;
          p.soldier.object.position.z -= mid.z;
          group.add(p.soldier.object);
        }
      } else {
        const p = makePuppet(env, team, anim, weaponId, lod, opts);
        puppets.push(p);
        group.add(p.soldier.object);
        if (anim === 'tpose') {
          new Pose().apply(p.soldier.bones);
        } else if (anim === 'dead' && freeze < 0) {
          // The fall starts with the first frame shown.
          while (p.time < 0.34) p.step(STEP);
        } else if (freeze >= 0) {
          while (p.time < freeze - 1e-6) p.step(Math.min(STEP, freeze - p.time));
        } else if (phase >= 0) {
          // Warm up, then stop when the stride reaches the requested phase.
          while (p.time < 1.2) p.step(STEP);
          let guard = 0;
          let prev = p.animator.loco.phase;
          while (guard++ < 600) {
            p.step(STEP / 4);
            const now = p.animator.loco.phase;
            const crossed = prev <= phase ? now >= phase && now - prev < 0.5 : now >= phase && now < prev;
            prev = now;
            if (crossed) break;
          }
        }
      }
      if (q.has('fade')) for (const p of puppets) p.soldier.setFade(Number(q.get('fade')));
      const sheetArg = q.get('sheet');
      if (sheetArg && puppets.length === 1) {
        // Contact sheet: step the soldier at 1/60 s to each tile's time and hold it for that frame.
        const times = sheetTimes(sheetArg);
        const p = puppets[0];
        const sheet = stage.sheet(times, `${weaponId} ${anim}`);
        let next = 0;
        return {
          object: group,
          camera: defaultCamera(anim, puppets, q.get('ruler') === '1'),
          update() {
            if (next >= times.length) return;
            const i = next++;
            while (p.time < times[i] - 1e-6) p.step(Math.min(STEP, times[i] - p.time));
            sheet.shoot(i);
          },
          dispose() {
            sheet.dispose();
            p.soldier.dispose();
            env.materials.dispose();
            env.weapons.dispose();
          },
        };
      }
      const held = chrono > 0 || freeze >= 0 || phase >= 0 || anim === 'tpose';
      let clock = performance.now();
      return {
        object: group,
        camera: defaultCamera(anim, puppets, q.get('ruler') === '1'),
        update(dt) {
          if (held) return;
          // Real time even at a frame or two per second (software rendering): the wall clock sets
          // how far to go, in several short steps.
          const now = performance.now();
          let left = Math.min(Math.max(dt, (now - clock) / 1000), 0.6);
          clock = now;
          while (left > 1e-5) {
            const h = Math.min(left, 1 / 30);
            for (const p of puppets) p.step(h);
            left -= h;
          }
        },
        dispose() {
          for (const p of puppets) p.soldier.dispose();
          env.materials.dispose();
          env.weapons.dispose();
        },
      };
    },
  },
};
