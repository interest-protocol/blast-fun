import type { DirectoryRow } from "#web/lib/vesting/directory.ts";
import type { CreationInput } from "#web/lib/vesting/creation-model.ts";
import type { CreationReviewState } from "./CreationReview.tsx";
import { PREFERRED_COINS } from "@blast/core/modules/social/portfolio/core-coins.ts";

const address = (digit: string) => "0x" + digit.repeat(64);
export const row: DirectoryRow = {
  schedule_id: address("1"), coin_type: address("2") + "::nova::NOVA", coin_symbol: "NOVA", coin_name: "Nova",
  coin_decimals: 6, coin_icon_url: "/examples/nova.svg", creator: address("3"), developer: address("3"), beneficiary: address("4"),
  total: "100000000000", released: "5000000000", refunded: "0", refund_recipient: null, cancel_cap_id: null,
  created_timestamp_ms: null, created_digest: null, indexed: true, status: "active",
  terms: { kind: "linear", start_ms: "1796083200000", period_ms: "86400000", cliff_ms: "0", periods: "60" },
};
export const rows = [row, { ...row, schedule_id: address("5"), developer: row.beneficiary, refund_recipient: row.creator }];
export const now = 1797292800000n;
const A = `0x${"a".repeat(64)}`;
const sui = PREFERRED_COINS.find((item) => item.symbol === "SUI")!;
export const coin = { ...sui, key: "sui", iconUrl: sui.logoUrl, round: true };
export const review: CreationReviewState = {
  coin, sender: A,
  intent: { action: "create", coinType: coin.coinType, total: "124968397112711982", beneficiary: A, refundRecipient: A, cancelCapRecipient: `0x${"b".repeat(64)}`,
    schedule: { kind: "linear", start_ms: String(Date.parse("2026-10-17T22:30:00Z")), period_ms: "2592000000", periods: "12", cliff_ms: "0" } },
  attempt: { request_id: "fixture", action: "create", state: "submitted", digest: "fixture", transaction_bytes: "not-signable", schedule_id: null, gas_budget: "7388640", expires_at_ms: 9999999999999, sponsor_reservation_id: "fixture" },
};
export const draft: CreationInput = {
  coinType: coin.coinType,
  decimals: coin.decimals,
  total: "0.000000003",
  beneficiary: `0x${"a".repeat(64)}`,
  kind: "checkpoints",
  start: "",
  end: "",
  periodDays: "30",
  periods: "12",
  cliffDays: "0",
  releases: [
    { key: "one", date: "2030-01-01T12:00", amount: "0.000000001" },
    { key: "two", date: "2030-02-01T12:00", amount: "0.000000002" },
  ],
  cancelable: false,
  refund: "",
  capRecipient: "",
};

export const unlock = 1827662400000n;
export const single: DirectoryRow = {
  ...row, beneficiary: row.creator!, total: "10672914546573066", coin_decimals: 9, released: "0",
  terms: { kind: "checkpoints", checkpoints: [{ timestamp_ms: String(unlock), cumulative_amount: "10672914546573066" }] },
};
