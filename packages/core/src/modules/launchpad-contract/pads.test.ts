import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

import { answersPadList, answersPadWalletTrades, padCoinsOf, padLedgerPage, plainPadTrade, type PadLedgerList } from "./pads.ts";

/** Answers of a blast-infra reader over its own test chain (interest-protocol/blast-infra#447), each list cut to a row of every kind. */
const ANSWERS = JSON.parse(readFileSync(new URL("../../../test/fixtures/modules/launchpad-contract/pad-answers.json", import.meta.url), "utf8")) as Record<PadLedgerList | "creator", Record<string, unknown>>;

/** Answers of the same reader's tests, cut to the rows that differ in what is `null`: every figure it can be unsure of, alone and together. `launch_ids`: a wallet's trades in those coins, or in all (`[]`). */
const UNKNOWN = JSON.parse(readFileSync(new URL("../../../test/fixtures/modules/launchpad-contract/pad-answers-unknown.json", import.meta.url), "utf8")) as readonly { list: PadLedgerList; sort?: string; launch_ids?: string[]; body: Record<string, unknown> }[];

test("everything blast-infra can be unsure of is taken as it says it", () => {
  assert.deepEqual([...new Set(UNKNOWN.map(({ list }) => list))].sort(), ["holders", "traders", "trades", "wallet"]);
  for (const { list, sort, launch_ids, body } of UNKNOWN) {
    const known = body.wallets_checkpoint !== null || body.holders === null;
    assert.deepEqual(padLedgerPage(list, body, sort), known ? body : null, JSON.stringify(body));
    if (list === "wallet") continue;
    if (launch_ids) {
      const bought = (body.trades as { trader: string; side: string }[]).filter(({ side }) => side === "buy");
      assert.ok(answersPadWalletTrades({ wallets: bought.map(({ trader }) => trader), launch_ids, side: "buy", limit: 25 }, { ...body, trades: bought }));
      continue;
    }
    const asked = new Map(sort ? [["sort", sort]] : [["limit", "25"]]);
    assert.ok(answersPadList(list, asked, body), JSON.stringify(body));
    if (list === "trades") for (const row of body.trades as Record<string, unknown>[]) assert.deepEqual(plainPadTrade(row).labels, []);
  }
  assert.ok(UNKNOWN.some(({ body }) => body.holders === null));
  assert.deepEqual(padLedgerPage("holders", { wallets_checkpoint: null, holders: null }), { wallets_checkpoint: null, holders: null });
});

test("a plain page of an older reader is taken, and one that says a profit it isn't sure of is not", () => {
  const plain = new Map([["limit", "25"]]);
  assert.ok(answersPadList("trades", plain, { trades: [{ cursor: "9-1-2" }] }));
  assert.ok(!answersPadList("trades", new Map([["side", "buy"]]), { trades: [{ cursor: "9-1-2" }] }));
  const row = { trader: null, timestamp_ms: 1, history_known: false, gain_usd: "3", realized_usd: null };
  assert.ok(!answersPadList("trades", plain, { wallets_checkpoint: null, trades: [row] }));
  // Without a checkpoint nothing may be said of a wallet, however sure the row says it is.
  const holder = { address: `0x${"a".repeat(64)}`, balance: "5", share_bps: "1" };
  assert.ok(answersPadList("holders", plain, { holders: [holder] }));
  assert.ok(answersPadList("holders", plain, { holders: null }));
  for (const said of [row, { ...row, history_known: true }, { cursor: "9-1-2", labels: ["whale"] }]) assert.ok(!answersPadList("trades", plain, { trades: [said] }), JSON.stringify(said));
  for (const said of [{ profit_usd: "3" }, { history_known: true, profit_usd: "3" }, { labels: [] }]) assert.ok(!answersPadList("holders", plain, { holders: [{ ...holder, ...said }] }), JSON.stringify(said));
  for (const { list, body } of UNKNOWN) {
    if (list !== "trades" && list !== "holders" || !(body[list] as unknown[] | null)?.length) continue;
    assert.ok(!answersPadList(list, plain, { ...body, wallets_checkpoint: undefined }), JSON.stringify(body));
  }
});

