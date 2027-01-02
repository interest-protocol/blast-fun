import { parseAppHomeFilters, type AppHomeFilters } from "@blast/core/modules/social/contracts/app-home-filters.ts";
/**
 * The loopback backend stub for the Home e2e specs (bun). It stands where backend-api stands: the app's
 * own relay signs and forwards `/api/*` here, and the browser's live socket connects here. The socket is
 * the real relay + live-socket code fed by a fake upstream. Control routes under `/__e2e/` let a spec
 * drive events ("a buy of 5 SUI on MOON now", "tick SNOW", "a new coin in New", freeze/walk).
 *
 * Env: STUB_PORT (4518), STUB_SECRET (the hints gateway secret the app's socket tickets are signed with),
 * STUB_SITE_ORIGIN (the app origin, http://localhost:3918: Next reports a loopback host as localhost), STUB_MODE=walk|freeze (default walk; STUB_FREEZE=1 = freeze).
 * Loopback only: it binds 127.0.0.1.
 */
import "../../../../scripts/register-listed-coins.mjs";
import { SOCIAL_TRADE_BASE_COINS } from "@blast/core/modules/social/contracts/trades.ts";
import { encodeHomeRankSnapshot, homeRankSnapshotKey } from "@blast/core/modules/social/contracts/home-rank.ts";
import { appHomeCoinSchema } from "@blast/core/modules/social/contracts/app-home.ts";
import type { HintSink } from "../../../../packages/server/src/lib/hint-subscription.ts";
import { normalizeStructTag } from "@mysten/sui/utils";

import { accountRoutes } from "./account-reads.ts";
import { LANES, poolOf, PRESALE, VIEWER, type Lane } from "./board.ts";
import { advanceCurve, curveAfterBuy } from "./chain.ts";
import { Board, type QuietCoin } from "./home-read.ts";
import { coinMarketRoutes, nextCurveTrade, nextPoolTrade, sentTradesFrame, forgetSentTrades, setBusyChart } from "./coin-market.ts";
import { coinPageRoutes } from "./coin-page.ts";
import { createRoutes } from "./create.ts";
import { launchRoutes, resetLaunch } from "./launch.ts";
import { socialRoutes } from "./social.ts";
import { pageRoutes } from "./page-reads.ts";
import { readRoutes, resetReads, setPortfolioDust, setPortfolioEmpty } from "./reads.ts";
import { fullnode, resetFullnode, unanswered } from "./fullnode.ts";
import { resetTheses, thesisRoutes } from "./theses.ts";
import { resetTrades, tradeLog, tradeRoutes } from "./trades.ts";
import { json, matchRoute, type Route, type StubContext, type StubLaneMode, type StubLive } from "./route.ts";

declare const Bun: { serve(options: Record<string, unknown>): unknown };

// The relay and socket live outside the web app's type graph (backend-api runs on bun): load them by path.
const ROOT = new URL("../../../../", import.meta.url).pathname;
// eslint-disable-next-line @typescript-eslint/no-explicit-any -- loaded by path, so typed by the call sites
const load = (path: string): Promise<Record<string, any>> => import(`${ROOT}${path}`);
const { ingressTrust } = await load("packages/core/src/lib/web-security/ingress.ts");
const { appHomeSchema, APP_HOME_LAUNCHES_WINDOW } = await load("packages/core/src/modules/social/contracts/app-home.ts");
const { homeLanesOf } = await load("packages/core/src/modules/social/contracts/home-lanes.ts");
const { MarketStreamRelay } = await load("packages/server/src/modules/launchpad-market/stream-relay.ts");
const { HomeRankFeed } = await load("packages/server/src/modules/launchpad-market/home-rank-feed.ts");
const { createLiveSocket } = await load("apps/backend-api/src/transport/live-socket.ts");

const PORT = Number(process.env.STUB_PORT ?? 4518);
const SECRET = process.env.STUB_SECRET;
const ORIGIN = process.env.STUB_SITE_ORIGIN ?? "http://localhost:3918";
if (!SECRET) throw new Error("STUB_SECRET is required (the hints gateway secret next dev was started with)");
const FINGERPRINT = "a".repeat(64);
const SUI = `0x${(2).toString(16).padStart(64, "0")}::sui::SUI`;
/** Someone else's buy (the ticker's "Rho"). */
const OTHER_ACTOR = `0x${"7".repeat(63)}1`;

