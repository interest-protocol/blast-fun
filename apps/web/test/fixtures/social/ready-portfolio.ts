import type { SocialPortfolio } from "@blast/core/modules/social/contracts/portfolio.ts";

/** A wallet's summary with 12 SUI and 40 USDC, its holdings in step with the chain. */
export const READY_PORTFOLIO: SocialPortfolio = {
  wallet_sync: { status: "ready", checkpoint: "10", as_of_ms: 100 },
  balances: { sui: { atoms: "12000000000", usd: "36.00" }, usdc: { atoms: "40000000", usd: "40.00" } },
  coin_summary: { value_usd: "0.00", has_priced_holdings: false, known_value_usd: "0.00", today: null, move_24h: null },
  positions: [], commitments: { committed_usd: "0.00", claimable_usd: "0.00" }, coins: [], vesting: { has_schedule: false, href: null },
  totals: { people: 0, volume_usd: "0.00" }, trend: { days: 30, points: [], change_bps: null }, prices_as_of_ms: 100, unavailable: [],
};
