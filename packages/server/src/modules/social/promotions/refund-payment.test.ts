import assert from "node:assert/strict";
import test from "node:test";

import { SUI_COIN_TYPE, USDC_COIN_TYPE } from "@blast/core/lib/sui/coin-types.ts";
import type { ExecutedTransfer } from "@blast/server/modules/social/coins/transfers.ts";

import { refundPayment } from "./refund-payment.ts";

const BUYER = `0x${"b1".repeat(32)}`;
const TREASURY = `0x${"0c".repeat(32)}`;
const ORDERED = Date.UTC(2026, 11, 20);
const owed = { buyer: BUYER, coinType: SUI_COIN_TYPE, amount: 25n, orderedAt: new Date(ORDERED) };
const change = (address: string, amount: string, coinType = "0x2::sui::SUI") => ({ address, amount, coinType });
const sent: ExecutedTransfer = {
  success: true, sender: TREASURY, timestampMs: ORDERED + 1, balanceChanges: [change(TREASURY, "-26"), change(BUYER, "25")],
};
const asked = (transaction: Partial<ExecutedTransfer> | null) =>
  refundPayment("digest", owed, { executed: async () => transaction && { ...sent, ...transaction } });

test("a refund counts only when Sui shows that it left the buyer with what they are owed", async () => {
  assert.equal(await asked({}), "paid");
  assert.equal(await asked({ balanceChanges: [change(BUYER, "20"), change(BUYER, "6")] }), "paid", "more than owed");
  for (const [why, wrong] of Object.entries<Partial<ExecutedTransfer>>({
    "it failed": { success: false },
    "too little": { balanceChanges: [change(BUYER, "24")] },
    "another coin": { balanceChanges: [change(BUYER, "25", USDC_COIN_TYPE)] },
    "somebody else got it": { balanceChanges: [change(TREASURY, "25")] },
    "the buyer sent it": { sender: BUYER },
    "older than the order": { timestampMs: ORDERED - 1 },
    "as old as the order": { timestampMs: ORDERED },
  })) assert.equal(await asked(wrong), "not_paid", why);
  assert.equal(await asked(null), "unknown", "Sui does not have it");
  assert.equal(await asked({ timestampMs: null }), "unknown", "not in a checkpoint yet");
  assert.equal(await refundPayment("digest", owed, { executed: () => Promise.reject(new Error("offline")) }), "unknown");
});
