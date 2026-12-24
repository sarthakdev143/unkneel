// UNKNEEL shared constants. Imported by the server (Node) and the client
// (browser): no DOM, no three.js, no Node APIs in this file.
// Units everywhere: metres, seconds, radians (unless a name ends in _MS or _DEG).

/**
 * The game's name, as the wordmark's two halves (the second is the accent half). Every
 * user-facing occurrence comes from here (the page and manifest through server/static.js's
 * tokens), so a rename is this one edit. Formerly BREACHLINE.
 */
export const GAME_NAME_PARTS = Object.freeze(['UN', 'KNEEL']);
export const GAME_NAME = GAME_NAME_PARTS.join('');
export const GAME_VERSION = '1.0.0';
/**
 * Bumped whenever a wire layout or PLAYER_STATE_FIELDS changes; checked on `hello`.
 * 3: the knife (cmd slot 2, KNIFE_WIRE_INDEX in `players`, `meleeKind`, `kill` on the melee event).
 * 4: the melee press buffer (`meleeBuffer` at the end of `self`).
 * 5: stamina (stamina, staminaDelay, winded) replaces tacCharge in self, and airTime.
 * 6: accounts: hello.guest, welcome.accounts / guestToken, profile, progress, challenge, equip, saveLoadout, setReady, playAgain.
 * 7: lean (`lean` in self after crouchT; BUTTON.LEAN_LEFT / LEAN_RIGHT, BUTTON_MASK 65535; lean × 100 in each players row)
 * 8: Gun Game `rung` event (id, rung, up). The rung is not a player-state field.
 * 9: Kill Confirmed dog tags (`tag`, `tagtake`, `tagend`) and the live tags on `matchStart`.
 * 10: every bit of gameplay is free: no `lean` on roomState, no `access` in ProfileView, ReferralView is
 *     only { code, path }, AccountConfig lost ads / adsNeeded / referralBlock.
 * 11: the match flow: no `returnAt` on MatchResult; LobbyPlayer `onSummary` replaces `sittingOut` (nothing
 *     returns a room to its lobby or restarts it on a timer); `kicked` gained the reason `summary`; the new
 *     `backToRoom`; `playAgain` on a public summary moves only its sender.
 * 12: `holdRespawn`. 13: `idleWarning`.
 * 14: every MatchResult row (ResultRow) carries `shots` and `hits`, the server's count (the Debrief recap's accuracy).
 * 15: RISE: `downed` at the end of `self`, PFLAG.DOWNED, the `down`, `finish` and `rise` events, `rises` and
 *     `finishes` on every ResultRow, and `mode` on `quickPlay`.
 * 16: the match report: every ResultRow carries `damage`, `damageTaken`, `aliveMs`, RISE's `downs`, `drops` and
 *     `bleedOuts`, and `weapons` (per weapon used: kills, shots, hits, headshots, damage).
 * 17: the snapshot is a binary frame, a delta against the newest frame the recipient acknowledged; input
 *     carries that acknowledgement: [1, ack, cmd, ...] (CONTRACT 4.5).
 * 18: `spawnSwap`, the spawn swap window: a loadout change in the first SPAWN_SWAP_MS of a life applies at once (4.3).
 * 19: ammo drops from a kill (`ammo`, `ammotake`, `ammoend`) and the live boxes on `matchStart`.
 * 20: the killcam's `lag` at the end of `kill` and `down` (branch killcam).
 * 21: MOST WANTED: the `bounty` event (code 22) and `bounty` on MatchInfo (6.4 "Bounty").
 * 22: the Meridian .300 marksman rifle, a seventh primary: the guns keep their wire indices and the
 *     knife's moves to KNIFE_WIRE_INDEX 9, and the kill-cause table gains the Meridian as row 8
 *     (the knife, the frag, the fall and the world move down one).
 * 23: the medal catalogue (6.4 "Medals"): the `kill` event's MEDAL bits name the medals it won (the
 *     life streak rides on the event's `streak`), and every ResultRow carries the medals it won.
 * 24: the props that burn (6.4 "Destructible props"): the `propblown` event (code 23) names the prop and
 *     who blew it up, and a burnt-out prop's solid no longer stops a bullet.
 * 25: the Cinder-12, a semi-automatic 12 gauge and the eighth primary: the tenth gun. It is appended
 *     to the end of the weapon list, so no other weapon's wire index moves; the knife's moves to
 *     KNIFE_WIRE_INDEX 10, and the kill-cause table gains the Cinder-12 as row 9 (the knife, the frag,
 *     the fall and the world move down one).
 * 26: the Mantis .45 machine pistol, an eleventh gun and a second sidearm: the guns keep their wire
 *     indices, the knife's moves to KNIFE_WIRE_INDEX 11, the kill-cause table gains the Mantis as row 10
 *     (the knife, the frag, the fall and the world move down one), and the One in the Chamber mode (6.4)
 *     joins the mode union.
 * 27: every ResultRow carries Kill Confirmed's `confirms` and `denies`: the dog tags the player took and
 *     the ones they denied for a teammate. The board's C column read 0 against a real server, because the
 *     row never carried the numbers (the owner, 2026-12-08).
 * 28: a match is a series of rounds (6.8): a frame carries the round in play (0 in a mode that is not
 *     played in rounds), and the score a side holds is the rounds it has won - the score limit counts them.
 * 29: the economy (6.9): the `buy` client message (`{slot, id}`) and the `economy` server message (the
 *     credits, the loss streak, the kit and what was paid for each slot in the buy phase).
 * 31: the RISE machinery is gone (6.4): `PlayerState.downed` and PFLAG.DOWNED, the `down`, `finish` and
 *     `rise` events, the ResultRow's `downs`, `drops`, `finishes` and `rises`, the Kill Confirmed dog
 *     tags (the `tag`, `tagtake` and `tagend` events and the live tags on `matchStart`), `SCORE.CONFIRM`
 *     and `SCORE.DENY`, and POTM's `CLEANUP` and `RISE` are gone. A player who is hit hard is eliminated.
 * 32: MatchInfo.bomb (Demolition state every tick): the snapshot frame carries the bomb (state,
 *     carrier, position, plant/defuse progress kit-aware, endsAt) in Demolition and `bomb: null`
 *     elsewhere, so the HUD never infers progress from events (6.10).
 * 33: Stronghold is a rotating hardpoint (6.11): MatchInfo.site (the active hill, its next and
 *     when it rotates) in Stronghold and `site: null` elsewhere, and the `sitechange` event
 *     (code 32: the warning ten seconds out, and the switch itself).
 * 34: teammate revive (6.4 Revive, in Classic/Demolition/Stronghold): `PlayerState.downed` returns
 *     at the end of `self` (74 wire elements), PFLAG.DOWNED, and the `down` (33) and `revived`
 *     (34) events. Not the old RISE self-rise: only a teammate's channel stands a player up.
 * 35: the `economy` message gains `hasDefuseKit` (6.9): whether the defuse kit (6.10) was bought
 *     this buy phase, so the buy board's Utility row can read Carried.
 * 36: party squads (4.2): `quickPlay` / `playAgain` may carry an optional squad code so friends
 *     are seated together through Quick Play (the code never reaches a match snapshot).
 * 37: the contextual ping (4.2/4.5 `contextPing`): a team-only crosshair ping, server-clamped to
 *     80 m and relayed to the sender's team (the `ping` type is the hot RTT probe, hence the name).
 * 38: team voice chat (4.2 `voice`): WebRTC signalling frames relayed between room teammates
 *     (`offer` / `answer` / `ice` / `leave`); the media itself never crosses this server.
 * 39: revive state in snapshots (4.5 `SNAP_REVIVES`): each recipient's own team sees its downed
 *     players' bleed-out deadlines and channel progress; a downed player crawls (sim rev 9).
 * 40: Graveyard groundwork: `perks` joins PlayerState (75 wire elements) and snapshots gain
 *     the per-recipient zombies block (4.5 `SNAP_ZOMBIES`) plus Stronghold control moved
 *     from 39's layout byte (unchanged); the mode itself ships behind ENABLE_GRAVEYARD.
 * 41: Graveyard joins Quick Play (4.2 `quickPlay` mode `zombies` validates; a fifth pool) and
 *     the Home picker (HOME_MODES), still refused at room creation unless ENABLE_GRAVEYARD.
 * 42: the crouch-down discriminator (9.9 hitbox-sync): `crouchDown` joins PlayerState (76 wire
 *     elements) and PFLAG.CROUCH_DOWN (16384) — a crouch that began from a run: pressed with no move
 *     button held at a ground speed of at least CROUCH_SPEED, latched while crouchT > 0.
 * 43: absorbed hits (4.5 `hit` gains `absorbed`): a hit spawn protection absorbed whole is told to
 *     the shooter as an absorbed notice (dmg 0) instead of nothing; HIT_DEALT carries the flag.
 * 44: the `reload` event carries `shells` (4.5): how many shells a shell gun's reload will seat, so
 *     a remote client plays one insert cue per shell from the def's own timing.
 * 45: `roomState` gains `botsJoining` (4.5): the match's bots hold at spawn while their nav grid
 * warms up (critic 3.5); the flag rides the cold roomState, flipped off by one broadcast when ready.
 * 46: the `hit` event gains `nominal` (4.5): the damage before penetration (hitscan) or blast
 *     exposure (frag/prop) mitigation, so the shooter's hitmarker can say a hit was reduced
 *     (dealt below nominal) instead of reading like a clean hit; equal to `dmg` where no
 *     mitigation applies. HIT_DEALT carries it.
 */
