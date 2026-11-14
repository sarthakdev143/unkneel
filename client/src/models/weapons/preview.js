// Viewer previews for the `weapon` kind (CONTRACT 11.3).
//
//   weapon:kr7            three-quarter product shot, LOD 0
//   weapon:kr7@1          LOD 1
//   weapon:kr7:side       a named view: side | left | top | under | front | rear | quarter | fp | ads
//   weapon:kr7@1:top      both
//   &mat=local            use the local stand-in finishes instead of ctx.materials
//   &zoom=3&at=x,y,z      close-up: move the camera `zoom` times closer to the weapon-space point `at`
//   &open=1               every animatable part in its open pose (magazine out, bolt / slide back,
//                         cylinder swung out, hammer cocked, trigger pulled): shows what the motion uncovers
//
// `fp` looks at the weapon the way the first-person camera does at the hip,
// `ads` looks through the `sight` anchor. The overlay prints the triangle and
// draw-call count of the model and whether it is a stand-in.

import { WEAPONS } from '../../../../shared/weapons.js';
import { createWeaponModels } from './index.js';
import { BUDGET } from './lib/kit.js';

const VIEWS = ['side', 'left', 'top', 'under', 'front', 'rear', 'quarter', 'fp', 'ads'];
const LIFT = 0.35;
/** First-person hip pose: where the eye is relative to the weapon's grip, metres. */
const FP_EYE = [-0.085, 0.13, 0.2];
const FP_FOV = 55;

/** Move every part along the motion its userData describes (CONTRACT 9.6). */
function openParts(object) {
  const parts = object.userData.parts || {};
  for (const [name, node] of Object.entries(parts)) {
    const u = node.userData;
    if (name === 'mag' && u.drop) node.position.set(node.position.x + u.drop[0] * 0.2 - 0.05, node.position.y + u.drop[1] * 0.2, node.position.z + u.drop[2] * 0.2);
    else if (name === 'cylinder' && u.swing) node.position.set(node.position.x + u.swing[0], node.position.y + u.swing[1], node.position.z + u.swing[2]);
    else if (name === 'hammer') node.rotation.x = u.cock || 0;
    else if (name === 'trigger') node.rotation.x = u.pull || 0;
    else if (u.travel) {
      if (u.lift) node.rotation.z = u.lift;
      node.position.z += u.travel;
    }
  }
}

function parseId(id) {
  const [head, view] = id.split(':');
  const [name, lodText] = head.split('@');
  return { name, lod: lodText === '1' ? 1 : 0, view: VIEWS.includes(view) ? view : '' };
}

