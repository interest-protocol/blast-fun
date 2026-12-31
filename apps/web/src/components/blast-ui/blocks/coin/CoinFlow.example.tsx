import type { KitExample } from "../../kit/catalog/example.ts";
import { CoinFlow, CoinFlowSkeleton } from "./CoinFlow.tsx";
import type { CoinFlowModel } from "./flow-windows.ts";

const own = { pricedIn: "SUI" };
const priced: CoinFlowModel = {
  "5m": { move: 42, trades: { buys: 9, sells: 4 }, dollars: { ...own, boughtText: "$640", soldText: "$210", net: { bought: 640, sold: 210, text: "Net +$430" }, buyers: 7, sellers: 3 } },
  "1h": { move: -138, trades: { buys: 71, sells: 96 }, dollars: { ...own, boughtText: "$3.1K", soldText: "$4.6K", net: { bought: 3_100, sold: 4_600, text: "Net −$1.5K" }, buyers: 52, sellers: 60 } },
  "6h": { move: 207, trades: { buys: 388, sells: 301 }, dollars: { ...own, boughtText: "$15.8K", soldText: "$12.3K", net: { bought: 15_800, sold: 12_300, text: "Net +$3.5K" }, buyers: 240, sellers: 190 } },
  "24h": { move: 1_240, trades: { buys: 1_204, sells: 986 }, dollars: { ...own, boughtText: "$61.2K", soldText: "$48.9K", net: { bought: 61_200, sold: 48_900, text: "Net +$12.3K" }, buyers: 612, sellers: 498 } },
};
const nobody = { move: null, trades: null };
/** Every window of one answer has its time. */
const dated = (model: CoinFlowModel, asOf = "12:04"): CoinFlowModel => Object.fromEntries(Object.entries(model).map(([window, reading]) => [window, { ...reading, asOf }]));

const examples: KitExample[] = [
  { id: "coin-flow", title: "Moves, with buys against sells in dollars", frame: "both", render: () => <CoinFlow model={dated(priced)} /> },
  { id: "coin-flow-day", title: "A listed coin with a count of its day alone", frame: "both", render: () => <CoinFlow tracked model={{ "24h": { trades: { buys: 456, sells: 727 }, asOf: "12:04" } }} /> },
  { id: "coin-flow-day-priced", title: "A launch's day in dollars, until its windows are sent", frame: "both", render: () => <CoinFlow model={{ "24h": { trades: null, partial: true, asOf: "12:04", dollars: { boughtText: "$127.29", soldText: "$210.66", net: { bought: 127.29, sold: 210.66, text: "Net \u2212$83.37" }, buyers: 11, sellers: 6, pricedIn: null } } }} /> },
  { id: "coin-flow-day-quiet", title: "A listed coin nobody traded today keeps its block", frame: "both", render: () => <CoinFlow tracked model={{ "24h": { trades: { buys: 0, sells: 0 }, asOf: "12:04" } }} /> },
  { id: "coin-flow-unpriced", title: "A trade without a price: the bar weighs trades, and says so", frame: "both",
    render: () => <CoinFlow tracked model={dated({ ...priced, "24h": { move: -120, trades: { buys: 20, sells: 14 }, unpriced: 1, dollars: { pricedIn: null, boughtText: "$310", soldText: null, net: null, buyers: null, sellers: null } } })} /> },
  { id: "coin-flow-dated", title: "A quiet coin: yesterday's count says its day, and the windows it has outlived are dashes", frame: "both",
    render: () => <CoinFlow model={dated({ "5m": nobody, "1h": nobody, "6h": nobody, "24h": priced["24h"]! }, "30 Dec")} /> },
  { id: "coin-flow-quote", title: "A coin priced in another coin than SUI", frame: "both", render: () => <CoinFlow model={dated({ ...priced, "24h": { ...priced["24h"]!, dollars: { ...priced["24h"]!.dollars!, pricedIn: "USDC" } } }, "30 Dec")} /> },
  { id: "coin-flow-large", title: "The largest moves and figures", frame: "both",
    render: () => <CoinFlow model={dated({ "5m": { ...priced["5m"]!, move: -9_999 }, "1h": { ...priced["1h"]!, move: 99_990 }, "6h": { ...priced["6h"]!, move: 999_900 }, "24h": { move: 12_345_678,
      trades: { buys: 123_456, sells: 98_765 }, dollars: { ...priced["24h"]!.dollars!, boughtText: "$123.4M", soldText: "$98.7M", net: { bought: 123_400_000, sold: 98_700_000, text: "Net +$24.7M" } } } })} /> },
  { id: "coin-flow-quiet", title: "No trades in the window", frame: "both", render: () => <CoinFlow model={dated({ ...priced, "24h": { move: 0, trades: { buys: 0, sells: 0 } } })} /> },
  { id: "coin-flow-unknown", title: "A launch without an answer: dashes hold every place", frame: "both",
    render: () => <CoinFlow model={{ "5m": nobody, "1h": nobody, "6h": nobody, "24h": nobody }} /> },
  { id: "coin-flow-waiting", title: "Still reading", frame: "both", render: () => <CoinFlowSkeleton /> },
];

export default examples;
