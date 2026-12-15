// UNKNEEL's Cloudflare entry: the built client from Static Assets, the game
// socket upgrades routed to a GameRoom Durable Object (one per ?room= name,
// default "main"). The client is unchanged: it connects to wss://<this
// host>/ws exactly as against server/index.js.
//
// Serving notes vs the Node server (server/static.js):
// - index.html is served from the assets binding with its site tokens filled
//   here (shared/siteTokens.js), uncached, like the Node server fills them
//   per request. Everything else is the asset as built.
// - There is no accounts service on this port (node:sqlite has no Workers
//   equivalent wired up): /api/* answers 404 and sockets play as degraded
//   guests, exactly a Node server started with accounts: null. Progression,
//   Google sign-in and unlocks do not exist here until accounts are ported
//   (D1/KV), which is the main follow-up, not part of this port.

import { fillTokens } from '../../shared/siteTokens.js';

export { GameRoom } from './GameRoom.js';

export default {
  async fetch(request, env) {
    const url = new URL(request.url);

    if (url.pathname === '/healthz') return new Response('ok');

    if (url.pathname === '/ws') {
      const room = url.searchParams.get('room') || 'main';
      const id = env.GAME_ROOM.idFromName(room);
      return env.GAME_ROOM.get(id).fetch(request);
    }

    if (url.pathname.startsWith('/api/')) {
      return Response.json({ error: 'accounts are not part of the Cloudflare port yet' }, { status: 404 });
    }

    const res = await env.ASSETS.fetch(request);
    const contentType = res.headers.get('content-type') || '';
    if (!contentType.includes('text/html')) return res;
    // Fill the site tokens the Node server fills per request (name, this
    // request's origin, analytics ids from vars), and never cache the page.
    const origin = `${url.protocol}//${url.host}`;
    const text = fillTokens(await res.text(), origin, undefined, { ga: env.GA_ID || '', clarity: env.CLARITY_ID || '' });
    return new Response(text, {
      status: res.status,
      headers: {
        'Content-Type': 'text/html; charset=utf-8',
        'Cache-Control': 'no-cache',
      },
    });
  },
};
