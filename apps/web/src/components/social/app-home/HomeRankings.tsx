"use client";

import { useState, type ReactNode } from "react";
import { PaidMark, PaidTrending, usePaidCoin } from "#web/components/blast-ui/blocks/home/PaidMark.tsx";
import { Ticker } from "#web/components/blast-ui/Ticker.tsx";
import { HOME_PAGE_DEFAULT, type HomeTrendingWindow } from "@blast/core/modules/social/contracts/home.ts";

import { KitButton } from "#web/components/blast-ui/kit/KitButton.tsx";

import { coinPagePath } from "@blast/core/modules/launchpad-coin/page-key.ts";
import { IntentLink } from "#web/components/blast-ui/NavigationLink.tsx";
import { homeCoinHref, homeCoinKey } from "../coin-home/home-model.ts";
import { useTrendingPage } from "./use-trending-page.ts";
import styles from "./AppHomeScreen.module.css";

function RankItem({ coinKey, children }: Readonly<{ coinKey: string; children: ReactNode }>) {
  const paid = usePaidCoin(coinKey);
  return <span className={styles.rankItem}>
    <span>{children}</span>
    {paid && <PaidMark />}
  </span>;
}

export function HomeRankings({ trading, window, nowMs }: { nowMs: number; trading: boolean; window: HomeTrendingWindow }) {
  const page = useTrendingPage(window, "trending", HOME_PAGE_DEFAULT, true, trading);
  const leaders = page.entries.slice(0, 10);
  // Freeze disclosure and order together. The boundary clock still retires
  // an expired mark while the pointer or focus keeps this strip stationary.
  const latest = { leaders, promoted: page.promoted, window };
  const [held, setHeld] = useState<typeof latest | null>(null);
  const shown = held?.window === window ? held : latest;
  const hold = () => {
    if (leaders.length) setHeld(shown);
  };
  return <nav className={styles.rankings} aria-label="Top 10 trending coins"
    onPointerEnter={hold}
    onPointerLeave={(event) => {
      if (!event.currentTarget.matches(":focus-within")) setHeld(null);
    }}
    onFocus={hold}
    onBlur={(event) => {
      if (!event.currentTarget.contains(event.relatedTarget) && !event.currentTarget.matches(":hover")) setHeld(null);
    }}>
    <PaidTrending until={shown.promoted} nowMs={Math.max(nowMs, page.promotionClock)}>
      {shown.leaders.map((coin, i) => <RankItem coinKey={homeCoinKey(coin)} key={homeCoinKey(coin)}>
        <IntentLink href={homeCoinHref("activity" in coin ? coin : { ...coin, launch_id: null }) ?? coinPagePath(coin.coin_type)}>
          <span>#{i + 1}</span> <b dir="auto"><Ticker bare symbol={coin.symbol} /></b>
        </IntentLink>
      </RankItem>)}
    </PaidTrending>
    {shown === latest && (page.failed ? <KitButton variant="text" type="button" onClick={() => void page.refetch()}>Retry Top 10</KitButton>
      : !page.entries.length && <span role="status">{page.loading ? "Loading Top 10…" : "No trending coins"}</span>)}
  </nav>;
}
