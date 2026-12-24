import assert from "node:assert/strict";
import test from "node:test";

import { installCoinCatalog, withSitePictures } from "@blast/core/modules/social/coins/coin-catalog.ts";
import { LISTED_COIN_ROWS } from "../../../../../../../packages/core/test/fixtures/modules/social/listed-coins.ts";
import { describeTag, signalDetail, WALLET_TAG_NAMES, type WalletTag } from "./wallet-tags.ts";

test("while the server has not said its numbers a tag states no figure, so no threshold is invented here", () => {
  for (const tag of Object.keys(WALLET_TAG_NAMES) as WalletTag[]) {
    const { name, detail, facts } = describeTag(tag);
    assert.equal(name, WALLET_TAG_NAMES[tag]);
    assert.deepEqual(facts, []);
    assert.doesNotMatch(detail, /\d/, `${tag}: ${detail}`);
  }
});

test("a whale and the chart's Smart Money are told in the numbers the server runs with", (t) => {
  t.after(() => installCoinCatalog(withSitePictures(LISTED_COIN_ROWS)));
  const serverSays = (whale_trade_usd: string, whale_holding_bps: number, top_trader_rank_cutoff: number) =>
    installCoinCatalog(LISTED_COIN_ROWS.map((row) => ({ ...row, label_cutoffs: { whale_trade_usd, whale_holding_bps, top_trader_rank_cutoff } })));

  assert.equal(signalDetail("Smart Money"), "Top trader on Blast.");
  serverSays("500", 300, 10);
  assert.equal(describeTag("whale").detail, "A trade of $500 or more, or a wallet with 3% or more of the supply after its trade.");
  assert.equal(signalDetail("Whale"), describeTag("whale").detail);
  assert.equal(signalDetail("Smart Money"), "Top 10 by realized profit on Blast, in profit only.");
  assert.equal(describeTag("smart-money").detail, "Top trader on Blast.", "a leaderboard read has its own rule");
  serverSays("2500", 150, 25);
  assert.equal(signalDetail("Whale"), "A trade of $2,500 or more, or a wallet with 1.5% or more of the supply after its trade.");
  assert.equal(signalDetail("Smart Money"), "Top 25 by realized profit on Blast, in profit only.");
});

test("with reasons, each fact gives the trade's figure and the cutoff the engine judged it against", () => {
  const whale = describeTag("whale", {
    whale: [
      { rule: "trade_usd", value: "12400.5", cutoff: "10000" },
      { rule: "holding_bps", value: "412", cutoff: "300", balance: "412", liveSupply: "10000" },
    ],
  });
  assert.deepEqual(whale.facts, [
    "Trade of $12,401 · whale size $10,000",
    "Held 4.1% of supply after the trade · whale share 3%",
  ]);
  const sniper = { rule: "first_minute_buy", value: 14, cutoff: 60, amountUsd: "340.12", coinAmount: "1", position: "1:1:1:0" } as const;
  assert.deepEqual(describeTag("sniper", { sniper: [sniper] }).facts, ["First buy 14 s after trading opened ($340) · sniper window 60 s"]);
  assert.deepEqual(describeTag("sniper", { sniper: [{ ...sniper, amountUsd: null }] }).facts, ["First buy 14 s after trading opened · sniper window 60 s"]);
  // A cutoff the engine changes shows as it reports it.
  assert.deepEqual(describeTag("whale", { whale: [{ rule: "trade_usd", value: "26000", cutoff: "25000" }] }).facts, ["Trade of $26,000 · whale size $25,000"]);
});

test("a tag reads only its own reasons", () => {
  const reasons = { whale: [{ rule: "trade_usd", value: "12400.5", cutoff: "10000" }] } as const;
  assert.deepEqual(describeTag("sniper", reasons).facts, []);
  assert.deepEqual(describeTag("deployer", reasons).facts, []);
  assert.deepEqual(describeTag("smart-money", reasons).facts, []);
});

test("Smart Money states the rule its read sent, and the generic line without one", () => {
  assert.equal(describeTag("smart-money", undefined, { basis: "realized", cutoff: 10 }).detail, "Top 10 by realized profit on Blast, in profit only.");
  assert.equal(describeTag("smart-money", undefined, { basis: "net", cutoff: 50 }).detail, "Top 50 by net realized profit on Blast, in profit only.");
  assert.equal(describeTag("smart-money").detail, "Top trader on Blast.");
  assert.equal(describeTag("whale", undefined, { basis: "realized", cutoff: 10 }).detail, describeTag("whale").detail);
});
