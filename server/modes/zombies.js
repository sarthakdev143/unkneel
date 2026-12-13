// Graveyard (playbook M10/M12): the co-op mode — wave director, per-survivor
// ledgers, spawn legality, wave clears, wipe. AI lives in server/zombies.js;
// damage to survivors routes through combat applyDamage with cause 'zombie'.

import { TEAM, PHASE, ZONE, ZOMBIE_KIND, ZOMBIE_CAP, REVIVED_HEALTH } from '../../shared/constants.js';
import { createHorde, spawnActor, stepHorde, damageZombie, pushCue } from '../zombies.js';
import { applyDamage } from '../combat.js';
import { spawnPlayer, createEntity } from '../matchPlayers.js';
import { undownPlayerState } from '../../shared/playerState.js';
import { weaponTally } from '../matchStats.js';
import { WEAPON_IDS } from '../../shared/weapons.js';
import { clearPvsZombie } from '../pvs.js';

/** The per-survivor ledger every Graveyard surface reads (match-local, never by name). */
export function ensureSurvival(p) {
  if (!p.survival) {
    p.survival = {
      scrap: 0, perks: 0, kills: 0, headshots: 0, revives: 0, wavesCleared: 0,
      sidearmId: '', stowed: null, hydraAmmo: null, witnessed: false,
    };
  }
  return p.survival;
}

export function survivorRow(p) {
  const s = ensureSurvival(p);
  return { id: p.id, perks: p.state.perks || 0, scrap: s.scrap, kills: s.kills, headshots: s.headshots, revives: s.revives };
}

export function waveInfoOf(match) {
  const d = match.zombies;
  if (!d) return null;
  const horde = match.horde;
  let bossHp = 0;
  let bossMaxHp = 0;
  if (horde) {
    for (const a of horde.actors) {
      if (a.active && a.alive && a.kind === ZOMBIE_KIND.UNDERTAKER) {
        bossHp = Math.max(0, Math.ceil(a.hp));
        bossMaxHp = a.maxHp;
        break;
      }
    }
  }
  return {
    wave: d.wave,
    intermissionMs: Math.max(0, Math.round(d.intermissionUntil - match.time)),
    remaining: d.reserves + (horde ? horde.activeCount : 0),
    nukeAt: d.nukeAt || 0,
    bossHp,
    bossMaxHp,
  };
}

function openIntermission(match, wave) {
  const d = match.zombies;
  d.wave = wave;
  d.reserves = 6 + 4 * wave;
  d.spawned = 0;
  d.bossSpawned = false;
  d.intermissionOpen = true;
  d.intermissionUntil = match.time + 12000;
  d.stuckSince = 0;
  d.pendingGrave = null;
}

function rollKind(match, wave) {
  const r = Math.floor(100 * match.random());
  if (r < 45) return ZOMBIE_KIND.SHAMBLER;
  if (r < 65) return wave >= 2 ? ZOMBIE_KIND.SPRINTER : ZOMBIE_KIND.SHAMBLER;
  if (r < 80) return wave >= 3 ? ZOMBIE_KIND.BLOATER : ZOMBIE_KIND.SHAMBLER;
  if (r < 90) return wave >= 4 ? ZOMBIE_KIND.PHANTOM : ZOMBIE_KIND.SHAMBLER;
  return wave >= 5 ? ZOMBIE_KIND.SCREAMER : ZOMBIE_KIND.SHAMBLER;
}

function spotEligible(match, x, y, z) {
  const horde = match.horde;
  if (horde.entry.grid.nodeAt(x, y, z, 1.2, 4, true) < 0) return false;
  for (const p of match.players.values()) {
    if (p.room.isBot || !p.hasEntity || !p.state.alive) continue;
    const s = p.state;
    const dx = x - s.x;
    const dy = y - s.y;
    const dz = z - s.z;
    const d2 = dx * dx + dy * dy + dz * dz;
    if (d2 < 324) return false; // < 18 m from a living survivor
    if (d2 <= 484 && match.world.lineOfSight(s.x, s.y + 1.62, s.z, x, y + 1.4, z)) return false; // within 22 m and seen
  }
  return true;
}

function shuffledIndices(match, n) {
  const idx = Array.from({ length: n }, (_, i) => i);
  for (let i = n - 1; i > 0; i--) {
    const j = Math.floor(match.random() * (i + 1));
    [idx[i], idx[j]] = [idx[j], idx[i]];
  }
  return idx;
}

