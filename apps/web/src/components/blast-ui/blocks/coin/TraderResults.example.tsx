import type { KitExample } from "#web/components/blast-ui/kit/catalog/example.ts";
import { TraderResults, BuyerMetric, BuyerShare } from "./TraderResults.tsx";
import { RetryTraders } from "./TraderResults.example.client.tsx";

const callsign = "longest_name_1234567";
const trader = {
  actor: { type: "account", callsign, path: `/@${callsign}`, display_name: null, x_handle: null, avatar_url: null, verified: false },
  bought_usd: "12.00", sold_usd: "10.00", holding_usd: "0.00", pnl_usd: "-2.00",
} as const;

// An unnamed wallet ranks beside named traders under its short address and opens its wallet page.
const address = `0x${"ad5e".padEnd(60, "0")}0606`;
const wallet = { actor: { type: "address", address, short: "0xad5e…0606" }, bought_usd: "40.00", sold_usd: "71.20", holding_usd: "0.00", pnl_usd: "31.20" } as const;

const data = { through_ms: 0, buyers_today: null, public_traders: [wallet, trader] };

const examples: KitExample[] = [
  { id: "coin-traders-exit", title: "Full exit", frame: "both", render: () => <TraderResults data={data} /> },
  { id: "coin-traders-hidden", title: "The viewer’s own row while balances are hidden", frame: "both", render: () => <TraderResults data={data} hidden={new Set([callsign])} /> },
  { id: "coin-traders-retry", title: "Recover and show empty ranking", frame: "both", render: () => <RetryTraders /> },
  { id: "coin-buyers-missing", title: "New to Blast while it reads (no row once it answers without a figure)", frame: "both", render: () => <dl><BuyerMetric data={null} /></dl> },
  { id: "coin-buyers-pending", title: "New to Blast on its way", frame: "both", render: () => <BuyerShare data={null} pending /> },
  { id: "coin-buyers", title: "New to Blast", frame: "both", render: () => <BuyerShare data={{ ...data, through_ms: Date.UTC(2099, 0, 1, 12), buyers_today: { since_ms: Date.UTC(2099, 0, 1), wallets: 10, new_to_blast: 3 } }} /> },
];

export default examples;
