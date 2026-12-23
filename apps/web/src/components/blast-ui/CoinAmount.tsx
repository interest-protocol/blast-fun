"use client";


import { CoinMark } from "./CoinMark";
import { Ticker } from "./Ticker";
import { coinLogoUrl, useCoinImages } from "./coin-images";

type CoinAmountProps = Readonly<{
  amount: string;
  symbol: string;
  coinType?: string | null;
  iconUrl?: string | null;
  /** The ticker beside the mark too, in a sentence read by someone who may not know the mark. */
  named?: boolean;
}>;

/** The amount stays attached to its unit. A ticker covers coins without usable artwork. */
export function CoinAmount({ amount, symbol, coinType, iconUrl, named = false }: CoinAmountProps) {
  const { failed } = useCoinImages();
  const url = coinLogoUrl(iconUrl, coinType, failed);
  if (!url) return <span>{amount}{"\u00a0"}<Ticker symbol={symbol} bare /></span>;

  return (
    <span className="coin-amount" title={symbol}>
      {amount}
      <CoinMark coin={{ key: coinType ?? `coin-${symbol}`, coinType: coinType ?? undefined, iconUrl: url ?? null }} size={16} />
      <span className={named ? undefined : "sr-only"}> {symbol}</span>
    </span>
  );
}

export function TradeFill({ verb, first, second }: Readonly<{
  verb: "Bought" | "Sold" | "Traded";
  first: CoinAmountProps;
  second: CoinAmountProps;
}>) {
  return <>{verb} <CoinAmount {...first} /> for <CoinAmount {...second} /></>;
}
