"use client";

import { DisclosureButton } from "../../../Button.tsx";
import type { PostHandlers, PostView } from "./post.ts";
import styles from "./PostsPanel.module.css";

export function TradeDisclosure({ post, handlers }: Readonly<{ post: PostView; handlers: PostHandlers }>) {
  const { moreTrades, coin, id } = post;
  const toggle = handlers.onToggleTrades;
  if (!moreTrades || !coin || !toggle) return null;
  const { count, buys, open } = moreTrades;
  const sells = count + 1 - buys;
  const label = open ? "Show fewer trades" : `Show ${count} more ${count === 1 ? "trade" : "trades"}`;
  return (
    <div className={styles.tradeRow}>
      <span className={styles.split}>
        <span data-tone="up">{buys} {buys === 1 ? "buy" : "buys"}</span>
        <span data-tone="down">{sells} {sells === 1 ? "sell" : "sells"}</span>
      </span>
      <DisclosureButton aria-expanded={open} aria-label={`${label} for $${coin.symbol}`} className={styles.trades}
        onClick={() => toggle(id)} size="chip" variant="ghost">
        {label}
      </DisclosureButton>
    </div>
  );
}