const board = new Board();
board.freeze = process.env.STUB_FREEZE === "1" || process.env.STUB_MODE === "freeze";

function checkedRead(window: string, holderBaseline = false, filters?: AppHomeFilters, dexSides = false) {
  const body = board.read(window, holderBaseline, filters, dexSides);
  const parsed = appHomeSchema.safeParse(body);
  if (!parsed.success) throw new Error(`stub Home read does not match appHomeSchema: ${JSON.stringify(parsed.error.issues.slice(0, 5))}`);
  return body;
}
checkedRead("1h");

// Lane stats and activity use separate connections. Keep each handshake and topic list on its socket.
type Upstream = { onmessage: ((event: { data: string }) => void) | null };
const upstreams = new Map<Upstream, Set<string>>();
let checkpoint = 1_000;
let lanesRevision = 1;
let rankRevision = 0;
let rankWire = "";
let lanesListener: ((snapshot: unknown) => void) | null = null;
let lanesStaleness: ((stale: boolean) => void) | null = null;
let laneMode: StubLaneMode = "full";
// The relay checks the frame and provenance for an exact match, even across a millisecond boundary.
const provenance = (k: number, now = Date.now()) => ({
  network: "mainnet", deployment_fingerprint: FINGERPRINT, checkpoint: k, timestamp_ms: now, observed_ms: now, lag_ms: 0,
});
function receive<T extends { type: string; pool_key?: string }>(frame: T) {
  const topic = frame.type === "activity" ? "activity" : `pool:${frame.pool_key}`;
  const data = JSON.stringify(frame);
  for (const [socket, topics] of upstreams) {
    if (topics.has(topic)) socket.onmessage?.({ data });
  }
}
const lanesSnapshot = () => {
  const home = checkedRead(APP_HOME_LAUNCHES_WINDOW, true);
  return { kind: "home_lanes", revision: lanesRevision, clock_ms: home.clock_ms, lanes: homeLanesOf({ [APP_HOME_LAUNCHES_WINDOW]: home }, home.clock_ms) };
};
const feed = {
  subscribe(listener: (snapshot: unknown) => void, onStale: (stale: boolean) => void) {
    lanesListener = listener;
    lanesStaleness = onStale;
    listener(lanesSnapshot());
  },
  stop() { lanesListener = null; lanesStaleness = null; },
};

// Display prices for the tab's held coins (the wallet pill, portfolio rows): the board coins' current price, SUI and
// USDC fixed. A walking board moves them each second, as the hints process's committed reader does. The price is the
// exact one behind the coin's cap, never the frozen row's rounded one: a newer price sets the row's cap.
const BASE_PRICES: Readonly<Record<string, string>> = { [normalizeStructTag(SOCIAL_TRADE_BASE_COINS.sui)]: "3.2", [normalizeStructTag(SOCIAL_TRADE_BASE_COINS.usdc)]: "1" };
async function displayPrices(coins: readonly string[]) {
  const byType = new Map([...board.coins.values()].map((coin) => [normalizeStructTag(coin.coinType), coin]));
  const prices = coins.flatMap((coinType) => {
    const coin = byType.get(normalizeStructTag(coinType));
    const usd = coin ? (board.stats.get(coin.n)!.cap / 1e9).toFixed(12) : BASE_PRICES[normalizeStructTag(coinType)];
    return usd ? [{ coin_type: coinType, usd_price: String(usd), as_of_ms: Date.now() - 500 }] : [];
  });
  return { checkpoint, prices };
}

