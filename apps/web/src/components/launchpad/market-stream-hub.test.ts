import assert from "node:assert/strict";
import test from "node:test";

import { MARKET_STREAM_BUDGET, type MarketCoinSwap } from "@blast/core/modules/launchpad-contract/market-stream.ts";
import { listedType } from "../../../../../packages/core/test/fixtures/modules/social/listed-coins.ts";
import { trackedPoolCoins, indexedPoolCoin } from "@blast/core/modules/social/coins/coin-catalog.ts";
import { observeFrame } from "#web/components/social/coin-home/use-home-prices.ts";
import { ActivityHints } from "#web/components/social/home/activity-hints.ts";
import { ACTIVITY_ONLY_GRACE_MS, marketHintTransport, setHintDemand } from "#web/lib/live-stream/market-hints.ts";
import { liveCoinStats } from "./coin/live-coin.ts";
import { HIDDEN_GRACE_MS, LINGER_MS, MarketStreamHub, RECONNECT_MIN_MS, SET_ANSWER_MS, SETS_PER_MINUTE, SET_WINDOW_MS, STABLE_MS, type FenceDetail, type MarketEventSource, type MarketStreamState, type MarketTrade } from "./market-stream-hub.ts";

const CURVE = `blast_curve:0x${"11".repeat(32)}`;
const VENUE = `cetus:0x${"22".repeat(32)}`;
const OTHER = `blast_curve:0x${"33".repeat(32)}`;
const DEPLOYMENT = "ab".repeat(32);
const NOW = 1_790_000_000_000;
const expected = { network: "mainnet" as const, deployment: DEPLOYMENT };
const SUI = `0x${"0".repeat(63)}2::sui::SUI`;
const wireProvenance = (checkpoint: number) => ({ network: "mainnet", deployment_fingerprint: DEPLOYMENT, checkpoint, timestamp_ms: NOW + checkpoint, observed_ms: NOW + checkpoint + 20, lag_ms: 20, hops: { arrived_ms: NOW + checkpoint + 5, r2_put_ms: 38, written_ms: NOW + checkpoint + 15, picked_ms: NOW + checkpoint + 20 } });

function trade(checkpoint: number, part = 2, summary: unknown = { holders: checkpoint }) {
  return { type: "trade", cursor: `${checkpoint}:1:0:${part}`, checkpoint, timestamp_ms: NOW + checkpoint, provenance: wireProvenance(checkpoint), summary, trade: { cursor: `${checkpoint}:1:0:${part}`, timestamp_ms: NOW + checkpoint, digest: "1".repeat(32), pool_key: CURVE, venue: "blast_curve", trader: null, side: "buy", kind: "buy", quote_amount: "5", meme_amount: "3", price: "2", volume_usd: null, venue_swap: null } };
}

type SetFrame = { op: "set"; seq: number; pools: string[]; price_coins: string[]; presale: string | null; swap_coin?: string | null };

class Source implements MarketEventSource {
  closed = false;
  /** The hub gave up at a deadline: the source counts it as a failure. */
  failed = false;
  readonly listeners = new Map<string, ((event: { data?: string }) => void)[]>();
  readonly sent: string[] = [];
  readonly url: string;
  constructor(url: string) { this.url = url; }
  addEventListener(type: string, listener: (event: { data?: string }) => void): void { this.listeners.set(type, [...this.listeners.get(type) ?? [], listener]); }
  close(failed?: boolean): void { this.closed = true; this.failed = failed === true; }
  send(text: string): boolean { if (this.closed) return false; this.sent.push(text); return true; }
  emit(type: string, value: unknown = {}): void { for (const listener of this.listeners.get(type) ?? []) listener({ data: JSON.stringify(value) }); }
  fence(checkpoint: number, poolKey = CURVE): void { this.emit("status", { state: "live", pool_key: poolKey, checkpoint, cursor: `${checkpoint}:0:0:0`, provenance: wireProvenance(checkpoint) }); }
  /** `set`: this relay changes topics by message (every relay since the set protocol). */
  hello(heartbeat = false, set = true): void { this.emit("hint", { type: "hello", provenance: wireProvenance(1), heartbeat, ...(set ? { set: true } : {}) }); }
  pools(): string[] { return new URL(this.url, "https://blast.test").searchParams.getAll("pool"); }
  sets(): SetFrame[] { return this.sent.map((text) => JSON.parse(text) as SetFrame); }
  /** Answers the last `set` as the relay does: `held` is what the socket now holds. */
  answer(refusal?: Readonly<{ reason: string; retry_ms: number; held: Readonly<{ pools: string[]; price_coins: string[]; presale: string | null }> }>): void {
    const asked = this.sets().at(-1)!;
    const { seq } = asked;
    this.emit("set", refusal ? { seq, ok: false, reason: refusal.reason, retry_ms: refusal.retry_ms, held: refusal.held } : { seq, ok: true, held: { ...asked, swap_coin: asked.swap_coin ?? undefined } });
  }
}

function setup() {
  const sources: Source[] = [];
  const timers: { run: () => void; ms: number; at: number }[] = [];
  let now = 0;
  let visible = true;
  let online = true;
  const connectivity = new Set<() => void>();
  const visibility = new Set<() => void>();
  const onVisibilityChange = (listener: () => void) => {
    visibility.add(listener);
    return () => { visibility.delete(listener); };
  };
  const schedule = (run: () => void, ms: number) => { const timer = { run, ms, at: now + ms }; timers.push(timer); return () => { const index = timers.indexOf(timer); if (index >= 0) timers.splice(index, 1); }; };
  const hub = new MarketStreamHub({
    createSource: (url) => { const source = new Source(url); sources.push(source); return source; },
    schedule,
    defer: queueMicrotask, random: () => 0, visible: () => visible,
    onVisibilityChange, now: () => now,
    connectivity: {
      online: () => online,
      subscribe(listener: () => void) {
        connectivity.add(listener);
        return () => { connectivity.delete(listener); };
      },
    },
  });
  const fire = (ms: number) => { const timer = timers.find((entry) => entry.ms === ms)!; assert.ok(timer, `a ${ms} ms timer is pending`); timers.splice(timers.indexOf(timer), 1); timer.run(); };
  /** Moves the fake clock on, running each timer that falls due, in order. */
  const advance = (ms: number) => {
    const end = now + ms;
    for (;;) {
      const due = timers.filter((timer) => timer.at <= end).sort((a, b) => a.at - b.at)[0];
      if (!due) break;
      timers.splice(timers.indexOf(due), 1);
      now = due.at;
      due.run();
    }
    now = end;
  };
  /** The computer sleeps: the clock moves on and every timer stands still. */
  const sleep = (ms: number) => {
    now += ms;
    for (const timer of timers) timer.at += ms;
  };
  const setVisible = (value: boolean) => {
    visible = value;
    for (const listener of [...visibility]) listener();
  };
  const setOnline = (value: boolean) => {
    online = value;
    for (const listener of [...connectivity]) listener();
  };
  return { hub, sources, timers, fire, advance, sleep, setVisible, setOnline, connectivity, onVisibilityChange, schedule, visible: () => visible, now: () => now, source: () => sources.at(-1)!, listening: () => visibility.size > 0 };
}

function watcher(pools: string[] = [CURVE]) {
  const states: MarketStreamState[] = [];
  const poolStates: [string, MarketStreamState][] = [];
  const fences: [string, number][] = [];
  const trades: MarketTrade[] = [];
  const last = (pool: string) => poolStates.filter(([key]) => key === pool).at(-1)?.[1];
  return {
    pools, states, poolStates, fences, trades, last,
    listener: {
      state: (state: MarketStreamState) => states.push(state),
      pool: (pool: string, state: MarketStreamState) => poolStates.push([pool, state]),
      fence: (pool: string, checkpoint: number) => fences.push([pool, checkpoint]),
      trade: (value: MarketTrade) => trades.push(value),
    },
  };
}

/** A venue trade frame for `pool`. */
function poolTrade(pool: string, checkpoint: number, part = 2) {
  const frame = trade(checkpoint, part);
  return { ...frame, trade: { ...frame.trade, pool_key: pool, venue: pool.split(":")[0], kind: pool.startsWith("blast_curve") ? "buy" : "swap" } };
}

/** A hello from a relay that sends heartbeats every 4 s. */
function heartbeatHello(source: Source) {
  source.emit("hint", { type: "hello", provenance: wireProvenance(1), heartbeat: true, heartbeat_ms: MARKET_STREAM_BUDGET.heartbeatMs });
}

const settle = () => Promise.resolve();

test("two subscribers to the same pool share one source, and it closes after the last leaves", async () => {
  const s = setup();
  const chart = watcher();
  const list = watcher();
  const first = s.hub.subscribe({ pools: chart.pools, expected, listener: chart.listener });
  const second = s.hub.subscribe({ pools: list.pools, expected, listener: list.listener });
  await settle();
  assert.equal(s.sources.length, 1);
  assert.deepEqual(s.source().pools(), [CURVE]);
  s.source().fence(10);
  s.source().hello();
  assert.deepEqual(chart.states, ["connecting", "live"]);
  assert.deepEqual(list.states, ["connecting", "live"]);
  s.source().emit("market", trade(11));
  s.source().emit("market", trade(11)); // the same cursor again is delivered once
  assert.equal(chart.trades.length, 1);
  assert.equal(list.trades.length, 1);
  assert.deepEqual(list.trades[0].summary, { holders: 11 });
  assert.deepEqual(s.hub.summary(CURVE), { holders: 11 });
  first.stop();
  await settle();
  assert.equal(s.source().closed, false);
  second.stop();
  await settle();
  assert.equal(s.source().closed, false, "the socket lingers for the next page's screens");
  s.advance(LINGER_MS);
  assert.equal(s.source().closed, true);
  assert.equal(s.timers.length, 0);
  assert.equal(s.listening(), false);
});

test("changing and reconnecting a Discover page only accepts cues from its acknowledged coins", async () => {
  const s = setup();
  const brook = listedType("BROOK");
  const bell = listedType("BELL");
  const received: string[] = [];
  const watch = (coin: string) => s.hub.subscribe({
    pools: [], priceCoins: [coin], expected: null,
    listener: { state: () => {}, tradeCue: (cue) => received.push(cue.cursor) },
  });
  const hello = (source: Source) => source.emit("hint", {
    type: "hello", provenance: wireProvenance(1), set: true, trade_cues: true,
  });
  const answer = (source: Source, coin: string) => {
    const { seq } = source.sets().at(-1)!;
    assert.deepEqual(source.sets().at(-1), {
      op: "set", seq, pools: [], price_coins: [coin], presale: null, trade_cues: true,
    });
    source.emit("set", { seq, ok: true, held: { pools: [], price_coins: [coin], presale: null, trade_cues: true } });
  };
  const cue = (source: Source, coin_type: string, cp: number) => source.emit("trade_cue", {
    coin_type, cursor: `${cp}:1:1:0`, side: "sell", timestamp_ms: NOW + cp, quote_atoms: "50", usd: "12",
  });

  const pageTwo = watch(bell);
  await settle();
  const first = s.source();
  hello(first);
  answer(first, bell);
  cue(first, bell, 10);
  pageTwo.stop();
  const pageThree = watch(brook);
  await settle();
  cue(first, bell, 11);
  cue(first, brook, 12);
  answer(first, brook);
  cue(first, brook, 13);
  first.emit("error");
  s.fire(RECONNECT_MIN_MS);
  const second = s.source();
  assert.notEqual(second, first);
  assert.deepEqual(new URL(second.url, "https://blast.test").searchParams.getAll("price_coin"), [brook]);
  hello(second);
  answer(second, brook);
  cue(first, brook, 14);
  cue(second, bell, 15);
  cue(second, brook, 16);
  assert.deepEqual(received, ["10:1:1:0", "13:1:1:0", "16:1:1:0"]);
  pageThree.stop();
  await settle();
  assert.deepEqual(s.source().sets().at(-1), { op: "set", seq: 4, pools: [], price_coins: [], presale: null, trade_cues: false });
});

test("a legacy relay keeps its original heartbeat deadline and requires a new fence after loss", async () => {
  const s = setup();
  const chart = watcher();
  const subscription = s.hub.subscribe({ pools: chart.pools, expected, listener: chart.listener });
  const old = s.source();
  old.fence(10);
  old.hello(true);
  s.fire(45_000);
  assert.equal(old.closed, true);
  assert.equal(old.failed, true, "a missed heartbeat counts as a failure");
  assert.equal(chart.states.at(-1), "reconnecting");
  old.emit("market", trade(11));
  assert.equal(chart.trades.length, 0);

  s.fire(500);
  s.source().hello();
  s.source().fence(12);
  assert.equal(chart.states.at(-1), "live");
  assert.deepEqual(chart.fences, [[CURVE, 10], [CURVE, 12]]);
  subscription.stop();
  await settle();
  s.advance(LINGER_MS);
  assert.equal(s.timers.length, 0);
});

test("a late subscriber to a live pool starts from what the stream already delivered", async () => {
  const s = setup();
  const early = watcher();
  s.hub.subscribe({ pools: early.pools, expected, listener: early.listener });
  s.source().fence(10);
  s.source().hello();
  s.source().emit("market", trade(14));
  const late = watcher();
  s.hub.subscribe({ pools: late.pools, expected, listener: late.listener });
  await settle();
  assert.equal(s.sources.length, 1);
  assert.deepEqual(late.states, ["live"]);
  assert.deepEqual(late.fences, [[CURVE, 14]]);
  s.source().emit("market", trade(15));
  assert.equal(late.trades.length, 1);
  assert.equal(early.trades.length, 2);
});

test("Home's price-only stream gets the same 15 s when hidden; longer pauses it", () => {
  const s = setup();
  s.hub.subscribe({ pools: [], priceCoins: [SUI], expected: null, listener: { ...watcher([]).listener, tradeCue: () => {} } });
  s.source().hello();
  s.setVisible(false);
  assert.equal(s.source().closed, false, "a quick tab flip keeps Home's socket");
  s.setVisible(true);
  assert.equal(s.sources.length, 1, "coming back asks for no new ticket or socket");
  s.setVisible(false);
  s.fire(HIDDEN_GRACE_MS);
  assert.equal(s.source().closed, true);
  s.setVisible(true);
  assert.equal(s.sources.length, 2);
});

test("a hidden tab keeps its stream for 15 s; longer pauses it, and showing it again reconnects", async () => {
  const s = setup();
  const chart = watcher();
  s.hub.subscribe({ pools: chart.pools, expected, listener: chart.listener });
  s.source().fence(10);
  s.source().hello();
  s.setVisible(false);
  assert.ok(s.timers.some((timer) => timer.ms === HIDDEN_GRACE_MS));
  s.setVisible(true);
  assert.equal(s.timers.some((timer) => timer.ms === HIDDEN_GRACE_MS), false);
  assert.equal(s.sources.length, 1);
  assert.equal(s.source().closed, false);
  assert.deepEqual(chart.states, ["connecting", "live"]);
  s.setVisible(false);
  s.fire(HIDDEN_GRACE_MS);
  assert.equal(s.source().closed, true);
  assert.equal(chart.states.at(-1), "paused");
  s.setVisible(true);
  assert.equal(s.sources.length, 2);
  assert.equal(chart.states.at(-1), "connecting");
});

const FLUFF = `0x${"4".repeat(64)}::fluff::FLUFF`;

/** The open coin's chart, another screen of the page, and the coin's sound, which the tab keeps while hidden. */
async function keptCoin() {
  const s = setup();
  const chart = watcher();
  const other = watcher([OTHER]);
  const heard: MarketTrade[] = [];
  const screens = [
    s.hub.subscribe({ pools: chart.pools, coin: FLUFF, expected, listener: chart.listener }),
    s.hub.subscribe({ pools: other.pools, priceCoins: [SUI], expected, listener: other.listener }),
  ];
  const observed: (boolean | number)[] = [];
  s.hub.observe(FLUFF, { live: (live) => observed.push(live), trade: (frame) => { observed.push(frame.checkpoint); heard.push(frame); } });
  const keep = () => s.hub.keepWhileHidden(FLUFF, (frame) => heard.push(frame));
  const release = keep();
  await settle();
  s.source().hello();
  s.source().fence(10);
  s.source().fence(10, OTHER);
  if (s.source().sets().length) s.source().answer();
  const heardLive = () => heard.filter(({ historical, unseen }) => !historical || unseen).length;
  return { ...s, chart, other, screens, observed, heardLive, keep, release };
}

test("a coin kept for its sound is all a hidden tab streams, and only its sound gets it", async () => {
  const s = await keptCoin();
  const asked = s.source().sets().length;
  s.setVisible(false);
  s.source().emit("market", trade(11));
  assert.equal(s.source().sets().length, asked, "a quick look at another tab changes nothing");
  assert.equal(s.chart.trades.length, 1);
  s.fire(HIDDEN_GRACE_MS);
  await settle();
  assert.equal(s.sources.length, 1);
  assert.equal(s.source().closed, false);
  const { pools, price_coins } = s.source().sets().at(-1)!;
  assert.deepEqual([pools, price_coins], [[CURVE], []]);
  s.source().answer();
  s.source().emit("market", trade(12));
  assert.equal(s.heardLive(), 2);
  assert.equal(s.chart.trades.length, 1, "a paused screen gets nothing");
  assert.deepEqual(s.observed.slice(-2), [11, false], "nor does one that only follows the coin");
  assert.deepEqual([s.chart.states.at(-1), s.other.states.at(-1)], ["paused", "paused"]);

  s.setVisible(true);
  await settle();
  assert.equal(s.sources.length, 2, "every screen catches up from a new socket, as after a pause");
  assert.deepEqual(new Set(s.source().pools()), new Set([CURVE, OTHER]));
  s.source().hello();
  s.source().fence(13);
  s.source().fence(13, OTHER);
  assert.deepEqual([s.chart.last(CURVE), s.other.last(OTHER)], ["live", "live"]);

  s.setVisible(false);
  s.fire(HIDDEN_GRACE_MS);
  s.release();
  await settle();
  assert.equal(s.source().closed, true, "without the sound the hidden tab pauses as before");
  s.setVisible(true);
  assert.equal(s.sources.length, 3);
});

test("a connection lost while hidden comes back for the kept coin alone, and replays in silence", async () => {
  for (const lose of ["error", "offline"] as const) {
    const s = await keptCoin();
    s.setVisible(false);
    if (lose === "error") s.source().emit("error");
    else {
      s.setOnline(false);
      s.setOnline(true);
    }
    s.fire(500);
    await settle();
    assert.equal(s.sources.length, 2, lose);
    assert.deepEqual(s.source().pools(), [CURVE], `${lose} inside the grace`);
    s.source().hello();
    s.source().fence(12);
    s.source().emit("market", { ...trade(13), replayed: true });
    assert.equal(s.heardLive(), 0);
    s.source().emit("market", trade(14));
    assert.equal(s.heardLive(), 1);
  }
});

test("the kept coin's screen can go, and the turn can come, while the tab is hidden", async () => {
  const gone = await keptCoin();
  gone.setVisible(false);
  gone.fire(HIDDEN_GRACE_MS);
  gone.source().answer();
  gone.screens[0]!.stop();
  await settle();
  assert.equal(gone.source().closed, true, "nothing left to stream");
  gone.advance(LINGER_MS);
  gone.setVisible(true);
  await settle();
  assert.deepEqual(gone.source().pools(), [OTHER], "the screen that stayed gets its stream back");
  assert.equal(gone.source().closed, false);

  // Its connection drops, the retry finds nothing to stream, and only then its screen comes back.
  gone.setVisible(false);
  gone.source().emit("error");
  gone.fire(500);
  await settle();
  assert.equal(gone.source().closed, true);
  gone.hub.subscribe({ pools: [CURVE], coin: FLUFF, expected, listener: gone.chart.listener });
  await settle();
  gone.fire(500);
  await settle();
  assert.deepEqual([gone.source().pools(), gone.source().closed], [[CURVE], false], "its screen came back");

  const swapped = await keptCoin();
  swapped.setVisible(false);
  swapped.fire(HIDDEN_GRACE_MS);
  for (const screen of swapped.screens) screen.stop();
  await settle();
  const next = watcher([OTHER]);
  swapped.hub.subscribe({ pools: next.pools, expected, listener: next.listener });
  await settle();
  swapped.advance(LINGER_MS);
  swapped.setVisible(true);
  await settle();
  assert.deepEqual([swapped.source().pools(), next.states.at(-1)], [[OTHER], "connecting"], "a screen opened meanwhile is not cut off");

  const late = await keptCoin();
  late.release();
  late.setVisible(false);
  late.fire(HIDDEN_GRACE_MS);
  assert.equal(late.source().closed, true);
  late.keep();
  late.fire(500);
  await settle();
  assert.equal(late.sources.length, 2, "another tab gave its turn to this one");
  assert.deepEqual(late.source().pools(), [CURVE]);
});

