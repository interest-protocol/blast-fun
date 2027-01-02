import assert from "node:assert/strict";
import test from "node:test";
import { padHolderSchema, padTraderSchema } from "@blast/core/modules/launchpad-contract/pad-people.ts";
import type { HomeHolderPosition } from "@blast/core/web/contracts/coin-market.ts";
import { padHoldersPath, padTradersPath } from "@blast/core/modules/launchpad-contract/pads.ts";
import { setPageReader, whenReaderChanges } from "#web/components/social/page-reader.ts";
import { createTestQueryClient } from "#web/lib/query/test-client.ts";
import { askAgain, countedHolderRow, HOLDER_SORTABLE, holdersPath, mappedHolderRow, padHolderRow, padTraderRow, rankedTraderRow, readFollowedHolders, readHolders, TRADER_SORTABLE, tradersPath } from "./coin-people.ts";

const LAUNCH = "0x" + "1".repeat(64), WALLET = "0x" + "a".repeat(64);
const units = { symbol: "NOGAS", decimals: 6 };
const ANY = { pnl: "all", trend: "any" } as const;
const base = { address: WALLET, balance: "1500000" };

// Fails if the page asks for an order or a filter the relay refuses.
test("every choice the table offers is one the server's own route accepts", () => {
  const asked = (path: string) => new Map(new URL(path, "https://blast.test").searchParams);
  for (const by of HOLDER_SORTABLE) for (const order of ["desc", "asc"] as const) for (const pnl of ["all", "profit", "loss"] as const) {
    assert.match(padHoldersPath(LAUNCH, asked(holdersPath(LAUNCH, { by, order }, { pnl, trend: "any" }, 50, 50))), /sort=/);
  }
  for (const trend of ["buying", "selling", "holding"] as const) {
    assert.match(padHoldersPath(LAUNCH, asked(holdersPath(LAUNCH, { by: "value", order: "desc" }, { pnl: "all", trend, snipers: true }, 0, 50))), new RegExp(`(?=.*trend=${trend})(?=.*label=sniper)`));
  }
  for (const by of TRADER_SORTABLE) for (const period of ["24h", "7d", "all"] as const) {
    assert.match(padTradersPath(LAUNCH, asked(tradersPath(LAUNCH, { by, order: "asc" }, period, 0, 50, WALLET))), /period=/);
  }
});

test("the longest held come first, which is the earliest start", () => {
  assert.match(holdersPath(LAUNCH, { by: "held", order: "desc" }, ANY, 0, 50), /sort=held_since&order=asc/);
  assert.doesNotMatch(holdersPath(LAUNCH, { by: "held", order: "asc" }, ANY, 0, 50), /order=/);
  assert.equal(holdersPath(LAUNCH, { by: "value", order: "desc" }, ANY, 0, 50), `/api/launchpad/market/pads/coins/${LAUNCH}/holders?sort=value&limit=50`);
});

test("a holder keeps unknown figures unknown, and is only called sent when its whole history says so", () => {
  const bare = padHolderRow(padHolderSchema.parse(base), 7, units);
  assert.deepEqual([bare.rank, bare.valueUsd, bare.shareBps, bare.profitUsd, bare.profitBps, bare.received, bare.amount], [7, null, null, null, null, false, "1.5 NOGAS"]);
  const sent = padHolderSchema.parse({ ...base, bought: "0", labels: ["dev", "top_trader"], history_known: true });
  assert.equal(padHolderRow(sent, 1, units).received, true);
  assert.deepEqual(padHolderRow(sent, 1, units).tags, ["deployer"]);
  const cut = padHolderRow({ ...sent, history_known: false }, 1, units);
  assert.deepEqual([cut.received, cut.partial], [false, true]);
});

test("a kind of trade this page does not know yet costs one word, not the list", () => {
  assert.equal(padHolderSchema.parse({ ...base, last_action: "airdropped", last_action_ms: 5 }).last_action, null);
});

test("a trader without a balance has sold all, and one whose share is unknown says nothing", () => {
  const trader = (more: object) => padTraderRow(padTraderSchema.parse({ ...base, rank: 3, history_known: true, ...more }), units);
  assert.equal(trader({ held_bps: "8140" }).heldBps, 8_140);
  assert.equal(trader({ balance: "0" }).heldBps, 0);
  assert.equal(trader({}).heldBps, null);
  assert.equal(trader({ held_bps: "0" }).heldBps, 1, "a balance too small for a share is still held");
  const cut = trader({ history_known: false, held_bps: "8140", bought_usd: "0.00", sold_usd: "9.00", profit_usd: "9.00", last_action: "sell_all" });
  assert.deepEqual([cut.heldBps, cut.boughtUsd, cut.soldUsd, cut.profitUsd, cut.action], [null, null, null, null, "sell"], "a part of a history gives no totals and no full exit");
});