const relay = new MarketStreamRelay(() => {
  const topics = new Set<string>();
  const reply = (frame: unknown) => {
    if (upstreams.has(upstream)) upstream.onmessage?.({ data: JSON.stringify(frame) });
  };
  const upstream = {
    onmessage: null as Upstream["onmessage"], onclose: null, onerror: null,
    close() { upstreams.delete(upstream); },
    send(text: string) {
      const m = JSON.parse(text);
      if (m.op === "ping") queueMicrotask(() => reply({ type: "pong" }));
      for (const topic of m.topics ?? []) {
        if (m.op === "unsubscribe") topics.delete(topic);
        if (m.op !== "subscribe") continue;
        topics.add(topic);
        if (topic.startsWith("pool:")) queueMicrotask(() => {
          const source = provenance(checkpoint);
          reply({ type: "snapshot", topic, checkpoint, timestamp_ms: source.timestamp_ms, cursor: `${checkpoint}:0:0:0`, provenance: source });
        });
      }
    },
  };
  upstreams.set(upstream, topics);
  // Subscribe before the first controlled tick, including just after an offline/online transition.
  queueMicrotask(() => reply({ type: "hello", protocol: 1, provenance: provenance(checkpoint) }));
  return upstream;
}, { network: "mainnet", deployment: FINGERPRINT }, displayPrices, undefined, feed as never);

const live: StubLive = {
  trade({ symbol, side = "buy", sui = 1, usd, actor = OTHER_ACTOR, activityId, fees }) {
    const coin = board.bySymbol(symbol);
    checkpoint++;
    const id = activityId ?? `${checkpoint}:0:${coin.n}:0`;
    board.trades.unshift({ id, n: coin.n, side, sui, usd: usd ?? sui * 3.2, actor, atMs: Date.now() });
    receive({ type: "activity", activity_id: id, kind: side === "buy" ? "trade_buy" : "trade_sell", coin_type: coin.coinType, actor, timestamp_ms: Date.now(), quote_atoms: String(Math.round(sui * 1e9)), quote_type: SUI, usd: (usd ?? sui * 3.2).toFixed(2), fees });
    return id;
  },
  tick({ symbol, capPct, cap, change, holders, holderSnapshot, progress, volume, recentVolume, marketOnly, tapeTrades }) {
    const coin = board.bySymbol(symbol);
    const s = board.stats.get(coin.n)!;
    if (cap !== undefined) s.cap = Math.round(cap);
    else s.cap = Math.max(1_000, Math.round(s.cap * (1 + (capPct ?? 1) / 100)));
    if (change !== undefined) s.change = Math.round(change * 100);
    else s.change += Math.round((capPct ?? 1) * 100);
    if (holders !== undefined) s.holders = holders;
    if (holderSnapshot === "unavailable") board.holdersUnavailable.add(coin.n);
    else if (holders !== undefined || holderSnapshot === "reinstalled") board.holdersUnavailable.delete(coin.n);
    if (progress !== undefined) s.progress = Math.round(progress * 100);
    if (volume !== undefined) s.vol = volume;
    checkpoint++;
    const frame = { ...board.statsFrame(coin.n, provenance(checkpoint)), volume_5m: recentVolume };
    if (marketOnly) receive({ ...frame, holders: undefined, volume_24h: undefined, volume_5m: undefined, windows: undefined });
    else if (holderSnapshot === "unavailable") receive({ ...frame, holders: null, holders_unavailable: true });
    else if (holderSnapshot === "reinstalled") receive({ ...frame, holders_since_checkpoint: checkpoint });
    else if (tapeTrades) receive({ ...frame, window_24h: { ...tapeTrades, trades: tapeTrades.buys + tapeTrades.sells } });
    else receive(frame);
    return { ...s };
  },
  addCoin({ lane, symbol, name, cap }) {
    // The fixture sale's ticker adds the presale coin with a pool (board.ts PRESALE).
    const coin = symbol.toUpperCase() === PRESALE.symbol
      ? board.add(lane, PRESALE.symbol, PRESALE.name, cap, { presaleId: PRESALE.presaleId, venue: PRESALE.venue })
      : board.add(lane, symbol.toUpperCase(), name ?? symbol, cap);
    lanesRevision++;
    lanesListener?.(lanesSnapshot());
    return coin;
  },
  checkedRead,
  board,
};

