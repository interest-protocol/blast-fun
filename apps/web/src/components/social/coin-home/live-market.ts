import type { HomeCoin } from "@blast/core/web/contracts/home.ts";
import type { DisplayPrice } from "@blast/core/modules/launchpad-contract/market-stream.ts";
import { changeBps } from "@blast/core/modules/social/prices/change.ts";
import { fdvOf } from "@blast/core/modules/social/prices/valuation.ts";

/** Revalue the public snapshot with its own supply and window inputs on each newer USD observation. */
export function coinAtPrice(coin: HomeCoin, price: DisplayPrice | null | undefined): HomeCoin {
  if (price === null && coin.lifecycle === "migrated") return {
    ...coin, price_usd: null, price_as_of_ms: null, fdv_usd: null, change_24h_bps: null,
    ...(coin.mobile_market && { mobile_market: { market_cap_usd: null, change_1h_bps: null } }),
  };
  if (!price || (price.fresh_until_ms === undefined && price.as_of_ms < (coin.price_as_of_ms ?? 0))) return coin;
  // A sale that has not settled shows its round, never a price (the server sends none).
  if ((coin.presale_id !== null && coin.lifecycle !== "migrated") || coin.curve?.lifecycle === "opening_round") return coin;
  const inputs = coin.live_inputs;
  const usd = price.usd_price;
  const hourIsCurrent = inputs && price.as_of_ms < inputs.baselines_until_ms;
  const dayIsCurrent = inputs && price.as_of_ms < (inputs.open_24h_until_ms ?? inputs.baselines_until_ms);
  return {
    ...coin,
    price_usd: usd,
    price_as_of_ms: price.as_of_ms,
    ...(inputs && {
      fdv_usd: fdvOf(usd, inputs.total_supply, coin.decimals),
      change_24h_bps: dayIsCurrent ? changeBps(usd, inputs.open_24h_usd) : coin.change_24h_bps,
      ...(coin.mobile_market && {
        mobile_market: {
          market_cap_usd: fdvOf(usd, inputs.circulating_supply, coin.decimals),
          change_1h_bps: hourIsCurrent ? changeBps(usd, inputs.open_1h_usd) : coin.mobile_market.change_1h_bps,
        },
      }),
    }),
  };
}
