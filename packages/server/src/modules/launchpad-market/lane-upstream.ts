import { observeMetric } from "@blast/core/lib/metrics.ts";
import { MARKET_STREAM_BUDGET as B } from "@blast/core/modules/launchpad-contract/market-stream.ts";
import {
  deploymentMismatch,
  parseInfraProvenance,
  type ExpectedDeployment,
} from "@blast/core/modules/launchpad-contract/provenance.ts";
import { POOL_KEY } from "@blast/core/modules/launchpad-contract/venues.ts";

import type { HomeLanes } from "./home-lanes.ts";
import { Fatal, validateEnvelope, type RelaySocket } from "./stream-relay.ts";

type Frame = Readonly<Record<string, unknown>>;
const encoder = new TextEncoder();
/** The reader's largest inbound frame (blast-infra `protocol::MAX_FRAME_BYTES`). */
const MAX_OPERATION_BYTES = 4_096;
const HANDSHAKE_MS = 10_000;
/** A pool the reader does not know, or refused for good, is asked for again after this. */
const REFUSED_RETRY_MS = 60_000;
/** A pool the reader was too busy to take (`not_ready`, its snapshot slots full) is asked for again sooner. */
const NOT_READY_RETRY_MS = 5_000;
/** The backoff starts over only once a socket has stayed up this long (as the relay's `STABLE_MS`). */
const STABLE_MS = 60_000;
/** Both reader sockets must make market progress inside the same window. */
export const MARKET_STALE_MS = 30_000;

/**
 * The Home lanes' own upstream connection (ours): one socket per hints process, holding every pool the
 * lanes list, apart from the relay's connection that coin pages share. So every lane row streams however
 * many coin pages a process serves, and no coin page waits on a lane topic. Lanes need only each pool's
 * live curve snapshot counts, `coin_stats` and `lifecycle`, which are state: a reconnect resubscribes and the next frame
 * carries the numbers, with no resume or fence. The socket is open only while a tab follows a lane.
 */
export class LaneUpstream {
  readonly #connect: () => RelaySocket;
  readonly #expected: ExpectedDeployment;
  readonly #lanes: Pick<HomeLanes, "stats" | "lifecycle" | "curveSnapshot">;
  readonly #onStale: (stale: boolean) => void;
  #checkpoint = 0;
  // The reader can drain new frames beyond the reported checkpoint. Compare
  // pongs to the previous socket's final cut, never a moving target.
  #priorFrame = 0;
  #socketFrame = 0;
  #modern = false;
  #coveredAtPing = false;
  #progressAt = 0;
  #wanted: readonly string[] = [];
  /** Pools subscribed on the current socket. */
  readonly #held = new Set<string>();
  /** Pools the reader refused: asked for again once their time passes. */
  readonly #refused = new Map<string, number>();
  /**
   * Wanted pools the reader was too busy to take (`not_ready`, as a replacement reader starts). Until each is
   * held again a pong cannot clear staleness: the lane's status covers every row, and these rows get no
   * numbers. A pool refused for good (one the reader does not know) does not hold the lane stale.
   */
  readonly #busy = new Set<string>();
  #socket: RelaySocket | null = null;
  #ready = false;
  #attempt = 0;
  #readyAt = 0;
  #handshake?: ReturnType<typeof setTimeout>;
  #heartbeat?: ReturnType<typeof setInterval>;
  #pongDeadline?: ReturnType<typeof setTimeout>;
  #reopen?: ReturnType<typeof setTimeout>;

  constructor(
    connect: () => RelaySocket,
    expected: ExpectedDeployment,
    lanes: Pick<HomeLanes, "stats" | "lifecycle" | "curveSnapshot">,
    onStale: (stale: boolean) => void,
  ) {
    this.#connect = connect;
    this.#expected = expected;
    this.#lanes = lanes;
    this.#onStale = onStale;
  }

