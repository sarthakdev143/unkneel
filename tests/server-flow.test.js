// Match flow in process on a synthetic clock: sixty simulated seconds with
// stub brains, the end conditions (score, time, draw, forfeit), announcements,
// the idle kick, the private room's lobby after a match, and players leaving mid-match.
import { test, before } from 'node:test';
import assert from 'node:assert/strict';
import { createHarness } from '../server/testkit.js';
import { applyDamage } from '../server/combat.js';
import { IDLE_KICK_MS, IDLE_WARN_MS, FORFEIT_GRACE_MS, LEAD_ANNOUNCE_GAP_MS } from '../server/matchFlow.js';
import { initMaps } from '../shared/maps/index.js';
import { C2S, S2C } from '../shared/protocol.js';
import {
  PHASE, TEAM, ANNOUNCE, BUTTON, ZONE, PREROUND_MS, LOAD_WAIT_MS, TICK_MS, SNAPSHOT_EVERY, ERR, HEALTH_MAX,
} from '../shared/constants.js';
import { PLAYER_STATE_FIELDS } from '../shared/playerState.js';

before(async () => {
  await initMaps({ build: true });
});

const LIVE_AFTER = PREROUND_MS / 1000 + 0.1;

/** Brains that wander and shoot at random: enough to exercise every code path. */
function wanderBots() {
  return {
    BOT_NAMES: ['Marlow', 'Quill', 'Tessa', 'Brandt', 'Okoro', 'Vance', 'Sable', 'Harrow', 'Lund', 'Pike', 'Renko', 'Ashby'],
    prepareBots() {},
    createBotBrain(api) {
      const out = { buttons: 0, yaw: api.random() * 6, pitch: 0, slot: 0 };
      let until = 0;
      return {
        think() {
          if (api.time() >= until) {
            until = api.time() + 300 + api.random() * 900;
            out.yaw += (api.random() - 0.5) * 3;
            out.pitch = (api.random() - 0.5) * 0.3;
            let b = BUTTON.FORWARD;
            if (api.random() < 0.6) b |= BUTTON.FIRE;
            if (api.random() < 0.3) b |= BUTTON.SPRINT;
            if (api.random() < 0.2) b |= BUTTON.LETHAL;
            if (api.random() < 0.2) b |= BUTTON.TACTICAL;
            if (api.random() < 0.15) b |= BUTTON.JUMP;
            if (api.random() < 0.15) b |= BUTTON.MELEE;
            if (api.random() < 0.1) b |= BUTTON.RELOAD;
            if (api.random() < 0.1) b |= BUTTON.CROUCH;
            out.buttons = b;
            out.slot = api.random() < 0.2 ? 1 : 0;
          }
          return out;
        },
        onEvent() {},
        dispose() {},
      };
    },
  };
}

/** `killer` kills `victim` with one fabricated hit. */
function kill(h, killer, victim, zone = ZONE.TORSO, cause = 'kr7') {
  const k = h.player(killer);
  const v = h.player(victim);
  v.state.spawnProt = 0;
  applyDamage(h.match, v, k.id, 500, cause, zone, v.state.x, v.state.y + 1.2, v.state.z, k.state.x, k.state.y + 1.6, k.state.z);
  // Revive (34): finish a body/blast drop, as this intends a death.
  if (v.state.downed) applyDamage(h.match, v, k.id, 500, cause, zone, v.state.x, v.state.y + 1.2, v.state.z, k.state.x, k.state.y + 1.6, k.state.z);
}

function announcements(c) {
  return c.events.filter((e) => e.type === 'announce').map((e) => ({ code: e.code, team: e.team, id: e.id }));
}

