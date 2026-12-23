import assert from "node:assert/strict";
import test from "node:test";
import { pnlHistory } from "@blast/server/modules/social/portfolio/pnl.ts";
import type { CostBasisLedger } from "@blast/server/modules/social/portfolio/cost-basis.ts";
import type { WalletHoldings } from "@blast/server/modules/social/portfolio/wallet-holdings.ts";
import { createTraderHistories, TRADER_HISTORY_MAX_AGE_MS, TRADER_HISTORY_RETRY_MS, type ReadHistory } from "./trader-histories.ts";

const NOW = 1_800_000_000_000;
const buy = (asset_id: string): CostBasisLedger["rows"][number] =>
  ({ kind: "trade_buy", asset_id, presale_id: null, actor: "0xa", quote_amount: "1", coin_amount: "100", quote_refund: null, usd_value: "5" });
const history = pnlHistory({ rows: [buy("orbit")], truncated: false });
function wallet(balance: string, status: "ready" | "syncing" = "ready"): WalletHoldings {
  const holding = { coin_type: "orbit::coin::ORBIT", balance, name: null, symbol: "ORBIT", decimals: 0, icon_url: null, presale_id: null, launch_id: "orbit", price: null, priceUnavailable: false };
  return { holdings: [holding], sync: { status, checkpoint: "10", as_of_ms: NOW } };
}
const read = (extra: Partial<ReadHistory> = {}): ReadHistory => ({ history, wallets: "w1", holdings: wallet("100"), complete: true, recent: false, ...extra });

test("a kept history answers until the balances or the wallets change, whatever the price", () => {
  const kept = createTraderHistories();
  assert.equal(kept.due("maya", "w1", NOW), true, "never read");
  kept.keep("maya", read(), NOW);
  assert.equal(kept.due("maya", "w1", NOW + 1), false);
  assert.equal(kept.find("maya", "w1", wallet("100")), history);
  assert.equal(kept.due("maya", "w2", NOW + 1), true, "a wallet was linked");
  assert.equal(kept.find("maya", "w2", wallet("100")).unread, true);
  assert.equal(kept.find("maya", "w1", wallet("99")).unread, true, "coins moved without a trade");
  assert.equal(kept.due("maya", "w1", NOW + 1), true);
  kept.keep("maya", read(), NOW);
  kept.expire("maya");
  assert.equal(kept.due("maya", "w1", NOW + 1), true, "a trade, until it is read");
  kept.prune(new Map());
  assert.deepEqual(kept.size(), { accounts: 0, coins: 0 });
});

test("each account is read again within the hour, in a minute of its own", () => {
  const kept = createTraderHistories();
  const accounts = Array.from({ length: 1_200 }, (_, index) => `account-${index}`);
  for (const account of accounts) kept.keep(account, read(), NOW);
  const dueAt = (at: number) => accounts.filter((account) => kept.due(account, "w1", at)).length;
  assert.equal(dueAt(NOW + TRADER_HISTORY_MAX_AGE_MS), accounts.length);
  const perMinute = Array.from({ length: 60 }, (_, minute) => dueAt(NOW + (minute + 1) * 60_000) - dueAt(NOW + minute * 60_000));
  assert.ok(Math.max(...perMinute) <= 40, `20 a minute on average, at most ${Math.max(...perMinute)}`);
});

test("an incomplete history waits longer each time, and starts over with news", () => {
  const kept = createTraderHistories();
  let at = NOW;
  const waits: number[] = [];
  const wait = (extra: Partial<ReadHistory> = {}) => {
    kept.keep("maya", read({ complete: false, ...extra }), at);
    let passed = 0;
    while (!kept.due("maya", "w1", at + passed)) passed += 60_000;
    at += passed;
    return passed / TRADER_HISTORY_RETRY_MS;
  };
  for (let index = 0; index < 7; index += 1) waits.push(wait());
  assert.deepEqual(waits, [1, 2, 4, 8, 16, 30, 30]);
  assert.equal(wait({ holdings: wallet("120") }), 1, "other balances");
  assert.equal(wait({ holdings: wallet("120"), recent: true }), 1, "a trade");
});

test("a wallet that is not synced costs no read, and is read as soon as it is", () => {
  const kept = createTraderHistories();
  const unread = pnlHistory({ rows: [], truncated: true, unread: true });
  kept.keep("maya", read({ history: unread, holdings: wallet("100", "syncing"), complete: false }), NOW);
  assert.equal(kept.find("maya", "w1", wallet("100", "syncing")).unread, true);
  assert.equal(kept.due("maya", "w1", NOW + 1), false);
  kept.find("maya", "w1", wallet("100"));
  assert.equal(kept.due("maya", "w1", NOW + 1), true);
  // A known history outlives the time its wallet falls behind.
  kept.keep("maya", read(), NOW);
  kept.keep("maya", read({ history: unread, holdings: wallet("100", "syncing"), complete: false }), NOW + 1);
  assert.equal(kept.find("maya", "w1", wallet("100")), history);
});

test("a failed read is not tried again before its wait, and the memory has a limit", () => {
  const kept = createTraderHistories(2);
  kept.fail("maya", "w1", NOW);
  assert.equal(kept.find("maya", "w1", wallet("100")).unread, true);
  assert.equal(kept.due("maya", "w1", NOW + TRADER_HISTORY_RETRY_MS - 1), false);
  assert.equal(kept.due("maya", "w1", NOW + TRADER_HISTORY_RETRY_MS), true);
  for (const account of ["leo", "cy", "ben"]) kept.keep(account, read(), NOW);
  assert.equal(kept.size().coins, 2);
  assert.deepEqual([kept.covers("leo", "w1"), kept.covers("ben", "w1")], [false, true], "the one read longest ago went");
});
