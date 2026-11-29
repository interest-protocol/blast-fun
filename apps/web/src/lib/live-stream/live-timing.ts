/**
 * Chain-to-screen timing for live market frames (plan PR 1.2). One tab in ten
 * measures; each minute it sends p50/p95 per hop in one beacon.
 *
 * - Engine hops come from `provenance.hops` (protocol.md section 4), and the
 *   relay adds `relay_ms`.
 * - Browser receipt and paint (after `requestAnimationFrame`) are on the
 *   browser clock. They join the server clocks through the socket's
 *   ping/pong: the sample with the smallest round trip gives the offset.
 *   Without an offset yet the cross-clock hops are skipped.
 */

export const LIVE_TIMING_PATH = "/api/launchpad/market/timing";
/**
 * One tab in ten: 1,000 beacons a minute at 10,000 tabs, 16.7 requests a
 * second. One in a hundred was too few to produce a single report.
 */
export const TIMING_SAMPLE_RATE = 0.1;
export const TIMING_REPORT_MS = 60_000;
/** Pings at 1, 6 and 11 s after a socket opens, then once a minute: the server closes on two within a second, so a stalled pair must not reach it together. */
const PING_DELAYS_MS = [1_000, 5_000, 5_000];
/** A socket still connecting is retried this often, at most `PING_RETRIES` times. */
const PING_RETRY_MS = 1_000;
const PING_RETRIES = 15;
const PING_EVERY_MS = 60_000;
/** A hop longer than this is a replayed or stale frame, not a live one. */
const MAX_HOP_MS = 120_000;
/**
 * At most one timed frame per quarter second per tab. A pool's `market` and
 * `stats` frames can both land on one checkpoint, and a burst arrives after a
 * resume; timing every frame would cost a second `JSON.parse` and a
 * `requestAnimationFrame` each, on the screen this lane exists to make faster.
 * Four a second is the ceiling, not the yield: a coin that trades every few
 * seconds gives ten or twenty samples a minute, where the nearest-rank p95 is
 * simply the slowest one. A burst counts once, so a catch-up run of late
 * frames is weighted by the time it spans, not by how many frames it held.
 */
const FRAME_THROTTLE_MS = 250;
/**
 * Frames are not timed for this long after the recorder is handed a socket.
 * That is at construction, not at open, because the relay's source hands the
 * socket over in the `WebSocket` constructor's own turn. On connect the
 * relay replays its resume ring, up to 120 s of trades, with their original
 * `timestamp_ms`. Those are live frames by every test the recorder can apply
 * (`MAX_HOP_MS` lets a 120 s age through), so timing them would report a tab's
 * own reconnect as pipeline latency and wreck the p95.
 *
 * It is deliberately a window after connect rather than a ceiling on the
 * measurement: a stalled pipeline genuinely puts an old number on screen and
 * must count, and dropping slow frames by age would quietly flatter the p95 in
 * exactly the case this lane exists to catch. `MAX_HOP_MS` is still an outer
 * bound on every segment, so a stall past two minutes is recorded only up to
 * the point where a frame's own age stops being plausible.
 */
const RESUME_GRACE_MS = 3_000;
/**
 * A wall clock this far from where it was when the current clock offset was
 * taken has stepped or been slewed, rather than run: NTP, a resume from sleep,
 * or a user changing the clock.
 *
 * The two thresholds are not symmetric, because the two directions are not the
 * same evidence. The monotonic clock never goes backwards, so the wall clock
 * falling behind it can only be the wall clock moving back, and a few
 * milliseconds of clock coarsening is the whole error budget — be strict.
 * Running ahead of it has an innocent cause: on some platforms
 * `performance.now()` pauses while the machine sleeps, so a resume reads as the
 * wall clock jumping forward when it was right all along. Dropping the offset
 * there costs nothing but a few seconds of samples, so there is no reason to
 * be twitchy about it either; a quarter of a second is well under the hop this
 * measurement reports and well over any coarsening.
 *
 * Both are measured against the offset's own epoch rather than the last look,
 * so a correction applied as a slow slew — which is what a time daemon does
 * instead of stepping — adds up until it is noticed, instead of hiding in
 * instalments no single look can see.
 */
export const CLOCK_STEP_FORWARD_MS = 250;
const CLOCK_STEP_BACK_MS = 50;
/**
 * A ping answered this late tells us nothing useful: the offset it yields is
 * uncertain by half the round trip, which is already most of the hop being
 * measured. A ping tied to a previous clock is discarded separately.
 */
const MAX_PING_RTT_MS = 1_000;
const MAX_SAMPLES = 1_000;