export const PROTOCOL_VERSION = 46;
/**
 * Bumped whenever the BEHAVIOUR of the shared simulation changes without a
 * table changing (shared/sim, the det* trigonometry, ballistics, pose). It is
 * part of BUILD_ID, so a client still running older simulation code is told to
 * reload instead of mispredicting against the server.
 * 2: engine-independent trigonometry (detSinCos) on the whole simulation path.
 * 3: fall gravity × FALL_GRAVITY_MULT and the landing slow-down (CONTRACT 5.2 rules 7, 9).
 * 4: lean: blend, gates, head sweep (CONTRACT 5.2 rule 14), the leaned eye and hit zones
 * 6: the RISE kneel is gone: the sim holds no downed state (the pose's downed lean and the
 *    PFLAG.DOWNED bit are out), so a player who is hit hard is eliminated as in every other mode
 * 7: teammate revive: a downed player kneels (5.4 rule 2a: FIRE|ADS|RELOAD kept, CROUCH forced,
 *    sidearm forced), so the sim holds a downed state again, but only a teammate's channel clears it
 * 8: lean/fire tuning (owner 2026-11-21): LEAN_IN_TIME / LEAN_OUT_TIME slowed, a lean spread
 *    penalty in computeSpread (5.7), and recoilKick's horizontal jitter tightened to +-15% of
 *    the weapon pattern (ballistics behaviour, no table or wire change)
 * 9: a downed player crawls: movement buttons kept, speed clamped to DOWNED_SPEED, prone
 *    eye/hull/hitbox (shared/pose.js), no vault, mantle, sprint or jump while down
 */
export const SIM_REVISION = 9;

// ---------------------------------------------------------------- time ----
export const TICK_RATE = 60;
export const DT = 1 / TICK_RATE;
export const TICK_MS = 1000 / TICK_RATE;
export const SNAPSHOT_RATE = 30;
/** A snapshot is sent every SNAPSHOT_EVERY simulation ticks. */
export const SNAPSHOT_EVERY = TICK_RATE / SNAPSHOT_RATE;
/**
 * Remote entities are rendered at least this far in the past. The client
 * widens the delay with its measured downstream lag, up to INTERP_DELAY_MAX_MS
 * (CONTRACT 7.5), so interpolation always has two snapshots to work with.
 */
export const INTERP_DELAY_MS = 100;
export const INTERP_DELAY_MAX_MS = 250;
export const MAX_EXTRAPOLATE_MS = 100;
/** Lag compensation rewinds at most this far. */
export const LAG_COMP_MAX_MS = 300;
/** Length of the per-tick hitbox history kept by the server. */
export const HISTORY_MS = 1000;
export const PING_INTERVAL_MS = 1000;
/** Client fixed-step loop never runs more than this many steps in one frame. */
export const MAX_STEPS_PER_FRAME = 5;

// ------------------------------------------------------------ identity ----
export const MAX_PLAYERS = 12;
export const MAX_BOTS = 11;
export const TEAM = Object.freeze({ NONE: 0, ALPHA: 1, BRAVO: 2 });
export const TEAM_NAMES = Object.freeze(['', 'CROWN', 'UNBOWED']);
export const TEAM_KEYS = Object.freeze(['ffa', 'alpha', 'bravo']);
// The four match types (CONTRACT 6.4): Classic, Deathmatch, Demolition and Stronghold. The wire's
// ids are the ones the game has always used for the two that survive it (tdm, ffa); the two new ones
// carry their own (bomb, sitehold).
export const MODE = Object.freeze({ CLASSIC: 'tdm', DEATHMATCH: 'ffa', DEMOLITION: 'bomb', STRONGHOLD: 'sitehold', ZOMBIES: 'zombies' });
export const MODE_IDS = Object.freeze(['tdm', 'ffa', 'bomb', 'sitehold', 'zombies']);
export const ZOMBIE_KIND = Object.freeze({
  SHAMBLER: 'shambler', SPRINTER: 'sprinter', BLOATER: 'bloater',
  PHANTOM: 'phantom', SCREAMER: 'screamer', UNDERTAKER: 'undertaker',
});
export const ZOMBIE_KINDS = Object.freeze(Object.values(ZOMBIE_KIND));
export const ZOMBIE_CAP = 18;
export const ZOMBIE_CUES = Object.freeze([
  'sprinter_shriek', 'screamer_sonic', 'slam_warn', 'slam', 'cryo', 'hydra_hit',
  'nuke_siren', 'nuke', 'zkill', 'zhit', 'claw', 'purchase', 'grave_warn',
]);
export const PERK_BIT = Object.freeze({
  UV_LIGHT: 1, OVERKILL: 2, TITAN_TONIC: 4, OVERCLOCK: 8,
  PHANTOM_SODA: 16, HELLFIRE: 32, CRYO_SURGE: 64,
});
/** The vending catalogue (playbook M12): index is the purchase cue's `value`. */
export const VENDING_CATALOG = Object.freeze([
  Object.freeze({ id: 'uv_light', machineId: 'vending_utility', cost: 250, bit: 1 }),
  Object.freeze({ id: 'overkill', machineId: 'vending_arsenal', cost: 600, bit: 2 }),
  Object.freeze({ id: 'titan_tonic', machineId: 'vending_perks', cost: 400, bit: 4 }),
  Object.freeze({ id: 'overclock', machineId: 'vending_perks', cost: 650, bit: 8 }),
  Object.freeze({ id: 'phantom_soda', machineId: 'vending_perks', cost: 450, bit: 16 }),
  Object.freeze({ id: 'hellfire', machineId: 'vending_perks', cost: 750, bit: 32 }),
  Object.freeze({ id: 'cryo_surge', machineId: 'vending_perks', cost: 550, bit: 64 }),
  Object.freeze({ id: 'hydra', machineId: 'vending_arsenal', cost: 1000, bit: 0 }),
  Object.freeze({ id: 'ammo', machineId: 'vending_utility', cost: 150, bit: 0 }),
  Object.freeze({ id: 'mystery_crate', machineId: 'vending_arsenal', cost: 350, bit: 0 }),
  Object.freeze({ id: 'tactical_nuke', machineId: 'vending_nuke', cost: 2500, bit: 0 }),
]);

