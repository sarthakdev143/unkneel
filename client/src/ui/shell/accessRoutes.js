// Peek & fire: the status line and every way to unlock it (CONTRACT 9.12),
// shared by the profile's "Peek & fire" tab and the unlock panel. The rows
// come from model.routeRows; actions are UI_* intents, Google's own button,
// the support link (a new tab) and the invite link copy.

import './profile.css';
import { EV } from '../../../../shared/events.js';
import { h, icon, setText, setClass } from './dom.js';
import { accessLine, leanKeysLabel, routeRows, inviteTarget, REFERRAL_MATCHES } from './model.js';
import { xpBar } from './progressKit.js';
import { mountGoogleButton } from './googleButton.js';

const ICON = { signin: 'user', invite: 'share', ads: 'play', support: 'coffee', pass: 'star' };

/**
 * @param {any} ctx @param {any} shell
 * @returns {{el: HTMLElement, update(profile: any, config: any, adState: any, nowMs: number): void, dispose(): void}}
 */
export function createAccessRoutes(ctx, shell) {
  const status = h('div.sh-routes__status');
  const statusText = h('span.sh-routes__statustext');
  let statusIcon = icon('lock', 'sh-routes__statusicon');
  status.append(statusIcon, statusText);
  let toneShown = 'locked';
  // One line on what it is, with the keys as the player has them bound (B4).
  const explain = h('p.sh-routes__explain');
  const list = h('div.sh-routes__list');
  const el = h('div.sh-routes', null, [status, explain, list]);
  const rows = new Map();
  let unmountGoogle = null;
  let googleFor = null;
  let inviteUrl = '';
  let copiedTimer = 0;

  function copyInvite(label) {
    if (!inviteUrl) return;
    const done = () => {
      setText(label, 'Link copied');
      clearTimeout(copiedTimer);
      copiedTimer = setTimeout(() => setText(label, 'Copy link'), 1800);
    };
    const manual = () => shell.toast(`Share this link: ${inviteUrl}`, 'info', 12000);
    if (navigator.clipboard?.writeText) navigator.clipboard.writeText(inviteUrl).then(done, manual);
    else manual();
  }

  function makeRow(id) {
    const title = h('span.sh-route__title');
    const detail = h('span.sh-route__detail');
    const bar = xpBar('sh-route__bar');
    const count = h('span.sh-route__count.sh-num');
    const note = h('span.sh-route__note');
    const meter = h('div.sh-route__meter', null, [bar.el, count]);
    const action = h('div.sh-route__action');
    const overlay = h('div.sh-route__overlay', { 'aria-live': 'polite' });
    let actionEl = null;
    let actionLabel = null;
    if (id === 'ads') {
      actionLabel = h('span', { text: 'Watch ad' });
      actionEl = h('button.bl-btn.bl-btn--sm', { type: 'button', data: { sound: 'confirm' }, onclick: () => ctx.events.emit(EV.UI_WATCH_AD, {}) }, [icon('play'), actionLabel]);
    } else if (id === 'invite') {
      actionLabel = h('span', { text: 'Copy link' });
      actionEl = h('button.bl-btn.bl-btn--sm', { type: 'button', data: { sound: 'confirm' }, onclick: () => copyInvite(actionLabel) }, [icon('link'), actionLabel]);
    } else if (id === 'support') {
      actionEl = h('a.bl-btn.bl-btn--sm.sh-route__link', { target: '_blank', rel: 'noopener noreferrer' }, [icon('coffee'), h('span', { text: 'Support' })]);
    } else if (id === 'pass') {
      actionEl = h('span.sh-route__soon', { text: 'Soon' });
    }
    if (actionEl) action.append(actionEl);
    const el = h(`div.sh-route.sh-route--${id}`, null, [
      h('span.sh-route__icon', { 'aria-hidden': 'true' }, [icon(ICON[id])]),
      h('div.sh-route__body', null, [title, detail, meter, note]),
      action,
      overlay,
    ]);
    return { el, title, detail, bar, count, note, meter, action, actionEl, actionLabel, overlay };
  }

  function update(profile, config, adState, nowMs) {
    const line = profile ? accessLine(profile.access, nowMs, '') : { tone: 'locked', text: 'Peek & fire locked' };
    setText(statusText, line.text);
    setText(explain, `Lean around a corner with ${leanKeysLabel(ctx.input?.getBindings?.())} to peek and fire from cover.`);
    status.dataset.tone = line.tone;
    if (line.tone !== toneShown) {
      toneShown = line.tone;
      const next = icon(line.tone === 'locked' ? 'lock' : line.tone === 'warn' ? 'warn' : 'check', 'sh-routes__statusicon');
      statusIcon.replaceWith(next);
      statusIcon = next;
    }
    const ad = adState || { phase: 'idle', endsAt: 0, error: '' };
    const routes = routeRows(profile, config, ad);
    const origin = inviteTarget(location.origin, location.hostname, null).origin;
    inviteUrl = profile?.referral ? `${origin}${profile.referral.path}` : '';
    for (const r of routes) {
      let row = rows.get(r.id);
      if (!row) {
        row = makeRow(r.id);
        rows.set(r.id, row);
        list.append(row.el);
      }
      setClass(row.el, 'is-hidden', r.state === 'hidden');
      setClass(row.el, 'is-disabled', r.state === 'disabled');
      setClass(row.el, 'is-busy', r.state === 'busy');
      setText(row.title, r.title);
      setText(row.detail, r.detail);
      setClass(row.meter, 'is-hidden', !r.progress);
      if (r.progress) {
        row.bar.update(r.progress[0], r.progress[1]);
        setText(row.count, r.id === 'invite' ? `${r.progress[0]} / ${r.progress[1]} friends` : `${r.progress[0]} / ${r.progress[1]} ads`);
      }
      let note = '';
      if (r.id === 'invite' && r.state === 'action' && profile?.referral) {
        const left = profile.referral.toNext;
        note = `${left} more ${left === 1 ? 'friend' : 'friends'} for the next +30 days (${REFERRAL_MATCHES} matches together each)`;
      }
      if (r.id === 'ads' && ad.error) note = ad.error;
      setText(row.note, note);
      setClass(row.note, 'is-error', r.id === 'ads' && !!ad.error);
      if (row.actionEl && row.actionEl.tagName === 'BUTTON') row.actionEl.disabled = r.state !== 'action';
      if (r.id === 'support' && config?.support && row.actionEl.getAttribute('href') !== config.support) row.actionEl.setAttribute('href', config.support);
      if (r.id === 'ads' && row.actionLabel) setText(row.actionLabel, r.state === 'busy' ? (ad.phase === 'claiming' ? 'Claiming' : 'Watching') : 'Watch ad');
      // A rewarded ad playing: the dev provider simulates it (CONTRACT 6.7).
      if (r.id === 'ads') {
        const watching = ad.phase === 'watching';
        setClass(row.overlay, 'is-on', watching);
        if (watching) setText(row.overlay, `${config?.dev ? 'Simulated ad (dev)' : 'Ad playing'} · ${Math.max(0, Math.ceil((ad.endsAt - Date.now()) / 1000))} s`);
      }
      if (r.id === 'signin') {
        const want = r.state === 'action' && config ? config.google : null;
        if (want !== googleFor) {
          googleFor = want;
          unmountGoogle?.();
          row.action.replaceChildren();
          unmountGoogle = want === null ? null : mountGoogleButton(row.action, { clientId: want, width: 220, onCredential: (credential) => ctx.events.emit(EV.UI_SIGN_IN, { credential }) });
        }
      }
    }
  }

  return {
    el,
    update,
    dispose() {
      clearTimeout(copiedTimer);
      unmountGoogle?.();
    },
  };
}