test("a pool set change sends one set on the same socket and never opens a second stream", async () => {
  const s = setup();
  const coin = watcher();
  const first = s.hub.subscribe({ pools: coin.pools, expected, listener: coin.listener });
  s.source().fence(10);
  s.source().hello();
  const next = watcher([OTHER]);
  first.stop();
  s.hub.subscribe({ pools: next.pools, expected, listener: next.listener });
  await settle();
  assert.equal(s.sources.length, 1);
  assert.deepEqual(s.source().sets().map(({ pools }) => pools), [[OTHER]]);
  assert.deepEqual(next.states, ["connecting"], "the new pool waits for the answer and its fence");
  s.source().answer();
  s.source().fence(12, OTHER);
  assert.equal(next.states.at(-1), "live");
  assert.deepEqual(next.fences, [[OTHER, 12]]);
  assert.equal(coin.states.at(-1), "live", "a stopped subscriber hears nothing more");
});

test("a pool beyond the per-client budget is over budget, the rest is served, and it clears when a slot frees", async () => {
  const s = setup();
  // The older screen fills the budget exactly; its last pool (VENUE) is the one the newer screen pushes out.
  const fillers = Array.from({ length: MARKET_STREAM_BUDGET.maxPoolsPerClient - 2 }, (_, i) => `blast_curve:0x${(i + 0x100).toString(16).padStart(64, "0")}`);
  const chart = watcher([CURVE, ...fillers, VENUE]);
  s.hub.subscribe({ pools: chart.pools, expected, listener: chart.listener });
  const other = watcher([OTHER]);
  const newest = s.hub.subscribe({ pools: other.pools, expected, listener: other.listener });
  await settle();
  s.source().hello();
  assert.deepEqual(s.source().sets().at(-1)?.pools, [OTHER, CURVE, ...fillers], "the newest screen first, then what fits of the older one");
  s.source().answer();
  s.source().fence(10, OTHER);
  s.source().fence(10);
  for (const pool of fillers) s.source().fence(10, pool);
  assert.equal(chart.last(CURVE), "live");
  assert.equal(chart.last(VENUE), "over_budget");
  assert.equal(chart.states.at(-1), "over_budget");
  assert.equal(other.states.at(-1), "live");
  newest.stop();
  await settle();
  assert.deepEqual(s.source().sets().at(-1)?.pools, [CURVE, ...fillers, VENUE], "the freed slot goes to the waiting pool");
  s.source().answer();
  s.source().fence(11, VENUE);
  assert.equal(chart.last(VENUE), "live");
  assert.equal(chart.states.at(-1), "live");
  assert.deepEqual(chart.fences, [[CURVE, 10], ...fillers.map((pool) => [pool, 10]), [VENUE, 11]], "the kept pools keep their fences");
  assert.equal(s.sources.length, 1);
});

// This fails if one pool the reader never answers (or does not know) ends the socket, marks the
// other pool unavailable, or keeps a retry loop running.
test("a pool the relay never fences waits on its own; the socket and the other pool stream on", async () => {
  const s = setup();
  const chart = watcher([CURVE, VENUE]);
  const subscription = s.hub.subscribe({ pools: chart.pools, expected, listener: chart.listener });
  heartbeatHello(s.source());
  s.source().fence(10);
  for (let second = 0; second < 600; second += 4) {
    s.source().emit("heartbeat");
    s.advance(4_000);
  }
  assert.equal(s.sources.length, 1, "no reconnect in ten minutes");
  assert.equal(s.source().closed, false);
  assert.equal(chart.last(CURVE), "live");
  assert.equal(chart.last(VENUE), "connecting");
  assert.equal(subscription.ready(CURVE), true);
  assert.equal(subscription.ready(VENUE), false);
  assert.equal(subscription.state(VENUE), "connecting");
  assert.equal(subscription.state(OTHER), "over_budget", "a pool it never asked for");
  assert.equal(chart.states.includes("unavailable"), false);
});

test("not_found: the relay names one pool unavailable, keeps the socket, and may fence it later", async () => {
  const s = setup();
  const chart = watcher([CURVE, VENUE]);
  s.hub.subscribe({ pools: chart.pools, expected, listener: chart.listener });
  s.source().hello();
  s.source().fence(10);
  s.source().emit("status", { state: "unavailable", pool_key: VENUE });
  assert.equal(chart.last(VENUE), "unavailable");
  assert.equal(chart.last(CURVE), "live");
  assert.equal(s.source().closed, false);
  assert.equal(s.timers.some((timer) => timer.ms > 30_000), false, "no slow retry of the hub's own");
  s.source().emit("market", poolTrade(CURVE, 11));
  assert.equal(chart.trades.length, 1);
  s.source().fence(70, VENUE); // The relay asked again a minute later, and the reader knows it now.
  assert.equal(chart.last(VENUE), "live");
  assert.equal(chart.states.at(-1), "live");
  assert.equal(s.sources.length, 1);
});

test("before the hello, a pool-named unavailable marks that pool alone; the hello deadline still guards the socket", async () => {
  const s = setup();
  const chart = watcher();
  s.hub.subscribe({ pools: chart.pools, expected, listener: chart.listener });
  s.source().emit("status", { state: "unavailable", pool_key: CURVE });
  assert.deepEqual(chart.states, ["connecting"]);
  s.source().hello();
  assert.equal(chart.states.at(-1), "unavailable");
  assert.equal(s.timers.some((timer) => timer.ms === 10_000), false, "the handshake deadline is gone after the hello");
});

test("quiet pools stay live for ten minutes on heartbeats alone", async () => {
  const s = setup();
  const chart = watcher([CURVE, VENUE]);
  s.hub.subscribe({ pools: chart.pools, expected, listener: chart.listener });
  heartbeatHello(s.source());
  s.source().fence(10);
  s.source().fence(10, VENUE);
  for (let second = 0; second < 600; second += 4) {
    s.source().emit("heartbeat");
    s.advance(4_000);
  }
  assert.equal(s.sources.length, 1);
  assert.deepEqual(chart.states, ["connecting", "live"]);
  assert.deepEqual(chart.fences, [[CURVE, 10], [VENUE, 10]], "no fence again");
});

test("a busy pool and a quiet pool: every trade of the busy one arrives once and the quiet one stays live", async () => {
  const s = setup();
  const chart = watcher([CURVE, VENUE]);
  s.hub.subscribe({ pools: chart.pools, expected, listener: chart.listener });
  heartbeatHello(s.source());
  s.source().fence(10);
  s.source().fence(10, VENUE);
  for (let checkpoint = 11; checkpoint < 311; checkpoint++) {
    s.source().emit("market", poolTrade(CURVE, checkpoint));
    s.source().emit("heartbeat");
    s.advance(1_000);
  }
  assert.equal(chart.trades.length, 300);
  assert.equal(chart.last(VENUE), "live");
  assert.equal(s.sources.length, 1);
});

// This fails if an upstream loss on the relay drops fences, closes the socket, or never comes back live.
test("an upstream drop makes fenced pools stale, keeps the socket, and fresh or a new fence brings them back", async () => {
  const s = setup();
  const chart = watcher([CURVE, VENUE]);
  const subscription = s.hub.subscribe({ pools: chart.pools, expected, listener: chart.listener });
  heartbeatHello(s.source());
  s.source().fence(10);
  s.source().fence(10, VENUE);
  for (let second = 0; second < 600; second += 4) { // A long quiet spell first, on heartbeats.
    s.source().emit("heartbeat");
    s.advance(4_000);
  }
  s.source().emit("status", { state: "recovering" });
  assert.equal(chart.last(CURVE), "stale");
  assert.equal(chart.last(VENUE), "stale");
  assert.equal(subscription.ready(CURVE), false, "a stale pool polls");
  s.source().emit("heartbeat"); // The relay keeps heartbeats for 30 s.
  s.source().fence(20); // Resumed with a snapshot: a new fence for that pool.
  s.source().emit("status", { state: "fresh" });
  assert.equal(chart.last(CURVE), "live");
  assert.equal(chart.last(VENUE), "live", "a pool resumed by cursor keeps its fence");
  assert.deepEqual(chart.fences, [[CURVE, 10], [VENUE, 10], [CURVE, 20]]);
  assert.equal(s.sources.length, 1);
  assert.equal(s.source().closed, false);
});

test("stale, then recovery: a lagging relay marks pools stale while frames keep flowing", async () => {
  const s = setup();
  const chart = watcher([CURVE]);
  s.hub.subscribe({ pools: chart.pools, expected, listener: chart.listener });
  s.source().hello();
  s.source().fence(10);
  s.source().emit("status", { state: "stale" });
  assert.equal(chart.states.at(-1), "stale");
  s.source().emit("market", trade(11));
  assert.equal(chart.trades.length, 1);
  s.source().emit("status", { state: "fresh" });
  assert.equal(chart.states.at(-1), "live");
  assert.deepEqual(chart.fences, [[CURVE, 10]]);
});

test("a late source is told to the coin's observers alone: its pools stay live and keep their price", async () => {
  const s = setup();
  const coin = `0x${"44".repeat(32)}::meme::MEME`;
  const chart = watcher([CURVE]);
  s.hub.subscribe({ pools: chart.pools, expected, coin, listener: chart.listener });
  s.source().hello();
  s.source().fence(10);
  const told: unknown[] = [];
  s.hub.observe(coin, { live: (live, pools, late) => told.push([live, pools?.get(CURVE), late]), trade: () => {} });
  const states = chart.states.length;
  s.source().emit("status", { state: "late" });
  s.source().emit("status", { state: "fresh" });
  s.source().emit("status", { state: "late" });
  s.source().emit("error");
  s.fire(RECONNECT_MIN_MS);
  s.source().hello();
  s.source().fence(11);
  assert.deepEqual(told.filter((each) => (each as unknown[])[0]), [
    [true, "live", false], [true, "live", true], [true, "live", false], [true, "live", true], [true, "live", false],
  ], "a new connection starts on time");
  assert.deepEqual(chart.states.slice(states, states + 1), ["reconnecting"], "no pool heard of it before the drop");
});

test("a pool the relay re-fences is recovering while the other pool streams", async () => {
  const s = setup();
  const chart = watcher([CURVE, VENUE]);
  s.hub.subscribe({ pools: chart.pools, expected, listener: chart.listener });
  s.source().hello();
  s.source().fence(10);
  s.source().fence(10, VENUE);
  s.source().emit("status", { state: "recovering", pool_key: VENUE });
  assert.equal(chart.last(VENUE), "recovering");
  s.source().emit("market", poolTrade(VENUE, 11));
  s.source().emit("market", poolTrade(CURVE, 11));
  assert.deepEqual(chart.trades.map(({ poolKey }) => poolKey), [CURVE], "a frame for an unfenced pool is dropped");
  s.source().fence(12, VENUE);
  assert.equal(chart.last(VENUE), "live");
  assert.equal(s.sources.length, 1);
});

test("an oversized or bad frame re-fences only its pool, on the same socket", async () => {
  const s = setup();
  const chart = watcher([CURVE, VENUE]);
  s.hub.subscribe({ pools: chart.pools, expected, listener: chart.listener });
  s.source().hello();
  s.source().fence(10);
  s.source().fence(10, VENUE);
  s.source().emit("market", { ...poolTrade(CURVE, 15), padding: "x".repeat(MARKET_STREAM_BUDGET.maxUpstreamFrameChars) });
  assert.deepEqual(chart.fences.at(-1), [CURVE, 15], "the pool reads history through the lost frame");
  s.source().emit("market", { ...poolTrade(VENUE, 16), trade: { ...poolTrade(VENUE, 16).trade, side: "sideways" } });
  assert.deepEqual(chart.fences.at(-1), [VENUE, 16]);
  s.source().emit("market", poolTrade(CURVE, 17));
  assert.equal(chart.trades.length, 1, "frames after the new fence still stream");
  assert.equal(s.sources.length, 1);
  assert.equal(s.source().closed, false);
  assert.equal(chart.last(CURVE), "live");
  s.source().listeners.get("market")![0]!({ data: "{not json" });
  assert.equal(s.source().closed, false, "a frame no pool can be blamed for re-fences, never reconnects");
});

test("a trade that names one that never came reads that pool's history again", async () => {
  const s = setup();
  const other = `blast_curve:0x${"33".repeat(32)}`;
  const chart = watcher([CURVE, other]);
  s.hub.subscribe({ pools: chart.pools, expected, listener: chart.listener });
  s.source().hello();
  s.source().fence(10);
  s.source().fence(10, other);
  s.source().emit("market", { ...poolTrade(CURVE, 11), previous: "10:1:0:2" });
  s.source().emit("market", { ...poolTrade(CURVE, 12), previous: "11:1:0:2" });
  s.source().emit("market", { ...poolTrade(CURVE, 13), previous: null });
  s.source().emit("market", poolTrade(CURVE, 14));
  assert.equal(chart.trades.length, 4);
  assert.deepEqual(chart.fences, [[CURVE, 10], [other, 10]], "history has it, a frame had it, or the reader does not say");

  s.source().emit("market", { ...poolTrade(CURVE, 17), previous: "16:1:0:2" });
  s.source().emit("market", { ...poolTrade(other, 18), previous: "17:1:0:2" });
  assert.deepEqual(chart.fences.slice(2), [[CURVE, 17], [other, 18]], "after other trades, and as the first one");
  s.source().emit("market", { ...poolTrade(CURVE, 19), previous: "17:1:0:2" });
  s.source().emit("market", { ...poolTrade(other, 19), previous: "18:1:0:2" });
  assert.equal(chart.trades.length, 6);
  assert.equal(chart.fences.length, 4, "the new history has the trade that was missed");
});

test("a trade lost from a resumed replay is noticed, though the fence itself is past it", async () => {
  const s = setup();
  const chart = watcher();
  s.hub.subscribe({ pools: chart.pools, expected, listener: chart.listener });
  s.source().hello();
  s.source().fence(10);
  s.source().emit("market", poolTrade(CURVE, 11));
  s.source().emit("error");
  s.advance(RECONNECT_MIN_MS);
  s.source().hello();
  s.source().emit("status", {
    state: "live", pool_key: CURVE, checkpoint: 13, provenance: wireProvenance(13),
    cursor: poolTrade(CURVE, 11).trade.cursor, resumed: true, replay_through: poolTrade(CURVE, 13).cursor,
  });
  const fences = chart.fences.length;
  s.source().emit("market", { ...poolTrade(CURVE, 13), previous: poolTrade(CURVE, 12).trade.cursor });
  assert.deepEqual(chart.fences.slice(fences), [[CURVE, 13]], "history was only read through 11");
});

test("a pool that reads its history again knows whether the trade that made it do so had a price", async () => {
  const s = setup();
  const missing: boolean[] = [];
  s.hub.subscribe({ pools: [CURVE], expected, listener: { state: () => {}, fence: (_key, _at, { priceMissing }) => missing.push(priceMissing === true) } });
  s.source().hello();
  s.source().fence(10);
  const lost = (checkpoint: number, price: string | null) => s.source().emit("market", {
    ...poolTrade(CURVE, checkpoint), previous: poolTrade(CURVE, checkpoint - 1).trade.cursor, trade: { ...poolTrade(CURVE, checkpoint).trade, price },
  });
  lost(12, null);
  lost(14, "2");
  s.source().emit("market", { ...poolTrade(CURVE, 15), trade: { ...poolTrade(CURVE, 15).trade, price: null } });
  s.source().emit("market", { ...poolTrade(CURVE, 16), trade: { ...poolTrade(CURVE, 16).trade, kind: "opening_round_fill" } }); // sets no price
  s.source().emit("market", poolTrade(CURVE, 14)); // nor does one told before
  s.advance(5_000);
  assert.deepEqual(missing, [false, true, true], "at once for the first loss, then from the newest trade the wait let by");
  s.advance(60_000);
  lost(20, "2");
  assert.equal(missing.at(-1), false);
});

// This fails if a priced trade replayed after a reconnect hides from the next chart that the newest trade has no price.
test("a trade replayed from before the fence does not change what the fence said of the price", async () => {
  const s = setup();
  s.hub.subscribe({ pools: [CURVE], expected, listener: { state: () => {} } });
  s.source().hello();
  s.source().fence(10);
  s.source().emit("market", poolTrade(CURVE, 11));
  s.source().emit("error");
  s.advance(RECONNECT_MIN_MS);
  s.source().hello();
  s.source().emit("status", {
    state: "live", pool_key: CURVE, checkpoint: 13, provenance: wireProvenance(13), price_missing: true,
    cursor: poolTrade(CURVE, 11).trade.cursor, resumed: true, replay_through: poolTrade(CURVE, 13).cursor,
  });
  const told = async () => { const missing: boolean[] = []; s.hub.subscribe({ pools: [CURVE], expected, listener: { state: () => {}, fence: (_key, _at, { priceMissing }) => missing.push(priceMissing === true) } }); await Promise.resolve(); return missing; };
  s.source().emit("market", poolTrade(CURVE, 12));
  assert.deepEqual(await told(), [true]);
  s.source().emit("market", poolTrade(CURVE, 14));
  assert.deepEqual(await told(), [false]);
});

// This fails if a fence names a later trade than the one without a price, so that a priced trade still to be replayed seems to come before it.
test("a fence says which trade has no price and what its replay goes on to", async () => {
  const s = setup();
  s.hub.subscribe({ pools: [CURVE], expected, listener: { state: () => {} } });
  const told = async () => { let last: FenceDetail | undefined; s.hub.subscribe({ pools: [CURVE], expected, listener: { state: () => {}, fence: (_key, _at, detail) => { last = detail; } } }); await Promise.resolve(); return [last?.lastEvent, last?.unpriced, last?.through]; };
  const at = (checkpoint: number) => poolTrade(CURVE, checkpoint).cursor;
  const unpriced = (checkpoint: number) => ({ ...poolTrade(CURVE, checkpoint), trade: { ...poolTrade(CURVE, checkpoint).trade, price: null } });
  s.source().hello();
  s.source().fence(10);
  s.source().emit("market", poolTrade(CURVE, 11));
  assert.deepEqual(await told(), [11, undefined, undefined]);
  s.source().emit("error");
  s.advance(RECONNECT_MIN_MS);
  s.source().hello();
  s.source().emit("status", {
    state: "live", pool_key: CURVE, checkpoint: 16, provenance: wireProvenance(16),
    cursor: poolTrade(CURVE, 11).trade.cursor, resumed: true, replay_through: at(16),
  });
  s.source().emit("market", unpriced(12));
  assert.deepEqual(await told(), [12, at(12), at(16)]);
  s.source().emit("market", { ...unpriced(14), previous: poolTrade(CURVE, 13).trade.cursor });
  assert.deepEqual(await told(), [16, poolTrade(CURVE, 14).trade.cursor, undefined], "history through 16 is read, and trade 15 is still to come");
  s.source().emit("market", poolTrade(CURVE, 15));
  assert.deepEqual(await told(), [16, undefined, undefined]);
});

// This fails if a screen that joins while a pool waits for its next fence starts from history that misses the lost trade.
test("a screen that joins before a lost trade's fence needs history through that trade", async () => {
  const s = setup();
  s.hub.subscribe({ pools: [CURVE], coin: FLUFF, expected, listener: { state: () => {} } });
  s.source().hello();
  s.source().fence(10);
  const lost = (checkpoint: number) => s.source().emit("market", { ...poolTrade(CURVE, checkpoint), previous: poolTrade(CURVE, checkpoint - 1).trade.cursor });
  lost(12);
  lost(14); // the second waits
  const reach: (number | string | undefined)[] = [];
  s.hub.subscribe({ pools: [CURVE], expected, listener: { state: () => {}, fence: (_key, _at, { lastEvent, last }) => reach.push(lastEvent, last) } });
  await Promise.resolve();
  assert.deepEqual(reach, [14, poolTrade(CURVE, 14).trade.cursor]);
  // Trade 15 is announced meanwhile: the next screen's history must hold it too.
  const announced = poolTrade(CURVE, 15).trade.cursor;
  s.hub.checkTradeHint(FLUFF, "blast_curve", announced);
  const details: FenceDetail[] = [];
  s.hub.subscribe({ pools: [CURVE], expected, listener: { state: () => {}, fence: (_key, _at, detail) => details.push(detail) } });
  await Promise.resolve();
  assert.deepEqual(details.map(({ lastEvent, last, announced: named }) => [lastEvent, last, named]), [[15, announced, announced]]);
});

// This fails if a trade whose frame cannot be read passes for one that was never made: its history alone does not say that it has a price.
test("a fence names the trade of a frame that could not be read", () => {
  const s = setup();
  const fences: FenceDetail[] = [];
  s.hub.subscribe({ pools: [CURVE], expected, listener: { state: () => {}, fence: (_key, _at, detail) => fences.push(detail) } });
  s.source().hello();
  s.source().fence(10);
  const { trade: made, ...frame } = poolTrade(CURVE, 11);
  s.source().emit("market", { ...frame, trade: { ...made, side: "sideways" } });
  assert.deepEqual([fences.length, fences.at(-1)?.announced], [2, made.cursor]);
});

test("the history read for a bad trade holds that trade: the next one names it and is not taken for a gap", () => {
  const s = setup();
  const chart = watcher([CURVE]);
  s.hub.subscribe({ pools: chart.pools, expected, listener: chart.listener });
  s.source().hello();
  s.source().fence(10);
  s.source().emit("market", { ...poolTrade(CURVE, 11), trade: { ...poolTrade(CURVE, 11).trade, side: "sideways" } });
  s.source().emit("market", { ...poolTrade(CURVE, 12), previous: poolTrade(CURVE, 11).trade.cursor });
  assert.deepEqual([chart.fences.length, chart.trades.length], [2, 1]);
});