/** Vending machine interaction anchors `[x,y,z]` on the floor (the cabinet stands `offset` behind). */
export const VENDING_MACHINES = Object.freeze([
  Object.freeze({ id: 'vending_perks', anchor: Object.freeze([7.5, 0, 10.5]), offset: Object.freeze([0.8, 0]) }),
  Object.freeze({ id: 'vending_arsenal', anchor: Object.freeze([-7.5, 0, 19.5]), offset: Object.freeze([-0.8, 0]) }),
  Object.freeze({ id: 'vending_utility', anchor: Object.freeze([20, 0, 0]), offset: Object.freeze([0.8, 0]) }),
  Object.freeze({ id: 'vending_nuke', anchor: Object.freeze([0, 2, -24]), offset: Object.freeze([0, -0.8]) }),
]);
/**
 * The Quick Play pools (`quickPlay.mode`): one per mode (2026-12-06, Home's mode row). PLAY's is Classic
 * (also when no mode is sent, so an older client still lands in Classic).
 */
export const QUICK_PLAY_MODES = Object.freeze(['tdm', 'ffa', 'bomb', 'sitehold', 'zombies']);
export const MODE_NAMES = Object.freeze({ tdm: 'Classic', ffa: 'Deathmatch', bomb: 'Demolition', sitehold: 'Stronghold', zombies: 'Graveyard' });
/**
 * The sides a mode plays with: Classic 6v6, Demolition 5v5, Stronghold 5v5; Deathmatch has no sides
 * (twelve operators, one each) and its 0 says so.
 */
export const MODE_TEAM_SIZE = Object.freeze({ tdm: 6, ffa: 0, bomb: 5, sitehold: 5, zombies: 4 });

/**
 * How many players a mode's room seats: two sides of MODE_TEAM_SIZE, or the whole lobby for the
 * mode with no sides (Deathmatch, twelve operators).
 * @param {string} mode
 * @returns {number}
 */
export function maxPlayersFor(mode) {
  if (mode === MODE.ZOMBIES) return 4;
  const size = MODE_TEAM_SIZE[mode] ?? 0;
  return size ? size * 2 : MAX_PLAYERS;
}

/** Classic, Demolition, Stronghold and Graveyard share a side. Deathmatch does not. @param {string} mode */
export function isTeamMode(mode) {
  return mode === MODE.CLASSIC || mode === MODE.DEMOLITION || mode === MODE.STRONGHOLD || mode === MODE.ZOMBIES;
}

/**
 * Which of a map's Demolition sites a round is assigned (6.10, Tier 2.1): the assignment rotates
 * in round pairs — rounds 1-2 site 0, 3-4 site 1, then around — so over a four-round cycle each
 * side attacks (and defends) both sites, never camping one all match. Derived from the round
 * alone: the server plants only there and every client reads the same site from the same round,
 * with no wire change. A map with fewer than two sites assigns its only one.
 * @param {number} round the round in play (1-based)
 * @param {number} siteCount how many sites the map authors
 * @returns {number} the assigned site's index
 */
export function demolitionSiteIndex(round, siteCount) {
  if (!siteCount || siteCount < 2) return 0;
  const r = Math.max(1, round || 1);
  return Math.floor((r - 1) / 2) % siteCount;
}

/**
 * The site a Demolition round is assigned to (6.10): `mapDef.sites[demolitionSiteIndex(round)]`,
 * or null when the map authors no site.
 * @param {any} mapDef @param {number} round
 * @returns {any} the assigned site rect, or null
 */
export function demolitionSite(mapDef, round) {
  const sites = mapDef && mapDef.sites;
  if (!sites || sites.length === 0) return null;
  return sites[demolitionSiteIndex(round, sites.length)] || sites[0];
}
export const BOT_DIFFICULTIES = Object.freeze(['recruit', 'regular', 'veteran']);
export const NAME_MIN = 2;
export const NAME_MAX = 16;
export const CHAT_MAX = 120;
export const ROOM_CODE_LENGTH = 5;
/** No I, L, O, 0, 1: codes survive being read out loud. */
export const ROOM_CODE_ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';

// --------------------------------------------------------------- input ----
/** InputCmd.buttons bit values. */
export const BUTTON = Object.freeze({
  FORWARD: 1,
  BACK: 2,
  LEFT: 4,
  RIGHT: 8,
  JUMP: 16,
  CROUCH: 32,
  SPRINT: 64,
  FIRE: 128,
  ADS: 256,
  RELOAD: 512,
  MELEE: 1024,
  LETHAL: 2048,
  TACTICAL: 4096,
  TAC_SPRINT: 8192, // tactical sprint: set by the client on a second sprint press (CONTRACT 5.2 rule 2)
  LEAN_LEFT: 16384, // peek & fire (CONTRACT 5.2 rule 14)
  LEAN_RIGHT: 32768,
});
export const BUTTON_MASK = 65535;
/** Both lean bits: either one held blocks sprint the way ADS does (CONTRACT 5.2 rules 2, 14). */
export const LEAN_BUTTONS = BUTTON.LEAN_LEFT | BUTTON.LEAN_RIGHT;
export const PITCH_LIMIT = (89 * Math.PI) / 180;
/** Angles in an InputCmd are rounded to this many decimals BEFORE prediction. */
export const ANGLE_DECIMALS = 5;
/**
 * Server-side input queue policy (CONTRACT 6.3 step 3). The cap is a memory/flood bound only:
 * planTick caps every tick's take by CMD_CATCHUP_PER_TICK and step credit (earned at
 * CMD_CREDIT_PER_TICK), so the cap never raises the step rate. It must outlast the worst
 * documented stall whole: the public link stalls 1.3-2.6 s (78-156 cmds at 60 Hz) and a busy
 * server loop 1.7 s, so design for 3 s = 180 and keep a second of burst behind it: 240. A cmd
 * dropped here is one the client predicted and the server never simulated; the ack jumps past
 * it, so its reload/switch/cook timer runs short and its press edges are lost (reconcile
 * cannot replay it).
 */
export const CMD_QUEUE_MAX = 240;
export const CMD_CATCHUP_PER_TICK = 3;
/**
 * Ticks the server WAITS for a late cmd (stepping nothing) before it starts
 * coasting the body with server-only idle movement steps.
 */
export const CMD_STARVE_GRACE_TICKS = 6;
/**
 * A stall the player's stall budget can pay for is waited out this long (300 ms):
 * the public link (a laptop on Wi-Fi behind a tunnel) stalls for 150-730 ms about
 * once a minute, and a coasted step is one the client never predicted (a snap
 * back). The budget holds the ticks beyond CMD_STARVE_GRACE_TICKS once and
 * refills over CMD_STALL_REFILL_TICKS, so a lag switch is forgiven once, not
 * again and again.
 */
export const CMD_STALL_GRACE_TICKS = 18;
/** Ticks for an empty stall budget to refill (10 s). */
export const CMD_STALL_REFILL_TICKS = 600;
/** Simulation steps a player earns per server tick (5% headroom absorbs clock drift). */
export const CMD_CREDIT_PER_TICK = 1.05;
/** Largest burst of banked steps in steady play (covers a 130 ms client hitch). */
export const CMD_CREDIT_MAX = 8;
/**
 * A stall the stall budget paid for (CMD_STALL_GRACE_TICKS) banks further, up to
 * this (30: a stall grace is 18 cmds, a few ticks catch up 30 at CMD_CATCHUP_PER_TICK),
 * while it lasts and while its cmds are caught up, so they are caught up at once
 * (CMD_CATCHUP_PER_TICK a tick) instead of draining at the 5% headroom for seconds.
 * A client that never stalls can still only ever be CMD_CREDIT_MAX steps ahead.
 */
export const CMD_CREDIT_STALL_MAX = 30;
export const MAX_CMDS_PER_MESSAGE = 8;
/** InputCmd.seq is a positive int32. */
export const MAX_SEQ = 0x7fffffff;
/**
 * Largest frame a client may send; `new WebSocketServer({ maxPayload })`. 8192, not the old
 * 4096, so a WebRTC offer (an SDP with its candidates) fits one `voice` frame (4.1, 4.2).
 */
