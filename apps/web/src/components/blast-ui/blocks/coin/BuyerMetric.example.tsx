import type { KitExample } from "#web/components/blast-ui/kit/catalog/example.ts";
import { BuyerMetric, BuyerShare } from "./BuyerMetric.tsx";

const data = { through_ms: Date.UTC(2099, 0, 1, 12), buyers_today: { since_ms: Date.UTC(2099, 0, 1), wallets: 10, new_to_blast: 3 }, public_traders: [] };

const examples: KitExample[] = [
  { id: "coin-buyers-missing", title: "New to Blast while it reads (no row once it answers without a figure)", frame: "both", render: () => <dl><BuyerMetric data={null} /></dl> },
  { id: "coin-buyers-pending", title: "New to Blast on its way", frame: "both", render: () => <BuyerShare data={null} pending /> },
  { id: "coin-buyers", title: "New to Blast", frame: "both", render: () => <BuyerShare data={data} /> },
];

export default examples;