test('a match with stub brains runs 60 simulated seconds without an exception or a NaN', () => {
  const h = createHarness({ humans: 2, bots: wanderBots(), settings: { botCount: 8 } });
  const [a, b] = h.clients;
  assert.equal(h.match.players.size, 10);
  const startTick = h.match.tick;
  let fired = 0;
  for (let second = 0; second < 60; second++) {
    a.buttons = second % 4 < 2 ? BUTTON.FORWARD | BUTTON.FIRE : BUTTON.BACK | BUTTON.LETHAL;
    a.yaw = Math.round(((second * 0.7) % 6) * 1e5) / 1e5 - 3;
    b.buttons = second % 6 === 0 ? BUTTON.TACTICAL : BUTTON.FORWARD | BUTTON.SPRINT;
    h.run(1);
    for (const p of h.match.players.values()) {
      for (const [name, kind] of PLAYER_STATE_FIELDS) {
        const v = p.state[name];
        if (kind === 'n') assert.ok(Number.isFinite(v), `state.${name} of player ${p.id} is finite at second ${second} (got ${v})`);
        if (kind === 'n2') assert.ok(Number.isFinite(v[0]) && Number.isFinite(v[1]), `state.${name} of player ${p.id} is finite`);
      }
    }
  }
  fired = a.events.filter((e) => e.type === 'fire').length;
  assert.equal(h.match.tick - startTick, 3600, 'one tick per 16.67 ms');
  assert.equal(h.match.phase, PHASE.LIVE);
  assert.ok(Math.abs(a.snapshots - 3600 / SNAPSHOT_EVERY) <= 2, `30 snapshots a second (${a.snapshots})`);
  assert.ok(fired > 50, `weapons were fired (${fired} fire events)`);
  const types = new Set(a.events.map((e) => e.type));
  for (const type of ['spawn', 'fire', 'reload', 'throw', 'explode', 'announce']) assert.ok(types.has(type), `saw a ${type} event`);
  assert.deepEqual(a.conn.errors, []);
  assert.ok(a.seq - a.ack <= 3, 'acks follow to the end');
  assert.ok(h.match.projectiles.length < 20, 'grenades do not pile up');
  assert.ok(h.match.events.length < 200, 'the event list is cleared with every snapshot');
});

test('the match waits in LOADING for a slow client, but not longer than LOAD_WAIT_MS', () => {
  const h = createHarness({ humans: 2, start: false });
  const [a, b] = h.clients;
  a.send(C2S.START_MATCH);
  a.send(C2S.LOADED);
  h.run(1);
  assert.equal(h.match.phase, PHASE.LOADING, 'still waiting for the second player');
  assert.equal(a.self, null);
  assert.ok(a.snapshots > 0, 'snapshots already flow while loading');
  h.run(LOAD_WAIT_MS / 1000);
  assert.equal(h.match.phase, PHASE.PREROUND, 'the wait is bounded');
  assert.ok(a.self && a.self.alive);
  assert.equal(b.self, null, 'the slow client has no body yet');
  h.run(PREROUND_MS / 1000);
  b.send(C2S.LOADED);
  h.run(0.1);
  assert.equal(h.match.phase, PHASE.LIVE);
  assert.ok(b.self && b.self.alive, 'it gets one as soon as it reports loaded, whatever the phase');
});

test('Demolition ends on the score limit: the deciding round is in the snapshot before matchEnd', () => {
  // The score limit counts the rounds won (6.8, 6.10), so the match ends when a side takes its last round.
  const h = createHarness({ humans: 2, settings: { mode: 'bomb', rounds: 5 } });
  const [a, b] = h.clients;
  h.run(LIVE_AFTER);
  h.match.teamScores[0] = 2;
  // The server's own count of the shots and of those that hurt someone (accuracy, the recap's).
  h.match.players.get(a.id).shots = 12;
  h.match.players.get(a.id).shotsHit = 5;
  // Make the deciding tick an odd one, where no snapshot would normally be sent.
  if (h.match.tick % SNAPSHOT_EVERY === 0) h.tick();
  for (const c of h.clients) {
    c.order.length = 0;
    c.events.length = 0;
  }
  kill(h, a, b, ZONE.HEAD);
  h.tick();
  h.tick();
  assert.equal(h.match.phase, PHASE.POST);
  for (const c of h.clients) {
    assert.ok(c.result, 'matchEnd arrived');
    const end = c.order.indexOf(S2C.MATCH_END);
    assert.equal(c.order[end - 1], S2C.SNAPSHOT, 'a snapshot was forced out first');
    assert.ok(c.events.some((e) => e.type === 'kill' && e.killer === a.id), 'and it carried the deciding kill');
    assert.equal(c.order.filter((t) => t === S2C.MATCH_END).length, 1);
  }
  const r = a.result;
  assert.equal(r.reason, 'score');
  assert.equal(r.draw, false);
  assert.equal(r.winnerTeam, TEAM.ALPHA);
  assert.equal(r.winnerId, 0);
  assert.deepEqual(r.teamScores, [3, 0]);
  assert.equal(r.mvpId, a.id);
  assert.deepEqual(r.rows.map((x) => x.id), [a.id, b.id], 'rows are sorted by score');
  assert.deepEqual({ kills: r.rows[0].kills, headshots: r.rows[0].headshots, bestStreak: r.rows[0].bestStreak, name: r.rows[0].name }, { kills: 1, headshots: 1, bestStreak: 1, name: 'Alpha One' });
  assert.equal(r.rows[1].deaths, 1);
  assert.deepEqual([r.rows[0].shots, r.rows[0].hits], [12, 5], 'every row carries the shots fired and the shots that hit (PROTOCOL 14)');
  assert.deepEqual([r.rows[1].shots, r.rows[1].hits], [0, 0]);
  assert.ok(!('returnAt' in r), 'nothing counts down on the summary');
  assert.ok(r.durationMs > 0 && r.durationMs < 1000);
  // The finished match is not stepped: nothing moves or respawns, and no snapshot follows the last one.
  const snaps = a.snapshots;
  h.run(5);
  assert.equal(b.self.alive, false, 'no respawn after the match');
  assert.equal(a.phase, PHASE.POST);
  assert.equal(a.snapshots, snaps);
});

