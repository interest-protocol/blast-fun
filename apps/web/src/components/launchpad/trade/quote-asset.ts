import { coinDisplay } from "#web/components/social/coins/coin-display.ts";
import { normalizeStructTag } from "@mysten/sui/utils";

import { bpsPercent } from "@blast/core/lib/bps.ts";
import { createQuoteOf } from "@blast/core/modules/social/contracts/create.ts";
import { atomsGrouped } from "@blast/core/web/format.ts";

export type QuoteAsset = Readonly<{ coinType: string; decimals: number; symbol: string; iconUrl: string | null }>;

type CoinMetadata = Readonly<{ decimals?: number; symbol?: string; iconUrl?: string | null }>;

/** Known canonical assets need no RPC; other quotes require actual metadata, never guessed decimals. */
export async function readQuoteAsset(quoteType: string, metadataOf: (coinType: string) => Promise<CoinMetadata | null | undefined>): Promise<QuoteAsset> {
  const coinType = normalizeStructTag(quoteType);
  const known = createQuoteOf(coinType);
  if (known) return { coinType, decimals: known.decimals, symbol: coinDisplay(coinType, known.symbol, known.name).symbol, iconUrl: null };
  const { decimals = NaN, symbol, iconUrl = null } = await metadataOf(coinType) ?? {};
  if (!Number.isInteger(decimals) || decimals < 0 || decimals > 19 || !symbol) {
    throw new Error("The quote coin's metadata is unavailable. Trading cannot determine its amounts.");
  }
  return { coinType, decimals, symbol, iconUrl };
}

export function quoteAmount(atoms: bigint, quote: QuoteAsset): string {
  return `${atomsGrouped(atoms, quote.decimals)} ${quote.symbol}`;
}

export function curveFeeValue(
  quoteFee: bigint,
  memeFee: bigint,
  quote: (amount: bigint) => string,
  coin: (amount: bigint) => string,
): string | undefined {
  const fees = [quoteFee > 0n ? quote(quoteFee) : null, memeFee > 0n ? coin(memeFee) : null];
  return fees.filter(Boolean).join(" and ") || undefined;
}

/** The share of a sale the curve burns, in words; none on a coin that burns nothing. */
export function curveBurnRate(burnBps: bigint): string | undefined {
  return burnBps > 0n ? `${bpsPercent(burnBps)} of the sale, after fee` : undefined;
}
