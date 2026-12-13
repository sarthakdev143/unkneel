// CrazyGames' platform features (CONTRACT 9.14): room reporting, its settings (mute, chat), the chat
// and callsign filter, the signed-in username, invites and instant multiplayer. A chunk of its own:
// the game subsystem `import()`s it on a `?portal=crazygames` page only and hands it to
// `ctx.portal.install`, so no other player downloads it (tests/build-size.test.js).
//
// The v3 script throttles updateRoom and leftRoom (read 2026-11-23): another call of the same name
// within 250 ms throws `rateLimited`. Rooms are therefore said once per change and never inside that
// window: the latest room is held and sent once allowed.

import { EV } from '../../../shared/events.js';
import { PHASE } from '../../../shared/constants.js';
import { normalizeRoomCode, sanitizeName } from '../../../shared/protocol.js';
import { maskProfanity } from '../../../shared/wordFilter.js';
import { readHomeMode } from '../core/homeMode.js';

const ROOM_THROTTLE_MS = 250;
const MARGIN_MS = 50;

/**
 * Whether a friend could join this room by its code now (CONTRACT 4.2 joinRoom): a seat for one
 * more human (bots make way), and not a newcomer's guided match or a finished public room, which
 * take nobody by code. CrazyGames shows its Join / Invite on this (updateRoom `isJoinable`).
 * @param {any} room RoomState @param {{guided?: boolean, finished?: boolean}} [match]
 */
export function roomJoinable(room, { guided = false, finished = false } = {}) {
  if (!room || !Array.isArray(room.players)) return false;
  if (guided) return false;
  if (finished && room.settings?.isPublic) return false;
  const humans = room.players.filter((p) => p && !p.isBot).length;
  return humans < (room.maxPlayers || 12);
}

const nameOf = (user) => (typeof user?.username === 'string' && user.username ? user.username : null);

/**
 * The platform side, on the SDK `ready` resolves to (null: none, and everything stays quiet).
 * @param {{ready: Promise<any>, now: () => number, timers: {set: Function, clear: Function}, emit: (kind: string, value: any) => void}} port
 */
export function createCrazyGames({ ready, now, timers, emit }) {
  let sdk = null;
  const lastCall = {};
  /** The room the game is in ({code, joinable}, null: none) and the one CrazyGames was told of. */
  let wanted = null;
  let reported = null;
  let timer = null;
  const platform = { disableChat: false, muteAudio: false };

  const same = (a, b) => (a === null || b === null ? a === b : a.code === b.code && a.joinable === b.joinable);
  const quietly = (fn) => {
    try {
      fn();
    } catch {
      // An SDK call can throw (an unsupported host); the game goes on.
    }
  };

  function clearTimer() {
    if (timer !== null) timers.clear(timer);
    timer = null;
  }
  function later(wait) {
    if (timer !== null) return;
    timer = timers.set(() => {
      timer = null;
      flush();
    }, Math.max(1, wait));
  }

  /** Tell CrazyGames the room the game is in now: once, and never inside its throttle. */
  function flush() {
    const game = sdk?.game;
    if (!game) return;
    if (same(wanted, reported)) return clearTimer();
    const method = wanted ? 'updateRoom' : 'leftRoom';
    const wait = lastCall[method] === undefined ? 0 : lastCall[method] + ROOM_THROTTLE_MS + MARGIN_MS - now();
    if (wait > 0) return later(wait);
    clearTimer();
    lastCall[method] = now();
    const target = wanted;
    try {
      if (target) game.updateRoom({ roomId: target.code, isJoinable: target.joinable, inviteParams: { roomCode: target.code } });
      else game.leftRoom();
      reported = target;
    } catch (err) {
      // Throttled by another caller: said again once allowed. Any other refusal is final.
      if (err && err.code === 'rateLimited') later(ROOM_THROTTLE_MS + MARGIN_MS);
      else reported = target;
    }
    return undefined;
  }

  const getSettings = () => ({ chat: !platform.disableChat, muteAudio: platform.muteAudio });

  /** Take CrazyGames' settings (the object a change hands over, else game.settings) and tell everyone. */
  function readSettings(next) {
    const s = next && typeof next === 'object' ? next : sdk?.game?.settings;
    platform.disableChat = !!s?.disableChat;
    platform.muteAudio = !!s?.muteAudio;
    emit('settings', getSettings());
  }

  const done = Promise.resolve(ready)
    .catch(() => null)
    .then((instance) => {
      sdk = instance || null;
      const game = sdk?.game;
      quietly(() => game?.addSettingsChangeListener?.((next) => readSettings(next)));
      quietly(() =>
        game?.addJoinRoomListener?.((params) => {
          const code = normalizeRoomCode(params?.roomCode);
          if (code) emit('join', code);
        }),
      );
      quietly(() => sdk?.user?.addAuthListener?.((user) => emit('user', nameOf(user))));
      readSettings();
      flush();
      return sdk;
    });

  return {
    ready: done,
    roomJoined(code, joinable = true) {
      const c = normalizeRoomCode(code);
      if (!c) return done;
      wanted = { code: c, joinable: joinable !== false };
      return done.then(flush);
    },
    roomLeft() {
      wanted = null;
      return done.then(flush);
    },
    getSettings,
    chatEnabled: () => !platform.disableChat,
    filterText: (text) => (typeof text === 'string' ? maskProfanity(text) : text),
    instantMultiplayer: () => !!sdk?.game?.isInstantMultiplayer,
    async username() {
      const instance = await done;
      try {
        if (!instance?.user?.isUserAccountAvailable) return null;
        return nameOf(await instance.user.getUser());
      } catch {
        return null;
      }
    },
  };
}

