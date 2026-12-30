import { compareEventCursors } from "@blast/core/modules/launchpad-contract/cursor.ts";
import { WORKLOAD_ROUTES } from "@blast/core/modules/read-routing/resources.ts";
import type { Section } from "@blast/core/modules/launchpad-contract/section.ts";
import type { ExpectedDeployment } from "@blast/core/modules/launchpad-contract/provenance.ts";
import type { MigrationMarker, PoolCandlePage } from "@blast/core/modules/launchpad-contract/venue-history.ts";

import { cursorCheckpoint, tabMarketStream, type FenceDetail, type MarketStreamHub, type MarketStreamState, type MarketStreamSubscription } from "../market-stream-hub.ts";
import { SLOW_READ_MS } from "../blast-infra-browser.ts";
import { RETURN_MS } from "../stream-prices.ts";
import type { ChartPoolRead, NewestTrade, StreamChartPage } from "./chart-client.ts";
import { continueLive, applyChartFrame, chartPriceRemaining, sameChartMigration, type ChartFrame } from "./chart-live-model.ts";
import { atBatchEnd } from "../paced-source.ts";
import { chartPriceRead, publishChartPrice, type ChartPriceRead, type KnownChartPrice } from "./chart-live-price.ts";
import type { ChartRequest } from "./chart-model.ts";
import { PublicError } from "#web/lib/errors.ts";

export type ChartStreamStatus = "connecting" | "streaming" | "recovering" | "reconnecting" | "unavailable" | "paused";
type Pool = {
  fence: number | null;
  /** The checkpoint a history read must reach to start the stream: after it, every pool event arrives as a frame. */
  reach: number | null;
  cutoff: number | null;
  priceMissing: boolean;
  cancelPriceExpiry: (() => void) | null;
  /** The published price or confirmed absence depends on the live stream covering the pool. */
  priceHeld: boolean;
  /** A price is published for the pool now. */
  priced: boolean;
  /** The published price outlived its socket: it stays until its one deadline, whatever state, failed read or further drop comes first. */
  priceKept: boolean;
  /** That deadline, which the next stream keeps to. */
  keptUntil: number;
  /** The price the chart's last stream ended on, until this one's history reaches that trade. */
  newer: KnownChartPrice | null;
  /** Without a fence, history from before this may miss a trade: it confirms no price. */
  proof: Proof;
  /** The newest point any history, trade or fence told this chart of, whatever its candle size: a price from before it is not the price now. */
  seen: Point;
  /** The newest trade known to have no price. */
  unpriced: Point;
  /** The newest trade announced without its details. Candles leave a trade without a price out, so history that reaches it does not say whether it has one. */
  announced: Point;
  /** The pool's newest trade is being read, or will be as soon as it may be asked for again. */
  finding: boolean;
  /** Its newest trade is known among all up to this checkpoint. */
  listed: number;
  /** The history on screen, with the trades added since, holds every trade up to this checkpoint. */
  held: number;
  /** The last event of a replay still coming: until then its frames follow one another with none missing. */
  through: Point | null;
  /** The newest trade known to have a price, or an event the stream says the price from. */
  pricedAt: Point;
  /** While the price is missing: history from this checkpoint on holds a priced trade heard of since. */
  pricedFrom: number;
  page: PoolCandlePage | null;
  section: Section<PoolCandlePage> | null;
  loading: boolean;
  /** When the read in flight, or the last one, started. */
  readAt: number;
  buffered: { frame: ChartFrame; chars: number }[];
  retryAttempts: number;
  cancelRetry: (() => void) | null;
  inflight: Promise<void> | null;
  /** The checkpoint of the last history read while no stream frame or reconnect has changed its page since. */
  untouched: number | null;
  /** Bumped when the pool loses its fence: reads started before it are void. */
  generation: number;
  /** The pool's state on the tab's stream; null before the hub names one. */
  state: MarketStreamState | null;
  /** When live data ended for a tab out of sight. Its history and price stay, unseen, until it is shown again. */
  parkedAt: number | null;
  /** The stream left the pool since its last fence: reads that failed or seem lost from then do not delay the next fence's. */
  away: boolean;
  /** A read of the pool was voided before it settled: the host must not answer the next one with it. */
  voided: boolean;
};
/** The last checkpoint the stream told of, and when live data last ended. */
type Proof = Readonly<{ checkpoint: number; timestampMs: number }>;
/** How long an opening may refresh older candles before the chart says so in view. */
export const OPENING_REFRESH_MS = 800;

const NO_DOUBT: Proof = { checkpoint: 0, timestampMs: 0 };
/** One event, or with no cursor the whole checkpoint. */
type Point = Readonly<{ checkpoint: number; cursor: string | null }>;
const START: Point = { checkpoint: -1, cursor: null };
type Options = Readonly<{
  pools: readonly string[];
  /** The coin the pools trade, so coin screens can follow this stream (see `MarketStreamHub.observe`). */
  coin?: string;
  expected: ExpectedDeployment | null;
  migration: () => MigrationMarker | null;
  request: () => ChartRequest;
  /**
   * `recoveryCheckpoint`: the checkpoint a read must reach to start the stream, or null when none is due.
   * `supersedes`: an earlier read of this pool still runs and may never settle, so do not join it.
   */
  load: (poolKey: string, recoveryCheckpoint: number | null, supersedes: boolean) => Promise<ChartPoolRead>;
  /** The pool's newest trade through at least `checkpoint`, asked only when one was announced and its details never came. Left out where the history is the pool's own trades. */
  newestTrade?: (poolKey: string, checkpoint: number) => Promise<NewestTrade>;
  pollMs?: () => number | false;
  /** False: no history poll while the stream is live on the chart's pools; the stream brings every change. */
  livePolls?: boolean;
  retryReadErrors?: boolean;
  /** `settled`: the page is as a read brought it. False once the stream added a trade to it. */
  onSection: (poolKey: string, section: Section<PoolCandlePage>, migration: MigrationMarker | null, settled?: boolean) => void;
  onStatus?: (status: ChartStreamStatus) => void;
  /** A fresh trade in a followed pool, before the next paint combines its price with later ones. */
  onTradePrice?: (price: string, at: number) => void;
  /** Each pool's price when the chart's last stream stopped: a chart that changes candle size never goes back to an older one. */
  lastPrices?: LastPrices;
  /** The checkpoint of trades the chart has shown from elsewhere, or -1: until its history reaches it or a trade passes it, the newest close is an older price. */
  shownFrom?: (poolKey: string) => number;
  hub?: MarketStreamHub | null;
  visible?: () => boolean;
  schedule?: (run: () => void, ms: number) => () => void;
  publish?: (run: () => void) => () => void;
  random?: () => number;
  now?: () => number;
  /** Milliseconds that no change of the browser's clock moves. */
  uptime?: () => number;
}>;

/** A read as the chart shows it: Live's goes on from the candles it had. */
function continued(held: PoolCandlePage | null, read: PoolCandlePage, section: Section<PoolCandlePage>) {
  const page = continueLive(held, read);
  return { page, section: page !== read && section.state === "available" ? { ...section, data: page } : section };
}

/** A price without live data behind it ends when a source this far behind would end it. */
const KEPT_PRICE_MS = WORKLOAD_ROUTES.market.maxLagMs;

/**
 * How much longer a price may stay on a page in view whose live data ended `age` ms ago. A page silent for longer than
 * the limit was not watched meanwhile, as after a computer slept: it gets the whole limit, as a tab shown again does.
 */
function keptFor(age: number): number {
  return age > KEPT_PRICE_MS ? KEPT_PRICE_MS : Math.max(RETURN_MS, KEPT_PRICE_MS - age);
}
/** Frames one pool may hold while its history read runs; past either bound the pool is fenced again. */
const MAX_BUFFER_FRAMES = 128;
const MAX_BUFFER_CHARS = 65_536;
/** Between two reads of a pool's newest trade, whatever the stream tells of meanwhile. */
const FIND_AGAIN_MS = 6_000;
/** After one that failed, or came from a server behind what was asked: the pace of the history polls. */
const FIND_LATER_MS = 15_000;

/**
 * Each pool's last price, the pools whose newest trade has none with the checkpoint that ends it (`missing`), when a
 * price with no live data behind it ends (`until`), what its history must reach to confirm a price (`proof`), the
 * newest point known (`seen`), the newest trades without a price (`unpriced`) and with one (`pricedAt`), and the newest
 * one announced without its details (`announced`), and up to where its list of trades was read (`listed`): the stream that hears of it writes it here for the next. When the pool's
 * newest trade may be asked for again (`findAfter`) is shared, as an answer to the last stream can come after the next has begun.
 */