  /** The pools to hold, best first; the reader's topic limit keeps the best. Empty closes the socket. */
  set(pools: readonly string[]): void {
    this.#wanted = pools.slice(0, B.maxTopics);
    if (!this.#wanted.length) return this.#close();
    if (this.#ready) this.#sync();
    else if (!this.#socket && !this.#reopen) this.#open();
  }

  /** Pools held now (for tests and metrics). */
  get held(): ReadonlySet<string> {
    return this.#held;
  }

  stop(): void {
    this.#wanted = [];
    this.#close();
  }

  #sync(): void {
    const now = Date.now();
    const keep = new Set(this.#wanted);
    const gone = [...this.#held].filter((pool) => !keep.has(pool));
    for (const pool of gone) this.#held.delete(pool);
    for (const [pool, at] of this.#refused)
      if (at <= now || !keep.has(pool)) this.#refused.delete(pool);
    const fresh = this.#wanted.filter(
      (pool) => !this.#held.has(pool) && !this.#refused.has(pool),
    );
    if (!this.#held.size) this.#coveredAtPing = false;
    for (const pool of fresh) this.#held.add(pool);
    for (const pool of this.#busy) if (this.#held.has(pool) || !keep.has(pool)) this.#busy.delete(pool);
    if (!this.#held.size && this.#wanted.length) this.#onStale(true);
    this.#send("unsubscribe", gone);
    this.#send("subscribe", fresh);
  }

  /** One operation per frame the reader accepts (4 KiB), as many frames as it takes. */
  #send(op: "subscribe" | "unsubscribe", pools: readonly string[]): void {
    const message = (topics: readonly string[]) =>
      JSON.stringify({ op, topics });
    let topics: string[] = [];
    try {
      for (const pool of pools) {
        const topic = `pool:${pool}`;
        if (
          topics.length &&
          encoder.encode(message([...topics, topic])).byteLength >
            MAX_OPERATION_BYTES
        ) {
          this.#socket?.send(message(topics));
          topics = [];
        }
        topics.push(topic);
      }
      if (topics.length) this.#socket?.send(message(topics));
    } catch {
      this.#lose();
    }
  }

  #open(): void {
    try {
      const socket = this.#connect();
      this.#socket = socket;
      this.#handshake = setTimeout(() => this.#lose(), HANDSHAKE_MS);
      this.#handshake.unref?.();
      socket.onclose = socket.onerror = () => {
        if (this.#socket === socket) this.#lose();
      };
      socket.onmessage = ({ data }) => {
        if (this.#socket === socket) this.#receive(data);
      };
    } catch {
      this.#lose();
    }
  }

  #receive(data: unknown): void {
    let frame: Frame;
    try {
      if (typeof data !== "string" || data.length > B.maxUpstreamFrameChars)
        throw new Error();
      const parsed: unknown = JSON.parse(data);
      if (!parsed || typeof parsed !== "object" || Array.isArray(parsed))
        throw new Error();
      frame = parsed as Frame;
    } catch {
      return this.#lose();
    }
    switch (frame.type) {
      case "hello":
        return this.#greet(frame);
      case "pong":
        return this.#pong(frame.market_checkpoint);
      case "snapshot":
      case "coin_stats":
      case "lifecycle":
        if (this.#ready && this.#apply(frame))
          this.#socketFrame = Math.max(this.#socketFrame, frame.checkpoint as number);
        return;
      case "error":
        return this.#error(frame);
      case "snapshot_unavailable":
        // The reader keeps the pool subscribed (it streams once indexed); lanes need its stats, not a snapshot.
        return;
      case "resync_required":
      case "reconnect":
        return this.#lose();
      default:
        // Trades, candles and the rest are the coin pages' (on the relay's own connection).
        return;
    }
  }

  #greet(frame: Frame): void {
    let foreign = true;
    try {
      foreign = Boolean(
        deploymentMismatch(
          parseInfraProvenance(frame.provenance),
          this.#expected,
        ),
      );
    } catch {
      // An unreadable provenance is foreign.
    }
    if (this.#ready || frame.protocol !== 1 || foreign) return this.#lose();
    clearTimeout(this.#handshake);
    this.#handshake = undefined;
    this.#ready = true;
    this.#readyAt = this.#progressAt = Date.now();
    this.#heartbeat = setInterval(() => this.#ping(), B.heartbeatMs);
    this.#heartbeat.unref?.();
    this.#sync();
    this.#ping();
  }

  /** The reader drains subscribed pool updates before its pong. Carry the last good
   * checkpoint across a reconnect so a lagging replacement cannot declare recovery. */
  #pong(checkpoint: unknown): void {
    if (!this.#ready || this.#pongDeadline === undefined) return;
    clearTimeout(this.#pongDeadline);
    this.#pongDeadline = undefined;
    if (Date.now() - this.#readyAt >= STABLE_MS) this.#attempt = 0;
    if (!this.#modern && checkpoint === undefined) {
      // A legacy replacement can prove catch-up with validated market data.
      // It cannot prove a stall by silence, so keep its socket on a quiet market.
      if (this.#coveredAtPing && this.#socketFrame >= Math.max(this.#checkpoint, this.#priorFrame))
        this.#onStale(false);
      return;
    }
    this.#modern = true;
    if (this.#advanced(checkpoint)) {
      this.#checkpoint = checkpoint;
      this.#progressAt = Date.now();
      if (this.#coveredAtPing) this.#onStale(false);
    } else if (Date.now() - this.#progressAt > MARKET_STALE_MS) {
      // Retry only this shared reader. Keep browser sockets and their other topics intact.
      this.#lose("stalled");
    }
  }

  #advanced(checkpoint: unknown): checkpoint is number {
    return typeof checkpoint === "number" && Number.isSafeInteger(checkpoint)
      && checkpoint > this.#checkpoint && checkpoint >= this.#priorFrame;
  }

  /** Each beat pings, and asks again for pools whose refusal has run out. */
  #ping(): void {
    if (!this.#socket || !this.#ready) return;
    if (this.#refused.size) this.#sync();
    if (!this.#socket || this.#pongDeadline !== undefined) return;
    this.#coveredAtPing = this.#held.size > 0 && !this.#busy.size;
    this.#pongDeadline = setTimeout(() => this.#lose(), 2 * B.heartbeatMs);
    this.#pongDeadline.unref?.();
    try {
      this.#socket.send(JSON.stringify({ op: "ping" }));
    } catch {
      this.#lose();
    }
  }

  /** A well-formed frame on a pool held now; another deployment's ends the socket. */
  #ours(frame: Frame, pool = frame.pool_key): boolean {
    if (
      typeof pool !== "string" ||
      !POOL_KEY.test(pool) ||
      !this.#held.has(pool)
    )
      return false;
    try {
      validateEnvelope(frame, this.#expected);
      return true;
    } catch (error) {
      if (error instanceof Fatal) this.#lose();
      return false;
    }
  }

  /** Only a validated observation accepted by a row proves market progress. */
  #apply(frame: Frame): boolean {
    const checkpoint = frame.checkpoint as number;
    const at = frame.timestamp_ms as number;
    if (frame.type === "snapshot") {
      if (typeof frame.topic !== "string" || !frame.topic.startsWith("pool:blast_curve:")) return false;
      const pool = frame.topic.slice("pool:".length);
      return this.#ours(frame, pool) && this.#lanes.curveSnapshot(pool, frame.summary, checkpoint, at);
    }
    if (!this.#ours(frame)) return false;
    if (frame.type === "coin_stats") return this.#lanes.stats(frame);
    const pool = frame.pool_key as string;
    return frame.replayed !== true && pool.startsWith("blast_curve:")
      && this.#lanes.lifecycle(pool, frame.lifecycle, checkpoint);
  }

  /**
   * An `error` names the topics it answers for: those wait (`not_ready`, a busy reader or a database blip,
   * briefly; anything else a minute). A topicless `not_ready` answers no topic and changes nothing; any
   * other topicless error (a malformed operation) ends the socket.
   */
  #error(frame: Frame): void {
    const error = frame.error;
    const busy =
      !!error &&
      typeof error === "object" &&
      (error as Frame).code === "not_ready";
    if (Array.isArray(frame.topics))
      return this.#refuse(
        frame.topics,
        busy ? NOT_READY_RETRY_MS : REFUSED_RETRY_MS,
        busy,
      );
    if (!busy) this.#lose();
  }

  /** The reader refused these topics: they wait `retry` ms, then the next beat asks again. */
  #refuse(topics: readonly unknown[], retry: number, busy: boolean): void {
    const retryAt = Date.now() + retry;
    for (const topic of topics) {
      if (typeof topic !== "string" || !topic.startsWith("pool:")) continue;
      const pool = topic.slice(5);
      if (!this.#wanted.includes(pool)) continue;
      this.#held.delete(pool);
      this.#refused.set(pool, retryAt);
      if (busy) {
        this.#busy.add(pool);
        // The pong already asked for no longer proves this pool is covered.
        this.#coveredAtPing = false;
      }
    }
    if (this.#wanted.length && !this.#held.size) {
      this.#coveredAtPing = false;
      this.#onStale(true);
    }
  }

  /** The socket failed: reconnect with backoff while the lanes still want pools. */
  #lose(reason = "disconnected"): void {
    const held = this.#held.size;
    this.#closeSocket();
    // Lane rows fall back to the read's cadence until the socket is back: say so (at most once per backoff).
    if (this.#wanted.length && !this.#reopen)
      observeMetric("home_lanes.upstream_lost", {
        reason,
        held,
        wanted: this.#wanted.length,
        attempt: this.#attempt,
      });
    if (!this.#wanted.length || this.#reopen) return;
    const delay =
      Math.min(5_000, 250 * 2 ** this.#attempt++) * (1 + Math.random() / 2);
    this.#reopen = setTimeout(() => {
      this.#reopen = undefined;
      if (this.#wanted.length) this.#open();
    }, delay);
    this.#reopen.unref?.();
    // Install the retry first. A refused broadcast can synchronously change demand.
    this.#onStale(true);
  }

  #close(): void {
    clearTimeout(this.#reopen);
    this.#reopen = undefined;
    this.#attempt = 0;
    this.#refused.clear();
    this.#busy.clear();
    this.#closeSocket();
    this.#checkpoint = this.#priorFrame = 0;
    this.#onStale(false);
  }

  #closeSocket(): void {
    clearTimeout(this.#handshake);
    clearInterval(this.#heartbeat);
    clearTimeout(this.#pongDeadline);
    this.#handshake = this.#heartbeat = this.#pongDeadline = undefined;
    this.#held.clear();
    this.#priorFrame = Math.max(this.#priorFrame, this.#socketFrame);
    this.#socketFrame = 0;
    this.#modern = this.#coveredAtPing = false;
    this.#ready = false;
    const socket = this.#socket;
    this.#socket = null;
    if (!socket) return;
    socket.onclose = socket.onerror = socket.onmessage = null;
    try {
      socket.close();
    } catch {
      // Already closed.
    }
  }
}
