"use client";

/*
 * Client wrappers for the desktop Home block examples: they own the state and callbacks a
 * server-rendered example cannot pass, and replay sample trades in the live demo.
 */
import { useEffect, useState, type ReactNode } from "react";

import { ExampleFollows } from "../RowFollow.example.client.tsx";
import { KitDefs } from "../../../kit/icons-coin.tsx";
import type { DesktopCoin, QuickBuySetting, TradePop } from "./coin.ts";
import { DesktopCoinRow, type DesktopLaneKey } from "./DesktopCoinRow.tsx";
import { DesktopCoinCard, DesktopCoinGrid } from "./DesktopCoinCard.tsx";
import { DesktopLane, LaneFiltersPopover, type ChipField, type ColumnPick, type DesktopLaneFilter } from "./DesktopLane.tsx";
import styles from "./example-home.module.css";
import { QUICK_BUY_2_SUI } from "./example-coins.ts";

/** A lane-wide column with the shared gradients, as the board's lanes sit. */
export function LaneFrame({ children }: Readonly<{ children: ReactNode }>) {
  return (
    <div className={styles.lane}>
      <KitDefs />
      <div className={styles.stack}>{children}</div>
    </div>
  );
}

/** Rows in a lane, each buying on press (busy for a moment, as a real buy would be). */
export function RowsExample({ coins, lane, quickBuy = QUICK_BUY_2_SUI, busy, selling, holderRisk }: Readonly<{
  coins: readonly DesktopCoin[];
  lane: DesktopLaneKey;
  holderRisk?: ReactNode;
  quickBuy?: QuickBuySetting | null;
  busy?: string;
  /** A held coin whose Sell is on its way: the row shows Sell, busy. */
  selling?: string;
}>) {
  const [buying, setBuying] = useState<string | undefined>(busy);
  return (
    <LaneFrame>
      {coins.map((coin) => (
        <DesktopCoinRow busy={buying === coin.key} coin={coin} key={coin.key} lane={lane} quickBuy={coin.presale && quickBuy ? { ...quickBuy, signs: false } : quickBuy}
          holderRisk={holderRisk}
          quickSell={selling === coin.key ? { held: true, busy: true, onSell: () => undefined, slippagePct: 1, out: "SUI" } : undefined}
          onQuickBuy={(picked) => {
            setBuying(picked.key);
            setTimeout(() => setBuying(undefined), 1200);
          }} />
      ))}
    </LaneFrame>
  );
}

const TRADES: readonly Readonly<{ side: TradePop["side"]; usd: number; cap: string; change: string }>[] = [
  { side: "buy", usd: 42, cap: "$9.5K", change: "+6.9%" },
  { side: "buy", usd: 180, cap: "$9.7K", change: "+8.9%" },
  { side: "sell", usd: 60, cap: "$9.6K", change: "+8.2%" },
  { side: "buy", usd: 1300, cap: "$10.9K", change: "+22.6%" },
];

/** A row taking sample trades every two seconds: the bubble, the shake, the rolling digits. */
export function LiveRowExample({ coin }: Readonly<{ coin: DesktopCoin }>) {
  const [n, setN] = useState(0);
  useEffect(() => {
    const timer = setInterval(() => setN((value) => value + 1), 2000);
    return () => clearInterval(timer);
  }, []);
  const trade = n ? TRADES[(n - 1) % TRADES.length]! : null;
  const live: DesktopCoin = trade
    ? { ...coin, marketCap: trade.cap, change: { text: trade.change, dir: "up" } }
    : coin;
  const pop: TradePop | null = trade ? { id: n, side: trade.side, usd: trade.usd, huge: trade.usd >= 1000 } : null;
  return (
    <LaneFrame>
      <DesktopCoinRow coin={live} lane="new" pop={pop} quickBuy={QUICK_BUY_2_SUI} onQuickBuy={() => undefined} />
    </LaneFrame>
  );
}

/** What each empty lane says, matching the words Home itself uses (`DesktopHomeLists`). */
const LANE_EMPTY: Readonly<Record<DesktopLaneKey, string>> = {
  new: "No new launches",
  graduating: "No bonding coins",
  graduated: "No graduated coins",
};

const PICK: ColumnPick = { onPick: () => undefined, onReset: () => undefined };

/** A lane with its rows, filters held here, buying on press like `RowsExample`. */
export function LaneExample({ lane, coins, pick, initialFilter = {}, open = false, loading = false, hidden }: Readonly<{
  lane: DesktopLaneKey;
  coins: readonly DesktopCoin[];
  initialFilter?: DesktopLaneFilter;
  open?: boolean;
  loading?: boolean;
  hidden?: readonly ChipField[];
  /** Its name opens the list of lists. */
  pick?: boolean;
}>) {
  const [filter, setFilter] = useState<DesktopLaneFilter>(initialFilter);
  const [filtersOpen, setFiltersOpen] = useState(open);
  const [buying, setBuying] = useState<string | undefined>();
  return (
    <div data-density="standard"><div className={styles.lane} data-desktop-home="">
      <KitDefs />
      <DesktopLane empty={LANE_EMPTY[lane]} lane={lane} loading={loading} pick={pick ? PICK : undefined}
        filters={<LaneFiltersPopover filter={filter} hidden={hidden} lane={lane} onFilterChange={setFilter} onOpenChange={setFiltersOpen} open={filtersOpen} place="lane" />}>
        <ExampleFollows>{coins.map((coin) => (
          <DesktopCoinRow busy={buying === coin.key} coin={coin} key={coin.key} lane={lane} quickBuy={QUICK_BUY_2_SUI}
            onQuickBuy={(picked) => {
              setBuying(picked.key);
              setTimeout(() => setBuying(undefined), 1200);
            }} />
        ))}</ExampleFollows>
      </DesktopLane>
    </div></div>
  );
}

/** Cards in the grid, each buying on press like `RowsExample`. */
export function GridExample({ coins, label = "New coins", quickBuy = QUICK_BUY_2_SUI, held }: Readonly<{
  coins: readonly DesktopCoin[];
  /** The cards' layout: Trending's stats (the default) or Graduating's bonding curve. */
  label?: string;
  quickBuy?: QuickBuySetting | null;
  /** Coins the sample trader holds: their cards show Sell. */
  held?: ReadonlySet<string>;
}>) {
  const [buying, setBuying] = useState<string | undefined>();
  return (
    <div className={styles.grid}>
      <KitDefs />
      <DesktopCoinGrid label={label}>
        {coins.map((coin) => (
          <DesktopCoinCard busy={buying === coin.key} coin={coin} key={coin.key} quickBuy={quickBuy}
            quickSell={held?.has(coin.key) ? { onSell: () => {}, out: "SUI", slippagePct: 5 } : undefined}
            onQuickBuy={(picked) => {
              setBuying(picked.key);
              setTimeout(() => setBuying(undefined), 1200);
            }} />
        ))}
      </DesktopCoinGrid>
    </div>
  );
}
