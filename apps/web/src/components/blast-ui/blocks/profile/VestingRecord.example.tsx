import type { KitExample } from "../../kit/catalog/example.ts";
import type { DirectoryRow } from "#web/lib/vesting/directory.ts";
import { rows, row, now } from "../vesting/example-data.ts";
import { VestingRecord, VestingRecordSkeleton } from "./VestingRecord.tsx";

const SUI = "0x0000000000000000000000000000000000000000000000000000000000000002::sui::SUI";
const named = (digit: string) => "0x" + digit.repeat(64);
const me = row.creator!;
/** The creator's own schedules: one to themself, one to a Blast account, one to a SuiNS name, one to a bare wallet. */
const created: DirectoryRow[] = [
  { ...row, schedule_id: named("6"), beneficiary: me },
  { ...row, schedule_id: named("7"), beneficiary: named("8"), coin_type: SUI, coin_symbol: "SUI", coin_icon_url: null, coin_decimals: 9, total: "2500000000000", released: "0", refund_recipient: me, cancel_cap_id: named("9") },
  { ...row, schedule_id: named("a"), beneficiary: named("b"), total: "12500000000" },
  { ...row, schedule_id: named("c"), beneficiary: named("d"), total: "740000000", released: "0" },
];
/** Past schedules: paid out in full to you, paid out to a name, and one cancelled early. */
const history: DirectoryRow[] = [
  { ...row, schedule_id: named("e"), beneficiary: me, released: row.total, status: "closed" },
  { ...created[1]!, schedule_id: named("f"), released: "2500000000000", status: "closed" },
  { ...row, schedule_id: "0x" + "ab".repeat(32), beneficiary: named("b"), total: "9000000000", released: "3100000000", refunded: "5900000000", refund_recipient: me, cancel_cap_id: named("9"), status: "canceled" },
];
const names: Record<string, string> = { [named("8")]: "@lunar_fox_9487", [named("b")]: "mira.sui" };
const name = (_: DirectoryRow, address: string) => names[address];

const examples: KitExample[] = [
  { id: "profile-vesting-ready", title: "Available and upcoming", frame: "both", height: 760,
    render: () => <VestingRecord rows={rows} now={now} wallet={row.beneficiary} receiving /> },
  { id: "profile-vesting-hidden", title: "Hidden balances", frame: "both",
    render: () => <VestingRecord rows={rows} now={now} wallet={row.beneficiary} receiving hidden /> },
  { id: "profile-vesting-created", title: "Created schedules: you, an account, a SuiNS name, a wallet", frame: "both", height: 560,
    render: () => <VestingRecord rows={created} now={now} wallet={me} receiving={false} name={name} /> },
  { id: "profile-vesting-history", title: "Past schedules: paid out and cancelled", frame: "both", height: 460,
    render: () => <VestingRecord rows={history} now={now} wallet={me} receiving={false} name={name} /> },
  { id: "profile-vesting-loading", title: "Loading: schedule rows in the real row's shape", frame: "both", height: 380,
    render: () => <VestingRecordSkeleton /> },
];
export default examples;
