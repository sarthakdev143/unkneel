// Development-only latency simulator (net/index.js configures it in development
// builds alone: in a shipped build it would be a lag switch). Holds frames back
// on their way to and from the socket so prediction, reconciliation and
// interpolation can be exercised at a chosen ping on one machine:
//
//   ?lag=<ms>     extra ROUND-TRIP latency (half is added in each direction)
//   ?jitter=<ms>  extra random delay per frame and direction, uniform 0..jitter
//   ?loss=<pct>   chance per frame of a retransmission stall (the link is TCP:
//                 nothing is ever lost or reordered, a dropped segment only
//                 holds back everything behind it)
//
// Order is always preserved per direction, exactly like the real transport.
// With every value at 0 a frame is delivered synchronously and no timer is
// ever armed, so the simulator costs nothing in normal play.

const MAX_LAG_MS = 2000;
const MAX_JITTER_MS = 1000;
const MAX_LOSS_PCT = 50;
/** TCP's minimum retransmission timeout. */
const RETRANSMIT_MIN_MS = 200;
/** Delivered slots at the front of a lane are dropped once this many have piled up. */
const COMPACT_AT = 64;

function number(q, name, max) {
  const raw = q.get(name);
  if (raw === null || raw.trim() === '') return 0;
  const n = Number(raw);
  return Number.isFinite(n) && n > 0 ? Math.min(n, max) : 0;
}

/**
 * @param {string} search location.search
 * @returns {{lag:number, jitter:number, loss:number}} zeros when absent or invalid
 */
export function parseLatencyParams(search) {
  let q;
  try {
    q = new URLSearchParams(search || '');
  } catch {
    return { lag: 0, jitter: 0, loss: 0 };
  }
  return { lag: number(q, 'lag', MAX_LAG_MS), jitter: number(q, 'jitter', MAX_JITTER_MS), loss: number(q, 'loss', MAX_LOSS_PCT) };
}

/**
 * @param {object} deps
 * @param {() => number} deps.now ms
 * @param {(fn: () => void, ms: number) => any} deps.setTimer
 * @param {(id: any) => void} deps.clearTimer
 * @param {() => number} [deps.random] uniform [0, 1)
 */
export function createLatencySim({ now, setTimer, clearTimer, random = Math.random }) {
  let lag = 0;
  let jitter = 0;
  let loss = 0;
  const makeLane = () => ({ queue: [], head: 0, lastDue: 0, timer: null });
  /** 0 = client to server, 1 = server to client. */
  const lanes = [makeLane(), makeLane()];

  function flush(lane) {
    const t = now() + 0.5;
    while (lane.head < lane.queue.length && lane.queue[lane.head].due <= t) {
      const item = lane.queue[lane.head];
      // Let go of the frame: at a steady lag the lane is never empty, so it is never reset as a whole.
      lane.queue[lane.head++] = undefined;
      item.fn(item.arg);
    }
    if (lane.head >= lane.queue.length) {
      lane.queue.length = 0;
      lane.head = 0;
    } else {
      if (lane.head >= COMPACT_AT) {
        lane.queue.splice(0, lane.head);
        lane.head = 0;
      }
      arm(lane);
    }
  }

  function arm(lane) {
    if (lane.timer !== null || lane.head >= lane.queue.length) return;
    lane.timer = setTimer(() => {
      lane.timer = null;
      flush(lane);
    }, Math.max(0, lane.queue[lane.head].due - now()));
  }

  return {
    UP: 0,
    DOWN: 1,
    /** @param {{lag?:number, jitter?:number, loss?:number}} cfg */
    configure(cfg) {
      lag = Math.min(Math.max(0, Number(cfg.lag) || 0), MAX_LAG_MS);
      jitter = Math.min(Math.max(0, Number(cfg.jitter) || 0), MAX_JITTER_MS);
      loss = Math.min(Math.max(0, Number(cfg.loss) || 0), MAX_LOSS_PCT);
    },
    getConfig: () => ({ lag, jitter, loss }),
    isActive: () => lag > 0 || jitter > 0 || loss > 0,
    /**
     * Deliver `fn(arg)` after this direction's simulated delay, never before
     * anything pushed earlier in the same direction.
     * @param {0|1} dir @param {(arg: any) => void} fn @param {any} arg
     */
    push(dir, fn, arg) {
      const lane = lanes[dir];
      const idle = lane.head >= lane.queue.length;
      if (idle && lag <= 0 && jitter <= 0 && loss <= 0) {
        fn(arg);
        return;
      }
      let delay = lag / 2 + (jitter > 0 ? random() * jitter : 0);
      if (loss > 0 && random() * 100 < loss) delay += Math.max(RETRANSMIT_MIN_MS, lag);
      const due = Math.max(lane.lastDue, now() + delay);
      lane.lastDue = due;
      lane.queue.push({ due, fn, arg });
      arm(lane);
    },
    /** Drop everything in flight (the socket is gone). */
    clear() {
      for (const lane of lanes) {
        if (lane.timer !== null) clearTimer(lane.timer);
        lane.timer = null;
        lane.queue.length = 0;
        lane.head = 0;
        lane.lastDue = 0;
      }
    },
    pending: () => lanes[0].queue.length - lanes[0].head + lanes[1].queue.length - lanes[1].head,
    /** Slots the two lanes hold on to, delivered or not (stays small however long a connection lasts). */
    retained: () => lanes[0].queue.length + lanes[1].queue.length,
  };
}
