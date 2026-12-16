// tools/bot-audit.mjs (Tier 5.6 tail): the shared dialect over the single-cell positional
// six and the grid filters. Flags win per field; grid filters keep their grid-only meaning;
// out defaults to the OS temp folder's unkneel-bot-audit.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { resolveArgs } from '../tools/bot-audit.mjs';

test('bot-audit argv: positional cell, flag cell, grid filters', () => {
  const pos = resolveArgs(['sandy', 'tdm', 'regular', '7', '2', 'proxy']);
  assert.deepEqual([pos.mapId, pos.mode, pos.tier, pos.seed, pos.minutes, pos.probe], ['sandy', 'tdm', 'regular', '7', '2', 'proxy'], 'the positional six as before');
  assert.equal(pos.grid, false);
  assert.equal(pos.out, join(tmpdir(), 'unkneel-bot-audit'), 'out defaults to the temp folder');
  const flags = resolveArgs(['--map=drydock', '--mode=ffa', '--tier=veteran', '--seed=9', '--minutes=1', '--probe=idle', '--out=o']);
  assert.deepEqual([flags.mapId, flags.mode, flags.tier, flags.seed, flags.minutes, flags.probe, flags.out], ['drydock', 'ffa', 'veteran', '9', '1', 'idle', 'o'], 'the flag form reads the same cell');
  assert.equal(resolveArgs(['sandy', '--map=flagmap']).mapId, 'flagmap', 'the flag wins the map');
  assert.equal(resolveArgs(['sandy', 'tdm', 'regular', '7', '2', '--probe=mid']).probe, 'mid', '--probe beats the positional slot and adds the missing sixth');
  const grid = resolveArgs(['--grid', '--shift=3', '--probe=proxy', '--mode=tdm', '--tier=recruit', '--resume']);
  assert.equal(grid.grid, true, 'bare --grid');
  assert.equal(grid.shift, 3);
  assert.equal(grid.probeFilter, 'proxy', 'grid filters read their flags');
  assert.equal(grid.modeFilter, 'tdm');
  assert.equal(grid.tierFilter, 'recruit');
  assert.equal(grid.resume, true);
  assert.deepEqual([resolveArgs([]).mapId, resolveArgs([]).mode, resolveArgs([]).tier, resolveArgs([]).probe], ['drydock', 'tdm', 'recruit', 'none'], 'bare invocation keeps the old defaults');
});
