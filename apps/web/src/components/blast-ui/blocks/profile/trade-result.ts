import type { PnlAsset, PnlFigures, SocialPnl } from "@blast/core/web/contracts/pnl.ts";
import { canCreatePnlCard } from "./pnl-model.ts";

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
export function tradeReturn(gain: bigint, invested: bigint) {
  if (invested <= 0n) return null;
  const magnitude = gain < 0n ? -gain : gain;
  const points = (magnitude * 10_000n + invested / 2n) / invested;
  const sign = gain < 0n ? "−" : gain > 0n ? "+" : "";
  if (magnitude > 0n && points === 0n) return sign + "<0.01%";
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