function trySpawn(match) {
  const d = match.zombies;
  const horde = match.horde;
  const now = match.time;
  if (d.reserves <= 0 || horde.activeCount >= ZOMBIE_CAP) return false;
  const anchors = match.mapDef.spawns.bravo || [];
  if (!anchors.length) return false;
  const order = shuffledIndices(match, anchors.length);
  let pick = null;
  for (const i of order) {
    const a = anchors[i];
    if (i === d.lastAnchor && anchors.length > 1) continue;
    if (spotEligible(match, a.x, a.y, a.z)) {
      pick = { x: a.x, y: a.y, z: a.z, idx: i };
      break;
    }
  }
  if (!pick && anchors.length > 1) {
    for (const i of order) {
      const a = anchors[i];
      if (spotEligible(match, a.x, a.y, a.z)) {
        pick = { x: a.x, y: a.y, z: a.z, idx: i };
        break;
      }
    }
  }
  if (!pick) {
    if (d.stuckSince === 0) d.stuckSince = now;
    // After 2 s: walkable perimeter points at 2 m spacing.
    if (now - d.stuckSince >= 2000) {
      outer: for (let v = -29; v <= 29; v += 2) {
        for (const [x, z] of [[29, v], [-29, v], [v, 29], [v, -29]]) {
          if (spotEligible(match, x, 0, z)) {
            pick = { x, y: 0, z, idx: -2 };
            break outer;
          }
        }
      }
    }
    // After 5 s blocked: telegraph a grave at the farthest legal-distance candidate.
    if (!pick && now - d.stuckSince >= 5000 && !d.pendingGrave) {
      let best = null;
      let bestD = -1;
      for (let v = -29; v <= 29; v += 2) {
        for (const [x, z] of [[29, v], [-29, v], [v, 29], [v, -29]]) {
          let minD = Infinity;
          for (const p of match.players.values()) {
            if (p.room.isBot || !p.hasEntity || !p.state.alive) continue;
            const dd = Math.hypot(x - p.state.x, z - p.state.z);
            if (dd < minD) minD = dd;
          }
          if (minD >= 18 && minD > bestD && horde.entry.grid.nodeAt(x, 0, z, 1.2, 4, true) >= 0) {
            bestD = minD;
            best = { x, y: 0, z };
          }
        }
      }
      if (best) {
        d.pendingGrave = { ...best, at: now + 2000 };
        pushCue(horde, 'grave_warn', 0, 0, best.x, best.y + 0.2, best.z, 0);
        return false;
      }
    }
    if (!pick && d.pendingGrave && now >= d.pendingGrave.at) {
      const g = d.pendingGrave;
      d.pendingGrave = null;
      if (spotEligible(match, g.x, g.y, g.z)) pick = { x: g.x, y: g.y, z: g.z, idx: -3 };
    }
    if (!pick) return false;
  }
  let kind;
  if (d.wave % 5 === 0 && !d.bossSpawned) {
    kind = ZOMBIE_KIND.UNDERTAKER;
    d.bossSpawned = true;
  } else kind = rollKind(match, d.wave);
  const a = spawnActor(match, kind, pick.x, pick.y, pick.z, d.wave);
  if (!a) return false;
  d.reserves--;
  d.spawned++;
  d.lastAnchor = pick.idx;
  d.stuckSince = 0;
  d.nextSpawnAt = now + 400;
  return true;
}

export function settleNuke(match) {
  const d = match.zombies;
  const horde = match.horde;
  if (!d || !horde || !d.nukeAt || match.time < d.nukeAt) return;
  const buyerId = d.nukeBuyerId || 0;
  d.nukeAt = 0;
  horde.suppressCloud = true;
  horde.suppressScrap = true;
  const targets = horde.actors.filter((a) => a.active && a.alive);
  for (const a of targets) damageZombie(match, a, buyerId, Math.max(9999, a.hp), ZONE.TORSO, 'zombie');
  horde.suppressCloud = false;
  horde.suppressScrap = false;
  const buyer = buyerId ? match.players.get(buyerId) : null;
  if (buyer) ensureSurvival(buyer).scrap += 500;
  pushCue(horde, 'nuke', 0, buyerId, 0, 0, 0, targets.length);
  d.nukeBuyerId = 0;
}

function waveClear(match) {
  const d = match.zombies;
  const now = match.time;
  d.intermissionOpen = true; // pending seats join from here (createEntity's guard reads it)
  for (const p of match.players.values()) {
    if (p.room.isBot) continue;
    const s = ensureSurvival(p);
    if (s.witnessed) s.wavesCleared++;
    if (!p.hasEntity) {
      if (p.loaded) {
        p.eliminated = false;
        createEntity(match, p);
      }
      continue;
    }
    if (p.state.alive && p.state.downed) {
      // Auto-stand between waves: no reviver credit, no self-rise mid-wave semantics lost.
      undownPlayerState(p.state, REVIVED_HEALTH);
      p.bleedAt = 0;
      p.downBy = 0;
      p.reviveBy = 0;
      p.reviveMs = 0;
      p.reviveBlocked = false;
      p.revivedThisLife = false;
    } else if (!p.state.alive && p.eliminated) {
      p.eliminated = false;
      spawnPlayer(match, p);
    }
  }
  match.horde.clouds.length = 0;
  match.horde.rockets.length = 0;
  openIntermission(match, d.wave + 1);
  void now;
}

