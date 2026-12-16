// The server tools/portal-qa.mjs plays against, in its own process (never :3000, the live game).
//
// With accounts (--accounts) it runs the accounts service on a temporary data folder of its own
// (never data/), deleted when it stops: a fresh browser profile is then a newcomer, and its first Quick
// Play is the guided first match on the default map (CONTRACT 6.1), as a portal newcomer's is.
// Without, there are no accounts and no data folder, and Quick Play is the ordinary one.
//
// playersOn / waitForQuiet: a timing run loads this laptop, which also hosts the live game; it waits
// while anyone plays on :3000.
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { execFile } from 'node:child_process';
import { startServer } from '../server/index.js';
import { PHASE } from '../shared/constants.js';
import { holdMatchClocks } from './lib/endMatch.mjs';
import { createAccountsFromEnv } from '../server/accounts/index.js';
import { openStore, resolveDbFile } from '../server/accounts/store.js';
import { parseEstablished } from './load-test.mjs';

/**
 * @param {{port: number, accounts?: boolean, distDir: string, quiet?: boolean}} opts
 * @returns {Promise<{server: any, rooms: any, port: number, dataDir: string|null, close: () => Promise<void>}>}
 */
export async function startQaServer({ port, accounts = false, distDir, quiet = true }) {
  const dataDir = accounts ? mkdtempSync(join(tmpdir(), 'unkneel-portal-qa-')) : null;
  const removeData = () => {
    if (dataDir) rmSync(dataDir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  };
  let service = null;
  let server;
  try {
    if (dataDir) service = await createAccountsFromEnv({ env: { DATA_DIR: dataDir }, dataDir });
    server = await startServer({ port, distDir, quiet, accounts: service, host: '127.0.0.1' });
  } catch (err) {
    service?.close?.();
    removeData();
    throw err;
  }
  return {
    server,
    rooms: server.rooms,
    port: server.port,
    dataDir,
    /**
     * --returning: a guest profile that has finished one match (its counted matches 1, so its Quick Play is
     * the ordinary one, never the guided first match), made in this server's data folder. Resolves to its
     * guest token, which the browser's `hello` carries (the frame's localStorage `unkneel.guest`).
     * @returns {Promise<string>}
     */
    async returningGuest() {
      if (!service || !dataDir) throw new Error('--returning needs --accounts');
      const conn = { id: -1, ip: '127.0.0.1', identity: null, sessionProfileId: 0, sendMsg() {}, send() {} };
      const { guestToken } = service.bindHello(conn);
      const id = service.ensureProfile(conn);
      service.detach(conn);
      if (!guestToken || !(id > 0)) throw new Error('no guest profile could be made');
      // The service's own store is private: a second connection to the same database file writes the count.
      const store = await openStore({ file: resolveDbFile(dataDir) });
      try {
        store.updateProfile(id, { matches: 1 });
      } finally {
        store.close();
      }
      return guestToken;
    },
    async close() {
      // (The server closes the accounts service, and with it the database file.)
      await server.close();
      removeData();
    },
  };
}

/** The server side of every ESTABLISHED socket on `port` in `netstat -ano` output: a player each. */
export const playersOn = parseEstablished;

/**
 * Holds a match open for as long as the tool is measuring inside it: the match's own clock and the
 * round's clock (6.8) are pushed away, and a side left alone cannot end the match by forfeit (its grace
 * is held open). The QA run does this to its own room: the bots wipe out one side within the first
 * half-minute, and the match's own gameplayStop then lands in the SDK log and fails a healthy adapter
 * (wave 16, run 47907213524). The end of the match is still told by the match's own clock, as
 * tools/match-flow-check.mjs does.
 * @param {any} match the room's match
 */
export function holdMatchOpen(match) {
  if (!match) return;
  // The match's own clock and the round's clock (6.8) are both pushed away, so neither the match nor
  // the round ends on a clock while the tool measures inside it.
  holdMatchClocks(match);
  // The score limit cannot be held the way a clock is, so it is pushed away instead: the score a side
  // holds is the rounds it has won (6.8), and the bots' wipes would otherwise take the room past the
  // limit while the tool measures inside the match.
  if (match.settings) match.settings.scoreLimit = Math.max(match.settings.scoreLimit || 0, 99);
  if (match.flow) match.flow.aloneSince = match.time;
}

/**
 * Resolves once nobody has been connected to `port` for two polls in a row (the tunnel's health check
 * holds one connection for a few seconds about once a minute). Elsewhere than Windows: at once.
 * @param {number} [port] @param {(line: string) => void} [say]
 */
export async function waitForQuiet(port = 3000, say = (line) => console.log(line)) {
  if (process.platform !== 'win32') return;
  let quiet = 0;
  let told = false;
  for (;;) {
    const keys = await new Promise((done) => {
      execFile('netstat', ['-ano'], { windowsHide: true, maxBuffer: 8 * 1024 * 1024 }, (err, stdout) => done(err ? ['netstat failed'] : playersOn(stdout, port)));
    });
    if (keys.length === 0) {
      if (++quiet >= 2) return;
    } else {
      quiet = 0;
      if (!told) say(`:${port} has ${keys.length} connection(s) (${keys.join(', ')}): waiting until nobody is playing`);
      told = true;
    }
    await new Promise((r) => setTimeout(r, 3000));
  }
}
