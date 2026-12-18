#!/usr/bin/env node
// What a server's /ws says to a fresh client, in one frame: connect, say hello with this checkout's
// PROTOCOL_VERSION and BUILD_ID, and read the welcome. Asserted: the same protocol and build (a stale
// pair is refused by the server anyway), the Graveyard flag on, the map list a host may pick (Drydock
// in, Graveyard out: it is zombies-only), and a default map. Ignores every other frame (a profile may
// follow the welcome). Exits 0 ok, 1 assertion failed, 2 transport or no welcome within 6 s.
//
//   node tools/welcome-probe.mjs [ws://127.0.0.1:3197/ws]
import WebSocket from 'ws';
import { PROTOCOL_VERSION } from '../shared/constants.js';
import { BUILD_ID } from '../shared/build.js';
import { C2S, S2C, encode } from '../shared/protocol.js';

const URL = process.argv.slice(2).find((a) => !a.startsWith('--')) || 'ws://127.0.0.1:3000/ws';
const TIMEOUT_MS = 6000;

let settled = false;
function finish(code, lines = []) {
  if (settled) return;
  settled = true;
  clearTimeout(timer);
  try { ws.close(); } catch {}
  for (const line of lines) console.log(line);
  process.exit(code);
}

const ws = new WebSocket(URL);
const timer = setTimeout(() => finish(2, [`FAIL transport: no welcome within ${TIMEOUT_MS} ms`]), TIMEOUT_MS);

ws.on('open', () => ws.send(encode(C2S.HELLO, { v: PROTOCOL_VERSION, build: BUILD_ID })));
ws.on('message', (raw) => {
  let msg;
  try { msg = JSON.parse(String(raw)); } catch { return; }
  if (!msg || msg.t !== S2C.WELCOME) {
    // A refused hello is an assertion failure (the pair is stale), not a transport one.
    if (msg && msg.t === S2C.ERROR) finish(1, [`FAIL server error ${msg.code}: ${msg.message ?? ''}`]);
    return;
  }
  const maps = Array.isArray(msg.maps) ? msg.maps.map((m) => m && m.id) : [];
  const summary = { url: URL, v: msg.v, build: msg.build, graveyard: msg.graveyard, defaultMapId: msg.defaultMapId, maps };
  const checks = [
    ['protocol v', msg.v === PROTOCOL_VERSION, `v ${msg.v}, expected ${PROTOCOL_VERSION}`],
    ['build', msg.build === BUILD_ID, `build ${msg.build}, expected ${BUILD_ID}`],
    ['graveyard flag on', msg.graveyard === true, `graveyard ${msg.graveyard}`],
    ['Drydock is selectable', maps.includes('drydock'), `maps ${maps.join(', ') || 'none'}`],
    ['Graveyard is not selectable', !maps.includes('graveyard'), `maps ${maps.join(', ') || 'none'}`],
    ['defaultMapId is present', typeof msg.defaultMapId === 'string' && msg.defaultMapId !== '', `defaultMapId ${JSON.stringify(msg.defaultMapId)}`],
  ];
  const lines = [JSON.stringify(summary)];
  let failed = 0;
  for (const [name, ok, detail] of checks) {
    if (!ok) failed++;
    lines.push(`${ok ? 'PASS' : 'FAIL'}  ${name}${ok ? '' : `  (${detail})`}`);
  }
  lines.push(failed ? `welcome-probe: ${failed} check(s) failed` : 'OK');
  finish(failed ? 1 : 0, lines);
});
ws.on('error', (err) => finish(2, [`FAIL transport: ${err.message}`]));
ws.on('close', (code) => finish(2, [`FAIL transport: closed before welcome (code ${code})`]));
