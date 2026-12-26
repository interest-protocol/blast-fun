"use client";

import { QuickBuy } from "../../../kit/QuickBuy.tsx";
import { useCardSell } from "../portfolio/PortfolioSell.tsx";
import type { PostCoin, PostHandlers, PostView } from "./post.ts";
import type { PostFrame } from "./PostParts.tsx";

/** The one-tap buy of the coin a thesis is about, after its Sell for a holder. Nothing when there is nothing to buy. */
export function PostBuy({ post, handlers, frame }: Readonly<{
  post: Pick<PostView, "id" | "quickBuy" | "quickSell"> & Readonly<{ coin: Pick<PostCoin, "name"> | null }>;
  handlers: Pick<PostHandlers, "onBuy">;
  frame: PostFrame;
}>) {
  const sell = useCardSell(post.coin?.name ?? "", post.quickSell, false);
  const buy = post.quickBuy;
  if (!buy) return null;
  const desktop = frame === "desktop";
  return <>
    {sell}
    <QuickBuy amount={buy.amount} busy={buy.busy} coin={buy.coin} disabled={buy.disabled} form={desktop ? "desktop" : "phone-post"} label={buy.label}
      onClick={event => handlers.onBuy(post.id, event.shiftKey)} presale={buy.signs === false} routed={buy.routed} signs={buy.signs} tip={desktop ? buy.tip : undefined} />
  </>;
}