test('TDM on the time limit: the side ahead in rounds wins, level scores are a draw', () => {
  // The match's own clock is the time limit (6.8): it runs across the rounds, not through each.
  const h = createHarness({ humans: 2 });
  const [a] = h.clients;
  h.run(LIVE_AFTER);
  h.match.teamScores[0] = 3;
  h.match.teamScores[1] = 4;
  h.match.matchEndsAt = h.match.time + 200;
  h.run(0.5);
  assert.equal(a.result.reason, 'time');
  assert.equal(a.result.draw, false);
  assert.equal(a.result.winnerTeam, TEAM.BRAVO);
  assert.deepEqual(a.result.teamScores, [3, 4]);

  const h2 = createHarness({ humans: 2 });
  h2.run(LIVE_AFTER);
  h2.match.teamScores[0] = 4;
  h2.match.teamScores[1] = 4;
  h2.match.matchEndsAt = h2.match.time + 200;
  h2.run(0.5);
  assert.equal(h2.clients[0].result.draw, true);
  assert.equal(h2.clients[0].result.winnerTeam, TEAM.NONE);
});

test('Deathmatch: the header carries the leader, the first to the kill limit wins, a shared top score is a draw', () => {
  // The score is the leader's kills (6.4), so the header carries them.
  const h = createHarness({ humans: 3, settings: { mode: 'ffa', scoreLimit: 15 } });
  const [a, b, c] = h.clients;
  h.run(LIVE_AFTER);
  assert.deepEqual(h.clients.map((x) => x.self.team), [0, 0, 0], 'nobody is on a side');
  kill(h, b, c);
  h.run(0.1);
  assert.equal(h.player(b).score.kills, 1, 'the kill is the leader\'s');
  assert.deepEqual(a.teamScores, [1, 0], 'the header carries the leader\'s kills, and there is no second side');
  // The leader reaches the limit: the match stops there and names the winner.
  h.player(b).score.kills = 14;
  kill(h, b, a);
  h.run(0.1);
  assert.equal(a.result.reason, 'score');
  assert.equal(a.result.winnerId, b.id);
  assert.equal(a.result.winnerTeam, TEAM.NONE);
  assert.equal(a.result.draw, false);

  const h2 = createHarness({ humans: 3, settings: { mode: 'ffa' } });
  const [x, y, z] = h2.clients;
  h2.run(LIVE_AFTER);
  kill(h2, x, y);
  h2.player(y).state.alive = true;
  h2.player(y).state.health = HEALTH_MAX;
  kill(h2, y, z);
  h2.run(0.1);
  assert.equal(h2.player(x).score.kills, 1);
  assert.equal(h2.player(y).score.kills, 1, 'two operators share the top score');
  // The match's own clock runs out with them level: a draw.
  h2.match.matchEndsAt = h2.match.time + 200;
  h2.run(0.5);
  assert.equal(x.result.reason, 'time');
  assert.equal(x.result.draw, true, 'two players share the top score');
  assert.equal(x.result.winnerId, 0);

  // The leader leaves: the header follows whoever leads now.
  const h3 = createHarness({ humans: 3, settings: { mode: 'ffa' } });
  const [p, q, r] = h3.clients;
  h3.run(LIVE_AFTER);
  kill(h3, r, p);
  h3.run(0.1);
  assert.deepEqual(p.teamScores, [1, 0], 'the header carries the leader\'s kills');
  h3.manager.leave(r.conn);
  h3.run(0.1);
  assert.deepEqual(p.teamScores, [0, 0], 'and it empties when the leader leaves');
});

