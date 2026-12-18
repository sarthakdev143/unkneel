// tools/board-width-check.mjs (Tier 5.6 tail): the one tools argv dialect with the old
// positional form kept. Flags win per field; --boot[=port] supplies the base when no
// --url/positional is given; missing out dir or sizes is the usage error.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { resolveArgs, parseSizes, BOARD_WIDTH_USAGE } from '../tools/board-width-check.mjs';

test('board-width argv: flags, positionals, precedence and the boot base', () => {
  assert.deepEqual(resolveArgs(['http://localhost:3171', 'out', '1180x700', '900x600']), {
    base: 'http://localhost:3171', outDir: 'out', sizes: [[1180, 700], [900, 600]], boot: null,
  }, 'the old positional form resolves as before');
  assert.deepEqual(resolveArgs(['--boot=3171', '--out=o', '--sizes=1180x700,900x600']), {
    base: null, outDir: 'o', sizes: [[1180, 700], [900, 600]], boot: 3171,
  }, 'flags: --boot leaves the base for the booted server to supply');
  assert.equal(resolveArgs(['--boot', '--out=o', '--sizes=800x600']).boot, 0, 'a bare --boot is an ephemeral port');
  assert.deepEqual(resolveArgs(['--url=http://x', '--out=o', '--sizes=800x600']), {
    base: 'http://x', outDir: 'o', sizes: [[800, 600]], boot: null,
  });
  const mixed = resolveArgs(['http://pos', 'pos-out', '800x600', '--out=flag-out']);
  assert.equal(mixed.base, 'http://pos', 'the positional base survives a flag for another field');
  assert.equal(mixed.outDir, 'flag-out', 'the flag wins its own field');
  assert.deepEqual(mixed.sizes, [[800, 600]], 'positional sizes survive');
  assert.throws(() => resolveArgs(['--out=o']), /usage: node board-width-check\.mjs/, 'no sizes is the usage error');
  assert.throws(() => resolveArgs(['--sizes=800x600']), new RegExp(BOARD_WIDTH_USAGE.slice(0, 20)), 'no out dir is the usage error');
  assert.deepEqual(resolveArgs(['--url=http://x', 'out', '800x600']), { base: 'http://x', outDir: 'out', sizes: [[800, 600]], boot: null }, 'mixed: flag base, positional out+size (critic LOW)');
  assert.deepEqual(resolveArgs(['--boot', 'out', '800x600']), { base: null, outDir: 'out', sizes: [[800, 600]], boot: 0 }, 'mixed: --boot takes no base slot, so the first positional is the out dir');
  assert.deepEqual(resolveArgs(['--url=http://x', 'http://posbase', 'out', '800x600']), { base: 'http://x', outDir: 'out', sizes: [[800, 600]], boot: null }, 'mixed: a duplicate http base positional is consumed as the base slot, the flag wins it (critic LOW)');
  assert.deepEqual(resolveArgs(['--boot=3171', 'http://posbase', 'out', '800x600']), { base: 'http://posbase', outDir: 'out', sizes: [[800, 600]], boot: 3171 }, 'mixed: an explicit http base survives --boot (critic LOW)');
  assert.throws(() => resolveArgs(['--out=flag-out', '800x600']), /usage/, 'mixed: out flag set, the lone positional is the base, so no sizes remain — the usage error');
  assert.deepEqual(parseSizes('1180x700, junk, 900x600'), [[1180, 700], [900, 600]], 'junk size tokens drop out');
  assert.deepEqual(parseSizes(['800x600']), [[800, 600]]);
});

test('board-width argv: --slow takes only a value, never the base', () => {
  assert.deepEqual(resolveArgs(['--slow', '3', 'http://base', 'out', '1180x700']), {
    base: 'http://base', outDir: 'out', sizes: [[1180, 700]], boot: null,
  }, '--slow N keeps the positional base/out/sizes');
  assert.deepEqual(resolveArgs(['--slow', '--url=http://x', 'out', '800x600']), {
    base: 'http://x', outDir: 'out', sizes: [[800, 600]], boot: null,
  }, 'a bare --slow before a flag consumes nothing');
  assert.deepEqual(resolveArgs(['--boot=3171', '--out=o', '--sizes=1180x700', '--slow', '3']), {
    base: null, outDir: 'o', sizes: [[1180, 700]], boot: 3171,
  }, 'ci.yml\'s trailing --slow 3 is not a stray positional');
  // flag() reads `--slow <url>` as slow's value (a bare --slow followed by a positional URL IS
  // that URL), so the base slot is not filled by it; the next token takes the base slot instead.
  assert.throws(() => resolveArgs(['--slow', 'http://base', 'out', '800x600']), /usage/, 'per flag(): --slow takes the URL, "out" lands in the base slot, no sizes remain');
});
