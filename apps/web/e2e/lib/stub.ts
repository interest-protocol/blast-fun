/** The spec's handle on the loopback stub: its control routes under `/__e2e/` (see stub/server.ts). */
import type { Lane } from "../stub/board.ts";
import type { QuietCoin } from "../stub/home-read.ts";
import type { StubLaneMode, StubLive } from "../stub/route.ts";
import type { CoinStatsFrame } from "@blast/core/modules/launchpad-contract/market-stream.ts";

export const BASE_URL = process.env.E2E_BASE_URL ?? "http://localhost:3918";
export const STUB_URL = process.env.E2E_STUB_URL ?? "http://127.0.0.1:4518";

export type StubMode = "walk" | "freeze";
export type StubCoinState = { symbol: string; lane: Lane; kind: string; coinType: string; cap: number; change: number; holders: number; progress: number; vol: number };

async function call<T>(path: string, body?: unknown): Promise<T> {
  const response = await fetch(`${STUB_URL}/__e2e/${path}`, body === undefined ? {} : { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
  if (!response.ok) throw new Error(`stub ${path}: HTTP ${response.status} ${await response.text()}`);
  return response.json() as Promise<T>;
}

export const stub = {
  /** Back to the seed board (the board's first frame) in `mode` (default freeze); clears the request log and sessions. */
  reset: (mode: StubMode = "freeze", options: { autoTicker?: boolean; laneMode?: StubLaneMode; homeHttpUnavailable?: boolean } = {}) => call<{ ok: true }>("reset", { mode, ...options }),
  laneMode: (laneMode: StubLaneMode) => call<{ mode: StubMode }>("mode", { laneMode }),
  freeze: () => call<{ mode: StubMode }>("mode", { mode: "freeze" }),
  walk: () => call<{ mode: StubMode }>("mode", { mode: "walk" }),
  /** Whether each new socket gets the ticker's STONE buy 1.5 s after it opens (default on). */
  autoTicker: (on: boolean) => call<{ mode: StubMode }>("mode", { autoTicker: on }),
  /** Someone's trade: an activity hint (ticker line, the row's pop). Default actor is another trader. */
  emitTrade: (input: Parameters<StubLive["trade"]>[0]) => call<{ activity_id: string }>("trade", input),
  /** A trade on a coin's curve or in its pool, as its own page hears it, at `move` times the pool's price. `emitTrade` reaches Home and the ticker only. The server's own count follows it, unless `counted` is false. */
  emitPoolTrade: (input: { symbol: string; side: "buy" | "sell"; volume_usd: string; trader: string; move?: number; counted?: boolean }) => call<{ ok: true }>("pool-trade", input),
  /** Another wallet's buy of `quoteAmount` on the coin's curve, as the coin's own page hears it. The node never learns of it. */
  emitCurveTrade: (symbol: string, quoteAmount: bigint) => call<{ moved: boolean }>("curve-trade", { symbol, quoteAmount: String(quoteAmount) }),
  /** A coin_stats frame: market cap by `capPct` percent (default +1 %) or to `cap`; change, holders, progress, volume. */
  tick: (input: Parameters<StubLive["tick"]>[0]) => call<StubCoinState>("tick", input),
  rank: (symbols: readonly string[], splits?: Readonly<Record<string, { buys: number; sells: number; dexVolumeUsd?: string }>>,
    volumes?: Readonly<Record<string, NonNullable<CoinStatsFrame["volume_5m"]>>>) =>
    call<{ ok: true }>("rank", { symbols, splits, volumes }),
  /** A new coin at the top of a lane; the live lanes frame follows. */
  addCoin: (input: { lane: Lane; symbol: string; name?: string; cap?: number }) => call<{ symbol: string; coinType: string; lane: Lane }>("coin", input),
  /** A bonding coin fills its curve and moves to the top of Graduated; the live lanes frame follows. */
  graduate: (symbol: string) => call<{ ok: true }>("graduate", { symbol }),
  /** A paid boost: the next Home read carries the coin among its boosted ones. */
  boost: (symbol: string, forMs = 3_600_000) => call<{ ok: true }>("boost", { symbol, forMs }),
  /** Nobody traded the coin for a day: the next Home read carries its last trade, and the money left in its curve. */
  quiet: (symbol: string, coin: QuietCoin) => call<{ ok: true }>("quiet", { symbol, coin }),
  /** Change a launch's reserves with a purchase by another wallet on the stub chain. */
  advanceCurve: (symbol: string, quoteAmount: bigint) => call<{ moved: true }>("advance-curve", { symbol, quoteAmount: quoteAmount.toString() }),
  /** Two days of hourly candles with 120 trades by 25 wallets on a graduated coin's 1h chart, until the next reset. */
  busyChart: (symbol: string) => call<{ ok: true }>("busy-chart", { symbol }),
  state: () => call<{ mode: StubMode; autoTicker: boolean; checkpoint: number; coins: StubCoinState[] }>("state"),
  /** Backend requests the app made through its relay since the last reset ("GET /api/social/me", ...). */
  log: () => call<{ requests: string[] }>("log").then((r) => r.requests),
  /** The trade routes' calls since the last reset, oldest first: quote, create, sponsor (a withdrawal's gas), execute
   *  (signed bytes received), settle, transfer (a withdrawal recorded). */
  trades: () => call<{ trades: { kind: "quote" | "create" | "sponsor" | "execute" | "settle" | "transfer"; symbol: string | null; at: number }[] }>("trades").then((r) => r.trades),
  /** Sui node methods the app asked for that the stub's fullnode does not answer, since the last reset. */
  fullnodeUnanswered: () => call<{ unanswered: string[] }>("fullnode").then((r) => r.unanswered),
  /** The viewer's portfolio and wallet holdings empty (true) or the seed holdings (false; reset restores them). */
  portfolioEmpty: (empty: boolean) => call<{ empty: boolean }>("portfolio", { empty }),
  /** Three more holdings, each worth a few cents (reset takes them away). */
  portfolioDust: () => call<{ empty: boolean }>("portfolio", { dust: true }),
};