test('a side left without opponents wins by forfeit after the grace period; a solo room just runs', () => {
  const h = createHarness({ humans: 2 });
  const [a, b] = h.clients;
  h.run(LIVE_AFTER + 1);
  h.manager.leave(b.conn);
  h.run(FORFEIT_GRACE_MS / 1000 - 2);
  assert.equal(h.match.phase, PHASE.LIVE, 'a friend may be rejoining: not yet');
  h.run(4);
  assert.equal(h.match.phase, PHASE.POST);
  assert.equal(a.result.reason, 'forfeit');
  assert.equal(a.result.winnerTeam, TEAM.ALPHA);
  assert.equal(a.result.draw, false);

  // The opponent comes back in time: no forfeit.
  const h2 = createHarness({ humans: 2 });
  const [c, d] = h2.clients;
  h2.run(LIVE_AFTER + 1);
  h2.manager.leave(d.conn);
  h2.run(FORFEIT_GRACE_MS / 1000 - 3);
  h2.join('Bravo One');
  h2.run(10);
  assert.equal(h2.match.phase, PHASE.LIVE);
  assert.equal(c.result, null);

  const solo = createHarness({ humans: 1 });
  solo.run(LIVE_AFTER + FORFEIT_GRACE_MS / 1000 + 5);
  assert.equal(solo.match.phase, PHASE.LIVE, 'one player exploring a map is not a forfeit');
});

