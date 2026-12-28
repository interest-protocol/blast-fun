import { USDC_COIN_TYPE, SUI_COIN_TYPE } from "@blast/core/lib/sui/coin-types.ts";
import { DEFAULT_TRADE_PROVIDERS, findCetusRoute } from "@blast/core/modules/social/trades/cetus-route.ts";
import type { TradePackages } from "@blast/core/modules/social/trades/trade-packages.ts";

/** Two requests to Cetus each time, from the one worker that holds the lease. */
export const TRADE_PACKAGES_EVERY_MS = 5 * 60 * 1_000;
const ONE_SUI = 1_000_000_000n;

/** The packages routes name and trades don't accept; none when all are accepted, undefined when nothing was learned. */
export type UnlistedTradePackages = (nowMs: number) => Promise<readonly string[] | undefined>;

/** Asks each venue for a SUI to USDC route, so an upgrade is seen before a trader meets it. */
export function watchTradePackages({ packages, fetcher }: Readonly<{ packages: TradePackages; fetcher?: typeof fetch }>): UnlistedTradePackages {
  let askedMs = Number.NEGATIVE_INFINITY;
  return async (nowMs) => {
    if (nowMs - askedMs < TRADE_PACKAGES_EVERY_MS) return undefined;
    askedMs = nowMs;
    const answers = await Promise.all(DEFAULT_TRADE_PROVIDERS.map((provider) => findCetusRoute({
      request: { from: SUI_COIN_TYPE, target: USDC_COIN_TYPE, amount: ONE_SUI, byAmountIn: true }, providers: [provider], packages, fee: null, fetch: fetcher,
    })));
    const unlisted = answers.flatMap((answer) => answer.status === "unavailable" && answer.unlisted ? answer.unlisted.split(",") : []);
    if (unlisted.length > 0) return [...new Set(unlisted)];
    return answers.every(({ status }) => status === "route") ? [] : undefined;
  };
}
