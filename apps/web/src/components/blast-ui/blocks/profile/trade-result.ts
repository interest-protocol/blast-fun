import { coinPagePath } from "@blast/core/modules/launchpad-coin/page-key.ts";
import { presalePath } from "@blast/core/modules/social/items/do-the-same.ts";
import { groupDigits } from "@blast/core/web/exact-amount.ts";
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

/** A return in hundredths of a percent. A long one is read at a glance, so it drops its decimals: "+591%". Under 100% they still matter. */
export function percentText(points: bigint) {
  const magnitude = points < 0n ? -points : points;
  const sign = points < 0n ? "−" : points > 0n ? "+" : "";
  if (magnitude >= 10_000n) return sign + groupDigits(((magnitude + 50n) / 100n).toString()) + "%";
  return sign + signedAmount(magnitude).replace(/\.00$/, "") + "%";
}

/** The hundredths of a percent such a text says; null for one that names no number, like "+<0.01%". */
export function percentPoints(text: string) {
  const [, sign, whole, part = ""] = /^([+−-]?)([\d,]+)(?:\.(\d{1,2}))?%$/.exec(text) ?? [];
  if (!whole) return null;
  const points = Number(whole.replaceAll(",", "") + part.padEnd(2, "0"));
  return sign === "−" || sign === "-" ? -points : points;
}

/** Ratio of displayed cents. Zero or sub-cent cost cannot support a percentage. */
export function tradeReturn(gain: bigint, invested: bigint) {
  if (invested <= 0n) return null;
  const magnitude = gain < 0n ? -gain : gain;
  const points = (magnitude * 10_000n + invested / 2n) / invested;
  if (magnitude > 0n && points === 0n) return (gain < 0n ? "−" : "+") + "<0.01%";
  return percentText(gain < 0n ? -points : points);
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
