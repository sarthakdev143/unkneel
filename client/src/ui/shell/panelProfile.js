// Profile (CONTRACT 9.12): the player card, then four tabs. Career (stats and
// this week's challenges), Unlocks (every unlock by kind; an owned one is
// equipped with a click), Peek & fire (the status and every way to unlock
// it) and Invite (the referral link, copy / WhatsApp / X, friends on their
// way). Accounts can sign out.

import './profile.css';
import { EV } from '../../../../shared/events.js';
import { UNLOCKS, UNLOCK_BY_ID } from '../../../../shared/progression.js';
import { h, icon, setText, setClass } from './dom.js';
import { button, tabs } from './controls.js';
import { dialog, kicker, hint } from './frame.js';
import { careerRows, unlockState, inviteView, inviteTarget, shareLinks } from './model.js';
import { playerCard, challengeCard, unlockTile } from './progressKit.js';
import { createAccessRoutes } from './accessRoutes.js';
import { mountGoogleButton } from './googleButton.js';

const KINDS = [
  ['camo', 'Camos'],
  ['card', 'Player cards'],
  ['title', 'Titles'],
  ['badge', 'Badges'],
  ['slot', 'Loadout slots'],
];
const TABS = [
  { id: 'career', label: 'Career' },
  { id: 'unlocks', label: 'Unlocks' },
  { id: 'access', label: 'Peek & fire' },
  { id: 'invite', label: 'Invite' },
];
const EQUIPPABLE = new Set(['camo', 'card', 'title']);

