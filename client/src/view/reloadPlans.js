// First-person magazine reloads, one plan per gun (CONTRACT 9.8): every gun
// reloads the way that gun works. A plan is a set of tracks in seconds from
// the start of the reload, each keyed to the sim's insert time A
// (`reloadAmmoAt`, `reloadEmptyAmmoAt` on empty) and D = T - A, so the
// magazine seats on the tick the rounds go in. `beats` are the moments a
// sound belongs to, each read off the track key it names, never a second
// copy of the number (audio/mix.js keeps its own copy; a test holds them
// together). The hand-fed weapons (shells, the revolver) are in
// reloadsHand.js.

import { EASE } from './mathx.js';
import { LOCK_BACK } from './tuning.js';

/**
 * Seconds a dropped magazine falls before it is hidden (the P9's: it is out of the frame by then).
 * The fresh one is shown only after it, so one magazine is drawn at a time (CONTRACT 9.8 budget).
 */
export const MAG_FALL = 0.27;

/** Which builder reloads a gun: by id, else by its reload style. */
const KIND_BY_ID = Object.freeze({ kr7: 'rifle', warden: 'marksman', meridian: 'marksman', vesper: 'smg', longbow: 'bolt', bulwark: 'box', p9: 'pistol' });
const KIND_BY_STYLE = Object.freeze({ mag_rifle: 'rifle', mag_smg: 'smg', mag_bolt: 'bolt', belt_box: 'box', mag_pistol: 'pistol', launcher: 'launcher' });

/**
 * @param {import('../../../shared/types.js').WeaponDef} def
 * @returns {'rifle'|'marksman'|'smg'|'bolt'|'box'|'pistol'|'launcher'}
 */
export function reloadKind(def) {
  return KIND_BY_ID[def.id] || KIND_BY_STYLE[def.reloadStyle] || 'rifle';
}

/** The plan every builder starts from: timings, flags, empty tracks, no beats. */
function basePlan(def, empty, kind) {
  const T = empty ? def.reloadEmptyTime : def.reloadTime;
  const A = empty ? def.reloadEmptyAmmoAt : def.reloadAmmoAt;
  return {
    T,
    A,
    D: T - A,
    kind,
    pistol: kind === 'pistol',
    box: kind === 'box',
    boltGun: kind === 'bolt',
    empty,
    /** Where the magazine goes to be swapped, just under the frame (camera space). */
    away: null,
    /** [from, to] seconds: a small dip before the gun comes up into the reload pose (null: none). */
    antic: null,
    /** Seconds: the magazine is let go and falls free out of the well until `fallEnd` (-1: it is pulled out by hand). */
    fall: -1,
    fallEnd: -1,
    /** Metres out along `drop`, tilt in degrees, 0..1 toward `away`. */
    mag: null,
    magHidden: null,
    /** A heavy gun sags at the muzzle while only the firing hand holds it: [from, to] seconds. */
    sag: null,
    /** Support hand rows `[t0, t1, target, ease, arcX, arcY, arcZ]` (choreo.js kit.seq); `right`: the firing hand's. */
    hand: null,
    right: null,
    /** 0..1 of the bolt's / slide's travel, of the manual bolt's lift, of the LMG feed cover's opening. */
    bolt: null,
    lift: null,
    cover: null,
    /** 0..1 into the reload pose; the bolt-gun cant; 0..1 into the pistol's rack pose (tuning `rack`). */
    gunW: null,
    rackW: null,
    boltW: null,
    /** The LMG's feed-cover slap (seconds, -1: none). */
    slap: -1,
    /** Scale of the gun's jolt when the bolt or slide goes home. */
    homeKick: 1,
    /** [from, to] seconds: the gun's jerk as the magazine leaves. */
    strip: [0.24 * A, 0.42 * A],
    /** [from, to] seconds: the hand tugs the seated magazine to check the latch, and the gun dips with it (null: none). */
    tugTest: null,
    /** Scale of the gun's thump as the fresh magazine seats at A. */
    seatKick: 1,
    /** 0..1 of the firing thumb's press (magazine release, slide stop); null: none. */
    thumb: null,
    /** @type {Array<{id: string, t: number}>} */
    beats: [],
  };
}

