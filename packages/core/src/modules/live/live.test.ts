import assert from "node:assert/strict";
import test from "node:test";

import { hintOf, PROVISIONAL_USD_RATE_MAX_AGE_MS, QuoteUsdRates, type ProvisionalTradeHint } from "./hint-frames.ts";

const COIN = `0x${"3f".repeat(32)}::froggy::FROGGY`;

test("only a hint's selecting fields cross, and a malformed frame carries no hint", () => {
  assert.deepEqual(hintOf({ type: "activity", activity_id: "10:2:0:0", actor: "private", amount: "999" }), { type: "activity", activity_id: "10:2:0:0" });
  assert.equal(hintOf({ type: "activity", activity_id: "x".repeat(129) }), null);
  const sale = `0x${"a".repeat(64)}`;
  assert.deepEqual(
    hintOf({ type: "activity", activity_id: "10:2:0:0", kind: "trade_buy", presale_id: sale, coin_type: COIN, amount: "999" }),
    { type: "activity", activity_id: "10:2:0:0", kind: "trade_buy", presale_id: sale, coin_type: COIN },
    "a presale trade keeps its coin: Home matches rows by either",
  );
  const SUI = `0x${"0".repeat(63)}2::sui::SUI`;
  assert.deepEqual(
    hintOf({ type: "activity", activity_id: "10:7:0:0", kind: "trade_buy", coin_type: COIN, quote_atoms: "18446744073709551615", quote_type: SUI, usd: "12.345678901234567890" }),
    { type: "activity", activity_id: "10:7:0:0", kind: "trade_buy", coin_type: COIN, quote_atoms: "18446744073709551615", quote_type: SUI, usd: "12.345678901234567890" },
    "a trade hint carries its amount for the buy cue",
  );
  for (const bad of [
    { quote_atoms: "18446744073709551616" }, { quote_atoms: "-1" }, { quote_atoms: "01" }, { quote_atoms: 5 },
    { usd: "1.0000000000000000001" }, { usd: "1e3" }, { usd: "9".repeat(40) }, { quote_type: "SUI" },
  ])
    assert.deepEqual(
      hintOf({ type: "activity", activity_id: "10:8:0:0", kind: "trade_buy", coin_type: COIN, ...bad }),
      { type: "activity", activity_id: "10:8:0:0", kind: "trade_buy", coin_type: COIN },
      `a bad amount field is dropped, the hint kept: ${JSON.stringify(bad)}`,
    );
  assert.deepEqual(
    hintOf({ type: "activity", activity_id: "10:3:0:0", kind: "trade_sell", presale_id: null, coin_type: COIN }),
    { type: "activity", activity_id: "10:3:0:0", kind: "trade_sell", coin_type: COIN },
  );
  const trader = `0x${"b".repeat(64)}`;
  assert.deepEqual(
    hintOf({ type: "activity", activity_id: "10:4:0:0", kind: "trade_buy", coin_type: COIN, actor: trader }),
    { type: "activity", activity_id: "10:4:0:0", kind: "trade_buy", coin_type: COIN, actor: trader },
    "a trade hint keeps its trader",
  );
  assert.deepEqual(
    hintOf({ type: "activity", activity_id: "10:5:0:0", kind: "trade_buy", presale_id: sale, actor: trader }),
    { type: "activity", activity_id: "10:5:0:0", kind: "trade_buy", presale_id: sale, actor: trader },
  );
  assert.deepEqual(
    hintOf({ type: "activity", activity_id: "10:6:0:0", kind: "trade_buy", coin_type: COIN, actor: "0xB0B" }),
    { type: "activity", activity_id: "10:6:0:0", kind: "trade_buy", coin_type: COIN },
    "a malformed trader is dropped, the hint kept",
  );
  assert.deepEqual(hintOf({ type: "presale_lifecycle", presale_id: sale, state: "funded", extra: 1 }), { type: "presale_lifecycle", presale_id: sale, state: "funded" });
  assert.equal(hintOf({ type: "presale_lifecycle", presale_id: sale, state: "drained" }), null);
  assert.deepEqual(
    hintOf({ type: "metadata", coin: COIN, cursor: "10:2:4294967295:0", metadata: { name: "private" }, decimals: "6" }),
    { type: "metadata", coin: COIN, cursor: "10:2:4294967295:0" },
  );
  assert.equal(hintOf({ type: "metadata", coin: "0x2::sui::SUI", cursor: "10:2:4294967295:0" }), null, "not canonical");
  assert.equal(hintOf({ type: "metadata", coin: COIN, cursor: "10:2" }), null);
  for (const type of ["trade", "pool_created", "lifecycle", "snapshot", "holders", "coin_market", undefined]) assert.equal(hintOf({ type, coin: COIN, checkpoint: 1, kinds: ["trade"] }), null, String(type));
});

