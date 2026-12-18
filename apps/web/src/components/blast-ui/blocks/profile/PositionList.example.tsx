import { ExamplePositions } from "./PositionList.example.client.tsx";
/** A coin type in a package of its own, so each example row shows a different short address. */
const typeOf = (byte: string, name: string) => `0x${byte.repeat(32)}::${name.toLowerCase()}::${name}`;
const SUI = "0x0000000000000000000000000000000000000000000000000000000000000002::sui::SUI";
const coins = [
  { key: "kite", coinType: typeOf("4b", "KITE"), verified: true, symbol: "KITE", name: "Kite", amount: "20 KITE", value: "$52.80", gain: null, usd: 52.8, small: false },
  { key: "tide", coinType: typeOf("7d", "TIDE"), symbol: "TIDE", name: "Tide", amount: "2 TIDE", value: "<$0.01", gain: { amount: "<$0.01", dir: "down" as const, pct: "−46.5%" }, usd: 0.004, small: true },
  { key: "nova", coinType: typeOf("9e", "NOVA"), symbol: "NOVA", name: "Nova", amount: "400 NOVA", value: "", gain: null, usd: null, small: false },
  // A core coin reads by name alone, as in the Swap picker: no address line.
  { key: SUI, coinType: SUI, symbol: "SUI", name: "Sui", amount: "12.5 SUI", value: "$41.25", gain: null, usd: 41.25, small: false },
];
const owned = [
  { key: "meme", coinType: typeOf("a1", "MEME"), verified: true, symbol: "MEME", name: "Meme", amount: "15.3K MEME", value: "$0.03", cost: "$0.01", gain: { amount: "$0.02", dir: "up" as const, pct: "+205.5%" }, usd: 0.03, small: false },
  { key: "one", coinType: typeOf("b2", "ONE"), symbol: "ONE", name: "One", amount: "5,170.93 ONE", value: "$1.62", gain: null, gainMissing: { note: "Gain requires a current price and complete cost." }, usd: 1.62, small: false },
  { key: "long", coinType: typeOf("c3", "LONG"), verified: true, symbol: "LONG", name: "Long", amount: "7,572.96 LONG", value: "$0.01", cost: "$0.02", gain: { amount: "$0.01", dir: "down" as const, pct: "−32.0%" }, usd: 0.01, small: false },
  { key: "qcat", coinType: typeOf("d4", "QCAT"), symbol: "QCAT", name: "Qcat", amount: "123 QCAT", value: "", gain: null, gainMissing: { note: "No price yet." }, usd: null, small: false },
];
import type { KitExample } from "../../kit/catalog/example.ts";

const examples: KitExample[] = [
  { id: "positions-search", title: "Search, small holdings, verified checks and coin addresses", frame: "both", height: 430, render: () => <ExamplePositions coins={coins} /> },
  { id: "positions-owner", title: "Your rows: press one to open the position", frame: "both", height: 430, render: () => <ExamplePositions coins={owned} opens /> },
  { id: "positions-empty", title: "No holdings", frame: "both", render: () => <ExamplePositions coins={[]} /> },
];

export default examples;
