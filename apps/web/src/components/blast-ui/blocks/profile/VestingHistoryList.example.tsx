import type { VestingHistoryEvent } from "@blast/core/modules/vesting/model.ts";
import type { KitExample } from "../../kit/catalog/example.ts";
import { VestingHistoryList, type VestingHistoryView } from "./VestingHistoryList.tsx";

const me = "0x" + "1".repeat(64);
const mira = "0x" + "2".repeat(64);
const nowMs = 1789448400000;
const base: VestingHistoryEvent = {
  event_id: "9:1:0", kind: "claimed", timestamp_ms: String(nowMs - 3_600_000), digest: "9mRqxKcV3eXyBPsGvN4kU7Lq2DtWfAhZoJ8cY5nT1aE",
  schedule_id: "0x" + "a".repeat(64), presale_id: null, coin_type: "0x" + "c".repeat(64) + "::pilot::PILOT", coin_symbol: "PILOT",
  coin_decimals: 9, coin_icon_url: null, beneficiary: me, creator: mira, refund_recipient: mira,
  total: "10000000000000", amount: "1250000000000", refunded: null, released: "3000000000000",
};
const day = 86_400_000;
/** One of each: your claim, a claim on your schedule, schedules created, a presale, a cancel and a close. */
const events: VestingHistoryEvent[] = [
  base,
  { ...base, event_id: "8:1:0", timestamp_ms: String(nowMs - day), beneficiary: mira, creator: me, amount: "400000000000", released: "2400000000000" },
  { ...base, event_id: "7:1:0", kind: "created", timestamp_ms: String(nowMs - 2 * day), beneficiary: mira, creator: me, amount: null, released: null },
  { ...base, event_id: "6:1:0", kind: "created", timestamp_ms: String(nowMs - 3 * day), amount: null, released: null },
  { ...base, event_id: "5:1:0", kind: "created", timestamp_ms: String(nowMs - 4 * day), presale_id: "0x" + "e".repeat(64), creator: me, total: "52000000000000", amount: null, released: null },
  { ...base, event_id: "4:1:0", kind: "canceled", timestamp_ms: String(nowMs - 40 * day), amount: "1200000000000", refunded: "8800000000000", released: "1200000000000" },
  { ...base, event_id: "3:1:0", kind: "closed", timestamp_ms: String(nowMs - 400 * day), amount: null, released: "10000000000000" },
];
const ready = (more: VestingHistoryView["more"] = null): VestingHistoryView => ({ events, failed: false, retry: () => {}, more });

const examples: KitExample[] = [
  { id: "vesting-history-events", title: "Claims and schedule changes, newest first", frame: "both", height: 640,
    render: () => <VestingHistoryList view={ready({ loading: false, failed: false, load: () => {} })} wallet={me} nowMs={nowMs} /> },
  { id: "vesting-history-hidden", title: "Hidden balances: figures masked, words kept", frame: "both", height: 600,
    render: () => <VestingHistoryList view={ready()} wallet={me} nowMs={nowMs} hidden /> },
  { id: "vesting-history-more-failed", title: "The next page failed", frame: "both", height: 640,
    render: () => <VestingHistoryList view={ready({ loading: false, failed: true, load: () => {} })} wallet={me} nowMs={nowMs} /> },
  { id: "vesting-history-empty", title: "No events for this wallet", frame: "both", height: 260,
    render: () => <VestingHistoryList view={{ events: [], failed: false, retry: () => {}, more: null }} wallet={me} nowMs={nowMs} /> },
  { id: "vesting-history-failed", title: "History unavailable", frame: "both", height: 300,
    render: () => <VestingHistoryList view={{ events: null, failed: true, retry: () => {}, more: null }} wallet={me} nowMs={nowMs} /> },
  { id: "vesting-history-loading", title: "Loading: rows in the real row's shape", frame: "both", height: 420,
    render: () => <VestingHistoryList view={{ events: null, failed: false, retry: () => {}, more: null }} wallet={me} nowMs={nowMs} /> },
];
export default examples;
