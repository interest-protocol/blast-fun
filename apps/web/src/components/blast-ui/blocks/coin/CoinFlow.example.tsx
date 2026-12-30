import type { KitExample } from "../../kit/catalog/example.ts";
import { CoinFlow, CoinFlowSkeleton } from "./CoinFlow.tsx";
import type { CoinFlowModel } from "./flow-windows.ts";

const priced: CoinFlowModel = {
  "5m": { move: 42, trades: { buys: 9, sells: 4 }, dollars: { bought: 640, sold: 210, boughtText: "$640", soldText: "$210" } },
  "1h": { move: -138, trades: { buys: 71, sells: 96 }, dollars: { bought: 3_100, sold: 4_600, boughtText: "$3.1K", soldText: "$4.6K" } },
  "6h": { move: 207, trades: { buys: 388, sells: 301 }, dollars: { bought: 15_800, sold: 12_300, boughtText: "$15.8K", soldText: "$12.3K" } },
  "24h": { move: 1_240, trades: { buys: 1_204, sells: 986 }, dollars: { bought: 61_200, sold: 48_900, boughtText: "$61.2K", soldText: "$48.9K" } },
};
const counted: CoinFlowModel = {
  "5m": { move: 0, trades: { buys: 1, sells: 0 } }, "1h": { move: -138, trades: { buys: 7, sells: 10 } },
  "6h": { move: -207, trades: { buys: 92, sells: 34 } }, "24h": { move: 35, trades: { buys: 456, sells: 727 } },
};
const nobody = { move: null, trades: null };

const examples: KitExample[] = [
  { id: "coin-flow", title: "Moves, with buys against sells in dollars", frame: "both", render: () => <CoinFlow model={priced} /> },
  { id: "coin-flow-counted", title: "A listed coin: nobody splits its dollars, so the bar weighs trades", frame: "both", render: () => <CoinFlow tracked model={counted} /> },
  { id: "coin-flow-quiet", title: "No trades in the window", frame: "both",
    render: () => <CoinFlow model={{ ...counted, "24h": { move: 0, trades: { buys: 0, sells: 0 } } }} /> },
  { id: "coin-flow-unknown", title: "Nothing known: dashes hold every place", frame: "both",
    render: () => <CoinFlow model={{ "5m": nobody, "1h": nobody, "6h": nobody, "24h": nobody }} /> },
  { id: "coin-flow-waiting", title: "Still reading", frame: "both", render: () => <CoinFlowSkeleton /> },
];

export default examples;