export const MAX_CLIENT_FRAME_BYTES = 8192;
/** Team voice (4.2 `voice`): the signalling kinds a client may send. */
export const VOICE_KINDS = Object.freeze(['offer', 'answer', 'ice', 'leave']);
/**
 * The voice mesh cap: at most this many humans of one team (team 0 in Deathmatch) mesh
 * peer-to-peer (6 humans = 15 links). Past it, voice is refused with "too many speakers".
 */
export const VOICE_PEER_CAP = 6;
/** Largest `voice` data payload (its JSON), server-validated in server/validate.js. */
export const VOICE_DATA_MAX_BYTES = 8192;
/** WebSocket close codes used by the game. */
export const WS_CLOSE = Object.freeze({ NORMAL: 1000, VERSION: 4001, ABUSE: 4008, SHUTDOWN: 4009 });
/** Server liveness / RTT probe: a protocol-level ws ping every interval; this many misses = dead. */
export const WS_PING_INTERVAL_MS = 2000;
export const WS_PING_MISSES = 5;

// ------------------------------------------------------------ movement ----
export const MOVE = Object.freeze({
  HULL_HALF: 0.35, // half of the 0.7 m square footprint
  HULL_STAND: 1.8,
  HULL_CROUCH: 1.2,
  EYE_STAND: 1.62,
  EYE_CROUCH: 1.05,
  CROUCH_TIME: 0.16, // seconds for crouchT to travel 0..1
  WALK_SPEED: 4.6,
  SPRINT_SPEED: 6.9,
  CROUCH_SPEED: 2.4,
  BACK_MULT: 0.85, // backpedal speed factor
  STRAFE_MULT: 0.92,
  ACCEL_GROUND: 40, // m/s^2: full walk speed in ~0.12 s
  DECEL_GROUND: 46, // m/s^2: stop in ~0.10 s
  ACCEL_AIR: 6, // ~15% of ground accel
  GRAVITY: 20,
  JUMP_VELOCITY: 6.6,
  TERMINAL_VELOCITY: 45,
  STEP_UP: 0.45,
  SLIDE_TIME: 0.9, // 54 ticks: a long, committed slide (~6 m)
  SLIDE_SPEED: 9.0,
  SLIDE_END_SPEED: 4.4,
  SLIDE_COOLDOWN: 0.8,
  SLIDE_MIN_SPEED: 5.0, // must be sprinting at least this fast to start a slide (every weapon's sprint qualifies)
  FALL_SAFE: 5, // metres fallen without damage
  FALL_LETHAL: 14,
  STRIDE_WALK: 1.55, // metres between footsteps
  STRIDE_SPRINT: 2.05,
  STRIDE_CROUCH: 1.25,
  // landSpeed at or above this is a "hard" landing (heavier FX; isHardLanding in ballistics.js):
  // a walk-off of about 2 m under the fall gravity, as 9 m/s was before FALL_GRAVITY_MULT.
  HARD_LANDING_SPEED: 10.3,
  // Weight (CONTRACT 5.2 rules 7, 9): a falling player (vy < 0 before the tick's gravity) falls
  // under GRAVITY × FALL_GRAVITY_MULT, so the rise and the apex are unchanged; a landing after more
  // than LAND_SLOW_AIRTIME in the air keeps LAND_SPEED_MULT of its horizontal speed, once.
  FALL_GRAVITY_MULT: 1.3,
  LAND_SPEED_MULT: 0.82,
  // Seconds. Steps and drops within STEP_UP never leave the ground (the snap), and every drop past it
  // (10+ ticks) or jump (19+) is airborne longer than this, so in play every landing is slowed; the
  // gate guards odd cases (a ramp crested faster than the snap, a head bump). Under 10 ticks it changes
  // nothing; near 0.2 s it would exempt every walk-off up to about 0.6 m.
  LAND_SLOW_AIRTIME: 0.15,
  // Tactical sprint: a TAC_SPRINT press on a sprint starts one, held it goes on (CONTRACT 5.2 rule 2).
  // The fastest weapon (P9, mobility 1.08) runs 8.94 m/s: never faster than a slide.
  TAC_SPRINT_MULT: 1.2,
  TAC_SPRINT_OUT_MULT: 1.6, // the weapon comes up this much slower than after a sprint
  // Stamina (CONTRACT 5.2 rule 13): one pool, 0..1 (full = 1), that sprinting drains and jumps,
  // mantles and slide starts spend. It refills after a pause; spent to 0 the player is winded and
  // cannot sprint (or tactical sprint) until STAMINA_RESUME is back.
  STAMINA_SPRINT_TIME: 8, // seconds of plain sprint from full to empty
  STAMINA_TAC_DRAIN: 3, // a tactical sprint drains this many times as fast
  STAMINA_TAC_MIN: 0.25, // needed to start a tactical sprint
  // A tactical sprint that takes the pool down to here ends: the player sprints on at plain speed
  // (1 s of it, from here to 0). From full it lasts (1 - 0.125) / (3 / 8) = 2.33 s.
  STAMINA_TAC_END: 0.125,
  STAMINA_JUMP: 0.1,
  STAMINA_MANTLE: 0.08, // instead of the jump's cost
  STAMINA_SLIDE: 0.06, // at the slide start
  STAMINA_DELAY: 0.9, // seconds after the last spend before the refill starts
  STAMINA_REST_TIME: 4.5, // seconds from empty to full standing (at most 1 m/s) or crouched
  STAMINA_WALK_TIME: 6.5, // seconds from empty to full on the move
  STAMINA_RESUME: 0.3, // a winded player sprints again from here
  // Lean (CONTRACT 5.2 rule 14): the eye moves LEAN_DIST along the right vector of yaw and LEAN_DROP
  // down, scaled by leanAmount(lean), and the camera rolls LEAN_ROLL_DEG into it. In from the centre
  // in LEAN_IN_TIME, back in LEAN_OUT_TIME. A head box of half LEAN_HEAD_HALF swept along the path
  // clamps it at walls.
  LEAN_DIST: 0.38,
  LEAN_DROP: 0.04,
  LEAN_ROLL_DEG: 11,
  LEAN_IN_TIME: 0.24,
  LEAN_OUT_TIME: 0.2,
  LEAN_SPEED_MULT: 0.85, // the wish speed on a ground tick with a lean direction held
  LEAN_HEAD_HALF: 0.15,
  // Mantle: JUMP + FORWARD at a ledge climbs onto it (CONTRACT 5.2 rule 12).
  MANTLE_MIN: 0.5, // lowest ledge above the feet a grounded mantle takes (below it: step-up or a jump)
  MANTLE_MAX: 1.6, // highest ledge above the feet, from the ground
  MANTLE_MAX_AIR: 1.0, // highest ledge above the feet, in the air (JUMP held)
  MANTLE_TOP: 1.55, // highest ledge top (world y): low cover at ground level, never container tops or roofs
  MANTLE_PROBE: 0.3, // the ledge's face must be within this of the hull front
  MANTLE_REACH: 0.85, // hull centre moves this far forward onto the ledge
  // Duration: the rise takes MANTLE_TIME + MANTLE_TIME_PER_M per metre, then the move onto the ledge
  // MANTLE_FORWARD_TIME. Chosen so the climb is never faster than a jump going up (6.6 m/s at most)
  // or a slide going across (9 m/s): 1.0 m takes 0.5 s, chest-high 1.5 m 0.6 s.
  MANTLE_TIME: 0.1,
  MANTLE_TIME_PER_M: 0.2,
  MANTLE_FORWARD_TIME: 0.2,
  MANTLE_EXIT_SPEED: 2.5, // forward speed on the ledge when FORWARD is still held
  MANTLE_MIN_AIR: 0.1, // in the air a ledge this little above the feet is caught (more if the jump still rises past it)
  MANTLE_AIR_VY: 3, // in the air the hands catch a ledge only below this upward speed (near the top of a jump)...
  MANTLE_CATCH_VY: 8, // ...and above this downward speed (a fall faster than this is a fall)
  MANTLE_PROBE_H: 0.02, // feet clearance above the ledge top, and thickness of the probe that finds it
  MANTLE_AIR_MARGIN: 0.05, // an air mantle needs the ledge this far above where a rising jump carries the feet anyway
  MANTLE_TOP_SLACK: 0.002, // the probe reports a ledge top a skin (1 mm) above its surface: MANTLE_TOP allows this much
});