export type LastPrices = Map<string, KnownChartPrice> & { missing?: Map<string, number>; until?: Map<string, number>; proof?: Map<string, Proof>; seen?: Map<string, Point>; unpriced?: Map<string, Point>; pricedAt?: Map<string, Point>; announced?: Map<string, Point>; listed?: Map<string, number>; findAfter?: Map<string, number> };

/** The chart's word for the hub's summary state. */
function chartStatus(state: Exclude<MarketStreamState, "live">): ChartStreamStatus {
  if (state === "stale") return "recovering";
  if (state === "over_budget") return "unavailable";
  return state;
}

/** A tab offline pauses in full view: to the trader that is a lost socket too. */
function socketLost(state: MarketStreamState, visible: boolean): boolean {
  return state === "connecting" || state === "reconnecting" || (state === "paused" && visible);
}

/** The stream left the pool, not only its fence. */
function leftPool(state: MarketStreamState): boolean {
  return state === "reconnecting" || state === "unavailable" || state === "paused";
}

function openingRefresh(section: Pool["section"]): section is Extract<Section<PoolCandlePage>, { state: "stale" }> & { reason: "refreshing-snapshot" } {
  return section?.state === "stale" && section.reason === "refreshing-snapshot";
}

/** `next`, except that a wait already told of in view stays told while it goes on. */
function stillWaiting(shown: Pool["section"], next: Section<PoolCandlePage>): Section<PoolCandlePage> {
  return openingRefresh(next) && shown?.state === "stale" && shown.reason === "stream-reconnecting" ? { ...next, reason: shown.reason } : next;
}

const refusedRead = (section: ChartPoolRead["section"]): boolean => section.state === "unavailable" && section.reason.startsWith("refused:");

function latestClose(page: StreamChartPage) {
  if (page.source === "curve" && page.migration) return undefined;
  // Candles leave out a trade without a price, and the close they end on is from before it.
  if (latestExecution(page)?.price === null) return undefined;
  return page.candles.at(-1)?.close;
}

/** The newest trade of Live's tape. Candles do not name theirs. */
function latestExecution({ liveTrades }: StreamChartPage) {
  return liveTrades?.findLast(({ kind }) => kind !== "opening_round_fill");
}

/** Whether `point` comes before `other`. An event is before the end of its checkpoint. */
function isBefore(point: Point, other: Point): boolean {
  if (point.checkpoint !== other.checkpoint) return point.checkpoint < other.checkpoint;
  return point.cursor !== null && (other.cursor === null || compareEventCursors(point.cursor, other.cursor) < 0);
}

const eventPoint = (cursor: string): Point => ({ checkpoint: cursorCheckpoint(cursor) ?? -1, cursor });

const later = (point: Point, other: Point): Point => isBefore(point, other) ? other : point;

const pricePoint = ({ cursor, provenance }: KnownChartPrice): Point => ({ checkpoint: provenance.checkpoint ?? -1, cursor });

/** Whether a price of `point` is from before a trade without one. The close of a whole checkpoint does not say which of the two came last. */
function gone({ unpriced, seen }: Pool, point: Point): boolean {
  return isBefore(point, unpriced) || (point.cursor === null && point.checkpoint === unpriced.checkpoint && point.checkpoint < seen.checkpoint);
}

/** Whether the newest trade known has no price, or is only announced: history does not say so, it leaves such a trade out. */
const doubted = ({ pricedAt, unpriced, announced }: Pick<Pool, "pricedAt" | "unpriced" | "announced">): boolean => isBefore(pricedAt, later(unpriced, announced));

/** Whether a trade was announced since the newest one known to have a price or none. */
const unresolved = ({ pricedAt, unpriced, announced }: Pool): boolean => isBefore(later(pricedAt, unpriced), announced);

/** Whether the pool's newest trade has no price, or was only announced: candles read later never tell. */
export const lastTradeUnpriced = ({ missing, pricedAt, unpriced, announced }: LastPrices, key: string): boolean =>
  missing?.has(key) === true || doubted({ pricedAt: pricedAt?.get(key) ?? START, unpriced: unpriced?.get(key) ?? START, announced: announced?.get(key) ?? START });

/** Whether only the pool's list of trades can say if the latest price is known: a trade was announced and never came, or more is known of than the trade without a price, and no stream has told of what came after that trade. */
const listWanted = (pool: Pool): boolean =>
  unresolved(pool) || (doubted(pool) && pool.listed < pool.seen.checkpoint && !(pool.priceMissing && pool.fence !== null && pool.state !== "stale"));

/** Whether something newer than a price of `point` is known, or a newer trade than the last priced one has none or is only announced. */
const passedBy = (pool: Pool, point: Point): boolean => isBefore(point, pool.seen) || doubted(pool);

/** Whether a trade at `point` changes nothing about the price being known: one without a price is newer, or `shown` already is the price of the newest trade known to have one, or a later one. */
function priceSettled({ priceMissing, unpriced, pricedAt }: Pool, point: Point, shown: ChartPriceRead | null): boolean {
  if (priceMissing) return isBefore(point, unpriced);
  return shown?.price != null && !isBefore(pricedAt, point) && !isBefore(pricePoint(shown), pricedAt);
}

/** The checkpoint from which history ends an absence: that of a later trade known to have a price. */
const pricedAfter = ({ pricedAt, unpriced }: Pool): number => isBefore(unpriced, pricedAt) ? pricedAt.checkpoint : Infinity;

const closeAt = (frame: ChartFrame, close: string): KnownChartPrice =>
  ({ poolKey: frame.poolKey, price: close, cursor: frame.cursor, provenance: frame.provenance, ...(frame.type !== "trade" || frame.historical ? { quiet: true } : {}) });

/** Whether the chart already knows this frame's event or a later one: a relay behind the history, or a replay, still sends the ones before. */
function sentLate({ newer, seen }: Pool, frame: ChartFrame): boolean {
  return isBefore(frame, seen) || (newer !== null && !isBefore(pricePoint(newer), frame));
}

/** Whether history that holds every trade up to `checkpoint` reaches what was last heard. A page that may lack trades of its own checkpoint holds them up to the one before. */
function provesUnfenced(proof: Proof, section: Section<PoolCandlePage>, checkpoint: number): boolean {
  return checkpoint >= proof.checkpoint && (section.provenance?.timestampMs ?? 0) >= proof.timestampMs;
}

/**
 * The price a history page proves. One that may lack trades of its checkpoint is not `whole`: its price carries a
 * cursor, as a trade's does, so it does not stand for the whole checkpoint (`priceCoversHeader`).
 */
function historyPrice(poolKey: string, section: Section<PoolCandlePage>, close: string | undefined, { checkpoint, follow, proven, whole }: Readonly<{ checkpoint: number; follow: boolean; proven: boolean; whole: boolean }>, moved: boolean): ChartPriceRead | null {
  if (section.state === "available" && close !== undefined) {
    return { price: close, poolKey, cursor: whole ? null : `${checkpoint}:0:0:0`, provenance: section.provenance, ...(!proven && { behindFence: true }) };
  }
  // Both the history tail and live tape read up to the newest trade without a lower time bound.
  return follow && section.state === "empty" && !moved ? { price: null, provenance: section.provenance, ...(!proven && { behindFence: true }) } : null;
}

/**
 * One chart's history and live candles. Frames come from the tab's market stream hub; each pool's
 * REST history is fenced independently against the hub's subscription fence.
 */
export class ChartStream {
  private readonly options: Options;
  private readonly pools = new Map<string, Pool>();
  private readonly findAfter: Map<string, number>;
  private subscription: MarketStreamSubscription | null = null;
  /** The last state the hub reported. */
  private hubState: MarketStreamState | null = null;
  private stopped = false;
  /** The server's clock less `uptime`, from the freshest answer. */
  private serverOffsetMs = -Infinity;
  private generation = 0;
  private cancelOpening: (() => void) | null = null;
  private cancelPoll: (() => void) | null = null;
  private cancelPublish: (() => void) | null = null;
  private readonly pending = new Set<string>();
  private readonly pendingPrices = new Map<string, ChartPriceRead | null>();

  constructor(options: Options) {
    this.options = options;
    this.findAfter = options.lastPrices ? options.lastPrices.findAfter ??= new Map() : new Map();
    for (const pool of options.pools) this.pools.set(pool, { fence: null, reach: null, cutoff: null, priceMissing: options.lastPrices?.missing?.has(pool) ?? false, cancelPriceExpiry: null, priceHeld: false, priced: false, priceKept: false, keptUntil: 0, newer: options.lastPrices?.get(pool) ?? null, proof: options.lastPrices?.proof?.get(pool) ?? NO_DOUBT, seen: options.lastPrices?.seen?.get(pool) ?? START, unpriced: options.lastPrices?.unpriced?.get(pool) ?? START, announced: options.lastPrices?.announced?.get(pool) ?? START, finding: false, listed: options.lastPrices?.listed?.get(pool) ?? -1, held: -1, through: null, pricedAt: options.lastPrices?.pricedAt?.get(pool) ?? START, pricedFrom: options.lastPrices?.missing?.get(pool) ?? Infinity, page: null, section: null, loading: false, readAt: 0, buffered: [], retryAttempts: 0, cancelRetry: null, inflight: null, untouched: null, generation: 0, state: null, parkedAt: null, away: false, voided: false });
  }

