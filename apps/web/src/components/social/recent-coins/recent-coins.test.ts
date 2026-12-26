import { TEST_SUI_COIN_TYPES } from "@blast/core/web/contracts/create.ts";
import assert from "node:assert/strict";
import test from "node:test";
import { listedType } from "../../../../../../packages/core/test/fixtures/modules/social/listed-coins.ts";
import { historyKey, parseRecents, recentCoin, recentMarketBatches, recentPath, updateRecents } from "./recent-coins.ts";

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

test("a third visit reads a coin with its own start alone, and any other in the regular market batch", () => {
  const bell = { ...make(1), symbol: "BELL", coinType: listedType("BELL") };
  const visor = { ...make(2), symbol: "Visor", coinType: listedType("Visor") };
  const current = make(3);
  assert.deepEqual(recentMarketBatches([current, visor, bell], current.coinType), [[visor.coinType], [bell.coinType]]);
  const saleCoin = { ...make(4), presaleId: sale };
  const coins = [current, bell, visor, saleCoin, bell];
  assert.deepEqual(recentMarketBatches(coins, current.coinType), [[visor.coinType, sale].sort(), [bell.coinType]]);
  assert.deepEqual(recentMarketBatches([bell, visor], bell.coinType), [[visor.coinType]]);
});

test("test token identities and quotes are never recorded, even under an ordinary ticker", () => {
  for (const type of TEST_SUI_COIN_TYPES) {
    assert.equal(recentCoin({ ...make(1), quoteType: type }), null);
    const mixed = type.replace(/^0x[0-9a-f]+/, address => "0x" + address.slice(2).toUpperCase());
    assert.equal(recentCoin({ ...make(1), quoteType: mixed }), null);
    assert.ok(recentCoin({ ...make(1), quoteType: type.toLowerCase() }));
    assert.equal(recentCoin({ ...make(1), coinType: type }), null);
  }
  assert.ok(recentCoin({ ...make(1), symbol: "TEST_SUI" }));
});
