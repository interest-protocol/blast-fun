"use client";

/*
 * Client wrappers for the phone list examples: they hold the lane, the quick buy in flight and
 * the bought counts, so the examples can be operated in the catalog like the screen.
 */
import { useEffect, useRef, useState } from "react";

import type { TradePop } from "../desktop/coin.ts";
import type { PhoneCoin, PhoneLane, PhoneQuickBuy } from "./coin.ts";
import { BOARD_GRADUATED, BOARD_GRADUATING, BOARD_NEW } from "./example-phone-coins.ts";
import { PhoneCoinCard } from "./PhoneCoinCard.tsx";
import { PhoneCoinRow } from "./PhoneCoinRow.tsx";
import { PhoneListCard } from "./PhoneListCard.tsx";

const LANES: ReadonlyArray<Readonly<{ lane: PhoneLane; label: string; coins: readonly PhoneCoin[] }>> = [
  { lane: "new", label: "New", coins: BOARD_NEW },
  { lane: "graduating", label: "Graduating", coins: BOARD_GRADUATING },
  // Keep one lane short so the end of the list stays visible when swiping between stages.
  { lane: "graduated", label: "Graduated", coins: BOARD_GRADUATED.slice(0, 3) },
];

const TEN_SUI: PhoneQuickBuy = { amount: "10", coin: "SUI", enough: true, signs: true };

/** A sample buy takes this long to land, then its row wobbles. */
const BUY_MS = 900;

/** Quick buy as the screen runs it: one buy in flight per coin, a wobble when it lands. */
function useQuickBuys() {
  const [busy, setBusy] = useState<ReadonlySet<string>>(new Set());
  const [bought, setBought] = useState<Readonly<Record<string, number>>>({});
  const timers = useRef<ReturnType<typeof setTimeout>[]>([]);
  useEffect(() => () => timers.current.forEach(clearTimeout), []);
  const onQuickBuy = (coin: PhoneCoin) => {
    setBusy((now) => new Set(now).add(coin.key));
    timers.current.push(setTimeout(() => {
      setBusy((now) => {
        const next = new Set(now);
        next.delete(coin.key);
        return next;
      });
      setBought((now) => ({ ...now, [coin.key]: (now[coin.key] ?? 0) + 1 }));
    }, BUY_MS));
  };
  return { busy, bought, onQuickBuy };
}

/** Launches' card with the board's three lanes as rows or as a grid of cards; swipe between them. */
export function LaunchesExample({ lane = 0, loading = false, quickBuy = TEN_SUI, view = "list", page: shown, onPage, onSwipe }: Readonly<{
  lane?: number;
  loading?: boolean;
  quickBuy?: PhoneQuickBuy | null;
  view?: "list" | "grid";
  /** Set by a screen that also shows the lane pill; otherwise the card keeps its own lane. */
  page?: number;
  onPage?: (page: number) => void;
  onSwipe?: (position: number) => void;
}>) {
  const [own, setOwn] = useState(lane);
  const page = shown ?? own;
  const { busy, bought, onQuickBuy } = useQuickBuys();
  return (
    <PhoneListCard
      heading="Launches"
      loading={loading}
      onPage={onPage ?? setOwn}
      onSwipe={onSwipe}
      page={page}
      pages={LANES.map((one) => ({
        key: one.lane,
        label: one.label,
        rows: one.coins.map((coin) => view === "grid" ? (
          <PhoneCoinCard bought={bought[coin.key]} busy={busy.has(coin.key)} coin={coin} key={coin.key} onQuickBuy={onQuickBuy} quickBuy={quickBuy} />
        ) : (
          <PhoneCoinRow bought={bought[coin.key]} busy={busy.has(coin.key)} coin={coin} key={coin.key} lane={one.lane} onQuickBuy={onQuickBuy} quickBuy={quickBuy} />
        )),
      }))}
      view={view}
    />
  );
}

export type RowsExampleRow = Readonly<{ coin: PhoneCoin; lane: PhoneLane; busy?: boolean; pop?: TradePop | null; quickBuy?: PhoneQuickBuy | null; held?: boolean | "disabled" }>;

/** A one-page card of hand-picked rows (or grid cards), each in its own state. */
export function RowsExample({ rows, heading = "New", view = "list" }: Readonly<{ rows: readonly RowsExampleRow[]; heading?: string; view?: "list" | "grid" }>) {
  const { busy, bought, onQuickBuy } = useQuickBuys();
  return (
    <PhoneListCard
      heading={heading}
      pages={[{
        key: "rows",
        label: heading,
        rows: rows.map((row) => {
          const quickBuy = row.quickBuy === undefined ? TEN_SUI : row.quickBuy;
          const shared = { bought: bought[row.coin.key], busy: row.busy || busy.has(row.coin.key), coin: row.coin, onQuickBuy, pop: row.pop, quickBuy };
          const quickSell = row.held ? { onSell: () => {}, out: "SUI" as const, slippagePct: 5, held: true, disabled: row.held === "disabled" } : undefined;
          return view === "grid"
            ? <PhoneCoinCard key={row.coin.key} quickSell={quickSell} {...shared} />
            : <PhoneCoinRow key={row.coin.key} lane={row.lane} quickSell={quickSell} {...shared} />;
        }),
      }]}
      view={view}
    />
  );
}

/** A row (or grid card) taking a live trade every 1.6 s: the market cap rolls, the bubble pops, the change flips. */
export function LiveRowExample({ coin, view = "list" }: Readonly<{ coin: PhoneCoin; view?: "list" | "grid" }>) {
  const [n, setN] = useState(0);
  const { busy, bought, onQuickBuy } = useQuickBuys();
  useEffect(() => {
    const timer = setInterval(() => setN((value) => value + 1), 1600);
    return () => clearInterval(timer);
  }, []);
  const caps = ["$9.4K", "$9.6K", "$9.5K", "$11.2K"];
  const changes = [
    { text: "+1.8%", dir: "up" },
    { text: "+3.9%", dir: "up" },
    { text: "+2.7%", dir: "up" },
    { text: "+21.4%", dir: "up" },
  ] as const;
  const pops: readonly (TradePop | null)[] = [null, { id: 1, side: "buy", usd: 40 }, { id: 2, side: "sell", usd: 22 }, { id: 3, side: "buy", usd: 1400, huge: true }];
  const live: PhoneCoin = { ...coin, marketCap: caps[n % 4]!, change: changes[n % 4]!, tick: n };
  const pop = n ? pops[n % 4] ?? null : null;
  return (
    <PhoneListCard
      heading="New"
      pages={[{
        key: "live",
        label: "New",
        rows: view === "grid"
          ? <PhoneCoinCard bought={bought[coin.key]} busy={busy.has(coin.key)} coin={live} onQuickBuy={onQuickBuy} pop={pop ? { ...pop, id: n } : null} quickBuy={TEN_SUI} />
          : <PhoneCoinRow bought={bought[coin.key]} busy={busy.has(coin.key)} coin={live} lane="new" onQuickBuy={onQuickBuy} pop={pop ? { ...pop, id: n } : null} quickBuy={TEN_SUI} />,
      }]}
      view={view}
    />
  );
}
