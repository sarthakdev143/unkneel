// Client event bus: the EV name catalogue and the bus implementation.
//
// This is the ONE definition of every bus event name. docs/CONTRACT.md section 8
// documents payloads, emitters and consumers; tests/shared-contract.test.js
// keeps that table and this map identical. The file lives in shared/ (it is
// pure JavaScript with no DOM access) so every client module, the dev viewer,
// private harnesses and Node tests can import it before any client code exists.
// The server never needs it.

/** Every event name. Keys are what code uses (`EV.LOCAL_FIRE`); values are the wire-free bus strings. */
export const EV = Object.freeze({
  // ---- 8.1 system -----------------------------------------------------------
  APP_STATE: 'app:state',
  RESIZE: 'app:resize',
  VISIBILITY: 'app:visibility',
  FIRST_GESTURE: 'input:gesture',
  POINTER_LOCK: 'input:pointerlock',
  INPUT_ACTION: 'input:action',
  GAME_INPUT: 'input:gameplay',
  SETTINGS_CHANGED: 'settings:changed',
  QUALITY_CHANGED: 'quality:changed',
  WORLD_LOADED: 'world:loaded',
  WORLD_UNLOADED: 'world:unloaded',
  LOAD_PROGRESS: 'load:progress',
  TOAST: 'ui:toast',
  APP_ERROR: 'app:error',
  // ---- 8.2 connection and room ---------------------------------------------
  NET_STATUS: 'net:status',
  NET_ERROR: 'net:error',
  ROOM_JOINED: 'room:joined',
  ROOM_STATE: 'room:state',
  ROOM_LEFT: 'room:left',
  PLAYER_JOINED: 'room:playerjoined',
  PLAYER_LEFT: 'room:playerleft',
  HOST_CHANGED: 'room:host',
  CHAT: 'chat:message',
  LOADOUT_CHANGED: 'loadout:changed',
  // ---- 8.3 match flow -------------------------------------------------------
  MATCH_INCOMING: 'match:incoming',
  MATCH_READY: 'match:ready',
  MATCH_CLOSED: 'match:closed',
  PHASE_CHANGED: 'match:phase',
  COUNTDOWN: 'match:countdown',
  MATCH_RESULT: 'match:result',
  MATCH_END: 'match:end',
  SCORE_CHANGED: 'match:score',
  ECONOMY: 'economy:credits',
  ANNOUNCE: 'match:announce',
  SWEEP: 'match:sweep',
  IDLE_WARNING: 'match:idle',
  GUN_RUNG: 'match:rung',
  ACTION_CUE: 'audio:action',
  AMMO_DROP: 'world:ammodrop',
  // ---- 8.4 local player, predicted -----------------------------------------
  LOCAL_FIRE: 'local:fire',
  LOCAL_DRY_FIRE: 'local:dryfire',
  LOCAL_RELOAD: 'local:reload',
  LOCAL_ADS: 'local:ads',
  LOCAL_SWITCH: 'local:switch',
  LOCAL_CYCLE: 'local:cycle',
  LOCAL_MELEE: 'local:melee',
  LOCAL_EQUIP: 'local:equip',
  FOOTSTEP: 'move:footstep',
  JUMP: 'move:jump',
  LAND: 'move:land',
  SLIDE: 'move:slide',
  // ---- 8.5 combat, server-confirmed ----------------------------------------
  REMOTE_FIRE: 'remote:fire',
  REMOTE_RELOAD: 'remote:reload',
  HIT: 'combat:hit',
  HIT_DEALT: 'combat:hitdealt',
  LOCAL_DAMAGED: 'combat:damaged',
  KILL: 'combat:kill',
  BOUNTY: 'combat:bounty',
  PLAYER_DIED: 'player:died',
  PLAYER_SPAWNED: 'player:spawned',
  LOCAL_DIED: 'local:died',
  LOCAL_SPAWNED: 'local:spawned',
  SCORE_POPUP: 'score:popup',
  MEDAL: 'score:medal',
  MELEE: 'combat:melee',
  THROW: 'combat:throw',
  PROJECTILE_BOUNCE: 'proj:bounce',
  EXPLOSION: 'combat:explosion',
  FLASHED: 'local:flashed',
  SMOKE_START: 'smoke:start',
  SMOKE_END: 'smoke:end',
  NEAR_MISS: 'combat:nearmiss',
  RESUPPLY: 'combat:resupply',
  REPLAY_STATE: 'replay:state',
  REPLAY_EVENT: 'replay:event',
  // ---- 8.6 UI intents -------------------------------------------------------
  UI_CREATE_ROOM: 'ui:createroom',
  UI_JOIN_ROOM: 'ui:joinroom',
  UI_QUICK_PLAY: 'ui:quickplay',
  UI_LEAVE_ROOM: 'ui:leaveroom',
  UI_SET_TEAM: 'ui:setteam',
  UI_SET_LOADOUT: 'ui:setloadout',
  UI_BUY: 'ui:buy',
  UI_VENDING_BUY: 'ui:vendingbuy',
  VENDING_RESULT: 'game:vendingresult',
  ZOMBIE_CUE: 'game:zombiecue',
  HUD_STATUS: 'hud:status',
  UI_UPDATE_ROOM_SETTINGS: 'ui:roomsettings',
  UI_START_MATCH: 'ui:startmatch',
  UI_KICK: 'ui:kick',
  UI_CHAT_SEND: 'ui:chatsend',
  UI_CHAT_OPEN: 'ui:chatopen',
  UI_SET_SETTING: 'ui:setsetting',
  UI_RESET_SETTINGS: 'ui:resetsettings',
  UI_OPEN_PANEL: 'ui:openpanel',
  UI_PANEL_CHANGED: 'ui:panelchanged',
  UI_SKIP_REPLAY: 'ui:skipreplay',
  UI_REQUEST_POINTER_LOCK: 'ui:pointerlock',
  UI_RETURN_TO_MENU: 'ui:returntomenu',
  UI_TRAINING: 'ui:training',
  UI_SOUND: 'ui:sound',
  // accounts (CONTRACT 8.2, 8.6)
  PROFILE: 'account:profile',
  MATCH_PROGRESS: 'account:progress',
  CHALLENGE_TICK: 'account:challenge',
  LEVEL_UP: 'account:levelup',
  ACCOUNT_STATUS: 'account:status',
  UI_SIGN_IN: 'ui:signin',
  UI_SIGN_OUT: 'ui:signout',
  UI_EQUIP: 'ui:equip',
  UI_SAVE_LOADOUT: 'ui:saveloadout',
  UI_SET_READY: 'ui:setready',
  UI_PLAY_AGAIN: 'ui:playagain',
  UI_BACK_TO_ROOM: 'ui:backtoroom',
  UI_CANCEL_QUICK_PLAY: 'ui:cancelquickplay',
  // ---- team voice (PROTOCOL 38) -------------------------------------------------
  VOICE_STATE: 'voice:state',
});

