"use client";

import { QuickBuy } from "../../../kit/QuickBuy.tsx";
import { useCardSell } from "../portfolio/PortfolioSell.tsx";
import type { PostTrading } from "./post.ts";
import type { PostFrame } from "./PostParts.tsx";

/** The one-tap buy of the coin a thesis or a trade is about, after its Sell for a holder. Nothing when there is nothing to buy. */
export function PostBuy({ name, quickBuy: buy, quickSell, onBuy, frame }: PostTrading & Readonly<{
  /** The coin's name. */
  name: string;
  /** Shift asks for the amount first. */
  onBuy: (dialog: boolean) => void;
  frame: PostFrame;
}>) {
  const sell = useCardSell(name, quickSell, false);
  if (!buy) return null;
  const desktop = frame === "desktop";
  return <>
    {sell}
    <QuickBuy amount={buy.amount} busy={buy.busy} coin={buy.coin} disabled={buy.disabled} form={desktop ? "desktop" : "phone-post"} label={buy.label}
      onClick={(event) => onBuy(event.shiftKey)} presale={buy.signs === false} routed={buy.routed} signs={buy.signs} tip={desktop ? buy.tip : undefined} />
  </>;
}