export const previews = {
  weapon: {
    list() {
      const ids = createWeaponModels().listModels();
      return ids.flatMap((id) => [id, `${id}@1`]);
    },
    async build(id, stage) {
      const { name, lod, view } = parseId(id);
      const local = stage.params?.get('mat') === 'local';
      let models = local ? null : stage.ctx.weaponModels;
      let owned = false;
      if (!models) {
        models = createWeaponModels({ localFinishes: local });
        await models.init(stage.ctx);
        owned = true;
      }
      // &camo=<id>: the weapon in an equipped camo (shared/progression.js CAMO_TINTS).
      const object = WEAPONS[name] ? models.buildWeaponModel(name, { lod, camo: stage.params?.get('camo') || undefined }) : models.buildEquipmentModel(name, { lod });
      if (stage.params?.get('open') === '1') openParts(object);
      // Lift the model off the ground disc so it reads like a product shot.
      object.position.y = LIFT;
      object.updateMatrixWorld(true);

      const stats = models.statsFor ? models.statsFor(name, lod) : null;
      let label = null;
      if (stats && stage.overlay) {
        const budget = BUDGET[lod];
        label = document.createElement('div');
        label.style.cssText = 'position:absolute;left:12px;bottom:10px;font:12px/1.4 monospace;color:#c8ccd0;background:rgba(0,0,0,.45);padding:4px 8px;white-space:pre';
        label.textContent = `${name} lod ${lod}${stats.standin ? '  STAND-IN' : ''}\n${stats.triangles} / ${budget.triangles} tris   ${stats.drawCalls} / ${budget.drawCalls} calls   built in ${stats.ms.toFixed(1)} ms${stats.missing.length ? `\nMISSING ${stats.missing.join(', ')}` : ''}`;
        stage.overlay.append(label);
      }

      const box = new stage.THREE.Box3().setFromObject(object);
      const c = box.getCenter(new stage.THREE.Vector3());
      const size = box.getSize(new stage.THREE.Vector3());
      const span = Math.max(size.x, size.y, size.z);
      // Distance at which a `w` x `h` rectangle fills the frame, with a margin.
      const tan = Math.tan((stage.camera.fov * Math.PI) / 360);
      const aspect = stage.camera.aspect || 16 / 9;
      const fit = (w, h) => Math.max(h / 2 / tan, w / 2 / (tan * aspect)) * 1.14;
      let camera;
      if (view === 'side') camera = { pos: [c.x + fit(size.z, size.y) + size.x / 2, c.y, c.z], target: [c.x, c.y, c.z] };
      else if (view === 'left') camera = { pos: [c.x - fit(size.z, size.y) - size.x / 2, c.y, c.z], target: [c.x, c.y, c.z] };
      else if (view === 'top') camera = { pos: [c.x + 0.001, c.y + fit(size.z, size.x) + size.y / 2, c.z], target: [c.x, c.y, c.z] };
      else if (view === 'under') camera = { pos: [c.x + 0.001, c.y - fit(size.z, size.x) - size.y / 2, c.z], target: [c.x, c.y, c.z] };
      else if (view === 'front') {
        const d = fit(span * 0.8, span * 0.62);
        camera = { pos: [c.x + d * 0.42, c.y + d * 0.24, c.z - d * 0.88], target: [c.x, c.y, c.z] };
      } else if (view === 'rear') {
        const d = fit(span * 0.8, span * 0.62);
        camera = { pos: [c.x - d * 0.36, c.y + d * 0.26, c.z + d * 0.9], target: [c.x, c.y, c.z] };
      } else if (view === 'quarter') {
        const d = fit(span, span * 0.78);
        camera = { pos: [c.x - d * 0.58, c.y + d * 0.36, c.z + d * 0.73], target: [c.x, c.y, c.z] };
      } else if (!view) {
        const d = fit(span, span * 0.78);
        camera = { pos: [c.x + d * 0.6, c.y + d * 0.36, c.z - d * 0.71], target: [c.x, c.y, c.z] };
      }
      else if (view === 'fp' || view === 'ads') {
        const sight = object.getObjectByName('sight');
        const eye = new stage.THREE.Vector3();
        if (view === 'ads' && sight) sight.getWorldPosition(eye);
        else if (view === 'ads') eye.set(0, 0.12 + LIFT, 0.1);
        const def = WEAPONS[name];
        // A handgun is held at arm's length, lower and nearer the line of sight.
        if (view === 'fp' && def && def.slotType === 'secondary') eye.set(-0.07, 0.1 + LIFT, 0.4);
        else if (view === 'fp') eye.set(FP_EYE[0], FP_EYE[1] + LIFT, FP_EYE[2]);
        stage.camera.fov = view === 'ads' && def ? FP_FOV / def.adsZoom : FP_FOV;
        stage.camera.near = 0.01;
        stage.camera.updateProjectionMatrix();
        camera = { pos: [eye.x, eye.y, eye.z], target: [eye.x, eye.y, eye.z - 1] };
      }
      // Close-ups: same direction of view, nearer, aimed at a weapon-space point.
      const zoom = Number(stage.params?.get('zoom')) || 1;
      const at = (stage.params?.get('at') || '').split(',').map(Number);
      if (camera && view !== 'fp' && view !== 'ads' && (zoom !== 1 || at.length === 3)) {
        const target = at.length === 3 && at.every(Number.isFinite) ? [at[0], at[1] + LIFT, at[2]] : camera.target;
        camera = { pos: camera.pos.map((p, i) => target[i] + (p - camera.target[i]) / zoom), target };
      }
      return {
        object,
        camera,
        dispose() {
          label?.remove();
          if (owned) models.dispose();
        },
      };
    },
  },
};