  start(initial?: readonly (readonly [string, ChartPoolRead])[]): void {
    this.showKeptPrices();
    for (const [key, answer] of initial ?? []) {
      const checkpoint = answer.section.provenance?.checkpoint ?? null;
      const migration = this.options.migration();
      if (!this.pools.has(key) || answer.page?.poolKey !== key || checkpoint === null ||
          (migration && !sameChartMigration(migration, answer.page.migration))) continue;
      this.acceptRead(key, answer.page, answer.section, checkpoint, "opening", answer.unsettled ? null : checkpoint);
    }
    this.showLastPrices();
    const hub = this.options.hub === undefined ? tabMarketStream() : this.options.hub;
    // Without a socket (no WebSocket) the chart stays on its HTTP polls.
    if (hub) {
      this.subscription = hub.subscribe({
        pools: this.options.pools,
        expected: this.options.expected,
        migration: this.options.migration,
        ...(this.options.coin ? { coin: this.options.coin } : {}),
        listener: {
          state: (state) => this.state(state),
          pool: (key, state, silentMs) => this.poolState(key, state, silentMs),
          fence: (key, checkpoint, detail) => this.fence(key, checkpoint, detail),
          announced: (key, cursor) => this.announced(key, cursor),
          frame: (frame, chars) => this.frame(frame, chars),
        },
      });
    } else this.options.onStatus?.("unavailable");
    // HTTP remains the fallback and periodically observes indexer lag/corrections during quiet markets.
    // A cached page can outlive its price proof. Keep its candles visible, but
    // refresh a delayed snapshot now, joining any read already started by a fence.
    const reads = this.visible() ? [...this.pools]
      .filter(([, pool]) => pool.page === null || pool.section?.state === "stale" || this.missesTrades(pool))
      .map(([key]) => this.load(key)) : [];
    if (!this.options.pollMs || !reads.length) this.poll();
  }

  /** A cached close stays unpriced. Its refresh gets this long to finish before the chart says in view that it waits. This never delays the read itself. */
  private limitRefresh(): void {
    if (this.cancelOpening || ![...this.pools.values()].some(pool => openingRefresh(pool.section))) return;
    this.cancelOpening = this.schedule(() => {
      this.cancelOpening = null;
      for (const [key, pool] of this.pools) if (openingRefresh(pool.section)) this.markStale(key);
    }, OPENING_REFRESH_MS);
  }

  stop(): void {
    this.stopped = true;
    this.generation++;
    this.subscription?.stop();
    this.subscription = null;
    this.cancelOpening?.();
    this.cancelPoll?.();
    this.cancelPublish?.();
    for (const [key, pool] of this.pools) {
      pool.cancelRetry?.();
      if (pool.parkedAt !== null) this.doubt(key, pool);
      const followed = pool.parkedAt === null && this.followed(pool);
      this.dropFence(pool);
      this.keepLastPrice(key, pool, followed);
      this.invalidatePrice(key);
    }
    this.options.onStatus?.("paused");
  }

  /** The last prices for a chart opened later: history must reach past now to confirm one, as after any gap in live data. */
  leftPrices(): LastPrices {
    const last: LastPrices = this.options.lastPrices ?? new Map();
    const left: LastPrices = Object.assign(new Map(last), { missing: new Map(last.missing), until: new Map(last.until), proof: new Map(last.proof), seen: new Map(last.seen), unpriced: new Map(last.unpriced), pricedAt: new Map(last.pricedAt), announced: new Map(last.announced), listed: new Map(last.listed), findAfter: this.findAfter });
    for (const key of this.pools.keys()) {
      const checkpoint = Math.max((last.get(key)?.provenance.checkpoint ?? -1) + 1, last.proof?.get(key)?.checkpoint ?? 0);
      left.proof!.set(key, { checkpoint, timestampMs: this.chainNow() });
    }
    return left;
  }

  async refresh(): Promise<void> {
    await Promise.all([...this.pools.keys()].map((key) => this.load(key)));
  }

  private schedule(run: () => void, ms: number): () => void {
    if (this.options.schedule) return this.options.schedule(run, ms);
    const timer = setTimeout(run, ms);
    return () => clearTimeout(timer);
  }

  private visible(): boolean {
    if (this.options.visible) return this.options.visible();
    return typeof document === "undefined" || document.visibilityState === "visible";
  }

  private poll(): void {
    if (this.stopped) return;
    this.cancelPoll?.();
    this.cancelPoll = null;
    const delay = this.options.pollMs?.() ?? 15_000;
    if (delay === false) return;
    this.cancelPoll = this.schedule(() => {
      this.cancelPoll = null;
      if (this.stopped) return;
      const remaining = this.options.pollMs?.();
      if (remaining === false) return;
      if (remaining && remaining > 0) return this.poll();
      // A hidden tab reads nothing; its stream's next fence brings the chart up to date.
      if (!this.visible()) return this.poll();
      // A live stream needs no read when the screen asked for none (`livePolls`), however quiet the
      // pool: its price holds while it stays live (`expirePrice`). Stale history (a frame that came
      // too late), or a close with no price shown (dropped while the stream was stale, or an old
      // read replayed at a fence), is read again rather than leave "—" until the next trade.
      // Each pool on its own: a pool that is not live is read while the other streams. One whose history has not
      // reached its fence is read too: the fence's read may have been refused.
      // A curve the coin has migrated off trades no more: once its history is read, only the venue is polled.
      const curve = this.options.migration()?.curvePoolKey;
      const due = [...this.pools].filter(([key, pool]) => (key !== curve || pool.page === null)
        && (this.options.livePolls !== false || pool.state !== "live" || pool.cutoff === null || pool.section?.state === "stale" || this.priceWanted(pool) || this.endsEarly(key, pool)));
      if (!due.length) return this.poll();
      void Promise.all(due.map(([key]) => this.load(key))).then(() => this.poll());
    }, Math.max(1_000, delay));
  }

  /** The chart's summary: each pool's own fence follows `poolState`. */
  private state(state: MarketStreamState): void {
    // A tab shown again reads history at once, as a fresh chart would, rather than wait for a fence or poll.
    const resumed = this.hubState === "paused" && state !== "paused";
    this.hubState = state;
    if (this.stopped) return;
    if (resumed) void this.refresh();
    // Back to `live` (the relay's upstream is fresh again) with every pool still following its fence:
    // no new fence or read comes, so the chart streams again here.
    if (state === "live") {
      if (this.caughtUp()) this.options.onStatus?.("streaming");
      return;
    }
    this.options.onStatus?.(chartStatus(state));
  }

  /** `silentMs`: how long ago the stream last said anything. */
  private poolState(key: string, state: MarketStreamState, silentMs = 0): void {
    const pool = this.pools.get(key);
    if (this.stopped || !pool) return;
    pool.state = state;
    // A recovering subscription can be the first fence arriving during the HTTP read.
    if (openingRefresh(pool.section) && (state === "reconnecting" || state === "stale" || state === "unavailable")) {
      this.markStale(key);
    }
    const lostSocket = socketLost(state, this.visible());
    // Nobody sees a hidden tab: the screen stays as it was, and the read after its return replaces it.
    if (state === "paused" && !lostSocket) {
      // A hidden tab paints nothing, so trades since it was hidden still wait for a frame: they are the last price.
      this.publishPool(key);
      this.voidReads(pool);
      pool.away = true;
      pool.parkedAt ??= this.now() - silentMs;
      this.retainEmpty(key, pool);
      return;
    }
    if (leftPool(state)) pool.away = true;
    if (pool.parkedAt !== null) this.shown(key, pool);
    // A result held only by the live stream ends with it; the reads that now run bring a proven one.
    if (!lostSocket && state !== "live" && pool.priceHeld && !pool.priceKept) this.invalidatePrice(key);
    this.holdLiveEmptyPrice(key, pool);
    // `live` brings a fence; `stale` keeps it (frames may pause, polls run meanwhile).
    if (state === "live" || state === "stale" || pool.fence === null) return;
    this.doubt(key, pool);
    // The socket went away: the fence ends with it, and what follows it is no longer current.
    if (lostSocket) this.unfence(key, silentMs);
    // The relay re-fences the pool, does not know it, or serves other pools: the polls carry it,
    // and the history and price on screen stay.
    else this.unfollow(key, pool);
  }

