import { PositionList } from "./PositionList.tsx";
const coins = [
  { key: "kite", symbol: "KITE", name: "Kite", amount: "20 KITE", value: "$52.80", gain: null, usd: 52.8, small: false },
  { key: "tide", symbol: "TIDE", name: "Tide", amount: "2 TIDE", value: "$0.20", gain: null, usd: 0.2, small: true },
  { key: "nova", symbol: "NOVA", name: "Nova", amount: "400 NOVA", value: "", gain: null, usd: null, small: false },
];
import type { KitExample } from "../../kit/catalog/example.ts";

const examples: KitExample[] = [
  { id: "positions-search", title: "Search and small holdings", frame: "both", height: 430, render: () => <PositionList coins={coins} empty="No positions" /> },
  { id: "positions-empty", title: "No holdings", frame: "both", render: () => <PositionList coins={[]} empty="No positions" /> },
];

export default examples;
