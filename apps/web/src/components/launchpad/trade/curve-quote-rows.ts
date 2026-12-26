import { coinDisplay } from "#web/components/social/coins/coin-display.ts";
import { sameCoinType } from "#web/components/social/coins/pay-route.ts";
import { ratioText } from "#web/components/social/coins/swap-model.ts";
import type { QuoteRows } from "#web/components/blast-ui/blocks/coin/quote-rows.tsx";
import type { FormFact } from "#web/components/blast-ui/kit/TransactionForm.tsx";
import { bpsPercent } from "@blast/core/lib/bps.ts";

import { parseFormattedAtomic, parseTradeAmount } from "./amount.ts";
import type { TradeDirection } from "./curve-adapter.ts";
import type { IndicativeEstimate } from "./curve-trade-rail-model.ts";
import type { QuoteAsset } from "./quote-asset.ts";
import { compactTradeText } from "./trade-display.ts";
import { blastPaysGas } from "../transaction/signer.ts";
import type { SignerSource } from "../transaction/controller.ts";

/** The traded coin and its curve's quote coin. */
type Asset = Readonly<{ symbol: string; decimals: number; quote: QuoteAsset }>;

/** A curve trade as a form's rows, from its estimate or the reviewed trade: the same on the coin page and in the Swap dialog. */
export function curveQuoteRows({ estimate, asset, direction, rate, slippageBps, signers, priceChanged, bonded, payment = [] }: Readonly<{
  estimate: IndicativeEstimate | null | undefined;
  asset: Asset | null;
  direction: TradeDirection;
  rate: string | null;
  slippageBps: bigint | null;
  signers: SignerSource;
  priceChanged: boolean;
  /** How far the curve is after a buy, null until its chart says so. Left out in the Swap dialog, which has no chart: each side has one row less there. */
  bonded?: string | null;
  /** What paying with another coin adds. */
  payment?: readonly FormFact[];
}>): QuoteRows {
  const minimum = estimate && estimate.minimum !== "Unavailable" ? estimate.minimum : null;
  const unit = direction === "buy" ? asset?.symbol : asset?.quote.symbol;
  const short = minimum && asset ? compactTradeText(minimum, asset, "floor") : minimum;
  return {
    feeLabel: "Curve fee",
    priceChanged,
    facts: {
      minimum: minimum && short ? { text: displayUnits(short, asset), exact: displayUnits(minimum, asset) } : null,
      blastFee: estimate?.detail ? displayUnits(compactTradeText(estimate.detail, asset), asset) : null,
      network: curveNetworkFee(signers),
      rate: rate && unit ? displayUnits(rate, asset) : null,
      slippage: slippageBps === null ? null : bpsPercent(slippageBps),
      route: "Blast curve",
    },
    extra: [...curveExtras(estimate, direction, bonded, asset), ...payment],
  };
}

/** Who pays the network fee for the wallet this card signs with: Blast for its own wallet, else the wallet's SUI. */
function curveNetworkFee(signers: SignerSource): string | null {
  const signer = signers.current();
  // Before a wallet is chosen, a Blast account's own wallet is the default, and Blast pays for it.
  if (!signer) return signers.kinds.includes("privy") ? "Paid by Blast" : null;
  return blastPaysGas(signer) ? "Paid by Blast" : "Paid from your SUI";
}

/**
 * The facts only a curve trade has, under Details: as many on Buy as on Sell, and there before there is an estimate,
 * so neither typing an amount nor switching sides moves the form.
 */
function curveExtras(estimate: IndicativeEstimate | null | undefined, direction: TradeDirection, bonded: string | null | undefined, asset: Asset | null): FormFact[] {
  if (direction === "buy") {
    const refund = { label: "Refund", value: estimate && asset ? displayUnits(estimate.refund ?? `0 ${asset.quote.symbol}`, asset) : null };
    return bonded === undefined ? [refund] : [{ label: "Bonded after buy", value: bonded }, refund];
  }
  const burned = { label: "Burned", value: estimate && asset ? displayUnits(estimate.burn ?? `0 ${asset.symbol}`, asset) : null };
  return bonded === undefined ? [burned] : [burned, { label: "Burn rate", value: estimate ? estimate.burnRate ?? "None" : null }];
}

/** The displayed ticker for the quote coin ("SUI", never the raw test symbol). */
function displayUnits(text: string, asset: Asset | null): string {
  if (!asset) return text;
  const shown = quoteSymbol(asset.quote);
  return shown === asset.quote.symbol || quoteUnitPosition(text, asset) < 0 ? text : text.split(asset.quote.symbol).join(shown);
}

/** The quote coin's ticker as shown ("SUI", never the raw test symbol). */
export const quoteSymbol = (quote: QuoteAsset) => coinDisplay(quote.coinType, quote.symbol, quote.symbol).symbol;

/** Replace amount units only: a quote symbol inside a meme name is not a quote. */
function quoteUnitPosition(text: string, asset: Asset | null): number {
  if (!asset || asset.symbol === asset.quote.symbol) return -1;
  let position = text.indexOf(asset.quote.symbol);
  while (position >= 0) {
    const before = text.slice(0, position);
    const after = text.slice(position + asset.quote.symbol.length);
    if (/(?:^|\s)[\d.,₀-₉]+\s+$/.test(before) && /^(?:$|[\s,;)])/.test(after))
      return position;
    position = text.indexOf(
      asset.quote.symbol,
      position + asset.quote.symbol.length,
    );
  }
  return -1;
}

/**
 * "1 SUI = 61,822 JOEY", from what the typed amount brings. The buy that fills the curve gets the rest of its payment
 * back (`refund`, "1.5 SUI"), so only what it spent counts. A refund on a payment in another coin gives no rate.
 */
export function curveRate(input: string, payment: Asset | null, asset: Asset | null, direction: TradeDirection, received: bigint | null, refund?: string): string | null {
  if (!payment || !asset || received === null) return null;
  const buying = direction === "buy";
  const given = parseTradeAmount(input, buying ? payment.quote.decimals : asset.decimals);
  if (!given.ok) return null;
  const refunded = refund ? parseFormattedAtomic(refund.slice(0, refund.lastIndexOf(" ")), asset.quote.decimals) : 0n;
  if (refunded === null || refunded >= given.atomic || (refunded > 0n && !sameCoinType(payment.quote.coinType, asset.quote.coinType))) return null;
  const rate = ratioText(received * 10n ** BigInt(buying ? payment.quote.decimals : asset.decimals), (given.atomic - refunded) * 10n ** BigInt(buying ? asset.decimals : asset.quote.decimals));
  return `1 ${buying ? payment.quote.symbol : asset.symbol} = ${rate} ${buying ? asset.symbol : asset.quote.symbol}`;
}
