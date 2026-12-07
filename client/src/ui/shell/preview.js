// Viewer previews for the `ui` kind (CONTRACT 11.3): every shell screen and
// panel, in its main states, on fixture data.
//   /dev/viewer.html?asset=ui:<id>            ids: previews.ui.list()
//   &bg=dark|sky|studio                       backdrop behind the UI
//   &focus=<css selector>                     focus an element (focus ring checks)
//   &tab=<crosshair|video|audio>              settings: open on that tab
//   &style=<crosshair style id>               settings:crosshair: the crosshairStyle to show
// The real shell runs against a stand-in ctx (dev/fixtures.js); UI_* events
// are answered the way the game would, so the previews are interactive.

import { EV } from '../../../../shared/events.js';
import { WEAPONS, EQUIPMENT } from '../../../../shared/weapons.js';
import { UNLOCK_BY_ID } from '../../../../shared/progression.js';
import { createShell } from './index.js';
import { createFixture, makeProfile, makeProgress, DEMO_CONFIG } from './dev/fixtures.js';
import { buildTimeline } from './rewardTimeline.js';
import { h } from './dom.js';
import { kicker } from './frame.js';
import { uiScale, unlockState } from './model.js';
import { levelBadge, playerCard, challengeCard, streakFlame, unlockTile } from './progressKit.js';

