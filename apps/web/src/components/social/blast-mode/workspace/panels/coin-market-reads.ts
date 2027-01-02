import { homeHoldersPageReadSchema, homeMarketReadSchema } from "@blast/core/web/contracts/home-read-schemas.ts";
import { homeChartTradesPageSchema } from "@blast/core/web/contracts/home-schemas.ts";
import { WorkspaceDataUnavailable } from "../live-read";
import {
  socialHomeChartTradesPath,
  socialHomeHoldersPath,
  socialHomeMarketPath,
  HOME_CHART_TRADES_SPAN_MS,
  HOME_HOLDERS_DEFAULT,
  type HomeChartTradesPage,
  type HomeCoinMarket,
  type HomeHoldersPage,
} from "@blast/core/web/contracts/coin-market.ts";
import { queryOptions, replaceEqualDeep } from "@tanstack/react-query";
import { PUBLIC_STALE_MS, unwrapApiResult } from "#web/lib/query/client.ts";
import { newestAnswer } from "#web/lib/newest-answer.ts";
import { queryKeys } from "#web/lib/query/keys.ts";
import { marketRetryDelay, readMarketWithCooldown } from "#web/components/social/coin-home/market-refresh.ts";
import { publicJson, publicReadSignal } from "#web/components/social/public-json.ts";
import { callSocialApi, type SocialResponseBody } from "#web/components/social/social-api.ts";
import type { AccessTokenSource } from "#web/components/social/social-fetch.ts";

/**
 * The coin market reads served since interest-protocol/blast-v2#534 (redesign
 * data gaps): one coin's windows and buy/sell pressure (the Flow card), its
 * holders with their cost basis (the Holders table) and the chart's "My
 * trades" and "Big trades" overlays. Public reads without credentials, the
 * viewer's own trades under the account's session.
 */
function readMarketJson<Body>(path: string, what: string, contract: SocialResponseBody<Body>, signal: AbortSignal): Promise<Body> {
  return publicJson(path, what, contract, {
    signal: publicReadSignal(signal),
    notFound: () => new WorkspaceDataUnavailable("Market coverage is unavailable for this asset."),
    invalidResponse: () => new Error(`${what} returned an unreadable response.`),
  });
}

export function fetchCoinMarket(coinType: string, signal: AbortSignal): Promise<HomeCoinMarket> {
  return readMarketJson<HomeCoinMarket>(socialHomeMarketPath(coinType, false, true), "The coin's market", homeMarketReadSchema, signal);
}

/** A graduated sale's market as its page keeps it. The press on its row starts this read. A busy server's own wait is kept, as the coin's row keeps it. */
export const coinMarketQuery = (coinType: string) => queryOptions({
  queryKey: [...queryKeys.home.all, "market", coinType],
  queryFn: ({ client, queryKey, signal }) =>
    readMarketWithCooldown(client.getQueryCache().find({ queryKey, exact: true }), () => fetchCoinMarket(coinType, signal)),
  // An older answer that comes late changes nothing, but it does say how far behind the server is.
  structuralSharing: (old, next) => {
    const [held, came] = [old as HomeCoinMarket | undefined, next as HomeCoinMarket];
    const newest = newestAnswer(held, came, ({ as_of }) => as_of.checkpoint);
    return replaceEqualDeep(old, newest === held && held ? { ...held, as_of: { ...held.as_of, lag_ms: came.as_of.lag_ms } } : came);
  },
  staleTime: PUBLIC_STALE_MS,
  retryDelay: marketRetryDelay,
});

/**
 * One coin's largest holders with their cost basis.
 *
 * `why` asks for the three fields that answer the thesis the row already carries: which post it was
 * written on, when, and its rockets. Opt-in because the holder object is strict, so a tab loaded
 * before those fields existed would refuse the whole page over a key it does not know -- a caller
 * that does not ask gets no keys at all, not nulls.
 */
export function fetchCoinHolders(coinType: string, signal: AbortSignal, options: Readonly<{ limit?: number; afterRank?: number; why?: boolean; insights?: boolean; averageBuy?: boolean; holderWallet?: boolean; allTraders?: boolean; buys?: boolean }> = {}): Promise<HomeHoldersPage> {
  const { limit = HOME_HOLDERS_DEFAULT, ...asked } = options;
  const path = socialHomeHoldersPath(coinType, limit, asked);
  return readMarketJson<HomeHoldersPage>(path, "The holders", homeHoldersPageReadSchema, signal);
}

/** The chart's big trades (at least $1,000) in `(fromMs, toMs]`. */
export function fetchBigChartTrades(coinType: string, fromMs: number, toMs: number, signal: AbortSignal): Promise<HomeChartTradesPage> {
  return readMarketJson<HomeChartTradesPage>(socialHomeChartTradesPath(coinType, fromMs, toMs), "Big trades", homeChartTradesPageSchema, signal);
}

/** One public page on demand. Round the end up so tabs share the same CDN key. */
export async function fetchCreatorChartTrades(coinType: string, signal: AbortSignal, now = Date.now()): Promise<HomeChartTradesPage> {
  const to = Math.ceil(now / 30_000) * 30_000;
  const from = to - HOME_CHART_TRADES_SPAN_MS;
  const path = socialHomeChartTradesPath(coinType, from, to, "creator") + "&signals=1";
  const page = await readMarketJson<HomeChartTradesPage>(path, "Creator trades", homeChartTradesPageSchema, signal);
  // Older backends ignore creator=1 and return the big trades. Never attribute those to the launcher.
  if (page.min_usd !== null || page.coin_type !== coinType || page.from_ms !== from || page.to_ms > to ||
      page.signals?.some(event => event.timestamp_ms <= from || event.timestamp_ms > page.to_ms) ||
      page.trades.some(trade => trade.timestamp_ms <= from || trade.timestamp_ms > page.to_ms)) {
    throw new WorkspaceDataUnavailable("Creator trades are unavailable.");
  }
  return page;
}

/** The signed-in viewer's own trades of the coin in `(fromMs, toMs]`, from every linked wallet. */
export async function fetchMyChartTrades(getAccessToken: AccessTokenSource, coinType: string, fromMs: number, toMs: number, signal: AbortSignal): Promise<HomeChartTradesPage> {
  // A refusal (a listed coin has no such read) keeps its status, so it is not retried at once.
  return unwrapApiResult(await callSocialApi(
    { getAccessToken, signal },
    socialHomeChartTradesPath(coinType, fromMs, toMs, "mine"),
    { method: "GET" },
    homeChartTradesPageSchema,
  ));
}