// -------------------------------------------------------------- health ----
export const HEALTH_MAX = 100;
export const REGEN_DELAY = 5;
export const REGEN_RATE = 25;
export const RESPAWN_DELAY = 4;
/** Seconds after a death past which a held respawn (a dead player on the loadout board, `holdRespawn`) is not held. */
export const RESPAWN_HOLD_MAX = 10;
export const SPAWN_PROTECTION = 1.5;
/**
 * The spawn swap window (CONTRACT 4.2 `setLoadout`, 4.3 `spawnSwap`): for this many ms after a spawn, a loadout
 * change re-equips the living player where it stands. Closed early, for good, by its first shot, throw or knife,
 * or by damage taken or dealt.
 */
export const SPAWN_SWAP_MS = 5000;
/**
 * Teammate revive (CONTRACT 6.4 Revive, PROTOCOL 34; Classic/Demolition/Stronghold only):
 * a lethal body/limb/blast hit drops the victim instead of eliminating them.
 *   DOWNED_HEALTH   health on the knees: damage past it, or any headshot, finishes
 *   DOWNED_BLEED_MS on the knees this long, the player bleeds out (the dropper is credited)
 *   REVIVE_MS       the teammate channel: same team, this long within REVIVE_RADIUS_M on the same floor
 *   REVIVE_RADIUS_M metres (ground plane, same floor) a channel runs within
 *   REVIVED_HEALTH  health after a revive, with no spawn protection and once per life
 */
export const DOWNED_HEALTH = 30;
export const DOWNED_BLEED_MS = 15000;
export const DOWNED_SPEED = 1.2;
export const DOWNED_EYE = 0.55;
export const DOWNED_HULL = 0.72;
export const REVIVE_MS = 3500;
export const REVIVE_RADIUS_M = 2;
export const REVIVED_HEALTH = 40;
export const CORPSE_LINGER = 10;
export const KILL_PLANE_MARGIN = 6; // below bounds.min.y - this => death by 'world'

/**
 * The contextual ping (4.5 `contextPing`, 9.13): the server clamps the point to this far from the
 * pinger and inside the map bounds, calls it `enemy` when an enemy body stands within
 * PING_ENEMY_M of it, and relays it to the pinger's team only.
 */
export const PING_MAX_M = 80;
export const PING_ENEMY_M = 3;
export const PING_LIFE_S = 6;
export const PING_MINIMAP_S = 4;
export const PING_LINE_S = 3;

// ------------------------------------------------------------- scoring ----
export const SCORE = Object.freeze({ KILL: 100, HEADSHOT: 25, ASSIST: 50, BOUNTY: 150 });
export const ASSIST_MIN_DAMAGE = 30;
export const ASSIST_WINDOW = 8;
// Medals (CONTRACT 6.4 Medals, 13.6): decided by the server from the facts of each kill (shared/medals.js).
/** Each kill within this many seconds of the killer's previous kill extends its multi-kill chain. */
export const MULTIKILL_WINDOW = 4;
/** POINT BLANK: a gun kill closer than this, metres. */
export const POINT_BLANK_DISTANCE = 3;
/** LONGSHOT: a gun kill farther than this, metres, or than the gun's rangeNear x LONGSHOT_RANGE_MUL if that is nearer. */
export const LONGSHOT_DISTANCE = 40;
export const LONGSHOT_RANGE_MUL = 1.5;
/** QUICK DRAW: a gun kill within this many seconds of a chosen weapon switch finishing its draw. */
export const QUICK_DRAW_WINDOW = 1;
/** REVENGE: killing your last killer within this many seconds of the death it dealt you (while it still stings). */
export const REVENGE_WINDOW = 20;
/** SAVIOR: the victim damaged one of the killer's teammates within this many seconds. */
export const SAVIOR_WINDOW = 2;
/** BLINDSIDE: the cosine between the victim's horizontal look and the way to its killer is below this (the killer more than 135° off its view: cos 135°). */
export const BLINDSIDE_FACING = -0.7071;
/** NO-SCOPE: a sniper kill with the sights raised less than this far (PlayerState.adsProgress). */
export const NO_SCOPE_ADS = 0.5;
/** COMEBACK: the first kill after this many deaths in a row. */
export const COMEBACK_DEATHS = 4;
/** BUZZER BEATER: a kill in the last this many seconds of a timed match. */
export const BUZZER_BEATER_WINDOW = 5;
/** SHUTDOWN: ending a victim's life streak of at least this many kills. */
export const SHUTDOWN_STREAK = 5;
/** What a medal of each tier is worth to the progression (shared/medals.js medalXp); the accounts owner decides whether to pay it. */
export const MEDAL_XP = Object.freeze({ common: 5, skill: 15, rare: 40 });
export const SWEEP_EVERY_KILLS = 3;
export const SWEEP_DURATION = 15;
export const MINIMAP_FIRE_PING = 2;
/**
 * Play of the Match (CONTRACT 7.5 "Play of the Match"): the points every client gives the match's moments, from the
 * same kill stream, so every client picks the same one (here, in BUILD_ID's hash: two builds that play together score
 * alike; REVISION is bumped when the scoring code changes without a number here). A moment is one player's chain of
 * takedowns (a kill), each within MULTIKILL_WINDOW s of the one before and CHAIN_SPAN s of the first.
 *   TAKEDOWN  each enemy taken down in the chain
 *   DOUBLE, TRIPLE, QUAD, FIVE  the multi-takedown bonus by the chain's count; MORE for each one past five
 *   HEADSHOT, LONGSHOT (LONGSHOT_DISTANCE m and over), KNIFE  for each takedown so made
 *   BOUNTY    MOST WANTED's bounty ended in the chain (its `bounty` event, when it exists)
 *   CLUTCH    a kill made with CLUTCH_HP health or less (kill.killerHp), once a chain
 *   DECIDER   the kill that won the match on its score limit (MatchResult.reason 'score')
 *   REVENGE   for each kill with the REVENGE medal
 */
export const POTM = Object.freeze({
  REVISION: 2, CHAIN_SPAN: 5, TAKEDOWN: 100, DOUBLE: 150, TRIPLE: 400, QUAD: 700, FIVE: 1000, MORE: 300,
  HEADSHOT: 40, LONGSHOT: 120, KNIFE: 80, BOUNTY: 300, CLUTCH_HP: 25, CLUTCH: 150, DECIDER: 250, REVENGE: 50,
});

/**
 * MOST WANTED (CONTRACT 6.4 "Bounty"): a life streak of STREAK kills marks a player (one at a time); its
 * enemies' minimaps ping it every PING_EVERY seconds. Ending it pays SCORE.BOUNTY (and XP, 6.7).
 */
export const BOUNTY = Object.freeze({ STREAK: 5, PING_EVERY: 4 });