test("repeated bad frames on one pool back off its local re-fences (0, 5, 10, 30 s) and reset once a fence holds a minute", async () => {
  const s = setup();
  const chart = watcher([CURVE, VENUE]);
  s.hub.subscribe({ pools: chart.pools, expected, listener: chart.listener });
  s.source().hello();
  s.source().fence(10);
  s.source().fence(10, VENUE);
  const bad = (checkpoint: number) => s.source().emit("market", { ...poolTrade(CURVE, checkpoint), trade: { ...poolTrade(CURVE, checkpoint).trade, side: "sideways" } });
  const curveFences = () => chart.fences.filter(([pool]) => pool === CURVE).length;
  bad(11);
  assert.equal(curveFences(), 2, "the first re-fence is at once");
  bad(12);
  assert.equal(curveFences(), 2);
  assert.equal(chart.last(CURVE), "recovering", "while it waits the pool polls");
  assert.equal(chart.last(VENUE), "live");
  bad(13); // frames while it waits are dropped, not re-fenced again
  s.source().emit("market", poolTrade(CURVE, 14));
  assert.equal(chart.trades.length, 0);
  s.advance(5_000);
  assert.deepEqual(chart.fences.at(-1), [CURVE, 14]);
  assert.equal(chart.last(CURVE), "live");
  bad(15);
  s.advance(9_999);
  assert.equal(curveFences(), 3);
  s.advance(1);
  assert.equal(curveFences(), 4);
  s.advance(60_000); // the fence held: the count resets
  bad(16);
  assert.equal(curveFences(), 5, "at once again");
  assert.equal(s.sources.length, 1);
});

test("a candle interval no chart reads (1s) is skipped, not a bad frame", async () => {
  const s = setup();
  const chart = watcher();
  s.hub.subscribe({ pools: chart.pools, expected, migration: () => null, listener: chart.listener });
  s.source().hello();
  s.source().fence(10);
  s.source().emit("market", { type: "candle_closed", pool_key: CURVE, cursor: "11:1:0:2", checkpoint: 11, timestamp_ms: NOW + 11, provenance: wireProvenance(11), interval: "1s", candle: {} });
  assert.deepEqual(chart.fences, [[CURVE, 10]]);
  s.source().emit("market", trade(12));
  assert.equal(chart.trades.length, 1);
});

// This fails if screens wait for good for a replay whose last event none of them is given.
test("a replay that ends in a frame no chart reads sends its screens to history", async () => {
  const s = setup();
  const chart = watcher();
  const fences: FenceDetail[] = [];
  s.hub.subscribe({ pools: chart.pools, expected, migration: () => null, listener: { ...chart.listener, fence: (_key, _at, detail) => fences.push(detail) } });
  s.source().hello();
  s.source().fence(10);
  s.source().emit("market", poolTrade(CURVE, 11));
  s.source().emit("error");
  s.advance(RECONNECT_MIN_MS);
  s.source().hello();
  const end = "13:0:0:1";
  s.source().emit("status", { state: "live", pool_key: CURVE, checkpoint: 13, provenance: wireProvenance(13), cursor: poolTrade(CURVE, 11).trade.cursor, resumed: true, replay_through: end });
  s.source().emit("market", poolTrade(CURVE, 12));
  assert.equal(fences.at(-1)?.through, end);
  const closed = { type: "candle_closed", pool_key: CURVE, cursor: end, checkpoint: 13, timestamp_ms: NOW + 13, provenance: wireProvenance(13), interval: "1s", candle: {} };
  s.source().emit("market", closed);
  assert.deepEqual([fences.length, fences.at(-1)?.lastEvent, fences.at(-1)?.through], [3, 13, undefined]);
  s.source().emit("market", closed);
  s.advance(30_000); // past the wait of a second re-fence
  assert.equal(fences.length, 3, "once");
});

// This fails if the next chart takes an earlier trade of the same checkpoint for the newest one.
test("a fence names the trade a hint told of when no frame brought it", async () => {
  const s = setup();
  const fences: FenceDetail[] = [];
  s.hub.subscribe({ pools: [CURVE], coin: FLUFF, expected, listener: { state: () => {}, fence: (_key, _at, detail) => fences.push(detail) } });
  s.source().hello();
  s.source().fence(10);
  s.hub.checkTradeHint(FLUFF, "blast_curve", "12:3:0:0");
  s.advance(750);
  assert.deepEqual([fences.length, fences.at(-1)?.lastEvent, fences.at(-1)?.last], [2, 12, "12:3:0:0"]);
});

test("a listener that throws harms only itself", async () => {
  const s = setup();
  const good = watcher();
  s.hub.subscribe({ pools: [CURVE], expected, listener: { state: () => { throw new Error("state"); }, fence: () => { throw new Error("fence"); }, trade: () => { throw new Error("trade"); } } });
  s.hub.subscribe({ pools: good.pools, expected, listener: good.listener });
  await settle();
  s.source().hello();
  s.source().fence(10);
  s.source().emit("market", trade(11));
  assert.deepEqual(good.fences, [[CURVE, 10]]);
  assert.equal(good.trades.length, 1);
  assert.equal(good.states.at(-1), "live");
  assert.equal(s.sources.length, 1);
  assert.equal(s.source().closed, false);
});

test("heartbeat silence over 9 s reconnects with backoff and fences again", async () => {
  const s = setup();
  const chart = watcher();
  s.hub.subscribe({ pools: chart.pools, expected, listener: chart.listener });
  heartbeatHello(s.source());
  s.source().fence(10);
  s.advance(MARKET_STREAM_BUDGET.heartbeatTimeoutMs);
  assert.equal(s.sources[0].closed, true);
  assert.equal(s.sources[0].failed, true);
  assert.equal(chart.states.at(-1), "reconnecting");
  s.advance(500);
  assert.equal(s.sources.length, 2);
  s.source().hello();
  s.source().fence(12);
  assert.equal(chart.states.at(-1), "live");
});

test("socket rotation: the relay closes, the hub reconnects at once with a short backoff and fences each pool again", async () => {
  const s = setup();
  const chart = watcher([CURVE, VENUE]);
  s.hub.subscribe({ pools: chart.pools, expected, listener: chart.listener });
  s.source().hello();
  s.source().fence(10);
  s.source().fence(10, VENUE);
  s.advance(45 * 60_000);
  s.source().emit("error");
  assert.equal(chart.states.at(-1), "reconnecting");
  s.advance(500);
  s.source().hello();
  s.source().fence(30);
  s.source().fence(30, VENUE);
  assert.equal(chart.states.at(-1), "live");
  assert.deepEqual(chart.fences.slice(2), [[CURVE, 30], [VENUE, 30]]);
  assert.equal(chart.states.includes("unavailable"), false);
});

test("the backoff runs 500 ms doubling up to 30 s", async () => {
  const s = setup();
  s.hub.subscribe({ pools: [CURVE], expected, listener: watcher().listener });
  const waits: number[] = [];
  for (let attempt = 0; attempt < 8; attempt++) {
    s.source().emit("error");
    const wait = s.timers.find((timer) => timer.ms !== 10_000)!.ms;
    waits.push(wait);
    s.advance(wait);
  }
  assert.deepEqual(waits, [500, 1_000, 2_000, 4_000, 8_000, 16_000, 30_000, 30_000]);
});

test("going offline parks the live stream and coming online resumes the tape once", async () => {
  const s = setup();
  const chart = watcher();
  const subscription = s.hub.subscribe({ pools: chart.pools, expected, listener: chart.listener });
  const first = s.source();
  first.hello();
  first.fence(10);
  first.emit("market", trade(11));

  s.setOnline(false);
  s.advance(90_000);
  assert.equal(first.closed, true);
  assert.equal(s.sources.length, 1, "no new admission while the browser is offline");
  assert.equal(chart.states.at(-1), "paused");

  s.setVisible(false);
  s.setOnline(true);
  assert.equal(s.sources.length, 1, "a hidden tab still waits");
  s.setVisible(true);
  s.setOnline(true);
  s.advance(RECONNECT_MIN_MS);
  assert.equal(s.sources.length, 2, "one visible recovery despite both wake signals");
  assert.deepEqual(new URL(s.source().url, "https://www.blast.fun").searchParams.getAll("resume"), [`${CURVE}~11:1:0:2`]);
  first.emit("market", trade(12));
  assert.deepEqual(chart.trades.map(({ trade }) => trade.cursor), ["11:1:0:2"]);

  subscription.stop();
  await settle();
  s.advance(LINGER_MS);
  assert.equal(s.connectivity.size, 0);
  s.setOnline(true);
  assert.equal(s.sources.length, 2);
});

test("starting Home while offline waits until the browser is online", () => {
  const s = setup();
  s.setOnline(false);
  const chart = watcher([]);
  s.hub.subscribe({ pools: [], homeRank: true, expected: null, listener: chart.listener });
  s.advance(90_000);
  assert.equal(s.sources.length, 0);
  assert.equal(chart.states.at(-1), "paused");
  s.setOnline(true);
  s.setOnline(true);
  s.advance(RECONNECT_MIN_MS);
  assert.equal(s.sources.length, 1);
});

test("a tab hidden over 15 s pauses; shown during a backoff it reconnects at once", async () => {
  const s = setup();
  const chart = watcher();
  s.hub.subscribe({ pools: chart.pools, expected, listener: chart.listener });
  s.source().hello();
  s.source().fence(10);
  for (let attempt = 0; attempt < 5; attempt++) {
    s.source().emit("error");
    s.advance(s.timers.find((timer) => timer.ms !== 10_000)!.ms);
  }
  s.source().emit("error");
  assert.ok(s.timers.some((timer) => timer.ms === 16_000), "a long backoff is pending");
  s.setVisible(false);
  s.advance(HIDDEN_GRACE_MS + 1_000);
  assert.equal(chart.states.at(-1), "paused", "the backoff ends in a hidden tab: it pauses");
  const opened = s.sources.length;
  s.setVisible(true);
  assert.equal(s.sources.length, opened + 1, "shown again: at once");
  s.source().emit("error");
  s.setVisible(false);
  s.setVisible(true);
  assert.equal(s.sources.length, opened + 2, "shown during a backoff: at once, the backoff cancelled");
  assert.equal(s.timers.some((timer) => timer.ms >= 500 && timer.ms !== 10_000), false);
});

// This fails if the new hub cannot live with the relay already deployed: it sends only live and
// unavailable, ends the socket after a stalled pool, and sends resync.
test("the old relay: a pool's unavailable then close waits a minute before reopening, and resync ends the socket", async () => {
  const s = setup();
  const chart = watcher([CURVE, VENUE]);
  s.hub.subscribe({ pools: chart.pools, expected, listener: chart.listener });
  s.source().hello();
  s.source().fence(10);
  s.source().emit("status", { state: "unavailable", pool_key: VENUE });
  s.source().emit("error"); // The old relay stops the client after a stall.
  assert.equal(chart.states.at(-1), "reconnecting");
  s.advance(30_000);
  assert.equal(s.sources.length, 1, "no quick reopen loop against an old relay");
  s.advance(30_000);
  assert.equal(s.sources.length, 2);
  s.source().hello();
  s.source().fence(11);
  assert.equal(chart.last(CURVE), "live");
  s.source().emit("resync", { state: "resync", pool_key: CURVE });
  assert.equal(s.source().closed, true);
  assert.equal(chart.states.at(-1), "reconnecting");
  s.advance(1_000);
  assert.equal(s.sources.length, 3);
});

test("without the hint handshake the deadline reconnects with backoff, as an upstream fault", async () => {
  const s = setup();
  const chart = watcher();
  s.hub.subscribe({ pools: chart.pools, expected, listener: chart.listener });
  s.source().fence(10);
  s.fire(10_000);
  assert.equal(s.source().failed, true, "a missed hello counts as a failure");
  assert.deepEqual(chart.states, ["connecting", "reconnecting"]);
  s.fire(500);
  assert.equal(s.sources.length, 2);
});

test("a dropped stream is not live and retries with growing backoff", async () => {
  const s = setup();
  const chart = watcher();
  s.hub.subscribe({ pools: chart.pools, expected, listener: chart.listener });
  s.source().emit("error");
  assert.equal(s.source().closed, true);
  assert.equal(s.source().failed, false, "the source already counted its own close");
  assert.deepEqual(chart.states, ["connecting", "reconnecting"]);
  s.fire(500);
  assert.equal(s.sources.length, 2);
  s.source().emit("error");
  s.fire(1_000);
  assert.equal(s.sources.length, 3);
  assert.equal(chart.states.includes("live"), false);
  s.source().fence(10);
  s.source().hello();
  assert.equal(chart.states.at(-1), "live");
  s.source().emit("error");
  assert.ok(s.timers.some((timer) => timer.ms === 2_000), "a moment of live does not reset the backoff");
  s.fire(2_000);
  s.source().fence(10);
  s.source().hello();
  s.fire(STABLE_MS);
  s.source().emit("error");
  assert.ok(s.timers.some((timer) => timer.ms === 500), "a connection that stayed live resets the backoff");
});

// This fails if a refused tab loops on the socket, never retries it, or leaves
// a subscriber thinking it is live (its polls stop) during the wait.
test("a refused stream is unavailable for the wait it names, then the socket is tried again", async () => {
  const s = setup();
  const chart = watcher();
  s.hub.subscribe({ pools: chart.pools, expected, listener: chart.listener });
  s.source().listeners.get("refused")![0]!({ data: "60000" });
  assert.equal(s.source().closed, true);
  assert.deepEqual(chart.states, ["connecting", "unavailable"]);
  assert.deepEqual(s.timers.map(({ ms }) => ms), [60_000], "one retry, at the end of the wait");
  const late = watcher();
  s.hub.subscribe({ pools: late.pools, expected, listener: late.listener });
  await settle();
  assert.deepEqual(late.states, ["unavailable"], "a later subscriber to the same pools is told the truth");
  s.fire(60_000);
  assert.equal(s.sources.length, 2, "the socket is tried again after the wait");
  assert.equal(chart.states.at(-1), "connecting");
  s.source().fence(10);
  s.source().hello();
  assert.equal(chart.states.at(-1), "live");
  s.source().listeners.get("refused")![0]!({ data: "60000" });
  s.setVisible(false);
  s.setVisible(true);
  assert.equal(s.sources.length, 3, "a tab shown again asks the source at once (it answers at once while the wait lasts)");
});

function legacy() {
  let opened = 0;
  const create = () => { opened++; return { send: () => {}, close: () => {}, onmessage: null, onclose: null }; };
  return { create, opened: () => opened };
}

function activityClient(s: ReturnType<typeof setup>) {
  const fallback = legacy();
  const hints = new ActivityHints({
    url: "/hints",
    createSocket: (url) => marketHintTransport(url, fallback.create, (run) => { s.schedule(run, ACTIVITY_ONLY_GRACE_MS); }),
    now: s.now,
    setTimeout: s.schedule,
    clearTimeout: (cancel) => { if (typeof cancel === "function") cancel(); },
    random: () => 0.99,
    visible: s.visible,
    onVisibilityChange: s.onVisibilityChange,
    setDemand: setHintDemand,
    metric: () => {},
  });
  return { hints, fallback };
}

test("hint clients wait for the market hello across a pool change and a long hide, without the legacy stream", async () => {
  const s = setup();
  const fallback = legacy();
  const chart = watcher();
  const first = s.hub.subscribe({ pools: chart.pools, expected, listener: chart.listener });
  const hints = marketHintTransport("/hints", fallback.create, queueMicrotask);
  const frames: string[] = [];
  hints.onmessage = ({ data }) => frames.push(String(data));
  first.stop();
  s.hub.subscribe({ pools: [OTHER], expected, listener: watcher([OTHER]).listener });
  await settle();
  assert.equal(fallback.opened(), 0, "a pool change before the hello keeps waiting");
  s.source().hello();
  assert.equal(frames.length, 1);
  s.source().answer();
  s.source().fence(10, OTHER);
  let disconnected = 0;
  hints.onclose = () => { disconnected++; };
  s.setVisible(false);
  s.fire(HIDDEN_GRACE_MS);
  assert.equal(disconnected, 0, "the hint client waits on the same carrier for its new handshake");
  const returning = marketHintTransport("/hints", fallback.create, queueMicrotask);
  await settle();
  s.setVisible(true);
  s.source().fence(12, OTHER);
  s.source().hello();
  assert.equal(fallback.opened(), 0, "a tab shown again waits for the new hello");
  returning.close();
});

/** Home: prices only, then left for a page that wants no topics but has a hint client (an open sale page). */
async function homeToSale(s: ReturnType<typeof setup>) {
  const { hints, fallback } = activityClient(s);
  const home = s.hub.subscribe({ pools: [], priceCoins: [SUI], expected: null, listener: watcher([]).listener });
  s.source().hello();
  const leave = hints.subscribe("sale", () => {});
  await settle();
  home.stop();
  await settle();
  s.advance(LINGER_MS);
  return { fallback, hints, leave };
}

const topicsOf = ({ pools, price_coins, presale }: SetFrame) => ({ pools, price_coins, presale });

test("with hint clients and nothing wanted, the socket stays and sends one empty set; a coin page then reuses it", async (t) => {
  const s = setup();
  const { fallback, hints, leave } = await homeToSale(s);
  t.after(leave);
  const arrivals: string[] = [];
  t.after(hints.subscribeHints(({ cause }) => arrivals.push(cause)));
  assert.equal(s.source().closed, false, "hint clients still read the socket");
  assert.deepEqual(s.source().sets().map(topicsOf), [{ pools: [], price_coins: [], presale: null }]);
  s.source().answer();
  s.advance(LINGER_MS * 10);
  assert.equal(s.source().closed, false);
  assert.equal(s.source().sent.length, 1, "one empty set, nothing more");
  assert.equal(fallback.opened(), 0, "hint clients never open their own socket");
  s.source().emit("hint", { type: "pong" });
  s.source().emit("hint", { type: "activity" });
  assert.deepEqual(arrivals, ["hint"], "hints keep arriving after the empty set");
  const coin = watcher();
  s.hub.subscribe({ pools: coin.pools, expected, listener: coin.listener });
  await settle();
  assert.equal(s.sources.length, 1, "the coin page reuses the socket");
  assert.deepEqual(s.source().sets().map(topicsOf).at(-1), { pools: [CURVE], price_coins: [], presale: null });
  s.source().answer();
  s.source().fence(10);
  assert.equal(coin.states.at(-1), "live");
  assert.equal(fallback.opened(), 0);
  leave();
  assert.equal(s.source().closed, false, "a socket with topics outlives its hint clients");
  assert.ok(s.timers.every(({ ms }) => ms !== LINGER_MS), "market topics do not start an idle timer");
});

test("a socket kept for hint clients closes LINGER_MS after the last one leaves", async (t) => {
  const s = setup();
  const { fallback, hints, leave } = await homeToSale(s);
  t.after(leave);
  s.source().answer();
  leave();
  const next = hints.subscribe("another sale", () => {});
  t.after(next);
  s.advance(LINGER_MS - 100);
  next();
  s.advance(100);
  assert.equal(s.source().closed, false, "the linger counts from the last client's leave");
  s.advance(LINGER_MS - 101);
  assert.equal(s.source().closed, false);
  s.advance(1);
  assert.equal(s.source().closed, true);
  assert.equal(s.sources.length, 1);
  assert.equal(s.timers.length, 0);
  assert.equal(s.listening(), false);
  assert.equal(fallback.opened(), 0);
});

test("an open sale reconnects with only hints, then stops when the last subscriber leaves while hidden", async (t) => {
  const s = setup();
  const { fallback, hints, leave } = await homeToSale(s);
  t.after(leave);
  s.source().answer();
  s.source().emit("error");
  assert.equal(hints.connected(), false);
  s.advance(RECONNECT_MIN_MS);
  assert.equal(s.sources.length, 2);
  assert.equal(new URL(s.source().url, "https://blast.test").search, "?activity=true");
  s.source().hello();
  s.source().emit("hint", { type: "pong" });
  s.advance(LINGER_MS);
  await settle();
  assert.equal(hints.connected(), true);
  assert.equal(s.source().closed, false);
  assert.equal(s.source().sent.length, 0, "the new socket already streams no topics");
  s.setVisible(false);
  assert.equal(s.source().closed, true, "a hidden tab pauses the socket");
  leave();
  s.advance(LINGER_MS);
  s.setVisible(true);
  assert.equal(s.sources.length, 2, "a tab without a subscriber has no reason to reconnect");
  assert.equal(s.listening(), false);
  assert.equal(s.timers.length, 0);
  assert.equal(fallback.opened(), 0);
});

