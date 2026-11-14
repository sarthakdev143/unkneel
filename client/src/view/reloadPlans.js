// First-person magazine reloads, one plan per gun (CONTRACT 9.8): every gun
// reloads the way that gun works. A plan is a set of tracks in seconds from
// the start of the reload, each keyed to the sim's insert time A
// (`reloadAmmoAt`, `reloadEmptyAmmoAt` on empty) and D = T - A, so the
// magazine seats on the tick the rounds go in. `beats` are the moments a
// sound belongs to (audio/mix.js keeps its own copy; a test holds them
// together). The hand-fed weapons (shells, the revolver) are in
// reloadsHand.js.

import { EASE } from './mathx.js';
import { LOCK_BACK } from './tuning.js';

/** Which builder reloads a gun: by id, else by its reload style. */
const KIND_BY_ID = Object.freeze({ kr7: 'rifle', warden: 'marksman', vesper: 'smg', longbow: 'bolt', bulwark: 'box', p9: 'pistol' });
const KIND_BY_STYLE = Object.freeze({ mag_rifle: 'rifle', mag_smg: 'smg', mag_bolt: 'bolt', belt_box: 'box', mag_pistol: 'pistol' });

/**
 * @param {import('../../../shared/types.js').WeaponDef} def
 * @returns {'rifle'|'marksman'|'smg'|'bolt'|'box'|'pistol'}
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
    /** 0..1 into the reload pose; the bolt-gun cant. */
    gunW: null,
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

// ------------------------------------------------------------------------------------
// The plan every magazine gun shared before each got its own: magazine out to the pouch
// and back, the support hand back to the fore-end, the bolt (charging handle) or slide on
// an empty reload. The builders below start from it until each gun's own task replaces it.

