import type { KitExample } from "../../kit/catalog/example.ts";
import { CoinFlow, CoinFlowSkeleton } from "./CoinFlow.tsx";
import type { CoinFlowModel } from "./flow-windows.ts";

const priced: CoinFlowModel = {
  "5m": { move: 42, trades: { buys: 9, sells: 4 }, dollars: { bought: 640, sold: 210, boughtText: "$640", soldText: "$210", netText: "Net +$430", buyers: 7, sellers: 3 } },
  "1h": { move: -138, trades: { buys: 71, sells: 96 }, dollars: { bought: 3_100, sold: 4_600, boughtText: "$3.1K", soldText: "$4.6K", netText: "Net −$1.5K", buyers: 52, sellers: 60 } },
  "6h": { move: 207, trades: { buys: 388, sells: 301 }, dollars: { bought: 15_800, sold: 12_300, boughtText: "$15.8K", soldText: "$12.3K", netText: "Net +$3.5K", buyers: 240, sellers: 190 } },
  "24h": { move: 1_240, trades: { buys: 1_204, sells: 986 }, dollars: { bought: 61_200, sold: 48_900, boughtText: "$61.2K", soldText: "$48.9K", netText: "Net +$12.3K", buyers: 612, sellers: 498 } },
};
const counted: CoinFlowModel = {
  "5m": { move: 0, trades: { buys: 1, sells: 0 } }, "1h": { move: -138, trades: { buys: 7, sells: 10 } },
  "6h": { move: -207, trades: { buys: 92, sells: 34 } }, "24h": { move: 35, trades: { buys: 456, sells: 727 } },
};
const nobody = { move: null, trades: null };

const examples: KitExample[] = [
  { id: "coin-flow", title: "Moves, with buys against sells in dollars", frame: "both", render: () => <CoinFlow model={priced} /> },
  { id: "coin-flow-counted", title: "A listed coin: nobody splits its dollars, so the bar weighs trades", frame: "both", render: () => <CoinFlow tracked model={counted} /> },
  { id: "coin-flow-last-trades", title: "Nobody counted the day: the coin's last trades, by name", frame: "both",
    render: () => <CoinFlow tracked lastTrade={<p>Last trade 8m ago</p>} model={{ ...counted, "24h": { move: 35, lastTrades: 20, trades: { buys: 12, sells: 8 },
      dollars: { bought: 1_240, sold: 906, boughtText: "$1.2K", soldText: "$906", netText: "Net +$334", buyers: 9, sellers: 6, unpriced: 2 } } }} /> },
  { id: "coin-flow-ended", title: "The last answer is late: the figures say when they were counted", frame: "both",
    render: () => <CoinFlow model={{ ...priced, "24h": { ...priced["24h"], upTo: "09:05" } }} /> },
  { id: "coin-flow-large", title: "The largest moves and figures", frame: "both",
    render: () => <CoinFlow model={{ "5m": { ...priced["5m"], move: -9_999 }, "1h": { ...priced["1h"], move: 99_990 }, "6h": { ...priced["6h"], move: 999_900 }, "24h": { ...priced["24h"], move: 12_345_678, upTo: "09:05",
      trades: { buys: 123_456, sells: 98_765 }, dollars: { ...priced["24h"].dollars!, boughtText: "$123.4M", soldText: "$98.7M", netText: "Net +$24.7M" } } }} /> },
  { id: "coin-flow-quiet", title: "No trades in the window", frame: "both",
    render: () => <CoinFlow model={{ ...counted, "24h": { move: 0, trades: { buys: 0, sells: 0 } } }} /> },
  { id: "coin-flow-unknown", title: "Nothing known: dashes hold every place", frame: "both",
    render: () => <CoinFlow model={{ "5m": nobody, "1h": nobody, "6h": nobody, "24h": nobody }} /> },
  { id: "coin-flow-waiting", title: "Still reading", frame: "both", render: () => <CoinFlowSkeleton /> },
];

export default examples;