/** The board's ticker: Rho bought 37.5 SUI of STONE (graduating, second row), sent to each new socket. */
const tickerBuy = () => live.trade({ symbol: "STONE", side: "buy", sui: 37.5, usd: 120 });
let autoTicker = true;
setInterval(() => {
  if (board.freeze) return;
  checkpoint++;
  // Walking: a trade on one coin of each kind in turn; its stats move and its row pops.
  const pick = (lane: Lane) => board.lanes[lane][Math.floor(Math.random() * 4)]!;
  const traded = pick(LANES[checkpoint % 3]!);
  for (const [n, s] of board.stats) {
    if (n !== traded && Math.random() < 0.7) continue;
    s.cap = Math.max(1_000, Math.round(s.cap * (1 + (Math.random() - 0.48) * 0.01)));
    s.holders += Math.random() < 0.5 ? 1 : 0;
    s.vol += Math.round(Math.random() * 300);
    s.change += Math.round((Math.random() - 0.48) * 10);
    if (s.progress < 10_000) s.progress = Math.min(9_990, s.progress + Math.round(Math.random() * 4));
    receive(board.statsFrame(n, provenance(checkpoint)));
  }
  if (checkpoint % 3 === 0) live.trade({ symbol: board.coins.get(traded)!.symbol, side: Math.random() < 0.75 ? "buy" : "sell", sui: 1 + Math.round(Math.random() * 40), usd: 20 + Math.round(Math.random() * 400) });
}, 1_000);

let admissionOffsetMs = 0;
let homeHttpUnavailable = false;
const homeRank = new HomeRankFeed({ execute: async (args: string[]) =>
  args[1] === homeRankSnapshotKey("stub") ? rankWire : null,
}, "stub", 100);
const socket = createLiveSocket({
  host: "127.0.0.1", siteOrigin: ORIGIN, gatewaySecret: SECRET, namespace: "stub",
  ingress: ingressTrust({ BLAST_BACKEND_INGRESS_MODE: "direct" }),
  relay: {
    admits: relay.admits.bind(relay),
    fits: relay.fits.bind(relay),
    subscribe(request: Request, sink: HintSink, options: object) {
      const decoder = new TextDecoder();
      const encoder = new TextEncoder();
      return relay.subscribe(request, {
        ...sink,
        send(chunk: Uint8Array) {
          const wire = decoder.decode(chunk);
          if (laneMode === "stale" && wire.startsWith("event: home_lane\n") && !wire.includes('"part":')) return true;
          if (laneMode === "new-only" && wire.startsWith("event: home_lane\n") && !wire.includes('"lane":"new"')) return true;
          if (!wire.startsWith("event: hint\n") || !wire.includes('"type":"hello"')) return sink.send(chunk);
          if (laneMode === "full" || laneMode === "stale" || laneMode === "new-only") return sink.send(chunk);
          const basic = wire.replace(',"home_lane_metrics":true', "").replace(',"home_lane_holder_baseline":true', "").replace(',"home_lane_recent_volume":true', "").replace(',"home_lane_row_stats":true', "").replace(',"home_lane_trader_stats":true', "");
          return sink.send(encoder.encode(laneMode === "no-lanes" ? basic.replace(',"home_lanes":true', "") : basic));
        },
      }, options);
    },
  },
  homeLanes: true, homeRank, redis: { execute: async () => 1 },
  now: () => Date.now() + admissionOffsetMs,
});
// Each socket gets the ticker's buy once it has subscribed (the hint is fresh for a minute).
const websocket = { ...socket.websocket, open(ws: unknown) { socket.websocket.open?.(ws); if (autoTicker) setTimeout(tickerBuy, 1_500); } };

const sessions = new Set<string>([VIEWER.sessionToken]);
const routes: Route[] = [...socialRoutes(), ...accountRoutes, ...createRoutes, ...launchRoutes, ...readRoutes(), ...tradeRoutes(), ...coinPageRoutes(), ...coinMarketRoutes(), ...thesisRoutes(), ...pageRoutes];

function setLaneMode(next: StubLaneMode) {
  laneMode = next;
  lanesStaleness?.(next === "stale");
}

type ControlBody = {
  mode?: string;
  autoTicker?: boolean;
  laneMode?: StubLaneMode;
  homeHttpUnavailable?: boolean;
  empty?: boolean;
  splits?: Readonly<Record<string, { buys: number; sells: number; dexVolumeUsd?: string }>>;
  volumes?: Readonly<Record<string, NonNullable<Parameters<StubLive["tick"]>[0]["recentVolume"]>>>;
} & Record<string, unknown>;

