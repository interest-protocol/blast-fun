import { balanceLabel } from "#web/components/blast-ui/blocks/launch/launch-balance.ts";
import { groupedExact } from "@blast/core/lib/exact-amount.ts";
import { compact } from "./launch-format";
import { Unit } from "./LaunchUnit";
import type { LaunchPayment } from "./launch-payment";

type Costs = NonNullable<LaunchPayment["costs"]>;
type Amounts = Pick<Costs, "buy"> & { quote: Pick<Costs["quote"], "decimals" | "symbol"> };
type RequiredCosts = Amounts & Pick<Costs, "valid" | "minimum" | "own" | "required" | "separate">;

export function valuation(value: number, symbol: string) {
  return <>{compact(value)} <Unit symbol={symbol} /></>;
}

export function requiredBalance(payment: Pick<LaunchPayment, "finish" | "restoring"> & { costs: RequiredCosts | null }, compact = false) {
  const { costs } = payment;
  if (payment.finish) return <>Paid</>;
  if (payment.restoring || !costs?.valid) return <>—</>;
  const { number, buyAmount } = paymentAmounts(costs, !compact);
  return <>{number(costs.minimum ? costs.own : costs.required)}{costs.minimum && " + gas"}{costs.separate && <> + {buyAmount(costs.buy)}</>}</>;
}

export function paymentNumber(atoms: bigint, scale: number, available = false) {
  if (available) return balanceLabel({ n: atoms, scale });
  const value = groupedExact({ n: atoms, scale }, 2, "floor");
  if (atoms > 0n && value === "0") return "<0.01";
  const remainder = atoms % (10n ** BigInt(Math.max(0, scale - 2)));
  return remainder ? `>${value}` : value;
}

export function paymentAmounts(costs: Amounts | null, showSymbol = true) {
  const number = (atoms: bigint | null | undefined, scale = 9, symbol = "SUI", holding = false) => {
    if (atoms == null) return "—";
    const exact = groupedExact({ n: atoms, scale }, scale);
    return <span title={exact + " " + symbol}>{paymentNumber(atoms, scale, holding)} <Unit showSymbol={showSymbol} symbol={symbol} /></span>;
  };
  const buyAmount = (atoms: bigint | null, holding = false) =>
    number(atoms, costs?.quote.decimals, costs?.quote.symbol, holding);
  return { number, buyAmount, hasBuy: costs && costs.buy > 0n };
}