test('announcements: match live, one minute, lead taken / tied / lost with a 5 s gap, near victory', () => {
  const h = createHarness({ humans: 2, settings: { mode: 'bomb', rounds: 11 } });
  const [a, b] = h.clients;
  h.run(LIVE_AFTER);
  assert.deepEqual(announcements(a), [{ code: ANNOUNCE.MATCH_LIVE, team: 0, id: 0 }], 'the match opens with one line');
  a.events.length = 0;

  // The score is the rounds won (6.8): ALPHA takes the first round, and the break opens the next.
  kill(h, a, b);
  h.run(0.1);
  assert.deepEqual(announcements(a), [{ code: ANNOUNCE.ROUND_WON, team: TEAM.ALPHA, id: 0 }], 'the round that was won is named');
  h.run(PREROUND_MS / 1000 + 0.2);
  assert.deepEqual(announcements(a).map((x) => x.code), [ANNOUNCE.ROUND_WON, ANNOUNCE.MATCH_LIVE, ANNOUNCE.LEAD_TAKEN], 'the next round opens, and the side ahead is told');
  assert.deepEqual(announcements(a).filter((x) => x.code === ANNOUNCE.LEAD_TAKEN), [{ code: ANNOUNCE.LEAD_TAKEN, team: TEAM.ALPHA, id: 0 }], 'ALPHA is ahead');
  assert.deepEqual(announcements(b).filter((x) => x.code === ANNOUNCE.ROUND_WON), [{ code: ANNOUNCE.ROUND_WON, team: TEAM.ALPHA, id: 0 }], 'everyone hears the round');

  // BRAVO equalises a second later: too soon for another lead announcement.
  h.match.teamScores[1] = 1;
  h.run(1);
  assert.equal(announcements(a).filter((x) => x.code === ANNOUNCE.LEAD_TAKEN || x.code === ANNOUNCE.TIED || x.code === ANNOUNCE.LEAD_LOST).length, 1, 'at most one lead announcement per 5 s');
  h.run(LEAD_ANNOUNCE_GAP_MS / 1000);
  assert.deepEqual(announcements(a).filter((x) => x.code === ANNOUNCE.TIED), [{ code: ANNOUNCE.TIED, team: 0, id: 0 }], 'the level score is said');
  // BRAVO goes ahead and ALPHA overtakes again inside one gap: a straight flip.
  h.run(LEAD_ANNOUNCE_GAP_MS / 1000);
  h.match.teamScores[1] = 2;
  h.run(0.1);
  assert.deepEqual(announcements(a).filter((x) => x.code === ANNOUNCE.LEAD_TAKEN).pop(), { code: ANNOUNCE.LEAD_TAKEN, team: TEAM.BRAVO, id: 0 }, 'BRAVO took the lead');
  h.match.teamScores[0] = 3;
  h.run(LEAD_ANNOUNCE_GAP_MS / 1000 + 0.1);
  assert.deepEqual(announcements(a).filter((x) => x.code === ANNOUNCE.LEAD_LOST), [{ code: ANNOUNCE.LEAD_LOST, team: TEAM.BRAVO, id: 0 }], 'the side that lost the lead is the subject');

  // One round short of the limit is near victory: the limit counts the rounds won (6.8).
  h.match.teamScores[0] = 4;
  h.run(0.2);
  assert.ok(!announcements(a).some((x) => x.code === ANNOUNCE.NEAR_VICTORY), 'two rounds short is not near victory');
  h.match.teamScores[0] = 5;
  h.run(0.2);
  assert.deepEqual(announcements(a).filter((x) => x.code === ANNOUNCE.NEAR_VICTORY), [{ code: ANNOUNCE.NEAR_VICTORY, team: TEAM.ALPHA, id: 0 }], 'one round short is near victory, once per side');

  a.events.length = 0;
  // ONE_MINUTE is now the match's last minute, not the round's (6.8).
  h.match.matchEndsAt = h.match.time + 61000;
  h.run(0.5);
  assert.ok(!announcements(a).some((x) => x.code === ANNOUNCE.ONE_MINUTE));
  h.run(1);
  h.run(3);
  assert.equal(announcements(a).filter((x) => x.code === ANNOUNCE.ONE_MINUTE).length, 1, 'one minute left, said once');
});

test('Deathmatch announces near victory for the player, and no team lead', () => {
  const h = createHarness({ humans: 3, settings: { mode: 'ffa', scoreLimit: 15 } });
  const [a, b, c] = h.clients;
  h.run(LIVE_AFTER);
  a.events.length = 0;
  h.run(LEAD_ANNOUNCE_GAP_MS / 1000);
  assert.deepEqual(announcements(a), [], 'no LEAD_TAKEN / TIED in Deathmatch');
  // The limit counts the leader's kills (6.4): one short of it is near victory, and it is the
  // player who leads who is told.
  for (let i = 0; i < 14; i++) {
    const victim = h.player(c);
    victim.state.alive = true;
    victim.state.health = HEALTH_MAX;
    kill(h, b, c);
  }
  h.run(0.2);
  assert.equal(h.player(b).score.kills, 14, 'b is one kill short of the limit');
  assert.deepEqual(announcements(a).filter((x) => x.code === ANNOUNCE.NEAR_VICTORY), [{ code: ANNOUNCE.NEAR_VICTORY, team: 0, id: b.id }], 'one kill short of the limit is told');
  h.run(1);
  assert.equal(announcements(a).filter((x) => x.code === ANNOUNCE.NEAR_VICTORY).length, 1, 'said once');
});

test('Tier 2.6: micro yaw jitter below the movement epsilon does not reset the idle clock', () => {
  const h = createHarness({ humans: 2 });
  const [a, b] = h.clients;
  h.run(LIVE_AFTER);
  // a's client wiggles its yaw by 4 mrad every second (a resting hand, a stuck stick):
  // never a real look-around, so the idle kick must still land on the limit.
  const seconds = IDLE_KICK_MS / 1000;
  for (let s = 0; s < seconds + 4; s++) {
    a.yaw = s % 2 === 0 ? 0.004 : 0;
    b.yaw = (s % 10) / 10;
    h.run(1);
    if (a.kicked) break;
  }
  assert.equal(a.kicked, 'idle', 'sub-epsilon jitter is still idle');
  assert.equal(b.kicked, null, 'real looking-around still counts as activity');
});

