import { coinPagePath } from "@blast/core/modules/launchpad-coin/page-key.ts";
import { presalePath } from "@blast/core/modules/social/items/do-the-same.ts";
import { groupDigits } from "@blast/core/web/exact-amount.ts";
import type { PnlAsset, PnlFigures, SocialPnl } from "@blast/core/web/contracts/pnl.ts";
import type { PortfolioCoin } from "@blast/core/web/contracts/portfolio.ts";
import { boughtAtoms } from "#web/lib/bought-part.ts";
import type { Position } from "./PositionList.tsx";
import { canCreatePnlCard, rowFigure } from "./pnl-model.ts";

type Trade = NonNullable<PnlAsset["open_trade"]>;
export type TradeResult = Readonly<{
  key: string;
  asset: PnlAsset;
  figures: PnlFigures;
  period: "Open trade" | "Last closed trade" | "Since launch";
  returnText: string | null;
}>;

function signedAmount(n: bigint) {
  const magnitude = (n < 0n ? -n : n).toString().padStart(3, "0");
  return (n < 0n ? "-" : "") + magnitude.slice(0, -2) + "." + magnitude.slice(-2);
}

/** Ratio of displayed cents. Zero or sub-cent cost cannot support a percentage. */
/** A long percent is read at a glance, so it drops its decimals: "+591%". Under 100% they still matter. */
export function tradeReturn(gain: bigint, invested: bigint) {
  if (invested <= 0n) return null;
  const magnitude = gain < 0n ? -gain : gain;
  const points = (magnitude * 10_000n + invested / 2n) / invested;
  const sign = gain < 0n ? "−" : gain > 0n ? "+" : "";
  if (magnitude > 0n && points === 0n) return sign + "<0.01%";
  if (points >= 10_000n) return sign + groupDigits(((points + 50n) / 100n).toString()) + "%";
  return sign + signedAmount(points).replace(/\.00$/, "") + "%";
}

/** Trading ROI uses all purchases, including closed lots. Portfolio snapshots only draw the value line. */
export function portfolioReturn(pnl: SocialPnl) {
  if (!pnl.history_complete || pnl.totals.total_usd === null) return null;
  let spent = 0n;
  for (const asset of pnl.assets) {
    if (asset.invested_usd === undefined) return null;
    spent += BigInt(asset.invested_usd.replace(".", ""));
  }
  return tradeReturn(BigInt(pnl.totals.total_usd.replace(".", "")), spent);
}

const cents = (usd: string) => BigInt(usd.replace(".", ""));

/** What each coin made since launch, best first. A coin with no known result has no place in the order. */
export function byResult(assets: readonly PnlAsset[]) {
  return assets.filter(asset => asset.total_usd !== null)
    .sort((a, b) => { const gap = cents(b.total_usd!) - cents(a.total_usd!); return gap > 0n ? 1 : gap < 0n ? -1 : 0; });
}

/** The return on everything paid for a coin; null when the cost is not known. */
export function assetReturn(asset: PnlAsset) {
  return asset.invested_usd && asset.total_usd ? tradeReturn(cents(asset.total_usd), cents(asset.invested_usd)) : null;
}

/**
 * A coin they traded and no longer hold. A tracked amount is capped at the current holding, so a zero needs a
 * reconciled coin before it proves a sale. Without a total the row stays and says its PnL is incomplete.
 */
export function soldOut(asset: PnlAsset) {
  return asset.tracked_balance === "0" && (asset.total_usd === null || asset.unrealized_usd === "0.00");
}

export const INCOMPLETE = { text: "PnL incomplete", note: "Blast can't see every buy and sell of this coin, or it has no price." };

/**
 * A held coin with its whole PnL, what was sold and what is left, in place of the gain on what is left.
 * The total stands only when the record accounts for every bought coin held now. Otherwise the row says it is
 * incomplete, and never passes a part off as the whole. No `asset`: the record does not follow this coin, or is not read.
 */
export function withTotal(row: Position, coin: PortfolioCoin, asset: PnlAsset | undefined): Position {
  if (!asset) return row.gain ? { ...row, gain: null, gainMissing: { note: "PnL unavailable" } } : row;
  if (asset.total_usd === null || asset.realized_usd === null) return { ...row, gain: null, gainMissing: INCOMPLETE };
  if (asset.tracked_balance !== boughtAtoms(coin).toString()) {
    return { ...row, gain: null, gainMissing: { ...INCOMPLETE, note: "The trades Blast has read don't add up to this balance yet." } };
  }
  const unsold = asset.realized_usd === "0.00" ? row.gain : null;
  // Under a cent the record says $0.00, and the gain on what is left is the whole and more exact.
  if (unsold && asset.total_usd === "0.00" && Math.abs(Number(coin.pnl_usd)) < 0.01) return row;
  const { text, tone } = rowFigure(asset.total_usd);
  const dir = tone ?? "flat";
  return {
    ...row,
    // A coin sold for a gain or a loss is not dust, however little of it is left.
    small: row.small && (unsold !== null || tone === null),
    gain: { amount: text.replace(/^[+−]/, ""), dir, pct: assetReturn(asset) ?? (unsold?.dir === dir ? unsold.pct : undefined) },
    gainMissing: undefined,
  };
}

/** A coin's own page: a launch by its type, an older presale by its id. */
export function assetPath(asset: PnlAsset) {
  return asset.launch_id || !asset.presale_id ? coinPagePath(asset.coin_type) : presalePath(asset.presale_id);
}

function result(asset: PnlAsset, trade: Trade, open: boolean): TradeResult {
  const mark = open ? asset.unrealized_usd! : "0.00";
  const total = BigInt(trade.realized_usd.replace(".", "")) + BigInt(mark.replace(".", ""));
  return {
    key: asset.coin_type + (open ? ":open" : ":closed"),
    asset, period: open ? "Open trade" : "Last closed trade",
    figures: { realized_usd: trade.realized_usd, unrealized_usd: mark, total_usd: signedAmount(total) },
    returnText: tradeReturn(total, BigInt(trade.invested_usd.replace(".", ""))),
  };
}

export function tradeResults(asset: PnlAsset): TradeResult[] {
  const rows: TradeResult[] = [];
  if (asset.open_trade && asset.tracked_balance !== "0" && asset.unrealized_usd !== null) rows.push(result(asset, asset.open_trade, true));
  if (asset.last_closed_trade) rows.push(result(asset, asset.last_closed_trade, false));
  if (!rows.length && canCreatePnlCard(asset) && asset.basis_usd !== null) {
    rows.push({ key: asset.coin_type, asset, period: "Since launch", figures: asset, returnText: null });
  }
  return rows;
}