/** Medal bit flags carried in `kill` events. */
export const MEDAL = Object.freeze({
  FIRST_BLOOD: 1,
  HEADSHOT: 2,
  DOUBLE_KILL: 4,
  TRIPLE_KILL: 8,
  LONGSHOT: 16,
  REVENGE: 32,
  QUAD_KILL: 64,
  MASSACRE: 128,
  POINT_BLANK: 256,
  QUICK_DRAW: 512,
  BOOM: 1024,
  SAVIOR: 2048,
  BLINDSIDE: 4096,
  NO_SCOPE: 8192,
  HUMILIATION: 16384,
  COMEBACK: 32768,
  BUZZER_BEATER: 65536,
  SHUTDOWN: 262144,
});
/**
 * Medal catalogue in display priority order: the rare tier, then skill, then common, each by rarity.
 * `tier` decides the stamp, the sound and the announcer (rare: big stamp, powerful stinger, voiced
 * when `voice`); `voice` names the medals the announcer speaks.
 */
export const MEDALS = Object.freeze([
  Object.freeze({ id: 'massacre', bit: 128, name: 'MASSACRE', tier: 'rare', voice: true }),
  Object.freeze({ id: 'quad_kill', bit: 64, name: 'QUAD KILL', tier: 'rare', voice: true }),
  Object.freeze({ id: 'shutdown', bit: 262144, name: 'SHUTDOWN', tier: 'rare', voice: true }),
  Object.freeze({ id: 'triple_kill', bit: 8, name: 'TRIPLE KILL', tier: 'rare', voice: true }),
  Object.freeze({ id: 'double_kill', bit: 4, name: 'DOUBLE KILL', tier: 'rare', voice: false }),
  Object.freeze({ id: 'buzzer_beater', bit: 65536, name: 'BUZZER BEATER', tier: 'skill', voice: false }),
  Object.freeze({ id: 'no_scope', bit: 8192, name: 'NO-SCOPE', tier: 'skill', voice: false }),
  Object.freeze({ id: 'savior', bit: 2048, name: 'SAVIOR', tier: 'skill', voice: false }),
  Object.freeze({ id: 'comeback', bit: 32768, name: 'COMEBACK', tier: 'skill', voice: false }),
  Object.freeze({ id: 'humiliation', bit: 16384, name: 'HUMILIATION', tier: 'skill', voice: false }),
  Object.freeze({ id: 'blindside', bit: 4096, name: 'BLINDSIDE', tier: 'skill', voice: false }),
  Object.freeze({ id: 'revenge', bit: 32, name: 'REVENGE', tier: 'skill', voice: false }),
  Object.freeze({ id: 'first_blood', bit: 1, name: 'FIRST BLOOD', tier: 'skill', voice: true }),
  Object.freeze({ id: 'quick_draw', bit: 512, name: 'QUICK DRAW', tier: 'common', voice: false }),
  Object.freeze({ id: 'boom', bit: 1024, name: 'BOOM', tier: 'common', voice: false }),
  Object.freeze({ id: 'longshot', bit: 16, name: 'LONGSHOT', tier: 'common', voice: false }),
  Object.freeze({ id: 'point_blank', bit: 256, name: 'POINT BLANK', tier: 'common', voice: false }),
  Object.freeze({ id: 'headshot', bit: 2, name: 'HEADSHOT', tier: 'common', voice: false }),
]);
/**
 * The life streak ladder: a named callout at every step from 2 kills in one life to 10, then every
 * 5th kill; past the last step every 5th kill repeats it (shared/medals.js streakStep). Not medal
 * bits: the `kill` event's `streak` names the step. Steps 2-4 are skill, 5 and up rare (voiced).
 */
export const STREAKS = Object.freeze([
  Object.freeze({ id: 'streak_2', streak: 2, name: 'BACK TO BACK', tier: 'skill', voice: false }),
  Object.freeze({ id: 'streak_3', streak: 3, name: 'ON A ROLL', tier: 'skill', voice: false }),
  Object.freeze({ id: 'streak_4', streak: 4, name: 'HEATING UP', tier: 'skill', voice: false }),
  Object.freeze({ id: 'streak_5', streak: 5, name: 'UNSTOPPABLE', tier: 'rare', voice: true }),
  Object.freeze({ id: 'streak_6', streak: 6, name: 'DOMINATING', tier: 'rare', voice: true }),
  Object.freeze({ id: 'streak_7', streak: 7, name: 'RELENTLESS', tier: 'rare', voice: true }),
  Object.freeze({ id: 'streak_8', streak: 8, name: 'UNKNEELABLE', tier: 'rare', voice: true }),
  Object.freeze({ id: 'streak_9', streak: 9, name: 'UNTOUCHABLE', tier: 'rare', voice: true }),
  Object.freeze({ id: 'streak_10', streak: 10, name: 'LEGENDARY', tier: 'rare', voice: true }),
  Object.freeze({ id: 'streak_15', streak: 15, name: 'GODLIKE', tier: 'rare', voice: true }),
  Object.freeze({ id: 'streak_20', streak: 20, name: 'IMMORTAL', tier: 'rare', voice: true }),
  Object.freeze({ id: 'streak_25', streak: 25, name: 'MYTHIC', tier: 'rare', voice: true }),
]);

/** @param {number} bits @returns {string[]} medal ids set in `bits`, display order */
export function medalIds(bits) {
  const out = [];
  for (const m of MEDALS) if (bits & m.bit) out.push(m.id);
  return out;
}

// --------------------------------------------------------------- match ----
export const PHASE = Object.freeze({ LOADING: 0, PREROUND: 1, LIVE: 2, POST: 3 });
export const PHASE_NAMES = Object.freeze(['loading', 'preround', 'live', 'post']);
/** Max time the server waits in LOADING for humans to report `loaded`. */
export const LOAD_WAIT_MS = 10000;
/**
 * The pre-round of a match with people in it: the kit is chosen here (the L key opens the board, and
 * a change re-equips the player in place), so it is long enough to choose it in. A fresh Quick Play
 * room with one human in it still goes straight in (QUICK_PREROUND_MS, server/matchFlow.js): the
 * load-to-gameplay time is measured there.
 */
export const PREROUND_MS = 10000;
/**
 * A round's clock (1:30), in the modes played in rounds (6.8). A match is a series of rounds: this is
 * how long one of them is fought. The break between two rounds is the pre-round (PREROUND_MS).
 */
export const ROUND_MS = 90000;
/**
 * A player left on a finished public match's summary this long without a request is sent back
 * Home (`kicked` reason `summary`). Nothing else moves a player off the summary.
 */
export const SUMMARY_IDLE_MS = 600000;

/** Announcement codes carried by `announce` events. */
export const ANNOUNCE = Object.freeze({
  MATCH_LIVE: 1,
  ONE_MINUTE: 2,
  LEAD_TAKEN: 3, // team/id took the lead
  LEAD_LOST: 4,
  NEAR_VICTORY: 5, // team/id is within 10% of the score limit
  TIED: 6,
  ROUND_WON: 7, // the round that just ended: the team (or the player) that took it, 0 = a drawn round
});

// ------------------------------------------------------------- hitting ----
export const ZONE = Object.freeze({ HEAD: 0, TORSO: 1, LIMB: 2, NONE: 3 });
export const ZONE_NAMES = Object.freeze(['head', 'torso', 'limb', 'none']);
/** What a bullet / melee swing ended on. */
export const HIT_KIND = Object.freeze({ NONE: 0, WORLD: 1, PLAYER: 2 });
export const MAX_PENETRATIONS = 3;
/** Geometric path longer than this through one solid is never penetrated. */
export const MAX_PEN_PATH = 0.3;
/** Damage multiplier left after spending ALL of a weapon's penetration power. */
export const PEN_MIN_DAMAGE_MUL = 0.4;

/**
 * Hit zone layout, all relative to the feet position. Zones are vertical
 * cylinders (legs, torso) plus a head sphere; they do NOT rotate with yaw.
 * Values for crouchT = 0 (standing) and crouchT = 1 (crouched / sliding);
 * interpolate linearly by crouchT.
 */
export const HITBOX = Object.freeze({
  LEGS_RADIUS: 0.24,
  TORSO_RADIUS: 0.3,
  HEAD_RADIUS: 0.16,
  STAND: Object.freeze({ legsTop: 0.95, torsoTop: 1.5, headY: 1.64 }),
  CROUCH: Object.freeze({ legsTop: 0.5, torsoTop: 0.9, headY: 1.04 }),
});

