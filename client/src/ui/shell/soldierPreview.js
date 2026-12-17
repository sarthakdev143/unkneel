// The loadout's soldier: one body built lazily from ctx.characters when the panel first shows it,
// its gun and camo following the selection. Turned for the stage through
// `object.userData.previewYaw` (models face -Z, so the stage frames it a little off face-on).
// Its own release: the manager's soldiers and their shared kit outlive it.

import { TEAM } from '../../../../shared/constants.js';

/**
 * @param {{characters: {buildSoldier: Function}, game?: any}} ctx
 * @returns {{object: any, show(weaponId: string, camo: string): void, dispose(): void}}
 */
export function createSoldierPreview(ctx) {
  /** @type {{object: any, animator: any, dispose: () => void}|null} */
  let soldier = null;
  let disposed = false;

  function localTeam() {
    const game = ctx.game;
    const viewTeam = game?.getLocalView?.()?.team;
    if (viewTeam === TEAM.ALPHA || viewTeam === TEAM.BRAVO) return viewTeam;
    // shortcut: real LocalView has no team yet, so fall back to the roster; drop this once it does
    return game?.getTeamOf?.(game?.getLocalId?.()) === TEAM.BRAVO ? TEAM.BRAVO : TEAM.ALPHA;
  }

  function build(weaponId) {
    soldier = ctx.characters.buildSoldier({ team: localTeam(), lod: 1, weaponId });
    soldier.object.userData.previewYaw = Math.PI - 0.35;
    return soldier;
  }

  return {
    get object() {
      return soldier?.object || null;
    },
    /** The gun in the hands, in that camo: the first call builds the body. */
    show(weaponId, camo) {
      if (disposed) return;
      const s = soldier || build(weaponId);
      s.animator.setWeapon(weaponId);
      s.animator.setCamo(camo);
    },
    dispose() {
      if (disposed) return;
      disposed = true;
      soldier?.dispose();
      soldier = null;
    },
  };
}
