import { coreCoin, SUI_POOL_QUOTE } from "@blast/core/modules/social/portfolio/core-coins.ts";
import { amtExact, exactAtoms, exactDecimal, exactText, fixedExact, groupDigits, numShortExact, type Exact } from "@blast/core/web/exact-amount.ts";
import { signPct } from "@blast/core/web/format.ts";
import type { SocialPnl } from "@blast/core/web/contracts/pnl.ts";
import type { RoutedReceipt } from "@blast/core/web/contracts/routed-trades.ts";
import type { WalletTrades } from "@blast/core/web/contracts/wallet-trades.ts";
import { rowFigure } from "./pnl-model.ts";
import type { receiptTimeline } from "./wallet-research.ts";

export type Fill = WalletTrades["trades"][number];
type RoutedAsset = RoutedReceipt["input"];

/** What a sale made, from the cost of the coins it sold. */
export type SaleResult = Readonly<{ profitUsd: string | null; returnPct: string | null }>;

export type TradeRow = Readonly<{
  id: string;
  digest: string;
  at: number;
  /** The wallet that traded. */
  wallet: string;
  side: "Bought" | "Sold" | "Swapped" | "Routed";
  coin: Readonly<{ type: string; symbol: string; icon: string | null }>;
  fill?: Fill;
  route?: RoutedReceipt;
}>;

export const TRADE_VIEWS = [{ value: "all", label: "All" }, { value: "Bought", label: "Bought" }, { value: "Sold", label: "Sold" }] as const;
export type TradeView = (typeof TRADE_VIEWS)[number]["value"];

/** Coin icons the record already carries, so a trade's mark needs no read of its own. */
export function assetIcons(pnl: Pick<SocialPnl, "assets"> | undefined): ReadonlyMap<string, string | null> {
  return new Map(pnl?.assets.map(asset => [asset.coin_type, asset.icon_url]));
}

export function fillRow(fill: Fill, wallet: string, icon: string | null = null, route?: RoutedReceipt): TradeRow {
  return {
    id: fill.id, digest: fill.digest, at: Number(fill.timestamp_ms), wallet,
    side: fill.kind === "trade_buy" ? "Bought" : "Sold",
    coin: { type: fill.coin_type, symbol: fill.symbol, icon }, fill, route,
  };
}

/** SUI spent is a buy, SUI received is a sale. A route whose output cannot be placed is neither. */
function routedSide({ recipient, input, output }: RoutedReceipt): TradeRow["side"] {
  if (recipient === null) return "Routed";
  if (input.coin_type === SUI_POOL_QUOTE.coinType) return "Bought";
  return output.coin_type === SUI_POOL_QUOTE.coinType ? "Sold" : "Swapped";
}

export function assetSymbol(asset: RoutedAsset) {
  return coreCoin(asset.coin_type)?.symbol ?? "Unlisted · " + asset.coin_type.slice(0, 6) + "…";
}

function routedRow(route: RoutedReceipt): TradeRow {
  const side = routedSide(route);
  const asset = side === "Sold" ? route.input : route.output;
  return { id: "route:" + route.digest, digest: route.digest, at: Date.parse(route.timestamp), wallet: route.payer, side,
    coin: { type: asset.coin_type, symbol: assetSymbol(asset), icon: null }, route };
}

/** One wallet's receipts as rows: a fill each, or the route when a receipt proves no fill. */
export function receiptRows(groups: ReturnType<typeof receiptTimeline>, wallet: string, icons?: ReadonlyMap<string, string | null>): TradeRow[] {
  return groups.flatMap(({ fills, route }) => fills.length
    ? fills.map(fill => fillRow(fill, wallet, icons?.get(fill.coin_type), route))
    : route ? [routedRow(route)] : []);
}

export function matchingTrades(rows: readonly TradeRow[], view: TradeView, query: string) {
  const term = query.toLowerCase().trim();
  return rows.filter(row => (view === "all" || row.side === view) &&
    (!term || row.coin.symbol.toLowerCase().includes(term) || row.coin.type.toLowerCase().includes(term)));
}

/** From a thousand up, a figure is shortened ("1.25K"). */
const shortened = (value: Exact) => value.n >= 1000n * 10n ** BigInt(value.scale);

export function quantity(atoms: string | null, decimals: number | null, full = false) {
  const value = exactAtoms(atoms, decimals);
  if (!value) return full && atoms !== null ? groupDigits(atoms) + " atoms" : null;
  if (full) return groupDigits(exactText(value));
  return shortened(value) ? numShortExact(value) : amtExact(value, "floor");
}

export function dollars(raw: string | null) {
  const value = exactDecimal(raw);
  if (!value) return null;
  if (shortened(value)) return "$" + numShortExact(value);
  const text = fixedExact(value, 2);
  return value.n > 0n && text === "0.00" ? "<$0.01" : "$" + text;
}

/** To the cent, what `dollars` shortens; null when it already says it all. */
export function fullDollars(raw: string | null) {
  const value = exactDecimal(raw);
  return value && shortened(value) ? "$" + groupDigits(fixedExact(value, 2)) : null;
}

export function quoteSymbol(fill: Fill) {
  return fill.quote_symbol ?? fill.quote_type.split("::").at(-1) ?? "";
}

const unit = (amount: string | null, symbol: string) => amount === null ? null : amount + " " + symbol;

/** What was paid or received in the coin it traded against ("12 SUI"). */
export function quoteAmount(fill: Fill, full = false) {
  return unit(quantity(fill.quote_atoms, fill.quote_decimals, full), quoteSymbol(fill));
}

export function coinAmount(fill: Fill, full = false) {
  return unit(quantity(fill.coin_atoms, fill.decimals, full), fill.symbol);
}

/** A routed asset's amount. An unlisted coin's decimals are not known, so its short form says nothing. */
export function assetAmount(asset: RoutedAsset, full = false) {
  const coin = coreCoin(asset.coin_type);
  if (!coin) return full ? groupDigits(asset.atoms) + " atoms" : null;
  return unit(quantity(asset.atoms, coin.decimals, full), coin.symbol);
}

/** The row's figure, dollars first, and the other amount under it. */
export function tradeFigures({ fill, route, side }: TradeRow): Readonly<{ value: string | null; under: string | null }> {
  if (fill) {
    const usd = dollars(fill.usd_value);
    const quote = quoteAmount(fill);
    return usd ? { value: usd, under: quote } : { value: quote, under: coinAmount(fill) };
  }
  if (!route) return { value: null, under: null };
  const received = assetAmount(route.output);
  const paid = assetAmount(route.input);
  return side === "Sold" ? { value: received, under: paid } : { value: paid, under: received };
}

/** A sale's result in one line: "+$310.20 · +45.2%". Null when the coins it sold have no known cost. */
export function saleFigures(result: SaleResult | null | undefined): Readonly<{ amount: string; pct: string | null; tone: "up" | "down" | null }> | null {
  if (!result?.profitUsd) return null;
  const { text, tone } = rowFigure(result.profitUsd);
  const change = result.returnPct === null ? null : Number(result.returnPct);
  return { amount: text, pct: change === null || !Number.isFinite(change) ? null : signPct(change), tone };
}
