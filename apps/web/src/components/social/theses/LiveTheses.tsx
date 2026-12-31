"use client";

import type { ThesisCard } from "@blast/core/web/contracts/coin-theses.ts";
import { EmptyState } from "#web/components/blast-ui/EmptyState.tsx";
import { ThesisList } from "#web/components/blast-ui/blocks/coin/ThesisPost.tsx";

import { useCoinFigures } from "../app-home/posts/use-coin-figures.ts";
import { ThesisPages } from "./ThesisPages.tsx";
import { ThesisRow } from "./ThesisRow.tsx";
import type { ThesesRead } from "./use-theses.ts";
import styles from "./theses.module.css";

/**
 * The theses on a coin's own page, where its price and its Buy already are: each result and each bag is worked out from
 * the one live price. `empty` stands in for the rows while none of the pages read so far has one to show.
 */
export function LiveTheses({ read, theses, devCallsign, empty }: Readonly<{ read: ThesesRead; theses: readonly ThesisCard[]; devCallsign: string | undefined; empty: string }>) {
  const { figures, nowMs } = useCoinFigures(theses[0]?.coin ?? null, read.dataUpdatedAt);
  return (
    <ThesisPages read={read}>
      {theses.length ? <div className={styles.onCoin}><ThesisList label="Theses">
        {theses.map((card) => <li key={card.thesis_id}><ThesisRow card={card} dev={card.author.callsign === devCallsign} figures={figures} nowMs={nowMs} /></li>)}
      </ThesisList></div> : <EmptyState title={empty} />}
    </ThesisPages>
  );
}
