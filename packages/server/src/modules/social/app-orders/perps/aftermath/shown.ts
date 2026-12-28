import type { AppPerpHolding, AppPerpShown } from "@blast/core/modules/social/contracts/app-perps.ts";

import { decimalText, usdText } from "../../amounts.ts";
import type { MarketOnChain } from "@blast/core/modules/perps/aftermath/chain.ts";
import { abs, BILLIONTH, ceilTo, larger, liquidationPrice, markPrice, MILLIONTH, over, times, type Holding } from "@blast/core/modules/perps/aftermath/numbers.ts";
import type { PartnerFee } from "@blast/core/modules/perps/aftermath/contract.ts";
import type { Now } from "./plans.ts";

/** An Aftermath position and its fees as the app shows them. */

const CENT = 10_000n;
const BPS = 10_000n;
export const billionthsText = (value: bigint) => decimalText(value, 9);
/** Prices and sizes from 10^18ths. */
export const priceText = (wad: bigint) => billionthsText(wad / BILLIONTH);
export const sizeText = (wad: bigint) => priceText(abs(wad));
/** Dollars from 10^18ths, rounded down. */
export const dollarsText = (wad: bigint) => usdText(larger(0n, wad) / MILLIONTH);
/** Atoms of a cost in 10^18ths. */
export const atomsUp = (wad: bigint) => ceilTo(wad, MILLIONTH) / MILLIONTH;
/** A profit in 10^18ths rounded down, or a loss rounded up. */
export function signedText(wad: bigint): string {
  if (wad >= 0n) return dollarsText(wad);
  const text = costText(atomsUp(-wad));
  return text === "0.00" ? text : `-${text}`;
}

/** Against the person, to the cent: a cost is rounded up, and money back down. */
export function costText(atoms: bigint): string {
  if (atoms > 0n) return usdText(((atoms + CENT - 1n) / CENT) * CENT);
  const text = usdText(-atoms);
  return text === "0.00" ? text : `-${text}`;
}

/** Null without a position, also when margin is still there. */
export function holdingView(holding: Holding | null, market: MarketOnChain, nowMs: number): AppPerpHolding | null {
  if (!holding || holding.base === 0n) return null;
  const ends = liquidationPrice(holding, market);
  return {
    margin_usd: dollarsText(times(holding.margin, market.money.price)), size_usd: dollarsText(times(abs(holding.base), markPrice(market, nowMs))), size: billionthsText(abs(holding.base) / BILLIONTH),
    entry_price_usd: billionthsText(over(holding.quote, holding.base) / BILLIONTH), liquidation_price_usd: ends === null ? null : billionthsText(ends / BILLIONTH),
  };
}

export function liquidationView(holding: Holding | null, market: MarketOnChain, nowMs: number): AppPerpShown["liquidation"] {
  const ends = holding && liquidationPrice(holding, market);
  if (ends === null) return null;
  const mark = markPrice(market, nowMs);
  // Waiting orders and funding move it, and Aftermath sells no more than it has to.
  return { price_usd: billionthsText(ends / BILLIONTH), distance_bps: Number(((ends > mark ? ends - mark : mark - ends) * BPS) / mark), compared_with: "mark", fixed: false, takes: "part" };
}

/** 0.01% is a hundred thousand billionths. */
export const FEE_OF_ONE_BPS = 100_000;
export const feeBps = ({ fee }: PartnerFee) => fee / FEE_OF_ONE_BPS;
/** Blast's fee as it is in the bytes, and what the trade allows first. Null when it pays Blast nothing. */
export const feeExact = ({ charged, approves }: Readonly<{ charged: PartnerFee | null; approves: PartnerFee | null }>) =>
  charged && { partner: charged.integratorId, billionths: charged.fee, allows: approves && approves.fee };

/** `blast` and `venue` in USDC atoms. */
export function feesView({ blastFee }: Pick<Now, "blastFee">, fees: Readonly<{ blast: bigint; venue: bigint }>): NonNullable<AppPerpShown["fees"]> {
  return {
    blast: { on: blastFee > 0n, usd: costText(fees.blast), bps: Number((blastFee * BPS) / 10n ** 18n), of: "size" }, venue: { usd: costText(fees.venue) },
    moving: null, network: { usd: "0.00", payer: "blast" },
  };
}