export function createProfilePanel(ctx, shell) {
  const emit = (name, payload) => ctx.events.emit(name, payload);
  const card = playerCard({ cls: 'sh-prof__card' });

  // --------------------------------------------------------------- career ---
  const stats = h('div.sh-prof__stats');
  const weekly = [challengeCard(), challengeCard()];
  const weeklyBox = h('div.sh-prof__weekly', null, [kicker('This week'), h('div.sh-prof__weeklygrid', null, weekly.map((c) => c.el))]);
  const career = h('div.sh-prof__page', { data: { page: 'career' } }, [stats, weeklyBox]);

  // -------------------------------------------------------------- unlocks ---
  const tiles = [];
  const unlockGroups = KINDS.map(([kind, label]) => {
    const grid = h('div.sh-prof__tiles');
    for (const u of UNLOCKS.filter((x) => x.kind === kind)) {
      const tile = unlockTile({
        button: true,
        onClick: () => {
          const p = ctx.game?.getProfile?.();
          if (EQUIPPABLE.has(u.kind) && unlockState(u.id, p) === 'owned') emit(EV.UI_EQUIP, { kind: u.kind, id: u.id });
        },
      });
      tiles.push({ u, tile });
      grid.append(tile.el);
    }
    return h('section.sh-prof__group', null, [kicker(label), grid]);
  });
  const unlockNote = h('p.sh-prof__note');
  const unlocks = h('div.sh-prof__page', { data: { page: 'unlocks' } }, [unlockNote, ...unlockGroups]);

  // ---------------------------------------------------------- peek & fire ---
  const routes = createAccessRoutes(ctx, shell);
  const access = h('div.sh-prof__page', { data: { page: 'access' } }, [routes.el]);

  // --------------------------------------------------------------- invite ---
  const linkField = h('input.bl-input.sh-prof__link', { type: 'text', readOnly: true, 'aria-label': 'Your invite link' });
  const copyLabel = h('span', { text: 'Copy' });
  let copiedTimer = 0;
  const copyBtn = h('button.bl-btn.bl-btn--primary', { type: 'button', data: { sound: 'confirm' }, onclick: () => copyLink() }, [icon('copy'), copyLabel]);
  const whatsapp = h('a.bl-btn.sh-prof__share', { target: '_blank', rel: 'noopener noreferrer' }, [icon('share'), h('span', { text: 'WhatsApp' })]);
  const xLink = h('a.bl-btn.sh-prof__share', { target: '_blank', rel: 'noopener noreferrer' }, [icon('share'), h('span', { text: 'X' })]);
  const pending = h('ul.sh-prof__pending');
  const inviteHow = h('p.sh-prof__note');
  const inviteBody = h('div.sh-prof__invitebody', null, [
    h('div.sh-prof__linkrow', null, [linkField, copyBtn]),
    h('div.sh-prof__sharerow', null, [whatsapp, xLink]),
    inviteHow,
    h('div.sh-prof__pendingbox', null, [kicker('Friends on their way'), pending]),
  ]);
  const inviteGoogle = h('div.sh-prof__google');
  const inviteLead = h('p.sh-prof__lead', { text: 'Sign in to get your invite link' });
  const inviteGuestNote = h('p.sh-prof__note', { text: 'Every friend who signs in and plays with you counts toward 30 more days of peek & fire.' });
  const inviteGuest = h('div.sh-prof__inviteguest', null, [inviteLead, inviteGuestNote, inviteGoogle]);
  const invite = h('div.sh-prof__page', { data: { page: 'invite' } }, [inviteBody, inviteGuest]);
  let unmountGoogle = null;
  let googleFor = null;

  function copyLink() {
    const url = linkField.value;
    if (!url) return;
    const done = () => {
      setText(copyLabel, 'Link copied');
      clearTimeout(copiedTimer);
      copiedTimer = setTimeout(() => setText(copyLabel, 'Copy'), 1800);
    };
    const manual = () => shell.toast(`Share this link: ${url}`, 'info', 12000);
    if (navigator.clipboard?.writeText) navigator.clipboard.writeText(url).then(done, manual);
    else manual();
  }

  // ---------------------------------------------------------------- frame ---
  const pages = { career, unlocks, access, invite };
  const pagesEl = h('div.sh-prof__pages', null, Object.values(pages));
  const tabBar = tabs({ label: 'Profile sections', items: TABS, value: 'career', vertical: true, onChange: (id) => showPage(id) });
  const signOut = button('Sign out', { variant: 'ghost', icon: 'exit', sound: 'back', onClick: () => emit(EV.UI_SIGN_OUT, {}) });
  const signIn = button('Sign in', { variant: 'primary', icon: 'user', onClick: () => shell.openPanel('signin') });
  const footNote = h('span.sh-prof__foot');
  const view = dialog({
    name: 'profile',
    kicker: 'Operator',
    title: 'Profile',
    page: true,
    scroll: pagesEl,
    body: [h('div.sh-prof', null, [tabBar.el, pagesEl])],
    foot: [signIn, signOut, hint('Esc', 'Back')],
    footNote,
    onClose: () => shell.closePanel(true),
  });

  // The player card stands in the page's header, across from the title (the name is on it).
  view.head.insertBefore(card.el, view.close);

  function showPage(id) {
    for (const [key, page] of Object.entries(pages)) setClass(page, 'is-hidden', key !== id);
  }

  // M5: the panel is repainted for a new profile (every PROFILE is a new object) or a new minute
  // (the weekly clocks), not every frame; the routes keep their own per-frame countdowns.
  let paintedFor = undefined;
  let paintedMinute = -1;
  function paint(force) {
    const game = ctx.game;
    const profile = game?.getProfile?.() || null;
    const config = game?.getAccountConfig?.() || null;
    const adState = game?.getAdState?.() || { phase: 'idle', endsAt: 0, error: '' };
    const now = Date.now();
    routes.update(profile, config, adState, now);
    const minute = Math.floor(now / 60000);
    if (!force && profile === paintedFor && minute === paintedMinute) return;
    paintedFor = profile;
    paintedMinute = minute;
    const account = profile?.kind === 'account';
    const unset = !!(config && config.google === '');
    const name = profile?.name || ctx.settings.get('callsign') || 'Operator';
    card.update({
      name,
      level: profile ? profile.level : 0,
      into: profile?.into,
      need: profile?.need,
      title: account && profile.equipped.title ? UNLOCK_BY_ID[profile.equipped.title]?.name || '' : '',
      card: account ? profile.equipped.card : 'card_basic',
      supporter: !!profile?.supporter,
      guest: !account,
      streakDays: profile?.streak?.days || 0,
      bonusXp: profile?.streak?.bonusXp || 0,
    });
    // Career.
    const rows = careerRows(profile?.stats);
    stats.replaceChildren(...rows.map(([label, value]) => h('div.sh-prof__stat', null, [h('span.sh-prof__statvalue.sh-num', { text: value }), h('span.sh-prof__statlabel', { text: label })])));
    const week = (profile?.challenges || []).filter((c) => c.period === 'weekly').slice(0, 2);
    weekly.forEach((c, i) => {
      setClass(c.el, 'is-hidden', !week[i]);
      if (week[i]) c.update(week[i], now);
    });
    setClass(weeklyBox, 'is-hidden', week.length === 0);
    // Unlocks.
    for (const { u, tile } of tiles) tile.update(u, unlockState(u.id, profile), config);
    setText(unlockNote, !profile ? 'Your unlocks show once the server answers.' : account ? 'Click an unlocked camo, card or title to equip it.' : unset ? 'Progress is kept on this browser.' : 'Unlocks you reach as a guest are kept once you sign in.');
    // Invite.
    const target = inviteTarget(location.origin, location.hostname, null);
    const inv = inviteView(account ? profile.referral : null, target.origin);
    setClass(inviteBody, 'is-hidden', !inv);
    setClass(inviteGuest, 'is-hidden', !!inv);
    if (inv) {
      linkField.value = inv.url;
      const links = shareLinks(inv.url, inv.text);
      whatsapp.setAttribute('href', links.whatsapp);
      xLink.setAttribute('href', links.x);
      setText(inviteHow, `Every ${profile.referral.block} friends who sign in and play 3 matches with you add 30 days of peek & fire. Invited friends get 7 extra days.`);
      pending.replaceChildren(...(inv.pending.length ? inv.pending.map((t) => h('li', { text: t })) : [h('li.is-empty', { text: 'Nobody yet. Share your link to start.' })]));
    }
    setText(inviteLead, unset ? 'Progress is kept on this browser' : 'Sign in to get your invite link');
    setText(inviteGuestNote, unset ? 'An invite link is part of an account. What you play here stays on this browser.' : 'Every friend who signs in and plays with you counts toward 30 more days of peek & fire.');
    const want = !inv && profile && !account && config && config.google ? config.google : null;
    if (want !== googleFor) {
      googleFor = want;
      unmountGoogle?.();
      unmountGoogle = want === null ? null : mountGoogleButton(inviteGoogle, { clientId: want, width: 240, onCredential: (credential) => emit(EV.UI_SIGN_IN, { credential }) });
    }
    // Foot.
    setClass(signOut, 'is-hidden', !account);
    setClass(signIn, 'is-hidden', account || !profile || !config || unset);
    setText(footNote, account ? 'Signed in with Google' : profile ? 'Playing as a guest: progress is kept on this browser' : '');
  }

  const offs = [ctx.events.on(EV.PROFILE, () => paint(true)), ctx.events.on(EV.AD_STATE, () => paint(false))];
  showPage('career');

  return {
    el: view.el,
    focusTarget: () => tabBar.el.querySelector('[aria-selected="true"]'),
    show() {
      paint(true);
    },
    hide() {},
    update() {
      paint(false);
    },
    /** The viewer and the unlock panel open a given tab. */
    showTab(id) {
      tabBar.set(id);
      showPage(id);
    },
    dispose() {
      for (const off of offs) off();
      unmountGoogle?.();
      routes.dispose();
      clearTimeout(copiedTimer);
    },
  };
}
