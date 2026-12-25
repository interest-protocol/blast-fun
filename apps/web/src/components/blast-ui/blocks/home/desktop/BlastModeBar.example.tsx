import type { KitExample } from "../../../kit/catalog/example.ts";
import { BlastModeBarExample } from "./BlastModeBar.example.client.tsx";
import { EXAMPLE_ROUNDS } from "./example-rounds.ts";

const examples: KitExample[] = [
  { id: "blast-mode-bar", title: "Blast mode's bar", frame: "desktop", height: 240, render: () => <BlastModeBarExample /> },
  { id: "blast-mode-bar-buy", title: "Blast mode's bar, a buy held to its second step", frame: "desktop", height: 240, render: () => <BlastModeBarExample news={{ symbol: "CAT", view: { side: "buy", text: "Buy 4 SUI", step: 1, steps: 4 } }} /> },
  { id: "blast-mode-bar-sell", title: "Blast mode's bar, a sale held to its third step", frame: "desktop", height: 240, render: () => <BlastModeBarExample news={{ symbol: "CAT", view: { side: "sell", text: "Sell 75%", into: "SUI", step: 2, steps: 4 } }} /> },
  { id: "blast-mode-bar-none", title: "Blast mode's bar over a coin you do not hold, with large balances", frame: "desktop", height: 240, render: () => <BlastModeBarExample balances={{ SUI: "123,456.78", USDC: "1,234,567.89" }} held={false} /> },
  { id: "blast-mode-bar-round-gathering", title: "Blast mode's bar, three quick buys, not sent yet", frame: "desktop", height: 240, render: () => <BlastModeBarExample rounds={EXAMPLE_ROUNDS.gathering} /> },
  { id: "blast-mode-bar-round-buying", title: "Blast mode's bar, three buys on their way", frame: "desktop", height: 240, render: () => <BlastModeBarExample rounds={EXAMPLE_ROUNDS.buying} /> },
  { id: "blast-mode-bar-round-asking", title: "Blast mode's bar, a wallet that asks", frame: "desktop", height: 240, render: () => <BlastModeBarExample rounds={EXAMPLE_ROUNDS.asking} /> },
  { id: "blast-mode-bar-round-more", title: "Blast mode's bar, two more behind three on their way", frame: "desktop", height: 240, render: () => <BlastModeBarExample rounds={EXAMPLE_ROUNDS.more} /> },
  { id: "blast-mode-bar-round-bought", title: "Blast mode's bar, three bought", frame: "desktop", height: 240, render: () => <BlastModeBarExample rounds={EXAMPLE_ROUNDS.bought} /> },
  { id: "blast-mode-bar-round-partly", title: "Blast mode's bar, one of three not bought", frame: "desktop", height: 240, render: () => <BlastModeBarExample rounds={EXAMPLE_ROUNDS.partly} /> },
  { id: "blast-mode-bar-round-failed", title: "Blast mode's bar, none of three bought", frame: "desktop", height: 240, render: () => <BlastModeBarExample rounds={EXAMPLE_ROUNDS.failed} /> },
  { id: "blast-mode-bar-round-unknown", title: "Blast mode's bar, nobody can say yet", frame: "desktop", height: 240, render: () => <BlastModeBarExample rounds={EXAMPLE_ROUNDS.unknown} /> },
  { id: "blast-mode-bar-round-eight", title: "Blast mode's bar, eight buys", frame: "desktop", height: 240, render: () => <BlastModeBarExample rounds={EXAMPLE_ROUNDS.eight} /> },
  { id: "blast-mode-bar-round-sells", title: "Blast mode's bar, three sells on their way", frame: "desktop", height: 240, render: () => <BlastModeBarExample rounds={EXAMPLE_ROUNDS.sells} /> },
];

export default examples;
