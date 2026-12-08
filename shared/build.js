// Build identity: GAME_VERSION plus a hash of every gameplay table both sides
// must agree on. Sent in `hello`; the server refuses a client whose BUILD_ID
// differs (error VERSION), so a stale cached bundle can never play with
// different weapon stats, movement constants or wire layouts and mispredict
// forever without a diagnosis. Map geometry is covered separately by
// MatchInfo.mapHash.

import * as C from './constants.js';
import { hashString } from './math.js';
import { WEAPON_LIST, EQUIPMENT_LIST, MELEE } from './weapons.js';
import { SURFACE_LIST } from './materials.js';
import { PROP_LIST } from './props.js';
import { PLAYER_STATE_FIELDS } from './playerState.js';
import { EVENT_WIRE } from './protocol.js';
import { UNLOCKS } from './progression.js';
import { BUY_SLOTS, PRICES, START_CREDITS, KILL_CREDITS, ROUND_WIN_CREDITS, ROUND_LOSS_CREDITS, ROUND_STREAK_CREDITS, ROUND_STREAK_LONG_CREDITS, STREAK_LONG, CREDIT_CAP } from './economy.js';

// Every plain-data export of constants.js (functions are skipped by JSON).
const constants = Object.keys(C)
  .sort()
  .map((k) => [k, C[k]]);

/** uint32 over the gameplay rules tables (hex string). */
export const RULES_HASH = hashString(
  JSON.stringify([
    constants,
    WEAPON_LIST,
    EQUIPMENT_LIST,
    MELEE,
    SURFACE_LIST,
    PROP_LIST,
    PLAYER_STATE_FIELDS,
    EVENT_WIRE,
    UNLOCKS,
    // The economy (6.9): the prices the board shows and the server charges, and the round's pay.
    [BUY_SLOTS, PRICES, START_CREDITS, KILL_CREDITS, ROUND_WIN_CREDITS, ROUND_LOSS_CREDITS, ROUND_STREAK_CREDITS, ROUND_STREAK_LONG_CREDITS, STREAK_LONG, CREDIT_CAP],
  ]),
).toString(16).padStart(8, '0');

/** What `hello.build` carries, e.g. '1.0.0+3fa94c1d'. */
export const BUILD_ID = `${C.GAME_VERSION}+${RULES_HASH}`;
