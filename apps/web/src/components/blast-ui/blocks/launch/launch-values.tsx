import { balanceLabel } from "#web/components/blast-ui/blocks/launch/launch-balance.ts";
import { groupedExact } from "@blast/core/lib/exact-amount.ts";
import { readableUsdWhole } from "#web/lib/market-format.ts";
import { compact } from "./launch-format";
import { LaunchUnit as Unit } from "./LaunchUnit.tsx";
import styles from "./LaunchOverview.module.css";

type Amounts = Readonly<{ buy: bigint; quote: { decimals: number; symbol: string } }>;
type RequiredCosts = Amounts & Readonly<{ valid: boolean; minimum: boolean; own: bigint; required: bigint; separate: boolean }>;
type Payment = Readonly<{ finish: boolean; restoring: boolean; costs: RequiredCosts | null }>;

/**
 * A market cap: in dollars once the raise coin's rate is known (`$5K`), so every pair reads the same way, with
 * the coin amount behind a hover. Without a rate, the coin amount itself, whole from 100 up, with the coin's name
 * written out, so it is never read as dollars.
 */
export function valuation(value: number, symbol: string, usdRate?: string | null) {
  const rate = Number(usdRate);
  const tiny = value > 0 && value < 0.0001;
  const short = tiny ? "<0.0001" : compact(value < 100 ? value : Math.round(value));
  if (!(rate > 0)) return <>{short} <span className={styles.coin}>{symbol}</span></>;
  return <span title={`${short} ${symbol}`}>{readableUsdWhole((value * rate).toFixed(2))}</span>;
}

export function requiredBalance(payment: Payment) {
  const { costs } = payment;
  if (payment.finish) return <>Paid</>;
  if (payment.restoring || !costs?.valid) return <>—</>;
  const { number, buyAmount } = paymentAmounts(costs);
  return <>{number(costs.minimum ? costs.own : costs.required)}{costs.minimum && " + gas"}{costs.separate && <> + {buyAmount(costs.buy)}</>}</>;
}

export function paymentNumber(atoms: bigint, scale: number, available = false) {
  if (available) return balanceLabel({ n: atoms, scale });
  const value = groupedExact({ n: atoms, scale }, 2, "floor");
  if (atoms > 0n && value === "0") return "<0.01";
  const remainder = atoms % (10n ** BigInt(Math.max(0, scale - 2)));
  return remainder ? `>${value}` : value;
}

/** What a launch costs: SUI by its drop alone, any other coin by its name too. */
export function paymentAmounts(costs: Amounts | null, showSymbol = true) {
  const number = (atoms: bigint | null | undefined, scale = 9, symbol = "SUI", holding = false) => {
    if (atoms == null) return "—";
    const exact = groupedExact({ n: atoms, scale }, scale);
    return <span className={styles.amount} title={exact + " " + symbol}>{paymentNumber(atoms, scale, holding)} <Unit showSymbol={showSymbol && symbol !== "SUI"} symbol={symbol} /></span>;
  };
  const buyAmount = (atoms: bigint | null, holding = false) =>
    number(atoms, costs?.quote.decimals, costs?.quote.symbol, holding);
  return { number, buyAmount, hasBuy: costs && costs.buy > 0n };
}