/**
 * The app's side (CONTRACT 9.14): every room change reported with its joinability; an invite, at
 * start or accepted later, joins from Home with no dialog (leaving the current room first); instant
 * multiplayer opens a private room; the signed-in username is the callsign.
 * @param {any} ctx @param {any} portal ctx.portal @returns {() => void} dispose
 */
export function wireCrazyGames(ctx, portal) {
  const events = ctx.events;
  const offs = [];
  let entry = null;
  let disposed = false;

  function report() {
    const room = ctx.game?.getRoom?.();
    // Training's room is the client's own (an offline session, CONTRACT 9.14): never the platform's.
    if (!room || ctx.session?.offline) return;
    const match = ctx.game?.getMatch?.();
    portal.roomJoined(room.code, roomJoinable(room, { guided: !!match?.guided, finished: !!match && ctx.game?.getPhase?.() === PHASE.POST }));
  }

  /**
   * From Home once connected: the room an invite names, a new private room (instant multiplayer), or
   * a Quick Play (a plain launch: CrazyGames times load to play, so no click on PLAY is waited for).
   */
  function enter() {
    // Training opening (Home up, the session offline) waits: Home comes back, or the range is left for it.
    if (!entry || disposed || ctx.session?.offline || ctx.app?.getState?.() !== 'menu' || ctx.net?.getStatus?.() !== 'open') return;
    const { code, quick } = entry;
    entry = null;
    // The name Home's chip shows (the shell's callsign.js), saved; never a dialog.
    const name = ctx.shell?.claimCallsign?.() || sanitizeName(ctx.settings.get('callsign') || '') || 'Operator';
    if (code) events.emit(EV.UI_JOIN_ROOM, { name, code });
    // The pool and the private room play the mode this browser chose (CONTRACT 4.2): a launch that
    // dropped the mode would be the server's own pool whatever the player wants.
    else if (quick) events.emit(EV.UI_QUICK_PLAY, { name, mode: readHomeMode() });
    else events.emit(EV.UI_CREATE_ROOM, { name, settings: { isPublic: false, mode: readHomeMode() } });
  }

  /**
   * A launch's own room (a Quick Play, instant multiplayer's private room), once per page and only
   * while nothing is under way: never after the player pressed PLAY or joined a room (the SDK or this
   * chunk can answer late), never for a later visit to Home. Still booting: decided on reaching Home.
   * A returning browser's plain launch has usually sent its Quick Play during the boot already (the app,
   * CONTRACT 7.1 step 4): the session counts it, so nothing is armed here.
   */
  let deferred = null;
  function arm(next) {
    const state = ctx.app?.getState?.();
    if (state === 'boot') {
      deferred = next;
      return;
    }
    // Training pressed (the session offline) is the player's choice: no launch room after it either.
    if (state !== 'menu' || ctx.session?.offline || ctx.game?.getRoom?.() || (ctx.game?.getRoomRequestCount?.() || 0) > 0) return;
    entry = next;
    enter();
  }
  offs.push(
    events.on(EV.APP_STATE, (p) => {
      if (!deferred || p?.state !== 'menu') return;
      const next = deferred;
      deferred = null;
      arm(next);
    }),
  );

  function invite(code) {
    if (!code || ctx.game?.getRoom?.()?.code === code) return;
    entry = { code };
    // Out of the room first; out of Training too, even while it opens (the app closes it in the page).
    if (ctx.session?.offline || (ctx.app?.getState?.() !== 'menu' && ctx.game?.getRoom?.())) events.emit(EV.UI_LEAVE_ROOM, {});
    enter();
  }

  /** Friends see the name they know from CrazyGames. */
  function useName(username) {
    const name = sanitizeName(username || '');
    if (name && name !== ctx.settings.get('callsign')) events.emit(EV.UI_SET_SETTING, { key: 'callsign', value: name });
  }

  for (const name of [EV.ROOM_JOINED, EV.ROOM_STATE, EV.MATCH_INCOMING, EV.MATCH_END, EV.MATCH_CLOSED]) offs.push(events.on(name, report));
  // Out of the room however it went (left, kicked, the connection lost).
  offs.push(events.on(EV.ROOM_LEFT, () => portal.roomLeft()));
  offs.push(events.on(EV.APP_STATE, enter));
  // TRAINING pressed before the launch's own room could go (the socket still opening): the player chose
  // Training, so no Quick Play or private room follows it later. An invite waits and joins from Home.
  offs.push(
    events.on(EV.UI_TRAINING, () => {
      if (ctx.session?.offline && entry && !entry.code) entry = null;
    }),
  );
  offs.push(events.on(EV.NET_STATUS, (p) => p?.status === 'open' && enter()));
  offs.push(portal.onJoinRoom(invite));
  offs.push(portal.onUsernameChange(useName));
  report();
  portal.init().then(async () => {
    // The username first, so a room is entered under it.
    useName(await portal.username());
    if (disposed) return;
    const invited = portal.inviteRoomFromUrl();
    if (invited) invite(invited);
    else arm(portal.instantMultiplayer() ? { code: null } : { code: null, quick: true });
  });
  return () => {
    disposed = true;
    for (const off of offs) off?.();
    offs.length = 0;
  };
}
