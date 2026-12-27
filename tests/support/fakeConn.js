// A Connection stand-in with the public surface the rooms use (Tier 5.4 consolidation:
// was five local copies — the accounts trio storing object frames, the match pair storing
// encoded wire strings). One factory, two modes:
// - no opts: object frames `{ t, ...fields }`, unique ids from a module counter (accounts).
// - { encode, decode }: wire strings + a working take() (match/respawn suites); pin id: 0
//   there to keep their exact semantics (RoomManager never assigns conn.id).
// take() arrow-wraps decode on purpose: plain decode(f) makes a fresh snapshot reader per
// call (shared/protocol.js), and .map(decode) would pass the index as the reader. The
// persistent-reader variant in server/testkit.js stays separate (different take()).
let nextFakeId = 1;

/**
 * @param {{ id?: number, encode?: (t: string, f: object) => string, decode?: (s: string) => object }} [opts]
 * @returns {object} a fake connection (id/identity/sessionProfileId/frames/send/sendMsg/error/close/take)
 */
export function createFakeConn({ id, encode: enc, decode: dec } = {}) {
  const conn = {
    id: id ?? nextFakeId++,
    name: '',
    roomCode: null,
    playerId: 0,
    rtt: 12,
    identity: null,
    sessionProfileId: 0,
    frames: [],
    errors: [],
    cursor: 0,
    send(str) {
      conn.frames.push(str);
    },
    sendMsg(type, fields) {
      conn.frames.push(enc ? enc(type, fields) : { t: type, ...fields });
    },
    error(code, message) {
      conn.errors.push({ code, message });
    },
    close() {},
    /** Decoded messages received since the last call (wire mode only; needs decode). */
    take() {
      const out = conn.frames.slice(conn.cursor).map((f) => dec(f));
      conn.cursor = conn.frames.length;
      return out;
    },
  };
  return conn;
}
