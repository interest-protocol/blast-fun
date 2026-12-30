"use client";

import { HOME_DEFAULT_WINDOW } from "@blast/core/modules/social/contracts/home.ts";
import type { ThesisCard } from "@blast/core/web/contracts/coin-theses.ts";
import { EmptyState } from "#web/components/blast-ui/EmptyState.tsx";
import { ThesisList } from "#web/components/blast-ui/blocks/coin/ThesisPost.tsx";
import { useNow } from "#web/components/presale-pages/presales-client.ts";

import { marketCapOf } from "../app-home/home-coin-view.ts";
import { boardCoinKey } from "../app-home/posts/posts-model.ts";
import { useThesisCoins, useThesisRows } from "../app-home/posts/use-post-coins.ts";
import { useRowFigures } from "../app-home/use-home-rows.ts";
import { ThesisPages } from "./ThesisPages.tsx";
import { ThesisRow } from "./ThesisRow.tsx";
import type { CoinFigures } from "./thesis-view.ts";
import type { ThesesRead } from "./use-theses.ts";
import styles from "./theses.module.css";

/**
 * The theses on a coin's own page, where its price and its Buy already are: each result and each bag is worked out from
 * the one live price. `empty` stands in for the rows while none of the pages read so far has one to show.
 */
export function LiveTheses({ read, theses, devCallsign, empty }: Readonly<{ read: ThesesRead; theses: readonly ThesisCard[]; devCallsign: string | undefined; empty: string }>) {
  const coins = useThesisCoins(theses);
  const rows = useThesisRows(theses, coins);
  const nowMs = useNow(read.dataUpdatedAt, 30_000);
  const { figuresOf } = useRowFigures(rows, { window: HOME_DEFAULT_WINDOW, nowMs });
  const liveOf = ({ coin }: ThesisCard): CoinFigures | undefined => {
    const row = coins.get(boardCoinKey(coin))?.row;
    if (!row) return undefined;
    const figures = figuresOf(row);
    return { priceUsd: figures.priceUsd, marketCapUsd: marketCapOf(row, figures) };
  };
  return (
    <ThesisPages read={read}>
      {theses.length ? <div className={styles.onCoin}><ThesisList label="Theses">
        {theses.map((card) => <li key={card.thesis_id}><ThesisRow card={card} dev={card.author.callsign === devCallsign} figures={liveOf(card)} nowMs={nowMs} /></li>)}
      </ThesisList></div> : <EmptyState title={empty} />}
    </ThesisPages>
  );
}
