// The status line (announcements, Recon Sweep, WAITING FOR PLAYERS), the
// pre-round block (team splash, match terms, countdown) and the
// click-to-play prompt ("Click to resume" once the match has been paused).

import { EV } from '../../../../shared/events.js';
import { ANNOUNCE, PHASE, TEAM, TEAM_NAMES } from '../../../../shared/constants.js';
import { h, textCell, intCell, flag, variant, pulse, boundKey } from './util.js';
import { createGlyph } from './glyphs.js';

const ENTER = [{ opacity: 0, transform: 'translate3d(0,8px,0)' }, { opacity: 1, transform: 'translate3d(0,0,0)' }];
const TEAM_CLASS = ['is-solo', 'is-alpha', 'is-bravo'];

/** Pre-round terms. Gun Game ends on a knife-rung kill, not the score-limit number. */
function termsOf(match) {
  const minutes = Math.round(match.timeLimitMs / 60000);
  const clock = minutes > 0 ? `  ·  ${minutes} minute limit` : '';
  if (match.mode === 'gungame') return `Climb the ladder to the knife${clock}`;
  if (match.mode === 'killconfirmed') return `First to ${match.scoreLimit} confirms${clock}`;
  return `First to ${match.scoreLimit} kills${clock}`;
}

export function createStatus(hud) {
  // ----------------------------------------------------------- status line ---
  const line = h('div', 'hud-status', hud.fade);
  const titleEl = h('div', 'hud-status__title', line);
  h('i', 'hud-status__rule', line);
  const subEl = h('div', 'hud-status__sub', line);
  const setTitle = textCell(titleEl);
  const setSub = textCell(subEl);
  const setLineOn = flag(line, 'is-on');
  const setPlain = flag(line, 'is-plain');
  const setTone = variant(line);
  const lineEnter = pulse(line, ENTER, { duration: 200 });
  let lineUntil = 0;
  let waiting = false;
  let lastKeyPhase = -1;
  let lastKeyDevice = '';

  function show(title, sub, tone, ms) {
    setTitle(title);
    setSub(sub || '');
    // A title on its own closes up: no rule over an empty line.
    setPlain(!sub);
    setTone(tone || '');
    setLineOn(true);
    lineEnter.play();
    lineUntil = hud.now() + ms;
    waiting = false;
  }

  // -------------------------------------------------------------- pre-round ---
  const pre = h('div', 'hud-pre', hud.fade);
  const upper = h('div', 'hud-pre__upper', pre);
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
  const setLoadoutHidden = flag(loadout, 'is-hidden');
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
    setTeam(match.mode === 'ffa' || match.mode === 'gungame' || S.team === TEAM.NONE ? 'Every operator for themselves' : `Team ${TEAM_NAMES[S.team]}`);
    setTeamClass(TEAM_CLASS[S.team] || TEAM_CLASS[0]);
    setTerms(termsOf(match));
  }

  // ----------------------------------------------------------------- resume ---
  const resume = h('button', 'hud-resume', hud.root);
  resume.type = 'button';
  resume.tabIndex = -1;
  const resumeBox = h('span', 'hud-resume__box', resume);
  resumeBox.append(createGlyph('mouse', 'hud-resume__glyph'));
  // On entry nothing was paused: PLAY. RESUME only after a pause or a lost lock (S.engaged, A3).
  const setResumeText = textCell(h('span', 'hud-resume__text', resumeBox), 'Click to play');
  const setResumeOn = flag(resume, 'is-on');
  // The pre-round: the prompt steps below the countdown block instead of covering it (A4).
  const setResumePre = flag(resume, 'is-pre');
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
    const sub = !match ? '' : match.mode === 'gungame' ? 'First kill with the knife wins' : match.mode === 'killconfirmed' ? `First to ${match.scoreLimit} confirms` : `First to ${match.scoreLimit} kills`;
    show('Match live', sub, 'is-accent', 2600);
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
    const label = match && match.mode === 'gungame' ? 'Gun Game' : team === TEAM.NONE ? 'Free-for-all' : `Team ${TEAM_NAMES[team]}`;
    show(label, 'Match in progress', team === TEAM.NONE ? '' : 'is-friendly', 3200);
  });

  return {
    /** Dev / preview entry: show any line. */
    show,
    update(S) {
      setLoadoutHidden(S.game.getMatch()?.mode === 'gungame');
      if (S.phase !== lastKeyPhase || S.device !== lastKeyDevice) {
        lastKeyPhase = S.phase;
        lastKeyDevice = S.device;
        // A finger has no L key: on touch the line says where the loadout is, like an unbound key.
        const key = S.device === 'touch' ? '' : boundKey(hud.ctx, 'loadout', 'L');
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
      const lowerOn = preOn || (S.phase === PHASE.LOADING && S.alive);
      setLowerOn(lowerOn);
      setResumePre(lowerOn);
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

      // Unlocked, no panel, match running: one click plays (CONTRACT 7.7). Only for keyboard and
      // mouse: touch and a gamepad never take a lock (A1). Not while dead: the death card owns the
      // screen then, and its loadout button must take the click; the prompt is back at the respawn.
      // v4: never during the countdown (the player is held still; a click on the match still takes
      // the pointer): the prompt waits for the round to go live, and only while the pointer is free.
      setResumeOn(S.mode === 'ui' && S.device === 'kbm' && S.alive && S.phase === PHASE.LIVE && hud.ctx.shell?.getPanel?.() == null && !S.chatOpen);
      setResumeText(S.engaged ? 'Click to resume' : 'Click to play');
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
