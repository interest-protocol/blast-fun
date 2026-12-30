import type { DirectoryRow } from "#web/lib/vesting/directory.ts";
import type { CreationInput } from "#web/lib/vesting/creation-model.ts";
import type { CreationReviewState } from "./CreationReview.tsx";
import { SUI_COIN_TYPE } from "@blast/core/lib/sui/coin-types.ts";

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
const month = 2_629_800_000;
/** One coin's vestings of every kind: monthly after a wait, all on one day, streaming, one that can be canceled, and one that ended. */
export const coinRows: DirectoryRow[] = [
  { ...row, beneficiary: address("3"), total: "120000000000", released: "0", terms: { kind: "linear", start_ms: String(now - 5n * 86_400_000n), period_ms: String(month), cliff_ms: String(3 * month), periods: "24" } },
  { ...row, schedule_id: address("6"), beneficiary: address("7"), total: "60000000000", released: "0", terms: { kind: "checkpoints", checkpoints: [{ timestamp_ms: String(now + 200n * 86_400_000n), cumulative_amount: "60000000000" }] } },
  { ...row, schedule_id: address("8"), beneficiary: address("9"), total: "40000000000", released: "4000000000", terms: { kind: "linear", start_ms: String(now - 60n * 86_400_000n), period_ms: "1", cliff_ms: "0", periods: "31536000000" } },
  { ...row, schedule_id: address("a"), beneficiary: address("b"), refund_recipient: row.creator, total: "20000000000", released: "0", terms: { kind: "linear", start_ms: String(now - 40n * 86_400_000n), period_ms: String(month), cliff_ms: "0", periods: "12" } },
  { ...row, schedule_id: address("c"), beneficiary: address("d"), status: "closed", total: "5000000000", released: "5000000000" },
];
const A = `0x${"a".repeat(64)}`;
export const coin = { key: "sui", coinType: SUI_COIN_TYPE, symbol: "SUI", name: "Sui", decimals: 9, iconUrl: "/blast-ui/coins/sui.svg", round: true };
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
