// URL parameters -> ctx.params (CONTRACT 11.1). Pure: no DOM access, so the
// parser is unit-tested under Node.

import { MODE_IDS, MAX_BOTS, MAX_PLAYERS, PITCH_LIMIT } from '../../../shared/constants.js';
import { DEG2RAD, clamp, wrapAngle } from '../../../shared/math.js';
import { normalizeRoomCode, normalizeSquadCode, sanitizeName } from '../../../shared/protocol.js';
import { isMapId } from '../../../shared/maps/index.js';

/** @typedef {import('../../../shared/types.js').Params} Params */

const QUALITY_PRESETS = ['low', 'medium', 'high', 'ultra'];

/** A flag is on when present and not explicitly switched off (`?debug`, `?debug=1`). */
function flag(q, name) {
  if (!q.has(name)) return false;
  const v = (q.get(name) || '').toLowerCase();
  return v !== '0' && v !== 'false' && v !== 'off' && v !== 'no';
}

function integer(q, name, min, max) {
  const raw = q.get(name);
  if (raw === null || !/^-?\d+$/.test(raw.trim())) return null;
  const n = Number(raw);
  return n >= min && n <= max ? n : null;
}

/**
 * `x,y,z[,yawDeg[,pitchDeg]]` -> pose with the angles in RADIANS.
 * @param {string|null} raw
 * @returns {{x:number, y:number, z:number, yaw:number, pitch:number}|null}
 */
export function parseCam(raw) {
  if (!raw) return null;
  const parts = raw.split(',').map((p) => p.trim());
  if (parts.length < 3 || parts.length > 5 || parts.some((p) => p === '')) return null;
  const n = parts.map(Number);
  if (n.some((v) => !Number.isFinite(v))) return null;
  return {
    x: n[0],
    y: n[1],
    z: n[2],
    yaw: wrapAngle((n[3] || 0) * DEG2RAD),
    pitch: clamp((n[4] || 0) * DEG2RAD, -PITCH_LIMIT, PITCH_LIMIT),
  };
}

/**
 * @param {string} search location.search (with or without the leading `?`)
 * @returns {Params} absent or invalid parameters are null / false / 0
 */
export function parseParams(search) {
  const q = new URLSearchParams(search || '');
  const map = q.get('map');
  const mode = q.get('mode');
  const quality = q.get('quality');
  const time = q.has('time') && q.get('time') !== '' ? Number(q.get('time')) : NaN;
  return {
    room: normalizeRoomCode(q.get('room') ?? undefined),
    squad: normalizeSquadCode(q.get('squad') ?? undefined),
    autoplay: flag(q, 'autoplay'),
    map: map && isMapId(map) ? map : null,
    mode: mode && MODE_IDS.includes(mode) ? /** @type {any} */ (mode) : null,
    bots: integer(q, 'bots', 0, MAX_BOTS),
    botplay: flag(q, 'botplay'),
    cam: parseCam(q.get('cam')),
    quality: quality && QUALITY_PRESETS.includes(quality) ? /** @type {any} */ (quality) : null,
    mute: flag(q, 'mute'),
    nohud: flag(q, 'nohud'),
    time: Number.isFinite(time) && time >= 0 ? time : null,
    offline: flag(q, 'offline'),
    dummies: integer(q, 'dummies', 0, MAX_PLAYERS - 1) ?? 0,
    moving: flag(q, 'moving'),
    hostile: flag(q, 'hostile'),
    knife: flag(q, 'knife'),
    classicSoldier: flag(q, 'classicsoldier'),
    debug: flag(q, 'debug'),
    touch: q.has('touch') ? flag(q, 'touch') : null,
    devlogin: sanitizeName(q.get('devlogin')) || null,
    spectate: flag(q, 'spectate'),
  };
}
