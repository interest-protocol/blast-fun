import test from "node:test";
import assert from "node:assert/strict";
import { CLEAR, findsTrader, matchesFill, type Fill, type Filters } from "./inspection.ts";

const address = "0x" + "1".repeat(64);
const filters: Filters = { ...CLEAR, find: address };
const rows: Fill[] = ["1.30", "0.27", "0.56", "0.70", "1.24", "0.20", "1.29"].map((usd, i) => ({
  id: String(i), timestampMs: 100 + i, address, side: i === 0 || i === 4 ? "sell" : "buy", usd, atoms: "100", decimals: 2,
}));
const anyone = { mine: new Set<string>(), following: new Set<string>(), smart: new Set<string>(), dev: null };
test("inspection includes small buys and matches the entire address", () => {
  assert.equal(rows.filter(row => matchesFill(row, filters, anyone)).length, 7);
  assert.equal(rows.filter(row => matchesFill(row, { ...filters, minUsd: "1" }, anyone)).length, 3);
  assert.equal(matchesFill({ ...rows[0]!, address: address.replace("111", "112") }, filters, anyone), false);
  assert.equal(matchesFill(rows[0]!, { ...filters, minCap: "1" }, anyone), false);
  assert.equal(matchesFill(rows[0]!, { ...filters, minTokens: "1", maxTokens: "1", since: 101 }, anyone), false);
  assert.equal(matchesFill(rows[0]!, { ...CLEAR, cohort: "mine" }, { ...anyone, mine: new Set([address]) }), true);
});

test("a trader is found by name, by either end of the wallet, and by the short form a row shows", () => {
  const wallet = "0x615d" + "0".repeat(56) + "fffb";
  for (const words of ["nova", "@Nova_Trades", "0x615D", "fffb", "0x615d…fffb", "0x615d...fffb", wallet]) assert.ok(findsTrader(words, wallet, "nova_trades"), words);
  for (const words of ["mika", "0x615e", "0x615d…aaaa"]) assert.ok(!findsTrader(words, wallet, "nova_trades"), words);
  for (const words of ["@Nova", "@trades"]) assert.ok(!findsTrader(words, wallet, "nova_trades"), "after an @ it is a whole name");
  assert.ok(!findsTrader("0x615d", null, null));
  assert.ok(!findsTrader("@fffb", wallet, null), "after an @ it is a name, not a part of an address");
});

test("each choice of whose trades keeps only theirs", () => {
  const other = "0x" + "2".repeat(64), base = rows[0]!;
  const list = [base, { ...base, id: "whale", address: other, labels: ["whale"] }];
  const kept = (cohort: Filters["cohort"], audience: Partial<typeof anyone> & { dev?: string | null } = {}) =>
    list.filter(row => matchesFill(row, { ...CLEAR, cohort }, { ...anyone, ...audience })).map(row => row.id);
  assert.deepEqual(kept("whale"), ["whale"]);
  assert.deepEqual(kept("sniper"), []);
  assert.deepEqual(kept("smart", { smart: new Set([other]) }), ["whale"]);
  assert.deepEqual(kept("dev", { dev: address } as never), ["0"]);
});

test("last hour moves with the clock", t => {
  const at = 1_790_000_000_000;
  t.mock.timers.enable({ apis: ["Date"], now: at });
  const row = { ...rows[0]!, timestampMs: at - 3_590_000 };
  assert.ok(matchesFill(row, { ...CLEAR, period: "hour" }, anyone));
  t.mock.timers.setTime(at + 20_000);
  assert.ok(!matchesFill(row, { ...CLEAR, period: "hour" }, anyone));
});