test("a coin page's socket hidden during the linger stays for its hint clients", async (t) => {
  const s = setup();
  const { hints, fallback } = activityClient(s);
  const coin = s.hub.subscribe({ pools: [CURVE], expected, listener: watcher().listener });
  s.source().hello();
  s.source().fence(10);
  t.after(hints.subscribe("sale", () => {}));
  await settle();
  coin.stop();
  await settle();
  s.setVisible(false);
  s.advance(LINGER_MS);
  assert.deepEqual(s.source().sets().map(topicsOf), [{ pools: [], price_coins: [], presale: null }], "the hidden grace still runs: topics drop by set");
  s.source().answer();
  s.advance(HIDDEN_GRACE_MS - LINGER_MS);
  assert.equal(s.source().closed, true);
  s.setVisible(true);
  assert.equal(s.sources.length, 2);
  assert.equal(new URL(s.source().url, "https://blast.test").search, "?activity=true");
  s.source().hello();
  s.advance(LINGER_MS);
  assert.equal(s.source().closed, false);
  assert.equal(fallback.opened(), 0);
});

test("after the last hint subscriber leaves, a short tab hide cannot keep an unused pool socket open", async (t) => {
  const s = setup();
  const { hints } = activityClient(s);
  const coin = s.hub.subscribe({ pools: [CURVE], expected, listener: watcher().listener });
  s.source().hello();
  const leave = hints.subscribe("coin", () => {});
  t.after(leave);
  await settle();
  coin.stop();
  await settle();
  leave();

  s.setVisible(false);
  s.advance(LINGER_MS);
  s.setVisible(true);

  assert.equal(s.source().closed, true, "the tab has neither market topics nor hint subscribers");
  assert.equal(s.sources.length, 1, "showing the tab opens no socket");
});

for (const hiddenFor of [1_000, LINGER_MS]) {
  test(`a sale that subscribes late in the linger resumes on the hub after a ${hiddenFor} ms tab hide`, async (t) => {
    const s = setup();
    const { hints, fallback } = activityClient(s);
    // Real Home takes trade cues, so leaving it empties the socket's topics at once.
    const home = s.hub.subscribe({ pools: [], priceCoins: [SUI], expected: null, listener: { ...watcher([]).listener, tradeCue: () => {} } });
    s.source().hello();
    home.stop();
    await settle();
    t.after(hints.subscribe("sale", () => {}));
    await settle();

    s.setVisible(false);
    s.advance(hiddenFor);
    s.setVisible(true);
    s.advance(ACTIVITY_ONLY_GRACE_MS);

    assert.equal(fallback.opened(), 0, "the sale waits for the hub");
    assert.equal(s.sources.length, 2);
    assert.equal(new URL(s.source().url, "https://blast.test").search, "?activity=true");
    s.source().hello();
    s.source().emit("hint", { type: "pong" });
    assert.equal(hints.connected(), true);
  });
}

test("an open sale uses the hub after repeated drops even when its hint retry takes longer than the linger", async (t) => {
  const s = setup();
  const { hints, fallback } = activityClient(s);
  const home = s.hub.subscribe({ pools: [], priceCoins: [SUI], expected: null, listener: watcher([]).listener });
  s.source().hello();
  t.after(hints.subscribe("sale", () => {}));
  await settle();
  home.stop();
  await settle();
  s.advance(LINGER_MS);
  s.source().answer();

  for (const retry of [990, 1_980, 3_960, 7_920]) {
    s.source().emit("error");
    s.advance(retry);
    s.source().hello();
    s.source().emit("hint", { type: "pong" });
  }
  s.source().emit("error");
  s.advance(17_000);

  assert.equal(fallback.opened(), 0, "the hub is still responsible for reconnecting");
  assert.equal(s.sources.length, 6);
  assert.equal(new URL(s.source().url, "https://blast.test").search, "?activity=true");
  s.source().hello();
  s.source().emit("hint", { type: "pong" });
  assert.equal(hints.connected(), true);
});

test("a coin observer follows the stream's trades without opening or widening it", async () => {
  const s = setup();
  const coinType = `0x${"44".repeat(32)}::meme::MEME`;
  const live: boolean[] = [];
  const seen: MarketTrade[] = [];
  // `live` is a level, told on every pool state change: the test keeps its changes.
  const stop = s.hub.observe(coinType, { live: (value) => { if (live.at(-1) !== value) live.push(value); }, trade: (value) => seen.push(value) });
  await settle();
  assert.equal(s.sources.length, 0, "observing alone opens nothing");
  assert.deepEqual(live, [false]);
  const chart = watcher();
  s.hub.subscribe({ pools: chart.pools, expected, coin: coinType, listener: chart.listener });
  s.source().fence(10);
  s.source().hello();
  assert.deepEqual(live, [false, true]);
  assert.deepEqual(s.source().pools(), [CURVE]);
  s.source().emit("market", trade(11));
  assert.deepEqual(seen.map((each) => each.checkpoint), [11]);
  s.setVisible(false);
  s.fire(HIDDEN_GRACE_MS);
  assert.deepEqual(live, [false, true, false]);
  stop();
  s.setVisible(true);
  s.source().fence(12);
  s.source().hello();
  s.source().emit("market", trade(13));
  assert.deepEqual(live, [false, true, false]);
  assert.equal(seen.length, 1);
});

test("an observer is told from which checkpoint it gets every trade, and only a new fence moves it", async () => {
  const s = setup();
  const coin = `0x${"44".repeat(32)}::meme::MEME`;
  const chart = watcher([CURVE, VENUE]);
  s.hub.subscribe({ pools: chart.pools, expected, coin, listener: chart.listener });
  const from: (number | null | undefined)[] = [];
  const listen = (told: typeof from) => ({ live: (_live: boolean, _pools: unknown, _late: unknown, at?: number | null) => { if (told.at(-1) !== at) told.push(at); }, trade: () => {} });
  s.hub.observe(coin, listen(from));
  s.source().hello();
  s.source().fence(10);
  assert.deepEqual(from, [null], "one of its two pools is not live yet");
  s.source().fence(12, VENUE);
  assert.deepEqual(from, [null, 12]);
  s.source().emit("market", poolTrade(CURVE, 20));
  assert.deepEqual(from, [null, 12], "a trade it was given is no gap");
  const late: typeof from = [];
  s.hub.observe(coin, listen(late));
  assert.deepEqual(late, [20], "one that comes later was not given it");
  s.source().emit("status", { state: "recovering", pool_key: VENUE });
  s.source().fence(30, VENUE);
  assert.deepEqual(from, [null, 12, null, 30]);
  s.source().emit("error");
  s.fire(RECONNECT_MIN_MS);
  s.source().hello();
  s.source().fence(40);
  s.source().fence(41, VENUE);
  assert.deepEqual(from, [null, 12, null, 30, null, 41], "a new connection says nothing of what came between");
});

test("a pool whose subscriber names no coin learns it from its first trade's summary", async () => {
  const s = setup();
  const coinType = `0x${"44".repeat(32)}::meme::MEME`;
  const other = `0x${"55".repeat(32)}::meme::MEME`;
  const live: boolean[] = [];
  const seen: MarketTrade[] = [];
  const otherSeen: MarketTrade[] = [];
  s.hub.observe(coinType, { live: (value) => live.push(value), trade: (value) => seen.push(value) });
  s.hub.observe(other, { live: () => {}, trade: (value) => otherSeen.push(value) });
  const chart = watcher();
  s.hub.subscribe({ pools: chart.pools, expected, listener: chart.listener });
  s.source().fence(10);
  s.source().hello();
  assert.deepEqual(live, [false]);
  s.source().emit("market", trade(11, 2, { coin: coinType, holders: 3 }));
  assert.deepEqual(live, [false, true]);
  assert.deepEqual(seen.map((each) => each.checkpoint), [11]);
  assert.equal(otherSeen.length, 0);
});

// This fails if coin stats reach a screen for a pool it did not ask for, before the pool's fence, or from another deployment.
test("coin stats reach only the fenced pool's subscribers from the expected deployment", async () => {
  const s = setup();
  const curve: unknown[] = [];
  const other: unknown[] = [];
  s.hub.subscribe({ pools: [CURVE], expected, listener: { state: () => {}, stats: (frame) => curve.push(frame.holders) } });
  s.hub.subscribe({ pools: [VENUE], expected, listener: { state: () => {}, stats: (frame) => other.push(frame.holders) } });
  await settle();
  const stats = (holders: number, deployment = DEPLOYMENT) => ({
    type: "coin_stats", coin: `0x${"44".repeat(32)}::meme::MEME`, pool_key: CURVE, checkpoint: 20, timestamp_ms: NOW + 20,
    cursor: "20:0:0:0", provenance: { ...wireProvenance(20), deployment_fingerprint: deployment }, holders, price: "0.5",
  });
  s.source().emit("stats", stats(1));
  assert.deepEqual(curve, [], "no stats before the pool's fence");
  s.source().fence(10);
  s.source().fence(10, VENUE);
  s.source().hello();
  s.source().emit("stats", stats(2));
  s.source().emit("stats", stats(3, "cd".repeat(32)));
  s.source().emit("stats", { ...stats(4), holders: -1 });
  assert.deepEqual(curve, [2]);
  assert.deepEqual(other, []);
});

// This fails if the browser rejects a value shaped as blast-infra's `ws_coin_stats` schema sends it: the whole frame is lost.
test("coin stats with a 24h change, as blast-infra sends them, reach the screen's header numbers", async () => {
  const s = setup();
  const seen: unknown[] = [];
  s.hub.subscribe({ pools: [CURVE], expected, listener: { state: () => {}, stats: (frame) => seen.push(liveCoinStats(frame)) } });
  await settle();
  s.source().fence(10);
  s.source().hello();
  s.source().emit("stats", {
    type: "coin_stats", coin: `0x${"44".repeat(32)}::meme::MEME`, pool_key: CURVE, checkpoint: 20, timestamp_ms: NOW + 20,
    cursor: "20:0:4294967295:0", provenance: wireProvenance(20), lifecycle: "live", price: "0.000088098231292", market_cap: "88098231292",
    market: {
      market_cap_usd: "4120.5", fdv_usd: "5230.75", change_24h_bps: "-2124", interval_end_ms: NOW + 20,
      baseline_timestamp_ms: NOW - 86_400_000, baseline_pool: CURVE, current_pool: CURVE, basis: "usd_price", baseline_resolution_ms: 300_000,
    },
    quote_usd: { price: "342000000", expo: -8, publish_time: 1_790_000_000, age_ms: 20 }, quote_decimals: "9",
    window_24h: { volume_quote: "2456000000000", volume_usd: "8400.25", buys: 12, sells: 5, trades: 17 },
    volume_24h: { usd: "8400.25", usd_complete: true },
    holders: 412, progress_bps: 7250, liquidity_quote: "310000000000",
  });
  // The frame this test has always sent carries a market cap and a curve's progress. Both used to be
  // decoded away here, along with the per-window flow and the health block; they arrive now.
  const empty = { buyers: null, sellers: null, buys: null, sells: null, trades: null, volumeUsd: null, boughtUsd: null, soldUsd: null, changeBps: null };
  assert.deepEqual(seen, [{
    poolKey: CURVE, checkpoint: 20, asOfMs: NOW + 20, price: "0.000088098231292", quoteUsd: { rate: "3.42000000", rateAsOf: 1_790_000_000_000 }, lifecycle: "live", holders: 412, holdersUnavailable: false,
    holderRead: { holders: 412, checkpoint: 20, atMs: NOW + 20 }, tradedSinceMs: NOW + 20 - 86_400_000,
    fdvUsd: "5230.75", marketCapUsd: "4120.5", progressBps: 7250,
    health: { top10Bps: null, devBps: null, devSold: null, devBoughtBps: null, devSoldBps: null, sniperBps: null, insiderBps: null, bundledBps: null, top25Bps: null, curveBps: null },
    windows: { "5m": empty, "1h": empty, "6h": empty, "24h": empty },
    volumeUsd: "8400.25", volumeComplete: true, changeBps: -2124,
  }]);
});

// This fails if a migrated coin's frozen curve stats replace its venue stats, or a late screen waits for the next change.
test("a coin's newest stats win across its two pools, and a late subscriber gets them at once", async () => {
  const s = setup();
  const first: unknown[] = [];
  s.hub.subscribe({ pools: [CURVE, VENUE], expected, listener: { state: () => {}, stats: (frame) => first.push(frame.holders) } });
  await settle();
  const stats = (pool: string, checkpoint: number, holders: number) => ({
    type: "coin_stats", coin: `0x${"44".repeat(32)}::meme::MEME`, pool_key: pool, checkpoint, timestamp_ms: NOW + checkpoint,
    cursor: `${checkpoint}:0:0:0`, provenance: wireProvenance(checkpoint), holders, price: "0.5",
  });
  s.source().fence(10);
  s.source().fence(10, VENUE);
  s.source().hello();
  s.source().emit("stats", stats(VENUE, 30, 250));
  s.source().emit("stats", stats(CURVE, 20, 211));
  s.source().emit("stats", { ...stats(CURVE, 30, 212), cursor: "29:9:0:0" });
  assert.deepEqual(first, [250], "the curve's older stats are dropped, by checkpoint and then by cursor");
  const late: unknown[] = [];
  s.hub.subscribe({ pools: [CURVE, VENUE], expected, listener: { state: () => {}, stats: (frame) => late.push(frame.holders) } });
  await settle();
  assert.deepEqual(late, [250]);
});


// The set protocol: one socket per tab; a page changes its topics with one `set` message.

test("a second screen adds its pool with one set on the same socket", async () => {
  const s = setup();
  const chart = watcher();
  s.hub.subscribe({ pools: chart.pools, expected, listener: chart.listener });
  s.source().hello();
  s.source().fence(10);
  const venue = watcher([VENUE]);
  s.hub.subscribe({ pools: venue.pools, expected, listener: venue.listener });
  await settle();
  assert.equal(s.sources.length, 1, "createSource once");
  assert.deepEqual(s.source().sets(), [{ op: "set", seq: 1, pools: [VENUE, CURVE], price_coins: [], presale: null }]);
  s.source().answer();
  s.source().fence(11, VENUE);
  assert.equal(venue.states.at(-1), "live");
  assert.deepEqual(chart.fences, [[CURVE, 10]], "the kept pool is not fenced again");
});

test("a screen that stops sends one set without its pool; the other pool keeps its fence", async () => {
  const s = setup();
  const chart = watcher();
  const venue = watcher([VENUE]);
  s.hub.subscribe({ pools: chart.pools, expected, listener: chart.listener });
  const leaving = s.hub.subscribe({ pools: venue.pools, expected, listener: venue.listener });
  await settle();
  s.source().hello();
  s.source().answer();
  s.source().fence(10);
  s.source().fence(10, VENUE);
  leaving.stop();
  await settle();
  assert.deepEqual(s.source().sets().map(({ pools }) => pools), [[VENUE, CURVE], [CURVE]]);
  s.source().answer();
  s.source().emit("market", trade(11));
  assert.equal(chart.trades.length, 1);
  assert.equal(chart.states.at(-1), "live");
  assert.deepEqual(chart.fences, [[CURVE, 10]]);
  assert.equal(s.sources.length, 1);
});

test("coin A to coin B with nothing wanted between keeps one socket and sends one set", async () => {
  const s = setup();
  const a = watcher();
  const first = s.hub.subscribe({ pools: a.pools, expected, listener: a.listener });
  s.source().hello();
  s.source().fence(10);
  first.stop();
  await settle();
  s.advance(LINGER_MS - 1);
  assert.equal(s.source().closed, false, "nothing wanted: the socket lingers");
  assert.equal(s.source().sent.length, 0, "and sends nothing while it waits");
  const b = watcher([OTHER]);
  s.hub.subscribe({ pools: b.pools, expected, listener: b.listener });
  await settle();
  s.advance(LINGER_MS);
  assert.equal(s.sources.length, 1);
  assert.equal(s.source().closed, false);
  assert.deepEqual(s.source().sets().map(({ pools }) => pools), [[OTHER]]);
  s.source().answer();
  s.source().fence(12, OTHER);
  assert.equal(b.states.at(-1), "live");
});

test("changes while a set is in flight go out as one set with the latest topics after the answer", async () => {
  const s = setup();
  const a = watcher();
  const first = s.hub.subscribe({ pools: a.pools, expected, listener: a.listener });
  s.source().hello();
  s.source().fence(10);
  first.stop();
  const b = s.hub.subscribe({ pools: [OTHER], expected, listener: watcher([OTHER]).listener });
  await settle();
  assert.equal(s.source().sets().length, 1, "A to B is in flight");
  b.stop();
  const back = watcher();
  const again = s.hub.subscribe({ pools: back.pools, expected, listener: back.listener }); // B to A
  await settle();
  again.stop();
  s.hub.subscribe({ pools: [VENUE], expected, listener: watcher([VENUE]).listener }); // A to venue
  await settle();
  const latest = watcher();
  s.hub.subscribe({ pools: latest.pools, expected, listener: latest.listener }); // and A again
  await settle();
  assert.equal(s.source().sets().length, 1, "one set in flight at a time");
  s.source().answer();
  assert.deepEqual(s.source().sets().map(({ seq, pools }) => [seq, pools]), [[1, [OTHER]], [2, [CURVE, VENUE]]]);
  s.source().answer();
  s.source().fence(20);
  s.source().fence(20, VENUE);
  assert.equal(latest.states.at(-1), "live");
  assert.equal(s.source().sets().length, 2);
  assert.equal(s.sources.length, 1);
});

for (const early of [true, false]) test(`a hidden tab that kept a coin's sound gives no ranking to a screen that joins (ranked before: ${early})`, async () => {
  const s = setup();
  const ranks: number[] = [];
  const ranked = () => s.hub.subscribe({
    pools: [CURVE], coin: FLUFF, homeRank: true, expected: null,
    listener: { state: () => {}, homeRank: ({ revision }) => ranks.push(revision) },
  });
  const rank = (revision: number) => s.source().emit("home_rank", {
    kind: "home_trending_1h", revision, clock_ms: NOW, dex_clock_ms: null,
    market_checkpoint: revision, presale_checkpoint: 1, total: 0, rows: [],
  });
  ranked();
  s.hub.keepWhileHidden(FLUFF, () => {});
  s.source().emit("hint", { type: "hello", provenance: wireProvenance(1), set: true, home_rank: true });
  s.source().emit("set", { seq: s.source().sets().at(-1)!.seq, ok: true, held: { pools: [CURVE], price_coins: [], presale: null, home_rank: true } });
  rank(10);
  assert.deepEqual(ranks, [10]);
  s.setVisible(false);
  if (early) rank(11);
  s.fire(HIDDEN_GRACE_MS);
  if (!early) rank(11);
  ranked();
  await settle();
  assert.deepEqual(ranks, [10]);
});

test("the first Home rank after coming online is quiet and the next revision is fresh", () => {
  const s = setup();
  const ranks: [number, boolean][] = [];
  s.hub.subscribe({
    pools: [], homeRank: true, expected: null,
    listener: { state: () => {}, homeRank: ({ revision }, catchUp) => ranks.push([revision, catchUp]) },
  });
  const rank = (revision: number) => s.source().emit("home_rank", {
    kind: "home_trending_1h", revision, clock_ms: NOW, dex_clock_ms: null,
    market_checkpoint: revision, presale_checkpoint: 1, total: 0, rows: [],
  });
  const join = () => {
    const source = s.source();
    source.emit("hint", { type: "hello", provenance: wireProvenance(1), set: true, home_rank: true });
    const { seq } = source.sets().at(-1)!;
    source.emit("set", { seq, ok: true, held: { pools: [], price_coins: [], presale: null, home_rank: true } });
  };
  join();
  rank(10);
  s.setOnline(false);
  s.setOnline(true);
  s.advance(RECONNECT_MIN_MS);
  join();
  rank(9);
  rank(10);
  rank(10);
  rank(11);
  assert.deepEqual(ranks, [[10, true], [10, true], [11, false]]);
});

test("a returning rank subscriber replays the held snapshot while another set is pending", async () => {
  const s = setup();
  const revisions: { revision: number; catchUp: boolean }[] = [];
  const watchRank = () => s.hub.subscribe({
    pools: [], homeRank: true, expected: null,
    listener: { state: () => {}, homeRank: ({ revision }, catchUp) => revisions.push({ revision, catchUp }) },
  });
  const rank = watchRank();
  const poolWatcher = s.hub.subscribe({ pools: [CURVE], expected, listener: watcher().listener });
  await settle();
  const source = s.source();
  source.emit("hint", { type: "hello", provenance: wireProvenance(1), set: true, home_rank: true });
  const answer = (pools: readonly string[]) => {
    const { seq } = source.sets().at(-1)!;
    source.emit("set", { seq, ok: true, held: { pools, price_coins: [], presale: null, home_rank: true } });
  };
  answer([CURVE]);
  const frame = (revision: number) => source.emit("home_rank", {
    kind: "home_trending_1h", revision, clock_ms: NOW, dex_clock_ms: null,
    market_checkpoint: revision, presale_checkpoint: 1, total: 0, rows: [],
  });
  frame(1);
  assert.deepEqual(revisions, [{ revision: 1, catchUp: true }]);
  poolWatcher.stop();
  const nextPool = s.hub.subscribe({ pools: [OTHER], expected, listener: watcher([OTHER]).listener });
  await settle();
  assert.deepEqual(source.sets().at(-1)?.pools, [OTHER]);

  rank.stop();
  await settle();
  frame(2);
  const returned = watchRank();
  await settle();
  answer([OTHER]);

  assert.deepEqual(revisions, [{ revision: 1, catchUp: true }, { revision: 2, catchUp: true }]);
  returned.stop();
  nextPool.stop();
});

