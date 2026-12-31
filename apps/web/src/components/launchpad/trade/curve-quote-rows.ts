import { coinDisplay } from "#web/components/social/coins/coin-display.ts";
import { sameCoinType } from "#web/components/social/coins/pay-route.ts";
import { ratioText } from "#web/components/social/coins/swap-model.ts";
import type { TicketFee } from "#web/components/blast-ui/blocks/coin/ticket-fees.ts";
import type { QuoteRows } from "#web/components/blast-ui/blocks/coin/quote-rows.tsx";
import type { FormFact } from "#web/components/blast-ui/kit/TransactionForm.tsx";
import { bpsPercent } from "@blast/core/lib/bps.ts";
import { SUI_COIN_TYPE } from "@blast/core/lib/sui/coin-types.ts";
import { atomsGrouped } from "@blast/core/web/format.ts";

import { parseFormattedAtomic, parseTradeAmount } from "./amount.ts";
import type { TradeDirection } from "./curve-adapter.ts";
import type { IndicativeEstimate } from "./curve-trade-rail-model.ts";
import type { QuoteAsset } from "./quote-asset.ts";
import { maxFeeText } from "#web/components/social/trade/trade-settlement.ts";
import { compactTradeText } from "./trade-display.ts";
import { blastPaysGas } from "../transaction/signer.ts";
import type { SignerSource } from "../transaction/controller.ts";
import type { ActionState } from "../transaction/action-machine.ts";

/** The traded coin and its curve's quote coin. */
type Asset = Readonly<{ symbol: string; decimals: number; quote: QuoteAsset }>;

/** A curve trade as a form's rows, from its estimate or the reviewed trade: the same on the coin page and in the Swap dialog. */
export function curveQuoteRows({ estimate, asset, direction, rate, slippageBps, signers, maxFeeMist, priceChanged, bonded = null, payment = [] }: Readonly<{
  estimate: IndicativeEstimate | null | undefined;
  asset: Asset | null;
  direction: TradeDirection;
  rate: string | null;
  slippageBps: bigint | null;
  signers: SignerSource;
  /** With a network fee Blast cannot pay (`walletMaxFee`). */
  maxFeeMist?: bigint;
  priceChanged: boolean;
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
      network: maxFeeMist === undefined ? curveNetworkFee(signers) : maxFeeText(maxFeeMist.toString()),
      rate: rate && unit ? displayUnits(rate, asset) : null,
      slippage: slippageBps === null ? null : bpsPercent(slippageBps),
      route: "Blast curve",
    },
    extra: [...curveExtras(estimate, bonded, asset), ...payment],
  };
}

/**
 * What a curve trade costs, fee by fee, for its total. The estimate and the reviewed trade both say the curve's own fee
 * in words ("0.05 SUI and 120 JOEY"), so it is read back from them: display only. `each`: dollars a coin. `maxFeeMist`: the
 * most the wallet was asked to pay the network (`walletMaxFee`).
 */
export function curveFees(
  estimate: IndicativeEstimate | null | undefined, asset: Asset | null, each: Readonly<{ quote: number; coin: number }> | null,
  network: string | null, route: readonly TicketFee[], maxFeeMist?: bigint,
): readonly TicketFee[] | null {
  if (!estimate || !asset) return null;
  const priced = (text: string): TicketFee => {
    const cost = (symbol: string, decimals: number, usd: number | undefined) => {
      const atoms = text.endsWith(` ${symbol}`) ? parseFormattedAtomic(text.slice(0, -symbol.length - 1), decimals) : null;
      return atoms === null || usd === undefined ? null : Number(atoms) / 10 ** decimals * usd;
    };
    return {
      label: "Curve fee", said: displayUnits(compactTradeText(text, asset), asset),
      usd: cost(asset.quote.symbol, asset.quote.decimals, each?.quote) ?? cost(asset.symbol, asset.decimals, each?.coin),
    };
  };
  return [
    ...(estimate.detail?.split(" and ").map(priced) ?? []),
    ...route,
    maxFeeMist === undefined ? { label: "Network fee", said: "network fee", usd: network === "Paid by Blast" ? 0 : null }
      : { label: "Network fee", said: `${atomsGrouped(maxFeeMist, 9)}\u00a0SUI`, usd: each && sameCoinType(asset.quote.coinType, SUI_COIN_TYPE) ? Number(maxFeeMist) / 1e9 * each.quote : null },
  ];
}

/** Who pays the network fee for the wallet this card signs with: Blast for its own wallet, else the wallet's SUI. */
function curveNetworkFee(signers: SignerSource): string | null {
  const signer = signers.current();
  // Before a wallet is chosen, a Blast account's own wallet is the default, and Blast pays for it.
  if (!signer) return signers.kinds.includes("privy") ? "Paid by Blast" : null;
  return blastPaysGas(signer) ? "Paid by Blast" : "Paid from your SUI";
}

/** The last press stopped because Blast could not pay the network fee. The next one agrees to pay up to this from the wallet. */
export const askedMaxFee = (state: ActionState<unknown>): bigint | undefined =>
  state.phase === "blocked" && state.block.code === "wallet-pays-fee" ? state.block.maxFeeMist : undefined;

const RUNNING: ReadonlySet<string> = new Set(["preflighting", "signing", "reconciling", "ambiguous"]);

/** The most the wallet pays for a fee that Blast pays as a rule: what it is asked for, or agreed to for the trade under way. */
export const walletMaxFee = (state: ActionState<Readonly<{ maxFeeMist?: bigint }>>): bigint | undefined =>
  askedMaxFee(state) ?? (RUNNING.has(state.phase) ? state.input.maxFeeMist : undefined);

/** The facts only a curve trade has, under Details. */
function curveExtras(preview: IndicativeEstimate | null | undefined, bonded: string | null | undefined, asset: Asset | null): FormFact[] {
  const rows: FormFact[] = [];
  if (bonded) rows.push({ label: "Bonded after buy", value: bonded });
  if (preview?.refund) rows.push({ label: "Refund", value: displayUnits(preview.refund, asset) });
  if (preview?.burn) rows.push({ label: "Burned", value: displayUnits(preview.burn, asset) });
  if (preview?.burnRate) rows.push({ label: "Burn rate", value: preview.burnRate });
  return rows;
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
