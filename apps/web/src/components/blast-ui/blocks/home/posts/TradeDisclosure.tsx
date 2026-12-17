"use client";

import { DisclosureButton } from "../../../kit/DisclosureButton.tsx";
import type { PostHandlers, PostView } from "./post.ts";
import { Evidence } from "./PostParts.tsx";

/** A run of trades on one coin: buys against sells, and the tap that lists the rest. */
export function TradeDisclosure({ post, handlers }: Readonly<{ post: PostView; handlers: PostHandlers }>) {
  const { moreTrades, coin, id } = post;
  const toggle = handlers.onToggleTrades;
  if (!moreTrades || !coin || !toggle) return null;
  const { count, buys, open } = moreTrades;
  const sells = count + 1 - buys;
  const label = open ? "Show fewer trades" : `Show ${count} more ${count === 1 ? "trade" : "trades"}`;
  const shown = open ? "Fewer trades" : `${count} more ${count === 1 ? "trade" : "trades"}`;
  return (
    <Evidence down={`${sells} ${sells === 1 ? "sell" : "sells"}`} up={`${buys} ${buys === 1 ? "buy" : "buys"}`}>
      <DisclosureButton aria-expanded={open} aria-label={`${label} for $${coin.symbol}`} onClick={() => toggle(id)} size="chip" variant="ghost">
        {shown}
      </DisclosureButton>
    </Evidence>
  );
}
