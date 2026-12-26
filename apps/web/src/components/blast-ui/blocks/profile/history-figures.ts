import { coreCoin } from "@blast/core/modules/social/coins/coin-catalog.ts";
import type { HistoryEvent } from "@blast/core/web/contracts/account-history.ts";
import { dollars, quantity } from "./trade-rows.ts";

const PRICED: ReadonlySet<HistoryEvent["kind"]> = new Set(["trade_buy", "trade_sell", "presale_commit"]);

/** An amount whose decimals nobody knows says its atoms, never a guess. */
function amountOf(atoms: string | null, decimals: number | null | undefined) {
  if (!atoms || atoms === "0") return null;
  return quantity(atoms, decimals ?? null) ?? quantity(atoms, null, true);
}

/** Commits and rewards use the quote asset. Claims can also refund part of the payment. */
function paymentOf(event: HistoryEvent) {
  const core = event.quote_type ? coreCoin(event.quote_type) : null;
  const claim = event.kind === "presale_claim";
  if (!claim && event.kind !== "reward_paid" && event.kind !== "presale_commit") return null;
  // A known coin's decimals stand in when the read has none (USDsui rewards).
  const amount = amountOf(claim ? event.refund_atoms : event.quote_atoms, event.quote_decimals ?? core?.decimals);
  if (!amount) return null;
  const symbol = core?.symbol || event.quote_symbol || event.quote_type?.split("::").at(-1) || "quote";
  return (claim ? "Refund " : "") + amount + " " + symbol;
}

/** The row's figure, dollars first as in Trades, and the coins under it. Coins that lead say which, so a bare number never reads as money. */
export function historyFigures(event: HistoryEvent): Readonly<{ value: string | null; under: string | null }> {
  const usd = PRICED.has(event.kind) ? dollars(event.usd_value) : null;
  const coins = amountOf(event.coin_atoms, event.decimals ?? coreCoin(event.coin_type)?.decimals);
  const payment = paymentOf(event);
  if (usd) return { value: usd, under: coins ?? payment };
  const lead = coins && event.symbol ? `${coins} ${event.symbol}` : coins;
  return { value: lead ?? payment, under: lead ? payment : null };
}
