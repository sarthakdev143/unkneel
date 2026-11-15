// The status line (announcements, Recon Sweep, WAITING FOR PLAYERS), the
// pre-round block (team splash, match terms, countdown) and the
// click-to-resume prompt.

import { EV } from '../../../../shared/events.js';
import { ANNOUNCE, PHASE, TEAM, TEAM_NAMES, MODE_NAMES } from '../../../../shared/constants.js';
import { h, textCell, intCell, flag, variant, pulse, boundKey } from './util.js';
import { createGlyph } from './glyphs.js';

const ENTER = [{ opacity: 0, transform: 'translate3d(0,8px,0)' }, { opacity: 1, transform: 'translate3d(0,0,0)' }];
/** The banner arrives with a quick scale and fade; its wings then grow outward from the plate. */
const BANNER_ENTER = [{ opacity: 0, transform: 'scale(1.16)' }, { opacity: 1, transform: 'scale(1)' }];
const WING_GROW = [{ opacity: 0, transform: 'scaleX(0)' }, { opacity: 1, transform: 'scaleX(1)' }];
const TEAM_CLASS = ['is-solo', 'is-alpha', 'is-bravo'];

export function createStatus(hud) {
  // ----------------------------------------------------------- status line ---
  // A centred glass plate in the event's colour (hostile red, friendly blue, amber otherwise), with
  // a thin line growing outward from each side, and the second line, if any, under it.
  const line = h('div', 'hud-status', hud.fade);
  const plate = h('div', 'hud-status__plate', line);
  const wingL = h('i', 'hud-status__wing hud-status__wing--l', plate);
  const titleEl = h('div', 'hud-status__title', plate);
  const wingR = h('i', 'hud-status__wing hud-status__wing--r', plate);
  const subEl = h('div', 'hud-status__sub', line);
  const setTitle = textCell(titleEl);
  const setSub = textCell(subEl);
  const setLineOn = flag(line, 'is-on');
  const setPlain = flag(line, 'is-plain');
  const setTone = variant(line);
  const lineEnter = pulse(line, BANNER_ENTER, { duration: 220 });
  const wingTiming = { duration: 420, delay: 90, fill: 'backwards', easing: 'cubic-bezier(0.2, 0.8, 0.2, 1)' };
  const wingsL = pulse(wingL, WING_GROW, wingTiming);
  const wingsR = pulse(wingR, WING_GROW, wingTiming);
  let lineUntil = 0;
  let waiting = false;
  let lastKeyPhase = -1;

  function show(title, sub, tone, ms) {
    setTitle(title);
    setSub(sub || '');
    // A title on its own: no second line under the plate.
    setPlain(!sub);
    setTone(tone || '');
    setLineOn(true);
    lineEnter.play();
    wingsL.play();
    wingsR.play();
    lineUntil = hud.now() + ms;
    waiting = false;
  }

  // -------------------------------------------------------------- pre-round ---
  const pre = h('div', 'hud-pre', hud.fade);
  const upper = h('div', 'hud-pre__upper', pre);
  const kicker = h('div', 'hud-pre__kicker', upper);
  const teamEl = h('div', 'hud-pre__team', upper);
  h('i', 'hud-pre__rule', upper);
  const termsEl = h('div', 'hud-pre__terms', upper);
  const lower = h('div', 'hud-pre__lower', pre);
  const countWrap = h('div', 'hud-pre__count', lower);
  h('span', 'hud-pre__countlabel', countWrap, 'Match begins in');
  const countEl = h('span', 'hud-pre__num', countWrap);
  const loadout = h('div', 'hud-pre__hint', lower);
  const loadoutKey = h('span', 'hud-key', loadout, 'L');
  const loadoutLabel = h('span', null, loadout, 'Change loadout');
  // No key bound to the loadout: no cap, and the line says where the loadout still is.
  const setLoadoutUnbound = flag(loadoutKey, 'is-unbound');
  const setKicker = textCell(kicker);
  const setTeam = textCell(teamEl);
  const setTerms = textCell(termsEl);
  const setCount = intCell(countEl, -1);
  const setUpperOn = flag(upper, 'is-on');
  const setLowerOn = flag(lower, 'is-on');
  const setCounting = flag(countWrap, 'is-on');
  const setTeamClass = variant(teamEl);
  const countPop = pulse(countEl, [{ opacity: 0.2, transform: 'scale(1.5)' }, { opacity: 1, transform: 'scale(1)' }], { duration: 260 });
  const preEnter = pulse(upper, ENTER, { duration: 220 });
  let preMatch = -1;
  let preMode = '';
  let preTeam = -1;
  let preLimit = -1;
  let preMap = null;

  function describe(S, match) {
    const map = hud.ctx.mapDef;
    if (match.matchId === preMatch && match.mode === preMode && S.team === preTeam && match.scoreLimit === preLimit && map === preMap) return;
    preMatch = match.matchId;
    preMode = match.mode;
    preTeam = S.team;
    preLimit = match.scoreLimit;
    preMap = map;
    setKicker(`${MODE_NAMES[match.mode] || match.mode}${map ? `  ·  ${map.name}` : ''}`);
    setTeam(match.mode === 'ffa' || S.team === TEAM.NONE ? 'Every operator for themselves' : `Team ${TEAM_NAMES[S.team]}`);
    setTeamClass(TEAM_CLASS[S.team] || TEAM_CLASS[0]);
    const minutes = Math.round(match.timeLimitMs / 60000);
    setTerms(`First to ${match.scoreLimit} kills${minutes > 0 ? `  ·  ${minutes} minute limit` : ''}`);
  }

  // ----------------------------------------------------------------- resume ---
  const resume = h('button', 'hud-resume', hud.root);
  resume.type = 'button';
  resume.tabIndex = -1;
  const resumeBox = h('span', 'hud-resume__box', resume);
  resumeBox.append(createGlyph('mouse', 'hud-resume__glyph'));
  h('span', 'hud-resume__text', resumeBox, 'Click to resume');
  const setResumeOn = flag(resume, 'is-on');
  resume.addEventListener('click', () => {
    // Inside the click: a user gesture, so the lock request is allowed.
    hud.emit(EV.UI_REQUEST_POINTER_LOCK, {});
    hud.emit(EV.UI_SOUND, { id: 'confirm' });
  });

  // ------------------------------------------------------------------ events ---
  hud.on(EV.ANNOUNCE, (p) => {
    const friendly = p.relation === 'friendly';
    const hostile = p.relation === 'hostile';
    const who = p.id ? (friendly ? 'You' : hud.ctx.game?.getPlayerName(p.id) || 'An enemy') : friendly ? 'Your team' : 'Enemy team';
    const have = p.id && friendly ? 'have' : 'has';
    switch (p.code) {
      case ANNOUNCE.MATCH_LIVE:
        announceLive();
        break;
      case ANNOUNCE.ONE_MINUTE:
        show('One minute remaining', '', 'is-accent', 3200);
        break;
      case ANNOUNCE.LEAD_TAKEN:
        show(`${who} ${have} taken the lead`, '', friendly ? 'is-friendly' : 'is-hostile', 3200);
        break;
      case ANNOUNCE.LEAD_LOST:
        // The subject is the side that held the lead and lost it.
        if (hostile) show(p.id ? 'You have taken the lead' : 'Your team has taken the lead', '', 'is-friendly', 3200);
        else show(p.id ? 'You lost the lead' : 'Your team lost the lead', '', 'is-hostile', 3200);
        break;
      case ANNOUNCE.NEAR_VICTORY:
        if (friendly) show('Victory within reach', 'Hold the line', 'is-friendly', 3600);
        else show(`${who} is close to victory`, 'Stop them', 'is-hostile', 3600);
        break;
      case ANNOUNCE.TIED:
        show('Scores level', '', '', 2800);
        break;
      default:
    }
  });
  hud.on(EV.SWEEP, (p) => {
    if (p.friendly) show('Recon sweep online', 'Enemy positions on the minimap', 'is-friendly', 3600);
    else show('Enemy recon sweep', 'Your position is exposed', 'is-hostile', 3600);
  });
  hud.on(EV.LOADOUT_CHANGED, (p) => {
    if (p.pending && hud.isShown() && hud.S.alive) show('Loadout saved', 'Applies at your next spawn', '', 2600);
  });
  hud.on(EV.COUNTDOWN, (p) => {
    if (p.final && p.seconds === 10) show('Ten seconds', '', 'is-hostile', 1800);
  });

  let liveShownFor = -1;
  function announceLive() {
    const match = hud.ctx.game?.getMatch();
    const id = match ? match.matchId : 0;
    if (id === liveShownFor) return;
    liveShownFor = id;
    show('Match live', match ? `First to ${match.scoreLimit} kills` : '', 'is-accent', 2600);
  }
  // A key rebound or removed in Controls (the pause menu works during the pre-round): read it again.
  hud.on(EV.SETTINGS_CHANGED, (p) => {
    if (p && p.key === 'bindings') lastKeyPhase = -1;
  });
  hud.on(EV.PHASE_CHANGED, (p) => {
    if (p.phase === PHASE.LIVE && p.prev === PHASE.PREROUND) announceLive();
  });
  hud.on(EV.MATCH_READY, () => {
    // Joining a match that is already running: say which side this is.
    const game = hud.ctx.game;
    if (!game || game.getPhase() !== PHASE.LIVE) return;
    const match = game.getMatch();
    liveShownFor = match ? match.matchId : 0;
    if (hud.ctx.params?.offline) {
      show('Practice range', 'Shoot the targets; your tally is under the map', '', 3600);
      return;
    }
    const team = game.getTeamOf(game.getLocalId());
    show(team === TEAM.NONE ? 'Free-for-all' : `Team ${TEAM_NAMES[team]}`, 'Match in progress', team === TEAM.NONE ? '' : 'is-friendly', 3200);
  });

  return {
    /** Dev / preview entry: show any line. */
    show,
    update(S) {
      if (S.phase !== lastKeyPhase) {
        lastKeyPhase = S.phase;
        const key = boundKey(hud.ctx, 'loadout', 'L');
        loadoutKey.textContent = key;
        setLoadoutUnbound(key === '');
        loadoutLabel.textContent = key === '' ? 'Change loadout from the pause menu' : 'Change loadout';
      }
      // Status line: WAITING FOR PLAYERS holds while the phase is LOADING; anything else times out.
      if (S.phase === PHASE.LOADING) {
        if (!waiting) {
          show('Waiting for players', 'The match starts when everyone has loaded', '', 0);
          waiting = true;
        }
      } else if (waiting || (lineUntil !== 0 && S.now >= lineUntil)) {
        waiting = false;
        lineUntil = 0;
        setLineOn(false);
      }

      // Pre-round: the team splash and match terms above the crosshair, the countdown and the
      // loadout hint below it. The loadout hint is also there while waiting for players.
      const match = S.game.getMatch();
      const preOn = S.phase === PHASE.PREROUND && !!match;
      if (setUpperOn(preOn) && preOn) preEnter.play();
      setLowerOn(preOn || (S.phase === PHASE.LOADING && S.alive));
      if (preOn) {
        describe(S, match);
        const left = S.game.getPhaseTimeLeft();
        const seconds = left > 0 ? Math.ceil(left / 1000) : 0;
        const counting = seconds > 0 && seconds <= 9;
        setCounting(counting);
        if (counting && setCount(seconds)) countPop.play();
      } else {
        setCounting(false);
      }

      // Unlocked, no panel, match running: one click resumes (CONTRACT 7.7). Not while dead: the
      // death card owns the screen then, and its loadout button must take the click; the prompt
      // is back at the respawn.
      setResumeOn(S.mode === 'ui' && S.alive && hud.ctx.shell?.getPanel?.() == null && !S.chatOpen);
    },
    hidden() {
      setResumeOn(false);
    },
    reset() {
      setLineOn(false);
      lineUntil = 0;
      waiting = false;
      preMatch = -1;
      setCount(-1);
      setResumeOn(false);
    },
  };
}
