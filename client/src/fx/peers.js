// Every call fx makes into another module goes through here. A peer may be
// missing, half-built or broken at any moment (CONTRACT I5): each call is
// guarded, a failure costs the effect that one detail, and it is reported once
// per call site instead of once per shot.

/** @param {any} ctx */
export function createPeers(ctx) {
  const reported = {};
  function fail(name, err) {
    if (reported[name]) return;
    reported[name] = true;
    ctx.debug?.reportError?.(`fx.${name}`, err);
  }
  /** One guarded method of ctx.engine.screenFx. */
  const screenCall = (method) => (a, b) => {
    try {
      ctx.engine?.screenFx?.[method]?.(a, b);
    } catch (err) {
      fail(`screenFx.${method}`, err);
    }
  };

  return {
    /** @returns {import('../../../shared/types.js').LocalView | null} */
    localView() {
      try {
        return ctx.game?.getLocalView?.() || null;
      } catch (err) {
        fail('game.getLocalView', err);
        return null;
      }
    },

    /** @returns {import('../../../shared/types.js').RemotePlayerView | null} */
    remoteView(id) {
      try {
        return ctx.game?.getRemotePlayer?.(id) || null;
      } catch (err) {
        fail('game.getRemotePlayer', err);
        return null;
      }
    },

    /** False only when the viewmodel says it is hidden (scoped, dead); a missing viewmodel never shows a flash anyway. */
    viewmodelVisible() {
      try {
        return ctx.viewmodel?.isVisible?.() !== false;
      } catch (err) {
        fail('viewmodel.isVisible', err);
        return false;
      }
    },

    /** Muzzle pose in engine.viewScene. */
    muzzleView(pos, dir) {
      try {
        return !!ctx.viewmodel?.getMuzzleView?.(pos, dir);
      } catch (err) {
        fail('viewmodel.getMuzzleView', err);
        return false;
      }
    },

    /** The world-scene point that coincides on screen with the first-person muzzle. */
    muzzleWorld(out) {
      try {
        return !!ctx.viewmodel?.getMuzzleWorld?.(out);
      } catch (err) {
        fail('viewmodel.getMuzzleWorld', err);
        return false;
      }
    },

    ejectionWorld(pos, dir) {
      try {
        return !!ctx.viewmodel?.getEjectionWorld?.(pos, dir);
      } catch (err) {
        fail('viewmodel.getEjectionWorld', err);
        return false;
      }
    },

    /** Third-person muzzle of a remote player's weapon. */
    characterMuzzle(playerId, out) {
      try {
        return !!ctx.characters?.getMuzzleWorld?.(playerId, out);
      } catch (err) {
        fail('characters.getMuzzleWorld', err);
        return false;
      }
    },

    /** @returns {number} 0..1, or NaN when the environment cannot say */
    skyVisibility(x, y, z) {
      try {
        const v = ctx.environment?.getSkyVisibility?.(x, y, z);
        return typeof v === 'number' ? v : NaN;
      } catch (err) {
        fail('environment.getSkyVisibility', err);
        return NaN;
      }
    },

    /** @returns {number} sRGB 0xRRGGBB, or -1 when materials cannot say */
    impactColor(surfaceId, tint) {
      try {
        const v = ctx.materials?.getImpactColor?.(surfaceId, tint);
        return Number.isFinite(v) ? v : -1;
      } catch (err) {
        fail('materials.getImpactColor', err);
        return -1;
      }
    },

    flashLight(x, y, z, colorHex, intensity, range, duration) {
      try {
        ctx.engine?.flashLight?.(x, y, z, colorHex, intensity, range, duration);
      } catch (err) {
        fail('engine.flashLight', err);
      }
    },

    screen: {
      pulseDamage: screenCall('pulseDamage'),
      setDamage: screenCall('setDamage'),
      setDesaturation: screenCall('setDesaturation'),
      flash: screenCall('flash'),
      shock: screenCall('shock'),
      reset: screenCall('reset'),
    },
  };
}