  /** The socket is open and the relay does not follow the pool: nobody tells of a trade meanwhile, so what is shown is marked. */
  private unfollow(key: string, pool: Pool): void {
    this.publishPool(key);
    this.dropFence(pool);
    const read = chartPriceRead(key);
    if (read) publishChartPrice(key, read.price === null ? { ...read, behindFence: true } : { ...read, behindFence: true, quiet: true });
  }

  /**
   * The tab is shown again, on or offline. However long it was away, its last price stays while live data returns:
   * the trader looks for that figure first. It is marked, so the page says it is late and prices no order with it.
   */
  private shown(key: string, pool: Pool): void {
    pool.parkedAt = null;
    this.keepPrice(key, KEPT_PRICE_MS);
    this.doubt(key, pool);
    const read = chartPriceRead(key);
    if (pool.priced && read?.price != null) publishChartPrice(key, { ...read, behindFence: true, quiet: true, retained: true });
  }

  /** A hidden tab's stream no longer proves the pool untraded. A curve's opening price rests on that, so it stays as a last price does. */
  private retainEmpty(key: string, pool: Pool): void {
    const read = chartPriceRead(key);
    if (read?.price !== null || read.retained) return;
    pool.cancelPriceExpiry?.();
    pool.cancelPriceExpiry = null;
    pool.priceHeld = false;
    publishChartPrice(key, { price: null, provenance: read.provenance, behindFence: true, retained: true });
  }

  /** The shown price stays for `ms` in view with no live data behind it. Out of sight again, it waits for the next return. */
  private keepPrice(key: string, ms: number, until = this.now() + ms): void {
    const pool = this.pools.get(key)!;
    pool.cancelPriceExpiry?.();
    pool.priceKept = true;
    pool.keptUntil = until;
    pool.cancelPriceExpiry = this.schedule(() => {
      if (this.visible()) this.endPrice(key);
      else if (pool.parkedAt === null) this.keepPrice(key, RETURN_MS, until);
    }, ms);
  }

  private endPrice(key: string): void {
    this.invalidatePrice(key);
    this.markStale(key);
  }

  /** The first fence since the stream left the pool. */
  private back(key: string, pool: Pool): void {
    pool.away = false;
    pool.retryAttempts = 0;
    if (!pool.loading) return;
    const { readAt } = pool;
    const young = SLOW_READ_MS - (this.now() - readAt);
    if (young <= 0) return this.voidReads(pool);
    // It may have been lost just before the network came back.
    this.schedule(() => {
      if (this.stopped || !pool.loading || pool.readAt !== readAt) return;
      this.voidRead(pool);
      void this.load(key);
    }, young);
  }

  private fence(key: string, checkpoint: number, detail: FenceDetail): void {
    const pool = this.pools.get(key);
    if (this.stopped || !pool) return;
    const reach = detail.lastEvent;
    if (pool.away) this.back(key, pool);
    // Trades waiting for a frame are from before this fence: shown after it, they would pass for its price.
    this.publishPool(key);
    try {
      pool.fence = checkpoint;
      pool.reach = reach;
      this.told(pool, detail);
      void this.findNewest(key, pool);
      pool.cutoff = null;
      pool.buffered = [];
      this.options.onStatus?.("recovering");
      // A history read that already holds the pool's last event before this fence is the stream's
      // start: no second read (the chart opened, or its interval changed, and the read beat the
      // fence, or the pool did not trade between the read and the fence).
      const read = pool.loading ? null : pool.untouched;
      if (read !== null && read >= reach && pool.page && pool.section) this.acceptRead(key, pool.page, pool.section, read);
      // An already-running pre-fence read is validated against this fence when it settles. Until a
      // read reaches the fence, the shown price is the best one known, unless the stream says the
      // latest trade has none.
      // A fence while the pool's reads are backing off waits its turn: repeated fences cost few reads.
      else {
        this.markBehind(key, reach);
        if (pool.retryAttempts > 0) this.retry(key);
        else void this.load(key);
      }
    } catch {
      this.refence(key, checkpoint);
    }
  }

  /** What a fence says of the newest trade and its price. */
  private told(pool: Pool, { lastEvent, last: cursor, priceMissing, unpriced, priced, announced, through }: FenceDetail): void {
    // Where it names a checkpoint and no event, frames of that same checkpoint can still follow.
    const last = { checkpoint: lastEvent, cursor: cursor ?? `${lastEvent}:0:0:0` };
    pool.through = through ? eventPoint(through) : null;
    pool.seen = later(pool.seen, pool.through ?? last);
    if (priceMissing) pool.unpriced = later(pool.unpriced, unpriced ? eventPoint(unpriced) : last);
    if (priced) pool.pricedAt = later(pool.pricedAt, eventPoint(priced));
    if (announced) this.heardOf(pool, eventPoint(announced));
    // Past the trade without a price, the stream ends its absence. A replay still coming does not yet: there the trade it goes on from must be past it.
    const point = through ? last : priced && eventPoint(priced);
    if (priceMissing || (point && isBefore(pool.unpriced, point))) pool.priceMissing = priceMissing === true;
    pool.pricedFrom = pricedAfter(pool);
  }

  /** The stream told of events up to `reach`, and no history has reached them. */
  private markBehind(key: string, reach: number): void {
    const pool = this.pools.get(key)!;
    const price = chartPriceRead(key);
    if (pool.priceMissing || (price?.price === null && !price.retained)) this.invalidatePrice(key);
    // A trade's own price does not speak for later trades of its checkpoint.
    else if (price?.price != null && ((price.provenance.checkpoint ?? -1) < reach + (price.cursor === null ? 0 : 1) || passedBy(pool, pricePoint(price)))) publishChartPrice(key, { ...price, behindFence: true });
  }

  private recordTradePrice(frame: Extract<ChartFrame, { type: "trade" }>): void {
    if (!frame.historical && frame.trade.price) this.options.onTradePrice?.(frame.trade.price, frame.timestampMs);
  }

  private frame(frame: ChartFrame, chars: number): void {
    const pool = this.pools.get(frame.poolKey);
    if (this.stopped || !pool) return;
    this.heardAt(frame.provenance);
    // A frame after the pool lost its fence: the next fence and its read cover it.
    if (pool.fence === null) return;
    const point = { checkpoint: frame.checkpoint, cursor: frame.cursor };
    if (frame.type === "trade") pool.seen = later(pool.seen, point);
    const [waited, doubt] = [unresolved(pool), doubted(pool)];
    if (frame.type === "trade" && frame.trade.kind !== "opening_round_fill" && !priceSettled(pool, point, this.pendingPrices.get(frame.poolKey) ?? chartPriceRead(frame.poolKey))) {
      pool.priceMissing = frame.trade.price === null || frame.priceMissing === true;
      if (pool.priceMissing) {
        pool.unpriced = later(pool.unpriced, point);
        pool.pricedFrom = pricedAfter(pool);
        this.invalidatePrice(frame.poolKey);
      } else {
        pool.pricedAt = later(pool.pricedAt, point);
        this.recordTradePrice(frame);
        // The trade waits for the history it goes on top of, and the price on screen is from before it.
        if (pool.cutoff === null) this.markBehind(frame.poolKey, frame.checkpoint);
      }
    }
    if (pool.cutoff === null) this.buffer(pool, frame, chars);
    else this.apply(frame.poolKey, frame, chars);
    // History that holds an announced trade's checkpoint holds that trade; it can lack one of a checkpoint that a trade without a price was in.
    if (doubt && !doubted(pool)) this.confirm(frame.poolKey, pool, waited);
  }

  /** The stream names a trade it did not bring, and no fence says so for a while. */
  private announced(key: string, cursor: string): void {
    const pool = this.pools.get(key);
    if (this.stopped || !pool) return;
    this.heardOf(pool, eventPoint(cursor));
    this.markPassed(key, pool);
    void this.findNewest(key, pool);
  }

  /** The pool's own list, read since, already says what there was up to its checkpoint: the trade can be another pool's. */
  private heardOf(pool: Pool, point: Point): void {
    if (point.checkpoint <= pool.listed) return;
    pool.announced = later(pool.announced, point);
    pool.seen = later(pool.seen, point);
  }

