import type { KitExample } from "../../kit/catalog/example.ts";
import { rows, row, now } from "../vesting/example-data.ts";
import { VestingRecord } from "./VestingRecord.tsx";

const examples: KitExample[] = [
  { id: "profile-vesting-ready", title: "Available and upcoming", frame: "both", height: 760,
    render: () => <VestingRecord rows={rows} now={now} wallet={row.beneficiary} receiving /> },
  { id: "profile-vesting-hidden", title: "Hidden balances", frame: "both",
    render: () => <VestingRecord rows={rows} now={now} wallet={row.beneficiary} receiving hidden /> },
  { id: "profile-vesting-created", title: "Created schedules", frame: "both",
    render: () => <VestingRecord rows={rows} now={now} wallet={row.creator!} receiving={false} /> },
  { id: "profile-vesting-history", title: "Past schedules", frame: "both",
    render: () => <VestingRecord rows={[{ ...row, released: row.total, status: "closed" }]} now={now} wallet={row.beneficiary} receiving={false} /> },
];
export default examples;