function stubRank({ symbols, splits, volumes }: ControlBody): Response {
  if (!Array.isArray(symbols) || !symbols.every((symbol) => typeof symbol === "string")) {
    return json({ error: "rank needs symbols" }, 400);
  }
  const asOfMs = Date.now();
  const rows = symbols.map((symbol, index) => {
    const split = splits?.[symbol];
    const sides = split && { buys: split.buys, sells: split.sells };
    const volume = volumes?.[symbol];
    const trades = sides ? sides.buys + sides.sells : null;
    const coin = board.bySymbol(symbol);
    const row = appHomeCoinSchema.parse(board.row(coin.n, "24h"));
    return {
      key: row.presale_id ?? row.coin_type, coin_type: row.coin_type, symbol: row.symbol, name: row.name,
      icon_url: row.icon_url, lifecycle: row.lifecycle, venue: row.venue, score: symbols.length - index,
      volume_source: split?.dexVolumeUsd === undefined ? "activity" : "dex_volume",
      volume_usd: split?.dexVolumeUsd ?? row.volume_usd, volume_complete: true, volume_below_cent: false,
      activity_events: row.activity.events, participants: row.activity.participants,
      trade_scope: sides ? "cetus_bluefin" : null, trades, traders: trades === 0 ? 0 : null,
      ...(sides && { trade_sides: sides }),
      ...(volume && { volume_5m: { ...volume, market_checkpoint: checkpoint, as_of_ms: asOfMs } }),
    } as const;
  });
  rankWire = encodeHomeRankSnapshot({
    kind: "home_trending_24h", revision: ++rankRevision, clock_ms: Date.now(), market_checkpoint: checkpoint,
    presale_checkpoint: checkpoint, dex_clock_ms: splits ? Date.now() : null, total: rows.length, rows,
  });
  return json({ ok: true });
}

/** Another wallet's buy on a coin's curve, as the coin's own page hears it. */
function curveTrade(body: Record<string, unknown>) {
  const symbol = String(body.symbol), reserves = curveAfterBuy(board, symbol, BigInt(String(body.quoteAmount)));
  if (!reserves) return json({ moved: false }, 400);
  const now = Date.now(), { trade, summary } = nextCurveTrade(board.bySymbol(symbol), now, reserves), { cursor, checkpoint: at, pool_key } = trade;
  receive({ type: "trade", cursor, checkpoint: at, timestamp_ms: now, provenance: provenance(at, now), pool_key, trade, summary });
  return json({ moved: true });
}