  /**
   * Asks the pool's list for its newest trade while only that can say whether the latest price is known (`listWanted`).
   * An answer from before anything the chart has heard of since does not settle it, so it is asked again: never at
   * once, and never sooner than a busy server's own wait.
   */
  private async findNewest(key: string, pool: Pool): Promise<void> {
    if (this.stopped || !this.options.newestTrade || pool.finding || !listWanted(pool) || !this.visible()) return;
    pool.finding = true;
    const wait = (this.findAfter.get(key) ?? 0) - this.now();
    if (wait > 0) {
      this.schedule(() => {
        pool.finding = false;
        void this.findNewest(key, pool);
      }, wait);
      return;
    }
    this.findAfter.set(key, this.now() + FIND_AGAIN_MS);
    const asked = pool.seen.checkpoint;
    try {
      const { trade, checkpoint } = await this.options.newestTrade(key, asked);
      if (checkpoint < asked) this.findAfter.set(key, this.now() + FIND_LATER_MS);
      if (this.stopped) return;
      if (checkpoint >= pool.seen.checkpoint) this.heardNewest(key, pool, trade, checkpoint);
      // Too old to say what the newest trade is, but one without a price stays without it.
      else if (trade?.price === null) pool.unpriced = later(pool.unpriced, eventPoint(trade.cursor));
      if (this.markPassed(key, pool)) void this.load(key);
      else this.confirm(key, pool);
    } catch (error) {
      // The price stays marked meanwhile.
      const wait = error instanceof PublicError ? (error.retryAfterSeconds ?? 0) * 1_000 : 0;
      this.findAfter.set(key, this.now() + Math.max(FIND_LATER_MS, wait));
    } finally {
      pool.finding = false;
      void this.findNewest(key, pool);
    }
  }

  /** Marks a price from before what the chart now knows of, one still waiting for its paint included. False when there is none to mark. */
  private markPassed(key: string, pool: Pool): boolean {
    const waiting = this.pendingPrices.get(key);
    const shown = waiting ?? chartPriceRead(key);
    if (shown?.price == null || shown.behindFence || !passedBy(pool, pricePoint(shown))) return false;
    if (waiting) this.pendingPrices.set(key, { ...waiting, behindFence: true });
    this.publishPool(key);
    this.markBehind(key, pool.seen.checkpoint);
    return true;
  }

  /** Nothing is doubted any more, so a price that waited for it alone, or a coin's lack of one, is confirmed: by the history on screen where that is `enough`, or by a new read. */
  private confirm(key: string, pool: Pool, enough = true): void {
    if (pool.cutoff === null || !pool.page || !pool.section || doubted(pool)) return;
    const shown = this.pendingPrices.get(key) ?? chartPriceRead(key);
    if (shown ? !shown.behindFence : this.pending.has(key) || !(this.priceWanted(pool) || pool.section.state === "empty")) return;
    if (enough && pool.untouched !== null && pool.untouched >= pool.seen.checkpoint && pool.section.state !== "stale") this.acceptRead(key, pool.page, pool.section, pool.untouched);
    else void this.load(key);
  }

  /** Frames stop for the pool; reads and what they showed stay. */
  private dropFence(pool: Pool): void {
    // The stream told of events up to here, and no history has reached them.
    if (pool.cutoff === null) this.proveFrom(pool, Math.max(pool.reach ?? 0, pool.buffered.at(-1)?.frame.checkpoint ?? 0));
    pool.fence = null;
    pool.through = null;
    pool.reach = null;
    pool.cutoff = null;
    pool.buffered = [];
  }

  /** A fence lost with its socket voids the pool's in-flight reads and leaves only historical candles on screen. */
  private unfence(key: string, silentMs: number): void {
    const pool = this.pools.get(key)!;
    this.voidReads(pool);
    const read = this.pendingPrices.get(key) ?? chartPriceRead(key);
    const hadPublication = this.pending.delete(key);
    this.pendingPrices.delete(key);
    if (hadPublication && pool.section) this.options.onSection(key, pool.section, pool.page?.migration ?? null);
    if (pool.priceMissing || !read || (read.price === null && !read.retained)) return this.invalidatePrice(key);
    // A price kept since an earlier drop had no live data since: its deadline stands.
    if (!pool.priceKept) this.keepPrice(key, keptFor(silentMs));
    if (read.price !== null) publishChartPrice(key, { ...read, behindFence: true, quiet: true, ...(silentMs > KEPT_PRICE_MS && { retained: true }) });
  }

  /** The shown history is no longer proven current: it stays on screen, marked delayed. */
  private markStale(key: string): void {
    const pool = this.pools.get(key)!;
    if (!pool.section || (pool.section.state !== "available" && !openingRefresh(pool.section))) return;
    pool.section = { ...pool.section, state: "stale", reason: "stream-reconnecting" };
    this.options.onSection(key, pool.section, pool.page?.migration ?? null);
  }

  /** The pool loses its fence and every read in flight or waiting to retry. */
  private voidReads(pool: Pool): void {
    this.dropFence(pool);
    pool.untouched = null;
    this.voidRead(pool);
  }

  /** The read in flight no longer counts, and a new one may start. */
  private voidRead(pool: Pool): void {
    pool.generation++;
    if (pool.loading) pool.voided = true;
    pool.loading = false;
    // The next poll was to follow this read.
    if (pool.inflight && !this.cancelPoll && this.options.pollMs) this.poll();
    pool.inflight = null;
    pool.cancelRetry?.();
    pool.cancelRetry = null;
    // The next fence reads at once, whatever reads failed before it was lost.
    pool.retryAttempts = 0;
  }

  /**
   * A frame the pool's history cannot take, or more frames than it may hold while its read runs: the
   * pool is fenced again here, at the newest checkpoint it saw, and reads history through it. The
   * stream and the chart's other pool go on.
   */
  private refence(key: string, checkpoint: number): void {
    const pool = this.pools.get(key)!;
    pool.cutoff = null;
    pool.buffered = [];
    pool.untouched = null;
    pool.fence = Math.max(pool.fence ?? 0, checkpoint);
    pool.reach = Math.max(pool.reach ?? 0, checkpoint);
    this.invalidatePrice(key);
    if (pool.section?.state === "available" || pool.section?.state === "stale") {
      pool.section = { ...pool.section, state: "stale", reason: "stream-recovery" };
      this.options.onSection(key, pool.section, pool.page?.migration ?? null);
    }
    this.options.onStatus?.("recovering");
    this.retry(key);
  }

  private load(key: string): Promise<void> {
    const pool = this.pools.get(key)!;
    if (this.stopped) return Promise.resolve();
    if (pool.inflight) return pool.inflight;
    const work = this.read(key);
    pool.inflight = work;
    void work.finally(() => {
      if (pool.inflight !== work) return;
      pool.inflight = null;
      if (this.options.pollMs) this.poll();
    });
    return work;
  }

  private async read(key: string): Promise<void> {
    const pool = this.pools.get(key)!;
    if (pool.loading || this.stopped) return;
    pool.loading = true;
    pool.readAt = this.now();
    pool.cancelRetry?.();
    pool.cancelRetry = null;
    const generation = this.generation;
    const poolGeneration = pool.generation;
    const current = () => !this.stopped && generation === this.generation && poolGeneration === pool.generation;
    const required = Math.max(pool.reach ?? 0, pool.section?.provenance?.checkpoint ?? 0);
    const supersedes = pool.voided;
    pool.voided = false;
    try {
      const answer = await this.options.load(key, this.readReach(key, pool), supersedes);
      if (!current()) return;
      this.adoptRead(key, answer, Math.max(required, pool.reach ?? 0));
    } catch {
      if (!current()) return;
      this.readFailed(key, pool);
    } finally {
      if (generation === this.generation && poolGeneration === pool.generation) pool.loading = false;
      void this.findNewest(key, pool);
    }
  }

  private retainingHistory(pool: Pool): boolean {
    return pool.page !== null &&
      (pool.priceKept || pool.state === "connecting" || pool.state === "reconnecting" || pool.state === "recovering" ||
        (pool.fence !== null && pool.cutoff === null));
  }

  private readFailed(key: string, pool: Pool): void {
    if (openingRefresh(pool.section)) this.markStale(key);
    const recovering = this.retainingHistory(pool);
    // Shown history follows the stream, which keeps it current: a failed read changes nothing, and
    // the next tick reads again.
    if (pool.cutoff !== null) return;
    if (recovering && pool.fence !== null) {
      this.markStale(key);
      this.options.onStatus?.("recovering");
    } else if (!recovering) {
      this.options.onSection(key, { state: "unavailable", reason: "stream-history-unavailable" }, null);
      this.options.onStatus?.("unavailable");
      // A kept price has its own deadline.
      if (!pool.priceKept) this.invalidatePrice(key);
    }
    if (this.options.retryReadErrors !== false) this.retry(key);
  }

