"use client";

import type { CSSProperties } from "react";

import { CoinArtwork } from "#web/components/blast-ui/CoinArtwork.tsx";
import { CREATE_QUOTES } from "@blast/core/web/contracts/create.ts";

import { cx } from "./cx";
import { quoteDisplaySymbol } from "./quote-coins";

/**
 * A quote coin's round mark, 24 or 34 px (the gate's `mark(k, …, { round:
 * true })`): SUI's drop on white with the gate's hairline ring
 * (`.mk-sui.round::after`), USDC's own disc.
 */
export function QuoteMark({ symbol, size = 24 }: Readonly<{ symbol: string; size?: 18 | 20 | 24 | 28 | 34 }>) {
  const coin = CREATE_QUOTES.find(quote => quote.symbol === symbol || quoteDisplaySymbol(quote.symbol) === symbol);
  return <span aria-hidden="true" className={cx("cr-qmark", size === 34 && "s34")} style={{ "--qmark": `${size / 16}rem` } as CSSProperties}><CoinArtwork coinType={coin?.quote_type} fallbackId="unknown-quote" src={null} size={size} /></span>;
}
