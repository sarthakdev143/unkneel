// Viewer previews for the `hud` kind (CONTRACT 11.3): the real HUD mounted in
// the viewer overlay over the mock game, one scene per id. A scene may pin a
// few getters of the mock (phase, mode, sweep) and inject bus events on a
// timeline, so every element can be looked at without a server.
//
//   hud:full  hud:death  hud:scoreboard  hud:scope      (contract ids)
//   hud:scope:z4|z6|z10   the scope at another zoom step (hud:scope is 8x)
//   hud:combat  hud:preround  hud:waiting  hud:ffa  hud:chat  hud:resume
//   hud:knife   the knife out: list, readout, crosshair
//   hud:crosshair   the crosshair held at the hip, spread 0 (style=<id>, color=<preset|rrggbb>)
//   hud:sweep  hud:flash  hud:fall  hud:glyphs  hud:mapbake (with map=<id>)
//   hud:hits[:head|:kill|:killhead]   hitmarker and damage arcs, re-fired so any frame shows them
//   hud:hints:<reload|low|empty|cook|protect|reloading>   one contextual hint, held still
//   hud:stamina   the stamina bar over a 12 s loop: drained, winded, refilled at a walk, faded out
//   hud:stamina:winded   pinned at 15%, winded
//   hud:progress[:done]   the live challenge toast (a challenge moving, or completed), re-fired
//   hud:intro[:touch]   the one-time controls card in a pre-round (its seen flag cleared first);
//                       :touch with the touch layer and the device touch (icons, no key caps)
// Extra URL params: backdrop=light|busy (a pale or noisy plate under the HUD,
// to judge legibility), weapon=<id>, anim=<mock script>.

import { EV } from '../../../../shared/events.js';
import { PHASE, TEAM, ANNOUNCE, MEDALS, RELOAD, EQUIP_PHASE, EQUIP_KIND, KNIFE_SLOT, MOVE } from '../../../../shared/constants.js';
import { WEAPONS, CAUSE_IDS } from '../../../../shared/weapons.js';
import { CROSSHAIR_STYLES, CROSSHAIR_COLORS } from '../../../../shared/crosshair.js';
import { adsFov, verticalFov } from '../../../../shared/ballistics.js';
import { createHud } from './index.js';
import { GLYPH_IDS, createGlyph } from './glyphs.js';
import { bakeMap } from './minimapBake.js';

const ROSTER = ['Marlow', 'Okafor', 'Reyes', 'Lindqvist', 'Tanaka'];
const SCENES = [
  'full', 'death', 'scoreboard', 'scope', 'scope:z4', 'scope:z6', 'scope:z10', 'combat', 'preround', 'waiting', 'ffa', 'chat', 'resume', 'sweep', 'flash', 'fall',
  'knife', 'crosshair', 'hits', 'hits:head', 'hits:kill', 'hits:killhead', 'hints:reload', 'hints:low', 'hints:empty', 'hints:cook', 'hints:protect', 'hints:reloading',
  'glyphs', 'mapbake', 'stamina', 'stamina:winded',
  // accounts
  'progress', 'progress:done',
  // UX journey A8
  'intro', 'intro:touch',
];
/** Predicted-state fields pinned by the `hints:<name>` scenes (one hint each, held still). */
const HINT_STATES = {
  reload: { ammo: [0, 12], reserve: [90, 36] },
  low: { ammo: [6, 12], reserve: [90, 36] },
  empty: { ammo: [0, 12], reserve: [0, 36] },
  cook: { equipPhase: EQUIP_PHASE.COOK, equipKind: EQUIP_KIND.LETHAL, cookTimer: 2.6 },
  protect: { spawnProt: 0.9 },
  reloading: { ammo: [0, 12], reserve: [90, 36], reloadPhase: RELOAD.MAG, reloadTimer: 0.9, reloadEmpty: true },
};

