import type { KitExample } from "#web/components/blast-ui/kit/catalog/example.ts";
import { QuoteExample } from "./CoinQuote.example.client.tsx";

const examples: KitExample[] = [
  { id: "coin-quote-waiting", title: "Finding a price", frame: "both", render: () => <QuoteExample state="loading" /> },
  { id: "coin-quote-buy", title: "Sponsored buy", frame: "both", render: () => <QuoteExample state="buy" /> },
  { id: "coin-quote-sell", title: "Sell with wallet fees", frame: "both", render: () => <QuoteExample state="sell" /> },
  { id: "coin-quote-long-route", title: "A long route, opened", frame: "both", render: () => <QuoteExample state="long-route" /> },
];

export default examples;
