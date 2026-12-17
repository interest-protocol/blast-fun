import { ExamplePositions } from "./PositionList.example.client.tsx";
const coins = [
  { key: "kite", symbol: "KITE", name: "Kite", amount: "20 KITE", value: "$52.80", gain: null, usd: 52.8, small: false },
  { key: "tide", symbol: "TIDE", name: "Tide", amount: "2 TIDE", value: "<$0.01", gain: { amount: "<$0.01", dir: "down" as const, pct: "−46.5%" }, usd: 0.004, small: true },
  { key: "nova", symbol: "NOVA", name: "Nova", amount: "400 NOVA", value: "", gain: null, usd: null, small: false },
];
const owned = [
  { key: "meme", symbol: "MEME", name: "Meme", amount: "15.3K MEME", value: "$0.03", cost: "$0.01", gain: { amount: "$0.02", dir: "up" as const, pct: "+205.5%" }, usd: 0.03, small: false },
  { key: "one", symbol: "ONE", name: "One", amount: "5,170.93 ONE", value: "$1.62", gain: null, gainMissing: { note: "Gain requires a current price and complete cost." }, usd: 1.62, small: false },
  { key: "long", symbol: "LONG", name: "Long", amount: "7,572.96 LONG", value: "$0.01", cost: "$0.02", gain: { amount: "$0.01", dir: "down" as const, pct: "−32.0%" }, usd: 0.01, small: false },
  { key: "qcat", symbol: "QCAT", name: "Qcat", amount: "123 QCAT", value: "", gain: null, gainMissing: { note: "No price yet." }, usd: null, small: false },
];
import type { KitExample } from "../../kit/catalog/example.ts";

const examples: KitExample[] = [
  { id: "positions-search", title: "Search and small holdings", frame: "both", height: 430, render: () => <ExamplePositions coins={coins} /> },
  { id: "positions-owner", title: "Your rows: press one to open the position", frame: "both", height: 430, render: () => <ExamplePositions coins={owned} opens /> },
  { id: "positions-empty", title: "No holdings", frame: "both", render: () => <ExamplePositions coins={[]} /> },
];

export default examples;
