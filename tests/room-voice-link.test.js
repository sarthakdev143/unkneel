// Host-pasted external voice link for PRIVATE rooms (CONTRACT 4.2): the host pastes a
// Meet/Discord/Jitsi URL they made themselves into RoomSettings.voiceLink; the game only
// carries it in roomState and links to it in a new tab. It is never generated here, never
// embedded, never stored or broadcast for a public room, and STUN team voice is unchanged.
import { canStubCss } from './support/cssStub.js';
import { installDom, textOf } from './support/v3dom.js';
import { test, before } from 'node:test';
import assert from 'node:assert/strict';
import { createHarness } from '../server/testkit.js';
import { validateMessage } from '../server/validate.js';
import { initMaps } from '../shared/maps/index.js';
import { applyRoomSettings, defaultRoomSettings, C2S } from '../shared/protocol.js';
import { ERR, TEAM } from '../shared/constants.js';
import { EV, createEventBus } from '../shared/events.js';
import { DEFAULT_LOADOUT, botLoadout } from '../shared/loadouts.js';

const opts = canStubCss ? {} : { skip: 'node:module registerHooks is not available in this Node version' };
const lobbyMod = canStubCss ? await import('../client/src/ui/shell/screenLobby.js') : null;

before(async () => { await initMaps({ build: true }); });

const LINK = 'https://meet.google.com/abc-defg-hij';
const BAD_LINKS = [
  'http://meet.google.com/abc-defg-hij',
  'javascript:alert(1)',
  'data:text/html;base64,PHNjcmlwdD4=',
  'ftp://example.com/voice',
  'https://',
  'https://exa mple.com/room',
  'https://example.com/ro om',
  'https://example.com/room\n',
  'https://example.com/room\t',
  'https://e.co/' + 'x'.repeat(512),
];

// ------------------------------------------------------------ shared rule ---
test('voiceLink: default is empty, a valid https link is kept, clearing works', () => {
  const base = defaultRoomSettings('testrange');
  assert.equal(base.voiceLink, '', 'a room with no pasted link carries the empty string');
  const set = applyRoomSettings(base, { voiceLink: LINK });
  assert.ok(set.ok, JSON.stringify(set));
  assert.equal(set.settings.voiceLink, LINK);
  assert.equal(base.voiceLink, '', 'the base is not mutated');
  const cleared = applyRoomSettings(set.settings, { voiceLink: '' });
  assert.ok(cleared.ok);
  assert.equal(cleared.settings.voiceLink, '', 'empty clears');
  const at512 = 'https://e.co/' + 'x'.repeat(512 - 'https://e.co/'.length);
  assert.equal(at512.length, 512);
  assert.equal(applyRoomSettings(base, { voiceLink: at512 }).ok, true, '512 chars exactly is allowed');
  // A settings object shaped before this field existed normalizes to the empty link.
  const legacy = applyRoomSettings({ ...base, voiceLink: undefined }, {});
  assert.ok(legacy.ok);
  assert.equal(legacy.settings.voiceLink, '');
});

test('voiceLink: non-https, whitespace/control, oversize and non-string links are refused', () => {
  const base = defaultRoomSettings('testrange');
  for (const voiceLink of BAD_LINKS) {
    assert.equal(applyRoomSettings(base, { voiceLink }).ok, false, JSON.stringify(voiceLink));
  }
  for (const voiceLink of [42, null, true, {}, [LINK]]) {
    assert.equal(applyRoomSettings(base, { voiceLink }).ok, false, `non-string ${String(voiceLink)}`);
  }
});

