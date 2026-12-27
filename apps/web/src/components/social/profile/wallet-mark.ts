import type { PnlAsset, SocialPnl } from "@blast/core/web/contracts/pnl.ts";
import type { PortfolioCoin } from "@blast/core/web/contracts/portfolio.ts";
import { boughtAtoms, boughtUsd } from "#web/lib/bought-part.ts";

/** Dollars with two decimals, in whole cents, and back: a gain is worked out in these, as the server does. */
export function cents(value: string) {
  return BigInt(value.replace(".", ""));
}

export function dollars(value: bigint) {
  const magnitude = (value < 0n ? -value : value).toString().padStart(3, "0");
  return (value < 0n ? "-" : "") + magnitude.slice(0, -2) + "." + magnitude.slice(-2);
}

/** Prices can move between confirmed reads. Only revalue identical, fully costed lots. */
function mark(asset: PnlAsset, coin: PortfolioCoin | undefined): PnlAsset {
  if (!coin || boughtAtoms(coin).toString() !== asset.tracked_balance || !coin.basis_complete || coin.basis_usd !== asset.basis_usd) return asset;
  if (asset.tracked_balance === "0" || asset.basis_usd === null || asset.unrealized_usd === null) return asset;
  const value = boughtUsd(coin);
  if (value === null || !/^[0-9]+\.[0-9]{2}$/.test(value)) return asset;
  const gain = cents(value) - cents(asset.basis_usd);
  if (gain === cents(asset.unrealized_usd)) return asset;
  const total = asset.realized_usd === null || asset.total_usd === null ? null : dollars(gain + cents(asset.realized_usd));
  return { ...asset, unrealized_usd: dollars(gain), total_usd: total };
}

/** Apply only the change in unrealized PnL. Never reconstruct a missing server total. */
export function markWallet(pnl: SocialPnl, coins: readonly PortfolioCoin[] | null): SocialPnl {
  if (!coins?.length || !pnl.history_complete || pnl.wallet_sync.status !== "ready") return pnl;
  const held = new Map(coins.map((coin) => [coin.coin_type, coin]));
  let change = 0n;
  const assets = pnl.assets.map((asset) => {
    const next = mark(asset, held.get(asset.coin_type));
    if (asset.unrealized_usd !== null && next.unrealized_usd !== null) change += cents(next.unrealized_usd) - cents(asset.unrealized_usd);
    return next;
  });
  const update = (value: string | null) => value === null ? null : dollars(cents(value) + change);
  return { ...pnl, assets, totals: {
    realized_usd: pnl.totals.realized_usd,
    unrealized_usd: update(pnl.totals.unrealized_usd),
    total_usd: update(pnl.totals.total_usd),
  } };
}