  private adoptRead(key: string, answer: ChartPoolRead, required: number): void {
    const pool = this.pools.get(key)!;
    const checkpoint = answer.section.provenance?.checkpoint ?? null;
    // A healthy stream advances while HTTP is in flight. Its prior snapshot cannot undo a trade.
    const newer = checkpoint !== null && checkpoint >= (pool.section?.provenance?.checkpoint ?? 0);
    if (answer.page && checkpoint !== null && checkpoint >= required) {
      if (newer) this.acceptRead(key, answer.page, answer.section, checkpoint);
      return;
    }
    // Transport failures may resolve as an unavailable section. Do not mask one
    // behind the seed's cutoff, or let a late failure downgrade a live trade.
    if (!answer.page && openingRefresh(pool.section)) this.markStale(key);
    // Shown history already reaches the fence and follows the stream: an older or failed read changes nothing.
    if (pool.cutoff !== null) return this.unfencedRefusal(key, pool, answer.section);
    if (answer.page && newer) {
      // History behind the stream's fence is still the best known: show it and its close while
      // frames wait for a read that reaches the fence.
      this.acceptRead(key, answer.page, answer.section, checkpoint, "behind");
      // The read itself already waited once for the fence (`atCheckpoint`); wait longer before the next.
      pool.retryAttempts = Math.max(pool.retryAttempts, 2);
    } else if (!answer.page && (!this.retainingHistory(pool) || refusedRead(answer.section))) {
      this.options.onSection(key, answer.section, null);
      this.priceUnread(key, refusedRead(answer.section));
    } else if (pool.fence !== null) {
      this.markStale(key);
    }
    this.options.onStatus?.("recovering");
    this.retry(key);
  }

  private historySection(section: Section<PoolCandlePage>, close: string | undefined, opening: boolean): Section<PoolCandlePage> {
    if (section.state !== "available" || close === undefined || this.priceRemaining(section.provenance) > 0) return section;
    const { timestampMs } = section.provenance;
    // Only cache age gets a grace period. A lagging source was already late when sampled.
    const refreshing = opening && timestampMs !== null && chartPriceRemaining(section.provenance, timestampMs) > 0;
    return { ...section, state: "stale", reason: refreshing ? "refreshing-snapshot" : "expired-snapshot" };
  }

  /**
   * Show a history read and its close. Unless behind the fence, buffered
   * and later frames apply on top of it. A page not `untouched` is read again at the next fence:
   * trades of a checkpoint it holds only in part would be taken for ones it has.
   */
  private acceptRead(key: string, read: PoolCandlePage, answer: Section<PoolCandlePage>, checkpoint: number, mode: "opening" | "current" | "behind" = "current", untouched: number | null = checkpoint): void {
    const follow = mode !== "behind";
    const migration = this.options.migration();
    if (migration && !sameChartMigration(migration, read.migration)) throw new Error("History does not name the committed migration");
    const pool = this.pools.get(key)!;
    const { page, section } = continued(pool.page, read, answer);
    this.pending.delete(key);
    this.pendingPrices.delete(key);
    this.heardAt(section.provenance);
    pool.page = page;
    const close = latestClose(page);
    // REST cache age and the upstream lag at the time of the read are independent.
    // Keep an expired close inspectable without presenting it as the live price.
    pool.section = stillWaiting(pool.section, this.historySection(section, close, mode === "opening"));
    this.limitRefresh();
    pool.untouched = untouched;
    this.tapeRead(key, pool, page, checkpoint);
    // History from before the candles last shown confirms nothing, nor does it a price kept from before them.
    const proven = follow && checkpoint >= (this.options.shownFrom?.(key) ?? -1) && (pool.fence !== null || provesUnfenced(pool.proof, section, untouched === null ? checkpoint - 1 : checkpoint));
    if (proven) {
      pool.proof = NO_DOUBT;
      if (checkpoint >= pool.pricedFrom) pool.priceMissing = false;
    }
    const reads = { proven, whole: untouched !== null };
    this.pending.add(key);
    this.holds(pool, checkpoint, reads.whole);
    const price = this.asSeen(pool, this.newerPrice(pool, checkpoint, reads) ?? historyPrice(key, section, close, { checkpoint, follow, ...reads }, page.source === "curve" && !!page.migration));
    this.offer(key, pool, price, close);
    if (follow) {
      pool.cutoff = checkpoint;
      pool.retryAttempts = 0;
      const buffered = pool.buffered;
      pool.buffered = [];
      for (const item of buffered) this.apply(key, item.frame, item.chars, false);
    }
    this.publishPool(key);
    // Live data stands behind a kept absence however old the read's own stamp.
    if (chartPriceRead(key)?.retained) this.holdLiveEmptyPrice(key, pool);
    if (follow && this.caughtUp()) this.options.onStatus?.("streaming");
  }

  /** Live's tape names its newest trade, so it says by itself whether the latest price is known. */
  private tapeRead(key: string, pool: Pool, page: StreamChartPage, checkpoint: number): void {
    // A page that may lack trades of its own checkpoint says nothing of one announced there.
    if (page.liveTrades) this.heardNewest(key, pool, latestExecution(page) ?? null, pool.untouched === null ? checkpoint - 1 : checkpoint);
  }

  /** The pool's newest trade among all up to `checkpoint`, or null for none. */
  private heardNewest(key: string, pool: Pool, last: NewestTrade["trade"], checkpoint: number): void {
    pool.listed = Math.max(pool.listed, checkpoint);
    // One announced that is not among them is no trade of this pool.
    if (checkpoint >= pool.announced.checkpoint) pool.announced = START;
    if (!last) return;
    const point = eventPoint(last.cursor);
    pool.seen = later(pool.seen, point);
    if (last.price !== null) {
      pool.pricedAt = later(pool.pricedAt, point);
      if (isBefore(pool.unpriced, point)) pool.priceMissing = false;
      return;
    }
    if (isBefore(point, pool.unpriced)) return;
    pool.unpriced = point;
    // The chart knows of more than this tape holds: until something says that a later trade has a price, `asSeen` marks what it shows.
    if (isBefore(point, pool.pricedAt) || checkpoint < pool.seen.checkpoint) return;
    pool.priceMissing = true;
    pool.pricedFrom = Infinity;
    this.invalidatePrice(key);
  }

  /** History through `checkpoint` is on screen. */
  private holds(pool: Pool, checkpoint: number, whole: boolean): void {
    if (pool.through && whole && checkpoint >= pool.through.checkpoint) pool.through = null;
    pool.seen = later(pool.seen, { checkpoint: whole ? checkpoint : checkpoint - 1, cursor: null });
    pool.held = checkpoint;
  }

  /** A price the last stream kept with no live data behind it stays for the rest of its time, however old its source. */
  private showKeptPrices(): void {
    const curve = this.options.migration()?.curvePoolKey;
    for (const [key, pool] of this.pools) {
      const left = (this.options.lastPrices?.until?.get(key) ?? 0) - this.now();
      // This stream says at its own end whether the price still has time.
      this.options.lastPrices?.until?.delete(key);
      if (left <= 0 || pool.priceMissing || !pool.newer || key === curve) continue;
      // The mark stays with the price: history from before it confirms nothing.
      this.proveFrom(pool, pool.newer.provenance.checkpoint ?? 0);
      pool.newer = { ...pool.newer, quiet: true, behindFence: true };
      pool.priced = true;
      this.keepPrice(key, left);
      publishChartPrice(key, pool.newer);
    }
  }

  /** A pool whose history has not come shows the last stream's price until it does, marked: nothing stands behind it yet. */
  private showLastPrices(): void {
    const curve = this.options.migration()?.curvePoolKey;
    for (const [key, pool] of this.pools) {
      if (pool.page || pool.priced || pool.priceMissing || !pool.newer || key === curve) continue;
      const { poolKey, price, cursor, provenance, retained } = pool.newer;
      // The mark stays with the price: history from before it confirms nothing.
      this.proveFrom(pool, provenance.checkpoint ?? 0);
      pool.newer = { poolKey, price, cursor, provenance, quiet: true, behindFence: true, ...(retained && { retained }) };
      this.pendingPrices.set(key, pool.newer);
      this.pending.add(key);
      this.publishPool(key);
    }
  }

  /** The price the last stream ended on, while this history reads up to an earlier trade. */
  private newerPrice(pool: Pool, checkpoint: number, { proven, whole }: Readonly<{ proven: boolean; whole: boolean }>): KnownChartPrice | null {
    if (!pool.newer) return null;
    const { poolKey, price, cursor, provenance, retained } = pool.newer;
    const known = provenance.checkpoint ?? -1;
    if (checkpoint < known || (checkpoint === known && !whole)) return { poolKey, price, cursor, provenance, quiet: true, ...(!proven && { behindFence: true }), ...(pool.fence === null && !proven && retained && { retained }) };
    pool.newer = null;
    return null;
  }

  /** A price from before the newest point seen, or a coin's lack of one, waits, marked, for history that reaches it. So does one while the newest trade known has none, or is only announced: candles leave out a trade without a price. One from before it is gone. */
  private asSeen(pool: Pool, price: ChartPriceRead | null): ChartPriceRead | null {
    if (!price) return null;
    const point = price.price === null ? { checkpoint: price.provenance.checkpoint ?? -1, cursor: null } : pricePoint(price);
    if (price.price !== null && gone(pool, point)) return null;
    return passedBy(pool, point) ? { ...price, behindFence: true } : price;
  }

