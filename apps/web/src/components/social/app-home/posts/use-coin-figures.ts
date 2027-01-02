"use client";

import { useMemo } from "react";
import { HOME_DEFAULT_WINDOW } from "@blast/core/modules/social/contracts/home.ts";
import { useNow } from "#web/components/presale-pages/presales-client.ts";
import { marketCapOf } from "../home-coin-view.ts";
import { useRowFigures } from "../use-home-rows.ts";
import { boardCoinKey } from "./posts-model.ts";
import { useThesisCoins, useThesisRows, type CoinKey } from "./use-post-coins.ts";

/** One coin's live price and market cap, for a list on that coin's own page. Undefined until they are read. */
export function useCoinFigures(coin: CoinKey | null, since: number) {
  const { coin_type, presale_id } = coin ?? { coin_type: null, presale_id: null };
  const asked = useMemo(() => coin_type === null ? [] : [{ coin: { coin_type, presale_id } }], [coin_type, presale_id]);
  const coins = useThesisCoins(asked);
  const rows = useThesisRows(asked, coins);
  const nowMs = useNow(since, 30_000);
  const { figuresOf } = useRowFigures(rows, { window: HOME_DEFAULT_WINDOW, nowMs });
  const row = asked[0] && coins.get(boardCoinKey(asked[0].coin))?.row;
  if (!row) return { nowMs, figures: undefined };
  const figures = figuresOf(row);
  return { nowMs, figures: { priceUsd: figures.priceUsd, marketCapUsd: marketCapOf(row, figures) } };
}
