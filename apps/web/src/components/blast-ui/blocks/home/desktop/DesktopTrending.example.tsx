import type { KitExample } from "../../../kit/catalog/example.ts";
import { BOARD_TRENDING, TrendingExample } from "./example-trending.tsx";

const examples: KitExample[] = [
  {
    // The board's Trending table at 1440, 1 hour, first frame: Snowball, Sui, Glint, ...
    id: "desktop-trending-board",
    title: "Trending table, 1 hour (board)",
    frame: "desktop",
    height: 760,
    render: () => <TrendingExample />,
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
          quickBuy: { amount: "500", coin: "SUI", enough: false } },
        { ...BOARD_TRENDING[6]!, quickBuy: { amount: null, coin: "SUI", enough: false } },
      ]} />
    ),
  },
];

export default examples;
