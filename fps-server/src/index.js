// UNKNEEL's Cloudflare entry: the built client from Static Assets, the game
// socket upgrades routed to a GameRoom Durable Object (one per ?room= name,
// default "main"). The client is unchanged: it connects to wss://<this
// host>/ws exactly as against server/index.js.
//
// Serving notes vs the Node server (server/static.js):
// - index.html and site.webmanifest are served from the assets binding with their
//   site tokens filled here (shared/siteTokens.js), uncached, like the Node server
//   fills them per request. Everything else is the asset as built.
// - There is no accounts service on this port (node:sqlite has no Workers
//   equivalent wired up): /api/* answers 404 and sockets play as degraded
//   guests, exactly a Node server started with accounts: null. Progression,
//   Google sign-in and unlocks do not exist here until accounts are ported
//   (D1/KV), which is the main follow-up, not part of this port.

import { fillTokens } from '../../shared/siteTokens.js';

export { GameRoom } from './GameRoom.js';

// ?room= names a Durable Object, and each object carries its own caps and
// rate-limit buckets, so the name is held to a bounded word before
// idFromName: an unchecked caller could mint fresh buckets per request
// (CRITIQUE §15.9). Null/empty keeps the default object as `|| 'main'` did;
// case folds so a share-link code and its lower-case spelling are one room.
export function roomName(raw) {
  if (raw === null || raw === '') return 'main';
  const name = String(raw).toLowerCase();
  return /^[a-z0-9_-]{1,32}$/.test(name) ? name : null;
}

// The security headers server/static.js puts on every Node answer, copied from its
// REFERRER_POLICY, PERMISSIONS_POLICY, PAGE_CSP and HSTS literals (that module imports
// node:fs, which the Worker cannot bundle; tests/fps-server-drift.test.js keeps the
// values equal). HSTS only over https, the rule secureRequest() applies on Node.
const SECURITY_HEADERS = {
  'Referrer-Policy': 'same-origin',
  'Permissions-Policy': 'camera=(), microphone=(self), geolocation=()',
  'Content-Security-Policy': "default-src 'none'; "
    + "script-src 'self' 'sha256-fP8kXXY2+eM+Dbosp0iHESUI1xjfIvW4G502siZ2zW8=' 'sha256-WD4zQU0h5vwbT5L98MlKJ5x13jJEiwynckhil/+AsM4=' 'sha256-rkaPBzCU7oztJ3ZAhoANVWJS1F5Pe35dqtiXQc+WmhM=' https://accounts.google.com https://sdk.crazygames.com https://game-cdn.poki.com https://*.googletagmanager.com https://*.clarity.ms; "
    + "style-src 'self' 'unsafe-inline'; img-src 'self' data: blob: https://*.google-analytics.com https://*.clarity.ms https://c.bing.com; font-src 'self' data:; media-src 'self' blob: data:; "
    + "connect-src 'self' wss://*.workers.dev wss://*.trycloudflare.com https://www.googleapis.com https://accounts.google.com https://sdk.crazygames.com https://game-cdn.poki.com https://*.googletagmanager.com https://*.google-analytics.com https://*.analytics.google.com https://*.clarity.ms https://c.bing.com; "
    + "worker-src 'self' blob:; frame-src 'self' https://accounts.google.com https://sdk.crazygames.com https://game-cdn.poki.com; "
    + "manifest-src 'self'; form-action 'self'; object-src 'none'; base-uri 'self'; frame-ancestors *",
  'X-Content-Type-Options': 'nosniff',
};
const HSTS = 'max-age=31536000; includeSubDomains';

export default {
  async fetch(request, env) {
    const url = new URL(request.url);

    if (url.pathname === '/healthz') return new Response('ok');

    if (url.pathname === '/ws') {
      const room = roomName(url.searchParams.get('room'));
      if (room === null) return new Response('bad room name', { status: 400 });
      const id = env.GAME_ROOM.idFromName(room);
      return env.GAME_ROOM.get(id).fetch(request);
    }

    if (url.pathname === '/api' || url.pathname.startsWith('/api/')) {
      return Response.json({ error: 'not found' }, { status: 404 });
    }

    const res = await env.ASSETS.fetch(request);
    const contentType = res.headers.get('content-type') || '';
    const isHtml = contentType.includes('text/html');
    const isManifest = contentType.includes('application/manifest+json');
    // Assets are left as served: the page's CSP and Referrer-Policy govern them, and
    // rebuilding an asset response to add headers would sit next to its content-encoding
    // and immutable cache headers for no gain.
    if (!isHtml && !isManifest) return res;
    // Fill the site tokens the Node server fills per request (name, this
    // request's origin, analytics ids from vars), and never cache the page.
    const origin = `${url.protocol}//${url.host}`;
    const text = fillTokens(await res.text(), origin, undefined, { ga: env.GA_ID || '', clarity: env.CLARITY_ID || '' });
    const headers = {
      ...SECURITY_HEADERS,
      'Content-Type': isHtml ? 'text/html; charset=utf-8' : contentType,
      'Cache-Control': 'no-cache',
    };
    if (url.protocol === 'https:') headers['Strict-Transport-Security'] = HSTS;
    return new Response(text, { status: res.status, headers });
  },
};
