// app.loadWorld (CONTRACT 7.4): world builds are slow, time-sliced and often
// requested while another one is still running, so they are serialised with
// "latest wins" semantics. Pure of DOM so the rules are unit-tested.

import { EV } from '../../../shared/events.js';

/**
 * @param {any} ctx the app context: events, debug, engine, environment are read; world / mapDef are written
 * @param {{createWorld: (mapDef: any) => any}} deps
 */
export function createWorldLoader(ctx, { createWorld }) {
  /** @type {{mapId: string, cancelled: boolean, promise: Promise<boolean>}|null} */
  let inFlight = null;
  /** @type {string|null} id of the last world WORLD_LOADED was emitted for */
  let loadedMapId = null;
  let latest = 0;
  const progressPayload = { progress: 0, label: '' };

  function guarded(source, fn) {
    try {
      return fn();
    } catch (err) {
      ctx.debug.reportError(source, err);
      return undefined;
    }
  }

  /** A build no longer wanted: cancelled, and woken if it is held (it then leaves nothing behind). */
  function stop(record) {
    record.cancelled = true;
    record.wake?.();
  }

  async function run(record, mapDef, onProgress, share = 1, announceAfter = null) {
    if (loadedMapId !== null) {
      loadedMapId = null;
      ctx.events.emit(EV.WORLD_UNLOADED, {});
      guarded('environment.dispose', () => ctx.environment?.current?.dispose());
    }
    ctx.world = createWorld(mapDef);
    ctx.mapDef = mapDef;
    guarded('engine.setLighting', () => ctx.engine?.setLighting(mapDef.lighting));
    guarded('engine.setStaticLights', () => ctx.engine?.setStaticLights(mapDef.lights));
    const report = (fraction, label) => {
      if (record.cancelled) return;
      progressPayload.progress = Math.min(1, Math.max(0, Number(fraction) || 0)) * share;
      progressPayload.label = typeof label === 'string' ? label : '';
      ctx.events.emit(EV.LOAD_PROGRESS, progressPayload);
      if (onProgress) guarded('loadWorld.onProgress', () => onProgress(progressPayload.progress, progressPayload.label));
    };
    report(0, 'Preparing');
    try {
      await ctx.environment?.buildMap(mapDef, { onProgress: report, isCancelled: () => record.cancelled });
    } catch (err) {
      ctx.debug.reportError('environment.buildMap', err);
      // Nothing can draw this world (its mesher could not load, twice): no match without one. The
      // app shows the load failure (Reload) instead; a later load of the map tries again.
      if (err && err.code === 'WORLD_UNAVAILABLE' && !record.cancelled) {
        ctx.events.emit(EV.NET_ERROR, { code: 'LOAD_FAILED', message: 'The map could not load. Reload to try again: your callsign, loadout and settings are saved.', detail: 'world-unavailable' });
        return false;
      }
      // Any other broken environment must not strand a match in the loading screen:
      // the collision world exists, so play goes on without its visuals.
    }
    // Built before everyone who listens for it is up (CrazyGames' early world during the boot): held, until
    // then or until it is cancelled (another map named during the boot builds now, not at the match load).
    if (announceAfter && !record.cancelled) {
      record.held = true;
      await new Promise((resolve) => {
        record.wake = resolve;
        announceAfter.then(resolve, resolve);
      });
    }
    if (record.cancelled) {
      // The cancel arrived after the build's last yield: nothing of it may stay.
      if (ctx.environment?.current?.mapDef === mapDef) guarded('environment.dispose', () => ctx.environment.current.dispose());
      return false;
    }
    report(1, 'Ready');
    loadedMapId = mapDef.id;
    ctx.events.emit(EV.WORLD_LOADED, { mapDef });
    return true;
  }

  /**
   * @param {any} mapDef
   * @param {(fraction: number, label: string) => void} [onProgress]
   * @param {{share?: number, announceAfter?: Promise<unknown>}} [opts] share: the part of the loading line the
   *   build fills (a match load keeps the rest for its warm-up behind the loading screen, 7.1); 1 by default.
   *   announceAfter: a build done sooner waits for it before it is the loaded world (`Ready`, WORLD_LOADED)
   * @returns {Promise<boolean>} true only when THIS map is the loaded world
   */
  function loadWorld(mapDef, onProgress, opts = {}) {
    if (inFlight && !inFlight.cancelled && inFlight.mapId === mapDef.id) return inFlight.promise;
    if (!inFlight && loadedMapId === mapDef.id) return Promise.resolve(true);
    const token = ++latest;
    const previous = inFlight;
    if (previous) stop(previous);
    /** @type {any} */
    const record = { mapId: mapDef.id, cancelled: false, held: false, wake: null, promise: null };
    record.promise = (async () => {
      if (previous) await previous.promise.catch(() => false);
      // Several calls can queue up behind one build; only the newest runs.
      if (token !== latest || record.cancelled) return false;
      // The build that just finished may already be the wanted world.
      if (loadedMapId === mapDef.id) return true;
      try {
        return await run(record, mapDef, onProgress, opts.share > 0 && opts.share <= 1 ? opts.share : 1, opts.announceAfter || null);
      } catch (err) {
        ctx.debug.reportError('loadWorld', err);
        return false;
      }
    })().finally(() => {
      if (inFlight === record) inFlight = null;
    });
    inFlight = record;
    return record.promise;
  }

  return {
    loadWorld,
    getLoadedMapId: () => loadedMapId,
    isLoading: () => inFlight !== null,
    /** A world is being built now (not one built and only held unannounced): what Home's flyover waits for. */
    isBuilding: () => inFlight !== null && !inFlight.held,
    /** Cancel the build in flight, if any (the app is going: a build held unannounced is disposed, never announced). */
    cancel() {
      if (inFlight) stop(inFlight);
    },
  };
}
