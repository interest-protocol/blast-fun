/** The stub's route table: backend paths with `:param` segments, each answered from loopback data. */
import type { BoardCoin, Lane } from "./board.ts";
import { ALTERNATE_TOKEN } from "./header-account.ts";
import type { Board, Stats } from "./home-read.ts";
import type { CoinStatsFrame } from "@blast/core/modules/launchpad-contract/market-stream.ts";

export type StubLaneMode = "full" | "legacy" | "stale" | "new-only" | "no-lanes";

export type StubLive = {
  /** An activity hint (ticker line, row pop): someone's buy or sell of a board coin. Answers the activity id. */
  trade(input: { symbol: string; side?: "buy" | "sell"; sui?: number; usd?: number; actor?: string; activityId?: string; fees?: { quote: string; meme: string } }): string;
  /** A coin_stats frame: price, market cap, change, holders or progress move. */
  tick(input: { symbol: string; capPct?: number; cap?: number; change?: number; holders?: number; holderSnapshot?: "unavailable" | "reinstalled"; progress?: number; volume?: number; recentVolume?: CoinStatsFrame["volume_5m"]; marketOnly?: boolean; tapeTrades?: { buys: number; sells: number } }): Stats;
  /** A new coin at the top of a lane; the lanes' membership frame follows. */
  addCoin(input: { lane: Lane; symbol: string; name?: string; cap?: number }): BoardCoin;
  checkedRead(window: string): ReturnType<Board["read"]>;
  board: Board;
};

export type StubContext = {
  live: StubLive;
  /** Wallet session tokens the stub accepts (the viewer's fixed one, plus any sign-in issued). */
  sessions: Set<string>;
  origin: string;
  /** Recent backend requests (method, path), for specs that assert what the app asked for. */
  log: string[];
};

export type RouteRequest = StubContext & { request: Request; url: URL; params: Record<string, string> };
export type Route = { method: string; path: string; handle(request: RouteRequest): Response | Promise<Response> };

export const json = (body: unknown, status = 200, headers: Record<string, string> = {}) =>
  Response.json(body, { status, headers: { "cache-control": "private, no-store", ...headers } });

const compiled = new Map<string, RegExp>();
function pattern(path: string): RegExp {
  let re = compiled.get(path);
  if (!re) {
    re = new RegExp(`^${path.replace(/[.*+?^${}()|[\]\\]/g, "\\$&").replace(/:(\w+)/g, "(?<$1>[^/]+)")}$`);
    compiled.set(path, re);
  }
  return re;
}

/** First route whose method and path match; HEAD answers as GET. */
export function matchRoute(routes: readonly Route[], method: string, pathname: string): { route: Route; params: Record<string, string> } | null {
  const wanted = method === "HEAD" ? "GET" : method;
  for (const route of routes) {
    if (route.method !== wanted) continue;
    const match = pattern(route.path).exec(pathname);
    if (match) return { route, params: Object.fromEntries(Object.entries(match.groups ?? {}).map(([k, v]) => [k, decodeURIComponent(v)])) };
  }
  return null;
}

/** The request's session: the wallet token (the `__Host-blast_wallet` cookie) if the stub issued it, else the header specs' second account. */
export function sessionOf(request: RouteRequest): string | null {
  const cookie = request.request.headers.get("cookie") ?? "";
  for (const part of cookie.split(";")) {
    const [name, ...rest] = part.trim().split("=");
    if (name === "__Host-blast_wallet") {
      const token = rest.join("=");
      return request.sessions.has(token) ? token : null;
    }
  }
  const second = process.env.E2E_HEADER_SIGN_IN === "1" && request.request.headers.get("authorization") === `Bearer ${ALTERNATE_TOKEN}`;
  return second ? ALTERNATE_TOKEN : null;
}

export const unauthorized = () => json({ error: { code: "unauthorized", message: "Sign in to continue." } }, 401);