export const zombies = {
  id: 'zombies',
  hasTeams: true,
  revive: true,
  rounds: false,

  assignTeam(room, player) {
    void room;
    void player;
    return TEAM.ALPHA;
  },

  isEnemy(a, b) {
    return a.id !== b.id && a.team !== b.team;
  },

  spawnList(mapDef) {
    return mapDef.spawns.alpha;
  },

  scoreOf(player) {
    return player.survival?.kills || 0;
  },

  onLive(match) {
    match.liveStartedAt = match.time;
    match.matchEndsAt = 0;
    match.phaseEndsAt = 0;
    match.horde = createHorde(match);
    match.zombies = {
      wave: 1, started: true, wiped: false, everHadBody: false,
      intermissionOpen: true, intermissionUntil: match.time + 12000,
      reserves: 6 + 4, spawned: 0, nextSpawnAt: 0, stuckSince: 0, pendingGrave: null,
      lastAnchor: -1, bossSpawned: false, totalKills: 0, totalRevives: 0,
      nukeAt: 0, nukeBuyerId: 0,
    };
    for (const p of match.players.values()) {
      if (!p.room.isBot) ensureSurvival(p);
    }
  },

  armSpawn(p) {
    const s = ensureSurvival(p);
    if (!s.sidearmId) s.sidearmId = p.state.weapons[1];
    if (p.state.weapons.length > 1 && s.sidearmId) p.state.weapons[1] = s.sidearmId;
    p.state.perks = s.perks || 0;
    s.witnessed = true;
  },

  onRevive(match, reviver) {
    const d = match.zombies;
    if (d) d.totalRevives++;
    if (reviver && !reviver.room.isBot) ensureSurvival(reviver).revives++;
  },

  onDeath(match, killer, victim) {
    void killer;
    victim.eliminated = true;
  },

  onKill() {},

  onZombieKilled(match, a, byId, zone, cause) {
    void a;
    const d = match.zombies;
    if (d) d.totalKills++;
    const by = byId ? match.players.get(byId) : null;
    if (by && !by.room.isBot) {
      const s = ensureSurvival(by);
      s.kills++;
      if (zone === ZONE.HEAD) s.headshots++;
      if (!match.horde.suppressScrap) s.scrap += zone === ZONE.HEAD ? 40 : 25;
      if (WEAPON_IDS.includes(cause)) {
        weaponTally(by, cause).kills++;
        by.killsBy[cause] = (by.killsBy[cause] || 0) + 1;
      }
    }
    clearPvsZombie(match, a.id);
  },

  onActorRetired(match, a) {
    const d = match.zombies;
    if (d) d.reserves++;
    clearPvsZombie(match, a.id);
    void a;
  },

  getWinner(match) {
    const d = match.zombies;
    return {
      done: !!(d && d.wiped),
      reason: 'wipe',
      draw: false,
      winnerTeam: d && d.wiped ? TEAM.BRAVO : TEAM.NONE,
      winnerId: 0,
    };
  },

  step(match) {
    if (match.phase !== PHASE.LIVE) return;
    const d = match.zombies;
    const horde = match.horde;
    if (!d || !horde) return;
    // Drain cohort hits through the one damage door.
    if (horde.pendingHits.length) {
      const hits = horde.pendingHits;
      horde.pendingHits = [];
      for (const hit of hits) {
        const victim = match.players.get(hit.victimId);
        if (!victim || !victim.hasEntity || !victim.state.alive) continue;
        const s = victim.state;
        applyDamage(match, victim, 0, hit.amount, 'zombie', ZONE.TORSO, s.x, s.y + 1, s.z, hit.sx, hit.sy, hit.sz);
        if (hit.knock && s.alive && !s.downed) {
          s.vy = Math.max(s.vy, 4);
          s.onGround = false;
        }
      }
    }
    settleNuke(match);
    stepHorde(match);
    for (const p of match.players.values()) if (p.hasEntity && !p.room.isBot) d.everHadBody = true;
    if (d.wiped) return;
    const now = match.time;
    if (d.intermissionOpen) {
      if (now >= d.intermissionUntil && horde.entry.planner) d.intermissionOpen = false;
      return;
    }
    if (d.reserves > 0 && horde.activeCount < ZOMBIE_CAP && now >= (d.nextSpawnAt || 0)) {
      trySpawn(match);
    }
    if (d.reserves === 0 && horde.activeCount === 0 && !(d.nukeAt && now < d.nukeAt)) {
      waveClear(match);
      return;
    }
    // Wipe: nobody standing (all-down is terminal, solo included).
    let standing = 0;
    for (const p of match.players.values()) {
      if (p.room.isBot || !p.hasEntity || !p.state.alive || p.state.downed) continue;
      standing++;
    }
    if (d.everHadBody && standing === 0) {
      d.wiped = true;
      const rows = [];
      for (const p of match.players.values()) {
        if (p.room.isBot || !p.survival) continue;
        rows.push(survivorRow(p));
      }
      rows.sort((x, y) => x.id - y.id);
      match.zombieResult = {
        waveReached: d.wave,
        survivalMs: Math.max(0, Math.round(now - match.liveStartedAt)),
        eliminated: d.totalKills,
        revives: d.totalRevives,
        survivors: rows,
      };
    }
  },
};