test('voiceLink: a public room never stores or broadcasts one', () => {
  const base = defaultRoomSettings('testrange');
  const pub = applyRoomSettings(base, { isPublic: true, voiceLink: LINK });
  assert.ok(pub.ok);
  assert.equal(pub.settings.voiceLink, '', 'creating public with a link strips it');
  const priv = applyRoomSettings(base, { voiceLink: LINK }).settings;
  const wentPublic = applyRoomSettings(priv, { isPublic: true });
  assert.ok(wentPublic.ok);
  assert.equal(wentPublic.settings.voiceLink, '', 'going public clears the link at once');
  const stillPublic = applyRoomSettings(pub.settings, { voiceLink: LINK });
  assert.ok(stillPublic.ok);
  assert.equal(stillPublic.settings.voiceLink, '', 'a patch to a public room is ignored, not stored');
  // An invalid link is refused even when public: stripping is not a way to smuggle one in.
  assert.equal(applyRoomSettings(pub.settings, { voiceLink: 'http://example.com/x' }).ok, false);
});

test('voiceLink: the server wire validation bounds its type and length first', () => {
  assert.equal(validateMessage({ t: C2S.UPDATE_SETTINGS, settings: { voiceLink: LINK } }), null);
  assert.ok(validateMessage({ t: C2S.UPDATE_SETTINGS, settings: { voiceLink: 'https://e.co/' + 'x'.repeat(512) } }), 'oversize refused at the wire');
  assert.ok(validateMessage({ t: C2S.UPDATE_SETTINGS, settings: { voiceLink: 42 } }), 'non-string refused at the wire');
});

// ----------------------------------------------------------------- server ---
function lobbyHarness(settings = {}) {
  const h = createHarness({ humans: 2, start: false, settings: { mapId: 'testrange', botCount: 0, mode: 'tdm', ...settings } });
  h.drain();
  for (const c of h.clients) c.conn.errors.length = 0;
  return h;
}
const codes = (c) => c.conn.errors.map((e) => e.code);

test('the host sets a private voice link and it broadcasts in roomState to the room', () => {
  const h = lobbyHarness();
  const [host, guest] = h.clients;
  assert.equal(h.room.settings.voiceLink, '');
  host.send(C2S.UPDATE_SETTINGS, { settings: { voiceLink: LINK } });
  h.drain();
  assert.equal(h.room.settings.voiceLink, LINK);
  assert.equal(guest.room.settings.voiceLink, LINK, 'the other player receives it in roomState');
  assert.deepEqual(codes(host), []);
});

test('only the host may write the voice link; a guest write is refused and changes nothing', () => {
  const h = lobbyHarness();
  const [, guest] = h.clients;
  guest.send(C2S.UPDATE_SETTINGS, { settings: { voiceLink: LINK } });
  h.drain();
  assert.equal(h.room.settings.voiceLink, '');
  assert.deepEqual(codes(guest), [ERR.NOT_HOST]);
});

test('a bad voice link from the host is refused and the stored link is untouched', () => {
  const h = lobbyHarness();
  const [host] = h.clients;
  host.send(C2S.UPDATE_SETTINGS, { settings: { voiceLink: LINK } });
  h.drain();
  for (const voiceLink of ['http://meet.google.com/x', 'javascript:alert(1)', 'https://e.co/' + 'x'.repeat(512)]) {
    host.conn.errors.length = 0;
    host.send(C2S.UPDATE_SETTINGS, { settings: { voiceLink } });
    h.drain();
    assert.equal(h.room.settings.voiceLink, LINK, JSON.stringify(voiceLink));
    assert.deepEqual(codes(host), [ERR.BAD_SETTINGS], JSON.stringify(voiceLink));
  }
});

test('clearing the voice link broadcasts the empty link', () => {
  const h = lobbyHarness();
  const [host, guest] = h.clients;
  host.send(C2S.UPDATE_SETTINGS, { settings: { voiceLink: LINK } });
  h.drain();
  host.send(C2S.UPDATE_SETTINGS, { settings: { voiceLink: '' } });
  h.drain();
  assert.equal(h.room.settings.voiceLink, '');
  assert.equal(guest.room.settings.voiceLink, '');
});

