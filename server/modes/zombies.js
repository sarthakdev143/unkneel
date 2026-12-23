// Graveyard (playbook M10/M12): the co-op mode — wave director, per-survivor
// ledgers, spawn legality, wave clears, wipe. AI lives in server/zombies.js;
// damage to survivors routes through combat applyDamage with cause 'zombie'.

import { TEAM, PHASE, ZONE, ZOMBIE_KIND, ZOMBIE_CAP, REVIVED_HEALTH, PERK_BIT, VENDING_CATALOG, VENDING_MACHINES, ZOMBIE_AMMO_DROP_TABLE } from '../../shared/constants.js';
import { WEAPONS, PRIMARY_IDS } from '../../shared/weapons.js';
import { createHorde, spawnActor, stepHorde, damageZombie, pushCue } from '../zombies.js';
import { applyDamage } from '../combat.js';
import { spawnPlayer, createEntity } from '../matchPlayers.js';
import { undownPlayerState } from '../../shared/playerState.js';
import { weaponTally } from '../matchStats.js';
import { WEAPON_IDS } from '../../shared/weapons.js';
import { clearPvsZombie } from '../pvs.js';
import { dropAmmo } from '../ammoDrops.js';

/** The per-survivor ledger every Graveyard surface reads (match-local, never by name). */
export function ensureSurvival(p) {
  if (!p.survival) {
    p.survival = {
      scrap: 0, perks: 0, kills: 0, headshots: 0, revives: 0, wavesCleared: 0,
      sidearmId: '', sidearmSave: null, gunBId: null, primaryBSave: null, hydraAmmo: null, witnessed: false,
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
    remaining: d.reserves + (d.pendingKinds?.length || 0) + (horde ? horde.activeCount : 0),
    nukeAt: d.nukeAt || 0,
    bossHp,
    bossMaxHp,
  };
}

/** Humans in this match (the wave-scaling party size, brief W-1). */
function humanCount(match) {
  let n = 0;
  for (const p of match.players.values()) if (!p.room.isBot) n++;
  return n;
}

/** Reserves for a wave at `humans` survivors: round((6 + 4w) x (0.55 + 0.45p)). Solo (p=1) is the unchanged base. */
export function waveReserves(wave, humans) {
  const p = Math.max(1, humans | 0);
  return Math.round((6 + 4 * wave) * (0.55 + 0.45 * p));
}

/** Ms between director spawns at `humans` survivors, floored at 250 ms. */
export function spawnIntervalMs(humans) {
  const p = Math.max(1, humans | 0);
  return Math.max(250, Math.round(400 / (0.55 + 0.45 * p)));
}

/** Boss HP multiplier at `humans` survivors (no general HP-by-party factor — brief W-1). */
export function bossHpMult(humans) {
  const p = Math.max(1, humans | 0);
  return 0.7 + 0.3 * p;
}

function openIntermission(match, wave) {
  const d = match.zombies;
  d.wave = wave;
  d.reserves = waveReserves(wave, humanCount(match));
  d.soloReviveUsed = false;
  d.spawned = 0;
  d.bossSpawned = false;
  d.intermissionOpen = true;
  d.intermissionUntil = match.time + 12000;
  d.stuckSince = 0;
  d.pendingGrave = null;
  d.pendingKinds = [];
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

/** Fallback ring: perimeter points inset 3 m from the map bounds, 2 m sampling (brief W-4). */
function perimeterPoints(match) {
  const b = match.mapDef.bounds;
  const pts = [];
  for (let v = b.min[2] + 3; v <= b.max[2] - 3; v += 2) pts.push([b.max[0] - 3, v], [b.min[0] + 3, v]);
  for (let v = b.min[0] + 3; v <= b.max[0] - 3; v += 2) pts.push([v, b.max[2] - 3], [v, b.min[2] + 3]);
  return pts;
}

function trySpawn(match) {
  const d = match.zombies;
  const horde = match.horde;
  const now = match.time;
  if ((d.pendingKinds?.length || 0) === 0 && d.reserves <= 0 || horde.activeCount >= ZOMBIE_CAP) return false;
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
      outer: for (const [x, z] of perimeterPoints(match)) {
        if (spotEligible(match, x, 0, z)) {
          pick = { x, y: 0, z, idx: -2 };
          break outer;
        }
      }
    }
    // After 5 s blocked: telegraph a grave at the farthest legal-distance candidate.
    if (!pick && now - d.stuckSince >= 5000 && !d.pendingGrave) {
      let best = null;
      let bestD = -1;
      for (const [x, z] of perimeterPoints(match)) {
        let minD = Infinity;
        for (const p of match.players.values()) {
          if (p.room.isBot || !p.hasEntity || !p.state.alive) continue;
          const dd = Math.hypot(x - p.state.x, z - p.state.z);
          if (dd < minD) minD = dd;
        }
        const node = horde.entry.grid.nodeAt(x, 0, z, 1.2, 4, true);
        if (minD >= 18 && minD > bestD && node >= 0) {
          const pos = [];
          horde.entry.grid.nodePos(node, pos);
          bestD = minD;
          best = { x, y: pos[1], z };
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
  const pending = (d.pendingKinds && d.pendingKinds.length) ? d.pendingKinds[0] : null;
  const isBoss = !pending && d.wave % 5 === 0 && !d.bossSpawned;
  if (pending) kind = pending.kind;
  else if (isBoss) kind = ZOMBIE_KIND.UNDERTAKER;
  else if (d.wave >= 5 && (d.spawned + 1) % 10 === 0) kind = ZOMBIE_KIND.SCREAMER;
  else if (d.wave >= 5 && (d.spawned + 1) % 8 === 0) kind = ZOMBIE_KIND.BLOATER;
  else kind = rollKind(match, d.wave);
  const a = spawnActor(match, kind, pick.x, pick.y, pick.z, d.wave);
  if (!a) return false;
  if (pending) {
    d.pendingKinds.shift();
    a.hp = Math.max(1, Math.round(a.maxHp * (pending.hpFrac ?? 1))); // the retired dead returns as itself
  }
  if (isBoss) {
    const mult = bossHpMult(humanCount(match));
    a.maxHp = Math.round(a.maxHp * mult);
    a.hp = Math.round(a.hp * mult);
    d.bossSpawned = true; // only a seated boss spends the wave's one
  }
  if (!pending) d.reserves--;
  d.spawned++;
  d.lastAnchor = pick.idx;
  d.stuckSince = 0;
  d.nextSpawnAt = now + spawnIntervalMs(humanCount(match));
  return true;
}

function settleNuke(match) {
  const d = match.zombies;
  const horde = match.horde;
  if (!d || !horde || !d.nukeAt || match.time < d.nukeAt) return;
  const buyerId = d.nukeBuyerId || 0;
  d.nukeAt = 0;
  horde.suppressCloud = true;
  horde.suppressCloudHold = true;
  horde.suppressScrap = true;
  horde.noCredit = true;
  horde.suppressCues = true;
  const targets = horde.actors.filter((a) => a.active && a.alive);
  for (const a of targets) damageZombie(match, a, buyerId, Math.max(9999, a.hp), ZONE.TORSO, 'zombie');
  horde.suppressCloud = false;
  horde.suppressCloudHold = false;
  horde.suppressScrap = false;
  horde.noCredit = false;
  horde.suppressCues = false;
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
      reserves: waveReserves(1, humanCount(match)), spawned: 0, nextSpawnAt: 0, stuckSince: 0, pendingGrave: null, pendingKinds: [], soloReviveUsed: false,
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
    if (s.gunBId) {
      p.state.weapons[1] = s.gunBId;
      if (s.primaryBSave) {
        p.state.ammo[1] = s.primaryBSave.ammo;
        p.state.reserve[1] = s.primaryBSave.reserve;
      }
    } else if (s.sidearmSave) {
      p.state.weapons[1] = s.sidearmSave.id;
      p.state.ammo[1] = s.sidearmSave.ammo;
      p.state.reserve[1] = s.sidearmSave.reserve;
    } else if (s.sidearmId) {
      p.state.weapons[1] = s.sidearmId;
    }
    if (s.hydraAmmo) {
      p.state.weapons[0] = 'hydra';
      p.state.ammo[0] = s.hydraAmmo.ammo;
      p.state.reserve[0] = s.hydraAmmo.reserve;
    }
    p.state.perks = s.perks || 0;
    if ((s.perks & PERK_BIT.TITAN_TONIC) !== 0) p.state.health = Math.max(p.state.health, 150);
    s.witnessed = true;
  },

  captureKit(p) {
    const s = p.survival;
    if (!s) return;
    if (p.state.weapons[0] === 'hydra') s.hydraAmmo = { ammo: p.state.ammo[0], reserve: p.state.reserve[0] };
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
    const d = match.zombies;
    if (d) d.totalKills++;
    const by = byId ? match.players.get(byId) : null;
    if (by && !by.room.isBot && !match.horde.noCredit) {
      const s = ensureSurvival(by);
      s.kills++;
      if (zone === ZONE.HEAD) s.headshots++;
      if (!match.horde.suppressScrap) s.scrap += zone === ZONE.HEAD ? 40 : 25;
      if (WEAPON_IDS.includes(cause)) {
        weaponTally(by, cause).kills++;
        by.killsBy[cause] = (by.killsBy[cause] || 0) + 1;
      }
    }
    // Graveyard drops (6.4a/6.12): the death rolls its kind's tier from the match
    // RNG — the Undertaker always. A nuke's settled kills roll nothing (`noCredit`):
    // the buyer is already paid, and eighteen boxes would be a second reward.
    if (match.ammoDrops && !match.horde.noCredit && !match.horde.suppressScrap) {
      const drop = ZOMBIE_AMMO_DROP_TABLE[a.kind];
      if (drop && (drop.chance >= 1 || match.random() < drop.chance)) dropAmmo(match, a, drop);
    }
    clearPvsZombie(match, a.id);
  },

  onActorRetired(match, a) {
    const d = match.zombies;
    // Exact re-queue (M15 review): the same kind at the same HP fraction comes back from
    // the pending list — never a fresh generic reserve that could roll a different kind.
    if (d) (d.pendingKinds ??= []).push({ kind: a.kind, hpFrac: a.maxHp > 0 ? a.hp / a.maxHp : 1 });
    clearPvsZombie(match, a.id);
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
    if (horde.pendingBlasts.length) {
      const blasts = horde.pendingBlasts;
      horde.pendingBlasts = [];
      for (const b of blasts) {
        for (const a of horde.actors) {
          if (!a.active || !a.alive) continue;
          const cx = a.x;
          const cy = a.y + a.height * 0.62;
          const cz = a.z;
          const dx = cx - b.x;
          const dy = cy - b.y;
          const dz = cz - b.z;
          const dist = Math.sqrt(dx * dx + dy * dy + dz * dz);
          if (dist > 5.5) continue;
          let open = 0;
          if (match.world.lineOfSight(b.x, b.y, b.z, a.x, a.y + 0.2, a.z)) open++;
          if (match.world.lineOfSight(b.x, b.y, b.z, cx, cy, cz)) open++;
          const falloff = Math.max(0, (260 - (200 * dist) / 5.5) * (open / 2));
          const amount = Math.round(falloff);
          if (amount > 0) damageZombie(match, a, b.by, amount, ZONE.TORSO, 'hydra');
        }
        const owner = match.players.get(b.by);
        if (owner && owner.hasEntity && owner.state.alive && !owner.state.downed) {
          const s = owner.state;
          const dist = Math.hypot(s.x - b.x, s.y + 1 - b.y, s.z - b.z);
          // The owner's own splash takes the same exposure test as the horde's (M15 review).
          let open = 0;
          if (match.world.lineOfSight(b.x, b.y, b.z, s.x, s.y + 0.2, s.z)) open++;
          if (match.world.lineOfSight(b.x, b.y, b.z, s.x, s.y + 1, s.z)) open++;
          if (dist <= 5.5 && open > 0) {
            const amount = Math.round(((260 - (200 * dist) / 5.5) * 0.5) * (open / 2));
            if (amount > 0) applyDamage(match, owner, owner.id, amount, 'hydra', ZONE.NONE, s.x, s.y + 1, s.z, b.x, b.y, b.z);
          }
        }
      }
    }
    for (const p of match.players.values()) if (p.hasEntity && !p.room.isBot) d.everHadBody = true;
    if (d.wiped) return;
    const now = match.time;
    // Wipe first (M15 review): nobody standing is terminal wherever it falls — never let a
    // wave-clear or an intermission return swallow the same tick's all-down.
    const checkWipe = () => {
      let standing = 0;
      for (const p of match.players.values()) {
        if (p.room.isBot || !p.hasEntity || !p.state.alive || p.state.downed) continue;
        standing++;
      }
      if (!d.everHadBody || standing > 0) return false;
      // Solo grace (brief W-3): the only human down (not dead) with this wave's self-revive
      // unspent is not a wipe yet — revive.js stands them back up at bleed-out.
      if (!d.soloReviveUsed && humanCount(match) === 1) {
        for (const p of match.players.values()) {
          if (!p.room.isBot && p.state.alive && p.state.downed) return false;
        }
      }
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
      return true;
    };
    if (checkWipe()) return;
    if (d.intermissionOpen) {
      if (now >= d.intermissionUntil && horde.entry.planner) d.intermissionOpen = false;
      return;
    }
    if (((d.pendingKinds?.length || 0) > 0 || d.reserves > 0) && horde.activeCount < ZOMBIE_CAP && now >= (d.nextSpawnAt || 0)) {
      if (!trySpawn(match)) d.nextSpawnAt = now + 250; // failed searches retry at 4 Hz, not every tick
    }
    if (d.reserves === 0 && (d.pendingKinds?.length || 0) === 0 && horde.activeCount === 0 && !(d.nukeAt && now < d.nukeAt)) {
      if (checkWipe()) return;
      waveClear(match);
      return;
    }
    checkWipe();
  },
};

/**
 * One vending purchase, server-authoritative (playbook M12). Validates state, the
 * machine/item pairing, range+floor+sight, ownership, busy hands and funds — in that
 * order — then deducts and grants atomically. An exact retry resends the cached result.
 * @returns {{matchId:number, requestId:number, code:string, granted:string, scrap:number}}
 */
export function buyVending(match, p, msg, conn) {
  const d = match.zombies;
  const base = { matchId: msg.matchId, requestId: msg.requestId };
  const ledgerOf = (pl) => (pl && pl.survival) || null;
  const fail = (code) => ({ ...base, code, granted: '', scrap: ledgerOf(p)?.scrap || 0 });
  const cache = conn._vendingCache;
  if (cache && cache.matchId === msg.matchId) {
    if (cache.requestId === msg.requestId && cache.machineId === msg.machineId && cache.itemId === msg.itemId) return cache.result;
    if (msg.requestId <= cache.requestId) return fail('stale');
  }
  const done = (result) => {
    conn._vendingCache = { matchId: msg.matchId, requestId: msg.requestId, machineId: msg.machineId, itemId: msg.itemId, result };
    return result;
  };
  if (msg.matchId !== match.matchId) return fail('stale');
  if (!p || !d || match.phase !== PHASE.LIVE) return done(fail('state'));
  const s = p.state;
  if (!p.hasEntity || !s.alive || s.downed) return done(fail('state'));
  const item = VENDING_CATALOG.find((i) => i.id === msg.itemId);
  const machine = VENDING_MACHINES.find((m) => m.id === msg.machineId);
  if (!item || !machine || item.machineId !== msg.machineId) return done(fail('invalid'));
  const [ax, ay, az] = machine.anchor;
  const dx = s.x - ax;
  const dy = s.y - ay;
  const dz = s.z - az;
  if (dx * dx + dy * dy + dz * dz > 10.24 || Math.abs(dy) > 1 ||
    (match.world && !match.world.lineOfSight(s.x, s.y + 1.62, s.z, ax, ay + 1.2, az))) return done(fail('range'));
  const ledger = ensureSurvival(p);
  if (item.bit && (ledger.perks & item.bit) !== 0) return done(fail('owned'));
  if (item.id === 'hydra' && s.weapons[0] === 'hydra') return done(fail('owned'));
  if (item.id === 'ammo' && s.reserve[0] >= WEAPONS[s.weapons[0]].reserve && s.reserve[1] >= WEAPONS[s.weapons[1]].reserve) return done(fail('owned'));
  if (item.id === 'tactical_nuke' && d.nukeAt) return done(fail('busy'));
  if (item.id === 'tactical_nuke' && match.horde.activeCount === 0) return done(fail('state'));
  const gunChange = item.id === 'overkill' || item.id === 'hydra' || item.id === 'mystery_crate';
  if (gunChange && (s.reloadPhase !== 0 || s.switchTimer > 0 || s.fireCooldown > 0 || s.cycleTimer > 0 || s.meleeTimer > 0 || s.cookTimer > 0)) return done(fail('busy'));
  let mysteryPool = null;
  let mysterySlot = 0;
  if (item.id === 'mystery_crate') {
    mysterySlot = (ledger.perks & PERK_BIT.OVERKILL) !== 0 ? 1 : 0;
    if (s.weapons[mysterySlot] === 'hydra') return done(fail('invalid'));
    mysteryPool = PRIMARY_IDS.filter((id) => id !== s.weapons[0] && id !== s.weapons[1]);
    if (!mysteryPool.length) return done(fail('owned'));
  }
  if (ledger.scrap < item.cost) return done(fail('funds'));
  ledger.scrap -= item.cost;
  // The crate's roll is drawn only once the purchase is paid for: a refused buy spends no RNG.
  const mysteryPick = mysteryPool ? mysteryPool[Math.floor(match.random() * mysteryPool.length)] : null;
  let granted = item.id;
  const kickHeld = (slot) => {
    if (s.slot === slot) {
      s.switchTimer = WEAPONS[s.weapons[slot]].drawTime;
      s.bloom = 0;
      s.burstShots = 0;
    }
  };
  if (item.bit) {
    ledger.perks |= item.bit;
    s.perks = ledger.perks;
    if (item.bit === PERK_BIT.TITAN_TONIC) s.health = Math.min(150, s.health + 50);
  }
  if (item.id === 'overkill') {
    ledger.sidearmSave = { id: s.weapons[1], ammo: s.ammo[1], reserve: s.reserve[1] };
    const gunB = ['vesper', 'kr7'].find((id) => id !== s.weapons[0] && id !== s.weapons[1]) || 'vesper';
    ledger.gunBId = gunB;
    s.weapons[1] = gunB;
    s.ammo[1] = WEAPONS[gunB].magSize;
    s.reserve[1] = WEAPONS[gunB].reserve;
    kickHeld(1);
    granted = gunB;
  } else if (item.id === 'hydra') {
    s.weapons[0] = 'hydra';
    s.ammo[0] = 1;
    s.reserve[0] = 4;
    ledger.hydraAmmo = { ammo: 1, reserve: 4 };
    kickHeld(0);
  } else if (item.id === 'ammo') {
    s.reserve[0] = WEAPONS[s.weapons[0]].reserve;
    s.reserve[1] = WEAPONS[s.weapons[1]].reserve;
    if (s.weapons[0] === 'hydra') ledger.hydraAmmo = { ammo: s.ammo[0], reserve: s.reserve[0] };
  } else if (item.id === 'mystery_crate') {
    s.weapons[mysterySlot] = mysteryPick;
    s.ammo[mysterySlot] = WEAPONS[mysteryPick].magSize;
    s.reserve[mysterySlot] = WEAPONS[mysteryPick].reserve;
    if (mysterySlot === 1) ledger.gunBId = mysteryPick;
    if (mysterySlot === 0) ledger.hydraAmmo = null; // slot 0 changed: the Hydra ledger no longer applies
    kickHeld(mysterySlot);
    granted = mysteryPick;
  } else if (item.id === 'tactical_nuke') {
    d.nukeAt = match.time + 3000;
    d.nukeBuyerId = p.id;
    pushCue(match.horde, 'nuke_siren', 0, p.id, 0, 0, 0, 0);
  }
  pushCue(match.horde, 'purchase', 0, p.id, ax, ay + 1.2, az, VENDING_CATALOG.indexOf(item));
  return done({ ...base, code: 'ok', granted, scrap: ledger.scrap });
}