/** The last 0 m key of the magazine before it moves out: when it leaves the well. */
function magLeaves(mag) {
  for (let i = 1; i < mag.length; i++) if (mag[i][1] > 0) return mag[i - 1][0];
  return 0;
}

function beat(p, id, t) {
  p.beats.push({ id, t });
}

/** Sort the beats by time (stable, so beats on the same moment keep the order they were written in). */
function sortBeats(p) {
  p.beats.sort((a, b) => a.t - b.t);
}

/** The last key of a track: when it comes to rest (the bolt home, the handle turned down). */
function settles(track) {
  return track[track.length - 1][0];
}

/** The first key of a track at `v`: e.g. when the bolt is fully back. */
function reaches(track, v) {
  for (const k of track) if (k[1] === v) return k[0];
  throw new Error(`the track never reaches ${v}`);
}

/** When the hand's row to `target` gets there. */
function arrives(rows, target) {
  for (const r of rows) if (r[2] === target) return r[1];
  throw new Error(`no row goes to ${target}`);
}

// ------------------------------------------------------------------------------------

/** The strip accent follows the gun's own magazine: from just before it leaves to as it clears. */
function stripAt(p) {
  const out = magLeaves(p.mag);
  p.strip = [out - 0.01 * p.A, out + 0.17 * p.A];
}

/**
 * A rifle magazine out of the well, down to the pouch, a fresh one back up, lined up under the
 * well by `lineUp` (fraction of A) and pushed home at A. Keys: [leave, clear, pouch, pouchEnd, lineUp].
 */
function rifleMag(p, k, pullLen) {
  const A = p.A;
  p.mag = [
    [0, 0, 0, 0, EASE.LIN],
    [k[0] * A, 0, 0, 0, EASE.LIN],
    [k[1] * A, pullLen, 10, 0, EASE.IN],
    [k[2] * A, pullLen, 22, 1, EASE.IO],
    [k[3] * A, pullLen, 16, 1, EASE.LIN],
    [k[4] * A, pullLen * 0.92, 8, 0, EASE.IO],
    [(k[4] + 0.04) * A, pullLen * 0.85, 0, 0, EASE.IO],
    [A, 0, 0, 0, EASE.SNAP],
  ];
  p.magHidden = [(k[2] - 0.02) * A, (k[3] + 0.03) * A];
}

/**
 * While the support hand is away at the belt, the P9 keeps turning a little further into its
 * reload pose (the well toward the hand that is coming), and comes back as the magazine goes in.
 */
const FETCH = (A) => [
  [0.6 * A, 1.12, EASE.IO],
  [0.82 * A, 1, EASE.IO],
];

