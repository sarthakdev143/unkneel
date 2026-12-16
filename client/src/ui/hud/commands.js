// Dev commands for checking HUD elements by hand (CONTRACT 11.2):
// window.__unkneel.exec('hud.killfeed'), 'hud.hit', 'hud.damage', ... Each one
// injects the same bus event the game would emit, so the real handlers run.

import { EV } from '../../../../shared/events.js';
import { CAUSE_IDS } from '../../../../shared/weapons.js';
import { MEDALS, ANNOUNCE, SCORE, MINIMAP_FIRE_PING } from '../../../../shared/constants.js';

const NAMES = ['Marlow', 'Okafor', 'Reyes', 'Lindqvist', 'Tanaka', 'Brandt'];

export function registerHudCommands(hud, named) {
  const { ctx } = hud;
  const debug = ctx.debug;
  if (!debug || typeof debug.registerCommand !== 'function') return;
  const emit = (name, payload) => ctx.events.emit(name, payload);
  const view = () => ctx.game?.getLocalView() || { x: 0, y: 1.6, z: 0, yaw: 0 };
  let n = 0;

  // The guided first match's prompts (guide.js): what shows, what is done, what is left.
  debug.registerCommand('hud.guide', () => named.guide?.describe?.() || null);
  debug.registerCommand('hud.status', (title = 'Hold the line', sub = '') => named.status?.show(String(title), String(sub), 'is-accent', 3000));
  debug.registerCommand('hud.killfeed', (cause) => {
    const id = CAUSE_IDS.includes(cause) ? cause : CAUSE_IDS[n % CAUSE_IDS.length];
    const self = n % 3 === 0;
    const world = id === 'fall' || id === 'world';
    emit(EV.KILL, {
      killerId: world ? 0 : self ? ctx.game?.getLocalId() || 1 : 200, victimId: 201, cause: id, headshot: n % 4 === 1, assists: [], distance: 12, medals: 0, streak: 1,
      killerName: world ? '' : self ? ctx.game?.getPlayerName(ctx.game.getLocalId()) || 'Operator' : NAMES[n % NAMES.length],
      victimName: NAMES[(n + 3) % NAMES.length], killerRelation: self ? 'self' : n % 2 ? 'hostile' : 'friendly', victimRelation: self || !(n % 2) ? 'hostile' : 'friendly',
    });
    n += 1;
    return id;
  });
  debug.registerCommand('hud.hit', (kind = 'hit') => {
    emit(EV.HIT_DEALT, { victimId: 201, damage: 30, zone: kind === 'head' || kind === 'killhead' ? 0 : 1, headshot: kind === 'head' || kind === 'killhead', fatal: kind === 'kill' || kind === 'killhead', x: 0, y: 0, z: 0 });
  });
  debug.registerCommand('hud.damage', (bearingDeg = 90, damage = 30) => {
    // A hit from `bearingDeg` clockwise of where the player is looking, 10 m away.
    const v = view();
    const a = v.yaw - (Number(bearingDeg) * Math.PI) / 180;
    emit(EV.LOCAL_DAMAGED, { attackerId: 200 + (n++ % 4), damage: Number(damage), health: Math.max(1, (v.health || 100) - Number(damage)), cause: 'kr7', zone: 1, sx: v.x - Math.sin(a) * 10, sy: v.y, sz: v.z - Math.cos(a) * 10 });
  });
  debug.registerCommand('hud.popup', (label = 'KILL') => {
    const key = String(label).toUpperCase();
    const points = key === 'ASSIST' ? SCORE.ASSIST : key === 'HEADSHOT' ? SCORE.KILL + SCORE.HEADSHOT : SCORE.KILL;
    emit(EV.SCORE_POPUP, { points, label: key, medals: [] });
  });
  debug.registerCommand('hud.medal', (id) => {
    const medal = MEDALS.find((m) => m.id === id) || MEDALS[n++ % MEDALS.length];
    emit(EV.MEDAL, { id: medal.id, name: medal.name });
    return medal.id;
  });
  debug.registerCommand('hud.chat', (text = 'Two pushing the east stairs', team = false) => {
    emit(EV.CHAT, { from: 200, name: NAMES[n++ % NAMES.length], text: String(text), teamOnly: !!team, relation: team ? 'friendly' : 'hostile' });
  });
  debug.registerCommand('hud.announce', (code = ANNOUNCE.LEAD_TAKEN, relation = 'friendly') => {
    emit(EV.ANNOUNCE, { code: Number(code), team: 1, id: 0, relation: String(relation) });
  });
  debug.registerCommand('hud.sweep', (friendly = true) => {
    emit(EV.SWEEP, { playerId: 1, team: 1, until: (ctx.game?.getServerTime() || 0) + 15000, friendly: friendly !== false && friendly !== 'false' });
  });
  debug.registerCommand('hud.flash', (intensity = 1, duration = 3) => emit(EV.FLASHED, { intensity: Number(intensity), duration: Number(duration) }));
  debug.registerCommand('hud.ping', (id = 2) => {
    const r = ctx.game?.getRemotePlayer(Number(id));
    if (!r) return `no remote player ${id}`;
    named.minimap?.ping(r.id, r.x, r.z);
    return `${r.name} pinged for ${MINIMAP_FIRE_PING} s`;
  });
}