test('going public clears the link, and a public room ignores later writes', () => {
  const h = lobbyHarness();
  const [host, guest] = h.clients;
  host.send(C2S.UPDATE_SETTINGS, { settings: { voiceLink: LINK } });
  h.drain();
  host.send(C2S.UPDATE_SETTINGS, { settings: { isPublic: true } });
  h.drain();
  assert.equal(h.room.settings.isPublic, true);
  assert.equal(h.room.settings.voiceLink, '', 'cleared the moment the room becomes public');
  assert.equal(guest.room.settings.voiceLink, '', 'and broadcast cleared');
  host.send(C2S.UPDATE_SETTINGS, { settings: { voiceLink: LINK } });
  h.drain();
  assert.equal(h.room.settings.voiceLink, '', 'never stored again while public');
});

test('a public room created with a link is stripped at creation', () => {
  const h = lobbyHarness({ isPublic: true, voiceLink: LINK });
  assert.equal(h.room.settings.isPublic, true);
  assert.equal(h.room.settings.voiceLink, '');
});

// ------------------------------------------------------------------- lobby ---
const MAPS = [
  { id: 'drydock', name: 'Drydock' },
  { id: 'sandhaven', name: 'Sandhaven' },
  { id: 'railyard', name: 'Railyard' },
];
function lobbyScreen({ host = true, isPublic = false, voiceLink = '', portal = null } = {}) {
  const events = createEventBus();
  const room = {
    code: 'K7M2Q',
    hostId: host ? 1 : 2,
    phase: 'lobby',
    maxPlayers: 12,
    settings: { mapId: 'drydock', mode: 'tdm', scoreLimit: 50, timeLimit: 10, botCount: 1, botDifficulty: 'regular', isPublic, voiceLink },
    players: [
      { id: 1, name: 'Vik', team: TEAM.ALPHA, isBot: false, isHost: host, ping: 24, loaded: true, ready: false, level: 14, title: '', card: 'card_basic', supporter: false, loadout: DEFAULT_LOADOUT, onSummary: false },
      { id: 2, name: 'Rook', team: TEAM.BRAVO, isBot: false, isHost: !host, ping: 112, loaded: true, ready: true, level: 37, title: '', card: 'card_basic', supporter: false, loadout: DEFAULT_LOADOUT, onSummary: false },
      { id: 3, name: 'Marlow', team: TEAM.ALPHA, isBot: true, isHost: false, ping: 0, loaded: true, ready: false, level: 0, title: '', card: 'card_basic', supporter: false, loadout: botLoadout(3), onSummary: false },
    ],
  };
  const game = {
    room,
    getRoom: () => game.room,
    getLocalId: () => 1,
    getPlayerName: (id) => game.room.players.find((p) => p.id === id)?.name || '',
    isHost: () => host,
    getMatch: () => null,
    getLoadout: () => DEFAULT_LOADOUT,
    getProfile: () => null,
    getSelectableMaps: () => MAPS,
  };
  const sent = [];
  events.on(EV.UI_UPDATE_ROOM_SETTINGS, (p) => sent.push(p.settings));
  const ctx = { events, game, net: { getWelcome: () => ({}) }, settings: { get: (k) => (k === 'callsign' ? 'Vik' : undefined) }, portal };
  const screen = lobbyMod.createLobbyScreen(ctx, { toast() {}, sound() {}, openPanel() {}, getPanel: () => null });
  return { screen, game, sent, events };
}
const sel = (screen, cls) => screen.el.querySelector(`.${cls}`);

async function withLobby(fixture, fn) {
  const dom = installDom();
  try {
    const built = lobbyScreen(fixture);
    built.screen.show();
    await fn({ ...built, dom });
    built.screen.dispose();
  } finally {
    dom.restore();
  }
}