/** One builder per kind: fills the tracks and beats of a base plan. */
export const BUILDERS = Object.freeze({
  /**
   * kr7: tilt, strip, the fresh magazine slapped home and tug-tested; on empty the support
   * hand slaps the bolt catch on the left of the lower and the carrier runs home. Nobody
   * touches the charging handle.
   */
  rifle(p) {
    const { A, D, empty } = p;
    p.away = [-0.2, -0.46, -0.24];
    rifleMag(p, [0.25, 0.36, 0.5, 0.62, 0.83], 0.135);
    p.tugTest = [A + 0.1 * D, A + 0.22 * D];
    const hand = [[0.1 * A, 0.24 * A, 'mag', EASE.IO, -0.03, -0.03, 0.02]];
    if (empty) {
      // Off the magazine and onto the catch: a short flat-handed slap.
      hand.push([A + 0.24 * D, A + 0.36 * D, 'release', EASE.IN, -0.02, 0.02, 0.02]);
      hand.push([A + 0.46 * D, A + 0.8 * D, 'gripL', EASE.IO, -0.03, -0.02, 0.01]);
      p.bolt = [
        [0, LOCK_BACK, EASE.LIN],
        [A + 0.38 * D, LOCK_BACK, EASE.LIN],
        [A + 0.41 * D, 0, EASE.SNAP],
      ];
      p.boltDone = settles(p.bolt);
      p.homeKick = 1.8;
    } else {
      hand.push([A + 0.26 * D, A + 0.62 * D, 'gripL', EASE.IO, -0.03, -0.02, 0.02]);
    }
    p.hand = hand;
    p.gunW = [
      [0, 0, EASE.LIN],
      [0.17 * A, 1, EASE.IO],
      [A + (empty ? 0.62 : 0.3) * D, 1, EASE.LIN],
      [A + 0.97 * D, 0, EASE.IO],
    ];
    stripAt(p);
    beat(p, 'mag_out', magLeaves(p.mag));
    beat(p, 'mag_in', A);
    if (empty) beat(p, 'release', p.boltDone);
  },
  /**
   * warden: a slower, deliberate change (the fresh magazine held level under the well, then
   * pushed home, no slap). Empty: the support hand goes straight back to the fore-end, the gun
   * comes nearly back into the hold, and the firing hand leaves the grip to rake the paddle
   * handle ahead of the optic: the eye stays near the scope line.
   */
  marksman(p) {
    const { A, D, empty } = p;
    const pullLen = 0.14;
    const lineUp = 0.08;
    p.away = [-0.2, -0.46, -0.24];
    p.mag = [
      [0, 0, 0, 0, EASE.LIN],
      [0.3 * A, 0, 0, 0, EASE.LIN],
      [0.4 * A, pullLen, 10, 0, EASE.IN],
      [0.52 * A, pullLen, 22, 1, EASE.IO],
      [0.62 * A, pullLen, 16, 1, EASE.LIN],
      [0.8 * A, lineUp, 0, 0, EASE.IO],
      [0.9 * A, lineUp, 0, 0, EASE.LIN],
      [A, 0, 0, 0, EASE.IO],
    ];
    p.magHidden = [0.5 * A, 0.65 * A];
    const hand = [[0.12 * A, 0.28 * A, 'mag', EASE.IO, -0.03, -0.03, 0.02]];
    if (empty) {
      hand.push([A + 0.05 * D, A + 0.3 * D, 'gripL', EASE.IO, -0.03, -0.02, 0.02]);
      // Over the optic to the handle, then up and back over it on the right before dropping to the grip.
      p.right = [
        [A + 0.3 * D, A + 0.44 * D, 'boltR', EASE.IO, 0.02, 0.05, 0],
        [A + 0.62 * D, A + 0.72 * D, 'overR', EASE.IO, 0, 0.03, 0],
        [A + 0.72 * D, A + 0.88 * D, 'gripR', EASE.IO, 0.02, 0, 0],
      ];
      p.bolt = [
        [0, LOCK_BACK, EASE.LIN],
        [A + 0.44 * D, LOCK_BACK, EASE.LIN],
        [A + 0.52 * D, 1, EASE.OUT],
        [A + 0.53 * D, 1, EASE.LIN],
        [A + 0.56 * D, 0, EASE.SNAP],
      ];
      p.boltDone = settles(p.bolt);
      p.gunW = [
        [0, 0, EASE.LIN],
        [0.17 * A, 1, EASE.IO],
        [A + 0.05 * D, 1, EASE.LIN],
        [A + 0.3 * D, 0.2, EASE.IO],
        [A + 0.75 * D, 0.2, EASE.LIN],
        [A + 0.95 * D, 0, EASE.IO],
      ];
    } else {
      hand.push([A + 0.1 * D, A + 0.6 * D, 'gripL', EASE.IO, -0.03, -0.02, 0.02]);
      p.gunW = [
        [0, 0, EASE.LIN],
        [0.17 * A, 1, EASE.IO],
        [A + 0.2 * D, 1, EASE.LIN],
        [A + 0.97 * D, 0, EASE.IO],
      ];
    }
    p.hand = hand;
    stripAt(p);
    beat(p, 'mag_out', magLeaves(p.mag));
    beat(p, 'mag_in', A);
    if (empty) beat(p, 'charge', p.boltDone);
  },
  /**
   * vesper: a quick swap. Its bolt closed on the last round (tuning holdOpen: false), so on
   * empty the support hand hooks the cocking handle forward on the left, rakes it back into its
   * notch, comes up over it and slaps it down out of the notch: the HK slap.
   */
  smg(p) {
    const { A, D, empty } = p;
    p.away = [-0.2, -0.46, -0.24];
    rifleMag(p, [0.2, 0.29, 0.4, 0.5, 0.76], 0.13);
    const hand = [[0.08 * A, 0.2 * A, 'mag', EASE.IO, -0.03, -0.03, 0.02]];
    if (empty) {
      hand.push([A + 0.05 * D, A + 0.18 * D, 'bolt', EASE.IO, -0.03, 0.02, 0.02]);
      // Off the notched handle and up over it, the palm open above the knob.
      hand.push([A + 0.3 * D, A + 0.38 * D, 'slap', EASE.OUT, -0.01, 0.04, 0]);
      hand.push([A + 0.48 * D, A + 0.8 * D, 'gripL', EASE.IO, -0.03, -0.02, 0.01]);
      p.bolt = [
        [0, 0, EASE.LIN],
        [A + 0.18 * D, 0, EASE.LIN],
        [A + 0.3 * D, 1, EASE.OUT],
        [A + 0.4 * D, 1, EASE.LIN],
        [A + 0.43 * D, 0, EASE.SNAP],
      ];
      p.boltDone = settles(p.bolt);
      p.homeKick = 2.2;
    } else {
      hand.push([A + 0.06 * D, A + 0.5 * D, 'gripL', EASE.IO, -0.03, -0.02, 0.02]);
    }
    p.hand = hand;
    p.gunW = [
      [0, 0, EASE.LIN],
      [0.15 * A, 1, EASE.IO],
      [A + (empty ? 0.55 : 0.2) * D, 1, EASE.LIN],
      [A + 0.95 * D, 0, EASE.IO],
    ];
    stripAt(p);
    beat(p, 'mag_out', magLeaves(p.mag));
    beat(p, 'mag_in', A);
    if (empty) beat(p, 'charge', p.boltDone);
  },
  /**
   * longbow: a round is chambered on a tactical reload, so only the magazine is swapped. On
   * empty the gun cants over and the firing hand opens the bolt first (handle up, bolt back),
   * the support hand swaps the magazine under the open action, then the firing hand pushes the
   * bolt forward over the fresh round and turns the handle down.
   */
  bolt(p) {
    const { A, D, empty } = p;
    p.away = [-0.2, -0.46, -0.24];
    if (!empty) {
      // The magazine out to the pouch and a fresh one up, the support hand back to the fore-end.
      rifleMag(p, [0.25, 0.36, 0.5, 0.62, 0.83], 0.135);
      p.hand = [
        [0.1 * A, 0.24 * A, 'mag', EASE.IO, -0.03, -0.03, 0.02],
        [A + 0.05 * D, A + 0.6 * D, 'gripL', EASE.IO, -0.03, -0.02, 0.02],
      ];
      p.gunW = [
        [0, 0, EASE.LIN],
        [0.17 * A, 1, EASE.IO],
        [A + 0.18 * D, 1, EASE.LIN],
        [A + 0.97 * D, 0, EASE.IO],
      ];
      stripAt(p);
      beat(p, 'mag_out', magLeaves(p.mag));
      beat(p, 'mag_in', A);
      return;
    }
    rifleMag(p, [0.44, 0.52, 0.62, 0.72, 0.84], 0.135);
    p.hand = [
      [0.3 * A, 0.42 * A, 'mag', EASE.IO, -0.03, -0.03, 0.02],
      [A + 0.04 * D, A + 0.4 * D, 'gripL', EASE.IO, -0.03, -0.02, 0.02],
    ];
    p.right = [
      [0.04 * A, 0.13 * A, 'bolt', EASE.IO, 0.02, 0.02, 0.01],
      [0.29 * A, 0.4 * A, 'gripR', EASE.IO, 0.02, 0.01, 0.01],
      [A + 0.02 * D, A + 0.12 * D, 'bolt', EASE.IO, 0.02, 0.02, 0.01],
      [A + 0.36 * D, A + 0.6 * D, 'gripR', EASE.IO, 0.02, 0.01, 0.01],
    ];
    p.lift = [
      [0, 0, EASE.LIN],
      [0.13 * A, 0, EASE.LIN],
      [0.18 * A, 1, EASE.OUT],
      [A + 0.24 * D, 1, EASE.LIN],
      [A + 0.3 * D, 0, EASE.IN],
    ];
    p.bolt = [
      [0, 0, EASE.LIN],
      [0.18 * A, 0, EASE.LIN],
      [0.26 * A, 1, EASE.OUT],
      [A + 0.12 * D, 1, EASE.LIN],
      // Pushed home over the fresh round, not slammed.
      [A + 0.24 * D, 0, EASE.IO],
    ];
    p.boltDone = settles(p.lift);
    p.boltW = [
      [0, 0, EASE.LIN],
      [0.1 * A, 1, EASE.IO],
      [A + 0.4 * D, 1, EASE.LIN],
      [A + 0.6 * D, 0, EASE.IO],
    ];
    p.gunW = [
      [0, 0, EASE.LIN],
      [0.3 * A, 0, EASE.LIN],
      [0.42 * A, 1, EASE.IO],
      [A + 0.1 * D, 1, EASE.LIN],
      [A + 0.45 * D, 0, EASE.IO],
    ];
    stripAt(p);
    beat(p, 'bolt_open', reaches(p.bolt, 1));
    beat(p, 'mag_out', magLeaves(p.mag));
    beat(p, 'mag_in', A);
    beat(p, 'bolt_close', p.boltDone);
  },
  /**
   * bulwark: the feed cover up, the old belt box off, a fresh one hooked on (seated on the
   * insert tick), the belt laid on the tray, the cover slammed; empty adds the charging handle.
   * The hand rides the cover open and slams it shut through a half-way grip, so it follows the
   * cover's arc instead of cutting the chord.
   */
  box(p) {
    const { A, D, empty } = p;
    const pullLen = 0.17;
    p.away = [-0.14, -0.33, -0.3];
    // The old box keys, started at 0.36 A instead of 0.22 A.
    const k = (f) => (0.36 + ((f - 0.22) * 0.64) / 0.78) * A;
    p.mag = [
      [0, 0, 0, 0, EASE.LIN],
      [0.36 * A, 0, 0, 0, EASE.LIN],
      [k(0.33), pullLen * 0.6, 6, 0, EASE.IN],
      [k(0.45), pullLen, 22, 1, EASE.IO],
      [k(0.53), pullLen, 16, 1, EASE.LIN],
      [k(0.63), pullLen * 0.75, 15, 0.06, EASE.IO],
      [k(0.76), pullLen * 0.55, 9, 0, EASE.IO],
      [k(0.9), pullLen * 0.3, -3, 0, EASE.IO],
      [A, 0, 0, 0, EASE.SNAP],
    ];
    p.magHidden = [0.53 * A, 0.63 * A];
    p.sag = [0.06 * A, A + 0.8 * D];
    // The cover: up (the hand rides it), held, slammed.
    const up0 = 0.12 * A;
    const up1 = 0.2 * A;
    const dn0 = A + 0.32 * D;
    const dn1 = A + 0.38 * D;
    p.cover = [
      [0, 0, EASE.LIN],
      [up0, 0, EASE.LIN],
      [up1, 1, EASE.OUT],
      [dn0, 1, EASE.LIN],
      [dn1, 0, EASE.SNAP],
    ];
    // Half open at 0.206 of an OUT window and at 0.794 of a SNAP one.
    const upMid = up0 + 0.206 * (up1 - up0);
    const dnMid = dn0 + 0.794 * (dn1 - dn0);
    const hand = [
      [0.04 * A, up0, 'cover', EASE.IO, -0.02, 0.04, 0.02],
      [up0, upMid, 'coverMid', EASE.LIN],
      [upMid, up1, 'coverUp', EASE.OUT],
      // Down to the box under the gun, which comes off at 0.36 A.
      [0.24 * A, 0.34 * A, 'mag', EASE.IO, -0.04, -0.02, 0.02],
      // The fresh box seats on A; the hand lays the belt on the tray, goes up to the cover and slams it.
      [A + 0.04 * D, A + 0.18 * D, 'tray', EASE.IO, -0.03, 0.03, 0.02],
      [A + 0.22 * D, A + 0.3 * D, 'coverUp', EASE.IO, -0.02, 0.03, 0],
      [dn0, dnMid, 'coverMid', EASE.SNAP],
      [dnMid, dn1, 'cover', EASE.LIN],
    ];
    if (empty) {
      hand.push([A + 0.44 * D, A + 0.54 * D, 'bolt', EASE.IO, -0.03, -0.01, 0.02]);
      hand.push([A + 0.7 * D, A + 0.92 * D, 'gripL', EASE.IO, -0.03, -0.02, 0.01]);
      p.bolt = [
        [0, LOCK_BACK, EASE.LIN],
        [A + 0.54 * D, LOCK_BACK, EASE.LIN],
        [A + 0.62 * D, 1, EASE.OUT],
        [A + 0.63 * D, 1, EASE.LIN],
        [A + 0.66 * D, 0, EASE.SNAP],
      ];
      p.boltDone = settles(p.bolt);
    } else {
      hand.push([A + 0.44 * D, A + 0.86 * D, 'gripL', EASE.IO, -0.04, -0.02, 0.01]);
    }
    p.hand = hand;
    p.gunW = [
      [0, 0, EASE.LIN],
      [0.17 * A, 1, EASE.IO],
      [A + (empty ? 0.72 : 0.5) * D, 1, EASE.LIN],
      [A + 0.97 * D, 0, EASE.IO],
    ];
    p.slap = dn1;
    stripAt(p);
    beat(p, 'cover_open', up1);
    beat(p, 'mag_out', magLeaves(p.mag));
    beat(p, 'mag_in', A);
    beat(p, 'belt_lay', arrives(hand, 'tray'));
    beat(p, 'cover_close', dn1);
    if (empty) beat(p, 'charge', p.boltDone);
  },
  /**
   * p9: a short anticipation, then the gun comes up and over; the firing thumb presses the
   * release and the empty magazine falls free out of the well (MAG_FALL, reloads.js poses the
   * fall) while the support hand is already on its way to the belt. It comes back up with a
   * fresh one, lines it up under the well tipped forward, indexes its top in, and the heel of the
   * palm drives it home: fastest at the seat on A (the thump). Tactical: the hand goes back round
   * the grip and the gun settles into the hold with a little overshoot. Empty: the slide stands
   * locked back; the support hand goes up and over the top, pulls it the last few millimetres
   * off the stop and lets go: the slide slams home and the hand flies back off it (slingshot).
   */
  pistol(p) {
    const { A, D, empty } = p;
    const pullLen = 0.1;
    p.away = [-0.16, -0.48, -0.22];
    p.antic = [0, 0.1 * A];
    // The thumb lets the magazine go; it falls free (reloads.js) until fallEnd.
    const drop = 0.1 * A;
    p.fall = drop;
    p.fallEnd = drop + MAG_FALL;
    const fresh = 0.42 * A;
    p.mag = [
      [0, 0, 0, 0, EASE.LIN],
      [drop, 0, 0, 0, EASE.LIN],
      // (falling, then hidden: the track waits at the belt for the fresh one)
      [drop + 0.001, pullLen, -10, 1, EASE.LIN],
      [fresh, pullLen, -10, 1, EASE.LIN],
      // Up from the belt, lined up under the well, tipped forward.
      [0.7 * A, pullLen, -7, 0, EASE.IO],
      // The back of its top indexed into the well.
      [0.8 * A, pullLen * 0.72, -2, 0, EASE.IO],
      [0.91 * A, pullLen * 0.32, 0, 0, EASE.IO],
      // Driven home: fastest at the seat.
      [A, 0, 0, 0, EASE.IN],
    ];
    p.magHidden = [p.fallEnd, fresh];
    const hand = [
      // Off the grip as the magazine drops, down to the belt (out of sight).
      [0.06 * A, 0.3 * A, 'lowL', EASE.IO, -0.05, -0.01, 0.03],
      // Onto the fresh magazine at the belt, then with it (the grip follows the magazine).
      [0.34 * A, 0.41 * A, 'mag', EASE.IO, 0, 0, 0],
      // The heel of the palm under the base pad for the last push.
      [0.88 * A, 0.95 * A, 'magBase', EASE.IO, -0.004, -0.012, 0.004],
    ];
    p.seatKick = 1.7;
    p.thumb = [
      [0, 0, EASE.LIN],
      [0.05 * A, 0, EASE.LIN],
      [0.09 * A, 1, EASE.IO],
      [0.13 * A, 1, EASE.LIN],
      [0.18 * A, 0, EASE.IO],
    ];
    if (empty) {
      // Up and over the slide; the pull; let go and away; back round the grip.
      const on = A + 0.24 * D;
      const back = A + 0.31 * D;
      const home = A + 0.35 * D;
      hand.push([A + 0.04 * D, on, 'rack', EASE.IO, -0.02, 0.05, 0.03]);
      hand.push([back, home + 0.08 * D, 'rackOff', EASE.OUT]);
      hand.push([A + 0.5 * D, A + 0.8 * D, 'gripL', EASE.IO, -0.03, -0.02, 0.02]);
      p.bolt = [
        [0, LOCK_BACK, EASE.LIN],
        [on, LOCK_BACK, EASE.LIN],
        [back, 1, EASE.OUT],
        [back + 0.012, 1, EASE.LIN],
        [home, 0, EASE.SNAP],
      ];
      p.boltDone = settles(p.bolt);
      p.homeKick = 2.2;
      // Out of the reload pose into the rack's (tuning.js `rack`): the gun comes down and in, its top
      // turned to the support hand, so the arm comes in from the left under the line of sight and
      // the slide is seen going home; then back to the hold with a little overshoot.
      p.gunW = [
        [0, 0, EASE.LIN],
        [0.16 * A, 1, EASE.IO],
        ...FETCH(A),
        [A + 0.04 * D, 1, EASE.LIN],
        [A + 0.24 * D, 0, EASE.IO],
      ];
      p.rackW = [
        [0, 0, EASE.LIN],
        [A + 0.04 * D, 0, EASE.LIN],
        [A + 0.24 * D, 1, EASE.IO],
        [home + 0.1 * D, 1, EASE.LIN],
        [A + 0.97 * D, 0, EASE.BACK],
      ];
    } else {
      hand.push([A + 0.06 * D, A + 0.55 * D, 'gripL', EASE.IO, -0.03, -0.02, 0.02]);
      p.gunW = [
        [0, 0, EASE.LIN],
        [0.16 * A, 1, EASE.IO],
        ...FETCH(A),
        [A + 0.12 * D, 1, EASE.LIN],
        [A + 0.96 * D, 0, EASE.BACK],
      ];
    }
    p.hand = hand;
    stripAt(p);
    beat(p, 'mag_out', magLeaves(p.mag));
    beat(p, 'mag_in', A);
    if (empty) beat(p, 'release', p.boltDone);
  },
  /**
   * hydra: one rocket up the tube, not a magazine swap. The support hand leaves the fore-end
   * for the belt and brings the rocket back up to push it home at A; the gun rocks with it.
   */
  launcher(p) {
    const { A, D, empty } = p;
    p.hand = [
      [0.06 * A, 0.3 * A, 'lowL', EASE.IO, -0.05, -0.01, 0.03],
      [0.34 * A, 0.72 * A, 'gripL', EASE.IO, -0.03, 0.04, 0.02],
    ];
    p.gunW = [
      [0, 0, EASE.LIN],
      [0.17 * A, 1, EASE.IO],
      [A + 0.3 * D, 1, EASE.LIN],
      [A + 0.97 * D, 0, EASE.IO],
    ];
    p.seatKick = 1.4;
    p.strip = [0.24 * A, 0.42 * A];
    beat(p, 'mag_out', 0.25 * A);
    beat(p, 'mag_in', A);
    if (empty) beat(p, 'release', A + 0.35 * D);
  },
});

/**
 * The timeline of a magazine reload for one weapon definition: magazine,
 * hands, bolt and gun-pose tracks in seconds from the start of the reload.
 * @param {import('../../../shared/types.js').WeaponDef} def
 * @param {boolean} empty the magazine ran dry (the longer `reloadEmpty*` timings apply)
 */
export function reloadPlan(def, empty) {
  const kind = reloadKind(def);
  const p = basePlan(def, empty, kind);
  BUILDERS[kind](p, def);
  sortBeats(p);
  return p;
}