  /** The price waits, marked, for history that reaches the newest point seen, or there is none and the history shown ends before it. */
  private endsEarly(key: string, pool: Pool): boolean {
    const read = chartPriceRead(key);
    return pool.page !== null && (read?.price == null ? pool.held < pool.seen.checkpoint || unresolved(pool) : read.behindFence === true);
  }

  /** The time on the clock that stamps history, which this browser's can run behind. */
  private chainNow(): number {
    return Math.max(this.now(), this.uptime() + this.serverOffsetMs);
  }

  private heardAt(provenance: ChartPriceRead["provenance"] | undefined): void {
    if (provenance) this.serverOffsetMs = Math.max(this.serverOffsetMs, provenance.observedAt - this.uptime());
  }

  private proveFrom(pool: Pool, checkpoint: number, timestampMs = 0): void {
    pool.proof = { checkpoint: Math.max(pool.proof.checkpoint, checkpoint), timestampMs: Math.max(pool.proof.timestampMs, timestampMs) };
  }

  /** Live data ended: history from before now, even one newer than what is on screen, can be a cached copy, which says nothing of the trades since. */
  private doubt(key: string, pool: Pool): void {
    const read = this.pendingPrices.get(key) ?? chartPriceRead(key);
    const known = Math.max(read?.provenance.checkpoint ?? -1, pool.newer?.provenance.checkpoint ?? -1, pool.section?.provenance?.checkpoint ?? -1);
    this.proveFrom(pool, known + 1, this.chainNow());
  }

  /** The history shown ends at another price than the one known since. */
  private missesTrades(pool: Pool): boolean {
    return pool.newer !== null && pool.page !== null && latestClose(pool.page) !== pool.newer.price;
  }

  /** The checkpoint a read must reach: the fence's, or the newest one known where the history misses it. */
  private readReach(key: string, pool: Pool): number | null {
    if (pool.cutoff === null) return pool.reach;
    if (this.endsEarly(key, pool)) return pool.seen.checkpoint;
    return this.missesTrades(pool) ? pool.newer!.provenance.checkpoint : null;
  }

  /** What this stream knows goes on to the next one, and a saved price from before a trade without one does not. */
  private keepEvents(key: string, pool: Pool, lastPrices: LastPrices): void {
    (lastPrices.proof ??= new Map()).set(key, pool.proof);
    (lastPrices.seen ??= new Map()).set(key, pool.seen);
    (lastPrices.unpriced ??= new Map()).set(key, pool.unpriced);
    (lastPrices.pricedAt ??= new Map()).set(key, pool.pricedAt);
    (lastPrices.announced ??= new Map()).set(key, pool.announced);
    (lastPrices.listed ??= new Map()).set(key, pool.listed);
    const saved = lastPrices.get(key);
    if (saved && gone(pool, pricePoint(saved))) lastPrices.delete(key);
  }

  /** `followed`: live data stood behind the price until now, so a quiet pool's gets its time from here, however old its trade. One still marked keeps the time it had. */
  private keepLastPrice(key: string, pool: Pool, followed = false): void {
    const { lastPrices } = this.options;
    if (lastPrices) this.keepEvents(key, pool, lastPrices);
    // The latest trade has no price, so none from before it is the price either, here or in the next stream.
    if (pool.priceMissing) {
      lastPrices?.delete(key);
      if (lastPrices) (lastPrices.missing ??= new Map()).set(key, pool.pricedFrom);
      return;
    }
    const pending = this.pendingPrices.get(key);
    const shown = pool.priced ? chartPriceRead(key) : null;
    const price = pending === undefined ? shown : pending;
    // A priced trade still waiting for its history is not on screen yet: only history that holds it brings a price.
    if (price?.price == null) {
      if (lastPrices?.missing?.has(key)) lastPrices.missing.set(key, pool.proof.checkpoint);
      return;
    }
    lastPrices?.missing?.delete(key);
    const known = lastPrices?.get(key)?.provenance.checkpoint ?? -1;
    if (!lastPrices || (price.provenance.checkpoint ?? -1) < known) return;
    lastPrices.set(key, price);
    if (followed && !price.behindFence) (lastPrices.until ??= new Map()).set(key, this.now() + KEPT_PRICE_MS);
    else if (pool.priceKept && (pending === undefined || price.behindFence)) (lastPrices.until ??= new Map()).set(key, pool.keptUntil);
    else lastPrices.until?.delete(key);
  }

  /** A saved page that no fence stands behind yet follows nothing, so a refusal still ends a price kept past its own time. The next stream knows of it, with no time left. */
  private unfencedRefusal(key: string, pool: Pool, section: ChartPoolRead["section"]): void {
    if (pool.fence !== null || !pool.priceKept || !refusedRead(section)) return;
    this.keepLastPrice(key, pool);
    this.options.lastPrices?.until?.delete(key);
    this.priceUnread(key, true);
  }

  /** A read brought no history. A kept price has its own deadline, unless the server refused the pool: then the next stream gives it no more time either, though it still knows of it. */
  private priceUnread(key: string, refused: boolean): void {
    const pool = this.pools.get(key)!;
    if (pool.priceKept && !refused) return;
    // History from before now, such as another candle size's saved page, does not confirm one either.
    if (refused) this.doubt(key, pool);
    this.invalidatePrice(key);
  }

  /** Unless the newest trade has no price, the price on screen stays, to its own limit, over history that does not say what the price is now: its close is too old to show, or unconfirmed and no newer than the kept price. */
  private outlasts(key: string, pool: Pool, close: ChartPriceRead | null): boolean {
    const migrated = pool.page?.source === "curve" && pool.page.migration;
    const shown = chartPriceRead(key);
    if (!(pool.priced || shown?.retained === true) || migrated || pool.priceMissing) return false;
    if (close === null || this.priceRemaining(close.provenance) <= 0) return true;
    const ahead = (shown?.provenance.checkpoint ?? -1) - (close.provenance.checkpoint ?? -1);
    return pool.priceKept && close.behindFence === true && (ahead > 0 || (ahead === 0 && close.price === shown?.price));
  }

  /** The close of a history read becomes the price, unless the one on screen stays. Then a `close` too old to show can still say that the price has moved since. */
  private offer(key: string, pool: Pool, price: ChartPriceRead | null, close: string | undefined): void {
    if (!this.outlasts(key, pool, price)) {
      this.pendingPrices.set(key, price);
      return;
    }
    const shown = chartPriceRead(key);
    if (close === undefined || shown?.price == null) return;
    const upTo = close === shown.price ? { checkpoint: pool.held, cursor: null } : pricePoint(shown);
    if (passedBy(pool, upTo)) publishChartPrice(key, { ...shown, behindFence: true });
  }

  /** Every pool follows its fence on top of history that reaches it. */
  private caughtUp(): boolean {
    return [...this.pools.values()].every((item) => item.fence !== null && item.cutoff !== null);
  }

  private invalidatePrice(key: string): void {
    this.pending.delete(key);
    this.pendingPrices.delete(key);
    const pool = this.pools.get(key)!;
    pool.cancelPriceExpiry?.();
    pool.cancelPriceExpiry = null;
    pool.priceHeld = false;
    pool.priced = false;
    pool.priceKept = false;
    // At once: a priced trade can follow, and the last stream's older price must not come back then either.
    if (pool.priceMissing) this.keepLastPrice(key, pool);
    publishChartPrice(key, null);
  }

  /** The pool's history has a close the stream would price, yet no price is shown. */
  private priceWanted(pool: Pool): boolean {
    return !pool.priced && !pool.priceMissing && pool.page !== null && latestClose(pool.page) !== undefined;
  }

  /** Complete, empty history followed by a live fence stays empty until a pricing event arrives. History from before a known trade is not complete. */
  private holdLiveEmptyPrice(key: string, pool: Pool): boolean {
    if (pool.section?.state !== "empty" || pool.newer !== null || pool.held < pool.seen.checkpoint || unresolved(pool) || this.options.livePolls !== false || pool.state !== "live" || pool.fence === null ||
        pool.cutoff === null || pool.priceMissing || (pool.page?.source === "curve" && pool.page.migration)) return false;
    pool.cancelPriceExpiry?.();
    pool.cancelPriceExpiry = null;
    pool.priceHeld = true;
    pool.priceKept = false;
    publishChartPrice(key, { price: null, provenance: pool.section.provenance, coveredByLive: true });
    return true;
  }

  /** On the live screen, live data brings every trade of the pool, on top of history that reaches it. */
  private followed(pool: Pool): boolean {
    return this.options.livePolls === false && pool.state === "live" && pool.cutoff !== null;
  }