test('lobby: the host of a private room gets the editable voice link field, and Enter submits it', opts, async () => {
  await withLobby({}, ({ screen, sent }) => {
    const field = sel(screen, 'sh-lobby__voicelinkfield');
    assert.ok(field, 'the field is there');
    assert.equal(field.hidden, false, 'visible to the host');
    assert.equal(field.getAttribute('aria-label'), 'Voice link (optional)');
    assert.equal(sel(screen, 'sh-lobby__voicejoin').hidden, true, 'no join button for the host');
    field.value = LINK;
    field.fire('keydown', { key: 'Enter' });
    assert.deepEqual(sent, [{ voiceLink: LINK }], 'Enter sends the pasted link as a settings patch');
  });
  await withLobby({ voiceLink: LINK }, ({ screen, sent }) => {
    const field = sel(screen, 'sh-lobby__voicelinkfield');
    assert.equal(field.value, LINK, 'the stored link is shown in the field');
    field.value = '';
    field.fire('keydown', { key: 'Enter' });
    assert.deepEqual(sent, [{ voiceLink: '' }], 'emptying the field clears the link');
  });
});

test('lobby: a guest sees Join voice call (new tab, safe rel) and Copy only when a link is set', opts, async () => {
  await withLobby({ host: false, voiceLink: LINK }, async ({ screen }) => {
    const join = sel(screen, 'sh-lobby__voicejoin');
    const copy = sel(screen, 'sh-lobby__voicecopy');
    assert.equal(join.hidden, false);
    assert.equal(join.href, LINK, 'the join link points at the pasted URL');
    assert.equal(join.getAttribute('target'), '_blank', 'opens in a new tab');
    assert.match(join.getAttribute('rel'), /noopener/);
    assert.match(join.getAttribute('rel'), /noreferrer/);
    assert.equal(textOf(join), 'Join voice call');
    assert.equal(sel(screen, 'sh-lobby__voicelinkfield').hidden, true, 'no editable field for a guest');
    assert.equal(copy.hidden, false);
    let copied = null;
    globalThis.navigator.clipboard = { writeText: (t) => { copied = t; return Promise.resolve(); } };
    copy.click();
    await Promise.resolve();
    await Promise.resolve();
    assert.equal(copied, LINK, 'copy puts the pasted link on the clipboard');
    assert.equal(textOf(copy), 'Link copied');
  });
  await withLobby({ host: false, voiceLink: '' }, ({ screen }) => {
    // Empty link: zero behaviour change for everyone but the host who could set one.
    assert.equal(sel(screen, 'sh-lobby__voicejoin').hidden, true);
    assert.equal(sel(screen, 'sh-lobby__voicecopy').hidden, true);
    assert.equal(sel(screen, 'sh-lobby__voicelink').hidden, true, 'the whole row is gone in a private room with no link');
  });
});

test('lobby: no voice link row in a public room or on a framed portal page', opts, async () => {
  await withLobby({ isPublic: true, voiceLink: LINK }, ({ screen }) => {
    assert.equal(sel(screen, 'sh-lobby__voicelink').hidden, true, 'public room: the row is hidden');
    assert.equal(sel(screen, 'sh-lobby__voicelinkfield').hidden, true);
  });
  await withLobby({ host: false, isPublic: true, voiceLink: LINK }, ({ screen }) => {
    assert.equal(sel(screen, 'sh-lobby__voicejoin').hidden, true, 'public room: nothing to join');
  });
  await withLobby({ voiceLink: LINK, portal: { framed: true, name: 'crazygames' } }, ({ screen }) => {
    assert.equal(sel(screen, 'sh-lobby__voicelink').hidden, true, 'framed portal: hidden entirely (a link off-platform is never offered there)');
    assert.equal(sel(screen, 'sh-lobby__voicelinkfield').hidden, true);
  });
  await withLobby({ host: false, voiceLink: LINK, portal: { framed: true, name: 'poki' } }, ({ screen }) => {
    assert.equal(sel(screen, 'sh-lobby__voicejoin').hidden, true, 'framed portal: no join either');
  });
});