test("an indexed presale commitment carries the exact quote and time without exposing the actor", () => {
  const sale = `0x${"a".repeat(64)}`;
  const sui = `0x${"0".repeat(63)}2::sui::SUI`;
  const base = {
    type: "activity",
    activity_id: "350570128:33:0:0",
    kind: "presale_commit",
    presale_id: sale,
    timestamp_ms: 1795976843167,
    quote_atoms: "2000000000",
    quote_type: sui,
  };
  assert.deepEqual(hintOf({ ...base, usd: null, actor: sale, venue: "cetus", fees: { quote: "1", meme: "0" } }), base);
  assert.deepEqual(
    hintOf({ ...base, presale_id: null, coin_type: COIN }),
    { type: "activity", activity_id: base.activity_id },
  );
});

test("a trade can carry a known venue and chain event time", () => {
  const base = { type: "activity", activity_id: "350570128:33:0:0", kind: "trade_buy", coin_type: COIN };
  const details = { venue: "blast_curve", timestamp_ms: 1795976843167 };
  assert.deepEqual(hintOf({ ...base, ...details }), { ...base, ...details });
  assert.deepEqual(hintOf({ ...base, venue: "unknown", timestamp_ms: "1795976843167" }), base);
});


test("a decoded fill's fees cross as exact atoms while malformed fees leave the trade intact", () => {
  const base = {
    type: "activity", activity_id: "350570128:33:0:0", kind: "trade_sell", coin_type: COIN,
    quote_type: `0x${"0".repeat(63)}2::sui::SUI`, quote_atoms: "2000000000",
  };
  const fees = { quote: "18446744073709551615", meme: "0" };
  assert.deepEqual(hintOf({ ...base, fees }), { ...base, fees });
  for (const activity_id of ["350570128:33:4294967295:0", "350570128:33:0:1"]) {
    assert.deepEqual(hintOf({ ...base, activity_id, fees }), { ...base, activity_id });
  }
  for (const bad of [{ quote: "1.5", meme: "0" }, { quote: "invalid", meme: "0" }, { quote: "18446744073709551616", meme: "0" }, { quote: "0" }]) {
    assert.deepEqual(hintOf({ ...base, fees: bad }), base);
  }
});

const SUI_TYPE = `0x${"0".repeat(63)}2::sui::SUI`;
const PROVISIONAL = {
  type: "activity_provisional", activity_id: "326274010:1:2:0", kind: "trade_buy", coin_type: COIN,
  actor: `0x${"c3".repeat(32)}`, digest: "7YqNWfXr1Wo6EVDiD8UjZJcpfQ3yQhFd7uqSL1mWgUz1", event_index: 2,
  quote_atoms: "2500000000", quote_type: SUI_TYPE, coin_atoms: "1250000000000", usd: null, venue: "blast_curve",
  checkpoint: 326274010, timestamp_ms: 1790235061900,
} as const;

test("a provisional trade crosses with the committed trade's id and its cue fields only", () => {
  assert.deepEqual(hintOf(PROVISIONAL), {
    type: "activity_provisional", activity_id: "326274010:1:2:0", kind: "trade_buy", coin_type: COIN,
    actor: PROVISIONAL.actor, quote_atoms: "2500000000", quote_type: SUI_TYPE, venue: "blast_curve", timestamp_ms: 1790235061900,
  });
  for (const bad of [{ activity_id: "x" }, { kind: "presale_commit" }, { coin_type: "0x2::sui::SUI" }, { quote_atoms: "0" }, { quote_atoms: "-1" }])
    assert.equal(hintOf({ ...PROVISIONAL, ...bad }), null, JSON.stringify(bad));
});

test("a provisional trade is priced at the quote coin's latest committed rate, rounded down, while it is fresh", () => {
  const rates = new QuoteUsdRates();
  const trade = hintOf(PROVISIONAL) as ProvisionalTradeHint;
  assert.equal(rates.price(trade, 0).usd, undefined, "no rate yet");
  // 1 SUI (1e9 atoms) for $3.333333333333333333 values 2.5 SUI at $8.3333333333333333325, floored at 18 digits.
  rates.observe({ type: "activity", activity_id: "326274009:0:0:0", kind: "trade_sell", quote_atoms: "1000000000", quote_type: SUI_TYPE, usd: "3.333333333333333333" }, 1_000);
  assert.equal(rates.price(trade, 1_000).usd, "8.3333333333333333325".slice(0, 20));
  rates.observe({ type: "activity", activity_id: "326274009:1:0:0", kind: "presale_commit", quote_atoms: "1", quote_type: SUI_TYPE, usd: "1000" }, 2_000);
  assert.equal(rates.price(trade, 2_000).usd, "8.333333333333333332", "a commitment sets no rate");
  assert.equal(rates.price(trade, 1_000 + PROVISIONAL_USD_RATE_MAX_AGE_MS + 1).usd, undefined, "a stale rate prices nothing");
  rates.observe({ type: "activity", activity_id: "326274009:2:0:0", kind: "trade_buy", quote_atoms: "2000000000", quote_type: SUI_TYPE, usd: "7" }, 3_000);
  assert.equal(rates.price(trade, 3_000).usd, "8.75");
});