/** Every valid bus string (the values of EV). */
export const EVENT_NAMES = Object.freeze(new Set(Object.values(EV)));

/** @param {any} name @returns {boolean} true when `name` is one of the EV strings */
export function isEventName(name) {
  return EVENT_NAMES.has(name);
}

const NONE = Object.freeze([]);

function badName(method, name) {
  return new TypeError(`EventBus.${method}: unknown event name ${JSON.stringify(name)} (use a member of EV from shared/events.js)`);
}

/**
 * @typedef {Object} EventBus
 * @property {(name: string, fn: (payload: any) => void) => (() => void)} on    subscribe; returns the unsubscribe function
 * @property {(name: string, fn: (payload: any) => void) => (() => void)} once  subscribe for one delivery
 * @property {(name: string, fn: (payload: any) => void) => void} off
 * @property {(name: string, payload?: any) => void} emit
 * @property {(name: string) => number} listenerCount
 * @property {() => void} clear   drop every subscription (app teardown)
 */

/**
 * Create a bus. Delivery is synchronous and in subscription order. A handler
 * that throws is reported through `onError` and does not stop the others.
 * Subscribing or emitting with a name that is not in EV throws a TypeError in
 * every build: a typo must never turn into a subscription that silently never
 * fires. Handlers added during an emit are first called by the next emit;
 * handlers removed during an emit are not called any more. `emit` allocates
 * nothing.
 * @param {{onError?: (err: any, name: string) => void}} [opts]
 * @returns {EventBus}
 */
export function createEventBus(opts = {}) {
  const onError = opts.onError || ((err, name) => console.error(`[events] handler for ${name} threw`, err));
  /** @type {Map<string, ReadonlyArray<(payload: any) => void>>} copy-on-write handler lists */
  const lists = new Map();

  function off(name, fn) {
    const list = lists.get(name);
    if (!list) return;
    const i = list.indexOf(fn);
    if (i < 0) return;
    if (list.length === 1) lists.delete(name);
    else lists.set(name, list.filter((_, k) => k !== i));
  }

  function on(name, fn) {
    if (!EVENT_NAMES.has(name)) throw badName('on', name);
    if (typeof fn !== 'function') throw new TypeError(`EventBus.on(${name}): handler must be a function`);
    const list = lists.get(name) || NONE;
    lists.set(name, list.concat(fn));
    return () => off(name, fn);
  }

  function once(name, fn) {
    if (typeof fn !== 'function') throw new TypeError(`EventBus.once(${name}): handler must be a function`);
    const wrapped = (payload) => {
      off(name, wrapped);
      fn(payload);
    };
    return on(name, wrapped);
  }

  function emit(name, payload) {
    const list = lists.get(name);
    if (!list) {
      if (!EVENT_NAMES.has(name)) throw badName('emit', name);
      return;
    }
    for (let i = 0; i < list.length; i++) {
      const fn = list[i];
      // A handler removed by an earlier handler of this same emit is skipped.
      const current = lists.get(name);
      if (current !== list && (!current || current.indexOf(fn) < 0)) continue;
      try {
        fn(payload);
      } catch (err) {
        try {
          onError(err, name);
        } catch {
          // an error reporter that throws must not break delivery either
        }
      }
    }
  }

  return {
    on,
    once,
    off,
    emit,
    listenerCount: (name) => (lists.get(name) || NONE).length,
    clear: () => lists.clear(),
  };
}
