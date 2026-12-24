import type { SocialPortfolio } from "@blast/core/modules/social/contracts/portfolio.ts";

/** A wallet's summary: 12 SUI, 40 USDC and $24 of coins, in step with the chain. The coins moved 20% today, the whole wallet 5.26%. */
export const READY_PORTFOLIO: SocialPortfolio = {
  wallet_sync: { status: "ready", checkpoint: "10", as_of_ms: 100 },
  balances: { sui: { atoms: "12000000000", usd: "36.00" }, usdc: { atoms: "40000000", usd: "40.00" } },
  coin_summary: { value_usd: "24.00", has_priced_holdings: true, known_value_usd: "24.00", today: { usd: 4, pct: 20 }, move_24h: { usd: 5, pct: 5.26 } },
  positions: [], commitments: { committed_usd: "0.00", claimable_usd: "0.00" }, coins: [], vesting: { has_schedule: false, href: null },
  totals: { people: 0, volume_usd: "0.00" }, trend: { days: 30, points: [], change_bps: null }, prices_as_of_ms: 100, unavailable: [],
};