test("the trades of some wallets are theirs, in the coins asked for, or no answer", () => {
  const [wallet, launch] = [`0x${"a".repeat(64)}`, `0x${"b".repeat(64)}`];
  const asked = { wallets: [wallet], launch_ids: [launch], side: "buy", limit: 5 } as const;
  const trade = { cursor: "9-1-2", launch_id: launch, timestamp_ms: 1, trader: wallet, side: "buy", coin_amount: "1", amount_usd: null, market_cap_usd: null };
  for (const body of [{ trades: [] }, { trades: [trade] }]) assert.ok(answersPadWalletTrades(asked, body));
  const known = { ...trade, history_known: false, gain_usd: null, realized_usd: null };
  assert.ok(answersPadWalletTrades(asked, { wallets_checkpoint: 4, trades: [known] }));
  for (const wrong of [{ trader: launch }, { trader: null }, { launch_id: wallet }, { side: "sell" }, { coin_amount: 1 }, { gain_usd: "3" }]) {
    assert.ok(!answersPadWalletTrades(asked, { trades: [{ ...trade, ...wrong }] }), JSON.stringify(wrong));
    assert.ok(!answersPadWalletTrades(asked, { wallets_checkpoint: 4, trades: [{ ...known, ...wrong }] }), JSON.stringify(wrong));
  }
  for (const body of [{}, null, { trades: null }]) assert.ok(!answersPadWalletTrades(asked, body));
});

test("what blast-infra answers is taken as it is, and nothing of it while its ledger is too far back", () => {
  for (const list of ["trades", "holders", "traders", "wallet"] as const) {
    const answer = ANSWERS[list];
    assert.deepEqual(padLedgerPage(list, answer), answer, list);
    assert.equal(padLedgerPage(list, { ...answer, wallets_checkpoint: null }), null, list);
    assert.equal(padLedgerPage(list, { ...answer, wallets_checkpoint: undefined }), null, list);
  }
});

test("a list of one coin without a checkpoint says nothing of what its wallets did, however sure a row is", () => {
  const plain = new Map([["limit", "25"]]);
  const [address, launch] = [`0x${"a".repeat(64)}`, `0x${"b".repeat(64)}`];
  const trade = { cursor: "9-1-2", launch_id: launch, timestamp_ms: 1, trader: address, side: "buy", coin_amount: "1", amount_usd: "2", market_cap_usd: "9",
    labels: [], action: null, sold_bps: null, held: null, gain_usd: null, realized_usd: null, history_known: false };
  const figures = { realized_usd: null, unrealized_usd: null, profit_usd: null, profit_bps: null, cost_usd: null };
  const holder = { address, balance: "5", share_bps: "1", value_usd: "3", service: { kind: "exchange", name: "An exchange" }, labels: [], bought_usd: null, ...figures, history_known: false };
  const rows = { trades: trade, holders: holder } as const;
  const saying = {
    trades: [{ history_known: true, gain_usd: "3" }, { history_known: true, realized_usd: "3" }, { history_known: true }, { labels: ["sniper"] }, { action: "buy_more" }, { held: "5" }],
    holders: [{ history_known: true, profit_usd: "3" }, { history_known: true, cost_usd: "3" }, { labels: ["top_trader"] }, { bought_usd: "4" }, { trend: "buying" }],
  } as const;
  for (const list of ["trades", "holders"] as const) {
    const body = (said: object, wallets_checkpoint: number | null) => ({ wallets_checkpoint, [list]: [{ ...rows[list], ...said }] });
    assert.ok(answersPadList(list, plain, body({}, null)), list);
    for (const said of saying[list]) {
      assert.ok(!answersPadList(list, plain, body(said, null)), JSON.stringify(said));
      assert.ok(answersPadList(list, plain, body(said, 4)), JSON.stringify(said));
    }
  }
  // blast-infra names no checkpoint for several coins, whatever it knows of each.
  const known = { wallets_checkpoint: null, trades: [{ ...trade, ...saying.trades[0] }] };
  const asked = (launch_ids: readonly string[]) => ({ wallets: [address], launch_ids, side: "buy", limit: 5 }) as const;
  assert.ok(!answersPadWalletTrades(asked([launch]), known));
  assert.ok(answersPadWalletTrades(asked([launch, address]), known));
});

test("a creator's list is told by the creator it names, with coins or without", () => {
  const { creator, ...unnamed } = ANSWERS.creator as { creator: string };
  assert.ok(padCoinsOf(creator, ANSWERS.creator));
  assert.ok(padCoinsOf(creator, { ...ANSWERS.creator, coins: [] }));
  assert.ok(!padCoinsOf(creator, unnamed));
  assert.ok(!padCoinsOf(`0x${"9".repeat(64)}`, ANSWERS.creator));
});
