// tools/lib/bootServer.mjs (Tier 5.6): the one way tools boot a server — loopback,
// quiet, never the live :3000, accounts off unless a tool asks for its own service.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { bootToolServer } from '../tools/lib/bootServer.mjs';

test('bootToolServer refuses the live port 3000', async () => {
  await assert.rejects(() => bootToolServer({ port: 3000 }), /3000/);
});

test('bootToolServer boots a quiet loopback server on an ephemeral port and closes clean', async () => {
  const distDir = mkdtempSync(join(tmpdir(), 'unkneel-boot-'));
  const server = await bootToolServer({ port: 0, distDir });
  try {
    assert.ok(Number.isInteger(server.port) && server.port > 0, `bound port ${server.port}`);
  } finally {
    await server.close();
  }
});

test('bootToolServer defaults an omitted port to ephemeral, never the PORT || 3000 fallback', async () => {
  const distDir = mkdtempSync(join(tmpdir(), 'unkneel-boot-'));
  const server = await bootToolServer({ distDir });
  try {
    // Without the 0 default, startServer's own `port = Number(process.env.PORT || 3000)` applies.
    assert.notEqual(server.port, Number(process.env.PORT || 3000));
    assert.ok(Number.isInteger(server.port) && server.port > 0, `bound port ${server.port}`);
  } finally {
    await server.close();
  }
});