test("changes before the hello go out as one set after it", async () => {
  const s = setup();
  const a = watcher();
  const first = s.hub.subscribe({ pools: a.pools, expected, listener: a.listener });
  first.stop();
  s.hub.subscribe({ pools: [OTHER], expected, listener: watcher([OTHER]).listener });
  await settle();
  s.hub.subscribe({ pools: [], priceCoins: [SUI], expected: null, listener: watcher([]).listener });
  await settle();
  assert.equal(s.source().sent.length, 0, "no set before the hello");
  s.source().hello();
  assert.deepEqual(s.source().sets(), [{ op: "set", seq: 1, pools: [OTHER], price_coins: [SUI], presale: null }]);
  assert.equal(s.sources.length, 1);
});

test("a refused set marks only the added pools unavailable, keeps the old ones live, and retries after retry_ms", async () => {
  const s = setup();
  const chart = watcher();
  s.hub.subscribe({ pools: chart.pools, expected, listener: chart.listener });
  s.source().hello();
  s.source().fence(10);
  const venue = watcher([VENUE]);
  s.hub.subscribe({ pools: venue.pools, expected, listener: venue.listener });
  await settle();
  s.source().answer({ reason: "churn", retry_ms: 20_000, held: { pools: [CURVE], price_coins: [], presale: null } });
  assert.equal(venue.states.at(-1), "unavailable");
  assert.equal(chart.states.at(-1), "live");
  s.source().emit("market", trade(11));
  assert.equal(chart.trades.length, 1);
  s.advance(19_999);
  assert.equal(s.source().sets().length, 1);
  s.advance(1);
  assert.deepEqual(s.source().sets().map(({ seq, pools }) => [seq, pools]), [[1, [VENUE, CURVE]], [2, [VENUE, CURVE]]]);
  s.source().answer();
  s.source().fence(30, VENUE);
  assert.equal(venue.states.at(-1), "live");
  assert.equal(s.sources.length, 1);
});

// This fails if a pool left while its own `set` is in flight ignores the fence that follows the answer:
// after a refused `set` that leaves it held, a screen that wants it back would wait forever.
test("a pool left while its set is in flight keeps the fence after the answer; wanted back after a refused set, it is live", async () => {
  const s = setup();
  const chart = watcher();
  s.hub.subscribe({ pools: chart.pools, expected, listener: chart.listener });
  s.source().hello();
  s.source().fence(10);
  const left = s.hub.subscribe({ pools: [VENUE], expected, listener: watcher([VENUE]).listener });
  await settle();
  left.stop();
  await settle();
  const held = s.source().sets().at(-1)!.pools;
  s.source().answer();
  s.source().fence(20, VENUE); // the catch-up that follows the answer
  assert.deepEqual(s.source().sets().at(-1)!.pools, [CURVE]);
  s.source().answer({ reason: "rate", retry_ms: 1_000, held: { pools: held, price_coins: [], presale: null } });
  const back = watcher([VENUE]);
  s.hub.subscribe({ pools: back.pools, expected, listener: back.listener });
  await settle();
  s.advance(1_500);
  assert.deepEqual(back.fences, [[VENUE, 20]]);
  assert.equal(back.last(VENUE), "live");
  assert.equal(s.sources.length, 1);
});

// This fails if the pong for a presale left while its `set` is in flight is lost: it would come back never ready.
test("a presale left while its set is in flight keeps its pong; wanted back after a refused set, it is ready", async () => {
  const s = setup();
  s.hub.subscribe({ pools: [CURVE], expected, listener: watcher().listener });
  s.source().hello();
  s.source().fence(10);
  const sale = `0x${"66".repeat(32)}`;
  const left = s.hub.subscribe({ pools: [], presale: sale, expected: null, listener: { state: () => {} } });
  await settle();
  left.stop();
  await settle();
  s.source().answer();
  s.source().emit("hint", { type: "pong", presale_checkpoint: 40 });
  assert.equal(s.source().sets().at(-1)!.presale, null);
  s.source().answer({ reason: "rate", retry_ms: 1_000, held: { pools: [CURVE], price_coins: [], presale: sale } });
  const ready: (number | null)[] = [];
  s.hub.subscribe({ pools: [], presale: sale, expected: null, listener: { state: () => {}, presaleReady: (checkpoint) => ready.push(checkpoint) } });
  await settle();
  s.advance(1_500);
  assert.equal(ready.at(-1), 40);
  assert.equal(s.sources.length, 1);
});

// This fails if a pool that comes back from `leaving` replays stats older than the socket already sent.
test("a pool away in leaving keeps its newest stats, and a screen that brings it back gets those", async () => {
  const s = setup();
  const coin = `0x${"44".repeat(32)}::meme::MEME`;
  const stats = (checkpoint: number) => ({ type: "coin_stats", coin, pool_key: CURVE, checkpoint, timestamp_ms: NOW + checkpoint, cursor: `${checkpoint}:0:0:0`, provenance: wireProvenance(checkpoint), holders: checkpoint, price: "0.5" });
  const first = s.hub.subscribe({ pools: [CURVE], expected, listener: watcher().listener });
  s.source().hello();
  s.source().fence(10);
  s.source().emit("stats", stats(20));
  first.stop();
  s.hub.subscribe({ pools: [VENUE], expected, listener: watcher([VENUE]).listener });
  await settle();
  s.source().emit("stats", stats(21)); // before the answer that removes it
  const seen: unknown[] = [];
  s.hub.subscribe({ pools: [CURVE], expected, listener: { ...watcher().listener, stats: (frame) => seen.push(frame.holders) } });
  await settle();
  assert.deepEqual(seen, [21]);
});

// This fails if a presale brought back while the `set` that adds it is unanswered takes a pong before the answer.
test("a presale brought back before the set that adds it is answered waits for that answer", async () => {
  const s = setup();
  s.hub.subscribe({ pools: [CURVE], expected, listener: watcher().listener });
  s.source().hello();
  s.source().fence(10);
  const sale = `0x${"66".repeat(32)}`;
  const first = s.hub.subscribe({ pools: [], presale: sale, expected: null, listener: { state: () => {} } });
  await settle();
  assert.equal(s.source().sets().at(-1)!.presale, sale);
  first.stop();
  const other = s.hub.subscribe({ pools: [], presale: `0x${"77".repeat(32)}`, expected: null, listener: { state: () => {} } });
  await settle();
  other.stop();
  const ready: (number | null)[] = [];
  s.hub.subscribe({ pools: [], presale: sale, expected: null, listener: { state: () => {}, presaleReady: (checkpoint) => ready.push(checkpoint) } });
  await settle();
  s.source().emit("hint", { type: "pong", presale_checkpoint: 40 }); // not this presale's: the relay has not added it
  assert.equal(ready.includes(40), false);
  s.source().answer();
  s.source().emit("hint", { type: "pong", presale_checkpoint: 41 });
  assert.equal(ready.at(-1), 41);
  assert.equal(s.source().sets().length, 1);
});

// This fails if a pool fenced under one deployment comes back with that fence after the tab moved to another.
test("a pool fenced under another deployment never comes back with its old fence: wanted again, it opens a new socket", async () => {
  const s = setup();
  const first = s.hub.subscribe({ pools: [CURVE], expected: null, listener: watcher().listener });
  s.source().hello();
  s.source().fence(10);
  first.stop();
  s.hub.subscribe({ pools: [OTHER], expected, listener: watcher([OTHER]).listener });
  await settle();
  assert.deepEqual(s.source().sets().map(({ pools }) => pools), [[OTHER]]);
  const back = watcher();
  s.hub.subscribe({ pools: back.pools, expected, listener: back.listener });
  await settle();
  assert.deepEqual(back.fences, [], "the old fence was never checked against this deployment");
  assert.equal(s.sources.length, 2, "the socket may still hold it under the old fence: a new socket fences it again");
  s.source().hello();
  s.source().fence(15);
  assert.deepEqual(back.fences, [[CURVE, 15]]);
});

// This fails if a socket that drops during the linger is reopened with nobody to read it.
test("a socket that drops during the linger is not reopened", async () => {
  const s = setup();
  const chart = s.hub.subscribe({ pools: [CURVE], expected, listener: watcher().listener });
  s.source().hello();
  s.source().fence(10);
  chart.stop();
  await settle();
  s.source().emit("error");
  s.advance(LINGER_MS);
  assert.equal(s.sources.length, 1);
  assert.equal(s.timers.length, 0);
});

test("frames, stats and presale pongs for an awaiting pool or presale are ignored until the answer", async () => {
  const s = setup();
  const chart = watcher();
  s.hub.subscribe({ pools: chart.pools, expected, listener: chart.listener });
  s.source().hello();
  s.source().fence(10);
  const sale = `0x${"66".repeat(32)}`;
  const ready: (number | null)[] = [];
  const stats: unknown[] = [];
  const venue = watcher([VENUE]);
  s.hub.subscribe({ pools: venue.pools, expected, listener: { ...venue.listener, stats: (frame) => stats.push(frame.holders) } });
  s.hub.subscribe({ pools: [], presale: sale, expected: null, listener: { state: () => {}, presaleReady: (checkpoint) => ready.push(checkpoint) } });
  await settle();
  assert.equal(s.source().sets().at(-1)?.presale, sale);
  s.source().fence(11, VENUE);
  s.source().emit("stats", { type: "coin_stats", coin: `0x${"44".repeat(32)}::meme::MEME`, pool_key: VENUE, checkpoint: 11, timestamp_ms: NOW + 11, cursor: "11:0:0:0", provenance: wireProvenance(11), holders: 5, price: "0.5" });
  s.source().emit("hint", { type: "pong", presale_checkpoint: 40 });
  assert.deepEqual(venue.fences, []);
  assert.deepEqual(stats, []);
  assert.equal(ready.some((checkpoint) => checkpoint !== null), false);
  s.source().answer();
  s.source().fence(12, VENUE);
  s.source().emit("hint", { type: "pong", presale_checkpoint: 41 });
  assert.deepEqual(venue.fences, [[VENUE, 12]]);
  assert.equal(ready.at(-1), 41);
});

test("a set with no answer in 10 s reconnects, and a close with a set in flight redials cleanly", async () => {
  const s = setup();
  const chart = watcher();
  s.hub.subscribe({ pools: chart.pools, expected, listener: chart.listener });
  s.source().hello();
  s.source().fence(10);
  s.hub.subscribe({ pools: [VENUE], expected, listener: watcher([VENUE]).listener });
  await settle();
  s.advance(SET_ANSWER_MS);
  assert.equal(s.sources[0].closed, true);
  assert.equal(chart.states.at(-1), "reconnecting");
  s.advance(500);
  assert.equal(s.sources.length, 2);
  assert.deepEqual(s.source().pools(), [VENUE, CURVE], "the redial asks for what the tab wants");
  s.source().hello();
  assert.equal(s.source().sent.length, 0, "nothing left to set");
  s.hub.subscribe({ pools: [], priceCoins: [SUI], expected: null, listener: watcher([]).listener });
  await settle();
  assert.equal(s.source().sets().length, 1);
  s.source().emit("error");
  s.advance(1_000);
  assert.equal(s.sources.length, 3);
  assert.equal(new URL(s.source().url, "https://blast.test").searchParams.get("price_coin"), SUI);
  s.source().hello();
  assert.equal(s.source().sent.length, 0);
  assert.equal(s.timers.some((timer) => timer.ms === SET_ANSWER_MS), false, "the old answer deadline is gone");
});

test("a page load with screens subscribing over several hundred ms opens one socket", async () => {
  const s = setup();
  s.hub.subscribe({ pools: [], priceCoins: [SUI], expected: null, listener: watcher([]).listener });
  s.advance(150);
  s.hub.subscribe({ pools: [CURVE], expected, listener: watcher().listener });
  await settle();
  s.advance(150);
  s.source().hello();
  s.hub.subscribe({ pools: [VENUE], expected, listener: watcher([VENUE]).listener });
  await settle();
  assert.equal(s.sources.length, 1);
  assert.deepEqual(s.source().sets().map(({ pools }) => pools), [[CURVE]]);
  s.source().answer();
  assert.deepEqual(s.source().sets().map(({ pools }) => pools), [[CURVE], [VENUE, CURVE]]);
});

test("a set from a hidden tab during the 15 s grace still goes out", async () => {
  const s = setup();
  s.hub.subscribe({ pools: [CURVE], expected, listener: watcher().listener });
  s.source().hello();
  s.setVisible(false);
  s.hub.subscribe({ pools: [VENUE], expected, listener: watcher([VENUE]).listener });
  await settle();
  assert.equal(s.source().sets().length, 1);
});

test("a hello without set: true redials for a changed set (an older relay)", async () => {
  const s = setup();
  const a = watcher();
  const first = s.hub.subscribe({ pools: a.pools, expected, listener: a.listener });
  first.stop();
  s.hub.subscribe({ pools: [OTHER], expected, listener: watcher([OTHER]).listener });
  await settle();
  s.source().hello(false, false);
  assert.equal(s.sources[0].closed, true);
  assert.equal(s.sources[0].sent.length, 0);
  assert.equal(s.sources.length, 2);
  assert.deepEqual(s.source().pools(), [OTHER]);
});

test("a reconnect sends the last applied trade and delivers snapshot recovery in order without repeating it", async () => {
  const s = setup();
  const watched = watcher();
  const observed: MarketTrade[] = [];
  s.hub.observe(SUI, { live: () => {}, trade: (frame) => observed.push(frame) });
  const resumes: (true | undefined)[] = [];
  const sub = s.hub.subscribe({ ...watched, coin: SUI, expected, listener: {
    ...watched.listener,
    fence: (_pool, _checkpoint, detail) => resumes.push(detail.tapeResumed),
  } });
  await settle();
  s.source().fence(10);
  s.source().hello();
  s.source().emit("market", trade(11));
  s.source().emit("error");
  s.advance(RECONNECT_MIN_MS);
  assert.equal(new URL(s.source().url, "https://blast.test").searchParams.get("resume"), `${CURVE}~11:1:0:2`);
  s.source().hello();
  s.source().emit("tape", { pool_key: CURVE, provenance: wireProvenance(13), trades: [trade(13).trade, trade(12).trade] });
  s.source().emit("status", { state: "live", pool_key: CURVE, checkpoint: 13, cursor: "13:1:0:2", provenance: wireProvenance(13), tape_resumed: true });
  s.source().emit("market", trade(13));
  s.source().emit("market", trade(14));
  assert.deepEqual(watched.trades.map((fill) => fill.checkpoint), [11, 12, 13, 14]);
  assert.deepEqual(observed.map((fill) => [fill.checkpoint, !!fill.historical]), [[11, false], [12, true], [13, true], [14, false]]);
  assert.deepEqual(resumes, [undefined, true]);
  s.source().emit("error");
  s.advance(RECONNECT_MIN_MS * 2);
  s.source().fence(20);
  assert.equal(resumes.at(-1), undefined, "an unavailable replay uses the history fence");
  sub.stop();
});

test("Discover shares the existing socket, rejects old pages, and waits for a fresh pair after an upstream loss", async () => {
  const s = setup();
  const chart = watcher();
  s.hub.subscribe({ pools: chart.pools, expected, listener: chart.listener });
  await settle();
  const source = s.source();
  source.emit("hint", { type: "hello", provenance: wireProvenance(1), set: true, discovery: true });
  assert.deepEqual(source.sets(), []);
  const states: MarketStreamState[] = [];
  const received: number[] = [];
  s.hub.subscribe({ pools: [], expected: null, discovery: true, listener: {
    state: (state) => states.push(state),
    discovery: ({ section }) => received.push(section.provenance!.checkpoint!),
  } });
  await settle();
  assert.equal(s.sources.length, 1);
  const sent = source.sets().at(-1)!;
  assert.deepEqual(sent, { op: "set", seq: 1, pools: [CURVE], price_coins: [], presale: null, discovery: true });
  source.emit("set", { seq: sent.seq, ok: true, held: { pools: [CURVE], price_coins: [], presale: null, discovery: true } });
  const page = (view: string, checkpoint: number, state = "empty") => {
    const provenance = wireProvenance(checkpoint);
    source.emit("discovery", {
      revision: String(checkpoint), provenance,
      page: { view, section: { state, ...(state === "unavailable" && { reason: "frame-too-large" }), provenance: { source: "blast-infra", network: "mainnet", deployment: DEPLOYMENT, checkpoint, timestampMs: provenance.timestamp_ms, observedAt: provenance.observed_ms, lagMs: 20 } } },
    });
  };
  page("new", 20);
  assert.equal(states.at(-1), "recovering");
  page("new", 19);
  page("near_graduation", 20);
  assert.deepEqual(received, [20, 20]);
  assert.equal(states.at(-1), "live");
  source.emit("status", { state: "recovering" });
  source.emit("status", { state: "fresh" });
  assert.equal(states.at(-1), "recovering");
  page("near_graduation", 21);
  page("new", 21);
  assert.equal(states.at(-1), "live");
  page("new", 22, "unavailable");
  assert.equal(received.at(-1), 22);
  assert.equal(states.at(-1), "recovering");
  page("new", 21);
  assert.equal(states.at(-1), "recovering");
  page("new", 23);
  assert.equal(states.at(-1), "live");
});

test("a new Discover deployment cannot replay cached pages from the previous deployment", async () => {
  const s = setup();
  const received: number[] = [];
  s.hub.subscribe({ pools: [], expected: null, discovery: true, listener: { state: () => {} } });
  await settle();
  const source = s.source();
  const provenance = wireProvenance(20);
  source.emit("hint", { type: "hello", provenance, set: true, discovery: true });
  const sent = source.sets().at(-1)!;
  source.emit("set", { seq: sent.seq, ok: true, held: { pools: [], price_coins: [], presale: null, discovery: true } });
  source.emit("discovery", { revision: "20", provenance, page: {
    view: "new",
    section: { state: "empty", provenance: { source: "blast-infra", network: "mainnet", deployment: DEPLOYMENT, checkpoint: 20, timestampMs: provenance.timestamp_ms, observedAt: provenance.observed_ms, lagMs: 20 } },
  } });
  const listener: Parameters<typeof s.hub.subscribe>[0]["listener"] = {
    state: () => {},
    discovery: ({ section }) => { received.push(section.provenance!.checkpoint!); },
  };
  const matching = s.hub.subscribe({ pools: [], expected, discovery: true, listener });
  await settle();
  assert.deepEqual(received, [20]);
  assert.equal(s.sources.length, 1);
  matching.stop();
  s.hub.subscribe({ pools: [], expected: { ...expected, deployment: "cd".repeat(32) }, discovery: true, listener });
  await settle();
  assert.deepEqual(received, [20]);
  assert.equal(s.sources.length, 2);
});

test("Discover waits for a fresh pair when tightening the deployment rules for mixed cached pages", async () => {
  const s = setup();
  const unpinned = watcher([]);
  s.hub.subscribe({ pools: [], expected: null, discovery: true, listener: unpinned.listener });
  await settle();

  const provenance = wireProvenance(20);
  function openDiscover(source: Source) {
    source.emit("hint", { type: "hello", provenance, set: true, discovery: true });
    const { seq } = source.sets().at(-1)!;
    source.emit("set", { seq, ok: true, held: { pools: [], price_coins: [], presale: null, discovery: true } });
  }
  function page(source: Source, view: string, deployment: string) {
    source.emit("discovery", {
      revision: "20",
      provenance: { ...provenance, deployment_fingerprint: deployment },
      page: { view, section: { state: "empty", provenance: {
        source: "blast-infra", network: "mainnet", deployment, checkpoint: 20,
        timestampMs: provenance.timestamp_ms, observedAt: provenance.observed_ms, lagMs: 20,
      } } },
    });
  }

  const source = s.source();
  openDiscover(source);
  page(source, "new", DEPLOYMENT);
  page(source, "near_graduation", "cd".repeat(32));
  assert.equal(unpinned.states.at(-1), "live");

  const pinned = watcher([]);
  const received: string[] = [];
  s.hub.subscribe({ pools: [], expected, discovery: true, listener: {
    ...pinned.listener,
    discovery: ({ view }) => received.push(view),
  } });
  await settle();
  assert.deepEqual(received, []);
  assert.equal(pinned.states.at(-1), "connecting");

  const replacement = s.source();
  openDiscover(replacement);
  page(replacement, "new", DEPLOYMENT);
  assert.equal(pinned.states.at(-1), "recovering");
  page(replacement, "near_graduation", DEPLOYMENT);
  assert.deepEqual(received, ["new", "near_graduation"]);
  assert.equal(pinned.states.at(-1), "live");
});

