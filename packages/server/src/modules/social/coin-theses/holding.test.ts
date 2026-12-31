import assert from "node:assert/strict";
import test from "node:test";

import { PROFITS_BUDGET_MS, createThesisProfits, thesisHoldingOf } from "./holding.ts";

const profits = new Map([
  ["0xa", { balance: "2000", boughtUsd: "100.00", profitUsd: "-12.5" }], ["0xb", { balance: "3000", boughtUsd: "300", profitUsd: "52.505" }],
  ["0xc", { balance: "3000", boughtUsd: null, profitUsd: null }],
]);

test("an author's wallets add up: what they paid, what they made, and what is left", () => {
  assert.deepEqual(thesisHoldingOf("5000", ["0xa", "0xb"], profits), { balance_atoms: "5000", profit_usd: "40.01", profit_bps: 1_000 });
  assert.deepEqual(thesisHoldingOf("2000", ["0xa", "0xnever"], profits), { balance_atoms: "2000", profit_usd: "-12.50", profit_bps: -1_250 });
});

test("a profit that is not known for one wallet is not said for the author", () => {
  const unknown = { balance_atoms: "5000", profit_usd: null, profit_bps: null };
  assert.deepEqual(thesisHoldingOf("5000", ["0xa", "0xc"], profits), unknown);
  assert.deepEqual(thesisHoldingOf("5000", ["0xa"], null), unknown);
  assert.deepEqual(thesisHoldingOf("5000", ["0xnever"], profits), unknown);
});

test("a profit is said only beside the balance it was made with", () => {
  const said = (held: string, wallets: readonly string[]) => thesisHoldingOf(held, wallets, profits).profit_usd;
  assert.equal(said("5000", ["0xa", "0xb"]), "40.01");
  assert.equal(said("4000", ["0xa", "0xb"]), null, "a sale came between the two reads");
  assert.equal(said("2500", ["0xa", "0xnever"]), null, "a wallet that never traded holds some too");
});

test("wallets one read could not answer about keep the author's profit from being a part of it", async () => {
  let whole = true;
  const read = createThesisProfits(async (_coin, wallets) => whole ? new Map(wallets.map((wallet) => [wallet, made("5")])) : null, () => 0);
  await read(coin("a"), ["0x1"]);
  whole = false;
  assert.equal(thesisHoldingOf("1", ["0x1", "0x2"], await read(coin("a"), ["0x1", "0x2"])).profit_usd, null);
});

const coin = (coin_type: string) => ({ coin_type, presale_id: null });
const made = (profitUsd: string) => ({ balance: "1", boughtUsd: "10", profitUsd });

test("a wallet's profit on a coin is read once in ten seconds, in whatever company it is asked for, and never served older", async () => {
  let clock = 0;
  const read: string[] = [];
  const profits = createThesisProfits(async ({ coin_type }, wallets) => {
    read.push(`${coin_type}:${wallets.join()}`);
    return new Map(wallets.filter((wallet) => wallet !== "0xnever").map((wallet) => [wallet, made(String(clock))]));
  }, () => clock);
  assert.deepEqual(await profits(coin("a"), ["0x1", "0xnever"]), new Map([["0x1", made("0")]]));
  clock = 9_000;
  assert.deepEqual(await profits(coin("a"), ["0x2", "0x1", "0xnever"]), new Map([["0x2", made("9000")], ["0x1", made("0")]]));
  await profits(coin("b"), ["0x1"]);
  clock = 10_000;
  assert.deepEqual(await profits(coin("a"), ["0x1", "0x2"]), new Map([["0x1", made("10000")], ["0x2", made("9000")]]));
  assert.deepEqual(read, ["a:0x1,0xnever", "a:0x2", "b:0x1", "a:0x1"]);
});

test("a few coins are read at a time, and one still waiting when its answer's budget ends is never read", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  let answer!: () => void;
  const answered = new Promise<void>((resolve) => { answer = resolve; });
  const read: string[] = [];
  const profits = createThesisProfits(async ({ coin_type }) => {
    read.push(coin_type);
    await answered;
    return new Map();
  });
  const all = Promise.allSettled(Array.from({ length: 20 }, (_, n) => profits(coin(`c${n}`), ["0x1"])));
  await new Promise((resolve) => { setImmediate(resolve); });
  assert.equal(read.length, 6);
  t.mock.timers.tick(PROFITS_BUDGET_MS);
  answer();
  assert.deepEqual((await all).map(({ status }) => status), [...Array(6).fill("fulfilled"), ...Array(14).fill("rejected")]);
  assert.equal(read.length, 6);
});
