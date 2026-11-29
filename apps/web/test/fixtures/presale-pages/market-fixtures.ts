import type { HomeCoinMarket } from "@blast/core/modules/social/contracts/coin-market.ts";
import type {
  HomeCoin,
  HomeHolder,
} from "@blast/core/modules/social/contracts/home.ts";
import { FIXTURE_NOW, fixtureDetail } from "../../../../../packages/core/test/fixtures/presale-pages/presale-fixtures.ts";

export function fixtureMarket(holders = 100): HomeCoin {
  const sale = fixtureDetail("kstl").presale;
  const rows: HomeHolder[] = Array.from({ length: holders }, (_, index) => ({
    actor:
      index % 2 === 0
        ? {
            type: "account",
            callsign: `holder${index + 1}`,
            display_name: `Holder ${index + 1}`,
            avatar_url: null,
            x_handle: null,
            verified: false,
            path: `/@holder${index + 1}`,
          }
        : {
            type: "address",
            address: `0x${(index + 1).toString(16).padStart(64, "0")}`,
            short: `0x0000…${(index + 1).toString(16).padStart(4, "0")}`,
          },
    balance: (BigInt(holders - index) * 1_000_000_000n).toString(),
    share_bps: holders - index,
  }));
  return {
    presale_id: sale.presale_id,
    coin_type: sale.sale_token,
    symbol: sale.symbol,
    name: sale.name,
    icon_url: null,
    decimals: 9,
    lifecycle: "migrated",
    venue: "bluefin",
    tradable: true,
    opened_ms: FIXTURE_NOW - 172_800_000,
    launched_ms: FIXTURE_NOW - 86_400_000,
    launch_id: null,
    quote: {
      type: sale.quote_type,
      symbol: sale.quote_symbol,
      decimals: sale.quote_decimals,
    },
    sale: null,
    price_usd: null,
    price_as_of_ms: null,
    change_24h_bps: null,
    holders: holders + 2,
    holders_as_of_ms: FIXTURE_NOW,
    fdv_usd: null,
    spark: [],
    activity: {
      scope: "pool",
      window: "24h",
      from_ms: FIXTURE_NOW - 86_400_000,
      to_ms: FIXTURE_NOW,
      participants: 0,
      events: 0,
      buyers: 0,
      sellers: 0,
      backers: 0,
      claimers: 0,
      bought: [],
      sold: [],
      committed: [],
      latest_ms: null,
      preview: [],
    },
    discussion: { posts: 0 },
    top_holders: { holders: rows, share_bps: null },
    rank: { score: 0, why: "No recent activity" },
  };
}

/** The coin market read (`GET /api/social/home/market`, #534) with a FDV and a day's move. */
export function fixtureCoinMarket(overrides: Partial<HomeCoinMarket> = {}): HomeCoinMarket {
  const coin = fixtureMarket();
  const window = (change_usd: string | null, change_bps: number | null) => ({
    from_ms: FIXTURE_NOW - 86_400_000, to_ms: FIXTURE_NOW, open_usd: "0.399", open_as_of_ms: FIXTURE_NOW - 86_400_000, change_bps, change_usd,
    buys: 0, sells: 0, bought_atoms: "0", sold_atoms: "0", bought_usd: null, sold_usd: null, unpriced_buys: 0, unpriced_sells: 0, buyers: 0, sellers: 0,
  });
  return {
    coin_type: coin.coin_type, presale_id: coin.presale_id, decimals: 9, quote: coin.quote, clock_ms: FIXTURE_NOW, price_usd: "0.4127", price_as_of_ms: FIXTURE_NOW,
    windows: { "5m": window(null, null), "1h": window(null, null), "4h": window(null, null), "24h": window("0.0137", 342) },
    supply: { total: "1000000000000000000", escrowed: "0", circulating: "1000000000000000000" }, fdv_usd: "412700000.00", market_cap_usd: "4180000.00",
    pool: null, liquidity_usd: null,
    as_of: { checkpoint: 1, timestamp_ms: FIXTURE_NOW, lag_ms: 0 },
    ...overrides,
  };
}