/** Seconds of the hud:stamina loop: a 3 s drain, 0.9 s winded at 0, a refill at the walking rate, 1.6 s full. */
const STAMINA_LOOP = 12;
/** The pool the hud:stamina scenes pin, `t` seconds into the loop (negative: the winded still). */
function staminaAt(t, out) {
  const u = t < 0 ? -1 : t % STAMINA_LOOP;
  const refill = 3.9 + MOVE.STAMINA_WALK_TIME;
  if (u < 0) {
    out.stamina = 0.15;
    out.winded = true;
  } else if (u < 3) {
    out.stamina = 1 - u / 3;
    out.winded = false;
  } else if (u < 3.9) {
    out.stamina = 0;
    out.winded = true;
  } else if (u < refill) {
    out.stamina = (u - 3.9) / MOVE.STAMINA_WALK_TIME;
    out.winded = out.stamina < MOVE.STAMINA_RESUME;
  } else {
    out.stamina = 1;
    out.winded = false;
  }
  return out;
}

/** A pale or busy plate under the HUD: the worst cases for legibility. */
function addBackdrop(overlay, kind) {
  if (kind !== 'light' && kind !== 'busy') return null;
  const plate = document.createElement('canvas');
  plate.style.cssText = 'position:absolute;inset:0;width:100%;height:100%';
  plate.width = 320;
  plate.height = 180;
  const g = plate.getContext('2d');
  if (kind === 'light') {
    g.fillStyle = '#dcd8cc';
    g.fillRect(0, 0, 320, 180);
    g.fillStyle = '#f2efe6';
    g.fillRect(0, 0, 320, 70);
  } else {
    let seed = 7;
    const rnd = () => ((seed = (seed * 1664525 + 1013904223) >>> 0) / 4294967296);
    for (let i = 0; i < 900; i++) {
      const v = Math.floor(40 + rnd() * 200);
      g.fillStyle = `rgb(${v},${Math.floor(v * (0.8 + rnd() * 0.2))},${Math.floor(v * (0.6 + rnd() * 0.4))})`;
      g.fillRect(rnd() * 320, rnd() * 180, 6 + rnd() * 40, 4 + rnd() * 30);
    }
  }
  overlay.append(plate);
  return plate;
}

function glyphSheet(overlay) {
  const sheet = document.createElement('div');
  sheet.className = 'hud-root';
  sheet.style.cssText = 'display:grid;grid-template-columns:repeat(3,1fr);gap:18px 28px;padding:48px 56px;align-content:start;background:rgba(11,13,15,0.6)';
  for (const id of GLYPH_IDS) {
    const cell = document.createElement('div');
    cell.style.cssText = 'display:flex;align-items:center;gap:16px;height:44px';
    const label = document.createElement('span');
    label.textContent = id;
    label.style.cssText = 'width:86px;color:var(--bl-color-text-dim);font-size:11px';
    const big = createGlyph(id);
    big.style.setProperty('--hud-glyph-h', '40px');
    const mid = createGlyph(id);
    mid.style.setProperty('--hud-glyph-h', '18px');
    const small = createGlyph(id);
    small.style.setProperty('--hud-glyph-h', '13px');
    cell.append(label, big, mid, small);
    sheet.append(cell);
  }
  overlay.append(sheet);
  return sheet;
}

/** The minimap bake of the stage's map, enlarged on the dial's own backing. */
function bakeSheet(overlay, mapDef) {
  const sheet = document.createElement('div');
  sheet.style.cssText = 'position:absolute;inset:0;display:flex;align-items:center;justify-content:center;background:#16191c';
  const baked = bakeMap(mapDef, 10);
  const scale = Math.min((overlay.clientWidth - 40) / baked.canvas.width, (overlay.clientHeight - 40) / baked.canvas.height);
  baked.canvas.style.cssText = `width:${Math.floor(baked.canvas.width * scale)}px;height:${Math.floor(baked.canvas.height * scale)}px;background:rgba(11,13,15,0.74)`;
  sheet.append(baked.canvas);
  overlay.append(sheet);
  return sheet;
}

