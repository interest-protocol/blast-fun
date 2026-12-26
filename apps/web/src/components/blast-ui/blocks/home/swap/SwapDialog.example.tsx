import type { KitExample } from "../../../kit/catalog/example.ts";
import { SwapExample } from "./example-swap.tsx";
import { SwapPanelExample } from "./SwapDialog.example.client.tsx";

const examples: KitExample[] = [
  { id: "swap-empty", title: "Swap (board: opened from Swap, no coin yet)", frame: "desktop", height: 900, render: () => <SwapExample state="empty" /> },
  { id: "swap-buy", title: "Swap, STONE picked (quote, line, Buy)", frame: "desktop", height: 900, render: () => <SwapExample state="buy" /> },
  { id: "swap-pick-pay", title: "Swap, picking the pay coin (Recent, Yours, Trending)", frame: "desktop", height: 900, render: () => <SwapExample state="pickPay" /> },
  { id: "swap-pick-get", title: "Swap, picking the coin to get", frame: "desktop", height: 900, render: () => <SwapExample state="pickGet" /> },
  { id: "swap-search", title: "Swap, search results", frame: "desktop", height: 900, render: () => <SwapExample state="search" /> },
  { id: "swap-search-none", title: "Swap, search with no match", frame: "desktop", height: 900, render: () => <SwapExample state="searchNone" /> },
  { id: "swap-short", title: "Swap, not enough SUI", frame: "desktop", height: 900, render: () => <SwapExample state="short" /> },
  { id: "swap-long-quote", title: "Swap, a long quote (every digit shows; the coin moves under it)", frame: "both", height: 900, render: () => <SwapExample state="longQuote" /> },
  { id: "swap-invalid-slippage", title: "Swap, invalid slippage", frame: "both", height: 900, render: () => <SwapExample state="invalidSlippage" /> },
  { id: "swap-reading", title: "Swap, the first quote on its way", frame: "both", height: 900, render: () => <SwapExample state="reading" /> },
  { id: "swap-review", title: "Swap, the price moved before the signature", frame: "both", height: 900, render: () => <SwapExample state="review" /> },
  { id: "swap-failed", title: "Swap, a failed press", frame: "both", height: 900, render: () => <SwapExample state="failed" /> },
  { id: "swap-busy", title: "Swap, signing", frame: "desktop", height: 900, render: () => <SwapExample state="busy" /> },
  { id: "swap-done", title: "Swap, bought", frame: "both", height: 900, render: () => <SwapExample state="done" /> },
  { id: "swap-panel", title: "Swap on a page, STONE picked (Trade)", frame: "both", height: 700, render: () => <SwapPanelExample /> },
];

export default examples;
