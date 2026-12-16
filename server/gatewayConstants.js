// The gateway's policy constants (Tier 5.7), shared by the Node gateway
// (server/gateway.js) and the Durable Object host (fps-server/src/GameRoom.js)
// so the two transports can never drift apart. Kept out of gateway.js itself:
// importing the gateway would pull the Node-only `ws` package into the Worker
// bundle.

/** A socket that has not said hello after this long is closed. */
export const HELLO_TIMEOUT_MS = 10000;
/** The close code of a policy refusal (bad hello, abuse). */
export const CLOSE_POLICY = 1008;
/** After a connection was closed for abuse its address gets no new socket for this long. */
export const ABUSE_REFUSE_MS = 30000;
/**
 * New sockets one counted address may open: [sockets, window ms]. Twelve players behind one NAT
 * reconnecting a few times a minute fit; a connect / hello / close loop does not (I1).
 */
export const CONNECTS_PER_ADDRESS = Object.freeze([60, 60000]);
/** Sockets the gateway accepts at once (createGateway's default cap). */
export const GATEWAY_MAX_CONNECTIONS = 512;
/** Sockets one counted address may hold at once (createGateway's default cap). */
export const GATEWAY_MAX_PER_ADDRESS = 32;
/** `welcome.accounts` of a server running without the accounts service. */
export const NO_ACCOUNTS = Object.freeze({ google: '', dev: false, support: '' });
