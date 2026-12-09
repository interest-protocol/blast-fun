import type { KitExample } from "../../../kit/catalog/example.ts";
import { WORST_COINS } from "./DesktopCoinRow.example.tsx";
import type { DesktopTrendingRow } from "./DesktopTrending.tsx";
import { QUICK_BUY_2_SUI } from "./example-coins.ts";
import { BOARD_TRENDING } from "./example-trending-data.ts";
import { TrendingExample } from "./example-trending.tsx";

/**
 * Trending's worst rows: a coin with nothing read yet (every figure null), the largest figures a
 * read can carry, the longest name, and non-Latin and RTL names.
 */
const WORST_ROWS: readonly DesktopTrendingRow[] = [
  {
    coin: { ...WORST_COINS[0]!, spark: undefined }, rank: 1, blast: true, sub: "FRESH \u00b7 0s",
    price: null, c1: null, c2: null, chartSay: "No chart yet", volume: null, liquidity: null, holders: null, trades: null,
    quickBuy: QUICK_BUY_2_SUI,
  },
  {
    coin: { ...WORST_COINS[7]!, spark: [0, 50, 10, 99] }, rank: 1284, blast: true, sub: "ASTRO \u00b7 1,284h",
    price: { text: "$123,456.79", say: "$123,456.79" },
    c1: { text: "+9.9M%", dir: "up", say: "+9.9M% in 1 hour" },
    c2: { text: "\u22129.9M%", dir: "down", say: "\u22129.9M% in 24 hours" },
    chartSay: "+9.9M% over 7 days", volume: "$9,999,999,999", liquidity: "$1,284,000,000", holders: "18,400,000",
    trades: { text: "1,284,000", buyPct: 100, say: "1,284,000 trades" }, quickBuy: QUICK_BUY_2_SUI,
  },
  {
    coin: { ...WORST_COINS[6]!, spark: [10, 2, 8, 1] }, rank: 3, blast: true, sub: "UNSTOPPABLEMEMECOIN \u00b7 7h",
    price: { text: "$0.0\u2084171", say: "$0.0000171" },
    c1: { text: "+11.8%", dir: "up", say: "+11.8% in 1 hour" }, c2: { text: "\u2013", dir: "flat", say: "No 24 hour change yet" },
    chartSay: "chart since launch", volume: "$1.2K", liquidity: "$3.4K", holders: "12", trades: { text: "7", buyPct: 0, say: "7 trades" },
    quickBuy: QUICK_BUY_2_SUI,
  },
  {
    coin: { ...WORST_COINS[5]!, spark: [1, 9, 3, 7] }, rank: 4, blast: true, sub: "\u0642\u0645\u0631 \u00b7 6h",
    price: { text: "$0.0\u2085071", say: "$0.0000071" },
    c1: { text: "+2.0%", dir: "up", say: "+2.0% in 1 hour" }, c2: { text: "+6.3%", dir: "up", say: "+6.3% in 24 hours" },
    chartSay: "+6.3% over 7 days", volume: "$940", liquidity: "$2.1K", holders: "48", trades: { text: "19", buyPct: 53, say: "19 trades" },
    quickBuy: QUICK_BUY_2_SUI,
  },
  {
    coin: { ...WORST_COINS[3]!, spark: [4, 4, 4, 4] }, rank: 5, blast: false, sub: "\ud83e\udd8a\ud83d\ude80",
    price: { text: "$0.0\u2085094", say: "$0.0000094" },
    c1: { text: "0.0%", dir: "flat", say: "No change in 1 hour" }, c2: null,
    chartSay: "flat over 7 days", volume: "$0", liquidity: null, holders: "1", trades: { text: "0", buyPct: 0, say: "No trades" },
    quickBuy: null,
  },
];

const examples: KitExample[] = [
  // Home's Trending with its Following chip: off (every coin), on (the coins your traders bought), empty, signed out.
  { id: "desktop-trending-following-off", title: "Trending, Following chip off", frame: "desktop", height: 760, render: () => <TrendingExample following={{ on: false }} /> },
  {
    id: "desktop-trending-following-on", title: "Trending, Following on: only coins your traders bought", frame: "desktop", height: 520,
    render: () => <TrendingExample following={{ on: true }} rows={BOARD_TRENDING.filter((_, index) => index % 3 === 1)} />,
  },
  { id: "desktop-trending-following-none", title: "Trending, Following on, follows nobody", frame: "desktop", height: 520, render: () => <TrendingExample empty="Follow traders to ride their buys" following={{ on: true }} /> },
  { id: "desktop-trending-following-quiet", title: "Trending, Following on, traders quiet", frame: "desktop", height: 520, render: () => <TrendingExample empty="Your traders' next buys land here" following={{ on: true }} /> },
  { id: "desktop-trending-following-signed-out", title: "Trending, signed out: the chip signs in", frame: "desktop", height: 760, render: () => <TrendingExample following={{ on: false, signedOut: true }} /> },
  {
    // The board's Trending table at 1440, 1 hour, first frame: Snowball, Sui, Glint, ...
    id: "desktop-trending-board",
    title: "Trending table, 1 hour (board)",
    frame: "desktop",
    height: 760,
    render: () => <TrendingExample />,
  },
  {
    // A new sort or timeframe on its way: the header holds its columns over skeleton rows of the table's size.
    id: "desktop-trending-waiting",
    title: "Trending table waiting for a new sort",
    frame: "desktop",
    height: 760,
    render: () => <TrendingExample waiting />,
  },
  {
    id: "desktop-trending-no-liquidity",
    title: "Without Liquidity: no read carries it yet (as the app ships)",
    frame: "desktop",
    height: 400,
    render: () => <TrendingExample liquidity={false} rows={BOARD_TRENDING.slice(0, 5)} />,
  },
  {
    id: "desktop-trending-edges",
    title: "Edges: no price, no chart, no trades, long name, not enough to buy",
    frame: "desktop",
    height: 260,
    render: () => (
      <TrendingExample liquidity={false} rows={[
        { ...BOARD_TRENDING[0]!, price: null, trades: null, c2: null, coin: { ...BOARD_TRENDING[0]!.coin, spark: [] } },
        { ...BOARD_TRENDING[2]!, coin: { ...BOARD_TRENDING[2]!.coin, name: "A very long coin name that runs past its column" },
          quickBuy: { amount: "500", coin: "SUI", enough: false, signs: true } },
        { ...BOARD_TRENDING[6]!, quickBuy: { amount: null, coin: "SUI", enough: false, signs: true } },
      ]} />
    ),
  },
  {
    id: "desktop-trending-worst",
    title: "Worst case: a coin with no reads, the largest figures, longest name, RTL and emoji",
    frame: "desktop",
    height: 400,
    render: () => <TrendingExample rows={WORST_ROWS} />,
  },
  {
    id: "desktop-trending-worst-no-liquidity",
    title: "Worst case without Liquidity (as the app ships)",
    frame: "desktop",
    height: 400,
    render: () => <TrendingExample liquidity={false} rows={WORST_ROWS} />,
  },
];

export default examples;
