// The status line (announcements, Recon Sweep, WAITING FOR PLAYERS), the
// pre-round block (team splash, match terms, countdown) and the
// click-to-play prompt ("Click to resume" once the match has been paused).
//
// The status line is one compact line right under the compass (polish 1: a full-width band over the
// top-centre sightline read as a template): small type, short words, at most LINE_MS on screen, one
// at a time. Newer news of the same kind (the lead changed again) replaces the line at once; another
// kind waits its turn (at most QUEUE_MAX routine lines wait, the oldest goes first, and one that waited
// STALE_MS is dropped, never shown late). The time-critical lines (PRIORITY_KINDS: ten seconds left,
// a side close to victory) show at once over whatever is up, which waits at the front, and are never
// dropped. WAITING FOR PLAYERS is held for the LOADING phase and never waits behind a timed line.

import { EV } from '../../../../shared/events.js';
import { ANNOUNCE, PHASE, TEAM, TEAM_NAMES, isRoundMode } from '../../../../shared/constants.js';
import { WEAPONS, EQUIPMENT } from '../../../../shared/weapons.js';
import { kitPanelFor } from '../../../../shared/economy.js';
import { aimFeelLabel } from '../../../../shared/aimFeel.js';
import { h, textCell, intCell, flag, variant, pulse, boundKey } from './util.js';
import { createGlyph } from './glyphs.js';

const ENTER = [{ opacity: 0, transform: 'translate3d(0,6px,0)' }, { opacity: 1, transform: 'translate3d(0,0,0)' }];
/** A timed line's longest stay (the brief: 2.0 s or less). */
export const LINE_MS = 2000;
/** Lines of other kinds that may wait behind the one on screen. */
export const QUEUE_MAX = 2;
/** A waiting line older than this is dropped: news shown late is wrong news. */
export const STALE_MS = 5000;
/** The kinds that never wait and are never dropped: the clock's last ten seconds, a side about to win. */
export const PRIORITY_KINDS = Object.freeze(new Set(['final', 'near']));
const TEAM_CLASS = ['is-solo', 'is-alpha', 'is-bravo'];

/**
 * Pre-round terms. Gun Game ends on a knife-rung kill, not the score-limit number. In the modes
 * played in rounds (6.8) the limit counts the rounds won, never the kills.
 */