/** id -> how to stage it. `state` is the app state, `panel` a panel opened over it. */
const VIEWS = {
  // home: `profile` is makeProfile options (null = none yet), `config` is merged over DEMO_CONFIG (null = not connected)
  menu: { state: 'menu', profile: { level: 14, daily: [17, 5, 0], streakDays: 4 } },
  'menu:guest': { state: 'menu', callsign: '', profile: { kind: 'guest', level: 1, frac: 0.08, streakDays: 1, daily: [0, 0, 0] } },
  'menu:returning': { state: 'menu', profile: { kind: 'guest', level: 4, frac: 0.35, streakDays: 2, daily: [25, 2, 0] } },
  'menu:account': { state: 'menu', profile: { level: 62, frac: 0.42, supporter: true, streakDays: 9, daily: [25, 8, 2], equipped: { camo: 'jade', card: 'card_ember', title: 't_legend' } } },
  'menu:nosignin': { state: 'menu', profile: { kind: 'guest', level: 3, frac: 0.5, streakDays: 1, daily: [6, 1, 0] }, config: { google: '' } },
  'menu:new': { state: 'menu', callsign: '' },
  'menu:connecting': { state: 'menu', net: 'connecting', profile: null, config: null },
  'menu:closed': { state: 'menu', net: 'closed', profile: null, config: null },
  'menu:finding': { state: 'menu', profile: { level: 14, daily: [17, 5, 0] }, script: 'finding' },
  'menu:challenges': { state: 'menu', panel: 'challenges', profile: { level: 14, daily: [17, 5, 0], streakDays: 4 } },
  'menu:room': { state: 'menu', panel: 'room' },
  lobby: { state: 'lobby', chat: true, ready: [2, 3, 4] },
  'lobby:guest': { state: 'lobby', host: false, chat: true, ready: [1], profile: { kind: 'guest', level: 6 } },
  'lobby:ffa': { state: 'lobby', mode: 'ffa' },
  'lobby:ending': { state: 'lobby', host: false, ending: true },
  // after a match: two players are still on their results ("On results" on their rows)
  'lobby:back': { state: 'lobby', chat: true, ready: [3], onSummary: [2, 4] },
  'lobby:map': { state: 'lobby', chat: true, script: 'map' },
  // a full room: twelve players, six a side (FFA: one list of twelve)
  'lobby:full': { state: 'lobby', chat: true, bots: 8, ready: [2, 3] },
  'lobby:fullffa': { state: 'lobby', mode: 'ffa', host: false, bots: 8, ready: [1] },
  'lobby:gungame': { state: 'lobby', mode: 'gungame', bots: 3 },
  loading: { state: 'loading', progress: 0.64 },
  'loading:ffa': { state: 'loading', mode: 'ffa', progress: 0.27 },
  'loading:testrange': { state: 'loading', map: 'testrange', progress: 0.64 },
  // post-match: `progress` is makeProgress options (null = none came); `seek` the frozen instant (uiSeek:
  // ms into the XP fill; `end` settled)
  postmatch: { state: 'postmatch', outcome: 'victory', progress: { challenges: [[0, 17, 25], [1, 3, 8], [2, 0, 1]] }, seek: 'end' },
  'postmatch:you': { state: 'postmatch', outcome: 'victory', progress: { challenges: [[0, 17, 25], [1, 3, 8], [2, 0, 1]] }, seek: '300' },
  'postmatch:mid': { state: 'postmatch', outcome: 'victory', progress: { challenges: [[0, 17, 25], [1, 3, 8], [2, 0, 1]] }, seek: '1200' },
  'postmatch:board': { state: 'postmatch', outcome: 'victory', progress: { challenges: [[0, 17, 25], [1, 3, 8], [2, 0, 1]] }, seek: 'end', script: 'board' },
  'postmatch:weapons': { state: 'postmatch', outcome: 'victory', progress: { challenges: [[0, 17, 25], [1, 3, 8], [2, 0, 1]] }, seek: 'end', script: 'weapons' },
  'postmatch:rise': { state: 'postmatch', mode: 'rise', outcome: 'victory', progress: { challenges: [[0, 17, 25], [1, 3, 8], [2, 0, 1]] }, seek: 'end' },
  // Kill Confirmed's board: the confirms (the dog tags taken) have a column of their own and each
  // team's head says CONFIRMS beside its number (the owner, 2026-12-08).
  'postmatch:killconfirmed': { state: 'postmatch', mode: 'killconfirmed', outcome: 'victory', progress: { challenges: [[0, 17, 25], [1, 3, 8], [2, 0, 1]] }, seek: 'end', script: 'board' },
  'postmatch:breakdown': { state: 'postmatch', outcome: 'victory', progress: { challenges: [[0, 17, 25], [1, 3, 8], [2, 0, 1]] }, seek: 'end', script: 'breakdown' },
  'postmatch:fullboard': { state: 'postmatch', mode: 'ffa', outcome: 'victory', bots: 8, progress: { won: true, kills: 27, challenges: [[0, 20, 25]] }, seek: 'end', script: 'board' },
  'postmatch:burst': { state: 'postmatch', outcome: 'victory', progress: { challenges: [[0, 17, 25], [1, 3, 8], [2, 0, 1]] }, seek: 'burst' },
  'postmatch:defeat': { state: 'postmatch', outcome: 'defeat', progress: { won: false, kills: 14, assists: 5, frac: 0.2, challenges: [[0, 9, 23]] }, seek: 'end' },
  'postmatch:draw': { state: 'postmatch', outcome: 'draw', progress: { won: false, kills: 19, assists: 4, frac: 0.3, firstOfDay: false, challenges: [[0, 4, 23]] }, seek: 'end' },
  'postmatch:ffa': { state: 'postmatch', mode: 'ffa', outcome: 'defeat', progress: { won: false, kills: 12, assists: 0, frac: 0.55, firstOfDay: false, challenges: [] }, seek: 'end' },
  'postmatch:guest': { state: 'postmatch', outcome: 'victory', progress: { kind: 'guest', level: 2, frac: 0.4, kills: 9, assists: 3, streakDays: 1, challenges: [[0, 17, 25], [2, 1, 2]] }, profile: { kind: 'guest', level: 4, heldXp: 1400 }, seek: 'end' },
  // a level that unlocks a title, a loadout slot and more (B11: every row whole, NEW, the guest line once)
  'postmatch:unlocks': { state: 'postmatch', outcome: 'victory', progress: { kind: 'guest', level: 4, frac: 0.95, kills: 30, challenges: [[0, 17, 25]] }, profile: { kind: 'guest', level: 4, heldXp: 600 }, seek: 'end' },
  // a public match: PLAY AGAIN and MAIN MENU (the private ones: BACK TO ROOM and LEAVE ROOM)
  'postmatch:public': { state: 'postmatch', outcome: 'victory', isPublic: true, progress: { challenges: [[0, 17, 25], [1, 3, 8], [2, 0, 1]] }, seek: 'end+3000' },
  // live, not frozen, public: for driving the skip gate and the focus by hand or by script
  'postmatch:live': { state: 'postmatch', outcome: 'victory', isPublic: true, progress: { challenges: [[0, 17, 25], [1, 3, 8], [2, 0, 1]] } },
  'postmatch:private': { state: 'postmatch', outcome: 'defeat', host: false, progress: { won: false, kills: 14, assists: 5, frac: 0.2, challenges: [[0, 9, 23]] }, seek: 'end' },
  'postmatch:norewards': { state: 'postmatch', outcome: 'victory', progress: null, seek: 'end' },
  // live, not frozen: nothing for 3.5 s (the scoreboard takes the column), then the progress plays from the start
  'postmatch:late': { state: 'postmatch', outcome: 'victory', progress: null, late: { challenges: [[0, 17, 25], [1, 3, 8]] } },
  'postmatch:big': { state: 'postmatch', outcome: 'victory', progress: { level: 1, frac: 0, kills: 24, assists: 6, challenges: [[0, 17, 25], [1, 3, 8]] }, seek: 'end' },
  'postmatch:full': { state: 'postmatch', outcome: 'victory', bots: 8, progress: { challenges: [[0, 17, 25], [1, 3, 8], [2, 0, 1]] }, seek: 'end' },
  'postmatch:fullffa': { state: 'postmatch', mode: 'ffa', outcome: 'victory', bots: 8, progress: { won: true, kills: 27, challenges: [[0, 20, 25]] }, seek: 'end' },
  'postmatch:botsonly': { state: 'postmatch', outcome: 'victory', isPublic: true, progress: { botsOnly: true, kills: 31, assists: 4, frac: 0.7, challenges: [] }, seek: 'end' },
  disconnected: { state: 'disconnected' },
  'disconnected:version': { state: 'disconnected', version: true },
  loadout: { state: 'menu', panel: 'loadout', profile: { level: 16, frac: 0.4, equipped: { camo: 'arctic', card: 'card_dusk', title: 't_vanguard' } }, script: 'slot2' },
  'loadout:guest': { state: 'menu', panel: 'loadout', profile: { kind: 'guest', level: 6 } },
  'loadout:match': { state: 'live', panel: 'loadout' },
  settings: { state: 'menu', panel: 'settings' },
  'settings:crosshair': { state: 'menu', panel: 'settings', tab: 'crosshair' },
  'settings:video': { state: 'menu', panel: 'settings', tab: 'video' },
  'settings:audio': { state: 'menu', panel: 'settings', tab: 'audio' },
  controls: { state: 'menu', panel: 'controls' },
  'controls:dup': { state: 'menu', panel: 'controls', dupKeys: true },
  pause: { state: 'live', panel: 'pause' },
  join: { state: 'menu', panel: 'join', room: 'K7M2Q', callsign: '' },
  // the profile panel (accounts)
  profile: { state: 'menu', panel: 'profile', profile: { level: 37, frac: 0.35, equipped: { camo: 'cobalt', card: 'card_aurora', title: 't_warden' }, streakDays: 6, weekly: [96, 6] } },
  'profile:unlocks': { state: 'menu', panel: 'profile', tab: 'unlocks', profile: { level: 16, frac: 0.5, equipped: { camo: 'olive', card: 'card_dusk', title: 't_vanguard' } } },
  'profile:invite': { state: 'menu', panel: 'profile', tab: 'invite', profile: { level: 22 } },
  'profile:guest': { state: 'menu', panel: 'profile', profile: { kind: 'guest', level: 6, streakDays: 2 } },
  'profile:guestinvite': { state: 'menu', panel: 'profile', tab: 'invite', profile: { kind: 'guest', level: 6, streakDays: 2 } },
  signin: { state: 'menu', panel: 'signin', profile: { kind: 'guest', level: 4 } },
  'signin:unset': { state: 'menu', panel: 'signin', profile: { kind: 'guest', level: 4 }, config: { google: '' } },
  'signin:busy': { state: 'menu', panel: 'signin', profile: { kind: 'guest', level: 4 }, script: 'busy' },
  'pause:guest': { state: 'live', panel: 'pause', profile: { kind: 'guest', level: 5 } },
  toasts: { state: 'menu', script: 'toasts' },
  // the progression kit (accounts): every component on one sheet
  kit: { kit: true },
};

