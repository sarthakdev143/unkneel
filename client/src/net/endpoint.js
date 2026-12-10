// Where the game's WebSocket connects (CONTRACT 4.1). By default the page's own host at /ws. A
// page may name another game server with <meta name="unkneel-server" content="wss://host">: a
// portal hosts the client files on its own domain while play goes to its named server. The
// public link does not use the meta: its Pages/Worker host serves /ws itself (proxied to the
// tunnel), so the tunnel hostname is never published with the page.

/** The named server from the document's meta tag ('' when there is none). @param {any} doc */
export function readServerMeta(doc) {
  const el = doc?.querySelector?.('meta[name="unkneel-server"]');
  return (el && el.getAttribute('content')) || '';
}

/**
 * The socket URL for a page at `loc`, given an optional named server. The named server must be a
 * bare origin (ws/wss/http/https, no path or query); an https page never connects insecurely
 * (the browser would block it). Anything else falls back to the page's own host.
 * @param {{protocol: string, host: string}} loc @param {string|null|undefined} server
 */
export function socketUrl(loc, server) {
  const secure = loc.protocol === 'https:';
  const own = `${secure ? 'wss' : 'ws'}://${loc.host}/ws`;
  if (!server) return own;
  let url;
  try {
    url = new URL(String(server));
  } catch {
    return own;
  }
  const scheme = { 'wss:': 'wss', 'https:': 'wss', 'ws:': 'ws', 'http:': 'ws' }[url.protocol];
  if (!scheme || !url.host || (secure && scheme !== 'wss')) return own;
  if ((url.pathname && url.pathname !== '/') || url.search || url.hash || url.username || url.password) return own;
  return `${scheme}://${url.host}/ws`;
}