export const previews = {
  hud: {
    list: () => SCENES,
    async build(id, stage) {
      const [scene, variant = ''] = id.split(':');
      const overlay = stage.overlay;
      const plate = addBackdrop(overlay, stage.params.get('backdrop'));
      if (scene === 'glyphs' || scene === 'mapbake') {
        const sheet = scene === 'glyphs' ? glyphSheet(overlay) : bakeSheet(overlay, stage.ctx.mapDef);
        return { dispose: () => (sheet.remove(), plate?.remove()) };
      }

      const base = stage.ctx.game;
      const dev = base.dev;
      const events = stage.ctx.events;
      const emit = (name, payload) => events.emit(name, payload);
      const weaponParam = stage.params.get('weapon');
      if (scene === 'scope' && !WEAPONS[weaponParam]?.scopeOverlay) dev?.setWeapon('longbow');
      dev?.setDummies(5);
      if (scene === 'crosshair') {
        // style=<id> and color=<preset or 6 hex digits> go through the settings before the HUD reads them.
        const style = stage.params.get('style');
        const color = stage.params.get('color');
        if (WEAPONS[weaponParam]) dev?.setWeapon(weaponParam);
        if (CROSSHAIR_STYLES.includes(style)) stage.ctx.settings.set('crosshairStyle', style);
        if (color && Object.hasOwn(CROSSHAIR_COLORS, color)) stage.ctx.settings.set('crosshairColor', color);
        else if (/^[0-9a-f]{6}$/i.test(color || '')) stage.ctx.settings.set('crosshairColor', `#${color}`);
      }
      const room = base.getRoom();
      room.players[0].name = 'Vasquez';
      room.players.slice(1).forEach((p, i) => {
        p.name = ROSTER[i % ROSTER.length];
      });
      base.getRemotePlayers().forEach((r, i) => {
        r.name = ROSTER[i % ROSTER.length];
      });
      dev?.setScores(
        [1, 2, 3, 4, 5, 6].map((pid, i) => ({ id: pid, kills: [9, 11, 7, 6, 4, 3][i], deaths: 2 + i, assists: i % 3, score: [9, 11, 7, 6, 4, 3][i] * 100 + (i % 3) * 50, ping: pid === 1 ? 24 : 0, streak: i === 0 ? 3 : 0 })),
        // The rounds each side has won (6.8): the score is the rounds, not the kills.
        [3, 2],
      );

      // The scene's view of the mock: same object, a few getters pinned.
      const game = Object.create(base);
      let appState = 'live';
      let inputMode = 'game';
      let sway = null;
      const started = performance.now();
      const elapsed = () => (performance.now() - started) / 1000;
      if (scene === 'intro') {
        try {
          localStorage.removeItem('unkneel.matchesLoaded');
        } catch {
          // No storage: the card shows anyway.
        }
      }
      const touchDevice = scene === 'intro' && variant === 'touch';
      if (touchDevice) document.documentElement.dataset.input = 'touch';
      if (scene === 'preround' || scene === 'waiting' || scene === 'intro') {
        appState = 'preround';
        const phase = scene === 'waiting' ? PHASE.LOADING : PHASE.PREROUND;
        game.getPhase = () => phase;
        game.getPhaseTimeLeft = () => (scene === 'waiting' ? 0 : 5000 - ((elapsed() * 1000) % 5000));
        if (scene === 'waiting') game.getTeamScores = () => [0, 0];
      }
      if (scene === 'ffa') {
        const match = { ...base.getMatch(), mode: 'ffa', scoreLimit: 5 };
        game.getMatch = () => match;
        game.getTeamOf = () => TEAM.NONE;
        game.isEnemy = (pid) => pid !== 1;
        game.getTeamScores = () => [3, 0];
        base.getRemotePlayers().forEach((r) => {
          r.enemy = true;
        });
      }
      if (scene === 'sweep') game.isSweepActive = () => true;
      if (scene === 'crosshair') game.getSpread = () => 0;
      if (scene === 'combat') game.getCrosshairTarget = () => ({ id: 2, enemy: true, distance: 14 });
      if (scene === 'scope' && !id.includes(':ads')) {
        // Pinned at full zoom (8x, or `:z4` / `:z6` / `:z10`): a stable picture of the veil, ring and
        // reticle. The world camera stays at the hip FOV, as in the game; the zoomed picture is the
        // stage's real scope lens (stage.js, armed in update below), so the scene shows what the
        // shooter sees through the lens, not the hip world behind the veil.
        const zoom = Number(/^z(\d+)$/.exec(variant)?.[1]) || 8;
        const view = Object.create(base.getLocalView());
        game.getLocalView = () => {
          const real = base.getLocalView();
          const def = WEAPONS[real.weaponId];
          const hip = verticalFov(stage.ctx.settings.get('fov'));
          Object.assign(view, real, { adsProgress: 1, fov: hip, scopeFov: adsFov(hip, def, 1, zoom) });
          if (dev) dev.scopeFov = view.scopeFov;
          return view;
        };
        game.getScopeOverlay = () => 1;
        game.getScopeZoom = () => zoom;
        game.getSpread = () => 0;
        if (id.includes(':sway')) sway = (out) => Object.assign(out, { x: 0.006 * Math.sin(elapsed() * 1.3), y: 0.004 * Math.cos(elapsed() * 0.9) });
      }
      if (scene === 'hints' && HINT_STATES[variant]) {
        const pinned = {};
        game.getLocalState = () => Object.assign(pinned, base.getLocalState(), HINT_STATES[variant]);
      }
      if (scene === 'stamina') {
        const pinned = {};
        game.getLocalState = () => staminaAt(variant === 'winded' ? -1 : elapsed(), Object.assign(pinned, base.getLocalState()));
      }
      if (scene === 'resume') inputMode = 'ui';
      if (scene === 'death') dev?.setDead({ killerName: 'Marlow', cause: stage.params.get('cause') || 'warden', headshot: true, killerHp: 46, respawnIn: 3.2 });
      if (scene === 'fall') {
        dev?.setDead({ killerName: '', cause: 'fall', headshot: false, killerHp: 0, respawnIn: 3.6 });
        const info = base.getDeathInfo();
        game.getDeathInfo = () => Object.assign(info, { killerId: 0, killerName: '' });
      }

      const ctx = {
        ...stage.ctx,
        dom: { ...stage.ctx.dom, hud: overlay },
        game,
        app: { ...stage.ctx.app, getState: () => appState },
        input: {
          ...stage.ctx.input,
          getMode: () => inputMode,
          isPointerLocked: () => true,
          ...(touchDevice ? { getDevice: () => 'touch', isTouchEnabled: () => true } : {}),
        },
        net: { getPing: () => 24, getStatus: () => 'open' },
        shell: { getPanel: () => null },
        viewmodel: sway ? { getSway: sway } : stage.ctx.viewmodel,
      };
      const hud = createHud();
      await hud.init(ctx);
      hud.onMatchStart(game.getMatch(), ctx.mapDef);
      if (scene === 'resume' || scene === 'flash') emit(EV.SETTINGS_CHANGED, { key: 'showFps', value: true, prev: false });

      // ------------------------------------------------------------ timeline ---
      const cues = [];
      const at = (t, fn) => cues.push({ t, fn, done: false });
      const kill = (killer, victim, cause, headshot, kRel, vRel) => emit(EV.KILL, {
        killerId: killer ? 50 : 0, victimId: 51, cause, headshot, assists: [], distance: 20, medals: 0, streak: 1,
        killerName: killer, victimName: victim, killerRelation: kRel, victimRelation: vRel,
      });
      const chat = (name, text, teamOnly, relation) => emit(EV.CHAT, { from: relation === 'system' ? 0 : 9, name, text, teamOnly, relation });
      const seedFeed = () => {
        kill('Okafor', 'Reyes', 'vesper', false, 'hostile', 'friendly');
        kill('Vasquez', 'Marlow', 'kr7', true, 'self', 'hostile');
        kill('Lindqvist', 'Okafor', 'longbow', false, 'friendly', 'hostile');
        kill('', 'Tanaka', 'fall', false, 'hostile', 'hostile');
        emit(EV.PLAYER_JOINED, { id: 12, name: 'Brandt', team: 1, isBot: false });
      };
      const seedChat = () => {
        chat('', 'Brandt joined the match', false, 'system');
        chat('Reyes', 'Two pushing east stairs, one on the platform', true, 'friendly');
        chat('Marlow', 'gg so far', false, 'hostile');
      };
      const remote = (i) => base.getRemotePlayers()[i];

      if (scene === 'full' || scene === 'scoreboard' || scene === 'chat' || scene === 'resume' || scene === 'ffa' || scene === 'flash') {
        at(0.05, seedFeed);
        at(0.05, seedChat);
        at(0.1, () => ctx.debug.exec?.('hud.ping', 2));
      }
      if (scene === 'scoreboard') at(0.1, () => emit(EV.INPUT_ACTION, { action: 'scoreboard', down: true }));
      if (scene === 'chat') {
        at(0.2, () => emit(EV.INPUT_ACTION, { action: 'chat_team', down: true }));
        at(0.4, () => {
          const field = overlay.querySelector('.hud-chat__input');
          if (field) field.value = 'Holding office door, need a smoke on apron';
        });
      }
      if (scene === 'flash') at(0.3, () => emit(EV.FLASHED, { intensity: 0.85, duration: 6 }));
      if (scene === 'sweep') {
        at(0.05, seedFeed);
        at(0.2, () => emit(EV.SWEEP, { playerId: 1, team: 1, until: performance.now() + 15000, friendly: true }));
      }
      if (scene === 'death' || scene === 'fall') at(0.05, seedFeed);
      // Accounts: re-fired so any frame shows them.
      if (scene === 'progress') {
        at(0.05, seedFeed);
        const done = variant === 'done';
        for (let t = 0.2; t < 600; t += 2) at(t, () => emit(EV.CHALLENGE_TICK, { tick: done ? { id: 'd_heads', label: 'Get 8 headshot kills', progress: 8, target: 8, done: true } : { id: 'd_kills', label: 'Get 25 kills', progress: 17, target: 25, done: false } }));
      }
      // The knife comes out a moment after the first frame, so the weapon list is lit (a change arms it).
      if (scene === 'knife') at(0.2, () => dev?.holdSlot(KNIFE_SLOT));
      if (scene === 'combat') {
        const state = base.getLocalState();
        at(0.05, seedFeed);
        at(0.1, () => {
          state.health = 100;
        });
        // A fight on a loop: hits, a kill with a medal, damage from two sides, low health.
        const loop = () => {
          const t0 = elapsed();
          const r = remote(0);
          at(t0 + 0.2, () => emit(EV.HIT_DEALT, { victimId: 2, damage: 30, zone: 1, headshot: false, fatal: false, x: 0, y: 0, z: 0 }));
          at(t0 + 0.5, () => emit(EV.LOCAL_DAMAGED, { attackerId: 3, damage: 34, health: 66, cause: 'kr7', zone: 1, sx: state.x + 9, sy: 1.5, sz: state.z + 3 }));
          at(t0 + 0.5, () => {
            state.health = 66;
          });
          at(t0 + 0.8, () => emit(EV.HIT_DEALT, { victimId: 2, damage: 45, zone: 0, headshot: true, fatal: false, x: 0, y: 0, z: 0 }));
          at(t0 + 1.1, () => emit(EV.LOCAL_DAMAGED, { attackerId: 4, damage: 42, health: 24, cause: 'warden', zone: 1, sx: state.x - 6, sy: 1.5, sz: state.z - 8 }));
          at(t0 + 1.1, () => {
            state.health = 24;
          });
          at(t0 + 1.4, () => {
            emit(EV.HIT_DEALT, { victimId: 2, damage: 45, zone: 0, headshot: true, fatal: true, x: 0, y: 0, z: 0 });
            kill('Vasquez', r ? r.name : 'Marlow', 'kr7', true, 'self', 'hostile');
            emit(EV.SCORE_POPUP, { points: 125, label: 'HEADSHOT', medals: ['double_kill', 'headshot'] });
            emit(EV.MEDAL, { id: 'double_kill', name: MEDALS.find((m) => m.id === 'double_kill').name });
          });
          at(t0 + 1.7, () => emit(EV.SCORE_POPUP, { points: 50, label: 'ASSIST', medals: [] }));
          at(t0 + 1.8, () => emit(EV.MEDAL, { id: 'headshot', name: 'HEADSHOT' }));
          at(t0 + 2.0, () => emit(EV.ANNOUNCE, { code: ANNOUNCE.LEAD_TAKEN, team: 1, id: 0, relation: 'friendly' }));
          at(t0 + 5.2, () => {
            state.health = 100;
            loop();
          });
        };
        at(0.3, loop);
      }
      if (scene === 'hits') {
        const state = base.getLocalState();
        const headshot = variant === 'head' || variant === 'killhead';
        const fatal = variant === 'kill' || variant === 'killhead';
        // Bearings clockwise from straight ahead; the heavy hits carry the double edge.
        const shots = [[40, 24], [135, 55], [250, 30], [330, 60]];
        const fire = () => {
          const t0 = elapsed();
          const yaw = base.getLocalView().yaw;
          shots.forEach(([bearing, damage], i) => {
            const a = yaw - (bearing * Math.PI) / 180;
            emit(EV.LOCAL_DAMAGED, { attackerId: 60 + i, damage, health: 70, cause: 'kr7', zone: 1, sx: state.x - Math.sin(a) * 12, sy: 1.5, sz: state.z - Math.cos(a) * 12 });
          });
          for (let i = 0; i < 4; i++) at(t0 + i * 0.2, () => emit(EV.HIT_DEALT, { victimId: 2, damage: 30, zone: headshot ? 0 : 1, headshot, fatal, x: 0, y: 0, z: 0 }));
          at(t0 + 0.8, fire);
        };
        at(0.1, fire);
      }
      if (scene === 'full' && stage.params.get('causes') === '1') {
        // Every kill cause through the feed, six at a time.
        CAUSE_IDS.forEach((cause, i) => at(0.3 + i * 0.45, () => kill(i % 2 ? 'Okafor' : 'Vasquez', ROSTER[i % ROSTER.length], cause, i % 3 === 0, i % 2 ? 'hostile' : 'self', i % 2 ? 'friendly' : 'hostile')));
      }

      return {
        update(dt) {
          // The pinned scope arms the stage's real lens for this frame (as cameraRig does in the game),
          // unless a tool held it off (mockGame dev.setLens) to photograph the zoomed reference.
          if (scene === 'scope' && !id.includes(':ads') && dev?.lens !== false) stage.ctx.engine.setScopeLens?.(1, game.getLocalView().scopeFov);
          const t = elapsed();
          for (const cue of cues) {
            if (!cue.done && t >= cue.t) {
              cue.done = true;
              cue.fn();
            }
          }
          hud.update(dt, stage.ctx.debug.frame);
        },
        dispose() {
          hud.dispose();
          plate?.remove();
        },
      };
    },
  },
};
