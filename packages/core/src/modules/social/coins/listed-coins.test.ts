import assert from "node:assert/strict";
import { beforeEach, mock, test } from "node:test";
import type { ReadableDatabase } from "@blast/core/modules/database/transaction.ts";
import { clearCoinCatalog, coinCatalogIsPartial, coreCoin, installedCoinCatalog } from "@blast/core/modules/social/coins/coin-catalog.ts";
import { LISTED_COIN_ROWS, listedType } from "../../../../test/fixtures/modules/social/listed-coins.ts";
import { createListedCoins, LISTED_COINS_REFRESH_MS, listedCoinsCopyKey, startListedCoins } from "./listed-coins.ts";

const KEY = listedCoinsCopyKey("blast");
const LEAF = listedType("LEAF");
const renamed = (name: string) => LISTED_COIN_ROWS.map((row) => (row.symbol === "LEAF" ? { ...row, name } : row));

/** A database that gives `answer`, or fails while it is null. */
function setup(answer: readonly unknown[] | null, stored?: string) {
  const state = { answer, store: new Map(stored === undefined ? [] : [[KEY, stored]]), redisUp: true };
  const database = () => ({
    read: async () => {
      if (!state.answer) throw new Error("connection refused");
      return { rows: state.answer.map((coin) => ({ coin, revision: "100" })) };
    },
  }) as unknown as ReadableDatabase;
  const redis = {
    // The write is a script; `listed-coins.integration.test.ts` runs the real one in Redis.
    execute: async ([command, ...rest]: string[]) => {
      if (!state.redisUp) throw new Error("redis is down");
      if (command === "EVALSHA") return state.store.set(rest[2]!, rest.at(-1)!), 1;
      const [from, to] = rest.slice(1).map(Number);
      return Buffer.from(state.store.get(rest[0]!) ?? "").subarray(from, to! + 1).toString();
    },
  };
  return { state, database, copy: { redis, namespace: "blast" } };
}

beforeEach(() => {
  clearCoinCatalog();
  mock.method(console, "log", () => {});
});

test("the list comes from the database and a copy is kept for the next start", async () => {
  const { state, ...deps } = setup(LISTED_COIN_ROWS);
  await createListedCoins(deps).refresh();
  assert.equal(coreCoin(LEAF)?.decimals, 9);
  assert.deepEqual(JSON.parse(state.store.get(KEY)!), LISTED_COIN_ROWS);
});

test("the copy keeps a field this build does not know", async () => {
  const { state, ...deps } = setup(LISTED_COIN_ROWS.map((row) => ({ ...row, mood: "calm" })));
  await createListedCoins(deps).refresh();
  assert.equal(JSON.parse(state.store.get(KEY)!)[0].mood, "calm");
});

for (const [what, answer] of [["no answer", null], ["an empty answer", []], ["a broken row", [{ symbol: "LEAF" }]]] as const) {
  test(`${what} keeps the last good list, in the process and in the copy`, async () => {
    const { state, ...deps } = setup(LISTED_COIN_ROWS);
    const coins = createListedCoins(deps);
    await coins.refresh();
    const good = installedCoinCatalog();
    const copy = state.store.get(KEY);
    state.answer = answer;
    await coins.refresh();
    assert.equal(installedCoinCatalog(), good);
    assert.equal(state.store.get(KEY), copy);
  });
}

test("a process that starts while the database is down takes the copy, then the database again", async () => {
  const { state, ...deps } = setup(null, JSON.stringify(renamed("Leaf copy")));
  const coins = createListedCoins(deps);
  await coins.refresh();
  assert.equal(coreCoin(LEAF)?.name, "Leaf copy");
  state.answer = renamed("Leaf now");
  await coins.refresh();
  assert.equal(coreCoin(LEAF)?.name, "Leaf now");
});

test("a process that started on the copy follows it while the database stays down", async () => {
  const { state, ...deps } = setup(null, JSON.stringify(renamed("Leaf copy")));
  const coins = createListedCoins(deps);
  await coins.refresh();
  state.store.set(KEY, JSON.stringify(renamed("Leaf corrected")));
  await coins.refresh();
  assert.equal(coreCoin(LEAF)?.name, "Leaf corrected");
});

test("a running process never goes back to an older copy", async () => {
  const { state, ...deps } = setup(LISTED_COIN_ROWS);
  const coins = createListedCoins(deps);
  await coins.refresh();
  state.answer = null;
  state.store.set(KEY, JSON.stringify(renamed("Leaf old")));
  await coins.refresh();
  assert.equal(coreCoin(LEAF)?.name, LISTED_COIN_ROWS.find((row) => row.symbol === "LEAF")!.name);
});

test("with no database answer and no copy there is no list", async () => {
  const { copy, database } = setup(null);
  await createListedCoins({ database, copy }).refresh();
  assert.equal(installedCoinCatalog(), null);
});

/** LEAF is a raise coin; this names it like an older one. */
const twoUsdc = () => LISTED_COIN_ROWS.map((row) => (row.symbol === "LEAF" ? { ...row, symbol: "USDC" } : row));

test("a new process takes the good copy before a refused list", async () => {
  const { copy, database } = setup(twoUsdc(), JSON.stringify(renamed("Leaf copy")));
  await createListedCoins({ database, copy }).refresh();
  assert.equal(coreCoin(LEAF)?.name, "Leaf copy");
});

