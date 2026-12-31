import assert from "node:assert/strict";
import test from "node:test";

import type { PadProfit } from "../pads/read.ts";
import { PROFITS_BUDGET_MS, createThesisProfits, thesisHoldingOf, withoutMoved } from "./holding.ts";

const row = (balance: string, boughtUsd: string | null, profitUsd: string | null): PadProfit => ({ checkpoint: 9, traded: true, balance, boughtUsd, profitUsd });
const profits = new Map<string, PadProfit>([
  ["0xa", row("2000", "100.00", "-12.5")], ["0xb", row("3000", "300", "52.505")], ["0xc", row("3000", null, null)],
  ["0xnever", { ...row("0", null, null), traded: false }],
]);

test("an author's wallets add up: what they paid, what they made, and what is left", () => {
  assert.deepEqual(thesisHoldingOf("5000", ["0xa", "0xb"], profits), { balance_atoms: "5000", profit_usd: "40.01", profit_bps: 1_000 });
  assert.deepEqual(thesisHoldingOf("2000", ["0xa", "0xnever"], profits), { balance_atoms: "2000", profit_usd: "-12.50", profit_bps: -1_250 });
});

test("a profit that is not known of every wallet, or is not of what they hold, is not said", () => {
  const said = (held: string, wallets: readonly string[], of: typeof profits | undefined = profits) => thesisHoldingOf(held, wallets, of).profit_usd;
  assert.equal(said("5000", ["0xa", "0xc"]), null, "not known for one of them");
  assert.equal(said("5000", ["0xa", "0xb"], new Map([["0xa", profits.get("0xa")!]])), null, "one of them moved coins since");
  assert.deepEqual(thesisHoldingOf("5000", ["0xa"], undefined), { balance_atoms: "5000", profit_usd: null, profit_bps: null });
  assert.equal(said("4000", ["0xa", "0xb"]), null, "a sale came between the two reads");
  assert.equal(said("2500", ["0xa", "0xnever"]), null, "a wallet that never traded holds some too");
  assert.equal(said("0", ["0xnever"]), null, "nobody traded");
  const later = new Map([...profits, ["0xb", { ...profits.get("0xb")!, checkpoint: 10 }]]);
  assert.equal(said("5000", ["0xa", "0xb"], later), null, "one is of a later checkpoint, and maybe another price");
  assert.equal(said("3000", ["0xb"], later), "52.51", "one wallet has one checkpoint");
});

test("a profit stands only while the wallet's coins have not moved since its checkpoint", async () => {
  const asked: unknown[] = [];
  const db = { read: async (_sql: string, params: unknown) => { asked.push(params); return { rows: [{ owner: "0xb", coin_type: "moon" }] }; } } as never;
  const kept = await withoutMoved(db, new Map([["moon", new Map([...profits, ["0xunread", { ...row("0", null, null), checkpoint: null }]])], ["sun", new Map([["0xb", profits.get("0xb")!]])]]));
  assert.deepEqual([...kept].map(([coin, wallets]) => [coin, [...wallets.keys()]]), [["moon", ["0xa", "0xc", "0xnever"]], ["sun", ["0xb"]]]);
  assert.deepEqual(asked, [[["0xa", "0xb", "0xc", "0xnever", "0xb"], ["moon", "moon", "moon", "moon", "sun"], [9, 9, 9, 9, 9]]]);
});

test("wallets one read could not answer about keep the author's profit from being a part of it", async () => {
  let whole = true;
  const read = createThesisProfits(async (_coin, wallets) => whole ? new Map(wallets.map((wallet) => [wallet, made("5")])) : null, () => 0);
  await read(coin("a"), ["0x1"]);
  whole = false;
  assert.deepEqual([...(await read(coin("a"), ["0x1", "0x2"]))!].map(([wallet, { checkpoint }]) => [wallet, checkpoint]), [["0x1", 1], ["0x2", null]]);
});

const coin = (coin_type: string) => ({ coin_type, presale_id: null });
const made = (profitUsd: string) => ({ checkpoint: 1, traded: true, balance: "1", boughtUsd: "10", profitUsd });

test("a wallet's profit on a coin is read once in ten seconds, in whatever company it is asked for, and never served older", async () => {
  let clock = 0;
  const read: string[] = [];
  const profits = createThesisProfits(async ({ coin_type }, wallets) => {
    read.push(`${coin_type}:${wallets.join()}`);
    return new Map(wallets.map((wallet) => [wallet, made(String(clock))]));
  }, () => clock);
  assert.deepEqual(await profits(coin("a"), ["0x1", "0xnever"]), new Map([["0x1", made("0")], ["0xnever", made("0")]]));
  clock = 9_000;
  assert.deepEqual(await profits(coin("a"), ["0x2", "0x1", "0xnever"]), new Map([["0x2", made("9000")], ["0x1", made("0")], ["0xnever", made("0")]]));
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
