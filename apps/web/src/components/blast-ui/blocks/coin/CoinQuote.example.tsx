import type { KitExample } from "#web/components/blast-ui/kit/catalog/example.ts";
import { FactRows } from "#web/components/blast-ui/kit/TransactionForm.tsx";
import { QuoteExample } from "./CoinQuote.example.client.tsx";

const examples: KitExample[] = [
  { id: "coin-quote-waiting", title: "Finding a price", frame: "both", render: () => <QuoteExample state="loading" /> },
  { id: "coin-quote-buy", title: "Sponsored buy", frame: "both", render: () => <QuoteExample state="buy" /> },
  { id: "coin-quote-sell", title: "Sell with wallet fees", frame: "both", render: () => <QuoteExample state="sell" /> },
  { id: "coin-quote-long-route", title: "A long route, opened", frame: "both", render: () => <QuoteExample state="long-route" /> },
  { id: "trade-facts", title: "The rows alone, one still unknown", frame: "both", render: () => <FactRows aria-label="Order details" rows={[{ label: "Each buy", value: "2 SUI" }, { label: "Last buy", value: "In 4 hours" }, { label: "Fees", value: null }]} /> },
];

export default examples;
