"use client";

import { kitSlots } from "#web/components/blast-ui/kit/board-slots.ts";
import clsx from "clsx";
import { BoardAction } from "#web/components/blast-ui/kit/BoardAction.tsx";
import { useIdlePreparation } from "../../../RouteFeedback.tsx";
import { RouteLink as Link } from "../../../NavigationLink.tsx";
import type { ReactNode } from "react";

import { ChartCandlesIcon, HomeIcon, PlusIcon, SearchIcon, SwapIcon } from "../../../Icons.tsx";
import styles from "./PhoneTabBar.module.css";

export type PhoneTabBarProps = Readonly<{
  /** The page this bar sits on, drawn raised; null on pages that are not a tab. */
  current: "home" | "trade" | "search" | "launch" | null;
  homeHref: string;
  searchHref: string;
  /** Opens search over the page instead of following `searchHref` (the app's search sheet). */
  onSearch?: () => void;
  launchHref: string;
  /** The trade page. Without one, the same slot opens the swap sheet over the page. */
  tradeHref?: string | null;
  onSwap: () => void;
  swapOpen?: boolean;
  /** The last slot: `PhoneProfileMenu`, the profile ball with its menu. */
  profile: ReactNode;
}>;

/** The floating five-icon navigation bar, on the same fill as the phone's other controls. Each icon has a touch target at least 48 px tall. */
export function PhoneTabBar({ current, homeHref, searchHref, onSearch, launchHref, tradeHref, onSwap, swapOpen = false, profile }: PhoneTabBarProps) {
  const prefetchLaunch = useIdlePreparation();
  return (
    <nav data-shell-tabbar="" aria-label="Main" className={styles.bar}>
      <Link aria-current={current === "home" ? "page" : undefined} aria-label="Home" className={clsx(kitSlots.tab, styles.tab)} href={homeHref}>
        <HomeIcon size={24} />
      </Link>
      {tradeHref ? (
        <Link aria-current={current === "trade" ? "page" : undefined} aria-label="Trade" className={clsx(kitSlots.tab, styles.tab)} href={tradeHref}>
          <ChartCandlesIcon size={24} />
        </Link>
      ) : (
        <BoardAction surface="tab" aria-expanded={swapOpen} aria-haspopup="dialog" aria-label="Swap" className={styles.tab} onClick={onSwap}>
          <SwapIcon size={24} />
        </BoardAction>
      )}
      <Link aria-current={current === "launch" ? "page" : undefined} aria-label="Launch a coin" className={kitSlots.launchTab} data-header-launch="" href={launchHref} prefetch={prefetchLaunch}>
        <span aria-hidden="true" className="tab-ln-c"><PlusIcon size={26} strokeWidth={2.4} /></span>
      </Link>
      {onSearch ? (
        <BoardAction surface="tab" aria-haspopup="dialog" aria-label="Search" className={styles.tab} onClick={onSearch}>
          <SearchIcon size={24} />
        </BoardAction>
      ) : (
        <Link aria-current={current === "search" ? "page" : undefined} aria-label="Search" className={clsx(kitSlots.tab, styles.tab)} href={searchHref}>
          <SearchIcon size={24} />
        </Link>
      )}
      {profile}
    </nav>
  );
}
