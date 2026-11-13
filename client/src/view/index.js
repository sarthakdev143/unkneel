// ctx.viewmodel (CONTRACT 9.8): the first-person rig. Arms and weapon live in
// engine.viewScene as children of engine.viewCamera and are drawn with their
// own FOV after the world, so they never clip into walls.
//
// Each frame: sample the predicted state (sample.js) -> continuous motion
// layers (layers.js) and recoil springs (recoil.js) -> the action in progress
// (actions.js, reloads.js) -> one gun frame in camera space -> parts, hands
// and props placed on it -> arms solved (arms.js). Whatever cannot be seen in
// a frame (a weapon lowered under the view, the rounds of a seated magazine)
// is not drawn: the rig stays inside its draw budget with a prop in the hand.

import * as THREE from 'three';
import { EV } from '../../../shared/events.js';
import { WEAPONS } from '../../../shared/weapons.js';
import { createArms, RIGHT, LEFT } from './arms.js';
import { createWeaponRig } from './weaponRig.js';
import { createSample, sampleState } from './sample.js';
import { createLayers } from './layers.js';
import { createRecoil } from './recoil.js';
import { createActions } from './actions.js';
import { createActionPose, resetActionPose, createCrossFade } from './choreo.js';
import { createSpentCases } from './spentCases.js';
import { frame, frameBlend, frameMul, quatFromYXZ, smooth, clamp01, lerp, DEG } from './mathx.js';
import { HIP_FOV } from './tuning.js';

/** Depth at which first-person points are handed to the world scene (CONTRACT 9.8). */
const WORLD_DEPTH = 1.2;
const PROP_IDS = ['frag', 'flash', 'smoke', 'knife', 'shell_12g', 'speedloader_44'];

