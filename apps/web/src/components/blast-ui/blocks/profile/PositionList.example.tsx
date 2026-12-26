import { SUI_COIN_TYPE } from "@blast/core/lib/sui/coin-types.ts";
import { PositionListSkeleton } from "./PositionList.tsx";
import { ExamplePositions } from "./PositionList.example.client.tsx";
import { large } from "./example-pnl.ts";
import { soldOut } from "./trade-result.ts";
/** A coin type in a package of its own, so each example row shows a different short address. */
const typeOf = (byte: string, name: string) => `0x${byte.repeat(32)}::${name.toLowerCase()}::${name}`;
const coins = [
  { key: "kite", coinType: typeOf("4b", "KITE"), verified: true, symbol: "KITE", name: "Kite", amount: "20 KITE", value: "$52.80", gain: null, usd: 52.8, small: false },
  { key: "tide", coinType: typeOf("7d", "TIDE"), symbol: "TIDE", name: "Tide", amount: "2 TIDE", value: "<$0.01", gain: { amount: "<$0.01", dir: "down" as const, pct: "−46.5%" }, usd: 0.004, small: true },
  { key: "nova", coinType: typeOf("9e", "NOVA"), symbol: "NOVA", name: "Nova", amount: "400 NOVA", value: "", gain: null, usd: null, small: false },
  // A core coin reads by name alone, as in the Swap picker: nothing to copy.
  { key: SUI_COIN_TYPE, coinType: SUI_COIN_TYPE, symbol: "SUI", name: "Sui", amount: "12.5 SUI", value: "$41.25", gain: null, usd: 41.25, small: false },
];
const owned = [
  { key: "meme", coinType: typeOf("a1", "MEME"), verified: true, symbol: "MEME", name: "Meme", amount: "15.3K MEME", value: "$0.03", cost: "$0.01", gain: { amount: "$0.02", dir: "up" as const, pct: "+205%" }, usd: 0.03, small: false },
  { key: "one", coinType: typeOf("b2", "ONE"), symbol: "ONE", name: "One", amount: "5,170.93 ONE", value: "$1.62", gain: null, gainMissing: { text: "PnL incomplete", note: "Blast can't see every buy and sell of this coin, or it has no price." }, usd: 1.62, small: false },
  { key: "long", coinType: typeOf("c3", "LONG"), verified: true, symbol: "LONG", name: "Long", amount: "7,572.96 LONG", value: "$0.01", cost: "$0.02", gain: { amount: "$0.01", dir: "down" as const, pct: "−32.0%" }, usd: 0.01, small: false },
  { key: "qcat", coinType: typeOf("d4", "QCAT"), symbol: "QCAT", name: "Qcat", amount: "123 QCAT", value: "", gain: null, gainMissing: { note: "No price yet." }, usd: null, small: false },
];
/** The widest figures a row meets, beside a core coin with a gain, so every value edge and Sell can be compared down to 320 px. */
export const wide = [
  { key: "whale", coinType: typeOf("e5", "WHALE"), verified: true, symbol: "WHALE", name: "Whale", amount: "88.2M WHALE", value: "$1,212,481", cost: "$90,100", gain: { amount: "$1.12M", dir: "up" as const, pct: "+1,245%" }, usd: 1212480.55, small: false },
  { key: "swarm", coinType: typeOf("f6", "SWARMNETWORK"), symbol: "SWARMNETWORK", name: "Swarm Network", amount: "1.4M SWARMNETWORK", value: "$3,402", cost: "$4,980", gain: { amount: "$1,578", dir: "down" as const, pct: "−31.7%" }, usd: 3402.17, small: false },
  { key: "kite", coinType: typeOf("4b", "KITE"), verified: true, symbol: "KITE", name: "Kite", amount: "20 KITE", value: "$52.80", cost: "$40.00", gain: { amount: "$12.80", dir: "up" as const, pct: "+32.0%" }, usd: 52.8, small: false },
  { key: SUI_COIN_TYPE, coinType: SUI_COIN_TYPE, symbol: "SUI", name: "Sui", amount: "12.5 SUI", value: "$41.25", cost: "$38.00", gain: { amount: "$3.25", dir: "up" as const, pct: "+8.6%" }, usd: 41.25, small: false },
];
/** Coins they sold out of, with tickers of their own. */
export const gone = large.assets.filter(soldOut).map((asset, index) => ({ ...asset, symbol: ["PAPERMOON", "BATTERYHORSE", "ZIP"][index]! }));
/** The gain is the bought part's, and the coins nobody bought have none. */
const received = [
  { key: "swarm", coinType: typeOf("f6", "SWARMNETWORK"), symbol: "SWARMNETWORK", name: "Swarm Network", amount: "1,402.77 SWARMNETWORK", received: "280.55 SWARMNETWORK", value: "$3,402", cost: "$4,980", gain: { amount: "$2,258", dir: "down" as const, pct: "−45.3%" }, usd: 3402.17, small: false },
  { key: "joey", coinType: typeOf("a7", "JOEY"), verified: true, symbol: "JOEY", name: "Joey", amount: "2,502 JOEY", received: "625 JOEY", value: "$240.00", cost: "$120.00", gain: { amount: "$60.05", dir: "up" as const, pct: "+50.0%" }, usd: 240, small: false },
  { key: "stone", coinType: typeOf("b8", "STONE"), symbol: "STONE", name: "Stone Cut", amount: "125 STONE", value: "$75.00", gain: null, gainMissing: { text: "Received", note: "Received, not bought, so there is no gain to measure." }, usd: 75, small: false },
];
import type { KitExample } from "../../kit/catalog/example.ts";

const examples: KitExample[] = [
  { id: "positions-loading", title: "Loading positions", frame: "both", render: () => <PositionListSkeleton action /> },
  { id: "positions-search", title: "Search, small holdings, verified checks and coin addresses", frame: "both", height: 430, render: () => <ExamplePositions coins={coins} /> },
  { id: "positions-owner", title: "Your rows: press one to open the position", frame: "both", height: 430, render: () => <ExamplePositions coins={owned} opens /> },
  { id: "positions-long-figures", title: "Held coins, then the sold ones, with long figures and tickers: Sell and the values hold their columns at 320 px", frame: "both", height: 600, render: () => <ExamplePositions sold={gone} coins={wide} opens /> },
  { id: "positions-received", title: "Coins somebody sent, a part of a holding or all of it", frame: "both", height: 300, render: () => <ExamplePositions coins={received} opens /> },
  { id: "positions-empty", title: "No holdings", frame: "both", render: () => <ExamplePositions coins={[]} /> },
];

export default examples;
