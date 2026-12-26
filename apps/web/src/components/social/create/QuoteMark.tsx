"use client";

import { coinBrand } from "#web/components/blast-ui/coin-brand.ts";
import { CoinArtwork } from "#web/components/blast-ui/CoinArtwork.tsx";
import { createQuotes } from "@blast/core/web/contracts/create.ts";

import { cx } from "./cx";
import { quoteDisplaySymbol } from "./quote-coins";

/**
 * A quote coin's round mark, 24 or 34 px (the gate's `mark(k, …, { round:
 * true })`): SUI's drop on white with the gate's hairline ring
 * (`.mk-sui.round::after`), USDC's own disc.
 */
export function QuoteMark({ symbol, size = 24 }: Readonly<{ symbol: string; size?: 18 | 24 | 28 | 34 }>) {
  const coin = createQuotes().find(quote => quote.symbol === symbol || quoteDisplaySymbol(quote.symbol) === symbol);
  const brand = coinBrand(coin?.quote_type);
  return <span aria-hidden="true" className={cx("cr-qmark")} data-brand-shape={brand?.shape} data-size={size}><CoinArtwork coinType={coin?.quote_type} fallbackId="unknown-quote" symbol={symbol} src={null} size={size} /></span>;
}
