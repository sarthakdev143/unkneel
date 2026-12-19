// The one way tools boot a server (Tier 5.6): the real server in this process, loopback
// only, quiet, accounts off unless the tool passes its own service, and never on the live
// game's port 3000 or the owner's preview port 3100. Flags/extras (trustProxy, clientBuild, proxyHops) pass through.
// An omitted port is ephemeral (0), so it can never fall through to the server's PORT || 3000.
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const DEFAULT_DIST = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..', 'dist');

/**
 * @param {{port?: number, distDir?: string, accounts?: any, quiet?: boolean, [key: string]: any}} [opts]
 * @returns {Promise<{port: number, close: () => Promise<void>, rooms: any}>}
 */
export async function bootToolServer({ port = 0, distDir = DEFAULT_DIST, accounts = null, quiet = true, ...rest } = {}) {
  if (port === 3000 || port === 3100) throw new Error("never 3000 (the live game) or 3100 (the owner's preview)");
  const { startServer } = await import('../../server/index.js');
  return startServer({ port, distDir, quiet, accounts, ...rest, host: '127.0.0.1' });
}
