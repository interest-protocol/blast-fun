"use client";

import { DisclosureButton } from "../../../kit/DisclosureButton.tsx";
import { SkeletonText } from "../../../Skeleton.tsx";
import type { PostHandlers, PostView } from "./post.ts";
import { Evidence } from "./PostParts.tsx";

/**
 * A run of trades on one coin: buys against sells, and the tap that lists the rest. While the next page may still
 * lengthen the run, its figures wait in place, so a count never grows in front of the reader.
 */
export function TradeDisclosure({ post, handlers }: Readonly<{ post: PostView; handlers: PostHandlers }>) {
  const { moreTrades, coin, id } = post;
  const toggle = handlers.onToggleTrades;
  if (!moreTrades || !coin || !toggle) return null;
  const { count, buys, open, total } = moreTrades;
  const sells = count + 1 - buys;
  const up = `${buys} ${buys === 1 ? "buy" : "buys"}`;
  const down = `${sells} ${sells === 1 ? "sell" : "sells"}`;
  if (total === "waiting") {
    return (
      <Evidence down={<SkeletonText>00 sells</SkeletonText>} up={<SkeletonText>00 buys</SkeletonText>}>
        <DisclosureButton aria-busy="true" aria-label={`Counting $${coin.symbol} trades`} disabled size="chip" variant="ghost">
          <SkeletonText>00+ trades</SkeletonText>
        </DisclosureButton>
      </Evidence>
    );
  }
  const label = open ? "Hide additional trades" : `Show ${count} more ${count === 1 ? "trade" : "trades"}`;
  const shown = `${count + 1}${total === "floor" ? "+" : ""} trades`;
  const floor = total === "floor" ? `, at least ${count + 1} in all` : "";
  return (
    <Evidence down={down} up={up}>
      <DisclosureButton aria-expanded={open} aria-label={`${label} for $${coin.symbol}${floor}`} onClick={() => toggle(id)} size="chip" variant="ghost">
        {shown}
      </DisclosureButton>
    </Evidence>
  );
}