test("Discover leaves the existing socket usable when the gateway is older", async () => {
  const s = setup();
  const chart = watcher();
  const states: MarketStreamState[] = [];
  s.hub.subscribe({ pools: chart.pools, expected, listener: chart.listener });
  s.hub.subscribe({ pools: [], expected: null, discovery: true, listener: { state: (state) => states.push(state) } });
  await settle();
  const source = s.source();
  source.emit("hint", { type: "hello", provenance: wireProvenance(1), set: true });
  source.emit("status", { state: "live", pool_key: CURVE, checkpoint: 1, cursor: "1:0:0:0", provenance: wireProvenance(1) });
  assert.equal(s.sources.length, 1);
  assert.deepEqual(source.sets(), []);
  assert.equal(states.at(-1), "unavailable");
  assert.equal(chart.states.at(-1), "live");
});

test("network restoration opens one socket without waiting out an offline failure loop", () => {
  const s = setup();
  const chart = watcher();
  s.hub.subscribe({ pools: chart.pools, expected, listener: chart.listener });
  s.source().hello();
  s.source().fence(10);
  s.source().emit("market", trade(11));
  const old = s.source();
  s.setOnline(false);
  old.emit("error");
  s.advance(69_000);
  assert.equal(s.sources.length, 1, "no ticket attempts while offline");
  s.setOnline(true);
  s.setOnline(true);
  s.advance(1_000);
  assert.equal(s.sources.length, 2);
  assert.notEqual(chart.states.at(-1), "live", "network access does not fence the pool");
  assert.equal(new URL(s.source().url, "https://blast.test").searchParams.get("resume"), CURVE + "~11:1:0:2");
  s.source().hello();
  s.source().fence(12);
  assert.equal(chart.states.at(-1), "live");
});

test("an auxiliary subscription needs its admitted topic and its own reader baseline", async () => {
  const sale = `0x${"77".repeat(32)}`;
  const s = setup();
  const prices = watcher([]);
  const presale = watcher([]);
  s.hub.subscribe({ pools: [], priceCoins: [SUI], expected: null, listener: prices.listener });
  s.hub.subscribe({ pools: [], presale: sale, expected: null, listener: presale.listener });
  await settle();
  const socket = s.source();
  socket.hello();
  assert.notEqual(prices.states.at(-1), "live", "a hello has no usable price");
  if (socket.sets().length) socket.answer();
  assert.notEqual(presale.states.at(-1), "live", "admission alone has no sale fence");
  const price = { coin_type: SUI, as_of_ms: NOW, usd_price: "2" };
  socket.emit("prices", { checkpoint: 20, prices: [price] });
  socket.emit("hint", { type: "pong", presale_checkpoint: 20 });
  assert.deepEqual([prices.states.at(-1), presale.states.at(-1)], ["live", "live"]);
  socket.emit("status", { state: "recovering" });
  assert.equal(presale.states.at(-1), "recovering");
  socket.emit("prices", { checkpoint: 21, prices: [{ ...price, as_of_ms: NOW + 1 }] });
  assert.equal(prices.states.at(-1), "live", "the separate display-price reader is healthy");
  socket.emit("status", { state: "fresh" });
  assert.notEqual(presale.states.at(-1), "live", "the old sale fence expired");
  socket.emit("hint", { type: "pong", presale_checkpoint: 21 });
  assert.equal(presale.states.at(-1), "live");
  socket.emit("price_status", { ready: [] });
  assert.equal(prices.states.at(-1), "recovering");
  assert.equal(presale.states.at(-1), "live");
  socket.emit("price_status", { ready: [SUI] });
  assert.equal(prices.states.at(-1), "live");
});

test("a late price listener gets the held value before it is told the stream is live", async () => {
  const s = setup();
  const subscribe = () => {
    const receipts: string[] = [];
    s.hub.subscribe({ pools: [], priceCoins: [SUI], expected: null, listener: {
      state: (state) => { if (state === "live") receipts.push(state); },
      prices: ({ checkpoint, prices }) => receipts.push(checkpoint + ":" + prices[0]?.usd_price),
    } });
    return receipts;
  };
  const initial = subscribe();
  const socket = s.source();
  socket.hello();
  socket.emit("prices", { checkpoint: 20, prices: [{ coin_type: SUI, as_of_ms: NOW, usd_price: "2" }] });
  assert.deepEqual(initial, ["20:2", "live"]);

  const late = subscribe();
  await settle();
  assert.deepEqual(late, ["20:2", "live"]);
  assert.equal(s.sources.length, 1, "the current price is served without a replacement socket");
  assert.deepEqual(socket.sets(), [], "the late listener does not spend another subscription");
});

test("price removals evict replay and a quiet price expires after its inclusive checkpoint deadline", async () => {
  const s = setup();
  const subscribe = () => {
    const receipts: string[] = [];
    s.hub.subscribe({ pools: [], priceCoins: [SUI], expected: null, listener: {
      state: (state) => { if (state === "live") receipts.push(state); },
      prices: ({ prices, removed }) => receipts.push(removed?.includes(SUI) ? "gone" : prices[0]!.usd_price),
    } });
    return receipts;
  };
  const first = subscribe();
  const socket = s.source();
  socket.hello();
  const price = { coin_type: SUI, as_of_ms: NOW - 1, usd_price: "2", fresh_until_ms: NOW + 100 };
  socket.emit("prices", { checkpoint: 10, checkpoint_ms: NOW, prices: [price] });
  socket.emit("prices", { checkpoint: 11, checkpoint_ms: NOW, prices: [], removed: [SUI] });
  socket.emit("prices", { checkpoint: 10, checkpoint_ms: NOW, prices: [price] });
  socket.emit("price_status", { ready: [SUI] });
  assert.deepEqual(first, ["2", "live", "gone"]);
  const late = subscribe();
  await settle();
  assert.deepEqual(late, ["gone"]);
  socket.emit("prices", { checkpoint: 12, checkpoint_ms: NOW, prices: [price] });
  socket.emit("heartbeat", { prices: { checkpoint: 13, checkpoint_ms: NOW + 100, sent_ms: NOW + 200 } });
  assert.deepEqual(late, ["gone", "2", "live"]);
  socket.emit("heartbeat", { prices: { checkpoint: 14, checkpoint_ms: NOW + 101, sent_ms: NOW + 200 } });
  assert.deepEqual(late, ["gone", "2", "live", "gone"]);
});

test("a stalled price clock clears and restores a valid quote without a new tick", () => {
  const s = setup();
  const receipts: string[] = [];
  s.hub.subscribe({ pools: [], priceCoins: [SUI], expected: null, listener: {
    state: () => {},
    prices: ({ prices }) => receipts.push(prices[0]?.usd_price ?? "gone"),
  } });
  const socket = s.source();
  socket.hello();
  const price = { coin_type: SUI, as_of_ms: NOW, usd_price: "2", fresh_until_ms: NOW + 120_000 };
  socket.emit("prices", { checkpoint: 10, checkpoint_ms: NOW, prices: [price] });
  const beat = (lag: number) => socket.emit("heartbeat", { prices: { checkpoint: 10, checkpoint_ms: NOW, sent_ms: NOW + lag } });
  beat(30_000);
  assert.deepEqual(receipts, ["2"]);
  beat(30_001);
  beat(34_001);
  assert.deepEqual(receipts, ["2", "gone"]);
  socket.emit("heartbeat", { prices: { checkpoint: 11, checkpoint_ms: NOW + 35_000, sent_ms: NOW + 36_000 } });
  assert.deepEqual(receipts, ["2", "gone", "2"]);
});

test("shared tape does not accept a listener that pins another deployment", () => {
  const s = setup();
  assert.throws(() => s.hub.subscribe({ pools: [], swapCoin: SUI, expected, listener: watcher([]).listener }),
    /shared coin tape does not support a custom deployment/);
  assert.equal(s.sources.length, 0);
});

test("a sale admitted while the reader lags can take the next trade when the same reader advances", async () => {
  const s = setup();
  const sale = `0x${"77".repeat(32)}`;
  s.hub.subscribe({ pools: [CURVE], expected, listener: watcher().listener });
  const socket = s.source();
  socket.hello();
  socket.emit("status", { state: "stale" });
  const states: MarketStreamState[] = [];
  const fences: (number | null)[] = [];
  const trades: string[] = [];
  s.hub.subscribe({ pools: [], presale: sale, expected, listener: {
    state: (state) => states.push(state),
    presaleReady: (checkpoint) => fences.push(checkpoint),
    presale: (frame) => trades.push(frame.cursor),
  } });
  await settle();
  socket.answer();
  socket.emit("hint", { type: "pong", presale_checkpoint: 20 });
  assert.notEqual(states.at(-1), "live");
  assert.ok(!fences.includes(20));
  socket.emit("status", { state: "fresh" });
  assert.equal(states.at(-1), "live");
  assert.equal(fences.at(-1), 20);
  socket.emit("presale", { type: "presale_pool_swap", presale_id: sale, cursor: "21:0:0:0",
    timestamp_ms: NOW, coin_atoms: "10", quote_atoms: "2", pool_key: VENUE, side: "buy" });
  assert.deepEqual(trades, ["21:0:0:0"]);
});

test("the coin tape restores recent fills quietly and cues the next visible fill once", async () => {
  const market = indexedPoolCoin(listedType("BROOK"))!;
  const s = setup();
  const states: MarketStreamState[] = [];
  const deliveries: { rows: string[]; fresh: string | null }[] = [];
  const subscribe = () => s.hub.subscribe({ pools: [], swapCoin: market.coinType, expected: null, listener: {
    state: (state) => states.push(state),
    coinTape: (swaps, fresh) => deliveries.push({ rows: swaps.map((swap) => swap.cursor), fresh: fresh?.cursor ?? null }),
  } });
  const fill = (checkpoint: number, position: number): MarketCoinSwap => ({
    coin_type: market.coinType,
    cursor: [checkpoint, 1, position, 0].join(":"),
    timestamp_ms: NOW + checkpoint,
    venue: "cetus",
    pool_id: "0x" + "2".repeat(64),
    digest: "1".repeat(32),
    sender: "0x" + "3".repeat(64),
    side: "buy",
    base_amount: "100",
    quote_type: SUI,
    quote_amount: "200",
    usd_value: "2",
  });
  const hello = (source: Source) => {
    source.emit("hint", { type: "hello", provenance: wireProvenance(1), set: true, coin_tape: true });
    assert.equal(source.sets().at(-1)?.swap_coin, market.coinType);
    source.answer();
  };
  const snapshot = (socket: Source, checkpoint: number, part: number, last: boolean, swaps: MarketCoinSwap[]) => {
    socket.emit("coin_tape", { kind: "snapshot", coin: market.coinType, checkpoint, from_checkpoint: 1, part, last, swaps });
  };
  const arrived = (socket: Source, swap: MarketCoinSwap) => socket.emit("coin_tape", { kind: "swap", swap });

  subscribe();
  await settle();
  const previous = s.source();
  hello(previous);
  snapshot(previous, 20, 0, false, [fill(19, 2)]);
  assert.equal(deliveries.length, 0);
  assert.notEqual(states.at(-1), "live");
  snapshot(previous, 20, 1, true, [fill(18, 1)]);
  assert.deepEqual(deliveries, [{ rows: ["19:1:2:0", "18:1:1:0"], fresh: null }]);
  assert.equal(states.at(-1), "live");

  const late: string[] = [];
  const listener = s.hub.subscribe({ pools: [], swapCoin: market.coinType, expected: null, listener: {
    state: (state) => { if (state === "live") late.push(state); },
    coinTape: (_swaps, fresh) => { late.push(fresh ? "fresh tape" : "cached tape"); },
  } });
  await settle();
  assert.deepEqual(late, ["cached tape", "live"]);
  listener.stop();

  arrived(previous, fill(21, 1));
  arrived(previous, fill(21, 1));
  assert.equal(deliveries.length, 2);
  assert.equal(deliveries.at(-1)?.fresh, "21:1:1:0");
  s.setVisible(false);
  arrived(previous, fill(22, 1));
  assert.equal(deliveries.at(-1)?.fresh, null);
  s.setVisible(true);

  previous.emit("error");
  assert.notEqual(states.at(-1), "live");
  s.advance(RECONNECT_MIN_MS);
  assert.notEqual(s.source(), previous);
  const current = s.source();
  hello(current);
  const before = deliveries.length;
  arrived(previous, fill(25, 2));
  arrived(current, fill(25, 2));
  assert.equal(deliveries.length, before, "the current socket must first restore its baseline");
  snapshot(current, 25, 0, true, [fill(24, 1), fill(22, 1), fill(21, 1)]);
  assert.deepEqual(deliveries.at(-1), { rows: ["24:1:1:0", "22:1:1:0", "21:1:1:0"], fresh: null });
  assert.equal(states.at(-1), "live");
  arrived(current, fill(24, 1));
  arrived(current, fill(26, 1));
  arrived(current, fill(26, 2));
  arrived(current, fill(26, 2));
  assert.equal(deliveries.length, before + 3);
  assert.deepEqual(deliveries.slice(before + 1).map(({ fresh }) => fresh), ["26:1:1:0", "26:1:2:0"]);
  assert.deepEqual(deliveries.at(-1)?.rows, ["26:1:2:0", "26:1:1:0", "24:1:1:0", "22:1:1:0", "21:1:1:0"]);

  snapshot(current, 27, 1, true, [fill(26, 2)]);
  assert.equal(states.at(-1), "recovering", "an invalid replacement cannot keep an older tape live");
  arrived(current, fill(27, 1));
  assert.equal(deliveries.length, before + 3);
  snapshot(current, 28, 0, true, [fill(27, 1), fill(26, 2)]);
  assert.deepEqual(deliveries.at(-1), { rows: ["27:1:1:0", "26:1:2:0"], fresh: null });

  const setBefore = current.sets().length;
  s.hub.subscribe({ pools: [], priceCoins: [SUI], expected: null, listener: watcher([]).listener });
  await settle();
  assert.equal(current.sets().length, setBefore + 1);
  const count = deliveries.length;
  const bellDeliveries: (readonly MarketCoinSwap[])[] = [];
  const detour = s.hub.subscribe({ pools: [], swapCoin: listedType("BELL"), expected: null, listener: {
    state: () => undefined,
    coinTape: (swaps) => bellDeliveries.push(swaps),
  } });
  await settle();
  arrived(current, fill(29, 1));
  assert.equal(deliveries.length, count, "the route in front is not watching BROOK");
  detour.stop();
  await settle();
  current.answer();
  assert.deepEqual(deliveries.at(-1), { rows: ["29:1:1:0", "27:1:1:0", "26:1:2:0"], fresh: null });
  assert.equal(current.sets().length, setBefore + 1, "the held topic never left");
  assert.deepEqual(bellDeliveries, [], "BELL must not receive the held BROOK tape");
  assert.equal(states.at(-1), "live");
  arrived(current, fill(30, 1));
  assert.equal(deliveries.at(-1)?.fresh, "30:1:1:0");
});

test("Home lanes: one set names the lanes, a snapshot then deltas build each lane, and a gap reopens the socket", async () => {
  const s = setup();
  const views: [string, number, number][] = [];
  const states: MarketStreamState[] = [];
  const holderSamples: (number | undefined)[] = [];
  const datedMetricsSamples: boolean[] = [];
  const deltas: boolean[] = [];
  const sub = s.hub.subscribe({
    pools: [], homeLanes: ["new", "graduated"], expected: null,
    listener: { state: (state) => states.push(state), homeLane: (lane, view, datedMetrics, delta) => {
      deltas.push(delta);
      views.push([lane, view.seq, view.coins.size]);
      holderSamples.push(view.coins.get(1)?.s.ht);
      datedMetricsSamples.push(datedMetrics);
    } },
  });
  await settle();
  const source = s.source();
  source.emit("hint", { type: "hello", provenance: wireProvenance(1), set: true, home_lanes: true, home_lane_metrics: true });
  const sent = source.sets().at(-1)!;
  assert.deepEqual((sent as unknown as { home_lanes: string[] }).home_lanes, ["new", "graduated"]);
  assert.ok("home_lane_metrics" in sent && sent.home_lane_metrics === true);
  assert.ok(!("home_lane_holder_baseline" in sent), "an earlier metrics gateway does not receive unknown set fields");
  assert.ok(!("home_lane_trader_stats" in sent), "a gateway that does not offer trader stats is not asked for them");
  source.emit("set", { seq: sent.seq, ok: true, held: { pools: [], price_coins: [], presale: null, home_lanes: ["new", "graduated"] } });
  const coin = (i: number) => ({
    i, coin: `0x${(i + 1).toString(16).padStart(64, "0")}::c::C`, sym: `C${i}`, name: `C${i}`, dec: 9, x: "live", venue: "blast_curve", tr: true, born: 1,
    pool: null, q: 0, cl: "live", s: { k: 0, t: 1, l: "live", m: "1.00", c: null, h: null, p: 1, w: {} },
  });
  const order = (ids: number[]) => ({ "5m": ids, "1h": ids, "6h": ids, "24h": ids });
  source.emit("home_lane", { lane: "new", seq: 4, part: [0, 2], add: [coin(0)], order: order([0, 1]) });
  assert.deepEqual(views, [], "a lane shows once whole");
  source.emit("home_lane", { lane: "new", seq: 4, part: [1, 2], add: [coin(1)] });
  source.emit("home_lane", { lane: "graduated", seq: 1, part: [0, 1], add: [], order: order([]) });
  assert.equal(states.at(-1), "live");
  source.emit("home_lane", { lane: "new", seq: 5, stat: [{ i: 1, k: 9, t: 2, l: "live", m: "2.00", c: null, h: 3, ht: 2, p: 5, w: {} }] });
  source.emit("home_lane", { lane: "graduating", seq: 1, part: [0, 1], add: [], order: order([]) });
  assert.deepEqual(views, [["new", 4, 2], ["graduated", 1, 0], ["new", 5, 2]], "a lane the socket does not hold is ignored");
  assert.equal(holderSamples.at(-1), 2);
  assert.deepEqual(datedMetricsSamples, [true, true, true]);
  assert.deepEqual(deltas, [false, false, true], "only incremental frames can trigger live motion");
  // An upstream disconnect retains snapshots but is distinct from a live lane.
  source.emit("status", { state: "recovering" });
  assert.equal(states.at(-1), "recovering");
  source.emit("status", { state: "fresh" });
  assert.equal(states.at(-1), "live");
  // Lanes whose membership stopped are stale (Home shows its recovery read), and live again once it is back.
  source.emit("status", { state: "stale", home_lanes: true });
  assert.equal(states.at(-1), "stale");
  source.emit("status", { state: "fresh", home_lanes: true });
  assert.equal(states.at(-1), "live");
  source.emit("home_lane", { lane: "new", seq: 7, drop: [0] });
  assert.equal(s.sources.length, 1);
  s.advance(RECONNECT_MIN_MS * 2);
  assert.equal(s.sources.length, 2, "a gap reopens, and the new socket sends each lane whole");
  s.source().emit("hint", { type: "hello", provenance: wireProvenance(9), set: true, home_lanes: true, home_lane_metrics: true, home_lane_holder_baseline: true, home_lane_trader_stats: true });
  const next = s.source().sets().at(-1)!;
  assert.ok("home_lane_holder_baseline" in next && next.home_lane_holder_baseline === true);
  assert.ok("home_lane_trader_stats" in next && next.home_lane_trader_stats === true);
  sub.stop();
});

// This fails if a relay that reads the lanes on their own socket still has its pools' outage stop Home:
// the lanes would show their recovery read and drop the live cues while their numbers keep coming.
test("Home lanes on their own reader stay live through an outage of the pools' upstream", async () => {
  const s = setup();
  const states: MarketStreamState[] = [];
  const sub = s.hub.subscribe({ pools: [], homeLanes: ["new"], expected: null, listener: { state: (state) => states.push(state), homeLane: () => {} } });
  await settle();
  const source = s.source();
  source.emit("hint", { type: "hello", provenance: wireProvenance(1), set: true, home_lanes: true, home_lane_upstream: true, home_lane_metrics: true });
  const sent = source.sets().at(-1)!;
  source.emit("set", { seq: sent.seq, ok: true, held: { pools: [], price_coins: [], presale: null, home_lanes: ["new"] } });
  source.emit("home_lane", { lane: "new", seq: 1, part: [0, 1], add: [], order: { "5m": [], "1h": [], "6h": [], "24h": [] } });
  assert.equal(states.at(-1), "live");
  source.emit("status", { state: "recovering" });
  source.emit("status", { state: "stale" });
  assert.equal(states.at(-1), "live", "the pools' upstream is not the lanes'");
  source.emit("status", { state: "stale", home_lanes: true });
  assert.equal(states.at(-1), "stale", "the lanes' own status still counts");
  sub.stop();
});

test("Home lane cooldown keeps the next open free of row pools until the hello confirms no lanes", async () => {
  const s = setup();
  const states: MarketStreamState[] = [];
  s.hub.subscribe({ pools: [], homeLanes: ["new"], expected: null, listener: { state: (state) => states.push(state) } });
  await settle();
  s.source().listeners.get("refused")![0]!({ data: "8000" });
  assert.equal(states.at(-1), "reconnecting");
  s.fire(8_000);
  assert.equal(states.includes("unavailable"), false);
  s.source().emit("hint", { type: "hello", provenance: wireProvenance(1), set: true });
  assert.equal(states.at(-1), "unavailable");
});

