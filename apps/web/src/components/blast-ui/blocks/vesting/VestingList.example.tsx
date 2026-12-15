import { VestingList } from "./VestingList.tsx";
import { rows, row, now } from "./example-data.ts";
import type { KitExample } from "../../kit/catalog/example.ts";

const examples: KitExample[] = [
  { id: "vesting-receiving", title: "Available to claim", frame: "both", render: () => <VestingList rows={rows} now={now} wallet={row.beneficiary} /> },
  { id: "vesting-public", title: "Public schedules", frame: "both", render: () => <VestingList rows={rows} now={now} wallet={null} /> },
  { id: "vesting-hidden", title: "Hidden balances", frame: "both", render: () => <VestingList rows={[row]} now={now} wallet={null} hidden /> },
  { id: "vesting-history", title: "Canceled and closed", frame: "both", render: () => <VestingList rows={[{ ...row, status: "closed", released: row.total }, { ...rows[1]!, status: "canceled", refunded: "95000000000" }]} now={now} wallet={null} /> },
  { id: "vesting-unknown", title: "Unknown dev and decimals", frame: "both", render: () => <VestingList rows={[{ ...row, developer: null, coin_decimals: null, coin_symbol: "A_VERY_LONG_TICKER", total: "18446744073709551615" }]} now={now} wallet={null} /> },
];
export default examples;