const counted = {
  actor: { type: "address", address: WALLET, short: "0xaaaa…aaaa" }, balance: "1000", share_bps: 0, value_usd: "0.00", average_buy_usd: "0.0000482", average_entry_usd: null,
  why: null, basis_usd: "400.00", basis_complete: true, pnl_usd: "800.00", pnl_multiple: "3.0000",
} as HomeHolderPosition;

test("a counted holder: the average buy needs the supply, and an unfinished history has no profit", () => {
  const supply = { atoms: 1_000_000_000_000_000n, decimals: 6 };
  const row = countedHolderRow(counted, 1, supply, units);
  assert.deepEqual([Number(row.buyCapUsd), row.profitUsd, row.profitBps, row.received], [48_200, "800.00", 20_000, false]);
  assert.equal(Number(row.valueUsd) > 0, true, "it holds something, though it rounds to no cents");
  assert.equal(countedHolderRow(counted, 1, null, units).buyCapUsd, null);
  assert.equal(countedHolderRow({ ...counted, basis_complete: false }, 1, supply, units).profitUsd, null);
  assert.equal(countedHolderRow({ ...counted, bought_usd: "0.00", first_buy_ms: null }, 1, supply, units).received, true);
});

test("an account is shown by name, and its wallet only when the account shows it", () => {
  const actor = { type: "account", callsign: "nova", path: "/@nova", display_name: null, avatar_url: null, x_handle: null, verified: false } as const;
  const hidden = countedHolderRow({ ...counted, actor }, 1, null, units);
  assert.deepEqual([hidden.key, hidden.wallet, hidden.profile?.callsign], ["nova", null, "nova"]);
  assert.equal(countedHolderRow({ ...counted, actor, holder_wallet: WALLET }, 1, null, units).wallet, WALLET);
  assert.equal(rankedTraderRow({ actor, bought_usd: "12.00", sold_usd: "10.00", holding_usd: "0.00", pnl_usd: "-2.00" }, 1).profitBps, -1_667);
});

// Fails if a server from before these reads leaves the tab empty, or is asked again with every poll.
test("a server that cannot sort yet is told apart from one that failed, and is left alone for a while", async () => {
  askAgain();
  let asked = 0;
  const answer = (response: () => Response) => (async () => { asked += 1; return response(); }) as typeof fetch;
  const read = (request: typeof fetch) => readHolders("/x", new AbortController().signal, request);
  assert.equal((await read(answer(() => Response.json({ holders: [base], total: 1, next_offset: null }))))?.holders.length, 1);
  await assert.rejects(read(answer(() => new Response(null, { status: 503 }))));
  assert.equal(await read(answer(() => Response.json({ holders: [base] }))), null, "no total: it knows no order either");
  assert.equal(asked, 3);
  assert.equal(await read(answer(() => new Response(null, { status: 400 }))), null);
  assert.equal(asked, 3, "it rests");
  askAgain();
  assert.equal(await read(answer(() => new Response(null, { status: 404 }))), null);
  askAgain();
});

test("a wallet known only from the map has a worth, a share and an amount, and no invented history", () => {
  const known = { address: WALLET, balance: 25_000_000n, shareBps: 250 };
  const row = mappedHolderRow(known, 1_000_000_000n, 48_000, units);
  assert.deepEqual([Number(row.valueUsd), row.shareBps, row.amount, row.rank, row.profitUsd, row.received], [1_200, 250, "25 NOGAS", null, null, false]);
  assert.equal(mappedHolderRow(known, 1_000_000_000n, undefined, units).valueUsd, null, "no market cap, no worth");
});

// Fails if only the first refusal of a session takes its lists away: it works again in between, and is refused once more.
test("every refusal of the followed people's list ends what the reader was told", async t => {
  let refused = true, ended = 0;
  t.mock.method(globalThis, "fetch", async () => refused ? Response.json({ error: { code: "unauthorized", message: "" } }, { status: 401 }) : Response.json({ holders: [], next_offset: null, total: 0 }));
  const stop = whenReaderChanges(() => { ended += 1; }), client = createTestQueryClient();
  setPageReader(client, "one session");
  t.after(() => { stop(); setPageReader(client, null); });
  ended = 0;
  const read = () => readFollowedHolders(holdersPath(LAUNCH, { by: "value", order: "desc" }, ANY, 0, 50, { following: true }), AbortSignal.timeout(5_000), async () => "token");
  for (const time of [1, 2]) {
    refused = true;
    await assert.rejects(read);
    await assert.rejects(read);
    assert.equal(ended, time);
    refused = false;
    await read();
  }
  // One that was asked for the reader before.
  const answer = Promise.withResolvers<Response>();
  t.mock.method(globalThis, "fetch", () => answer.promise);
  const late = assert.rejects(read);
  setPageReader(client, "another session");
  ended = 0;
  answer.resolve(Response.json({ error: { code: "unauthorized", message: "" } }, { status: 401 }));
  await late;
  assert.equal(ended, 0, "a late refusal is not the new reader's");
});