// --------------------------------------------------------- world flags ----
/** Solid.flags bit values. */
export const SOLID = Object.freeze({
  NO_RENDER: 1, // environment does not draw it (invisible barrier / prop collision / ramp steps)
  PLAYER_PASS: 2, // movement ignores it
  BULLET_PASS: 4, // bullets, line-of-sight, AO and audio occlusion rays ignore it
  PROP: 8, // generated from a prop instance by MapBuilder.finish()
  STEP: 16, // stair / ramp step
  NO_DECAL: 32, // its faces are not the visible surface: fx spawns debris but never a bullet-hole decal on it
  CLIP: 64, // player clip: only movement (players, bots) collides with it
  HOLLOW: 128, // burnt out: the solid no longer stops a bullet (it still stops a player, and the eye)
});
/** Ray masks for CollisionWorld queries: a solid is skipped if (solid.flags & mask) != 0. */
export const RAY = Object.freeze({
  BULLET: SOLID.BULLET_PASS, // vision, explosions, the melee's reach
  SHOT: SOLID.BULLET_PASS | SOLID.HOLLOW, // a bullet: it goes through a burnt-out prop, never through a wall
  PLAYER: SOLID.PLAYER_PASS, // movement of players and bots (player clips included)
  OBJECT: SOLID.PLAYER_PASS | SOLID.CLIP, // grenades, shell casings, bodies, camera collision
  ALL: 0, // hit everything
});

// ------------------------------------------------------ destructible props ----
/**
 * What a prop that goes up does to what is near it (CONTRACT 6.4 "Destructible props"): the blast of
 * a burnt-out car. The radii are metres, the damages hit points. Every prop scales this by its own
 * `blast` (a car is a car, an oil drum is an oil drum).
 */
export const PROP_BLAST = Object.freeze({
  radius: 4.0,
  innerRadius: 1.0,
  maxDamage: 55,
  minDamage: 8,
});
/**
 * How much of a bullet's damage a prop takes: a KR-7 round (30) takes 12 off a car, so a sedan (70)
 * takes six rounds and a shotgun blast one.
 */
export const PROP_DAMAGE_SCALE = 0.4;

/** PublicPlayerState.flags bit values. */
export const PFLAG = Object.freeze({
  ALIVE: 1,
  CROUCHED: 2,
  SPRINTING: 4,
  SLIDING: 8,
  ADS: 16, // adsProgress > 0.5
  RELOADING: 32,
  FIRING: 64, // fired within the last 150 ms
  ON_GROUND: 128,
  SPAWN_PROT: 256,
  SWITCHING: 512,
  EQUIP: 1024, // cooking or winding up a grenade
  MELEE: 2048, // knife swing in progress
  STAB: 4096, // ... and it is a stab (meleeKind STAB): others can show the stab from its first tick
  DOWNED: 8192, // teammate revive (6.4): on the knees with the sidearm (PlayerState.downed)
  CROUCH_DOWN: 16384, // a crouch begun from a run (PlayerState.crouchDown; 9.9 hitbox-sync)
});
export const FIRING_FLAG_MS = 150;

/** PlayerState.reloadPhase values. */
export const RELOAD = Object.freeze({ NONE: 0, MAG: 1, SHELL_START: 2, SHELL_LOOP: 3, SHELL_END: 4 });
/** PlayerState.equipPhase values. */
export const EQUIP_PHASE = Object.freeze({ NONE: 0, COOK: 1, WINDUP: 2, RECOVER: 3 });
/** PlayerState.equipKind values. */
export const EQUIP_KIND = Object.freeze({ NONE: 0, LETHAL: 1, TACTICAL: 2 });
/**
 * PlayerState.slot of the knife, the third weapon. Slots 0 and 1 index the
 * two gun arrays (`weapons`, `ammo`, `reserve`); the knife has no entry there.
 */
export const KNIFE_SLOT = 2;
/**
 * PlayerState.meleeKind values: which attack the running melee is. QUICK is
 * the V melee from any weapon; SLASH (fire) and STAB (ADS) need the knife out.
 */
export const MELEE_KIND = Object.freeze({ QUICK: 0, SLASH: 1, STAB: 2 });
/** SimOut.footstepKind values. */
export const STEP_KIND = Object.freeze({ WALK: 0, SPRINT: 1, CROUCH: 2 });
export const STEP_KIND_NAMES = Object.freeze(['walk', 'sprint', 'crouch']);

/**
 * Seconds a trigger press is remembered when the weapon cannot fire yet (any
 * fire mode). The countdown is frozen during sprint-out and the shotgun's
 * SHELL_END phase, so those delays always end in the shot (CONTRACT 5.3).
 */
export const FIRE_BUFFER = 0.1;
/**
 * Seconds, on the fire clock (fireCooldown): an empty magazine with FIRE held reloads by itself
 * once min(fireInterval, AUTO_RELOAD_WAIT) has passed since its last round (CONTRACT 5.3 rule 6):
 * an automatic on the tick its next round would have fired, a slow gun after 0.2 s.
 */
export const AUTO_RELOAD_WAIT = 0.2;

// ------------------------------------------------------------ equipment ---
/** Seconds between a throw command and the projectile leaving the hand. */
export const THROW_WINDUP = 0.18;
/** Seconds after release before the weapon can fire again. */
export const THROW_RECOVER = 0.38;
/** Collision radius of a thrown grenade. */
export const PROJECTILE_RADIUS = 0.06;
/** Fraction of the tangential speed a grenade keeps through a bounce. */
export const PROJECTILE_BOUNCE_FRICTION = 0.8;
/** Impact speed (m/s) above which a bounce is reported (sound / dust). */
export const PROJECTILE_BOUNCE_MIN_SPEED = 1.5;
/** Speed (m/s) under which a grenade on a floor stops bouncing and rolls. */
export const PROJECTILE_REST_SPEED = 0.9;
/**
 * A smoke cloud hides whatever lies behind a sight line that passes within
 * this fraction of its current radius (the wispy rim hides nothing).
 */
export const SMOKE_BLOCK_FRACTION = 0.85;

// ------------------------------------------------------------ rendering ---
/**
 * Team kit colours for 3D models (sRGB 0xRRGGBB), shared by the third-person
 * soldier and the first-person sleeves / gloves so both agree. BRAVO's fabric
 * is ALPHA's through the scan soldier's desert shift (its luminance as tan,
 * scanMaterial.js DESERT): the uniform the third person shows BRAVO in.
 */
export const TEAM_KIT = Object.freeze({
  0: Object.freeze({ fabric: 0x6b6a58, gear: 0x4a4a40, glove: 0x2b2b28, armband: 0x9aa1a7 }),
  1: Object.freeze({ fabric: 0x6f6a45, gear: 0x8a7a55, glove: 0x3a3426, armband: 0xb7a66a }),
  2: Object.freeze({ fabric: 0x776b58, gear: 0x4a5058, glove: 0x1f2328, armband: 0x6f86a8 }),
});
/** three.js renderOrder of every transparent layer, so three owners never fight over sorting. */
export const RENDER_ORDER = Object.freeze({
  STATIC_DECAL: 1, // environment decals from MapDef.decals
  FX_DECAL: 2, // bullet holes, scorch marks
  WATER: 3,
  PARTICLES: 10, // particles and tracers
  SMOKE: 11,
  NAME_TAG: 20,
  VIEW_FLASH: 30, // first-person muzzle flash (in viewScene)
});
/** Metres a decal floats off its surface (both also use polygonOffset(-1, -1), depthWrite false). */
export const DECAL_OFFSET = Object.freeze({ STATIC: 0.005, FX: 0.01 });

// ---------------------------------------------------------- map limits ----
export const MAP_MAX_LIGHTS = 16;
export const MAP_ACTIVE_LIGHTS = 6;
export const MIN_TEAM_SPAWNS = 8;
export const MIN_FFA_SPAWNS = 16;

