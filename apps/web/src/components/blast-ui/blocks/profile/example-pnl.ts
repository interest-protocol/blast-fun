import type { SocialPnl } from "@blast/core/web/contracts/pnl.ts";

export const pnl: SocialPnl = {
  scope: "indexed_sale_coins", period: "since_launch", history_complete: true,
  wallet_sync: { status: "ready", checkpoint: "10", as_of_ms: 1789448400000 },
  totals: { realized_usd: "-30.00", unrealized_usd: "12.00", total_usd: "-18.00" },
  assets: [
    { presale_id: "0x" + "a".repeat(64), coin_type: "0xa::coin::KITE", symbol: "KITE", icon_url: null, tracked_balance: "1000000", basis_usd: "40.00", invested_usd: "40.00", realized_usd: "0.00", unrealized_usd: "12.00", total_usd: "12.00" },
    { presale_id: "0x" + "b".repeat(64), coin_type: "0xb::coin::NOVA", symbol: "NOVA", icon_url: null, tracked_balance: "0", basis_usd: "0.00", invested_usd: "60.00", realized_usd: "-30.00", unrealized_usd: "0.00", total_usd: "-30.00" },
  ],
};
