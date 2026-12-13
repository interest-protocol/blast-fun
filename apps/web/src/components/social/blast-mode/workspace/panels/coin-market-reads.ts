import { homeMarketReadSchema } from "@blast/core/web/contracts/home-read-schemas.ts";
import { homeHoldersPageSchema, homeChartTradesPageSchema } from "@blast/core/web/contracts/home-schemas.ts";
import { WorkspaceDataUnavailable } from "../live-read";
import {
  socialHomeChartTradesPath,
  socialHomeHoldersPath,
  socialHomeMarketPath,
  HOME_HOLDERS_DEFAULT,
  type HomeChartTradesPage,
  type HomeCoinMarket,
  type HomeHoldersPage,
} from "@blast/core/web/contracts/coin-market.ts";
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
  return readMarketJson<HomeCoinMarket>(socialHomeMarketPath(coinType), "The coin's market", homeMarketReadSchema, signal);
}

/**
 * One coin's largest holders with their cost basis.
 *
 * `why` asks for the three fields that answer the thesis the row already carries: which post it was
 * written on, when, and its rockets. Opt-in because the holder object is strict, so a tab loaded
 * before those fields existed would refuse the whole page over a key it does not know -- a caller
 * that does not ask gets no keys at all, not nulls.
 *
 * The third argument is `exits`, which this caller never wants. `main` carries a different shape of
 * `socialHomeHoldersPath` whose third argument is an options object, so a positional `true` there
 * means something else entirely with no type error. Named options here, positional only at the call.
 */
export function fetchCoinHolders(coinType: string, signal: AbortSignal, options: Readonly<{ limit?: number; why?: boolean }> = {}): Promise<HomeHoldersPage> {
  const path = socialHomeHoldersPath(coinType, options.limit ?? HOME_HOLDERS_DEFAULT, false, options.why === true);
  return readMarketJson<HomeHoldersPage>(path, "The holders", homeHoldersPageSchema, signal);
}

/** The chart's big trades (at least $1,000) in `(fromMs, toMs]`. */
export function fetchBigChartTrades(coinType: string, fromMs: number, toMs: number, signal: AbortSignal): Promise<HomeChartTradesPage> {
  return readMarketJson<HomeChartTradesPage>(socialHomeChartTradesPath(coinType, fromMs, toMs), "Big trades", homeChartTradesPageSchema, signal);
}

/** The signed-in viewer's own trades of the coin in `(fromMs, toMs]`, from every linked wallet. */
export async function fetchMyChartTrades(getAccessToken: AccessTokenSource, coinType: string, fromMs: number, toMs: number, signal: AbortSignal): Promise<HomeChartTradesPage> {
  const result = await callSocialApi(
    { getAccessToken, signal },
    socialHomeChartTradesPath(coinType, fromMs, toMs, "mine"),
    { method: "GET" },
    homeChartTradesPageSchema,
  );
  if (result.status !== "ok") throw new Error("Your trades could not load.");
  return result.body;
}
