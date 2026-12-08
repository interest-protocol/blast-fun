"use client";

import { Button } from "@base-ui/react/button";
import { RouteLink as Link } from "../../../NavigationLink.tsx";
import type { ReactNode } from "react";

import { Glass } from "../../../kit/Glass.tsx";
import { LaunchPlus, TabGlyph } from "./phone-icons.tsx";
import styles from "./PhoneTabBar.module.css";

export type PhoneTabBarProps = Readonly<{
  /** The page this bar sits on, drawn raised; null on pages that are not a tab. */
  current: "home" | "search" | null;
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
  return (
    <Glass aria-label="Main" className={`glass-bar ${styles.bar}`} render={<nav />} weight="thick">
      <Link aria-current={current === "home" ? "page" : undefined} aria-label="Home" className={`tab press ${styles.tab}`} href={homeHref}>
        <TabGlyph current={current === "home"} kind="home" />
      </Link>
      <Button aria-expanded={swapOpen} aria-haspopup="dialog" aria-label="Swap" className={`tab press ${styles.tab}`} onClick={onSwap}>
        <TabGlyph kind="swap" />
      </Button>
      <Link aria-label="Launch a coin" className="tab-ln" data-header-launch="" href={launchHref} prefetch>
        <span aria-hidden="true" className="tab-ln-c"><LaunchPlus /></span>
      </Link>
      {onSearch ? (
        <Button aria-haspopup="dialog" aria-label="Search" className={`tab press ${styles.tab}`} onClick={onSearch}>
          <TabGlyph kind="search" />
        </Button>
      ) : (
        <Link aria-current={current === "search" ? "page" : undefined} aria-label="Search" className={`tab press ${styles.tab}`} href={searchHref}>
          <TabGlyph kind="search" />
        </Link>
      )}
      {profile}
    </Glass>
  );
}