test('an idle human is removed after 120 s of live play; an active one stays', () => {
  const h = createHarness({ humans: 3 });
  const [a, b, c] = h.clients;
  h.run(LIVE_AFTER);
  // a: body, but the input never changes. b: looks around. c: stopped sending (hidden tab).
  c.sending = false;
  const seconds = IDLE_KICK_MS / 1000;
  for (let s = 0; s < seconds - 2; s++) {
    b.yaw = (s % 10) / 10;
    h.run(1);
  }
  assert.equal(h.room.players.size, 3, 'nobody is removed before the limit');
  for (let s = 0; s < 6; s++) {
    b.yaw = (s % 10) / 10 + 0.05;
    h.run(1);
  }
  assert.equal(a.kicked, 'idle');
  assert.equal(c.kicked, 'idle');
  assert.equal(b.kicked, null);
  assert.equal(a.conn.roomCode, null, 'the socket is free to join again');
  assert.equal(h.room.players.size, 1);
  assert.equal(h.room.hostId, b.id, 'the host was idle: the active player took over');
  assert.ok(b.chat.some((m) => m.text === 'Alpha One was removed for inactivity'));
  assert.equal(h.match.phase, PHASE.LIVE, 'the match goes on while the forfeit grace runs');
});

test('an idle human is warned IDLE_WARN_MS before the kick, once per idle spell; a move lifts the warning; the kick says idle', () => {
  const h = createHarness({ humans: 2 });
  const [a, b] = h.clients;
  h.run(LIVE_AFTER);
  const warnAt = (IDLE_KICK_MS - IDLE_WARN_MS) / 1000;
  // a stands still (on the Pause, on the loadout board: the same rule); b looks around.
  for (let s = 0; s < warnAt - 2; s++) {
    b.yaw = (s % 10) / 10;
    h.run(1);
  }
  assert.deepEqual(a.idle, [], 'no warning before IDLE_KICK_MS - IDLE_WARN_MS');
  for (let s = 0; s < 3; s++) {
    b.yaw = (s % 10) / 10 + 0.05;
    h.run(1);
  }
  assert.equal(a.idle.length, 1, 'one warning');
  assert.ok(a.idle[0] > IDLE_WARN_MS - 1200 && a.idle[0] <= IDLE_WARN_MS, `it says how long is left: ${a.idle[0]} ms`);
  assert.deepEqual(b.idle, [], 'an active player is never warned');
  h.run(5);
  assert.equal(a.idle.length, 1, 'said once per idle spell, not every second');
  // A move: the warning is lifted at once (ms 0), and the clock starts again.
  a.yaw = 0.4;
  h.run(0.1);
  assert.deepEqual(a.idle.slice(1), [0], 'lifted with ms 0 as soon as the input changes');
  assert.equal(a.kicked, null);
  // Idle again: a second warning, then the kick.
  for (let s = 0; s < warnAt + 1; s++) {
    b.yaw = (s % 10) / 10;
    h.run(1);
  }
  assert.equal(a.idle.length, 3, 'a second idle spell is warned again');
  assert.ok(a.idle[2] > 0);
  for (let s = 0; s < IDLE_WARN_MS / 1000 + 2; s++) {
    b.yaw = (s % 10) / 10 + 0.05;
    h.run(1);
  }
  assert.equal(a.kicked, 'idle', 'removed with its reason');
  assert.equal(b.kicked, null);
});

test('a late joiner still loading is not idle-kicked; once loaded, the idle clock runs from the load', () => {
  const h = createHarness({ humans: 2 });
  const [a, b] = h.clients;
  h.run(LIVE_AFTER);
  const c = h.join('Late One', { loaded: false });
  assert.equal(h.player(c).loaded, false, 'the late joiner has no body yet');
  const seconds = IDLE_KICK_MS / 1000;
  for (let s = 0; s < seconds + 4; s++) {
    a.yaw = (s % 10) / 10;
    b.yaw = (s % 10) / 10 + 0.05;
    h.run(1);
    if (c.kicked) break;
  }
  assert.equal(c.kicked, null, 'a player still loading can send no input, so it is not idle');
  assert.deepEqual(c.idle, [], 'nor warned while loading');
  assert.ok(h.room.players.has(c.id), 'still seated after the kick limit');
  c.send(C2S.LOADED);
  h.run(0.5);
  assert.equal(h.player(c).loaded, true);
  for (let s = 0; s < seconds + 4 && !c.kicked; s++) {
    a.yaw = (s % 10) / 10;
    b.yaw = (s % 10) / 10 + 0.05;
    h.run(1);
  }
  assert.equal(c.kicked, 'idle', 'once loaded, standing still is idle again');
});

