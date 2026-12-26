"use client";

import { flushSync } from "react-dom";

import { ArrowUpIcon } from "../../Icons.tsx";
import { BoardAction } from "../../kit/BoardAction.tsx";
import styles from "./HeldNews.module.css";
import type { RankNews } from "./use-rank-hold.ts";

/**
 * What a still touch list keeps back ("3 new coins"), docked over its first row so that it moves nothing.
 * It stands right before the list. A press shows the live list from its top.
 */
export function HeldNews({ news }: Readonly<{ news: RankNews<unknown> | null }>) {
  const count = news?.waiting.length ?? 0;
  return <div aria-live="polite" className={styles.dock}>
    {news ? <BoardAction surface="newPosts" className={styles.pill} onClick={(event) => {
      const dock = event.currentTarget.parentElement;
      // Drawn first, so that the scroll starts from the new rows.
      flushSync(news.show);
      // The dock pins where a list's first row clears the page's bars, so the list starts there.
      const past = (dock?.nextElementSibling?.getBoundingClientRect().top ?? 0) - Number.parseFloat(dock ? getComputedStyle(dock).top : "0");
      if (past < 0) window.scrollBy({ top: past });
    }}>
      <ArrowUpIcon strokeWidth={2.2} />
      {count ? `${count} new ${count === 1 ? "coin" : "coins"}` : "New order"}
    </BoardAction> : null}
  </div>;
}
