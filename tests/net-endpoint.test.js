// Where the client's WebSocket goes (client/src/net/endpoint.js): the page's own host by default,
// or a game server named by the page (<meta name="unkneel-server">). That lets the page be served
// from one address (a portal, a Worker) while the game connects straight to the server.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { socketUrl, readServerMeta } from '../client/src/net/endpoint.js';
import { createNet } from '../client/src/net/index.js';

const https = { protocol: 'https:', host: 'unkneel.example.workers.dev' };
const http = { protocol: 'http:', host: 'localhost:3000' };

test('endpoint: without a named server the socket goes to the page host', () => {
  assert.equal(socketUrl(https, null), 'wss://unkneel.example.workers.dev/ws');
  assert.equal(socketUrl(http, ''), 'ws://localhost:3000/ws');
});

test('endpoint: a named server is used, given as wss/ws or https/http, with or without a slash', () => {
  assert.equal(socketUrl(https, 'wss://a-b-c.trycloudflare.com'), 'wss://a-b-c.trycloudflare.com/ws');
  assert.equal(socketUrl(https, 'https://a-b-c.trycloudflare.com/'), 'wss://a-b-c.trycloudflare.com/ws');
  assert.equal(socketUrl(http, 'http://192.168.1.12:3000'), 'ws://192.168.1.12:3000/ws');
});

test('endpoint: an https page never downgrades to an insecure socket, and junk is ignored', () => {
  // Mixed content would be blocked by the browser: fall back to the page host instead.
  assert.equal(socketUrl(https, 'ws://a.example'), 'wss://unkneel.example.workers.dev/ws');
  assert.equal(socketUrl(https, 'http://a.example'), 'wss://unkneel.example.workers.dev/ws');
  for (const junk of ['javascript:alert(1)', 'ftp://a.example', 'not a url', 'wss://', 'wss://a.example/path?x=1']) {
    assert.equal(socketUrl(https, junk), 'wss://unkneel.example.workers.dev/ws', junk);
  }
});

test('endpoint: the meta tag is read from the document when present', () => {
  const doc = (content) => ({ querySelector: (sel) => (sel === 'meta[name="unkneel-server"]' && content !== null ? { getAttribute: (a) => (a === 'content' ? content : null) } : null) });
  assert.equal(readServerMeta(doc('wss://x.trycloudflare.com')), 'wss://x.trycloudflare.com');
  assert.equal(readServerMeta(doc(null)), '');
  assert.equal(readServerMeta(null), '');
});

test('net: connect() opens the socket at the named server', () => {
  const urls = [];
  class Sock {
    constructor(url) {
      urls.push(url);
    }
    close() {}
  }
  const net = createNet({ WebSocket: Sock, location: { ...https, search: '' }, server: 'wss://x-y.trycloudflare.com', now: () => 0, timers: { setTimeout: () => 1, clearTimeout() {} }, storage: null });
  net.init({ events: { emit() {}, on: () => () => {} }, debug: { reportError() {}, registerCommand() {} } });
  net.connect();
  assert.deepEqual(urls, ['wss://x-y.trycloudflare.com/ws']);
});
