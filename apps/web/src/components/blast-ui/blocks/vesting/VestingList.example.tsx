import { RiskBadge, VestingList } from "./VestingList.tsx";
import { rows, row, now } from "./example-data.ts";
import type { KitExample } from "../../kit/catalog/example.ts";

const examples: KitExample[] = [
  { id: "vesting-explore", title: "Explore schedules", frame: "both", render: () => <VestingList rows={rows} now={now} wallet={null} explore /> },
  { id: "vesting-explore-names", title: "Public names and self lock", frame: "both", render: () =>
    <VestingList rows={[row, { ...rows[1]!, creator: row.beneficiary }]} now={now} wallet={null} explore
      name={(_, address) => address === row.creator ? "@novatrader" : "long-public-name.sui"} /> },
  { id: "vesting-explore-claim", title: "Explore as recipient", frame: "both", render: () => <VestingList rows={rows} now={now} wallet={row.beneficiary} explore /> },
  { id: "vesting-coin-claim", title: "Coin panel with claim and recipient", frame: "both", render: () =>
    <VestingList rows={rows} now={now} wallet={row.beneficiary} onCoin /> },
  { id: "vesting-shield", title: "Irrevocable", frame: "both", render: () => <RiskBadge row={row} /> },
  { id: "vesting-receiving", title: "Available to claim", frame: "both", render: () => <VestingList rows={rows} now={now} wallet={row.beneficiary} /> },
  { id: "vesting-public", title: "Public schedules", frame: "both", render: () => <VestingList rows={rows} now={now} wallet={null} /> },
  { id: "vesting-hidden", title: "Hidden balances", frame: "both", render: () => <VestingList rows={rows} now={now} wallet={row.beneficiary} hidden /> },
  { id: "vesting-history", title: "Canceled and closed", frame: "both", render: () => <VestingList rows={[{ ...row, status: "closed", released: row.total }, { ...rows[1]!, status: "canceled", refunded: "95000000000" }]} now={now} wallet={null} /> },
  { id: "vesting-created", title: "Outgoing wallet and future release", frame: "both", render: () => <VestingList rows={[{ ...row, released: "0", terms: { kind: "linear", start_ms: String(now + 86400000n), period_ms: "86400000", cliff_ms: "0", periods: "30" } }]} now={now} wallet={row.creator} /> },
  { id: "vesting-stream", title: "Streaming and fully unlocked", frame: "both", render: () => <VestingList rows={[{ ...row, terms: { kind: "linear", start_ms: String(now - 5000000n), period_ms: "1", cliff_ms: "0", periods: "10000000" } }, { ...rows[1]!, terms: { kind: "checkpoints", checkpoints: [{ timestamp_ms: String(now), cumulative_amount: row.total }] } }]} now={now} wallet={row.beneficiary} /> },
  { id: "vesting-unknown", title: "Unknown dev and decimals", frame: "both", render: () => <VestingList rows={[{ ...row, developer: null, coin_decimals: null, coin_symbol: "A_VERY_LONG_TICKER", total: "18446744073709551615" }]} now={now} wallet={null} /> },
];
export default examples;
