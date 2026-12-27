// Sign in (CONTRACT 9.12): what signing in gives, and Google's own button.
// The status line says "Signing in…" or why it failed (ACCOUNT_STATUS); the
// panel closes itself once the profile is an account, with a toast.

// (No sheet import: the sign-in panel's rules ride gentle.css's tail — Tier 5.5 merge.)
import { EV } from '../../../../shared/events.js';
import { h, icon, setText, setClass } from './dom.js';
import { dialog } from './frame.js';
import { mountGoogleButton } from './googleButton.js';

/** What signing in gives: your progress kept, nothing more to play (every bit of the game is free). */
const BENEFITS = [
  ['user', 'Keep your level, XP and stats on any device'],
  ['star', 'Your camos, cards and titles on every device'],
  ['check', 'Daily and weekly challenges count'],
];

export function createSigninPanel(ctx, shell) {
  const googleSlot = h('div.sh-signin__google');
  const status = h('p.sh-signin__status', { role: 'status' });
  const view = dialog({
    name: 'signin',
    kicker: 'Account',
    title: 'Sign in with Google',
    sub: 'Optional, and free. Playing as a guest keeps your progress on this browser.',
    width: 520,
    body: [
      h('ul.sh-signin__benefits', null, BENEFITS.map(([ic, text]) => h('li', null, [h('span.sh-signin__benefiticon', { 'aria-hidden': 'true' }, [icon(ic)]), h('span', { text })]))),
      googleSlot,
      status,
    ],
    onClose: () => shell.closePanel(true),
  });
  let unmount = null;
  let mountedFor = null;

  function paint() {
    const config = ctx.game?.getAccountConfig?.() || null;
    const st = ctx.game?.getAccountStatus?.() || { status: 'offline', error: '' };
    const clientId = config ? config.google : '';
    if (clientId !== mountedFor) {
      mountedFor = clientId;
      unmount?.();
      unmount = mountGoogleButton(googleSlot, { clientId, width: 300, onCredential: (credential) => ctx.events.emit(EV.UI_SIGN_IN, { credential }) });
    }
    const busy = st.status === 'signing-in';
    setClass(view.box, 'is-busy', busy);
    setText(status, busy ? 'Signing in…' : st.error || (!config ? "Can't reach the server yet. Check your connection, then reopen this window." : ''));
    setClass(status, 'is-error', !busy && !!st.error);
  }

  const offs = [
    ctx.events.on(EV.ACCOUNT_STATUS, () => paint()),
    ctx.events.on(EV.PROFILE, (p) => {
      if (!view.el.isConnected || !p.profile || p.profile.kind !== 'account') return;
      shell.closePanel(false);
      shell.toast(`Signed in as ${p.profile.name}. Your progress is saved.`, 'info');
    }),
  ];

  return {
    el: view.el,
    show: paint,
    hide() {},
    update: paint,
    dispose() {
      for (const off of offs) off();
      unmount?.();
    },
  };
}
