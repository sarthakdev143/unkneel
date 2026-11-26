// Clock synchronisation filter (CONTRACT 2.3, 9.2): turns ping / pong round
// trips into an estimate of the server clock that is accurate, never jumps
// for ordinary network noise and still follows a real change quickly.
//
// offset = serverTime - clientTime. Each pong gives one sample whose error is
// bounded by half its round trip, so the sample with the LOWEST round trip of
// the last 10 is the best one: that is the target. The offset in use slews
// toward the target at a few percent of real time, so `serverNow()` stays
// strictly monotonic and interpolation time never steps; only a difference no
// network noise can explain (a restarted server, a laptop that slept) snaps.
//
// Pure: no DOM, no timers. Every method takes the client time it happens at.

/** Samples kept; the target is the lowest-RTT one among them. */
export const CLOCK_WINDOW = 10;
/** Round trips above this are discarded (a stalled tab, not a measurement). */
const MAX_RTT_MS = 5000;
/** A target this far from the offset in use cannot be noise: adopt it at once. */
const SNAP_MS = 250;
/** Beyond this the offset is clearly off and is corrected at the fast rate. */
const FAST_SLEW_ABOVE_MS = 50;
/** Offset correction per millisecond of real time (3%: invisible in remote motion). */
const SLEW = 0.03;
const FAST_SLEW = 0.12;
/**
 * A first sample with a round trip above this is not trusted on its own (its error can be half of
 * that, typically a page that was busy loading when the pong came in): the clock stays unsynced
 * until a better sample arrives or this many have been seen, whichever is first.
 */
const TRUSTED_RTT_MS = 350;
const UNTRUSTED_SAMPLES = 4;
const PING_SMOOTHING = 0.2;
/**
 * The displayed ping is the median of this many latest round trips. A mean of 1 Hz samples showed
 * one pong that came back late (a busy page or machine: hundreds of ms against a 1 ms localhost
 * link) as tens of ms of "ping" for ten seconds; the jitter still shows the spread.
 */
export const PING_SAMPLES = 5;

export function createClockSync() {
  const rtts = new Float64Array(CLOCK_WINDOW);
  const offsets = new Float64Array(CLOCK_WINDOW);
  const recent = new Float64Array(PING_SAMPLES);
  const sorted = new Float64Array(PING_SAMPLES);
  let count = 0;
  let total = 0;
  /** Samples in the shown round trip since it last started over (resetPing). */
  let pingTotal = 0;
  let head = 0;
  let synced = false;
  let offset = 0;
  let target = 0;
  let slewedAt = 0;
  let ping = 0;
  let jitter = 0;
  let bestRtt = 0;

  /** Move the offset in use toward the target for the real time that has passed. */
  function slew(now) {
    const dt = now - slewedAt;
    if (dt <= 0) return;
    slewedAt = now;
    const diff = target - offset;
    if (diff === 0) return;
    const rate = Math.abs(diff) > FAST_SLEW_ABOVE_MS ? FAST_SLEW : SLEW;
    const step = dt * rate;
    offset = Math.abs(diff) <= step ? target : offset + Math.sign(diff) * step;
  }

  return {
    reset() {
      count = 0;
      total = 0;
      pingTotal = 0;
      head = 0;
      synced = false;
      offset = 0;
      target = 0;
      slewedAt = 0;
      ping = 0;
      jitter = 0;
      bestRtt = 0;
    },

    /**
     * One answered ping.
     * @param {number} sentAt client time the ping left (the `clientTime` echoed by the pong)
     * @param {number} serverTime the server clock when it answered
     * @param {number} now client time the pong arrived
     * @returns {boolean} false when the sample was unusable
     */
    addSample(sentAt, serverTime, now) {
      const rtt = now - sentAt;
      if (!(rtt >= 0) || rtt > MAX_RTT_MS || !Number.isFinite(serverTime)) return false;
      // Settle the time that has passed against the OLD target first: a new target takes effect from now on.
      if (synced) slew(now);
      rtts[head] = rtt;
      offsets[head] = serverTime + rtt / 2 - now;
      head = (head + 1) % CLOCK_WINDOW;
      if (count < CLOCK_WINDOW) count += 1;
      total += 1;
      let best = 0;
      for (let i = 1; i < count; i++) if (rtts[i] < rtts[best]) best = i;
      bestRtt = rtts[best];
      target = offsets[best];
      jitter = pingTotal === 0 ? 0 : jitter + (Math.abs(rtt - ping) - jitter) * PING_SMOOTHING;
      pingTotal += 1;
      recent[(pingTotal - 1) % PING_SAMPLES] = rtt;
      const n = Math.min(pingTotal, PING_SAMPLES);
      for (let i = 0; i < n; i++) sorted[i] = recent[i];
      sorted.subarray(0, n).sort();
      ping = n % 2 === 1 ? sorted[(n - 1) / 2] : (sorted[n / 2 - 1] + sorted[n / 2]) / 2;
      if (!synced && bestRtt > TRUSTED_RTT_MS && total < UNTRUSTED_SAMPLES) return true;
      if (!synced || Math.abs(target - offset) > SNAP_MS) offset = target;
      synced = true;
      slewedAt = now;
      return true;
    },

    /** Estimated server ms at client time `now`; 0 before the first sample. */
    serverNow(now) {
      if (!synced) return 0;
      slew(now);
      return now + offset;
    },

    /**
     * The shown round trip and its jitter start over from the best round trip of the window (load-3: pongs a
     * busy page handled late, a CrazyGames boot with its socket open, read as hundreds of ms); the clock's own
     * window is kept. The next samples make the median afresh.
     */
    resetPing() {
      pingTotal = 0;
      ping = bestRtt;
      jitter = 0;
    },

    isSynced: () => synced,
    /** Round trip, ms: the median of the last PING_SAMPLES. */
    getPing: () => ping,
    /** Smoothed absolute deviation of the round trip, ms. */
    getJitter: () => jitter,
    /** Lowest round trip in the window, ms (the quality of the current target). */
    getBestRtt: () => bestRtt,
    getOffset: () => offset,
    getTargetOffset: () => target,
    getSampleCount: () => total,
  };
}
