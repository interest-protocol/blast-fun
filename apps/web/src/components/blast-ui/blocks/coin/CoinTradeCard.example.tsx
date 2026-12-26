import type { KitExample } from "#web/components/blast-ui/kit/catalog/example.ts";
import { CoinTradeCardExample } from "./CoinTradeCard.example.client.tsx";

const examples: KitExample[] = [
  { id: "trade-card-graduated", title: "Graduated coin: pay with any coin", frame: "both", render: () => <CoinTradeCardExample story="graduated" /> },
  { id: "trade-card-curve", title: "Bonding curve: pay in SUI", frame: "both", render: () => <CoinTradeCardExample story="curve" /> },
  { id: "trade-card-curve-sell", title: "Selling: the coin is fixed", frame: "both", render: () => <CoinTradeCardExample story="curve-sell" /> },
  { id: "trade-card-quote-coin", title: "Curve quoted in another coin", frame: "both", render: () => <CoinTradeCardExample story="quote-coin" /> },
  { id: "trade-card-signed-out", title: "Signed out", frame: "both", render: () => <CoinTradeCardExample story="signed-out" /> },
  { id: "trade-card-over", title: "Over the balance: the balance line turns red", frame: "both", render: () => <CoinTradeCardExample story="over" /> },
  { id: "trade-card-docked", title: "Phone sheet: the action docks", frame: "phone", render: () => <CoinTradeCardExample story="docked" /> },
  { id: "trade-card-reading", title: "Reading balances", frame: "both", render: () => <CoinTradeCardExample story="reading" /> },
  { id: "trade-card-long-route", title: "A long route, opened", frame: "both", render: () => <CoinTradeCardExample story="long-route" /> },
  { id: "trade-card-review", title: "The price changed: a second press", frame: "both", render: () => <CoinTradeCardExample story="review" /> },
  { id: "trade-card-failed", title: "A press that failed", frame: "both", render: () => <CoinTradeCardExample story="failed" /> },
];

export default examples;
