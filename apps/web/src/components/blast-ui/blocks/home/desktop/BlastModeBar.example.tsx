import type { KitExample } from "../../../kit/catalog/example.ts";
import { BlastModeBarExample } from "./BlastModeBar.example.client.tsx";

const examples: KitExample[] = [
  { id: "blast-mode-bar", title: "Blast mode's bar", frame: "desktop", height: 240, render: () => <BlastModeBarExample /> },
  { id: "blast-mode-bar-buy", title: "Blast mode's bar, a buy held to its second step", frame: "desktop", height: 240, render: () => <BlastModeBarExample news={{ symbol: "CAT", view: { side: "buy", text: "Buy 4 SUI", step: 1, steps: 4 } }} /> },
  { id: "blast-mode-bar-sell", title: "Blast mode's bar, a sale held to its third step", frame: "desktop", height: 240, render: () => <BlastModeBarExample news={{ symbol: "CAT", view: { side: "sell", text: "Sell 75%", into: "SUI", step: 2, steps: 4 } }} /> },
  { id: "blast-mode-bar-none", title: "Blast mode's bar over a coin you do not hold, with large balances", frame: "desktop", height: 240, render: () => <BlastModeBarExample balances={{ SUI: "123,456.78", USDC: "1,234,567.89" }} held={false} /> },
];

export default examples;