export function createViewmodel() {
  /** @type {any} */
  let ctx = null;
  const rig = new THREE.Group();
  rig.name = 'viewmodel';
  /** @type {ReturnType<typeof createArms>|null} */
  let arms = null;
  /** @type {Map<string, ReturnType<typeof createWeaponRig>>} */
  const rigs = new Map();
  /** @type {Map<string, THREE.Object3D|null>} */
  const props = new Map();
  /** @type {ReturnType<typeof createWeaponRig>|null} */
  let cur = null;
  let visible = false;
  let clock = 0;
  let sky = -1;
  let fovDirty = true;
  const offs = [];

  const S = createSample();
  const layers = createLayers();
  const recoil = createRecoil();
  const actions = createActions();
  const ap = createActionPose();
  const fade = createCrossFade();
  const gun = frame();
  const cylinder = frame();
  /** @type {ReturnType<typeof createSpentCases>|null} */
  let cases = null;
  const pivot = new THREE.Vector3();
  const v = new THREE.Vector3();
  const q = new THREE.Quaternion();
  const q2 = new THREE.Quaternion();
  const sway = { x: 0, y: 0 };
  /** Private dev overrides (preview.js): a hip pose to try, and drawing everything even where the rig would cull it. */
  const dev = { hip: null, noCull: false };

  function weaponRig(id) {
    let w = rigs.get(id);
    if (!w && WEAPONS[id]) {
      w = createWeaponRig(ctx, id);
      w.model.visible = false;
      rig.add(w.model);
      rigs.set(id, w);
      ctx.engine?.precompile?.(w.model)?.catch?.(() => {});
    }
    return w || null;
  }

  function prop(id) {
    if (props.has(id)) return props.get(id);
    let model = null;
    try {
      model = ctx.weaponModels?.buildEquipmentModel?.(id, { lod: 0 }) || null;
    } catch (err) {
      ctx.debug?.reportError?.('viewmodel', err);
    }
    if (model) {
      model.visible = false;
      model.traverse((o) => {
        if (o.isMesh) {
          o.castShadow = false;
          o.receiveShadow = false;
        }
      });
      rig.add(model);
    }
    props.set(id, model);
    return model;
  }

  function show(id) {
    if (cur && cur.id === id) return;
    if (cur) cur.model.visible = false;
    cur = weaponRig(id);
    if (cur) cur.model.visible = true;
  }

  function hide() {
    if (visible) {
      layers.reset();
      recoil.reset();
      fade.reset();
    }
    visible = false;
    rig.visible = false;
    sway.x = 0;
    sway.y = 0;
  }

  /** Rotate the gun frame by `dq` (camera space) about a camera-space point. */
  function rotateAbout(point, dq) {
    gun.p.sub(point).applyQuaternion(dq).add(point);
    gun.q.premultiply(dq);
  }

  /** The gun's frame in camera space: stance and action pose, ADS, motion layers, recoil. */
  function composeGun(w) {
    const tune = w.tune;
    const hip = dev.hip ? { p: dev.hip, r: dev.hip.slice(3) } : tune.hip;
    const adsT = smooth(S.ads);
    const sp = layers.sprint * (1 - adsT);
    const sl = layers.slide * (1 - adsT);
    const tc = layers.tac * sp;
    const tac = tune.tacSprint;
    gun.p.set(
      hip.p[0] + tune.sprint.p[0] * sp + tac.p[0] * tc + tune.slide.p[0] * sl,
      hip.p[1] + tune.sprint.p[1] * sp + tac.p[1] * tc + tune.slide.p[1] * sl,
      hip.p[2] + tune.sprint.p[2] * sp + tac.p[2] * tc + tune.slide.p[2] * sl,
    );
    quatFromYXZ(
      gun.q,
      (hip.r[0] + tune.sprint.r[0] * sp + tac.r[0] * tc + tune.slide.r[0] * sl) * DEG,
      (hip.r[1] + tune.sprint.r[1] * sp + tac.r[1] * tc + tune.slide.r[1] * sl) * DEG,
      (hip.r[2] + tune.sprint.r[2] * sp + tac.r[2] * tc + tune.slide.r[2] * sl) * DEG,
    );
    if (adsT > 0) {
      // Onto the sight line: the sight anchor ends exactly on the eye, looking down -Z.
      // The gun dips and rolls through the middle of the move, more for heavy weapons.
      frameBlend(gun, gun, w.ads, adsT);
      const mid = Math.sin(Math.PI * clamp01(S.ads));
      gun.p.y -= tune.adsArc.dip * mid;
      gun.q.premultiply(q.setFromAxisAngle(v.set(0, 0, 1), tune.adsArc.roll * DEG * mid));
    }
    // The action's own pose, about the grip (most actions lower the sights anyway).
    const keep = 1 - adsT * (1 - ap.adsKeep);
    const g = ap.gun;
    gun.p.x += g[0] * keep;
    gun.p.y += g[1] * keep;
    gun.p.z += g[2] * keep;
    gun.q.premultiply(quatFromYXZ(q, g[3] * keep * DEG, g[4] * keep * DEG, g[5] * keep * DEG));
    // Motion layers: at the hip the gun turns about the grip, aimed it turns about the eye.
    gun.p.add(layers.pos);
    pivot.copy(gun.p).multiplyScalar(1 - adsT);
    quatFromYXZ(q, layers.rot.x, layers.rot.y, layers.rot.z);
    rotateAbout(pivot, q);
    // Recoil: back along the bore, rise / yaw / roll about the shoulder (or the eye when aimed).
    v.set(0, recoil.hop, recoil.back).applyQuaternion(gun.q);
    gun.p.add(v);
    pivot.fromArray(tune.pivot).applyQuaternion(gun.q).add(gun.p).multiplyScalar(1 - adsT);
    quatFromYXZ(q, recoil.pitch, recoil.yaw, recoil.roll);
    q2.copy(gun.q).invert();
    q.premultiply(gun.q).multiply(q2);
    rotateAbout(pivot, q);
    sway.x = layers.swayYaw + recoil.yaw * 0.5;
    sway.y = layers.swayPitch + recoil.pitch * 0.5;
    return adsT;
  }

  /** The loose prop of the action: rigid in the hand that holds it, wherever the fade has that hand. */
  function placeProp(gunShown) {
    const held = ap.prop;
    if (held.visible && held.hand >= 0) frameMul(held.frame, ap.hands[held.hand], held.local);
    for (const id of PROP_IDS) {
      const want = held.visible && held.id === id && (dev.noCull || !held.solo || !gunShown);
      const model = want ? prop(id) : props.get(id);
      if (!model) continue;
      model.visible = want;
      if (!want) continue;
      model.position.copy(held.frame.p);
      model.quaternion.copy(held.frame.q);
      if (id === 'speedloader_44') {
        // Once the rounds are in the cylinder only the empty loader comes away.
        for (const child of model.children) if (child.name.includes('brass')) child.visible = !ap.prop.bare;
      }
    }
  }

  function update(dt, frameInfo) {
    const game = ctx.game;
    const view = game?.getLocalView?.();
    if (!arms || !view || !view.active || !view.firstPerson || view.alive === false) {
      hide();
      return;
    }
    sampleState(S, game.getLocalState?.() || null, view, frameInfo ? frameInfo.alpha : 1);
    if (!S.valid) {
      hide();
      return;
    }
    clock = frameInfo && Number.isFinite(frameInfo.time) ? frameInfo.time : clock + dt;
    layers.update(dt, S, clock, S.def.weight);
    recoil.update(dt);
    if ((game.getScopeOverlay?.() || 0) > 0.5) {
      // Behind the scope overlay the rig is not drawn, but its sway still moves the scope image (CONTRACT 9.13).
      visible = false;
      rig.visible = false;
      sway.x = layers.swayYaw + recoil.yaw * 0.5;
      sway.y = layers.swayPitch + recoil.pitch * 0.5;
      return;
    }
    show(S.weaponId);
    const w = cur;
    if (!w) {
      hide();
      return;
    }
    visible = true;
    rig.visible = true;
    arms.setTeam(S.team);

    // ---- the action in progress ----
    resetActionPose(ap);
    w.resetParts();
    actions.autoParts(S, recoil, ap);
    actions.pre(S, w, ap);
    fade.mark(actions.key(S), actions.atRest(S));
    const mix = fade.weight(dt);
    fade.fadeGun(ap, mix);
    const adsT = composeGun(w);
    w.model.position.copy(gun.p);
    w.model.quaternion.copy(gun.q);
    w.applyParts(ap.parts);
    actions.post(S, w, gun, ap, recoil);
    if (w.parts.mag) w.parts.mag.visible = ap.mag.visible;
    fade.fadeHands(ap, mix, gun);
    // A weapon held down under the frame is not drawn (nor is anything of it that cannot be seen).
    const gunShown = dev.noCull || !(ap.gunHidden && mix < 0.3);
    w.model.visible = gunShown;
    if (dev.noCull) w.uncull();
    else w.cull(ap.mag, ap.chambered, adsT);

    // ---- arms and props ----
    const tune = w.tune;
    for (let side = RIGHT; side <= LEFT; side++) {
      const h = ap.hands[side];
      arms.hands[side].p.copy(h.p);
      arms.hands[side].q.copy(h.q);
      arms.fingers[side].set(h.pose);
      arms.elbows[side].fromArray(tune.elbows[side]);
      arms.shoulders[side].fromArray(tune.shoulders[side]);
    }
    arms.solve();
    placeProp(gunShown);
    if (w.parts.cylinder && cases) {
      w.nodeFrame('cylinder', gun, cylinder);
      cases.setEmpty(w, ap.bores);
      cases.update(ap.ejectT, w, cylinder, S.pitch);
    } else cases?.update(-1, null, cylinder, 0);

    // ---- own FOV and light ----
    const engine = ctx.engine;
    const cam = engine?.viewCamera;
    if (cam) {
      const fov = lerp(HIP_FOV, tune.adsFov, adsT);
      if (fovDirty || Math.abs(cam.fov - fov) > 1e-4) {
        cam.fov = fov;
        cam.updateProjectionMatrix();
        fovDirty = false;
      }
    }
    const open = ctx.environment?.getSkyVisibility?.(view.x, view.y, view.z);
    const target = Number.isFinite(open) ? clamp01(open) : 1;
    sky = sky < 0 ? target : sky + (target - sky) * (1 - Math.exp(-dt * 6));
    engine?.setViewLight?.(sky, 0.35 + 0.65 * sky);
    rig.updateMatrixWorld(true);
  }

  /** A point of the first-person layer -> the world-scene point that coincides on screen. */
  function toWorldScene(node, out) {
    const engine = ctx.engine;
    if (!engine?.viewCamera || !engine.camera) return null;
    v.setFromMatrixPosition(node.matrixWorld);
    v.project(engine.viewCamera);
    v.z = 0.5;
    v.unproject(engine.camera);
    v.sub(engine.camera.position).normalize().multiplyScalar(WORLD_DEPTH).add(engine.camera.position);
    out.x = v.x;
    out.y = v.y;
    out.z = v.z;
    return out;
  }

  /** World-space direction of a local axis of an anchor. */
  function axisOf(node, x, y, z, out) {
    v.set(x, y, z).transformDirection(node.matrixWorld);
    out.x = v.x;
    out.y = v.y;
    out.z = v.z;
  }

  const anchor = (name) => (visible && cur ? cur.anchors[name] || null : null);

  return {
    init(context) {
      ctx = context;
      const engine = ctx.engine;
      arms = createArms(ctx);
      rig.add(arms.object);
      cases = createSpentCases(ctx, rig);
      rig.visible = false;
      if (engine?.viewCamera) {
        engine.viewCamera.add(rig);
        engine.viewCamera.fov = HIP_FOV;
        engine.viewCamera.updateProjectionMatrix();
        engine.precompile?.(arms.object)?.catch?.(() => {});
      }
      const on = (name, fn) => offs.push(ctx.events.on(name, fn));
      on(EV.LOCAL_FIRE, (shot) => {
        const w = rigs.get(shot.weaponId);
        if (w) recoil.fire(w.def, w.tune.kick, shot, S.ads);
      });
      on(EV.LOCAL_DRY_FIRE, () => recoil.dry());
      on(EV.JUMP, (p) => {
        if (p.local) layers.onJump();
      });
      on(EV.LAND, (p) => {
        if (p.local) layers.onLand(p.speed);
      });
      on(EV.SLIDE, (p) => {
        if (p.local && p.stage === 'start') layers.onLand(3);
      });
      on(EV.LOCAL_ADS, (p) => layers.onAds(p.on));
      on(EV.LOCAL_MELEE, (p) => {
        if (p.stage === 'start') prop('knife');
      });
      on(EV.LOCAL_EQUIP, (p) => prop(p.kind));
      on(EV.LOCAL_SWITCH, (p) => {
        if (p.stage === 'holster') weaponRig(p.toId);
      });
      on(EV.LOCAL_SPAWNED, (p) => {
        // Everything this life can put in the hands, built before it is needed.
        weaponRig(p.loadout.primary);
        weaponRig(p.loadout.secondary);
        prop('knife');
        prop('frag');
        prop(p.loadout.tactical);
        if (WEAPONS[p.loadout.primary]?.reloadType === 'shell') prop('shell_12g');
        if (WEAPONS[p.loadout.secondary]?.reloadStyle === 'cylinder') {
          prop('speedloader_44');
          cases?.prepare(weaponRig(p.loadout.secondary));
        }
        layers.reset();
        recoil.reset();
        fade.reset();
      });
      on(EV.LOCAL_DIED, () => hide());
      on(EV.RESIZE, () => {
        fovDirty = true;
      });
    },
    update,
    getMuzzleView(outPos, outDir) {
      const node = anchor('muzzle');
      if (!node) return false;
      v.setFromMatrixPosition(node.matrixWorld);
      outPos.x = v.x;
      outPos.y = v.y;
      outPos.z = v.z;
      axisOf(node, 0, 0, -1, outDir);
      return true;
    },
    getMuzzleWorld(out) {
      const node = anchor('muzzle');
      return node ? toWorldScene(node, out) : null;
    },
    getEjectionWorld(outPos, outDir) {
      const node = anchor('ejection');
      if (!node || !toWorldScene(node, outPos)) return false;
      axisOf(node, 1, 0, 0, outDir);
      return true;
    },
    getSway(out) {
      out.x = sway.x;
      out.y = sway.y;
      return out;
    },
    isVisible: () => visible,
    /** Private (preview only): the dev overrides and internals the harness reads. */
    _dev: {
      rig,
      overrides: dev,
      /** Look at the rig from an orbiting dev camera instead of through the eyes (degrees, metres). */
      inspect(yawDeg, pitchDeg, dist, tx, ty, tz) {
        const yaw = yawDeg * DEG;
        const pitch = pitchDeg * DEG;
        const eye = new THREE.Vector3(tx + Math.sin(yaw) * Math.cos(pitch) * dist, ty + Math.sin(pitch) * dist, tz + Math.cos(yaw) * Math.cos(pitch) * dist);
        const m = new THREE.Matrix4().lookAt(eye, new THREE.Vector3(tx, ty, tz), new THREE.Vector3(0, 1, 0));
        m.setPosition(eye);
        m.invert();
        m.decompose(rig.position, rig.quaternion, rig.scale);
      },
      /** What the rig draws right now: draw calls (one per visible mesh and material) and triangles. */
      stats() {
        let calls = 0;
        let triangles = 0;
        if (rig.visible) {
          rig.traverseVisible((o) => {
            if (!o.isMesh) return;
            calls += Array.isArray(o.material) ? o.material.length : 1;
            const g = o.geometry;
            triangles += ((g.index ? g.index.count : g.attributes.position.count) / 3) * (o.isInstancedMesh ? o.count : 1);
          });
        }
        return { calls, triangles, armTriangles: arms ? arms.triangles : 0, weapon: cur ? cur.id : '' };
      },
    },
    dispose() {
      for (const off of offs) off();
      offs.length = 0;
      for (const w of rigs.values()) w.dispose();
      rigs.clear();
      for (const model of props.values()) model?.removeFromParent();
      props.clear();
      cases?.dispose();
      cases = null;
      arms?.dispose();
      arms = null;
      rig.removeFromParent();
      visible = false;
    },
  };
}