  /**
   * The price's proof ran out. On the live screen a pool that is live and followed by its history
   * keeps it: the stream brings every trade, and the relay calls the stream `stale` once the
   * indexer stops moving, so a quiet pool's last price is still its price. Otherwise it ends.
   */
  private expirePrice(key: string): void {
    const pool = this.pools.get(key)!;
    pool.cancelPriceExpiry = null;
    if (pool.priced && (pool.parkedAt !== null || this.followed(pool))) pool.priceHeld = true;
    else this.invalidatePrice(key);
  }

  private retry(key: string): void {
    const pool = this.pools.get(key)!;
    pool.cancelRetry?.();
    const delay = Math.round(Math.min(30_000, 500 * 2 ** Math.min(pool.retryAttempts++, 6)) * (1 + (this.options.random ?? Math.random)() / 2));
    pool.cancelRetry = this.schedule(() => {
      pool.cancelRetry = null;
      if (!this.stopped) void this.load(key);
    }, delay);
  }

  /** All that landed together is one change of the page. */
  private readonly publishBatch = (): void => {
    if (this.stopped || this.cancelPublish) return;
    for (const key of this.pending) this.publishPool(key);
  };

  /** Show a lone trade immediately. Fold any more trades before the next paint into one update. */
  private queuePublish(): void {
    if (this.cancelPublish || atBatchEnd(this.publishBatch)) return;
    const nextPaint = () => {
      this.cancelPublish = null;
      if (!this.stopped && this.pending.size) this.queuePublish();
    };
    this.cancelPublish = this.options.publish ? this.options.publish(nextPaint) : (() => {
      const id = requestAnimationFrame(nextPaint);
      return () => cancelAnimationFrame(id);
    })();
    for (const key of this.pending) this.publishPool(key);
  }

  private publishPool(key: string): void {
    if (!this.pending.delete(key)) return;
    const pool = this.pools.get(key)!;
    const price = this.pendingPrices.get(key);
    this.pendingPrices.delete(key);
    if (pool.section) this.options.onSection(key, pool.section, pool.page?.migration ?? null, pool.untouched !== null);
    if (price === undefined) return;
    const remaining = price ? this.priceRemaining(price.provenance) : 0;
    // A newer price that nothing confirmed yet has at least the time the kept one had.
    const keptUntil = pool.priceKept && price?.price != null && price.behindFence ? pool.keptUntil : 0;
    pool.cancelPriceExpiry?.();
    pool.cancelPriceExpiry = null;
    pool.priceHeld = false;
    pool.priced = false;
    pool.priceKept = false;
    if (price?.price === null && this.holdLiveEmptyPrice(key, pool)) return;
    if (!price || pool.priceMissing || remaining <= 0) {
      publishChartPrice(key, null);
      return;
    }
    pool.priced = price.price !== null;
    // The absence the last stream left is over: should this price go without another, the next stream starts from neither.
    if (pool.priced && !price.behindFence) this.options.lastPrices?.missing?.delete(key);
    const left = keptUntil - this.now();
    if (left > remaining) this.keepPrice(key, left);
    else pool.cancelPriceExpiry = this.schedule(() => this.expirePrice(key), remaining);
    publishChartPrice(key, price);
  }

  private priceRemaining(provenance: ChartPriceRead["provenance"]): number {
    return chartPriceRemaining(provenance, this.now());
  }

  private uptime(): number {
    return (this.options.uptime ?? (() => performance.now()))();
  }

  private now(): number {
    return (this.options.now ?? Date.now)();
  }

  private buffer(pool: Pool, frame: ChartFrame, chars: number): void {
    pool.buffered.push({ frame, chars });
    if (pool.buffered.length > MAX_BUFFER_FRAMES || pool.buffered.reduce((sum, item) => sum + item.chars, 0) > MAX_BUFFER_CHARS) this.refence(frame.poolKey, frame.checkpoint);
  }

  /** A trade from before the candles last shown (`shownFrom`), or one of several in their last checkpoint: its candle is drawn, and no price is taken from it. */
  private behindShown(key: string, pool: Pool, frame: ChartFrame, page: PoolCandlePage): boolean {
    if (pool.section?.state === "available" || frame.checkpoint > (this.options.shownFrom?.(key) ?? -1)) return false;
    pool.section = { state: "stale", data: page, provenance: frame.provenance, reason: pool.section?.state === "stale" ? pool.section.reason : "refreshing-snapshot" };
    this.limitRefresh();
    return true;
  }

  /** A replay brings every event up to its end, so each of its frames moves on what the chart holds. */
  private passReplay(pool: Pool, frame: ChartFrame): void {
    if (!pool.through) return;
    pool.held = frame.checkpoint;
    if (!isBefore(frame, pool.through)) pool.through = null;
  }

  /** The price once this frame is on the chart. Undefined leaves the one on screen: a late trade only draws its candle. */
  private framePrice(pool: Pool, frame: ChartFrame, close: string | undefined): ChartPriceRead | null | undefined {
    // Only trades say that none was missed before them: another frame leaves the price of history that ends early as it is.
    if (sentLate(pool, frame) || (frame.type !== "trade" && pool.held < pool.seen.checkpoint)) {
      if (pool.priceMissing) return undefined;
      const known = pool.priced ? null : this.newerPrice(pool, frame.checkpoint, { proven: true, whole: false });
      return this.asSeen(pool, known ?? this.lateClose(pool, frame, close)) ?? undefined;
    }
    pool.held = frame.checkpoint;
    if (pool.section?.state === "available" && close !== undefined) return this.asSeen(pool, closeAt(frame, close));
    return pool.section?.state === "empty" ? this.asSeen(pool, { price: null, provenance: frame.provenance }) : null;
  }

  /** The frame that ends a replay brings its close, and so does a late trade while no price is on screen, unless the price known is as new. Marked: the chart has read of a time after it. */
  private lateClose(pool: Pool, frame: ChartFrame, close: string | undefined): KnownChartPrice | null {
    const known = this.pendingPrices.get(frame.poolKey) ?? chartPriceRead(frame.poolKey);
    // Only replayed frames have moved `held` on by now.
    if (pool.held !== frame.checkpoint && (pool.priced || frame.type !== "trade")) return null;
    if (pool.through || pool.section?.state !== "available" || close === undefined || (known?.price != null && !isBefore(pricePoint(known), frame))) return null;
    return { ...closeAt(frame, close), behindFence: true };
  }

  /**
   * An opening round's state ends the replay (the hub sends no other). It is no trade, so it changes no candle, and one
   * too old to bring a price leaves the price on screen. Else it says what a candle there would: the close of the
   * history shown is the price up to here, unless a price known since is not in that history.
   */
  private roundEnds(key: string, pool: Pool, frame: ChartFrame, publish: boolean): void {
    this.passReplay(pool, frame);
    const close = latestClose(pool.page!);
    const drawn = pool.section?.provenance?.checkpoint ?? -1;
    const known = [this.pendingPrices.get(key) ?? chartPriceRead(key), pool.newer];
    const price = this.asSeen(pool, this.framePrice(pool, frame, close) ?? null);
    if (!price || pool.priceMissing || this.priceRemaining(price.provenance) <= 0) return;
    if (known.some((read) => read?.price != null && read.price !== close && (read.provenance.checkpoint ?? -1) >= drawn)) return;
    this.pendingPrices.set(key, price);
    this.pending.add(key);
    if (publish) this.queuePublish();
  }

  private apply(key: string, frame: ChartFrame, chars: number, publish = true): void {
    const pool = this.pools.get(key)!;
    if (pool.cutoff === null) { this.buffer(pool, frame, chars); return; }
    // The hub delivers each frame once, in cursor order; this history already holds its checkpoint.
    if (frame.checkpoint <= pool.cutoff || !pool.page || !pool.section) return;
    if (frame.type === "opening_round") return this.roundEnds(key, pool, frame, publish);
    pool.untouched = null;
    try {
      pool.page = applyChartFrame(pool.page, frame, this.options.request());
      this.passReplay(pool, frame);
      if (!this.behindShown(key, pool, frame, pool.page)) this.priceFrame(key, pool, frame, pool.page);
      this.pending.add(key);
      if (publish) this.queuePublish();
    } catch {
      this.refence(key, frame.checkpoint);
    }
  }

  /** The page's close after `frame`, as the price while it is fresh. */
  private priceFrame(key: string, pool: Pool, frame: ChartFrame, page: PoolCandlePage): void {
    const close = latestClose(page);
    const stillEmpty = pool.section?.state === "empty" && close === undefined && !pool.priceMissing;
    pool.section = this.priceRemaining(frame.provenance) <= 0
      ? { state: "stale", data: page, provenance: frame.provenance, reason: "indexer-lag" }
      : stillEmpty ? { state: "empty", provenance: frame.provenance } : { state: "available", data: page, provenance: frame.provenance };
    const price = this.framePrice(pool, frame, close);
    if (pool.section.state === "stale" && price === null) this.invalidatePrice(key);
    if (price !== undefined) this.pendingPrices.set(key, price);
  }
}
