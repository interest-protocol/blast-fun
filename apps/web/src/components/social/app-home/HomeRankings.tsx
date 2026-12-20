"use client";

import { useState } from "react";
import { Ticker } from "#web/components/blast-ui/Ticker.tsx";
import { HOME_PAGE_DEFAULT, type HomeTrendingWindow } from "@blast/core/modules/social/contracts/home.ts";

import { KitButton } from "#web/components/blast-ui/kit/KitButton.tsx";

import { coinPagePath } from "@blast/core/modules/launchpad-coin/page-key.ts";
import { IntentLink } from "#web/components/blast-ui/NavigationLink.tsx";
import { homeCoinHref, homeCoinKey } from "../coin-home/home-model.ts";
import { useTrendingPage } from "./use-trending-page.ts";
import styles from "./AppHomeScreen.module.css";

export function HomeRankings({ trading, window }: { trading: boolean; window: HomeTrendingWindow }) {
  const page = useTrendingPage(window, "trending", HOME_PAGE_DEFAULT, true, trading);
  const leaders = page.entries.slice(0, 10);
  const [held, setHeld] = useState<typeof leaders | null>(null);
  const hold = () => {
    if (leaders.length) setHeld((current) => current ?? leaders);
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
    {(held ?? leaders).map((coin, i) =>
      <IntentLink key={homeCoinKey(coin)} href={homeCoinHref("activity" in coin ? coin : { ...coin, launch_id: null }) ?? coinPagePath(coin.coin_type)}>
        <span>#{i + 1}</span> <b dir="auto"><Ticker bare symbol={coin.symbol} /></b>
      </IntentLink>)}
    {!held && (page.failed ? <KitButton variant="text" type="button" onClick={() => void page.refetch()}>Retry Top 10</KitButton>
      : !page.entries.length && <span role="status">{page.loading ? "Loading Top 10…" : "No trending coins"}</span>)}
  </nav>;
}