function legacy(p) {
  const { A, D, empty, pistol, box, boltGun } = p;
  const pullLen = box ? 0.17 : pistol ? 0.1 : 0.135;
  p.away = pistol ? [-0.1, -0.42, -0.26] : box ? [-0.14, -0.33, -0.3] : [-0.2, -0.46, -0.24];

  if (pistol) {
    // Thumbed free: the empty magazine falls clear; the fresh one comes up in the hand.
    p.mag = [
      [0, 0, 0, 0, EASE.LIN],
      [0.09 * A, 0, 0, 0, EASE.LIN],
      [0.3 * A, 0.5, 14, 0, EASE.IN],
      [0.32 * A, pullLen, 0, 1, EASE.LIN],
      [0.5 * A, pullLen, -6, 1, EASE.LIN],
      [0.82 * A, pullLen, -4, 0, EASE.IO],
      [0.86 * A, pullLen * 0.9, 0, 0, EASE.LIN],
      [A, 0, 0, 0, EASE.SNAP],
    ];
    p.magHidden = [0.24 * A, 0.5 * A];
  } else if (box) {
    // The ammunition box: unhooked and carried down out of the frame, a fresh one straight
    // back up (under the frame for well under a second), then rocked onto its mount.
    p.mag = [
      [0, 0, 0, 0, EASE.LIN],
      [0.22 * A, 0, 0, 0, EASE.LIN],
      [0.33 * A, pullLen * 0.6, 6, 0, EASE.IN],
      [0.45 * A, pullLen, 22, 1, EASE.IO],
      [0.53 * A, pullLen, 16, 1, EASE.LIN],
      [0.63 * A, pullLen * 0.75, 15, 0.06, EASE.IO],
      [0.76 * A, pullLen * 0.55, 9, 0, EASE.IO],
      [0.9 * A, pullLen * 0.3, -3, 0, EASE.IO],
      [A, 0, 0, 0, EASE.SNAP],
    ];
    p.magHidden = [0.43 * A, 0.56 * A];
  } else {
    const a = [0.25, 0.36, 0.36, 0.5, 0.62, 0.83, 0.87];
    p.mag = [
      [0, 0, 0, 0, EASE.LIN],
      [a[0] * A, 0, 0, 0, EASE.LIN],
      [a[1] * A, pullLen, 10, 0, EASE.IN],
      [a[3] * A, pullLen, 22, 1, EASE.IO],
      [a[4] * A, pullLen, 16, 1, EASE.LIN],
      [a[5] * A, pullLen * 0.92, 8, 0, EASE.IO],
      [a[6] * A, pullLen * 0.85, 0, 0, EASE.IO],
      [A, 0, 0, 0, EASE.SNAP],
    ];
    p.magHidden = [(a[3] - 0.02) * A, (a[4] + 0.03) * A];
  }
  p.sag = box ? [0.2 * A, 0.94 * A] : null;

  const hand = [];
  if (pistol) {
    hand.push([0.06 * A, 0.3 * A, 'lowL', EASE.IO, -0.04, -0.02, 0.02]);
    hand.push([0.4 * A, 0.46 * A, 'mag', EASE.IO, 0, 0, 0]);
  } else {
    hand.push([0.1 * A, (box ? 0.22 : 0.24) * A, 'mag', EASE.IO, -0.03, -0.03, 0.02]);
  }
  if (!empty || boltGun || pistol) {
    // Back to the fore-end (the LMG's feed cover gets a slap on the way). An empty pistol only needs its slide dropped.
    const to = boltGun && empty ? 0.3 : box ? 0.3 : 0.6;
    hand.push([A + (boltGun ? 0.05 : 0.09) * D, A + to * D, box ? 'cover' : 'gripL', box ? EASE.IN : EASE.IO, -0.03, box ? 0.05 : -0.02, 0.02]);
    if (box) hand.push([A + 0.42 * D, A + 0.86 * D, 'gripL', EASE.IO, -0.04, -0.02, 0.01]);
  } else if (box) {
    hand.push([A + 0.04 * D, A + 0.2 * D, 'cover', EASE.IN, -0.03, 0.05, 0.02]);
    hand.push([A + 0.34 * D, A + 0.5 * D, 'bolt', EASE.IO, -0.03, -0.01, 0.02]);
    hand.push([A + 0.7 * D, A + 0.92 * D, 'gripL', EASE.IO, -0.03, -0.02, 0.01]);
  } else {
    hand.push([A + 0.05 * D, A + 0.31 * D, 'bolt', EASE.IO, -0.03, -0.01, 0.02]);
    hand.push([A + 0.57 * D, A + 0.88 * D, 'gripL', EASE.IO, -0.03, -0.02, 0.01]);
  }
  p.hand = hand;

  if (empty && boltGun) {
    // Manual bolt, worked by the firing hand once the magazine is in.
    p.right = [
      [A + 0.12 * D, A + 0.3 * D, 'bolt', EASE.IO, 0.02, 0.02, 0.01],
      [A + 0.82 * D, A + 0.97 * D, 'gripR', EASE.IO, 0.02, 0.01, 0.01],
    ];
    p.lift = [
      [0, 0, EASE.LIN],
      [A + 0.3 * D, 0, EASE.LIN],
      [A + 0.38 * D, 1, EASE.OUT],
      [A + 0.72 * D, 1, EASE.LIN],
      [A + 0.8 * D, 0, EASE.IN],
    ];
    p.bolt = [
      [0, 0, EASE.LIN],
      [A + 0.38 * D, 0, EASE.LIN],
      [A + 0.52 * D, 1, EASE.OUT],
      [A + 0.58 * D, 1, EASE.LIN],
      [A + 0.72 * D, 0, EASE.SNAP],
    ];
    p.boltDone = A + 0.72 * D;
  } else if (empty && pistol) {
    // The firing thumb drops the slide stop: the slide runs home on the fresh magazine.
    p.bolt = [
      [0, LOCK_BACK, EASE.LIN],
      [A + 0.36 * D, LOCK_BACK, EASE.LIN],
      [A + 0.41 * D, 0, EASE.SNAP],
    ];
    p.boltDone = A + 0.41 * D;
  } else if (empty) {
    const p0 = box ? 0.52 : 0.33;
    const p1 = box ? 0.64 : 0.47;
    const rel = box ? 0.67 : 0.51;
    p.bolt = [
      [0, LOCK_BACK, EASE.LIN],
      [A + p0 * D, LOCK_BACK, EASE.LIN],
      [A + p1 * D, 1, EASE.OUT],
      [A + rel * D, 1, EASE.LIN],
      [A + (rel + 0.04) * D, 0, EASE.SNAP],
    ];
    p.boltDone = A + (rel + 0.04) * D;
  }

  const outAt = empty ? (boltGun ? 0.1 : box ? 0.72 : pistol ? 0.5 : 0.62) : box ? 0.5 : 0.18;
  const outEnd = empty && boltGun ? 0.26 : 0.97;
  p.gunW = [
    [0, 0, EASE.LIN],
    [(pistol ? 0.14 : 0.17) * A, 1, EASE.IO],
    [A + outAt * D, 1, EASE.LIN],
    [A + outEnd * D, 0, EASE.IO],
  ];
  p.boltW =
    empty && boltGun
      ? [
          [0, 0, EASE.LIN],
          [A + 0.1 * D, 0, EASE.LIN],
          [A + 0.27 * D, 1, EASE.IO],
          [A + 0.82 * D, 1, EASE.LIN],
          [A + 0.98 * D, 0, EASE.IO],
        ]
      : null;
  p.slap = box ? A + (empty ? 0.2 : 0.3) * D : -1;

  beat(p, 'mag_out', magLeaves(p.mag));
  beat(p, 'mag_in', A);
  if (empty && boltGun) {
    beat(p, 'bolt_open', A + 0.52 * D);
    beat(p, 'bolt_close', A + 0.8 * D);
  } else if (empty) beat(p, pistol ? 'release' : 'charge', p.boltDone);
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
      p.boltDone = A + 0.41 * D;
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
      p.boltDone = A + 0.56 * D;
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
      p.boltDone = A + 0.43 * D;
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
    if (!empty) {
      legacy(p);
      stripAt(p);
      return;
    }
    p.away = [-0.2, -0.46, -0.24];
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
    p.boltDone = A + 0.3 * D;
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
    beat(p, 'bolt_open', 0.26 * A);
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
      p.boltDone = A + 0.66 * D;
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
    beat(p, 'belt_lay', A + 0.18 * D);
    beat(p, 'cover_close', dn1);
    if (empty) beat(p, 'charge', p.boltDone);
  },
  /**
   * p9: the firing thumb presses the magazine release and the empty one drops free; the
   * support hand fetches a fresh one, lines it up, and the palm drives it home under the base.
   * Empty: the firing thumb drops the slide stop and the slide runs home.
   */
  pistol(p) {
    const { A, D, empty } = p;
    const pullLen = 0.1;
    p.away = [-0.1, -0.42, -0.26];
    p.mag = [
      [0, 0, 0, 0, EASE.LIN],
      [0.09 * A, 0, 0, 0, EASE.LIN],
      [0.3 * A, 0.5, 14, 0, EASE.IN],
      [0.32 * A, pullLen, 0, 1, EASE.LIN],
      [0.5 * A, pullLen, -6, 1, EASE.LIN],
      [0.82 * A, pullLen, -4, 0, EASE.IO],
      [0.86 * A, pullLen * 0.9, 0, 0, EASE.LIN],
      [A, 0, 0, 0, EASE.SNAP],
    ];
    p.magHidden = [0.24 * A, 0.5 * A];
    p.hand = [
      [0.06 * A, 0.3 * A, 'lowL', EASE.IO, -0.04, -0.02, 0.02],
      [0.4 * A, 0.46 * A, 'mag', EASE.IO, 0, 0, 0],
      // From the magazine's side to under its base: the palm drives it home on A.
      [0.8 * A, 0.9 * A, 'magBase', EASE.IO, -0.01, -0.02, 0.01],
      [A + 0.08 * D, A + 0.6 * D, 'gripL', EASE.IO, -0.03, -0.02, 0.02],
    ];
    p.seatKick = 1.6;
    const thumb = [
      [0, 0, EASE.LIN],
      [0.03 * A, 0, EASE.LIN],
      [0.06 * A, 1, EASE.IO],
      [0.1 * A, 1, EASE.LIN],
      [0.14 * A, 0, EASE.IO],
    ];
    if (empty) {
      // The thumb on the slide stop.
      thumb.push([A + 0.28 * D, 0, EASE.LIN], [A + 0.32 * D, 1, EASE.IO], [A + 0.36 * D, 1, EASE.LIN], [A + 0.42 * D, 0, EASE.IO]);
      p.bolt = [
        [0, LOCK_BACK, EASE.LIN],
        [A + 0.36 * D, LOCK_BACK, EASE.LIN],
        [A + 0.41 * D, 0, EASE.SNAP],
      ];
      p.boltDone = A + 0.41 * D;
    }
    p.thumb = thumb;
    p.gunW = [
      [0, 0, EASE.LIN],
      [0.14 * A, 1, EASE.IO],
      [A + (empty ? 0.5 : 0.18) * D, 1, EASE.LIN],
      [A + 0.97 * D, 0, EASE.IO],
    ];
    stripAt(p);
    beat(p, 'mag_out', magLeaves(p.mag));
    beat(p, 'mag_in', A);
    if (empty) beat(p, 'release', p.boltDone);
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
