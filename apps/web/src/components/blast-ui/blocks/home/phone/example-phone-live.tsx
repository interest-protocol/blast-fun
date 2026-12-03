"use client";

/*
 * Client wrappers for the phone Home block examples: they hold the state a server-rendered
 * example cannot, and replay sample events so the live motion can be seen in the catalog.
 */
import { useEffect, useState } from "react";

import { PhoneTabs, type PhoneHomeTab, type PhoneTabsFilter, type PhoneTabsProps } from "./PhoneTabs.tsx";
import { PhoneTicker, type PhoneTickerBuy } from "./PhoneTicker.tsx";
import { TrendingBar, type TrendingScope, type TrendingTimeframe } from "./TrendingBar.tsx";

const BUYS: readonly PhoneTickerBuy[] = [
  { id: "b1", who: { name: "Nova", avatar: null, tone: "violet" }, verb: "bought", amount: 12.4, pay: "SUI", big: false, coin: { symbol: "MOON", name: "Paper Moon", href: "#moon", logo: null, tone: "neutral" } },
  { id: "b2", who: { name: "Reed", avatar: null, tone: "cyan" }, verb: "bought", amount: 420, pay: "SUI", big: true, coin: { symbol: "RAD", name: "Radial", href: "#rad", logo: null, tone: "cyan" } },
  { id: "b3", who: { name: "Ivy", avatar: null, tone: "warn" }, verb: "bought", amount: 64, pay: "USDC", big: false, coin: { symbol: "PICO", name: "Pico", href: "#pico", logo: null, tone: "warn" } },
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
    trending?: Readonly<{ timeframe: TrendingTimeframe; scope: TrendingScope }>;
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
  const [timeframe, setTimeframe] = useState<TrendingTimeframe>(trending?.timeframe ?? "1h");
  const [scope, setScope] = useState<TrendingScope>(trending?.scope ?? "all");
  const moved = tab !== start.tab || on !== start.filter.on;
  const filter: PhoneTabsFilter = moved && !onFilter
    ? { "aria-label": tab === "posts" ? "Tabs" : tab === "launches" ? `New filters${on ? ", set" : ""}` : "Filters", on, open: false, kind: tab === "posts" ? "tabs" : "filters" }
    : start.filter;
  return (
    <>
      <PhoneTabs
        {...start}
        filter={filter}
        onFilter={onFilter ?? (() => setOn((value) => !value))}
        onTab={setTab}
        onView={setView}
        tab={tab}
        tabs={["launches", "trending", "following", "posts"]}
        view={tab === "launches" ? view : null}
      />
      {tab === "trending" ? <TrendingBar onScope={setScope} onTimeframe={setTimeframe} scope={scope} timeframe={timeframe} /> : null}
    </>
  );
}