test("a new process with no good list anywhere leaves out only the wrong coin, and takes the corrected list", async () => {
  const { state, ...deps } = setup(LISTED_COIN_ROWS.filter((row) => row.symbol !== "SUI"));
  const coins = createListedCoins(deps);
  await coins.refresh();
  assert.equal(installedCoinCatalog(), null, "nothing works without SUI");
  state.answer = twoUsdc();
  await coins.refresh();
  assert.equal(coreCoin(LEAF), undefined);
  assert.equal(coreCoin(CENT)?.decimals, 2);
  assert.equal(coinCatalogIsPartial(), true);
  assert.equal(state.store.has(KEY), false, "a refused list never becomes the copy");
  state.answer = LISTED_COIN_ROWS;
  await coins.refresh();
  assert.equal(coreCoin(LEAF)?.symbol, "LEAF");
  assert.equal(coinCatalogIsPartial(), false);
});

test("a copy that cannot be written does not lose the list", async () => {
  const { state, ...deps } = setup(LISTED_COIN_ROWS);
  state.redisUp = false;
  await createListedCoins(deps).refresh();
  assert.equal(coreCoin(LEAF)?.symbol, "LEAF");
});

test("a list too long for a reader never replaces the copy", async () => {
  const { state, ...deps } = setup(LISTED_COIN_ROWS, "the good copy");
  await createListedCoins(deps).refresh();
  const good = state.store.get(KEY);
  state.answer = LISTED_COIN_ROWS.map((row) => ({ ...row, notes: "x".repeat(100_000) }));
  await createListedCoins(deps).refresh();
  assert.equal(state.store.get(KEY), good);
});

test("a process without a database follows the copy", async () => {
  const { state, copy } = setup(null, JSON.stringify(LISTED_COIN_ROWS));
  const coins = createListedCoins({ database: null, copy });
  await coins.refresh();
  state.store.set(KEY, JSON.stringify(renamed("Leaf 2")));
  await coins.refresh();
  assert.equal(coreCoin(LEAF)?.name, "Leaf 2");
});

const centDecimals = (decimals: number) => LISTED_COIN_ROWS.map((row) => (row.symbol === "CENT" ? { ...row, decimals } : row));
const CENT = listedType("CENT");

test("a process without a database takes a corrected number from the next copy, with no restart", async () => {
  const { state, copy } = setup(null, JSON.stringify(centDecimals(6)));
  const coins = createListedCoins({ database: null, copy });
  await coins.refresh();
  assert.equal(coreCoin(CENT)?.decimals, 6);
  state.store.set(KEY, JSON.stringify(centDecimals(2)));
  await coins.refresh();
  assert.equal(coreCoin(CENT)?.decimals, 2);
});

test("a process that started on a wrong copy takes the database's number, and holds that one", async () => {
  const { state, ...deps } = setup(null, JSON.stringify(centDecimals(6)));
  const coins = createListedCoins(deps);
  await coins.refresh();
  state.answer = centDecimals(2);
  await coins.refresh();
  assert.equal(coreCoin(CENT)?.decimals, 2);
  state.answer = centDecimals(6);
  await coins.refresh();
  assert.equal(coreCoin(CENT)?.decimals, 2);
});

test("the database's first answer holds its numbers also when it is the same as the copy", async () => {
  const { state, ...deps } = setup(null, JSON.stringify(LISTED_COIN_ROWS));
  const coins = createListedCoins(deps);
  await coins.refresh();
  state.answer = LISTED_COIN_ROWS;
  await coins.refresh();
  state.answer = centDecimals(6);
  await coins.refresh();
  assert.equal(coreCoin(CENT)?.decimals, 2);
});

test("a process is ready with its first good list, asks again soon until then, once a minute after, and stops when told", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const { state, database } = setup(null);
  let passes = 0;
  const coins = createListedCoins({ database });
  const running = startListedCoins({ refresh: () => { passes += 1; return coins.refresh(); } });
  let ready = false;
  void running.ready.then(() => { ready = true; });
  const settle = () => new Promise((resolve) => setImmediate(resolve));

  await settle();
  assert.deepEqual([passes, ready], [1, false]);
  t.mock.timers.tick(2_000);
  await settle();
  assert.deepEqual([passes, ready], [2, false]);
  state.answer = LISTED_COIN_ROWS;
  t.mock.timers.tick(3_999);
  await settle();
  assert.equal(passes, 2);
  t.mock.timers.tick(1);
  await settle();
  assert.deepEqual([passes, ready], [3, true]);
  t.mock.timers.tick(LISTED_COINS_REFRESH_MS - 1);
  await settle();
  assert.equal(passes, 3);
  t.mock.timers.tick(1);
  running.stop();
  await settle();
  t.mock.timers.tick(LISTED_COINS_REFRESH_MS);
  await settle();
  assert.equal(passes, 4);
});

test("a pass that fails in an unexpected way does not end the loop", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  let passes = 0;
  const running = startListedCoins({ refresh: async () => { passes += 1; throw new Error("unexpected"); } });
  await new Promise((resolve) => setImmediate(resolve));
  t.mock.timers.tick(2_000);
  await new Promise((resolve) => setImmediate(resolve));
  running.stop();
  assert.equal(passes, 2);
});
