"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { coinDisplayAlias } from "@blast/core/modules/social/portfolio/core-coins.ts";
import { compactVestingAmount } from "#web/lib/vesting/amount-display.ts";
import { lockedCoins } from "#web/lib/vesting/discovery.ts";
import type { DirectoryRow } from "#web/lib/vesting/directory.ts";
import { CoinMark } from "../../CoinMark.tsx";
import { SkeletonBox, SkeletonRegion } from "../../Skeleton.tsx";
import { IntentLink } from "../../NavigationLink.tsx";
import { useReducedMotion } from "../../use-shell-prefs.ts";
import { IconButton } from "../../kit/IconButton.tsx";
import { LockIcon, ScheduleIcon } from "../../kit/icons.tsx";
import styles from "./VestingCarousel.module.css";

function move(strip: HTMLDivElement, direction: number, reduced: boolean) {
  const max = strip.scrollWidth - strip.clientWidth;
  const step = strip.children[1]?.getBoundingClientRect().left;
  if (max < 2 || step === undefined || !strip.firstElementChild) return;
  const width = step - strip.firstElementChild.getBoundingClientRect().left;
  const left = direction > 0 && strip.scrollLeft >= max - 1 ? 0 :
    direction < 0 && strip.scrollLeft <= 1 ? max : strip.scrollLeft + direction * width;
  strip.scrollTo({ left, behavior: reduced ? "instant" : "smooth" });
}

export function VestingCarouselPending() {
  return <SkeletonRegion className={styles.carousel} label="Loading locked coins">
    <div className={styles.strip}>
      {[1, 2, 3, 4].map(key => <SkeletonBox key={key} className={styles.placeholder} />)}
    </div>
  </SkeletonRegion>;
}

export function VestingCarousel({ rows, now, more }: Readonly<{
  rows: readonly DirectoryRow[]; now: bigint; more: boolean;
}>) {
  const coins = useMemo(() => lockedCoins(rows, now), [rows, now]);
  const ref = useRef<HTMLDivElement>(null);
  const reduced = useReducedMotion();
  const [paused, setPaused] = useState(false);
  const [overflow, setOverflow] = useState(false);
  useEffect(() => {
    const strip = ref.current;
    if (!strip) return;
    const observer = new ResizeObserver(() => setOverflow(strip.scrollWidth > strip.clientWidth + 1));
    observer.observe(strip);
    return () => observer.disconnect();
  }, [coins.length]);
  useEffect(() => {
    const strip = ref.current;
    if (!strip || !overflow || reduced || paused) return;
    const timer = window.setInterval(() => {
      if (document.hidden || strip.matches(":hover, :focus-within")) return;
      const rect = strip.getBoundingClientRect();
      if (rect.bottom > 0 && rect.top < window.innerHeight) move(strip, 1, false);
    }, 6000);
    return () => window.clearInterval(timer);
  }, [overflow, paused, reduced, coins.length]);
  if (!coins.length) return null;
  function step(direction: number) {
    setPaused(true);
    if (ref.current) move(ref.current, direction, reduced);
  }
  return <section aria-label="Locked by coin" aria-roledescription="carousel" className={styles.carousel}>
    <div className={styles.strip} ref={ref} onPointerDown={() => setPaused(true)}
      onFocus={() => setPaused(true)} onWheel={event => { if (event.deltaX) setPaused(true); }}>
      {coins.map(({ coin, locked, path }) => {
        const symbol = coinDisplayAlias(coin.coin_type)?.symbol ?? coin.coin_symbol ?? coin.coin_type.split("::").at(-1);
        return <IntentLink key={coin.coin_type} className={styles.tile} title={coin.coin_type}
          href={"/vesting?coin=" + encodeURIComponent(coin.coin_type)}>
          <span className={styles.name}>
            <CoinMark showInitial coin={{ key: coin.coin_type, symbol, iconUrl: coin.coin_icon_url }} size={32} />
            <b>{symbol}</b><ScheduleIcon name="open" />
          </span>
          <span className={styles.caption}><LockIcon />{more ? "Locked · loaded" : "Locked"}</span>
          <span className={styles.value}>
            <strong>{compactVestingAmount(locked, coin.coin_decimals)}</strong>
            {path && <svg viewBox="0 0 78 36" aria-hidden="true">
              <path d={path} fill="none" stroke="currentColor" strokeWidth="2" strokeLinejoin="round" />
              <circle cx="74" cy="2" r="2" fill="currentColor" />
            </svg>}
          </span>
        </IntentLink>;
      })}
    </div>
    {overflow && <div className={styles.controls}>
      <IconButton square tone="plain" size="lg" aria-label="Previous coin" onClick={() => step(-1)}><ScheduleIcon name="open" /></IconButton>
      {!reduced && <IconButton square tone="plain" size="lg" aria-label={paused ? "Play carousel" : "Pause carousel"} onClick={() => setPaused(!paused)}>
        <ScheduleIcon name={paused ? "play" : "pause"} />
      </IconButton>}
      <IconButton square tone="plain" size="lg" aria-label="Next coin" onClick={() => step(1)}><ScheduleIcon name="open" /></IconButton>
    </div>}
  </section>;
}