test("Home joins lanes before optional trade cues so a churn refusal leaves the board live", async () => {
  const s = setup();
  const states: MarketStreamState[] = [];
  s.hub.subscribe({ pools: [], homeLanes: ["new"], expected: null, listener: { state: (state) => states.push(state) } });
  s.hub.subscribe({ pools: [], priceCoins: [SUI], expected: null, listener: { state() {}, tradeCue() {} } });
  await settle();
  const source = s.source();
  source.emit("hint", { type: "hello", provenance: wireProvenance(1), set: true, home_lanes: true, trade_cues: true });
  const held = { pools: [], price_coins: [SUI], presale: null, home_lanes: ["new"] };
  assert.deepEqual(source.sets(), [{ op: "set", seq: 1, ...held, trade_cues: false }]);
  source.emit("set", { seq: 1, ok: true, held });
  source.emit("status", { state: "stale", home_lanes: true });
  source.emit("home_lane", { lane: "new", seq: 1, part: [0, 1], add: [], order: { "5m": [], "1h": [], "6h": [], "24h": [] } });
  assert.equal(source.sets().length, 1, "leave capacity for visible pools while lanes are stale");
  source.emit("status", { state: "fresh", home_lanes: true });
  assert.deepEqual(source.sets().at(-1), { op: "set", seq: 2, ...held, trade_cues: true });
  source.emit("set", { seq: 2, ok: false, held, reason: "churn", retry_ms: 20_000 });
  assert.equal(states.at(-1), "live");
  s.hub.subscribe({ pools: [], homeLanes: ["graduated"], expected: null, listener: { state() {} } });
  await settle();
  const expanded = { ...held, home_lanes: ["new", "graduated"] };
  assert.deepEqual(source.sets().at(-1), { op: "set", seq: 3, ...expanded, trade_cues: false });
  source.emit("set", { seq: 3, ok: true, held: expanded });
  source.emit("home_lane", { lane: "graduated", seq: 1, part: [0, 1], add: [], order: { "5m": [], "1h": [], "6h": [], "24h": [] } });
  s.advance(19_999);
  assert.equal(source.sets().length, 3);
  s.advance(1);
  assert.deepEqual(source.sets().at(-1), { op: "set", seq: 4, ...expanded, trade_cues: true });
  assert.equal(s.sources.length, 1);
});

const LANE = { part: [0, 1], add: [], order: { "5m": [], "1h": [], "6h": [], "24h": [] } };
const homeHello = (source: Source) => source.emit("hint", { type: "hello", provenance: wireProvenance(1), set: true, home_lanes: true, home_rank: true, trade_cues: true, coin_tape: true });

// This fails if a relay that takes no more new pools also holds back the lanes: Home went without live
// figures for up to 75 seconds after a look at Trending.
test("back on Launches while the relay takes no new pools, the lanes are live at once and the rows' pools join after the wait", async () => {
  const s = setup();
  const kept = watcher([OTHER]);
  s.hub.subscribe({ pools: kept.pools, expected: null, listener: kept.listener });
  const trending = s.hub.subscribe({ pools: [VENUE], homeRank: true, expected: null, listener: watcher([VENUE]).listener });
  await settle();
  const source = s.source();
  homeHello(source);
  const ranked = { pools: [OTHER], price_coins: [], presale: null, home_rank: true, home_lanes: [] };
  source.emit("set", { seq: 1, ok: false, reason: "churn", retry_ms: 49_000, held: ranked });
  source.fence(10, OTHER);

  const lanes: MarketStreamState[] = [];
  const row = watcher([CURVE]);
  trending.stop();
  s.hub.subscribe({ pools: [], homeLanes: ["new"], expected: null, listener: { state: (state) => lanes.push(state) } });
  s.hub.subscribe({ pools: row.pools, expected: null, listener: row.listener });
  await settle();
  const back = { ...ranked, home_rank: false, home_lanes: ["new"] };
  assert.deepEqual(source.sets().at(-1), { op: "set", seq: 2, ...back, trade_cues: false, swap_coin: null }, "no new pool, and the one still wanted stays");
  source.emit("set", { seq: 2, ok: true, held: back });
  source.emit("home_lane", { lane: "new", seq: 1, ...LANE });
  assert.equal(lanes.at(-1), "live");
  assert.equal(kept.last(OTHER), "live");
  assert.equal(row.last(CURVE), "unavailable", "the row that waits for its pool says so and polls");

  s.advance(48_999);
  assert.equal(source.sets().length, 2);
  s.advance(1);
  assert.deepEqual(source.sets().slice(2).map(({ pools }) => pools), [[CURVE, OTHER]], "the new pool joins once");
  source.emit("set", { seq: 3, ok: true, held: { ...back, pools: [OTHER, CURVE] } });
  source.fence(20, CURVE);
  assert.equal(row.last(CURVE), "live");
  assert.equal(s.sources.length, 1);
});

// This fails if a price waits for its coin's trade cues, if a coin without a pool costs the others their cues, if what
// the relay streams already (a cue coin's pools and swap tape) waits, or if the cues ask for places before the pools.
test("while the relay takes no new pools, prices and what it streams already go out; then the pools join before the cues", async () => {
  const s = setup();
  const prices = (coin: string) => s.hub.subscribe({ pools: [], priceCoins: [coin], expected: null, listener: { state() {}, prices() {}, tradeCue() {} } });
  const tape = (coin: string) => s.hub.subscribe({ pools: [], swapCoin: coin, expected: null, listener: { state() {}, coinTape() {} } });
  const [brook, bell] = [listedType("BROOK"), listedType("BELL")];
  prices(brook);
  await settle();
  const source = s.source();
  homeHello(source);
  const last = () => source.sets().at(-1) as SetFrame & { trade_cues: boolean };
  const [brookCoin] = last().price_coins;
  const held = { pools: [] as string[], price_coins: [brookCoin!], presale: null, home_rank: false, home_lanes: [], trade_cues: true };
  source.emit("set", { seq: 1, ok: true, held });
  s.hub.subscribe({ pools: [VENUE], expected: null, listener: watcher([VENUE]).listener });
  await settle();
  source.emit("set", { seq: 2, ok: false, reason: "churn", retry_ms: 49_000, held });
  const bellTape = tape(bell);
  await settle();
  assert.equal(source.sets().length, 2, "a new swap tape costs a place like a pool");
  bellTape.stop();

  const free = `0x${"a".repeat(64)}::coin::FREE`;
  const brookPool = indexedPoolCoin(brook)!.poolKey;
  prices(free);
  s.hub.subscribe({ pools: [brookPool], expected: null, listener: watcher([brookPool]).listener });
  tape(brook);
  await settle();
  const more = { ...held, pools: [brookPool], price_coins: [brookCoin!, free], swap_coin: brookCoin };
  assert.deepEqual(last(), { op: "set", seq: 3, ...more });
  source.emit("set", { seq: 3, ok: true, held: more });

  prices(bell);
  await settle();
  assert.deepEqual([last().trade_cues, last().price_coins.length, last().pools], [false, 3, [brookPool]]);
  const quiet = { ...more, price_coins: last().price_coins, trade_cues: false };
  source.emit("set", { seq: 4, ok: true, held: quiet });
  s.advance(49_000);
  assert.deepEqual([last().pools.toSorted(), last().trade_cues], [[VENUE, brookPool].toSorted(), false]);
  source.emit("set", { seq: 5, ok: true, held: { ...quiet, pools: last().pools } });
  assert.deepEqual([last().seq, last().trade_cues], [6, true]);
});

// This fails if a pool of a coin the page just left counts as streamed: the relay lets it go first, then charges for it.
test("while the relay takes no new pools, the pool of a coin whose trade cues just left waits too", async () => {
  const s = setup();
  const brook = listedType("BROOK");
  const row = s.hub.subscribe({ pools: [], priceCoins: [brook], expected: null, listener: { state() {}, prices() {}, tradeCue() {} } });
  s.hub.subscribe({ pools: [], priceCoins: [SUI], expected: null, listener: { state() {}, prices() {}, tradeCue() {} } });
  await settle();
  const source = s.source();
  homeHello(source);
  const held = { pools: [], price_coins: source.sets()[0]!.price_coins, presale: null, home_rank: false, home_lanes: [], trade_cues: true };
  source.emit("set", { seq: 1, ok: true, held });
  s.hub.subscribe({ pools: [VENUE], expected: null, listener: watcher([VENUE]).listener });
  await settle();
  source.emit("set", { seq: 2, ok: false, reason: "churn", retry_ms: 49_000, held });
  row.stop();
  s.hub.subscribe({ pools: [indexedPoolCoin(brook)!.poolKey], expected: null, listener: { state() {} } });
  await settle();
  s.advance(1_000);
  assert.deepEqual(source.sets().slice(2).map(({ pools, price_coins }) => [pools, price_coins]), [[[], [SUI]]]);
});

// This fails if a pool or tape the page just left counts as streamed: the relay refuses that `set`, and the lane waits with it.
test("while the relay takes no new pools, what the page just left is not free for the trade cues", async () => {
  for (const left of ["tape", "pools"] as const) {
    const s = setup();
    const brook = listedType("BROOK");
    const pools = [...indexedPoolCoin(brook)!.poolKeys];
    const cues = (coin: string) => s.hub.subscribe({ pools: [], priceCoins: [coin], expected: null, listener: { state() {}, prices() {}, tradeCue() {} } });
    const rows = s.hub.subscribe({ pools, expected: null, listener: { state() {} } });
    const source = s.source();
    homeHello(source);
    const tape = s.hub.subscribe({ pools: [], swapCoin: brook, expected: null, listener: { state() {}, coinTape() {} } });
    cues(SUI);
    await settle();
    const { swap_coin } = source.sets()[0] as SetFrame & { swap_coin: string };
    const held = { pools, price_coins: [SUI], presale: null, home_rank: false, home_lanes: [], trade_cues: false, swap_coin };
    source.emit("set", { seq: 1, ok: true, held });
    source.emit("set", { seq: 2, ok: true, held: { ...held, trade_cues: true } });
    s.hub.subscribe({ pools: [VENUE], expected: null, listener: watcher([VENUE]).listener });
    await settle();
    s.advance(1_000);
    source.emit("set", { seq: 3, ok: false, reason: "churn", retry_ms: 49_000, held: { ...held, trade_cues: true } });
    ({ tape, pools: rows })[left].stop();
    cues(brook);
    s.hub.subscribe({ pools: [], homeLanes: ["new"], expected: null, listener: { state() {} } });
    await settle();
    const last = source.sets().at(-1) as SetFrame & { trade_cues: boolean; home_lanes: string[] };
    assert.deepEqual([last.seq, last.home_lanes, last.trade_cues], [4, ["new"], false], left);
  }
});

// This fails if trade cues that cost no pool go out on their own: that spends two of the minute's ten changes.
test("a new pool and trade cues without a pool of their own go out in one set", async () => {
  const s = setup();
  s.hub.subscribe({ pools: [CURVE], expected: null, listener: watcher().listener });
  const source = s.source();
  homeHello(source);
  const free = `0x${"a".repeat(64)}::coin::FREE`;
  s.hub.subscribe({ pools: [VENUE], priceCoins: [free], expected: null, listener: { state() {}, prices() {}, tradeCue() {} } });
  await settle();
  const sets = source.sets() as (SetFrame & { trade_cues: boolean })[];
  assert.deepEqual(sets.map(({ pools, trade_cues }) => [pools.length, trade_cues]), [[2, true]]);
});

// This fails if a swap tape the relay refuses, as it does not list the coin yet, holds back the next coin's live prices,
// if the page asks for that tape again before its wait ends, or if it never does.
test("a coin the relay does not list yet waits alone: the next coin's pool and tape go out at once", async () => {
  const s = setup();
  const open = (coin: string, pool: string) => {
    const parts = [
      s.hub.subscribe({ pools: [pool], expected: null, listener: { state() {} } }),
      s.hub.subscribe({ pools: [], swapCoin: coin, expected: null, listener: { state() {}, coinTape() {} } }),
    ];
    return () => parts.forEach((part) => part.stop());
  };
  const [brook, bell] = [listedType("BROOK"), listedType("BELL")];
  s.hub.subscribe({ pools: [CURVE], expected: null, listener: watcher().listener });
  const source = s.source();
  homeHello(source);
  const asked = () => source.sets().map(({ pools, swap_coin }) => [pools.toSorted(), swap_coin]);
  const refuse = (pools: string[]) => source.answer({ reason: "coin", retry_ms: 60_000, held: { pools, price_coins: [], presale: null } });
  const leaveBrook = open(brook, VENUE);
  await settle();
  refuse([CURVE, VENUE]);
  const first = [[CURVE, VENUE].toSorted(), brook];
  assert.deepEqual(asked(), [first], "the rest streams, so nothing is asked again");

  s.advance(10_000);
  leaveBrook();
  const leaveBell = open(bell, OTHER);
  await settle();
  const second = [[CURVE, OTHER].toSorted(), bell];
  assert.deepEqual(asked(), [first, second], "both at once, in one set");
  refuse([CURVE, OTHER]);
  s.advance(59_999);
  assert.equal(asked().length, 2, "the first coin's wait does not end the second one's");
  s.advance(1);
  assert.deepEqual(asked(), [first, second, second]);
  refuse([CURVE, OTHER]);

  source.emit("error");
  s.advance(RECONNECT_MIN_MS);
  homeHello(s.source());
  await settle();
  assert.equal(s.source().sets().at(-1)?.swap_coin, bell, "a new socket asks at once");
  leaveBell();
});

// This fails if the refusal of a coin sends the same `set` again at once when that `set` had no swap tape to leave out.
test("a coin refusal of a set without a swap tape waits like any other", async () => {
  const s = setup();
  s.hub.subscribe({ pools: [CURVE], expected: null, listener: watcher().listener });
  const source = s.source();
  homeHello(source);
  s.hub.subscribe({ pools: [VENUE], expected: null, listener: watcher([VENUE]).listener });
  await settle();
  source.answer({ reason: "coin", retry_ms: 60_000, held: { pools: [CURVE], price_coins: [], presale: null } });
  await settle();
  s.advance(59_999);
  assert.equal(source.sets().length, 1);
  s.advance(1);
  assert.equal(source.sets().length, 2);
});

// This fails if a refusal of a `set` that added no pool sends the same one again at once, even when it is answered
// after the wait ended, or if `rate` lets lanes through.
test("a refusal for the number of sets, or of a set that added no pool, stops everything until its wait ends", async () => {
  for (const { reasons, late } of [{ reasons: ["rate"], late: 0 }, { reasons: ["churn", "churn"], late: 0 }, { reasons: ["churn", "churn"], late: 5_000 }]) {
    const s = setup();
    s.hub.subscribe({ pools: [CURVE], expected: null, listener: watcher().listener });
    const source = s.source();
    homeHello(source);
    s.hub.subscribe({ pools: [VENUE], expected: null, listener: watcher([VENUE]).listener });
    await settle();
    const held = { pools: [CURVE], price_coins: [], presale: null, home_rank: false, home_lanes: [] };
    for (const [index, reason] of reasons.entries()) {
      if (index) {
        s.hub.subscribe({ pools: [], homeRank: true, expected: null, listener: { state() {} } });
        await settle();
        s.advance(late);
      }
      assert.equal(source.sets().length, index + 1);
      source.emit("set", { seq: index + 1, ok: false, reason, retry_ms: index ? 20_000 : late || 20_000, held });
    }
    s.hub.subscribe({ pools: [], homeLanes: ["new"], expected: null, listener: { state() {} } });
    await settle();
    s.advance(19_999);
    assert.equal(source.sets().length, reasons.length, `${reasons} ${late}`);
    s.advance(1);
    assert.deepEqual((source.sets().at(-1) as SetFrame & { home_lanes: string[] }).home_lanes, ["new"]);
  }
});

// This fails if fast changes send an eleventh `set` in a minute: the relay refuses it, and closes the socket on the next.
test("a tab sends ten sets a minute and its latest wish when the oldest expires", async () => {
  for (const { clock, wait } of [{ clock: 0, wait: 1 }, { clock: -3_600_000, wait: 10_001 }]) {
    const s = setup();
    s.hub.subscribe({ pools: [CURVE], expected, listener: watcher().listener });
    const source = s.source();
    source.hello();
    const screens = { [VENUE]: watcher([VENUE]), [OTHER]: watcher([OTHER]) };
    // Each is a page of its own (another sale), so none waits for the gaps between one page's changes.
    const page = (pool: string) => s.hub.subscribe({ pools: [pool], presale: `0x${(pool === VENUE ? "4" : "5").repeat(64)}`, expected, listener: screens[pool]!.listener });
    let shown = page(VENUE);
    await settle();
    source.answer();
    for (let change = 1; change <= 12; change += 1) {
      s.advance(1_000);
      if (change === 10) s.sleep(clock);
      shown.stop();
      shown = page(change % 2 ? OTHER : VENUE);
      await settle();
      if (source.sets().length === change + 1) source.answer();
    }
    assert.equal(source.sets().length, SETS_PER_MINUTE);
    assert.equal(screens[VENUE]!.last(VENUE), "unavailable", "a pool that waits for the pace polls");
    // A clock put back an hour at the tenth change hides when the others went out: all ten count from that moment.
    s.advance(SET_WINDOW_MS - 12_001);
    assert.equal(source.sets().length, SETS_PER_MINUTE);
    s.advance(wait);
    assert.deepEqual(source.sets().slice(SETS_PER_MINUTE).map(({ pools }) => pools), [[VENUE, CURVE]]);
    source.emit("error");
    s.advance(RECONNECT_MIN_MS);
    s.source().hello();
    shown.stop();
    await settle();
    assert.deepEqual(s.source().sets().map(({ pools }) => pools), [[CURVE]], "a new socket counts from zero");
  }
});

// This fails if each step of a page that opens takes one of the minute's ten: a trader who looks at another tab and comes
// back then finds the lanes still for most of a minute.
test("Home opens in many steps, and its lanes are asked for at once after a look at another tab", async () => {
  const s = setup();
  const subscribe = (request: Partial<Parameters<typeof s.hub.subscribe>[0]>) => s.hub.subscribe({ pools: [], expected: null, listener: { state() {} }, ...request });
  const states: MarketStreamState[] = [];
  const pool = (n: number) => `cetus:0x${String(n).padStart(2, "0").repeat(32)}`;
  /** Rows come one after the other, a fifth of a second apart, and the relay answers each `set` at once. */
  const rows = async (from: number, count: number) => {
    for (let n = from; n < from + count; n += 1) {
      subscribe({ pools: [pool(n)], listener: { state: (state) => states.push(state) } });
      await settle();
      reply();
      s.advance(200);
      reply();
    }
  };
  const lanes = () => subscribe({ homeLanes: ["new"] });
  let home = lanes();
  const source = s.source();
  type HomeSet = SetFrame & { home_lanes: string[]; home_rank: boolean };
  const last = () => source.sets().at(-1) as HomeSet;
  let answered = 0;
  const reply = () => { for (; answered < source.sets().length; answered += 1) source.answer(); };
  homeHello(source);
  await rows(10, 10);
  s.advance(1_000);
  reply();
  assert.equal(last().pools.length, 10);
  assert.ok(source.sets().length <= 6, `${source.sets().length} sets to open`);
  assert.equal(states.includes("unavailable"), false, "no row polls for a wait of a second");

  home.stop();
  const ranking = subscribe({ homeRank: true });
  await settle();
  reply();
  assert.deepEqual([last().home_lanes, last().home_rank], [[], true]);
  await rows(30, 10);
  ranking.stop();
  home = lanes();
  await settle();
  assert.deepEqual([last().home_lanes, last().home_rank, last().pools.length], [["new"], false, 20]);
  reply();

  await rows(50, 1);
  s.advance(15_000);
  assert.equal(last().pools.length, 21, "a row that came late waits a quarter of a minute at most");
  home.stop();
});

// This fails if the pops and the ticker of a Home the trader comes back to wait for the page's own gaps: no read fills in for them.
test("back on Home from a coin, the trade cues follow the lanes at once", async () => {
  const s = setup();
  const cue = { pools: [], priceCoins: [SUI], expected: null, listener: { state() {}, tradeCue() {} } };
  const lanes = { pools: [], homeLanes: ["new" as const], expected: null, listener: { state() {} } };
  let page = [s.hub.subscribe(lanes), s.hub.subscribe(cue)];
  await settle();
  const source = s.source();
  homeHello(source);
  source.emit("status", { state: "fresh", home_lanes: true });
  const last = () => source.sets().at(-1) as SetFrame & { home_lanes: string[]; trade_cues: boolean };
  for (let visit = 1; visit <= 3; visit += 1) {
    source.answer();
    source.emit("home_lane", { lane: "new", seq: visit, ...LANE });
    assert.deepEqual([last().home_lanes, last().trade_cues], [["new"], true], `visit ${visit}`);
    source.answer();
    for (const part of page) part.stop();
    const coin = s.hub.subscribe({ pools: [CURVE], coin: `0x${"1".repeat(64)}::meme::MEME`, expected: null, listener: { state() {} } });
    await settle();
    source.answer();
    coin.stop();
    page = [s.hub.subscribe(lanes), s.hub.subscribe(cue)];
    await settle();
  }
});

