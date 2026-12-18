"use client";

import type { VestingHistoryEvent } from "@blast/core/modules/vesting/model.ts";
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
const id = (digit: string) => "0x" + digit.repeat(64);
const at = (days: number) => String(nowMs - days * day);
/** One of each, each on its own schedule: your claim, a claim on your schedule, schedules created, a presale, a cancel and a close. */
const events: VestingHistoryEvent[] = [
  base,
  { ...base, event_id: "8:1:0", timestamp_ms: at(1), digest: "4Hq8", schedule_id: id("b"), beneficiary: mira, creator: me, amount: "400000000000", released: "2400000000000" },
  { ...base, event_id: "7:1:0", kind: "created", timestamp_ms: at(20), digest: "7Kd2", schedule_id: id("b"), beneficiary: mira, creator: me, amount: null, released: null },
  { ...base, event_id: "6:1:0", kind: "created", timestamp_ms: at(30), digest: "2Wm5", amount: null, released: null },
  { ...base, event_id: "5:1:0", kind: "created", timestamp_ms: at(60), digest: "8Pz1", schedule_id: id("d"), presale_id: id("e"), creator: me, total: "52000000000000", amount: null, released: null },
  { ...base, event_id: "4:1:0", kind: "canceled", timestamp_ms: at(90), digest: "3Ty7", schedule_id: id("f"), amount: "1200000000000", refunded: "8800000000000", released: "1200000000000" },
  { ...base, event_id: "3:1:0", kind: "closed", timestamp_ms: at(400), digest: "6Nb4", schedule_id: id("9"), amount: null, released: "10000000000000" },
];
const noop = () => {};
const views = {
  events: { events, failed: false, retry: noop, more: { loading: false, failed: false, load: noop } },
  hidden: { events, failed: false, retry: noop, more: null },
  moreFailed: { events, failed: false, retry: noop, more: { loading: false, failed: true, load: noop } },
  empty: { events: [], failed: false, retry: noop, more: null },
  failed: { events: null, failed: true, retry: noop, more: null },
  loading: { events: null, failed: false, retry: noop, more: null },
} satisfies Record<string, VestingHistoryView>;

/** The History list in one of its states; its Show more and Try again handlers need a client tree. */
export function VestingHistoryExample({ shape }: Readonly<{ shape: keyof typeof views }>) {
  return <VestingHistoryList view={views[shape]} wallet={me} nowMs={nowMs} hidden={shape === "hidden"} />;
}
