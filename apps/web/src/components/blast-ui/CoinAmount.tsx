"use client";

import { HIDDEN_AMOUNT } from "@blast/core/lib/format.ts";

import { CoinMark } from "./CoinMark";
import { Ticker } from "./Ticker";
import { coinLogoUrl, useCoinImages } from "./coin-images";
import { useShellPrefs } from "./use-shell-prefs.ts";

type CoinAmountProps = Readonly<{
  amount: string;
  symbol: string;
  coinType?: string | null;
  iconUrl?: string | null;
  /** The ticker beside the mark too, in a sentence read by someone who may not know the mark. */
  named?: boolean;
  /** The trader's own money or coins: dots while they hide their amounts. */
  own?: boolean;
}>;

/** The amount stays attached to its unit. A ticker covers coins without usable artwork. */
export function CoinAmount({ amount, symbol, coinType, iconUrl, named = false, own = false }: CoinAmountProps) {
  const { amountsHidden } = useShellPrefs();
  const { failed } = useCoinImages();
  const url = coinLogoUrl(iconUrl, coinType, failed);
  const shown = own && amountsHidden ? HIDDEN_AMOUNT : amount;
  if (!url) return <span>{shown}{"\u00a0"}<Ticker symbol={symbol} bare /></span>;

  return (
    <span className="coin-amount" title={symbol}>
      {shown}
      <CoinMark coin={{ key: coinType ?? `coin-${symbol}`, coinType: coinType ?? undefined, symbol, iconUrl: url ?? null }} size={16} />
      <span className={named ? undefined : "sr-only"}> {symbol}</span>
    </span>
  );
}

/** What the trader's own trade came to. */
export function TradeFill({ verb, first, second }: Readonly<{
  verb: "Bought" | "Sold" | "Traded";
  first: CoinAmountProps;
  second: CoinAmountProps;
}>) {
  return <>{verb} <CoinAmount {...first} own /> for <CoinAmount {...second} own /></>;
}
