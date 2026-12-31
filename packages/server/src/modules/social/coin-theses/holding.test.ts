import assert from "node:assert/strict";
import test from "node:test";

import { createThesisProfits, thesisHoldingOf } from "./holding.ts";
import { untouched } from "./position.ts";

const evidence = untouched({ balance_atoms: "5000" });
const holds = { state: "holds" } as const;
const profits = new Map([["0xa", { boughtUsd: "100.00", profitUsd: "-12.5" }], ["0xb", { boughtUsd: "300", profitUsd: "52.505" }], ["0xc", { boughtUsd: null, profitUsd: null }]]);

test("an author's wallets add up: what they paid, what they made, and what is left", () => {
  assert.deepEqual(thesisHoldingOf(holds, evidence, ["0xa", "0xb"], profits), { balance_atoms: "5000", profit_usd: "40.01", profit_bps: 1_000 });
  assert.deepEqual(thesisHoldingOf(holds, evidence, ["0xa", "0xnever"], profits), { balance_atoms: "5000", profit_usd: "-12.50", profit_bps: -1_250 });
});

test("a profit that is not known for one wallet is not said for the author", () => {
  const unknown = { balance_atoms: "5000", profit_usd: null, profit_bps: null };
  assert.deepEqual(thesisHoldingOf(holds, evidence, ["0xa", "0xc"], profits), unknown);
  assert.deepEqual(thesisHoldingOf(holds, evidence, ["0xa"], null), unknown);
  assert.deepEqual(thesisHoldingOf(holds, evidence, ["0xnever"], profits), unknown);
});

// Fails if a list tells the size or the profit of somebody who keeps their position private.
test("without a position that is shown there is nothing else either", () => {
  assert.equal(thesisHoldingOf(null, evidence, ["0xa"], profits), null);
  assert.equal(thesisHoldingOf(holds, undefined, ["0xa"], profits), null);
});

test("what an author made on a coin is read once a minute for every feed, a few coins at a time", async () => {
  let clock = 0;
  let running = 0;
  let most = 0;
  const read: string[] = [];
  const profits = createThesisProfits(async ({ coin_type }) => {
    read.push(coin_type);
    most = Math.max(most, ++running);
    await new Promise((resolve) => { setImmediate(resolve); });
    running -= 1;
    return new Map();
  }, () => clock);
  const coin = (coin_type: string) => ({ coin_type, presale_id: null });
  await Promise.all(Array.from({ length: 20 }, (_, n) => profits(coin(`c${n}`), ["0x1"])));
  assert.deepEqual([read.length, most], [20, 6]);
  await profits(coin("c0"), ["0x1"]);
  assert.equal(read.length, 20);
  await profits(coin("c0"), ["0x2", "0x1"]);
  clock = 1_000;
  await profits(coin("c0"), ["0x1", "0x2"]);
  assert.equal(read.length, 21, "in any order they are the same wallets");
  clock = 200_000;
  await profits(coin("c0"), ["0x1"]);
  assert.equal(read.length, 22);
});
