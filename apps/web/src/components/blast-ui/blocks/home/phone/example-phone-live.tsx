"use client";

/*
 * Client wrappers for the phone Home block examples: they hold the state a server-rendered
 * example cannot, and replay sample events so the live motion can be seen in the catalog.
 */
import { useEffect, useState } from "react";

import { PhoneTabs, type PhoneHomeTab, type PhoneTabsFilter, type PhoneTabsProps } from "./PhoneTabs.tsx";
import { PhoneTicker, type PhoneTickerBuy } from "./PhoneTicker.tsx";
import { EXAMPLE_HINTS } from "../example-ticker-hints.ts";
import type { TickerHintView } from "../ticker-hint.ts";
import { TrendingBar, type TrendingScope, type TrendingTimeframe } from "./TrendingBar.tsx";

const BUYS: readonly PhoneTickerBuy[] = [
  { id: "b1", who: { name: "Nova", avatar: null, tone: "buyer-violet" }, verb: "bought", amount: 12.4, pay: "SUI", big: false, coin: { symbol: "MOON", name: "Paper Moon", href: "#moon", logo: null, tone: "neutral" } },
  { id: "b2", who: { name: "Reed", avatar: null, tone: "buyer-cyan" }, verb: "bought", amount: 420, pay: "SUI", big: true, coin: { symbol: "RAD", name: "Radial", href: "#rad", logo: null, tone: "cyan" } },
  { id: "b3", who: { name: "Ivy", avatar: null, tone: "buyer-gold" }, verb: "bought", amount: 64, pay: "USDC", big: false, coin: { symbol: "PICO", name: "Pico", href: "#pico", logo: null, tone: "warn" } },
];

/** The ticker taking a sample buy every two seconds: the slide, the green flash, gold for a big one. */
export function LiveTickerExample({ first }: Readonly<{ first: PhoneTickerBuy }>) {
  const [n, setN] = useState(0);
  useEffect(() => {
    const timer = setInterval(() => setN((value) => value + 1), 2000);
    return () => clearInterval(timer);
  }, []);
  return <PhoneTicker buy={n ? BUYS[(n - 1) % BUYS.length]! : first} />;
}

/** The hint lifecycle, one step every 3 s: a trade, a market event takes the pill, a stronger one follows, then the trade again. */
const HINT_STEPS: readonly (TickerHintView | null)[] = [null, EXAMPLE_HINTS[3]!, EXAMPLE_HINTS[0]!, null];

export function HintLifecycleExample({ first }: Readonly<{ first: PhoneTickerBuy }>) {
  const [hint, setHint] = useState<TickerHintView | null>(null);
  useEffect(() => {
    let step = 0;
    const timer = setInterval(() => {
      step = (step + 1) % HINT_STEPS.length;
      const shown = HINT_STEPS[step];
      setHint(shown ? { ...shown, expiresAt: Date.now() + 3_000 } : null);
    }, 3_000);
    return () => clearInterval(timer);
  }, []);
  return <PhoneTicker buy={first} hint={hint} />;
}

/** No buy yet, then the first one lands after 1.5 s: the slot must already be there, so nothing below moves. */
export function ArrivingTickerExample({ first }: Readonly<{ first: PhoneTickerBuy }>) {
  const [buy, setBuy] = useState<PhoneTickerBuy | null>(null);
  useEffect(() => {
    const timer = setTimeout(() => setBuy(first), 1500);
    return () => clearTimeout(timer);
  }, [first]);
  return <PhoneTicker buy={buy} />;
}

type TabsStart = Omit<PhoneTabsProps, "onTab" | "onView" | "onFilter" | "tabs" | "filter"> &
  Readonly<{
    filter: PhoneTabsFilter;
    trending?: Readonly<{ timeframe: TrendingTimeframe; scope?: TrendingScope; following?: Readonly<{ on: boolean; signedOut?: boolean }> }>;
    /** The screen owns the filter button (it opens the Filters sheet): `filter` stays as given. */
    onFilter?: () => void;
  }>;

/**
 * The tab row (and Trending's bar on Trending) starting from a given state and operable from
 * there: pick a tab, flip list/grid, and the filter button toggles its dot.
 */
export function TabsExample({ trending, onFilter, ...start }: TabsStart) {
  const [tab, setTab] = useState<PhoneHomeTab>(start.tab);
  const [view, setView] = useState<"list" | "grid">(start.view ?? "list");
  const [on, setOn] = useState(start.filter.on);
  const moved = tab !== start.tab || on !== start.filter.on;
  const filter: PhoneTabsFilter = moved && !onFilter ? movedFilter(tab, on) : start.filter;
  return (
    <>
      <PhoneTabs
        {...start}
        filter={filter}
        onFilter={onFilter ?? (() => setOn((value) => !value))}
        onTab={setTab}
        onView={setView}
        tab={tab}
        tabs={["launches", "trending", "posts"]}
        view={tab === "launches" ? view : null}
      />
      {tab === "trending" ? <ExampleTrendingBar trending={trending} /> : null}
    </>
  );
}

/** The filter button after a tab or filter change in the example. */
function movedFilter(tab: PhoneHomeTab, on: boolean): PhoneTabsFilter {
  if (tab === "posts") return { "aria-label": "Tabs", on, open: false, kind: "tabs" };
  return { "aria-label": tab === "launches" ? `New filters${on ? ", set" : ""}` : "Filters", on, open: false, kind: "filters" };
}

/** Trending's bar, operable: with `following`, Home's bar (1h and 24h and the Following chip; signed out, a press would open sign-in). */
function ExampleTrendingBar({ trending }: Readonly<{ trending: TabsStart["trending"] }>) {
  const [timeframe, setTimeframe] = useState<TrendingTimeframe>(trending?.timeframe ?? "1h");
  const [scope, setScope] = useState<TrendingScope>(trending?.scope ?? "all");
  const [following, setFollowing] = useState(trending?.following?.on ?? false);
  // As Home: Following reads 1h or 24h, the one covering the pick; the other windows stay in place, unpickable.
  const shown = following ? (timeframe === "6h" || timeframe === "24h" ? "24h" : "1h") : timeframe;
  return trending?.following
    ? <TrendingBar following={{ on: following, signedOut: trending.following.signedOut, onPress: () => { if (!trending.following?.signedOut) setFollowing((on) => !on); } }}
      onTimeframe={setTimeframe} timeframe={shown} unavailable={following ? ["1m", "5m", "6h"] : undefined} />
    : <TrendingBar onScope={setScope} onTimeframe={setTimeframe} scope={scope} timeframe={timeframe} />;
}
