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

const coin = (byte: string, symbol: string, total: string, invested: string, held = false): SocialPnl["assets"][number] => ({
  presale_id: "0x" + byte.repeat(32), coin_type: "0x" + byte.repeat(32) + "::coin::" + symbol, symbol, icon_url: null,
  tracked_balance: held ? "1000000" : "0", basis_usd: held ? invested : "0.00", invested_usd: invested,
  realized_usd: held ? "0.00" : total, unrealized_usd: held ? total : "0.00", total_usd: total,
});

/** A trader with a long record: the widest figures and a name that must be cut. */
export const large: SocialPnl = {
  ...pnl,
  totals: { realized_usd: "1840213.55", unrealized_usd: "-96210.10", total_usd: "1744003.45" },
  assets: [
    coin("1a", "WHALE", "1122380.55", "90100.00"), coin("2b", "SWARMNETWORK", "640210.02", "81000.00"),
    coin("3c", "KITE", "77622.98", "4000.00"), coin("4d", "NOVA", "-96210.10", "120000.00", true),
  ],
};