/** `ui:kit`: badges, player cards, challenge cards, flames and unlock tiles in all their states. */
function buildKitSheet(stage) {
  const now = Date.now();
  const group = (title, span, children) => h('section.sh-kitsheet__group', { style: `grid-column: span ${span}` }, [kicker(title), ...children]);
  const badges = [1, 9, 10, 37, 100].map((level) => {
    const b = levelBadge();
    b.update(level);
    b.el.style.setProperty('--sh-badge-size', 'calc(44 * var(--u))');
    return b.el;
  });
  const cards = [
    { name: 'Halden', level: 2, into: 310, need: 920, title: '', card: 'card_basic', supporter: false, guest: true, streakDays: 1 },
    { name: 'Vik', level: 14, into: 1780, need: 2870, title: 'Marksman', card: 'card_dusk', supporter: false, guest: false, streakDays: 4, bonusXp: 300 },
    { name: 'Mira Okafor', level: 62, into: 9040, need: 21670, title: 'Legend', card: 'card_ember', supporter: true, guest: false, streakDays: 9, bonusXp: 600 },
  ].map((v) => {
    const c = playerCard();
    c.update(v);
    return c.el;
  });
  const profile = makeProfile({ daily: [0, 5, 2] });
  const challenges = profile.challenges.slice(0, 3).map((view) => {
    const c = challengeCard();
    c.update(view, now);
    return c.el;
  });
  const flames = [[2, 100], [9, 600]].map(([d, xp]) => {
    const f = streakFlame();
    f.update(d, xp);
    return f.el;
  });
  const guest = makeProfile({ kind: 'guest', level: 6 });
  const account = makeProfile({ level: 16, equipped: { camo: 'olive', card: 'card_dusk', title: 't_vanguard' } });
  const tiles = [['sand', account], ['olive', account], ['crimson', account], ['card_dusk', account], ['card_topo', guest], ['t_vanguard', account], ['t_operator', guest], ['badge_10', account], ['badge_50', account], ['slot_3', account], ['slot_2', guest], ['card_gold', account]].map(([id, who]) => {
    const t = unlockTile({ button: true });
    t.update(UNLOCK_BY_ID[id], unlockState(id, who));
    return t.el;
  });
  const sheet = h('div.sh-kitsheet', null, [
    group('Level badges', 4, [h('div.sh-kitsheet__row', null, badges)]),
    group('Streak', 2, [h('div.sh-kitsheet__row', null, flames)]),
    group('Daily challenges', 6, [h('div.sh-kitsheet__grid', { style: '--sh-cols: 3' }, challenges)]),
    group('Player cards', 12, [h('div.sh-kitsheet__grid', { style: '--sh-cols: 3' }, cards)]),
    group('Unlocks', 12, [h('div.sh-kitsheet__grid', { style: '--sh-cols: 4' }, tiles)]),
  ]);
  const root = h('div.sh-root', null, [sheet]);
  const scale = () => root.style.setProperty('--sh-k', String(uiScale(stage.overlay.clientWidth || innerWidth, stage.overlay.clientHeight || innerHeight)));
  scale();
  stage.overlay.append(root);
  addEventListener('resize', scale);
  return {
    update() {},
    dispose() {
      removeEventListener('resize', scale);
      root.remove();
    },
  };
}

