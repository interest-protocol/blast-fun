"use client";

import { useMemo } from "react";

import { HOME_DEFAULT_WINDOW } from "@blast/core/modules/social/contracts/home.ts";
import type { ThesisCard } from "@blast/core/web/contracts/coin-theses.ts";
import { ThesisList } from "#web/components/blast-ui/blocks/coin/ThesisPost.tsx";
import { usePhoneLayout } from "#web/components/blast-ui/use-shell-prefs.ts";
import { useNow } from "#web/components/presale-pages/presales-client.ts";

import { marketCapOf } from "../app-home/home-coin-view.ts";
import { boardCoinKey } from "../app-home/posts/posts-model.ts";
import { useThesisCoins } from "../app-home/posts/use-post-coins.ts";
import { useRowFigures } from "../app-home/use-home-rows.ts";
import { ThesisPages } from "./ThesisPages.tsx";
import { ThesisRow } from "./ThesisRow.tsx";
import type { CoinFigures } from "./thesis-view.ts";
import type { ThesesRead } from "./use-theses.ts";

/** Theses on a page of their own coin or author: each result is worked out from its coin's one live price. `named` where the page is not the coin's. */
export function LiveTheses({ read, theses, named = false }: Readonly<{ read: ThesesRead; theses: readonly ThesisCard[]; named?: boolean }>) {
  const frame = usePhoneLayout() ? "phone" : "desktop";
  const coins = useThesisCoins(theses);
  const rows = useMemo(() => [...new Set(theses.flatMap(({ coin }) => coins.get(boardCoinKey(coin))?.row ?? []))], [theses, coins]);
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
      <ThesisList label="Theses">
        {theses.map((card) => <li key={card.thesis_id}><ThesisRow card={card} coin={named ? { frame } : undefined} figures={liveOf(card)} nowMs={nowMs} /></li>)}
      </ThesisList>
    </ThesisPages>
  );
}
