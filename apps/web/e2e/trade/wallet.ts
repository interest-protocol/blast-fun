/** The wallet the Portfolio page's specs open: its coins, what they made, and its standing orders. */
import type { SocialPnl } from "@blast/core/modules/social/contracts/pnl.ts";
import type { DcaOrder, LimitOrder } from "../../src/components/launchpad/trade/orders/aftermath-orders.ts";
import { COINS, stub, VIEWER } from "../lib/home.ts";
import { PROFILE_PNL } from "../../test/fixtures/social/profile/pnl-fixtures.ts";
import type { Standing } from "../lib/orders.ts";

const SUI = "0x2::sui::SUI";
const HOUR = 3_600_000, DAY = 24 * HOUR;
const ONE = 1_000_000_000n;
const id = (n: number) => `0x${String(n).padStart(64, "d")}`;
const digest = "11111111111111111111111111111111";

/** A coin's price in SUI on the stub's board: a billion coins, and SUI at the stub's own price. */
async function prices() {
  const { coins } = await stub.state();
  return (symbol: string) => coins.find((coin) => coin.symbol === symbol)!.cap / 1e9 / 3.2;
}

const dca = (n: number, symbol: string, each: bigint, total: number, done: number, everyMs: number, price: number, extra: Partial<DcaOrder["overview"]> = {}): DcaOrder => {
  const now = Date.now(), created = { timestamp: now - (done + 1) * everyMs, txnDigest: digest };
  const got = BigInt(Math.round(Number(each) / (price * 0.9)));
  return {
    objectId: id(n), failed: [],
    trades: Array.from({ length: done }, (_, i) => ({ allocatedCoin: { coin: SUI, amount: each }, buyCoin: { coin: COINS[symbol]!.coinType, amount: got }, txnDigest: digest, txnTimestamp: created.timestamp + (i + 1) * everyMs })),
    overview: {
      created, allocatedCoin: { coin: SUI, amount: each * BigInt(total) }, buyCoin: { coin: COINS[symbol]!.coinType, amount: got * BigInt(done) }, totalSpent: each * BigInt(done),
      intervalMs: everyMs, totalTrades: total, tradesRemaining: total - done, nextTrade: { timestamp: now + everyMs / 3 }, ...extra,
    },
  };
};

/** `at`: the target against the price of now. */
const limit = (n: number, symbol: string, side: "buy" | "sell", sui: number, at: number, leftMs: number, price: number): LimitOrder => {
  const [quote, asset] = [BigInt(sui) * ONE, BigInt(Math.round(sui / (price * at))) * ONE];
  const coin = COINS[symbol]!.coinType;
  const [sold, asked] = side === "buy" ? [{ coin: SUI, amount: quote }, { coin, amount: asset }] : [{ coin, amount: asset }, { coin: SUI, amount: quote }];
  return { objectId: id(100 + n), allocatedCoin: sold, buyCoin: asked, currentAmountSold: 0n, currentAmountBought: 0n, created: { timestamp: Date.now() - DAY, txnDigest: digest }, expiryTimestamp: Date.now() + leftMs, status: "Active" };
};

/** The stub charts every pool at one price. The coins this spec opens stand at it on the board too. */
const CHARTED = 53_120_000;

export async function full(): Promise<Standing> {
  for (const symbol of ["AUG", "NIGHT", "SUN", "ZEST"]) await stub.tick({ symbol, cap: CHARTED });
  const priceOf = await prices();
  const [a, b] = ["VELA", "CEDAR"];
  return {
    dca: [
      dca(1, "AUG", 10n * ONE, 20, 12, HOUR, priceOf("AUG")),
      dca(2, "NIGHT", 50n * ONE, 24, 9, 3 * HOUR, priceOf("NIGHT")),
      dca(3, "ZEST", 30n * ONE, 12, 4, 4 * HOUR, priceOf("ZEST"), { strategy: { minPrice: BigInt(Math.round(Number(30n * ONE) / (priceOf("ZEST") * 0.7))), maxPrice: 0n } }),
      dca(4, a, 25n * ONE, 10, 0, 7 * DAY, priceOf(a)),
    ],
    limit: [
      limit(1, "AUG", "buy", 200, 0.985, 4 * DAY, priceOf("AUG")), limit(2, "SUN", "buy", 250, 0.88, 3 * HOUR, priceOf("SUN")),
      limit(3, "SNOW", "sell", 150, 1.3, 6 * DAY, priceOf("SNOW")), limit(4, "AUG", "sell", 400, 2.4, 30 * DAY, priceOf("AUG")),
      limit(5, a, "buy", 300, 0.8, 13 * DAY, priceOf(a)), limit(6, b, "buy", 500, 0.72, 2 * DAY, priceOf(b)), limit(7, b, "sell", 90, 1.9, 900 * DAY, priceOf(b)),
    ],
  };
}

/** Whole coins the stub's wallet holds. */
const HELD = { AUG: 300_000, SNOW: 500_000, MOON: 2_000_000 } as const;

/** What each held coin made, sold and held: one up, one down, one even. */
export const RECORD: SocialPnl & { wallet: string } = {
  ...PROFILE_PNL, wallet: VIEWER.address,
  assets: ([["AUG", "13300.00", "0.00", "2636.00"], ["SNOW", "20.00", "4.00", "6.05"], ["MOON", "12.00", "0.00", "6.80"]] as const).map(([symbol, basis_usd, realized_usd, unrealized_usd]) => ({
    ...PROFILE_PNL.assets[0]!, coin_type: COINS[symbol]!.coinType, symbol, icon_url: null, tracked_balance: `${HELD[symbol]}000000000`, basis_usd, invested_usd: basis_usd, realized_usd, unrealized_usd, total_usd: (Number(realized_usd) + Number(unrealized_usd)).toFixed(2),
  })),
};

export const picture = (name: string) => process.env.E2E_ARTIFACTS && { path: `${process.env.E2E_ARTIFACTS}/${name}.png` };
