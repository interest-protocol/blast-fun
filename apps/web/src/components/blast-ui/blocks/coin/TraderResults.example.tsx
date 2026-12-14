import type { KitExample } from "#web/components/blast-ui/kit/catalog/example.ts";
import { TraderResults, BuyerMetric, BuyerShare } from "./TraderResults.tsx";
import { RetryTraders } from "./TraderResults.example.client.tsx";

const callsign = "longest_name_1234567";
const trader = {
  actor: { type: "account", callsign, path: `/@${callsign}`, display_name: null, x_handle: null, avatar_url: null, verified: false },
  bought_usd: "12.00", sold_usd: "10.00", holding_usd: "0.00", pnl_usd: "-2.00",
} as const;

const data = { through_ms: 0, buyers_today: null, public_traders: [trader] };

const examples: KitExample[] = [
  { id: "coin-traders-exit", title: "Full exit", frame: "both", render: () => <TraderResults data={data} hidden={false} /> },
  { id: "coin-traders-hidden", title: "Hidden amounts", frame: "both", render: () => <TraderResults data={data} hidden /> },
  { id: "coin-traders-retry", title: "Recover and show empty ranking", frame: "both", render: () => <RetryTraders /> },
  { id: "coin-buyers-missing", title: "Unavailable buyer share", frame: "both", render: () => <dl><BuyerMetric data={null} /></dl> },
  { id: "coin-buyers", title: "New to Blast", frame: "both", render: () => <BuyerShare data={{ ...data, through_ms: Date.UTC(2099, 0, 1, 12), buyers_today: { since_ms: Date.UTC(2099, 0, 1), wallets: 10, new_to_blast: 3 } }} /> },
];

export default examples;