// This fails if a coin still on its curve (its page asks for pools alone) waits for the page's own changes: the chart of
// the fourth coin in a minute then polls for 15 seconds. It fails too if those changes spend the places the coins need.
test("a trader hops through eight curve coins in a minute, and each is asked for at once", async () => {
  const s = setup();
  const pool = (n: number) => `blast_curve:0x${`${n}`.repeat(64)}`;
  const open = (n: number) => s.hub.subscribe({ pools: [pool(n)], coin: `0x${`${n}`.repeat(64)}::meme::MEME`, expected, listener: { state() {} } });
  let page = open(1);
  let answered = 0;
  const source = s.source();
  source.hello();
  for (let n = 2; n <= 8; n += 1) {
    // The page's prices come a moment after its chart.
    const prices = s.hub.subscribe({ pools: [], priceCoins: [`0x${`${n}`.repeat(64)}::quote::QUOTE`], expected: null, listener: { state() {}, prices() {} } });
    await settle();
    for (let wait = 0; wait < 5; wait += 1) {
      if (source.sets().length > answered) { source.answer(); answered += 1; }
      s.advance(1_000);
    }
    prices.stop();
    page.stop();
    page = open(n);
    await settle();
    assert.deepEqual(source.sets().at(-1)?.pools, [pool(n)], `coin ${n}`);
    source.answer();
    answered += 1;
  }
  assert.ok(source.sets().length <= SETS_PER_MINUTE);
  page.stop();
});

// This fails if the page counts a `set` the relay refused for `rate`, which the relay does not count.
test("a set refused for the number of sets takes no place in the minute", async () => {
  const s = setup();
  s.hub.subscribe({ pools: [CURVE], expected, listener: watcher().listener });
  const source = s.source();
  source.hello();
  s.hub.subscribe({ pools: [VENUE], expected, listener: watcher([VENUE]).listener });
  await settle();
  for (let refusal = 0; refusal < SETS_PER_MINUTE; refusal += 1) {
    source.answer({ reason: "rate", retry_ms: 1_000, held: { pools: [CURVE], price_coins: [], presale: null } });
    s.advance(1_000);
  }
  assert.equal(source.sets().length, SETS_PER_MINUTE + 1);
});

test("Home lanes on a relay without them: unavailable once the hello says so, then a hello with lanes leaves the pool fallback", async () => {
  const s = setup();
  const states: MarketStreamState[] = [];
  s.hub.subscribe({ pools: [], homeLanes: ["new"], expected: null, listener: { state: (state) => states.push(state) } });
  await settle();
  assert.equal(states.includes("unavailable"), false, "connecting is not unavailable");
  s.source().emit("hint", { type: "hello", provenance: wireProvenance(1), set: true });
  assert.equal(states.at(-1), "unavailable");
  assert.ok(s.source().sets().every((set) => !("home_lanes" in set)));
  // Home's fallback: the rows in view stream on the pool path while the relay serves no lanes.
  const fallback = s.hub.subscribe({ pools: [VENUE], expected: null, listener: { state: () => {} } });
  await settle();
  assert.deepEqual(s.source().sets().at(-1)?.pools, [VENUE]);
  s.source().emit("error");
  assert.equal(states.at(-1), "reconnecting", "a dropped socket reads as down, not unavailable");
  s.advance(RECONNECT_MIN_MS * 2);
  const source = s.source();
  source.emit("hint", { type: "hello", provenance: wireProvenance(2), set: true, home_lanes: true });
  const sent = source.sets().at(-1)!;
  assert.deepEqual((sent as unknown as { home_lanes: string[] }).home_lanes, ["new"]);
  assert.notEqual(states.at(-1), "unavailable", "lanes are back: Home leaves the fallback");
  assert.ok(!("home_lane_metrics" in sent), "an older socket does not receive unknown set fields");
  source.emit("set", { seq: sent.seq, ok: true, held: { pools: [VENUE], price_coins: [], presale: null, home_lanes: ["new"] } });
  const observed: boolean[] = [];
  const lanes = s.hub.subscribe({ pools: [], homeLanes: ["new"], expected: null, listener: {
    state: () => undefined, homeLane: (_lane, _view, datedMetrics) => observed.push(datedMetrics),
  } });
  await settle();
  source.emit("home_lane", { lane: "new", seq: 1, part: [0, 1], add: [] });
  assert.deepEqual(observed, [false]);
  // Leaving the fallback stops its pool subscription: the next set names no pools.
  fallback.stop();
  await settle();
  assert.deepEqual(source.sets().at(-1)?.pools, []);
  lanes.stop();
});

test("a wide grid joins all 50 rows over one socket after the relay advertises support", () => {
  const pools = Array.from({ length: 50 }, (_, i) => `blast_curve:0x${i.toString(16).padStart(64, "0")}`);
  const priceCoins = Array.from({ length: 50 }, (_, i) => `0x${"a".repeat(64)}::coin::C${i}`);
  const s = setup();
  const tab = s.hub.subscribe({ pools, priceCoins, expected: null, listener: { state() {} } });
  const source = s.source();
  assert.equal(tab.state(pools[49]!), "over_budget");
  assert.equal(source.pools().length, 24);
  assert.equal(new URL(source.url, "https://blast.test").searchParams.getAll("price_coin").length, 20);
  source.emit("hint", { type: "hello", provenance: wireProvenance(1), set: true, wide_sets: true });
  assert.deepEqual(source.sets()[0]?.pools, pools);
  assert.deepEqual(source.sets()[0]?.price_coins, priceCoins);
  source.answer();
  source.fence(5, pools[49]!);
  assert.equal(tab.state(pools[49]!), "live");
  assert.equal(s.source(), source);
  source.emit("error");
  s.fire(RECONNECT_MIN_MS);
  const legacy = s.source();
  legacy.hello(false, false);
  legacy.fence(6, pools[0]!);
  assert.equal(tab.state(pools[0]!), "live");
  assert.equal(tab.state(pools[49]!), "over_budget");
  assert.equal(s.source(), legacy);
  tab.stop();
});

test("an evicted price lapses at its own deadline for the older listener until the topic is reacquired", async () => {
  const s = setup();
  const receipts: string[] = [];
  let summary = "";
  const coin = "0x" + "b".repeat(64) + "::coin::HELD";
  s.hub.subscribe({ pools: [], priceCoins: [coin], expected: null, listener: {
    state: (state) => { summary = state; }, prices: ({ prices, lapsed }) => receipts.push(lapsed?.includes(coin) ? "lapsed" : prices[0]!.usd_price),
  } });
  const socket = s.source();
  socket.hello();
  const price = { coin_type: coin, as_of_ms: NOW, usd_price: "2", fresh_until_ms: NOW + 100 };
  socket.emit("prices", { checkpoint: 10, checkpoint_ms: NOW, prices: [price] });
  const priceCoins = Array.from({ length: MARKET_STREAM_BUDGET.maxPriceCoinsPerClient }, (_, i) => "0x" + "c".repeat(64) + "::coin::C" + i);
  const page = s.hub.subscribe({ pools: [], priceCoins, expected: null, listener: {
    state() {}, prices: () => receipts.push("unrelated"),
  } });
  await settle();
  socket.answer();
  assert.equal(summary, "over_budget", "a screen tells a place it lost from a lost stream");
  s.advance(99);
  assert.deepEqual(receipts, ["2"]);
  s.advance(1);
  assert.deepEqual(receipts, ["2", "lapsed"]);
  page.stop();
  await settle();
  socket.answer();
  assert.deepEqual(receipts, ["2", "lapsed"]);
  socket.emit("prices", { checkpoint: 11, checkpoint_ms: NOW + 10, prices: [price] });
  assert.deepEqual(receipts, ["2", "lapsed", "2"]);
});

/** A screen on one price, with everything it was told in order. */
function priceScreen(s: ReturnType<typeof setup>) {
  const told: string[] = [];
  s.hub.subscribe({ pools: [], priceCoins: [SUI], expected: null, listener: {
    state: (state) => told.push(state),
    prices: ({ prices, removed, lapsed }) => told.push(prices[0]?.usd_price ?? (removed ? "removed" : lapsed ? "lapsed" : "?")),
  } });
  return told;
}

/** Opens the newest socket with one price, current at the tab's own clock. */
function openPrice(s: ReturnType<typeof setup>, checkpoint: number, usd_price: string) {
  const at = NOW + s.now();
  s.source().hello(true);
  s.source().emit("prices", { checkpoint, checkpoint_ms: at, prices: [{ coin_type: SUI, as_of_ms: at, usd_price, fresh_until_ms: at + 120_000 }] });
  s.source().emit("heartbeat", { prices: { checkpoint, checkpoint_ms: at, sent_ms: at } });
}

test("a short drop keeps the price on every screen, and only the next socket's own price is live", async () => {
  const s = setup();
  const told = priceScreen(s);
  openPrice(s, 10, "2");
  assert.deepEqual(told, ["connecting", "recovering", "2", "live"]);
  s.advance(5_000);
  s.source().emit("error");
  const late = priceScreen(s);
  await settle();
  assert.deepEqual(late, ["reconnecting", "2"], "a screen opened during the drop starts from the same price");
  s.advance(RECONNECT_MIN_MS);
  s.source().hello(true);
  assert.deepEqual(told.slice(4), ["reconnecting", "connecting", "recovering"], "the kept price is not proof of a live stream");
  openPrice(s, 14, "2.1");
  s.advance(25_000);
  assert.deepEqual(told.slice(7), ["2.1", "live"], "the kept price's limit ended with the new price");
});

test("a server behind the last one neither takes a price back nor keeps it on screen past its limit", async () => {
  const s = setup();
  let home: Parameters<typeof observeFrame>[0] = new Map();
  s.hub.subscribe({ pools: [], priceCoins: [SUI], expected: null, listener: { state: () => {}, prices: (frame) => { home = observeFrame(home, [SUI], frame); } } });
  const shown = () => { const price = home.get(SUI); return price && "usd_price" in price ? price.usd_price : null; };
  openPrice(s, 100, "2");
  s.source().emit("error");
  s.advance(RECONNECT_MIN_MS);
  openPrice(s, 95, "1.9");
  assert.equal(shown(), "2");
  openPrice(s, 97, "1.95");
  const late = priceScreen(s);
  await settle();
  assert.deepEqual([shown(), late.includes("2")], ["2", true], "and a new screen starts from the same one");
  s.advance(20_000 - RECONNECT_MIN_MS);
  s.source().emit("error");
  s.advance(10_000);
  assert.equal(shown(), null, "its limit runs from the server that gave it");
  openPrice(s, 98, "2.1");
  assert.equal(shown(), "2.1", "with nothing newer known, this server's price is the best there is");
});

test("an answer newer than the socket's server stands once that server reaches it", () => {
  for (const removed of [false, true]) {
    const s = setup();
    const told = priceScreen(s);
    openPrice(s, 98, "2");
    if (removed) s.source().emit("prices", { checkpoint: 100, checkpoint_ms: NOW, prices: [], removed: [SUI] });
    else openPrice(s, 100, "2.1");
    s.source().emit("error");
    s.advance(RECONNECT_MIN_MS);
    const from = told.length;
    openPrice(s, 95, "1.9");
    s.source().emit("heartbeat", { prices: { checkpoint: 101, checkpoint_ms: NOW + s.now(), sent_ms: NOW + s.now() } });
    if (!removed) assert.deepEqual(told.slice(-2), ["2.1", "live"]);
    s.advance(29_000);
    s.source().emit("heartbeat", { prices: { checkpoint: 120, checkpoint_ms: NOW + s.now(), sent_ms: NOW + s.now() } });
    s.advance(5_000);
    assert.equal(told.slice(from).some((each) => each === "1.9" || each === "lapsed"), false, "told: " + told.slice(from).join());
  }
});

test("a price the new socket's server says nothing of ends at its limit, however far that server is", () => {
  const s = setup();
  const told = priceScreen(s);
  openPrice(s, 100, "2");
  s.source().emit("error");
  s.advance(RECONNECT_MIN_MS);
  openPrice(s, 95, "1.9"); // an answer of a socket that is lost too
  s.source().emit("error");
  s.advance(1_000);
  s.source().hello(true);
  for (let checkpoint = 101; checkpoint < 111; checkpoint++) {
    s.source().emit("heartbeat", { prices: { checkpoint, checkpoint_ms: NOW + s.now(), sent_ms: NOW + s.now() } });
    s.advance(3_000);
  }
  assert.equal(told.at(-1), "lapsed");
});

test("a longer outage clears the price once its last live data is 30 seconds old", () => {
  const s = setup();
  const told = priceScreen(s);
  openPrice(s, 10, "2");
  s.advance(5_000);
  s.setOnline(false);
  s.advance(24_999);
  assert.deepEqual(told.slice(4), ["paused"]);
  s.advance(1);
  assert.deepEqual(told.slice(4), ["paused", "lapsed"]);
});

test("the time a computer slept counts: an old price goes within 5 seconds of waking", () => {
  const s = setup();
  const told = priceScreen(s);
  openPrice(s, 10, "2");
  s.setOnline(false);
  s.sleep(60_000);
  s.advance(5_000);
  assert.deepEqual(told.slice(4), ["paused", "lapsed"]);
});

test("a tab shown again keeps a recent price for 5 seconds while it reconnects, and never an old one", () => {
  const s = setup();
  const told = priceScreen(s);
  openPrice(s, 10, "2");
  s.setVisible(false);
  s.advance(100_000);
  assert.deepEqual(told.slice(4), ["paused"], "a hidden tab changes nothing on screen");
  s.setVisible(true);
  s.advance(4_999);
  assert.deepEqual(told.slice(4), ["paused", "connecting"]);
  s.advance(1);
  assert.deepEqual(told.slice(4), ["paused", "connecting", "lapsed"]);

  openPrice(s, 500, "3");
  const back = told.length;
  s.setVisible(false);
  s.advance(121_000);
  s.setVisible(true);
  assert.deepEqual(told.slice(back), ["paused", "lapsed", "connecting"]);
});

for (const answered of [true, false]) test(`a tab that kept a coin's sound returns with the price it had, not an older server's (narrowed: ${answered})`, async () => {
  const s = setup();
  const told = priceScreen(s);
  s.hub.subscribe({ pools: [CURVE], coin: FLUFF, expected: null, listener: watcher().listener });
  s.hub.keepWhileHidden(FLUFF, () => {});
  await settle();
  openPrice(s, 10, "2");
  if (s.source().sets().length) s.source().answer();
  const from = told.length;
  s.setVisible(false);
  s.advance(HIDDEN_GRACE_MS);
  assert.deepEqual(s.source().sets().at(-1)!.price_coins, []);
  openPrice(s, 11, "2.5");
  if (answered) {
    s.source().answer();
    s.advance(22_000);
  } else s.sleep(22_000);
  assert.equal(told.includes("2.5"), false, "a paused screen gets no price");
  s.setVisible(true);
  await settle();
  openPrice(s, 9, "1.9");
  assert.equal(told.slice(from).some((each) => each === "1.9" || each === "lapsed"), false, "told: " + told.slice(from).join());
});

test("a background ticker takes only spare slots after visible prices", async () => {
  const s = setup();
  const prices = Array.from({ length: MARKET_STREAM_BUDGET.maxPriceCoinsPerClient }, (_, i) => `0x${"a".repeat(64)}::coin::C${i}`);
  const page = s.hub.subscribe({ pools: [], priceCoins: prices, expected: null, listener: { state() {}, prices() {} } });
  const tape = s.hub.subscribe({ pools: [], priceCoins: [SUI], expected: null, listener: { state() {}, tradeCue() {} } });
  await settle();
  s.source().emit("hint", { type: "hello", provenance: wireProvenance(1), set: true, trade_cues: true });
  assert.deepEqual(s.source().sets().at(-1)?.price_coins, prices);
  tape.stop();
  page.stop();
});

test("background cues reserve enough joins for a full board of visible pools", async () => {
  const s = setup();
  const prices = [SUI, ...trackedPoolCoins().map((coin) => coin.coinType)];
  const page = s.hub.subscribe({ pools: [], priceCoins: [SUI], expected: null, listener: { state() {}, prices() {} } });
  const tape = s.hub.subscribe({ pools: [], priceCoins: prices, expected: null, listener: { state() {}, tradeCue() {} } });
  await settle();
  s.source().emit("hint", { type: "hello", provenance: wireProvenance(1), set: true, trade_cues: true });
  const first = s.source().sets().at(-1)!;
  const cost = first.price_coins.reduce((sum, coin) => sum + indexedPoolCoin(coin)!.poolKeys.length + 1, 0);
  assert.ok(first.price_coins.some((type) => indexedPoolCoin(type)?.symbol === "BROOK"));
  assert.ok(cost + MARKET_STREAM_BUDGET.maxPoolsPerClient <= 48);
  s.source().emit("set", { seq: first.seq, ok: true, held: { pools: [], price_coins: first.price_coins, presale: null, trade_cues: true } });
  const pools = Array.from({ length: MARKET_STREAM_BUDGET.maxPoolsPerClient }, (_, i) => `blast_curve:0x${i.toString(16).padStart(64, "0")}`);
  const rows = s.hub.subscribe({ pools, expected: null, listener: { state() {} } });
  await settle();
  const next = s.source().sets().at(-1)!;
  assert.deepEqual(next.pools, pools);
  assert.deepEqual(next.price_coins, first.price_coins);
  rows.stop();
  tape.stop();
  page.stop();
});

test("a missed final lane delta or snapshot part is repaired on the next heartbeat, even without trades", async () => {
  for (const partial of [false, true]) {
    const s = setup();
    const states: MarketStreamState[] = [];
    const sub = s.hub.subscribe({ pools: [], homeLanes: ["new"], expected: null, listener: { state: state => states.push(state) } });
    await settle();
    const connect = (source: Source) => {
      source.emit("hint", { type: "hello", provenance: wireProvenance(1), set: true, home_lanes: true, heartbeat: true, heartbeat_ms: MARKET_STREAM_BUDGET.heartbeatMs });
      source.emit("set", { seq: source.sets().at(-1)!.seq, ok: true, held: { pools: [], price_coins: [], presale: null, home_lanes: ["new"] } });
    };
    const source = s.source();
    connect(source);
    const order = { "5m": [], "1h": [], "6h": [], "24h": [] };
    source.emit("home_lane", { lane: "new", seq: 0, part: [0, 1], add: [], order });
    for (let beat = 0; beat < 60; beat++) {
      source.emit("heartbeat", { lane_seq: { new: 0, graduated: beat } });
      s.advance(MARKET_STREAM_BUDGET.heartbeatMs);
    }
    source.emit("heartbeat");
    assert.equal(states.at(-1), "live", "a quiet subscribed lane stays live");
    if (partial) source.emit("home_lane", { lane: "new", seq: 1, part: [0, 2], add: [], order });
    source.emit("heartbeat", { lane_seq: { new: 1 } });
    assert.equal(states.at(-1), "reconnecting");
    s.advance(RECONNECT_MIN_MS);
    const next = s.source();
    assert.notEqual(next, source);
    connect(next);
    next.emit("home_lane", { lane: "new", seq: 3, part: [0, 1], add: [], order });
    source.emit("heartbeat", { lane_seq: { new: 9 } });
    next.emit("heartbeat", { lane_seq: { new: 3 } });
    assert.equal(states.at(-1), "live");
    assert.equal(s.sources.length, 2);
    sub.stop();
  }
});

test("the initial pool fence projects dev health only to matching coin subscribers and remembers its original checkpoint", async () => {
  const s = setup();
  const coin = `0x${"44".repeat(32)}::meme::MEME`;
  const subscribe = (selected: string) => {
    const seen: unknown[] = [];
    s.hub.subscribe({ pools: [CURVE], coin: selected, expected, listener: {
      state: () => {}, fence: (_pool, _checkpoint, detail) => seen.push(detail.devHealth),
    } });
    return seen;
  };
  const first = subscribe(coin);
  await settle();
  const dev = { coin, checkpoint: 3, dev_bps: "400", dev_sold: true, dev_bought_bps: "12000", dev_sold_meme_bps: "11600" };
  const fence = (checkpoint: number, dev_health: unknown) => s.source().emit("status", {
    state: "live", pool_key: CURVE, checkpoint, cursor: "2:0:0:0", provenance: wireProvenance(checkpoint), dev_health,
  });
  fence(10, dev);
  s.source().hello();
  const late = subscribe(coin);
  const mismatch = subscribe(`0x${"55".repeat(32)}::other::OTHER`);
  await settle();
  assert.deepEqual(first.at(-1), { ...dev, asOf: 10 });
  assert.deepEqual(late.at(-1), { ...dev, asOf: 10 });
  assert.deepEqual(mismatch, [undefined]);
  for (const invalid of [{ ...dev, checkpoint: 120 }, { ...dev, dev_bps: "10100" }, { ...dev, dev_sold: false }, { ...dev, dev_bought_bps: "bad" }, undefined]) {
    const count = first.length;
    fence(11 + count, invalid);
    assert.equal(first.length, count + 1);
    assert.equal(first.at(-1), undefined);
  }
});