test('a private room is back in its lobby the tick its match ends, with the same room, settings and roster; BACK TO ROOM and the next match work', () => {
  const h = createHarness({ humans: 2, bots: wanderBots(), settings: { botCount: 4, timeLimit: 5, scoreLimit: 25, botDifficulty: 'veteran' } });
  const [a, b] = h.clients;
  const code = h.room.code;
  const firstMatchId = a.match.matchId;
  h.run(LIVE_AFTER);
  // If a bot round ended the first round, the break has to finish before the next one is fought.
  if (h.match.phase !== PHASE.LIVE) h.run(PREROUND_MS / 1000 + 0.2);
  assert.equal(h.match.phase, PHASE.LIVE, 'a round is live');
  // The limit counts the rounds won (6.8): the match ends when a side takes its last round.
  h.match.teamScores[0] = h.match.settings.scoreLimit;
  h.run(0.5);
  assert.equal(a.result.reason, 'score');
  assert.equal(a.result.winnerTeam, TEAM.ALPHA);
  assert.equal(h.room.phase, 'lobby', 'no end-screen timer: the lobby is there at once');
  assert.equal(h.room.match, null);
  assert.equal(h.manager.get(code), h.room, 'same room, same code');
  assert.equal(b.room.phase, 'lobby');
  assert.deepEqual(b.room.settings, { mapId: 'testrange', mode: 'tdm', scoreLimit: 25, timeLimit: 5, rounds: 5, botCount: 4, botDifficulty: 'veteran', isPublic: false, voiceLink: '' });
  assert.equal(b.room.players.length, 6);
  assert.ok(b.room.players.every((p) => p.loaded === false));
  assert.ok(b.room.players.filter((p) => !p.isBot).every((p) => p.onSummary), 'both humans are on their summaries');
  assert.equal(b.room.hostId, a.id);
  const snaps = a.snapshots;
  h.run(1);
  assert.equal(a.snapshots, snaps, 'no snapshots in the lobby');

  // Both go back to the room; the lobby works again: settings can change and the next match is a fresh one.
  a.send(C2S.BACK_TO_ROOM);
  b.send(C2S.BACK_TO_ROOM);
  a.send(C2S.UPDATE_SETTINGS, { settings: { mode: 'ffa' } });
  b.send(C2S.START_MATCH);
  assert.deepEqual(b.conn.errors.map((e) => e.code), [ERR.NOT_HOST]);
  a.send(C2S.START_MATCH);
  for (const c of h.clients) c.send(C2S.LOADED);
  h.run(1);
  assert.notEqual(a.match.matchId, firstMatchId);
  assert.equal(a.match.mode, 'ffa');
  assert.deepEqual(a.teamScores, [0, 0]);
  assert.ok(a.scores.every((r) => r.kills === 0 && r.score === 0), 'scores start from zero');
  assert.ok(a.self.alive && b.self.alive);
});

