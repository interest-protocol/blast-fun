import assert from "node:assert/strict";
import test from "node:test";
import { historyKey, parseRecents, recentCoin, recentPath, updateRecents } from "./recent-coins.ts";

const sale = "0x" + "e".repeat(64);
function make(n: number) {
  return recentCoin({ coinType: "0x" + n + "::coin::COIN", symbol: "$COIN" + n, iconUrl: null })!;
}

test("pin first, keep eight recent visits, deduplicate aliases and drop the oldest", () => {
  const pin = make(1);
  let history = updateRecents(parseRecents(null), { kind: "pin", coin: pin });
  for (let n = 2; n <= 12; n++) history = updateRecents(history, { kind: "visit", coin: make(n) });
  assert.equal(history.coins.length, 9);
  assert.deepEqual(history.coins.slice(0, 3), [pin, make(12), make(11)]);
  const other = { ...make(10), presaleId: sale };
  history = updateRecents(history, { kind: "visit", coin: other });
  assert.equal(history.coins.length, 9);
  assert.equal(history.coins[1]?.presaleId, sale);
  assert.equal(recentPath(other), "/presale/" + sale);
  assert.equal(recentPath(pin), "/coin/" + encodeURIComponent(pin.coinType));
  history = updateRecents(history, { kind: "remove", type: pin.coinType });
  assert.equal(history.pin, null);
  assert.equal(history.coins.length, 8);
  history = updateRecents(history, { kind: "pin", coin: make(9) });
  assert.equal(history.coins[0]?.symbol, "COIN9");
  assert.equal(updateRecents(history, { kind: "pin", coin: make(9) }).pin, null);
  assert.deepEqual(parseRecents(JSON.stringify(history)), history);
});

test("reject malformed history and keep routes and marks safe", () => {
  const one = make(1);
  for (const raw of ["{", "null", JSON.stringify({ coins: [one, one] }), JSON.stringify({ coins: Array(10).fill(one) })]) {
    assert.equal(parseRecents(raw).coins.length, 0);
  }
  assert.equal(recentCoin({ ...one, presaleId: "../../other" }), null);
  assert.equal(recentCoin({ ...one, coinType: "javascript:alert(1)" }), null);
  assert.equal(recentCoin({ ...one, iconUrl: "data:image/svg+xml,bad" })?.iconUrl, null);
  assert.equal(recentCoin({ ...one, coinType: null }), null);
});

test("a pending or refused session never reads guest or account history", () => {
  const guest = { status: "signed_out", account: null, refresh: () => undefined } as const;
  assert.equal(historyKey(null), null);
  assert.equal(historyKey({ ...guest, sessionStatus: "pending" }), null);
  assert.equal(historyKey({ ...guest, sessionStatus: "refused" }), null);
  assert.ok(historyKey({ ...guest, sessionStatus: "signed_out" }));
});
