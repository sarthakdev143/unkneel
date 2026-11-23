// The knife as this game's players see it (CONTRACT 9.8 "The knife's motion", "The slash's timing";
// 2026-11-24): on weak laptops it renders 30-40 frames a second (the owner's: an Intel HD 4000 on a
// 40 Hz panel), so the view is checked on 30 and 40 fps frame clocks (dev/knifeTrace.js `hz`, every
// alignment of the frames to the press: `phase`), not at the 960 Hz of the smoothness bounds. At the
// old 0.10 s strike the slash was 3-4 frames from the press to the contact: cocked, then across.
//   - from the press to the drawn contact: at least 6 frames at 30 fps, 8 at 40;
//   - the cock-back is seen (frames on the load and hang) and the cut spans frames of its own (the
//     drive's), not one jump;
//   - the point's jump on the screen from one frame to the next stays readable: never more than
//     the overhand stab's (approved by the owner) at the same rate, and never over 37.5% of the
//     screen's width.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { simStatus } from '../shared/simStatus.js';
import { MELEE_KIND } from '../shared/constants.js';
import { meleeParams } from '../shared/weapons.js';
import { traceKnife } from '../client/src/view/dev/knifeTrace.js';
import { SLASH_HANG, SLASH_STOP } from '../client/src/view/knifeArc.js';

const sim = simStatus();
const skip = sim.all ? false : `shared/sim placeholder: ${sim.placeholders.join(', ')}`;
const SL = meleeParams(MELEE_KIND.SLASH);
const ST = meleeParams(MELEE_KIND.STAB);
const ACT_MELEE = 5;
const F = 1 / Math.tan((55 * Math.PI) / 360);
/** NDC (2 is the screen's width) of a camera-space point on the 16:9 first-person view. */
const ndc = (p) => [(F / (16 / 9)) * (p[0] / -p[2]), F * (p[1] / -p[2])];
/** Half the screen's width in NDC, times 0.75: 37.5% of the width. */
const STEP_MAX = 0.75;
const PHASES = 8;

/** Over every alignment of a `hz` frame clock to the press: the fewest frames to the contact, the fewest on the load, on the drive, and the largest jump of the point. */
function view(script, kind, hz) {
  const P = meleeParams(kind);
  const out = { toContact: Infinity, load: Infinity, drive: Infinity, step: 0 };
  for (let k = 0; k < PHASES; k++) {
    const tr = traceKnife({ script, seconds: 1.0, hz, enemy: true, phase: k / PHASES / hz });
    // The press: the swing starts on the tick it is read (no frame drawn at it shows it yet).
    const press = tr.events.find((e) => e.type === 'start').t;
    const after = tr.frames.filter((f) => f.t > press + 1e-9);
    const contact = after.findIndex((f) => f.act === ACT_MELEE && f.meleeT >= P.strikeDelay - 1e-9);
    assert.ok(contact >= 0, `${script} at ${hz} fps: the contact is drawn`);
    out.toContact = Math.min(out.toContact, contact + 1);
    const swing = after.filter((f) => f.act === ACT_MELEE);
    out.load = Math.min(out.load, swing.filter((f) => f.meleeT > 0 && f.meleeT <= SLASH_HANG).length);
    out.drive = Math.min(out.drive, swing.filter((f) => f.meleeT > SLASH_HANG && f.meleeT <= SLASH_STOP).length);
    const seen = after.filter((f) => f.tip && f.t <= press + P.swingTime + 0.1);
    for (let i = 1; i < seen.length; i++) {
      const a = ndc(seen[i - 1].tip);
      const b = ndc(seen[i].tip);
      out.step = Math.max(out.step, Math.hypot(b[0] - a[0], b[1] - a[1]));
    }
  }
  return out;
}

test('the slash reads at 30 and 40 fps: 6 / 8 frames from the press to the contact, a cock-back seen, a cut over several frames, no jump of the point bigger than the stab\'s', { skip }, () => {
  for (const [hz, frames, load, drive] of [[30, 6, 3, 3], [40, 8, 4, 4]]) {
    const s = view('knife_slash', MELEE_KIND.SLASH, hz);
    const st = view('knife_stab', MELEE_KIND.STAB, hz);
    assert.ok(s.toContact >= frames, `${hz} fps: ${s.toContact} frames from the press to the contact (at least ${frames})`);
    assert.ok(s.load >= load, `${hz} fps: the cock-back on ${s.load} frames (at least ${load})`);
    assert.ok(s.drive >= drive, `${hz} fps: the cut over ${s.drive} frames (at least ${drive})`);
    assert.ok(s.step <= STEP_MAX, `${hz} fps: the point jumps ${(s.step * 50).toFixed(0)}% of the screen's width in a frame`);
    assert.ok(s.step <= st.step + 1e-9, `${hz} fps: the slash's biggest jump ${s.step.toFixed(3)} is no bigger than the approved stab's ${st.step.toFixed(3)}`);
    // The stab, as approved: it keeps its own frames (0.24 s).
    assert.ok(st.toContact >= Math.floor(ST.strikeDelay * hz), `${hz} fps: the stab's ${st.toContact} frames`);
  }
  assert.ok(SL.strikeDelay * 30 >= 6 - 1e-9 && SL.strikeDelay * 40 >= 8 - 1e-9);
});
