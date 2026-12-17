import { VestingCard, VestingShare } from "./VestingCard.tsx";
import { rows, row, now, single, unlock } from "./example-data.ts";
import type { KitExample } from "../../kit/catalog/example.ts";
const examples: KitExample[] = [
  { id: "vesting-card-single", title: "One-time release", frame: "both", render: () => <VestingCard schedule={single} now={now} symbol="NOVA" /> },
  { id: "vesting-card-unlocked", title: "One-time unlock to a recipient", frame: "both", render: () => <VestingCard schedule={{...single, beneficiary: row.beneficiary}} now={unlock} symbol="NOVA" /> },
  { id: "vesting-card", title: "Public schedule", frame: "both", render: () => <VestingCard schedule={row} now={now} symbol="NOVA" /> },
  { id: "vesting-card-share", title: "Open share preview", frame: "both", render: () => <VestingShare schedule={row} now={now} symbol="NOVA" /> },
  { id: "vesting-card-risk", title: "Cancelable lock", frame: "both", render: () => <VestingCard schedule={rows[1]!} now={now} symbol="NOVA" /> },
  { id: "vesting-card-refund", title: "Refunded", frame: "both", render: () => <VestingCard schedule={{...row, status: "canceled", refunded: "95000000000"}} now={now} symbol="NOVA" /> },
  { id: "vesting-card-paid", title: "Paid out", frame: "both", render: () => <VestingCard schedule={{...row, released: row.total, status: "closed"}} now={now} symbol="NOVA" /> },
];
export default examples;
