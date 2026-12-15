"use client";

import { kitSlots } from "#web/components/blast-ui/kit/board-slots.ts";
import clsx from "clsx";
import { BoardAction } from "#web/components/blast-ui/kit/BoardAction.tsx";
import { useIdleLaunchPrefetch } from "../../../RouteFeedback.tsx";
import { RouteLink as Link } from "../../../NavigationLink.tsx";
import type { ReactNode } from "react";

import { Glass } from "../../../kit/Glass.tsx";
import { LaunchPlus, TabGlyph } from "./phone-icons.tsx";
import styles from "./PhoneTabBar.module.css";

export type PhoneTabBarProps = Readonly<{
  /** The page this bar sits on, drawn raised; null on pages that are not a tab. */
  current: "home" | "search" | "launch" | null;
  homeHref: string;
  searchHref: string;
  /** Opens search over the page instead of following `searchHref` (the app's search sheet). */
  onSearch?: () => void;
  launchHref: string;
  /** Swap opens its sheet over the page. */
  onSwap: () => void;
  swapOpen?: boolean;
  /** The last slot: `PhoneProfileMenu`, the profile ball with its menu. */
  profile: ReactNode;
}>;

/** The floating five-icon navigation bar. Each icon has a 48 px tall touch target. */
export function PhoneTabBar({ current, homeHref, searchHref, onSearch, launchHref, onSwap, swapOpen = false, profile }: PhoneTabBarProps) {
  const prefetchLaunch = useIdleLaunchPrefetch();
  return (
    <Glass data-shell-tabbar="" aria-label="Main" className={clsx(kitSlots.tabBar, styles.bar)} render={<nav />} weight="thick">
      <Link aria-current={current === "home" ? "page" : undefined} aria-label="Home" className={clsx(kitSlots.tab, styles.tab)} href={homeHref}>
        <TabGlyph current={current === "home"} kind="home" />
      </Link>
      <BoardAction surface="tab" aria-expanded={swapOpen} aria-haspopup="dialog" aria-label="Swap" className={styles.tab} onClick={onSwap}>
        <TabGlyph kind="swap" />
      </BoardAction>
      <Link aria-current={current === "launch" ? "page" : undefined} aria-label="Launch a coin" className={kitSlots.launchTab} data-header-launch="" href={launchHref} prefetch={prefetchLaunch}>
        <span aria-hidden="true" className="tab-ln-c"><LaunchPlus /></span>
      </Link>
      {onSearch ? (
        <BoardAction surface="tab" aria-haspopup="dialog" aria-label="Search" className={styles.tab} onClick={onSearch}>
          <TabGlyph kind="search" />
        </BoardAction>
      ) : (
        <Link aria-current={current === "search" ? "page" : undefined} aria-label="Search" className={clsx(kitSlots.tab, styles.tab)} href={searchHref}>
          <TabGlyph kind="search" />
        </Link>
      )}
      {profile}
    </Glass>
  );
}