/** Spec control: loopback HTTP, JSON in and out. */
async function control(request: Request, path: string): Promise<Response> {
  const body = request.method === "POST" ? (await request.json().catch(() => ({}))) as ControlBody : {} as ControlBody;
  switch (path) {
    case "state": return json({ mode: board.freeze ? "freeze" : "walk", autoTicker, checkpoint, coins: [...board.coins.values()].map((c) => ({ symbol: c.symbol, lane: c.lane, kind: c.kind, coinType: c.coinType, ...board.stats.get(c.n) })) });
    case "reset":
      // All browsers in the suite share loopback. Age the previous spec's one-minute socket budget.
      admissionOffsetMs += 60_000;
      board.reset();
      board.freeze = body.mode !== "walk";
      autoTicker = body.autoTicker ?? true;
      setLaneMode(body.laneMode ?? "full");
      homeHttpUnavailable = body.homeHttpUnavailable === true;
      rankWire = "";
      lanesRevision++;
      lanesListener?.(lanesSnapshot());
      ctx.log.length = 0;
      resetReads();
      resetLaunch();
      resetTrades();
      resetTheses();
      resetFullnode();
      setPortfolioEmpty(false);
      setBusyChart(null);
      forgetSentTrades();
      return json({ ok: true });
    case "mode":
      if (body.mode !== undefined) board.freeze = body.mode === "freeze";
      autoTicker = body.autoTicker ?? autoTicker;
      if (body.laneMode !== undefined) setLaneMode(body.laneMode);
      return json({ mode: board.freeze ? "freeze" : "walk" });
    case "trade": return json({ activity_id: live.trade(body as never) });
    case "pool-trade": {
      const { symbol, counted = true, ...input } = body as { symbol: string; side: string; trader: string; volume_usd: string; move?: number; counted?: boolean };
      const now = Date.now(), coin = board.bySymbol(symbol), trade = nextPoolTrade(coin, now, input), { cursor, checkpoint: at, pool_key } = trade;
      receive({ type: "trade", cursor, checkpoint: at, timestamp_ms: now, provenance: provenance(at, now), pool_key, trade });
      if (counted) receive({ ...sentTradesFrame(coin, { checkpoint: at, timestamp_ms: now, pool_key }), provenance: provenance(at, now) });
      return json({ ok: true });
    }
    case "curve-trade": return curveTrade(body);
    case "tick": return json(live.tick(body as never));
    case "rank": return stubRank(body);
    case "coin": { const coin = live.addCoin(body as never); return json({ symbol: coin.symbol, coinType: coin.coinType, lane: coin.lane }); }
    case "graduate": {
      // As the backend does it: the curve's own frame says it closed, and the next publication, seconds later, seats the coin in Graduated.
      const curve = poolOf(board.bySymbol(String(body.symbol)));
      const now = Date.now(), at = ++checkpoint;
      receive({ type: "lifecycle", cursor: `${at}:0:0:0`, checkpoint: at, timestamp_ms: now, provenance: provenance(at, now), pool_key: curve, lifecycle: "migrated" });
      await new Promise((resolve) => setTimeout(resolve, 2_000));
      board.graduate(String(body.symbol));
      checkpoint++;
      lanesRevision++;
      lanesListener?.(lanesSnapshot());
      return json({ ok: true });
    }
    case "boost": board.boosts.set(board.bySymbol(String(body.symbol)).n, Date.now() + Number(body.forMs)); return json({ ok: true });
    case "quiet": board.quiet.set(board.bySymbol(String(body.symbol)).n, body.coin as QuietCoin);
      lanesRevision++;
      lanesListener?.(lanesSnapshot());
      return json({ ok: true });
    case "advance-curve": {
      const moved = advanceCurve(board, String(body.symbol), BigInt(String(body.quoteAmount)));
      return json({ moved }, moved ? 200 : 400);
    }
    case "log": return json({ requests: ctx.log });
    case "trades": return json({ trades: tradeLog });
    case "fullnode": return json({ unanswered });
    case "busy-chart": setBusyChart(String(body.symbol)); return json({ ok: true });
    case "portfolio": setPortfolioEmpty(Boolean(body.empty)); setPortfolioDust(Boolean(body.dust)); return json({ empty: Boolean(body.empty) });
    default: return json({ error: "unknown control" }, 404);
  }
}

const ctx: StubContext = { live, sessions, origin: ORIGIN, log: [] };

Bun.serve({
  port: PORT, hostname: "127.0.0.1", websocket,
  async fetch(request: Request, server: { requestIP(r: Request): { address: string } | null }) {
    const url = new URL(request.url);
    if (url.pathname === "/v1/socket") return socket.upgrade(request, server, server.requestIP(request)?.address ?? null);
    if (url.pathname.startsWith("/__e2e/")) return control(request, url.pathname.slice("/__e2e/".length));
    if (url.pathname === "/api/app/home") {
      if (homeHttpUnavailable) return json({ error: { code: "service_unavailable" } }, 503);
      const dexSides = url.searchParams.get("dex_swaps") === "1" && url.searchParams.get("dex_sides") === "1";
      return json(checkedRead(url.searchParams.get("window") ?? "1h", url.searchParams.get("live_metrics") === "1", parseAppHomeFilters(url.searchParams), dexSides));
    }
    ctx.log.push(`${request.method} ${url.pathname}${url.search}`);
    if (ctx.log.length > 500) ctx.log.shift();
    if (url.pathname.startsWith("/sui.rpc.v2.")) return (await fullnode(request, url.pathname, live)) ?? json({ error: { code: "not_found" } }, 404);
    const hit = matchRoute(routes, request.method, url.pathname);
    if (hit) {
      try {
        return await hit.route.handle({ ...ctx, request, url, params: hit.params });
      } catch (error) {
        console.error("stub route failed", request.method, url.pathname, error);
        return json({ error: { code: "stub_failed", message: String(error) } }, 500);
      }
    }
    console.log("404", request.method, url.pathname);
    return json({ error: { code: "not_found" } }, 404);
  },
});
console.log(`e2e stub on ${PORT} (${board.freeze ? "freeze" : "walk"})`);
