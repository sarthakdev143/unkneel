#!/usr/bin/env node
// A verified backup of the accounts store (server/accounts/backup.js): reads through the
// WAL, so the newest accounts are kept, checks the copy, and keeps the newest ones.
//
//   node tools/backup.mjs [outDir]
//     DATA_DIR   where breachline.db lives (the server's own; default <repo>/data)
//     BACKUP_KEEP  how many snapshots to keep (default 14)
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { backupDatabase } from '../server/accounts/backup.js';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const source = join(process.env.DATA_DIR || join(root, 'data'), 'breachline.db');
const out = resolve(process.argv[2] || join(root, 'backups'));
const keep = Number(process.env.BACKUP_KEEP) || 14;
const r = backupDatabase({ source, out, keep });
if (r.ok) console.log(`backup: ${r.file} (${r.size} bytes), newest ${keep} kept`);
else console.error(`backup failed: ${r.reason} (${source})`);
process.exit(r.ok ? 0 : 1);