/** Static decal kinds a map may place (environment owner draws them). */
export const DECAL_KINDS = Object.freeze([
  'oil_stain', // dark irregular blotch, ground
  'crack', // branching crack lines, ground or wall
  'tyre_marks', // twin skid marks, ground; long axis = size[0]
  'road_line', // solid painted line filling the rect; colour from `color`
  'road_dash', // dashed painted line along size[0]
  'arrow', // painted direction arrow pointing along local +X
  'hazard_stripes', // yellow/black diagonal stripes filling the rect
  'stencil_text', // sprayed stencil lettering, uses `text`
  'water_stain', // vertical streaks, walls
  'grime', // soft dark gradient where walls meet ground
  'rust_streak', // orange-brown vertical streak, walls
  'scorch', // radial soot mark
  'manhole', // round iron cover, ground
  'drain', // rectangular grate, ground
  'sand_drift', // pale sand accumulation, ground
  'poster', // weathered paper poster with fictional lettering, uses `text`
  'graffiti', // abstract spray scribble (no real-world symbols), walls
  'patch', // rectangular repair patch of different-toned material
  'puddle', // glossy dark water film, ground
  // Photo decals (CONTRACT 9.7): CC0 ambientCG photos, not painted (client/src/world/decalPhotos.js).
  'photo_streaks', // rain and moss streaks hanging from a wall's top edge, walls; wide (2:1)
  'photo_streak', // one leak streak down from a hole or a pipe, walls; tall (1:4)
  'photo_patch', // a patch of different, worn asphalt, ground
  'photo_line', // a worn white road line, ground; repeats along size[0]
  'photo_dash', // the same line dashed (1.5 m on, 1.5 m off) along size[0]
]);

// ------------------------------------------------------ room settings -----
export const SCORE_LIMITS = Object.freeze({
  // Kills (Classic): a side's kills are its score, and the limit ends the match.
  tdm: Object.freeze([25, 50, 75, 100]),
  // Kills (Deathmatch): the leader's kills are the score.
  ffa: Object.freeze([15, 25, 35, 50]),
  // Rounds won (Demolition, 6.10): `ceil(rounds / 2)` of the room's rounds - 3 of 5 rounds, 6 of 11.
  bomb: Object.freeze([3, 6]),
  // Hold points (Stronghold, 6.11): a point a second of holding the active hill.
  sitehold: Object.freeze([60, 120, 180]),
  zombies: Object.freeze([0]),
});
export const DEFAULT_SCORE_LIMIT = Object.freeze({ tdm: 50, ffa: 25, bomb: 3, sitehold: 120, zombies: 0 });
/**
 * The modes played in rounds (6.8): a match in them is a series of rounds, and the score limit
 * counts the rounds won. Demolition alone: the other three are continuous (6.8).
 */
export const ROUND_MODES = Object.freeze(['bomb']);
/**
 * The number of rounds a Demolition match is played over: 5 or 11, the room's setting.
 */
export const DEMOLITION_ROUNDS = Object.freeze([5, 11]);
/** The rounds a Demolition match has when the room says nothing. */
export const DEFAULT_DEMOLITION_ROUNDS = 5;
/**
 * The match's own clock, per mode, in minutes. Demolition's is the long one: eleven rounds of ninety
 * seconds and the breaks between them are longer than a single match's time limit.
 */
export const DEFAULT_TIME_LIMIT_BY_MODE = Object.freeze({ tdm: 10, ffa: 10, bomb: 20, sitehold: 10, zombies: 0 });
/** Is this mode played in rounds? @param {string} mode */
export const isRoundMode = (mode) => ROUND_MODES.includes(mode);

/** Ammo drops from a kill (Classic, Deathmatch, Stronghold, and Graveyard's zombie deaths). Server-owned; the sim does not see them. */
export const AMMO_DROP_RADIUS = 1.2;
export const AMMO_DROP_LIFE_MS = 30000;
/** A flat can resting on the floor: this far above the surface its centre sits. */
export const AMMO_DROP_LIFT = 0.12;
/** Boxes kept at once; the oldest goes when another would be over it. */
export const AMMO_DROP_CAP = 16;
/**
 * Graveyard zombie deaths (6.4a/6.12): the chance a kind leaves a box, and what the box pays —
 * `mags` magazines of reserve, or `full` (the whole way to the pickup ceiling, twice spawn
 * reserve). Server-only, rolled from `match.random()`; the wire carries no tier.
 */
export const ZOMBIE_AMMO_DROP_TABLE = Object.freeze({
  [ZOMBIE_KIND.SHAMBLER]: Object.freeze({ chance: 0.1, mags: 1, full: false }),
  [ZOMBIE_KIND.SPRINTER]: Object.freeze({ chance: 0.15, mags: 1, full: false }),
  [ZOMBIE_KIND.BLOATER]: Object.freeze({ chance: 0.35, mags: 2, full: false }),
  [ZOMBIE_KIND.PHANTOM]: Object.freeze({ chance: 0.3, mags: 2, full: false }),
  [ZOMBIE_KIND.SCREAMER]: Object.freeze({ chance: 0.5, mags: 2, full: false }),
  [ZOMBIE_KIND.UNDERTAKER]: Object.freeze({ chance: 1, mags: 0, full: true }),
});

/** The bomb (Demolition, 6.10). The plant and the defuse run on their own: no key, no button. */
export const PLANT_MS = 4000;
export const DEFUSE_MS = 7000;
/** The defuse with a bought defuse kit (Demolition, 6.9/6.10): the kit's whole point. */
export const DEFUSE_KIT_MS = 3500;
/** The bomb's own clock, from the plant to the detonation. */
export const BOMB_TIMER_MS = 40000;
/** How far the detonation reaches, and what it takes of a body inside it. */
export const BOMB_BLAST_RADIUS = 9;
export const BOMB_BLAST_DAMAGE = 180;
/** How close an attacker has to be to take the bomb off the ground. */
export const BOMB_PICKUP_RADIUS = 1.2;
/** How close a defender has to be to the planted bomb to defuse it. */
export const DEFUSE_RADIUS = 2;
/** Stronghold (6.11): a side that holds the active hill scores a point this often. */
export const HOLD_POINT_MS = 1000;
/** Stronghold (6.11): how long each hill is the active one before it relocates (the COD Hardpoint minute). */
export const HARDPOINT_MS = 60000;
/** Stronghold (6.11): the next hill is announced this long before the switch; the old hill scores until the switch. */
export const HARDPOINT_WARN_MS = 10000;
/** A bot not in a fight walks to a tag inside this many metres. */
export const TAG_SEEK = 15;
/** Minutes. */
export const TIME_LIMITS = Object.freeze([5, 10, 15, 20]);
export const DEFAULT_TIME_LIMIT = 10;
export const DEFAULT_BOT_COUNT = 5;
export const DEFAULT_BOT_DIFFICULTY = 'regular';

/** Error codes carried by the `error` message. */
export const ERR = Object.freeze({
  VERSION: 'VERSION',
  BAD_MESSAGE: 'BAD_MESSAGE',
  RATE_LIMIT: 'RATE_LIMIT',
  NAME_INVALID: 'NAME_INVALID',
  NOT_IN_ROOM: 'NOT_IN_ROOM',
  ALREADY_IN_ROOM: 'ALREADY_IN_ROOM',
  ROOM_NOT_FOUND: 'ROOM_NOT_FOUND',
  ROOM_FULL: 'ROOM_FULL',
  NOT_HOST: 'NOT_HOST',
  BAD_SETTINGS: 'BAD_SETTINGS',
  MAP_UNAVAILABLE: 'MAP_UNAVAILABLE',
  NOT_ALLOWED: 'NOT_ALLOWED',
  SERVER_FULL: 'SERVER_FULL',
  SAVE_DOWN: 'SAVE_DOWN',
});
