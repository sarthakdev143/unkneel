#!/usr/bin/env node
// The uploadable portal build (docs/PORTALS.md "Known CrazyGames gaps"): relative asset URLs,
// site tokens baked in, the game server named by UNKNEEL_PORTAL_SERVER. Cross-platform by going
// through Vite's Node API instead of a shell env prefix.
//
//   UNKNEEL_PORTAL_SERVER=https://unkneel.sarthak-fathom.workers.dev npm run build:portal
//
// Without UNKNEEL_PORTAL_SERVER the build warns: an uploaded page with no named server tries
// its own (the portal's) host at /ws and finds no game. Precompressed .br/.gz siblings are
// skipped by default — a portal CDN serves the plain files, and they would double the file
// count against the portal's file cap (BREACHLINE_SKIP_PRECOMPRESS=0 keeps them).
import { build } from 'vite';

process.env.UNKNEEL_PORTAL_BUILD = '1';
process.env.BREACHLINE_SKIP_PRECOMPRESS ??= '1';
if (!process.env.UNKNEEL_PORTAL_SERVER) {
  console.warn('[portal-build] UNKNEEL_PORTAL_SERVER is not set: set it to the fixed public server origin (e.g. https://unkneel.sarthak-fathom.workers.dev) or the uploaded game will not connect');
}
await build();
console.log('[portal-build] dist/ is the portal upload (relative assets, tokens baked in)');
