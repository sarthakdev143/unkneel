#!/usr/bin/env node
// A verified backup of the accounts store (server/accounts/backup.js): reads through the
// WAL, so the newest accounts are kept, checks the copy, and keeps the newest ones.
//
//   node tools/backup.mjs [--out=<dir>] [--data-dir=<dir>] [--keep=<n>]
//   node tools/backup.mjs [outDir]        (the old positional form)
//     DATA_DIR   where the accounts database lives (resolveDbFile's pick; default <repo>/data)
//     BACKUP_KEEP  how many snapshots to keep (default 14)
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { backupDatabase } from '../server/accounts/backup.js';
import { resolveDbFile } from '../server/accounts/store.js';
import { parseFlags, flag as flagAfter } from './lib/argv.mjs';

/**
 * The tool's argv (Tier 5.6: the shared dialect; the positional outDir survives as compat).
 * Flags win over the environment, which wins over the defaults the caller applies.
 * @param {string[]} argv @param {Record<string, string | undefined>} env
 * @returns {{outDir: string | null, dataDir: string | null, keep: string | null}}
 */
export function resolveArgs(argv, env = process.env) {
  const flags = parseFlags(argv);
  const str = (k) => (typeof flags[k] === 'string' && flags[k]) || flagAfter(argv, k, null) || null;
  const pos = [];
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a.startsWith('--') && !a.includes('=') && ['out', 'data-dir', 'keep'].includes(a.slice(2))) {
      // Consume the next token only when it is this flag's value (flag() semantics), else the next flag is the value.
      if (argv[i + 1] !== undefined && !argv[i + 1].startsWith('--')) i++;
      continue;
    }
    if (!a.startsWith('--')) pos.push(a);
  }
  return {
    outDir: str('out') || pos[0] || null,
    dataDir: str('data-dir') || env.DATA_DIR || null,
    keep: str('keep') || env.BACKUP_KEEP || null,
  };
}

const isMain = process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
  const { outDir, dataDir, keep: keepArg } = resolveArgs(process.argv.slice(2));
  const source = resolveDbFile(dataDir || join(root, 'data'));
  const out = resolve(outDir || join(root, 'backups'));
  const keep = Number(keepArg) || 14;
  const r = backupDatabase({ source, out, keep });
  if (r.ok) console.log(`backup: ${r.file} (${r.size} bytes), newest ${keep} kept`);
  else console.error(`backup failed: ${r.reason} (${source})`);
  process.exit(r.ok ? 0 : 1);
}
