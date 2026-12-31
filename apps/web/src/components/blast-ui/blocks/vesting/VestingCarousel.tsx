"use client";

import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { vestingPath } from "@blast/core/modules/vesting/model.ts";
import { HIDDEN_AMOUNT, shortAddress } from "@blast/core/web/format.ts";
import { coinDisplayAlias } from "@blast/core/modules/social/coins/coin-catalog.ts";
import { compactVestingAmount } from "#web/lib/vesting/amount-display.ts";
import { lockedSchedules } from "#web/lib/vesting/discovery.ts";
import { developerRole, ownSchedule, type DirectoryRow } from "#web/lib/vesting/directory.ts";
import { CoinMark } from "../../CoinMark.tsx";
import { SkeletonBox, SkeletonRegion } from "../../Skeleton.tsx";
import { IntentLink } from "../../NavigationLink.tsx";
import { useReducedMotion } from "../../use-shell-prefs.ts";
import { Tag } from "../../kit/Tag.tsx";
import { IconButton } from "../../kit/IconButton.tsx";
import { LockIcon, ScheduleIcon } from "../../Icons.tsx";
import styles from "./VestingCarousel.module.css";

const arrows = { "Dev created and receives": "⇄", "Dev created": "→", "Dev receives": "←" } as const;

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
    <div className={styles.controls} />
  </SkeletonRegion>;
}

export function VestingCarousel({ rows, now, wallet = null, hidden = false }: Readonly<{
  rows: readonly DirectoryRow[]; now: bigint; wallet?: string | null;
  /** The reader hides their amounts: the schedules of their own wallet show none. */ hidden?: boolean;
}>) {
  const coins = useMemo(() => lockedSchedules(rows, now), [rows, now]);
  const ref = useRef<HTMLDivElement>(null);
  const reduced = useReducedMotion();
  const [paused, setPaused] = useState(false);
  const [overflow, setOverflow] = useState(false);
  // Measured before the first paint: the buttons take their column from the tiles.
  useLayoutEffect(() => {
    const strip = ref.current;
    if (!strip) return;
    const measure = () => setOverflow(strip.scrollWidth > strip.clientWidth + 1);
    measure();
    const observer = new ResizeObserver(measure);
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
  return <section aria-label="Locked schedules" aria-roledescription="carousel" className={styles.carousel}>
    <div className={styles.strip} ref={ref} onPointerDown={() => setPaused(true)}
      onFocus={() => setPaused(true)} onWheel={event => { if (event.deltaX) setPaused(true); }}>
      {coins.map(({ row: coin, locked, path }) => {
        const symbol = coinDisplayAlias(coin.coin_type)?.symbol ?? coin.coin_symbol ?? coin.coin_type.split("::").at(-1);
        const role = developerRole(coin);
        const masked = hidden && ownSchedule(coin, wallet);
        const amount = masked ? HIDDEN_AMOUNT : compactVestingAmount(locked, coin.coin_decimals);
        return <IntentLink key={coin.schedule_id} className={styles.tile} title={coin.coin_type}
          aria-label={`${masked ? "Hidden amount of" : amount} ${symbol} locked · ${role ? role + " · " : ""}Schedule ${shortAddress(coin.schedule_id, 6, 4)}`}
          href={vestingPath(coin.schedule_id)}>
          <span className={styles.name}>
            <CoinMark coin={{ key: coin.coin_type, symbol, iconUrl: coin.coin_icon_url }} size={32} />
            <b>{symbol}</b><ScheduleIcon name="open" />
          </span>
          <span className={styles.caption}><LockIcon />Locked
            {role && <span title={role}><Tag variant="live">DEV {arrows[role]}</Tag></span>}
          </span>
          <span className={styles.value}>
            <strong>{amount}</strong>
            {path && <svg viewBox="0 0 78 36" aria-hidden="true">
              <path d={path} fill="none" stroke="currentColor" strokeWidth="2" strokeLinejoin="round" />
              <circle cx="74" cy="2" r="2" fill="currentColor" />
            </svg>}
          </span>
        </IntentLink>;
      })}
    </div>
    {overflow && <div className={styles.controls}>
      <IconButton square tone="plain" size="lg" aria-label="Previous schedule" onClick={() => step(-1)} steps><ScheduleIcon name="open" /></IconButton>
      {!reduced && <IconButton square tone="plain" size="lg" aria-label={paused ? "Play carousel" : "Pause carousel"} onClick={() => setPaused(!paused)}>
        <ScheduleIcon name={paused ? "play" : "pause"} />
      </IconButton>}
      <IconButton square tone="plain" size="lg" aria-label="Next schedule" onClick={() => step(1)} steps><ScheduleIcon name="open" /></IconButton>
    </div>}
  </section>;
}
