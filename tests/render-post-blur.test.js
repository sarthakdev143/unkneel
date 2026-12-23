// The pause/concussion blur (CRITIQUE 7.12): the final pass used to tap a
// 1/8-resolution target (soft[2]) with a 5-tap cross, so the blurred picture
// broke into visible blocks. It now taps the 1/4-resolution soft[1] — same
// five taps, same screen-space radius (2 texels there = 1 texel at 1/8) —
// and the extra soft[1] -> soft[2] downsample is gone.

import test from 'node:test';
import assert from 'node:assert/strict';
import { createPost } from '../client/src/render/post.js';

test('post: the blur reads the quarter-res soft target at the old eighth-res radius (CRITIQUE 7.12)', () => {
  // Without float colour buffers nothing here needs a GL context.
  const post = createPost({ extensions: { has: () => false } });
  post.setSize(1024, 768);
  const described = post.describe();
  // soft[1] is width>>2 x height>>2; soft[2] (the old blur source) was half that.
  assert.equal(described.blurWidth, 256, 'blur taps the 1/4-res target, not the 1/8-res one');
  assert.equal(described.blurHeight, 192);
  // The tap offsets keep the old screen-space radius: 2 texels of the 1/4 target.
  assert.ok(Math.abs(described.blurTexel[0] - 2 / 256) < 1e-12, `blur texel x ${described.blurTexel[0]}`);
  assert.ok(Math.abs(described.blurTexel[1] - 2 / 192) < 1e-12, `blur texel y ${described.blurTexel[1]}`);
  post.dispose();
});