test('the host leaves mid-match: a new host, a bot fills the seat, the match never pauses', () => {
  // Eleven bots wanted, nine fit next to three humans: a leaving human is replaced.
  const h = createHarness({ humans: 3, bots: wanderBots(), settings: { botCount: 11 } });
  const [a, b, c] = h.clients;
  h.run(LIVE_AFTER);
  assert.equal(h.match.players.size, 12);
  assert.equal(b.room.players.filter((p) => p.isBot).length, 9);
  const tick = h.match.tick;
  const leaverId = a.id;
  h.manager.leave(a.conn);
  h.run(1);
  assert.equal(h.room.hostId, b.id);
  assert.equal(b.room.hostId, b.id);
  assert.ok(b.chat.some((m) => m.text === 'Alpha One left'));
  assert.ok(c.chat.some((m) => m.text === 'Bravo One is now the host'));
  assert.equal(h.match.tick - tick, 60, 'the match kept ticking');
  assert.equal(h.match.phase, PHASE.LIVE);
  assert.ok(!h.match.players.has(leaverId));
  assert.ok(!b.players.some((p) => p.id === leaverId), 'the body is gone from the snapshots');
  assert.equal(h.match.players.size, 12, 'a bot was back-filled into the running match');
  assert.equal(b.room.players.filter((p) => p.isBot).length, 10);
  assert.ok(b.players.length === 11, 'and it has a body');
  // The new host has the host powers.
  b.send(C2S.KICK, { id: c.id });
  assert.deepEqual(b.conn.errors, []);
  assert.equal(c.conn.roomCode, null);
});

test('everyone leaves mid-match: the room and its match are gone and nothing keeps ticking', () => {
  const h = createHarness({ humans: 2, bots: wanderBots(), settings: { botCount: 6 } });
  const [a, b] = h.clients;
  h.run(LIVE_AFTER + 1);
  const match = h.match;
  let disposed = 0;
  for (const p of match.players.values()) {
    if (!p.brain) continue;
    const dispose = p.brain.dispose;
    p.brain.dispose = () => {
      disposed++;
      dispose();
    };
  }
  const code = h.room.code;
  h.manager.leave(a.conn);
  h.manager.leave(b.conn);
  assert.equal(h.manager.size, 0);
  assert.equal(h.manager.get(code), null);
  assert.equal(match.ended, true);
  assert.equal(disposed, 6, 'every bot brain was disposed');
  const tick = match.tick;
  h.clock.t += 1000;
  h.manager.pump(h.clock.t);
  match.step(h.clock.t);
  assert.equal(match.tick, tick, 'a disposed match does not step');
  // The code is free: joining it again is "no such room".
  a.send(C2S.JOIN_ROOM, { code, name: 'Alpha One' });
  assert.deepEqual(a.conn.errors.map((e) => e.code), [ERR.ROOM_NOT_FOUND]);
});

test('rejoin: a player who left a running match can come back by code with a fresh body', () => {
  const h = createHarness({ humans: 3 });
  const [a, b, c] = h.clients;
  h.run(LIVE_AFTER);
  kill(h, c, b);
  h.run(0.2);
  const oldId = c.id;
  c.send(C2S.LEAVE_ROOM);
  h.run(1);
  assert.equal(c.conn.roomCode, null);
  c.order.length = 0;
  c.send(C2S.JOIN_ROOM, { code: h.room.code, name: 'Alpha Two' });
  c.send(C2S.LOADED);
  h.run(0.5);
  assert.equal(c.conn.roomCode, h.room.code);
  assert.notEqual(c.id, oldId, 'ids are not reused');
  assert.ok(c.order.includes(S2C.MATCH_START));
  assert.ok(c.self && c.self.alive && c.self.id === c.id);
  assert.deepEqual(c.match.teamScores, [1, 0], 'the team keeps the kill its former member scored');
  assert.ok(!a.scores.some((r) => r.id === oldId), 'the old scoreboard row is gone');
  assert.ok(a.scores.some((r) => r.id === c.id && r.kills === 0));
});

test('a match whose step keeps throwing is stopped; the room and the server survive', () => {
  const h = createHarness({ humans: 2 });
  const [a] = h.clients;
  h.run(1);
  const match = h.match;
  const errors = [];
  h.room.logError = (message) => errors.push(message);
  match.step = () => {
    throw new Error('boom');
  };
  for (let i = 0; i < 30; i++) {
    h.clock.t += TICK_MS;
    h.manager.pump(h.clock.t);
  }
  h.drain();
  assert.equal(errors.length, 1, 'one log line, not one per tick');
  assert.equal(h.room.phase, 'lobby');
  assert.equal(h.room.match, null);
  assert.equal(a.room.phase, 'lobby');
  assert.ok(a.chat.some((m) => /stopped by a server error/.test(m.text)));
  a.send(C2S.START_MATCH);
  assert.equal(h.room.phase, 'match', 'a new match can be started');
});