function clockStepped(fromSkew: number, toSkew: number): boolean {
  const change = toSkew - fromSkew;
  return change > CLOCK_STEP_FORWARD_MS || change < -CLOCK_STEP_BACK_MS;
}

export const TIMING_SEGMENTS = ["intake", "market", "reader", "hints", "wire", "paint", "chain"] as const;
export type TimingSegment = (typeof TIMING_SEGMENTS)[number];
export type HopStats = Readonly<{ n: number; p50: number; p95: number }>;
export type TimingReport = Readonly<{
  transport: "socket";
  offset_rtt_ms: number | null;
  hops: Partial<Record<TimingSegment, HopStats>>;
}>;

/** Nearest-rank percentile of an ascending list. */
export function percentile(sorted: readonly number[], q: number): number {
  return sorted[Math.min(sorted.length - 1, Math.max(0, Math.ceil(q * sorted.length) - 1))]!;
}

/** Keeps the ping/pong sample with the smallest round trip: its offset is off by at most rtt/2. */
export class ClockOffset {
  #best: { rtt: number; offset: number } | null = null;

  sample(sentMs: number, serverMs: number, receivedMs: number): boolean {
    const rtt = receivedMs - sentMs;
    if (!(rtt >= 0) || rtt > MAX_PING_RTT_MS || !Number.isFinite(serverMs)) return false;
    if (this.#best && this.#best.rtt <= rtt) return false;
    this.#best = { rtt, offset: serverMs - (sentMs + rtt / 2) };
    return true;
  }

  /** Server time minus browser time, or null before the first pong. */
  get offset(): number | null {
    return this.#best?.offset ?? null;
  }

  get rtt(): number | null {
    return this.#best?.rtt ?? null;
  }
}

type Stamps = Readonly<{ timestampMs: unknown; hops: unknown }>;

/** Per-hop durations of one frame; `offset` is server minus browser time. */
export function frameSegments(stamps: Stamps, receiptMs: number, paintMs: number, offset: number | null): Partial<Record<TimingSegment, number>> {
  const hops = stamps.hops && typeof stamps.hops === "object" ? (stamps.hops as Record<string, unknown>) : {};
  const at = (key: string) => (typeof hops[key] === "number" ? (hops[key] as number) : null);
  const span = (from: number | null, to: number | null) => (from === null || to === null ? null : to - from);
  const server = (browserMs: number) => (offset === null ? null : browserMs + offset);
  const timestamp = typeof stamps.timestampMs === "number" ? stamps.timestampMs : null;
  const values: Record<TimingSegment, number | null> = {
    intake: span(at("arrived_ms"), at("intake_committed_ms")),
    market: span(at("intake_committed_ms"), at("written_ms")),
    reader: span(at("written_ms"), at("picked_ms")),
    hints: span(at("picked_ms"), at("relay_ms")),
    wire: span(at("relay_ms"), server(receiptMs)),
    paint: paintMs - receiptMs,
    chain: span(timestamp, server(paintMs)),
  };
  const segments: Partial<Record<TimingSegment, number>> = {};
  for (const segment of TIMING_SEGMENTS) {
    const value = values[segment];
    if (value !== null && Number.isFinite(value) && value >= 0 && value <= MAX_HOP_MS) segments[segment] = Math.round(value);
  }
  return segments;
}

const stats = (value: unknown): value is HopStats => {
  if (!value || typeof value !== "object") return false;
  const { n, p50, p95 } = value as Record<string, unknown>;
  const ms = (x: unknown) => Number.isInteger(x) && (x as number) >= 0 && (x as number) <= MAX_HOP_MS;
  return Number.isInteger(n) && (n as number) > 0 && (n as number) <= MAX_SAMPLES && ms(p50) && ms(p95) && Object.keys(value).length === 3;
};

/** The beacon body, or null: only known hops, small integers, nothing else. */
export function parseTimingReport(body: unknown): TimingReport | null {
  if (!body || typeof body !== "object" || Array.isArray(body)) return null;
  const { transport, offset_rtt_ms: rtt, hops } = body as Record<string, unknown>;
  if (transport !== "socket") return null;
  if (rtt !== null && !(Number.isInteger(rtt) && (rtt as number) >= 0 && (rtt as number) <= 60_000)) return null;
  if (!hops || typeof hops !== "object" || Array.isArray(hops)) return null;
  const entries = Object.entries(hops);
  if (!entries.length || entries.some(([key, value]) => !(TIMING_SEGMENTS as readonly string[]).includes(key) || !stats(value))) return null;
  return { transport, offset_rtt_ms: rtt as number | null, hops: hops as TimingReport["hops"] };
}

export type TimingSocket = Readonly<{ send(text: string): boolean }>;

export type LiveTimingDependencies = Readonly<{
  now: () => number;
  /**
   * A clock that only moves forward and that a clock change does not touch
   * (`performance.now`). It is not compared with server time; it is the only
   * way to tell a wall-clock step from time passing. It does not always run at
   * the rate of real time: on some platforms it pauses while the machine
   * sleeps, which is why a forward jump is treated as the cheap case rather
   * than as proof the wall clock is wrong.
   */
  monotonic: () => number;
  schedule: (run: () => void, ms: number) => void;
  afterPaint: (run: () => void) => void;
  /** Hidden tabs do not paint: their frames would record the hidden time as paint. */
  visible: () => boolean;
  send: (path: string, body: string) => void;
}>;

/** One tab's recorder; sampling is the caller's choice. */
export function createLiveTiming(deps: LiveTimingDependencies) {
  let clock = new ClockOffset();
  const samples = new Map<TimingSegment, number[]>();
  let socket: TimingSocket | null = null;
  let pendingPing: { sent: number; skew: number } | null = null;
  let lastFrameMs = Number.NEGATIVE_INFINITY;
  let timeFromMs = Number.POSITIVE_INFINITY;
  let graceEpoch = 0;
  /** Wall clock minus monotonic clock when the current offset's epoch began. */
  let epochSkewMs: number | null = null;
  /** The widest round trip behind any sample in the current window. */
  let windowRttMs: number | null = null;

  const ping = (current: TimingSocket, step: number, retries = 0) => {
    if (socket !== current) return;
    const sent = deps.now();
    const skew = look(sent);
    if (!current.send(JSON.stringify({ op: "ping", t: sent }))) {
      if (retries < PING_RETRIES) deps.schedule(() => ping(current, step, retries + 1), PING_RETRY_MS);
      return;
    }
    pendingPing = { sent, skew };
    deps.schedule(() => ping(current, step + 1), PING_DELAYS_MS[step + 1] ?? PING_EVERY_MS);
  };
  const report = () => {
    deps.schedule(report, TIMING_REPORT_MS);
    const hops: Partial<Record<TimingSegment, HopStats>> = {};
    for (const [segment, values] of samples) {
      if (!values.length) continue;
      values.sort((a, b) => a - b);
      hops[segment] = { n: values.length, p50: percentile(values, 0.5), p95: percentile(values, 0.95) };
    }
    samples.clear();
    // The offset in force when these samples were taken, not the one in force
    // now: a reconnect or a clock step inside the window replaces the clock,
    // and reporting the new one would attach a fresh round trip to numbers the
    // old one measured — or `null` to numbers that were measured well.
    const rtt = windowRttMs;
    windowRttMs = null;
    if (!Object.keys(hops).length) return;
    deps.send(LIVE_TIMING_PATH, JSON.stringify({ transport: "socket", offset_rtt_ms: rtt === null ? null : Math.round(rtt), hops }));
  };
  deps.schedule(report, TIMING_REPORT_MS);

  /**
   * Notice a wall-clock step, in either direction, and clear what it strands.
   *
   * `now` is the wall clock, which NTP, a resume from sleep or a user can step
   * either way. A step is not time passing, and nothing the recorder holds
   * survives one:
   *
   * - A sample already in flight spans both clocks, so the paint callback
   *   looks again and abandons the sample if the clock was replaced under it.
   * - Both deadlines are wall-clock stamps. A backward step strands them in
   *   the future, and gating on a stranded one would silence the tab for the
   *   size of the step, however large.
   * - The offset keeps whichever ping had the shortest round trip, so it is
   *   sticky by design and a stale one outlives many pongs. A forward step
   *   leaves it wrong by the size of the step in the direction that inflates
   *   `chain`, which is the number this lane exists to publish. One tab can
   *   then own the board's p95.
   *
   * So measure the wall clock against the monotonic clock, which a clock
   * change does not touch, and treat a jump in the distance between them as a
   * step. That catches a forward step, which no comparison of wall-clock
   * readings can, and a backward step smaller than the gap since the last
   * look, which the earlier check also missed. Drop the offset rather than
   * keep it:
   * `frameSegments` then omits the cross-clock segments until this socket's
   * next ping answers, which is better than a wrong `chain`.
   *
   * A clock change invalidates an outstanding ping as well as a pending paint.
   */
  const look = (at: number) => {
    const skew = at - deps.monotonic();
    if (epochSkewMs !== null && clockStepped(epochSkewMs, skew)) {
      lastFrameMs = Number.NEGATIVE_INFINITY;
      clock = new ClockOffset();
      pendingPing = null;
      timeFromMs = at + RESUME_GRACE_MS;
      epochSkewMs = skew;
    } else if (epochSkewMs === null) epochSkewMs = skew;
    return skew;
  };

  /** Skip the replay that follows a connect or a fence. */
  const grace = (at = deps.now()) => {
    graceEpoch += 1;
    look(at);
    timeFromMs = at + RESUME_GRACE_MS;
  };

  return {
    /** A new socket carries this tab's stream; it gets the clock pings. */
    socket(next: TimingSocket): void {
      socket = next;
      // Another instance, a sleep or a clock step: the old offset may no longer
      // hold. Let grace notice a step before the next ping recalibrates.
      clock = new ClockOffset();
      pendingPing = null;
      grace();
      deps.schedule(() => ping(next, 0), PING_DELAYS_MS[0]!);
    },
    /**
     * A `status` frame. Only a fence re-arms the skip: a fence is about to
     * replay its ring and re-send its cached `stats` in the same turn, and
     * those carry their original `timestamp_ms`, so the grace has to start
     * again here and not only when a socket opens. A fence follows a
     * subscribe, a resume, a pool added to a live socket, or a refence, so
     * this costs a few seconds of samples a handful of times per tab.
     *
     * `status` is not only a fence, which is why the state is read. The relay
     * also broadcasts `stale` after 30 s without engine progress and `fresh`
     * when it moves again — and it sends `fresh` *before* delivering the
     * backlog that recovery produced. Re-arming on that would skip the whole
     * stall, so the board would show a healthy p95 straight through the one
     * incident it exists to show. Only a real fence carries `live`.
     */
    fence(data: string | undefined): void {
      try {
        const { state } = JSON.parse(data ?? "") as { state?: unknown };
        if (state === "live") grace();
      } catch { /* a malformed status is not a fence */ }
    },
    pong(data: string | undefined): void {
      try {
        const { t, server_ms: serverMs } = JSON.parse(data ?? "") as { t?: unknown; server_ms?: unknown };
        if (typeof t !== "number" || typeof serverMs !== "number") return;
        const received = deps.now();
        const skew = look(received);
        const ping = pendingPing;
        if (!ping || t !== ping.sent) return;
        pendingPing = null;
        if (clockStepped(ping.skew, skew)) return;
        if (clock.sample(t, serverMs, received)) epochSkewMs = skew;
      } catch { /* a malformed pong is just not a sample */ }
    },
    /**
     * One live frame carrying `timestamp_ms` and `provenance`: the chart's
     * `market` frame and a coin's `stats` frame both do. `chain` needs only
     * `timestamp_ms` and the clock offset, so it is recorded whether or not
     * the reader is sending `provenance.hops`.
     */
    frame(data: string | undefined): void {
      if (!deps.visible()) return;
      const receipt = deps.now();
      // A clock step takes the grace again and clears what it stranded; see `look`.
      const receiptSkew = look(receipt);
      if (receipt < timeFromMs) return;
      if (receipt - lastFrameMs < FRAME_THROTTLE_MS) return;
      lastFrameMs = receipt;
      let stamps: Stamps;
      try {
        const frame = JSON.parse(data ?? "") as { timestamp_ms?: unknown; provenance?: { hops?: unknown } };
        stamps = { timestampMs: frame.timestamp_ms, hops: frame.provenance?.hops };
      } catch {
        return;
      }
      const receiptClock = clock;
      const receiptGrace = graceEpoch;
      deps.afterPaint(() => {
        if (!deps.visible() || receiptGrace !== graceEpoch) return;
        // The step may have landed between the receipt and this callback, in
        // which case the two ends of every segment sit on different clocks.
        const paintMs = deps.now();
        const paintSkew = look(paintMs);
        if (clock !== receiptClock || clockStepped(receiptSkew, paintSkew)) return;
        const rtt = clock.rtt;
        for (const [segment, value] of Object.entries(frameSegments(stamps, receipt, paintMs, clock.offset)) as [TimingSegment, number][]) {
          let list = samples.get(segment);
          if (!list) samples.set(segment, (list = []));
          if (list.length >= MAX_SAMPLES) continue;
          list.push(value);
          if ((segment === "wire" || segment === "chain") && rtt !== null) {
            windowRttMs = Math.max(windowRttMs ?? rtt, rtt);
          }
        }
      });
    },
  };
}

