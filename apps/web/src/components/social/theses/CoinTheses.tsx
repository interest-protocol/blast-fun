"use client";

import { useMemo, type ReactNode } from "react";

import { HOME_DEFAULT_WINDOW } from "@blast/core/modules/social/contracts/home.ts";
import type { ThesisCard } from "@blast/core/web/contracts/coin-theses.ts";
import { PendingPanel } from "#web/components/blast-ui/PendingPanel.tsx";
import { ThesisList } from "#web/components/blast-ui/blocks/coin/ThesisPost.tsx";
import { useNow } from "#web/components/presale-pages/presales-client.ts";
import { hasFailed } from "#web/lib/query/failed-read.ts";

import { marketCapOf } from "../app-home/home-coin-view.ts";
import { boardCoinKey } from "../app-home/posts/posts-model.ts";
import { useThesisCoins } from "../app-home/posts/use-post-coins.ts";
import { useRowFigures } from "../app-home/use-home-rows.ts";
import { ThesesUnavailable, ThesisPages, type OlderPlace } from "./ThesisPages.tsx";
import { ThesisRow } from "./ThesisRow.tsx";
import { ThesisWriter } from "./ThesisWriter.tsx";
import { useThesisFeed, type ThesesRead } from "./use-theses.ts";
import styles from "./theses.module.css";

/**
 * A trading coin's theses: the box, what people wrote on the coin newest first, then the older theses, written on
 * trades. When the list can't be read the older ones stand alone; with none of those either, it says so beside Retry.
 */
export function TradingCoinTheses({ coinType, symbol, hasOlder, older }: Readonly<{
  coinType: string;
  symbol: string;
  /** There are older theses, or there may be. */
  hasOlder: boolean;
  /** The older theses as the whole tab, or under the box; `after` theses, only their own rows show. */
  older: (under?: OlderPlace) => ReactNode;
}>) {
  const { read, theses } = useThesisFeed("new", coinType);
  if (!theses) {
    if (!hasFailed(read)) return <PendingPanel label="Loading theses" />;
    return hasOlder ? older() : <ThesesUnavailable read={read} />;
  }
  return <>
    <ThesisWriter coinType={coinType} symbol={symbol} />
    {theses.length > 0 ? <CoinThesisList read={read} theses={theses} /> : null}
    {theses.length > 0 ? <div className={styles.after}>{older({ after: true })}</div> : older({ after: false })}
  </>;
}

/** Every row's result is worked out from the coin's one live price. */
function CoinThesisList({ read, theses }: Readonly<{ read: ThesesRead; theses: readonly ThesisCard[] }>) {
  const coins = useThesisCoins(theses);
  const row = coins.get(boardCoinKey(theses[0]!.coin))?.row;
  const nowMs = useNow(read.dataUpdatedAt, 30_000);
  const { figuresOf } = useRowFigures(useMemo(() => row ? [row] : [], [row]), { window: HOME_DEFAULT_WINDOW, nowMs });
  const figures = row && figuresOf(row);
  const live = figures && { priceUsd: figures.priceUsd, marketCapUsd: marketCapOf(row, figures) };
  return (
    <ThesisPages read={read}>
      <ThesisList label="Theses">
        {theses.map((card) => <li key={card.thesis_id}><ThesisRow card={card} figures={live} nowMs={nowMs} /></li>)}
      </ThesisList>
    </ThesisPages>
  );
}