function termsOf(match) {
  const minutes = Math.round(match.timeLimitMs / 60000);
  const clock = minutes > 0 ? `  ·  ${minutes} minute limit` : '';
  if (match.mode === 'gungame') return `Climb the ladder to the knife${clock}`;
  if (isRoundMode(match.mode)) return `First to ${match.scoreLimit} rounds${clock}`;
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
  /** The kind of the line on screen ('' for none), the timed line itself, and the lines waiting their turn. */
  let lineKind = '';
  /** @type {{kind: string, title: string, sub: string, tone: string, ms: number, at: number, priority: boolean}|null} */
  let current = null;
  /** @type {Array<{kind: string, title: string, sub: string, tone: string, ms: number, at: number}>} */
  const queue = [];
  let lastKeyPhase = -1;
  let lastKeyDevice = '';
  /** The Rise start card has held the line since its last frame (index.js hud.cardUp). */
  let heldByCard = false;

  function show(title, sub, tone, ms, kind = '') {
    setTitle(title);
    setSub(sub || '');
    // A title on its own: no separator, no empty second half.
    setPlain(!sub);
    setTone(tone || '');
    setLineOn(true);
    lineEnter.play();
    lineUntil = ms > 0 ? hud.now() + Math.min(ms, LINE_MS) : 0;
    lineKind = kind;
    current = null;
    waiting = false;
  }
  function showItem(item) {
    show(item.title, item.sub, item.tone, item.ms, item.kind);
    current = item;
  }
  /** Over QUEUE_MAX routine lines waiting: the oldest routine line goes; a time-critical one never does (nor counts). */
  function trim() {
    while (queue.filter((q) => !q.priority).length > QUEUE_MAX) queue.splice(queue.findIndex((q) => !q.priority), 1);
  }
  /** A timed announcement of one kind: now if the line is free or shows that kind, else in turn. */
  function announce(kind, title, sub, tone, ms = LINE_MS) {
    const item = { kind, title, sub: sub || '', tone: tone || '', ms: Math.min(ms, LINE_MS), at: hud.now(), priority: PRIORITY_KINDS.has(kind) };
    if (waiting) return;
    const same = queue.findIndex((q) => q.kind === kind);
    // The Rise start card is up (firstmin-1: one line of status at a time, and the card is it): in turn.
    if (hud.cardUp) {
      if (same >= 0) queue[same] = item;
      else queue.push(item);
      trim();
      return;
    }
    if (lineUntil === 0 || lineKind === kind) {
      showItem(item);
      return;
    }
    if (item.priority) {
      // At once, over whatever is up: that line waits at the front (unless newer news of its kind waits).
      if (same >= 0) queue.splice(same, 1);
      if (current && !queue.some((q) => q.kind === current.kind)) queue.unshift(current);
      trim();
      showItem(item);
      return;
    }
    if (same >= 0) queue[same] = item;
    else queue.push(item);
    trim();
  }
  /** The next waiting line that is still news (a time-critical one always is), or null. */
  function nextLine(now) {
    while (queue.length > 0) {
      const item = queue.shift();
      if (item.priority || now - item.at <= STALE_MS) return item;
    }
    return null;
  }

  // -------------------------------------------------------------- pre-round ---
  const pre = h('div', 'hud-pre', hud.fade);
  const upper = h('div', 'hud-pre__upper', pre);
  const teamEl = h('div', 'hud-pre__team', upper);
  h('i', 'hud-pre__rule', upper);
  const termsEl = h('div', 'hud-pre__terms', upper);
  const lower = h('div', 'hud-pre__lower', pre);
  const countWrap = h('div', 'hud-pre__count', lower);
  // The label's text lives in the cell, not in the element: a text node and the element's own
  // text would read as two labels side by side.
  const countLabel = h('span', 'hud-pre__countlabel', countWrap);
  const setCountLabel = textCell(countLabel, 'Match begins in');
  const countEl = h('span', 'hud-pre__num', countWrap);
  const kit = h('div', 'hud-pre__kit', lower);
  const setKit = textCell(kit);
  // The economy (6.9): the balance the buy phase spends, and the loss streak that pays better.
  const credits = h('div', 'hud-pre__credits', lower);
  const setCredits = textCell(credits);
  const setCreditsOn = flag(credits, 'is-on');
  const loadout = h('div', 'hud-pre__hint', lower);
  const loadoutKey = h('span', 'hud-key', loadout, 'L');
  const loadoutLabel = h('span', null, loadout, 'Loadout');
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
  /** The kit the block last named, so a steady kit writes nothing. */
  let lastKit = '';
  /** The balance last shown, so a steady balance writes nothing. */
  let lastMoney = '';
  /** The mode the hint was written for: the economy changes what the kit key opens. */
  let lastKeyMode = '';
  /** The kind of session the hint was written for: Training has no economy, so its kit line differs. */
  let lastSessionKind = '';
  /** The tactical's short name: the full one ("Smoke Grenade") is too long for a line. */
  const TACTICAL_NAME = { flash: 'Flash', smoke: 'Smoke' };
  /** The kit the player carries, named: the pre-round is where it is chosen, so the block says what goes into the match before the match, not after it. */
  function kitOf(S) {
    const load = S.game?.getLoadout?.();
    if (!load) return '';
    const names = [WEAPONS[load.primary]?.name, WEAPONS[load.secondary]?.name, TACTICAL_NAME[load.tactical] || EQUIPMENT[load.tactical]?.name];
    return names.filter(Boolean).join(' \u00b7 ');
  }

  function describe(S, match) {
    const map = hud.ctx.mapDef;
    if (match.matchId === preMatch && match.mode === preMode && S.team === preTeam && match.scoreLimit === preLimit && map === preMap) return;
    preMatch = match.matchId;
    preMode = match.mode;
    preTeam = S.team;
    preLimit = match.scoreLimit;
    preMap = map;
    setTeam(match.mode === 'ffa' || match.mode === 'gungame' || match.mode === 'laststanding' || match.mode === 'chamber' || S.team === TEAM.NONE ? 'Every operator for themselves' : `Team ${TEAM_NAMES[S.team]}`);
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
      case ANNOUNCE.MATCH_LIVE: {
        // The server says MATCH LIVE at every round's opening: the rounds are counted here (a new
        // match starts its count again).
        const match = hud.ctx.game?.getMatch();
        const id = match ? match.matchId : 0;
        if (id !== liveMatch) {
          liveMatch = id;
          liveRound = 0;
          shownRound = -1;
        }
        liveRound += 1;
        announceLive();
        break;
      }
      case ANNOUNCE.ONE_MINUTE:
        announce('clock', 'One minute remaining', '', 'is-accent');
        break;
      case ANNOUNCE.LEAD_TAKEN:
        announce('lead', `${who} ${have} taken the lead`, '', friendly ? 'is-friendly' : 'is-hostile');
        break;
      case ANNOUNCE.LEAD_LOST:
        // The subject is the side that held the lead and lost it.
        if (hostile) announce('lead', p.id ? 'You have taken the lead' : 'Your team has taken the lead', '', 'is-friendly');
        else announce('lead', p.id ? 'You lost the lead' : 'Your team lost the lead', '', 'is-hostile');
        break;
      case ANNOUNCE.NEAR_VICTORY:
        if (friendly) announce('near', 'Victory within reach', '', 'is-friendly');
        else announce('near', `${who} is close to victory`, '', 'is-hostile');
        break;
      case ANNOUNCE.TIED:
        announce('lead', 'Scores tied', '', '');
        break;
      case ANNOUNCE.ROUND_WON: {
        // The round that has just ended (6.8): the side that took it, or a drawn round. The round's
        // number is the one the round was fought in (the next one has not opened yet).
        const game = hud.ctx.game;
        const round = game?.getRound?.() || 0;
        const name = round > 0 ? `Round ${round}` : 'Round';
        if (p.team) {
          const mine = p.relation === 'friendly';
          announce('round', `${name} ${mine ? 'won' : 'lost'}`, TEAM_NAMES[p.team] || '', mine ? 'is-friendly' : 'is-hostile');
        } else if (p.id) {
          const mine = p.id === game?.getLocalId?.();
          announce('round', `${name} ${mine ? 'won' : 'lost'}`, game?.getPlayerName?.(p.id) || '', mine ? 'is-friendly' : 'is-hostile');
        } else {
          announce('round', `${name} drawn`, '', '');
        }
        break;
      }
      default:
    }
  });
  hud.on(EV.SWEEP, (p) => {
    if (p.friendly) announce('sweep', 'Recon sweep online', 'Enemies on your map', 'is-friendly');
    else announce('sweep', 'Enemy recon sweep', 'You are on their map', 'is-hostile');
  });
  hud.on(EV.LOADOUT_CHANGED, (p) => {
    if (p.pending && hud.isShown() && hud.S.alive) announce('loadout', 'Loadout saved', 'Next spawn', '');
  });
  hud.on(EV.COUNTDOWN, (p) => {
    if (p.final && p.seconds === 10) announce('final', 'Ten seconds', '', 'is-hostile', 1800);
  });

  let liveShownFor = -1;
  /** The match whose live line was shown (the modes that say it once). */
  let liveMatch = 0;
  /** The rounds of this match that have gone live (LAST STANDING says a line for each). */
  let liveRound = 0;
  /** The round the last live line was shown for. */
  let shownRound = -1;
  function announceLive() {
    const match = hud.ctx.game?.getMatch();
    const id = match ? match.matchId : 0;
    const rounds = !!match && isRoundMode(match.mode);
    if (rounds) {
      // A rounds mode says a line for every round; the other modes say it once a match.
      if (shownRound === liveRound) return;
      shownRound = liveRound;
    } else {
      if (id === liveShownFor) return;
      liveShownFor = id;
    }
    // The Rise start card is up: it names the mode and the goal; MATCH LIVE under it would be a second banner.
    if (!hud.cardUp) {
      const sub = !match ? '' : match.mode === 'gungame' ? 'First kill with the knife wins'
        : match.mode === 'killconfirmed' ? 'Take the tags, take the round'
        : match.mode === 'laststanding' ? 'The last one standing takes the round'
        : rounds ? 'The side ahead in rounds takes the match'
        : `First to ${match.scoreLimit} kills`;
      announce('live', rounds && liveRound > 1 ? `Round ${liveRound}` : 'Match live', sub, 'is-accent');
    }
    // Muted from an earlier session (the M key, Settings): say so, or a match is silent with nothing to tell why
    // (under the card it waits for it, review).
    if (isSilent()) announceSound(true, !hud.ctx.settings?.get?.('muted'));
    // The screen is not the whole screen (the owner, 2026-12-07: "its not doing full screen
    // automatically or atleast suggesting full screen"): say the key once, here, where the player
    // is already reading.
    const fs = hud.ctx.fullscreen;
    if (fs && fs.can() && !fs.isOn() && hud.ctx.settings?.get?.('fullscreen') !== false) {
      announce('screen', 'Press F for fullscreen', '', 'is-accent');
    }
  }
  /**
   * The sound went off or on (a mute key, Settings): one line, with the key that turns it back on, or
   * Settings while mute has none (its default since polish 3, and where there are no bindings to ask).
   */
  function announceSound(off, atZero = false) {
    const key = boundKey(hud.ctx, 'mute', '');
    // The master at zero is not the mute key: the line points at the slider, never at a key that is not bound.
    const sub = off ? (atZero ? 'Turn it up in Settings' : key ? `${key} to turn it on` : 'Turn it on in Settings') : '';
    announce('sound', off ? 'Sound off' : 'Sound on', sub, '', 1500);
  }
  /**
   * The game is silent: the mute key (or the mute setting), or the master volume at zero (a slider, a stored
   * setting). A silent game says so on screen: the owner heard a game with no sound and nothing to tell why
   * (2026-12-30). The master alone is silence: the effects at zero leave the interface sounds.
   */
  function isSilent() {
    const s = hud.ctx.settings;
    if (!s?.get) return false;
    if (s.get('muted')) return true;
    const master = s.get('volMaster');
    return typeof master === 'number' && !(master > 0);
  }
  // A key rebound or removed in Controls (the pause menu works during the pre-round): read it again.
  hud.on(EV.SETTINGS_CHANGED, (p) => {
    if (p && p.key === 'bindings') lastKeyPhase = -1;
    // The aim feel changed in a match (Settings > Mouse & Aim, from the Pause): say which one is on now.
    if (p && p.key === 'aimFeel' && p.value !== p.prev && hud.isShown()) announce('feel', `Aim feel: ${aimFeelLabel(p.value)}`, '', '', 1500);
    if (p && p.key === 'muted' && p.value !== p.prev && hud.isShown()) announceSound(!!p.value);
    // The master at zero is silence too: the line says so when the slider crosses it, and when it comes back.
    if (p && p.key === 'volMaster' && hud.isShown()) {
      const silentAt = (v) => typeof v === 'number' && !(v > 0);
      const now = silentAt(p.value);
      const was = silentAt(p.prev);
      if (now !== was) announceSound(now, now);
    }
  });
  hud.on(EV.PHASE_CHANGED, (p) => {
    // The match going live says so. In the modes played in rounds (6.8) the server also announces
    // MATCH LIVE at every round's opening, and the round's number is counted there; this line is the
    // same one either way, and the guard in announceLive keeps it to one.
    if (p.phase !== PHASE.LIVE || p.prev !== PHASE.PREROUND) return;
    announceLive();
  });
  hud.on(EV.MATCH_READY, () => {
    // Joining a match that is already running: say which side this is.
    const game = hud.ctx.game;
    if (!game || game.getPhase() !== PHASE.LIVE) return;
    const match = game.getMatch();
    liveShownFor = match ? match.matchId : 0;
    if (hud.ctx.session?.offline) {
      announce('join', 'Practice range', 'Your tally is under the map', '');
      return;
    }
    const team = game.getTeamOf(game.getLocalId());
    const label = match && match.mode === 'gungame' ? 'Gun Game' : team === TEAM.NONE ? 'Free-for-all' : `Team ${TEAM_NAMES[team]}`;
    announce('join', label, 'Match in progress', team === TEAM.NONE ? '' : 'is-friendly');
  });

  return {
    /** Dev / preview entry: show any line. */
    show,
    update(S) {
      setLoadoutHidden(S.game.getMatch()?.mode === 'gungame');
      // The kit, named: what the player takes into the match, and what the L key changes.
      const kit = kitOf(S);
      if (kit !== lastKit) {
        lastKit = kit;
        setKit(kit);
      }
      // The economy (6.9): the balance the buy phase spends, and the loss streak that pays better.
      const eco = S.game.getEconomy?.() || null;
      const money = eco ? `${eco.credits} credits${eco.lossStreak > 0 ? ` \u00b7 ${eco.lossStreak} lost in a row` : ''}` : '';
      if (money !== lastMoney) {
        lastMoney = money;
        setCredits(money);
        setCreditsOn(!!money);
      }
      const mode = S.game.getMatch()?.mode || '';
      const kind = hud.ctx.session?.kind || '';
      if (S.phase !== lastKeyPhase || S.device !== lastKeyDevice || mode !== lastKeyMode || kind !== lastSessionKind) {
        lastKeyPhase = S.phase;
        lastKeyDevice = S.device;
        lastKeyMode = mode;
        lastSessionKind = kind;
        // A finger has no L key: on touch the line says where the loadout is, like an unbound key.
        const key = S.device === 'touch' ? '' : boundKey(hud.ctx, 'loadout', 'L');
        loadoutKey.textContent = key;
        setLoadoutUnbound(key === '');
        // The economy (6.9): the kit key buys the kit in an economy match; it chooses it everywhere else.
        // The rule is the shared one, and it knows an offline session: Training has no economy, so its
        // kit is the Arsenal's and its key says so.
        const buy = kitPanelFor(mode, hud.ctx.session?.offline) === 'buy';
        loadoutLabel.textContent = key === ''
          ? (buy ? 'Buy from the pause menu' : 'Change loadout from the pause menu')
          : buy ? 'Buy' : 'Loadout';
      }
      // Status line: WAITING FOR PLAYERS holds while the phase is LOADING; anything else times out. Its
      // title alone (firstmin-1: "WAITING FOR PLAYE… · STARTS WHEN EVERYONE HAS LOAD…" was clipped), and
      // never in a guided match (nobody else is loading) nor under the Rise start card.
      const match = S.game.getMatch();
      if (S.phase === PHASE.LOADING && !match?.guided && !hud.cardUp) {
        if (!waiting) {
          queue.length = 0;
          show('Waiting for players', '', '', 0, 'wait');
          waiting = true;
        }
      } else if (waiting) {
        waiting = false;
        lineUntil = 0;
        lineKind = '';
        current = null;
        setLineOn(false);
      } else if (hud.cardUp) {
        // The card came over a timed line: the line goes (what is queued waits for the card).
        heldByCard = true;
        if (lineUntil !== 0) {
          lineUntil = 0;
          lineKind = '';
          current = null;
          setLineOn(false);
        }
      } else if (heldByCard) {
        // The card has gone: what it held is news from now (review: the card outlasts STALE_MS, so a side line
        // or the sound line queued under it was dropped as stale), and the first of it shows.
        heldByCard = false;
        for (const q of queue) q.at = S.now;
        lineUntil = 0;
        const next = nextLine(S.now);
        if (next) showItem(next);
      } else if ((lineUntil !== 0 && S.now >= lineUntil) || (lineUntil === 0 && queue.length > 0)) {
        // A line's time is up, or the card has gone with news queued behind it: the next one that is still news.
        lineUntil = 0;
        lineKind = '';
        current = null;
        const next = nextLine(S.now);
        if (next) showItem(next);
        else setLineOn(false);
      }

      // Pre-round: the team splash and match terms above the crosshair, the countdown and the
      // loadout hint below it. The loadout hint is also there while waiting for players. A Rise match has
      // its start card there instead (rise.js, firstmin-1): never TEAM CROWN / FIRST TO 50 KILLS.
      const preOn = S.phase === PHASE.PREROUND && !!match;
      const upperOn = preOn && match.mode !== 'rise';
      if (setUpperOn(upperOn) && upperOn) preEnter.play();
      const lowerOn = preOn || (S.phase === PHASE.LOADING && S.alive);
      setLowerOn(lowerOn);
      setResumePre(lowerOn);
      // The beat between the rounds is a round's, not the match's (6.8): the block names the round
      // that is coming, and the first round of a match is round one.
      if (match && isRoundMode(match.mode)) setCountLabel(`Round ${(S.game.getRound?.() || 0) + 1} begins in`);
      else setCountLabel('Match begins in');
      if (preOn) {
        if (upperOn) describe(S, match);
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
      // v4: only when the pointer really needs locking (it is free); the press of PLAY takes it by
      // itself after a quick load (core/input.js), so on a quick load the countdown stands alone.
      setResumeOn(S.resume);
      setResumeText(S.engaged ? 'Click to resume' : 'Click to play');
    },
    hidden() {
      setResumeOn(false);
    },
    reset() {
      setLineOn(false);
      lineUntil = 0;
      lineKind = '';
      current = null;
      queue.length = 0;
      waiting = false;
      preMatch = -1;
      heldByCard = false;
      setCount(-1);
      setResumeOn(false);
    },
  };
}
