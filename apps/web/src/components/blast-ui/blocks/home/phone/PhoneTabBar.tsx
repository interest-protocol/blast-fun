"use client";

import { Button } from "@base-ui/react/button";
import Link from "next/link";
import type { ReactNode } from "react";

import { Glass } from "../../../kit/Glass.tsx";
import { LaunchPlus, MenuBolt, TabGlyph } from "./phone-icons.tsx";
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
  quickAmount?: Readonly<{ amount: string; coin: "SUI" | "USDC"; low: boolean; onOpen: () => void }>;
  /** The last slot: `PhoneProfileMenu`, the profile ball with its menu. */
  profile: ReactNode;
}>;

/**
 * The phone's floating bottom bar on glass: Home, Swap, the pink Launch button, Search and the
 * profile ball. Each is a 48 px target carrying its word under its glyph.
 *
 * The words are the point of the bar: a row of bare glyphs leaves Swap and the profile ball to be
 * guessed at, and Swap is the one action that has to stay a single press away. They fit inside the
 * 48 px tab the bar already had, so the bar stays 60 px and nothing above it moves. The raised
 * Launch button keeps no word: it is the one slot nobody misreads.
 */
export function PhoneTabBar({ current, homeHref, searchHref, onSearch, launchHref, onSwap, swapOpen = false, quickAmount, profile }: PhoneTabBarProps) {
  return (
    <Glass aria-label="Main" className={styles.bar} data-quick-amount={quickAmount !== undefined || undefined} render={<nav />}>
      <Link aria-current={current === "home" ? "page" : undefined} aria-label="Home" className={`tab press ${styles.tab}`} href={homeHref}>
        <TabGlyph current={current === "home"} kind="home" />
        <b aria-hidden="true" className="tab-w">Home</b>
      </Link>
      <Button aria-expanded={swapOpen} aria-haspopup="dialog" aria-label="Swap" className={`tab press ${styles.tab}`} onClick={onSwap}>
        <TabGlyph kind="swap" />
        <b aria-hidden="true" className="tab-w">Swap</b>
      </Button>
      <Link aria-label="Launch a coin" className="tab-ln" href={launchHref}>
        <span aria-hidden="true" className="tab-ln-c"><LaunchPlus /></span>
      </Link>
      {onSearch ? (
        <Button aria-haspopup="dialog" aria-label="Search" className={`tab press ${styles.tab}`} onClick={onSearch}>
          <TabGlyph kind="search" />
          <b aria-hidden="true" className="tab-w">Search</b>
        </Button>
      ) : (
        <Link aria-current={current === "search" ? "page" : undefined} aria-label="Search" className={`tab press ${styles.tab}`} href={searchHref}>
          <TabGlyph kind="search" />
          <b aria-hidden="true" className="tab-w">Search</b>
        </Link>
      )}
      {quickAmount ? (
        <Button
          aria-haspopup="dialog"
          aria-label={`Quick buy amount, ${quickAmount.amount} ${quickAmount.coin}. Change`}
          className={`tab press ${styles.tab} ${styles.quickAmount}`}
          data-low={quickAmount.low || undefined}
          onClick={quickAmount.onOpen}
        >
          <span aria-hidden="true" className={`num ${styles.amount}`}>{quickAmount.amount}</span>
          <b aria-hidden="true" className={`tab-w ${styles.unit}`}><MenuBolt />{quickAmount.coin}</b>
        </Button>
      ) : null}
      {profile}
    </Glass>
  );
}
