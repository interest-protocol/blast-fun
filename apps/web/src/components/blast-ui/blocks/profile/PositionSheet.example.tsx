import { ExamplePositionSheet } from "./PositionSheet.example.client.tsx";
import { KitButton } from "../../kit/KitButton.tsx";
import type { KitExample } from "../../kit/catalog/example.ts";

const meme = { key: "0xm::meme::MEME", symbol: "MEME", name: "Meme Coin", href: "/coin/meme", amount: "15.3K\u00a0MEME", value: "$0.03", cost: "$0.01", gain: { amount: "$0.02", dir: "up" as const, pct: "+205.5%" } };
const long = { key: "0xl::long::LONG", symbol: "LONG", name: "Long", href: "/coin/long", amount: "7,572.96\u00a0LONG", value: "$0.01", cost: "$0.02", gain: { amount: "$0.01", dir: "down" as const, pct: "−32.0%" } };
const one = { key: "0xo::one::ONE", symbol: "ONE", name: "One", href: "/coin/one", amount: "5,170.93\u00a0ONE", value: "$1.62", gain: null, gainMissing: { note: "Gain requires a current price and complete cost." } };
const sell = <KitButton variant="line">Sell</KitButton>;
const share = <KitButton size="sm" variant="line">Share PnL card</KitButton>;

const examples: KitExample[] = [
  { id: "position-sheet-gain", title: "Position in profit, with its PnL card", frame: "both", height: 620, render: () => <ExamplePositionSheet coin={meme} realized={{ text: "+$0.15", tone: "up" }} sell={sell} share={share} /> },
  { id: "position-sheet-loss", title: "Position at a loss", frame: "both", height: 620, render: () => <ExamplePositionSheet coin={long} sell={sell} share={share} /> },
  { id: "position-sheet-received", title: "Position somebody added to", frame: "both", height: 660, render: () => <ExamplePositionSheet coin={{ ...meme, amount: "20.4K\u00a0MEME", value: "$0.04", received: "5.1K\u00a0MEME" }} realized={{ text: "+$0.15", tone: "up" }} sell={sell} share={share} /> },
  { id: "position-sheet-no-cost", title: "Position with no known cost", frame: "both", height: 560, render: () => <ExamplePositionSheet coin={one} sell={sell} /> },
];

export default examples;