/** `loadout:<weapon or equipment id>` inspects that item. */
function resolve(id) {
  if (VIEWS[id]) return { view: VIEWS[id], item: null };
  const [head, tail] = id.split(':');
  if (head === 'loadout' && (WEAPONS[tail] || EQUIPMENT[tail])) return { view: VIEWS.loadout, item: tail };
  return { view: VIEWS[head] || VIEWS.menu, item: null };
}

export const previews = {
  ui: {
    list: () => [...Object.keys(VIEWS), 'loadout:longbow', 'loadout:hammer', 'loadout:smoke'],
    async build(id, stage) {
      const { view, item } = resolve(id);
      if (view.kit) return buildKitSheet(stage);
      const account = {};
      if (view.profile !== undefined) account.profile = view.profile === null ? null : makeProfile(view.profile);
      if (view.config !== undefined) account.config = view.config === null ? null : { ...DEMO_CONFIG, ...view.config };
      if (view.progress !== undefined) account.progress = view.progress === null ? null : makeProgress(view.progress);
      // `burst`: just under half way into the first level-up burst.
      let seek = stage.params.get('uiSeek') ?? view.seek ?? null;
      if (seek === 'burst' && account.progress) {
        const b = buildTimeline(account.progress).steps.find((s) => s.kind === 'burst');
        seek = b ? '2000' : 'end';
      }
      const fixture = createFixture(stage, { mode: view.mode, bots: view.bots, host: view.host, ending: view.ending, outcome: view.outcome, dupKeys: view.dupKeys, net: view.net, room: view.room, isPublic: view.isPublic, onSummary: view.onSummary, uiSeek: seek, ...account });
      const ctx = fixture.ctx;
      ctx.settings.set('callsign', view.callsign === undefined ? 'Vik' : view.callsign);
      // The requests a screen sends, for a script driving the viewer (window.__shellSent).
      const sent = [];
      if (typeof window !== 'undefined') {
        window.__shellSent = sent;
        // Show the scene's screen again from the top (its slam, its sequence): live scenes only.
        window.__shellReplay = () => {
          fixture.setState('loading');
          fixture.setState(view.state);
        };
      }
      for (const name of [EV.UI_PLAY_AGAIN, EV.UI_SET_READY, EV.UI_BACK_TO_ROOM]) ctx.events.on(name, (p) => sent.push([name, p]));
      if (view.map) fixture.room.settings.mapId = view.map;
      const shell = createShell();
      ctx.shell = shell;
      shell.init(ctx);
      if (view.version) ctx.events.emit(EV.NET_ERROR, { code: 'VERSION', message: 'The game was updated while this tab was open. Reload the page to get the current build.' });
      if (view.state === 'postmatch' || view.state === 'live') fixture.setState('loading');
      fixture.setState(view.state);
      if (view.chat) fixture.seedChat();
      if (view.late) setTimeout(() => fixture.setProgress(makeProgress(view.late)), 3500);
      if (view.ready) {
        for (const p of fixture.room.players) if (view.ready.includes(p.id)) p.ready = true;
        ctx.events.emit(EV.ROOM_STATE, { room: fixture.room, you: 1 });
      }
      if (view.progress) ctx.events.emit(EV.LOAD_PROGRESS, { progress: view.progress, label: 'Building the static world' });
      // settings:crosshair: &style=<id> picks the crosshair style before the panel reads it.
      const style = stage.params.get('style');
      if (style) ctx.settings.set('crosshairStyle', style);
      if (view.panel && view.panel !== 'join') {
        shell.openPanel(view.panel);
        // A lazy panel (Profile) opens when its chunk is in: wait for it before reaching into it.
        await shell.panelReady(view.panel).catch(() => {});
      }
      const tab = stage.params.get('tab') || view.tab;
      const root = stage.overlay;

      // profile: &tab=unlocks|invite selects that page (its line takes the focus).
      if (tab && view.panel === 'profile') root.querySelector(`.sh-prof__item[data-page="${tab}"]`)?.focus();
      if (tab) {
        for (const el of root.querySelectorAll('.bl-tabs__tab')) {
          if (el.textContent.toLowerCase() !== tab) continue;
          el.click();
          el.focus({ preventScroll: true });
        }
      }
      // loadout:<id>: that card has the focus, previewed against the one equipped.
      if (item) root.querySelector(`.sh-card[data-id="${item}"]`)?.focus();
      // Home v4: PLAY pressed, FINDING MATCH with its ✕.
      if (view.script === 'finding') root.querySelector('[data-id="play"]')?.click();
      if (view.script === 'map') root.querySelector('.sh-lobby__setupbtn')?.click();
      if (view.script === 'busy') fixture.setStatus('signing-in');
      if (view.script === 'slot2') root.querySelector('.sh-tab[data-slot="1"]')?.click();
      // The countdown starts on the screen's first frames: Cancel once it counts.
      // The settled post-match: the report's scoreboard (SCOREBOARD) or weapons tab, the XP breakdown.
      if (view.script === 'board') setTimeout(() => {
        const b = root.querySelector('.sh-post__boardbtn');
        b?.click();
        b?.focus();
      }, 200);
      if (view.script === 'weapons') setTimeout(() => root.querySelector('.sh-rp__tab[data-tab="weapons"]')?.click(), 400);
      if (view.script === 'breakdown') setTimeout(() => {
        const b = root.querySelector('.sh-post__xp');
        b?.click();
        b?.focus();
      }, 200);
      if (view.script === 'toasts') {
        shell.toast('Invite link copied. Anyone who opens it joins this room.', 'info', 600000);
        shell.toast('Room codes are 5 characters.', 'warn', 600000);
        shell.toast('That room is full.', 'error', 600000);
        shell.toast('You are now the host of this room.', 'info', 600000);
      }
      const focus = stage.params.get('focus');
      if (focus) root.querySelector(focus)?.focus();

      return {
        update: (dt) => shell.update(dt, stage.ctx.debug.frame),
        dispose() {
          shell.dispose();
          fixture.dispose();
        },
      };
    },
  },
};
