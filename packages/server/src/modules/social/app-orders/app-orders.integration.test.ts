import assert from "node:assert/strict";
import { createHash, randomUUID } from "node:crypto";
import test from "node:test";

import type { Pool } from "pg";

import { createPool, createRuntimePool } from "@blast/core/modules/database/pool.ts";
import { withTransaction } from "@blast/core/modules/database/transaction.ts";
import { appOrderSchema, type AppApproval, type AppOrder } from "@blast/core/modules/social/contracts/app-orders.ts";
import { urlAs } from "../../../../../core/test/fixtures/modules/database/role-fixtures.ts";
import { freshTestDatabase } from "../../../../../core/test/fixtures/modules/database/template.ts";
import { uuid } from "../../../../../core/test/kit.ts";
import { DOLLAR_ASSETS } from "./chains.ts";
import { createOrderEngine, SIGN_WINDOW_MS, type NewOrder, type OrderEngine } from "./engine.ts";
import { standInPorts } from "./stand-in-ports.ts";
import type { Accepted, OrderRow, StepAsk } from "./store.ts";
import { finishIdleOrders } from "./sweep.ts";
import { orderView } from "./view.ts";

/** Whole orders over the real tables, as `blast_web`, with stand-in chains. */

const skip = process.env.MISSION_CONTROL_TEST_DATABASE_URL ? false : "MISSION_CONTROL_TEST_DATABASE_URL is not set";
const POOL_SETTINGS = { connectionTimeoutMs: 5_000, idleInTransactionMs: 5_000, idleTimeoutMs: 1_000, lockTimeoutMs: 4_000, max: 8, statementTimeoutMs: 10_000 };
const ACCOUNT = uuid(0xb00);
const OTHER = uuid(0xb01);
const COIN = "solana:DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263";
const APPROVAL: AppApproval = { type: "sui_transaction", authorization_signature: "Z29vZA==", expires_at_ms: 1 };
const FEES = { blast: { bps: 100, usd: "0.20" }, moving: { usd: "0.27", max_usd: "0.30" }, network: { usd: "0.00", payer: "blast" }, launchpad: null, creator: null } as const;
const ACCEPTED: Accepted = { min_atoms: "39000000", min_usd: null, slippage_bps: 100, fees: FEES };
const digest = (text: string) => createHash("sha256").update(text).digest();

type World = {
  engine: OrderEngine; admin: Pool; chains: ReturnType<typeof standInPorts>;
  /** Moves the server's clock, and lets every order be looked at again. */
  later: (ms: number) => Promise<void>;
  read: (orderId: string) => Promise<AppOrder>;
  approve: (orderId: string, step: number, attempt?: number, approval?: AppApproval) => Promise<AppOrder>;
  sweep: () => Promise<void>;
};

async function withOrders(run: (world: World) => Promise<void>): Promise<void> {
  const database = await freshTestDatabase();
  const admin = createPool(database.url, { max: 4 });
  const web = createRuntimePool(urlAs(database.url, "blast_web"), POOL_SETTINGS, "app-orders-test");
  try {
    for (const [index, id] of [ACCOUNT, OTHER].entries()) {
      await admin.query(`INSERT INTO social_accounts (account_id, privy_did, callsign, onboarding_shown_at, onboarded_at, privacy, sharing_since)
        VALUES ($1, $2, $3, now(), now(), 'public', now())`, [id, `did:privy:p${index}`, `person_${index}`]);
    }
    const chains = standInPorts();
    let ahead = 0;
    const now = () => Date.now() + ahead;
    chains.setClock(now);
    const engine = createOrderEngine({
      transaction: (operation, options) => withTransaction(web, (transaction) => operation(transaction.forModule("social"), transaction), options),
      ports: () => chains.ports,
      now,
    });
    const again = () => admin.query("UPDATE social_app_orders SET next_look_at = now() - interval '1 minute'");
    const view = (order: OrderRow | null) => appOrderSchema.parse(orderView(order!, now()));
    await run({
      engine, admin, chains,
      later: async (ms) => { ahead += ms; await again(); },
      read: async (orderId) => { await again(); return view(await engine.advance(orderId, ACCOUNT)); },
      approve: async (orderId, step, attempt = 1, approval = APPROVAL) =>
        view(await engine.approve({ orderId, accountId: ACCOUNT, step, attempt, approval })),
      sweep: async () => withTransaction(web, (transaction) => finishIdleOrders(engine, transaction)),
    });
  } finally {
    await web.end();
    await admin.end();
    await database.drop();
  }
}

/** $20 on Sui, moved to Solana and spent on a coin there. */
function movedBuy(orderId = randomUUID(), change: Partial<NewOrder> = {}): NewOrder {
  return {
    orderId, accountId: ACCOUNT, side: "buy", assetId: COIN, requestDigest: digest(orderId),
    terms: { asset: { asset_id: COIN, chain: "solana", kind: "meme", symbol: "BONK", decimals: 5 }, multiplier: null, spendUsd: "20.00", accepted: ACCEPTED },
    asks: [
      { kind: "move", chain: "sui", toChain: "solana", walletId: "w_1", sender: "0xme", recipient: "me-sol", ownAtoms: "20000000", blastCostUsd: "110000", contractsVersion: 1, minArriveAtoms: "19700000" },
      buyAsk("0"),
    ],
    balances: new Map([[DOLLAR_ASSETS.sui, 30_000_000n]]),
    ...change,
  };
}
const buyAsk = (ownAtoms: string): StepAsk & { kind: "buy" } =>
  ({ kind: "buy", chain: "solana", walletId: "w_2", sender: "me-sol", assetId: COIN, payAssetId: DOLLAR_ASSETS.solana, ownAtoms, blastCostUsd: "1000", contractsVersion: 1, minReceiveAtoms: "39000000", slippageBps: 100, feeBps: 100 });
const landed = (receivedAtoms: bigint | null = null) => ({ status: "landed", transactionId: "transaction-1", receivedAtoms }) as const;
const code = (expected: string) => (error: unknown) => (error as { code?: string }).code === expected;

test("a buy moves the dollars, buys with what arrived and shows what it cost", { skip }, () => withOrders(async ({ engine, chains, read, approve, admin }) => {
  const input = movedBuy();
  const id = input.orderId;
  const { created } = await engine.create(input);
  assert.equal(created, true);
  let order = await read(id);
  assert.deepEqual([order.state, order.to_approve?.step, order.dollars_now], ["approve", 1, { chain: "sui", usd: "20.00" }]);
  assert.deepEqual(order.to_approve?.amounts, {
    pay: { asset_id: DOLLAR_ASSETS.sui, atoms: "20000000" }, receive: { asset_id: DOLLAR_ASSETS.solana, min_atoms: "19700000", to: "me-sol", promised: true },
  });
  // The same request again is the same order; another price or another person is not.
  assert.equal((await engine.create(input)).created, false);
  await assert.rejects(engine.create({ ...input, requestDigest: digest("price-2") }), code("order_conflict"));
  await assert.rejects(engine.create({ ...input, accountId: OTHER }), code("order_conflict"));

  await assert.rejects(approve(id, 1, 1, { ...APPROVAL, authorization_signature: "YmFk" } as AppApproval), code("approval_refused"));
  assert.deepEqual(chains.sent, []);
  order = await approve(id, 1);
  assert.deepEqual([order.state, order.to_approve, order.dollars_now], ["bridging", null, null]);
  assert.equal(chains.sent[0], `${id}:1:1`);
  assert.equal((await approve(id, 1)).state, "bridging");

  chains.outcomes.set(`${id}:1:1`, landed());
  assert.equal((await read(id)).state, "bridging");
  chains.arrivals.set(`${id}:1:1`, { status: "arrived", atoms: 19_730_000n, transactionId: "arrival-1" });
  order = await read(id);
  // The move and the next transaction are one look.
  assert.deepEqual([order.state, order.to_approve?.step, order.to_approve?.amounts.pay!.atoms, order.dollars_now], ["approve", 2, "19730000", { chain: "solana", usd: "19.73" }]);

  chains.outcomes.set(`${id}:2:1`, landed(39_400_000n));
  order = await approve(id, 2);
  assert.deepEqual([order.state, order.final, order.received?.shown_amount, order.fees_paid], ["bought", true, "394", { blast_usd: "0.20", moving_usd: "0.27", network_usd: "0.00", launchpad_usd: null, creator_usd: null }]);
  assert.deepEqual((await admin.query("SELECT open FROM social_app_orders")).rows, [{ open: false }]);
}));

test("dollars that arrived and weren't spent can be tried again, once at a time", { skip }, () => withOrders(async ({ engine, chains, read, approve, later }) => {
  const { orderId: id } = (await engine.create(movedBuy())).order;
  await approve(id, 1);
  chains.arrivals.set(`${id}:1:1`, { status: "arrived", atoms: 19_700_000n, transactionId: "arrival-1" });
  assert.equal((await read(id)).to_approve?.step, 2);
  await later(SIGN_WINDOW_MS + 1);
  let order = await read(id);
  assert.deepEqual([order.state, order.final, order.can_retry, order.reason, order.dollars_now], ["bridged_not_bought", true, true, "not_approved", { chain: "solana", usd: "19.70" }]);

  // The database keeps the real time, and a new attempt's two minutes start there.
  await later(-(SIGN_WINDOW_MS + 1));
  const second = { orderId: id, accountId: ACCOUNT, attempt: 2, requestDigest: digest("price-2"), accepted: ACCEPTED, ask: buyAsk("19700000"), balanceAtoms: 19_700_000n };
  await assert.rejects(engine.retry({ ...second, balanceAtoms: 1n }), code("dollars_used"));
  await assert.rejects(engine.retry({ ...second, attempt: 3 }), code("order_changed"));
  await Promise.all([engine.retry(second), engine.retry(second)]);
  order = await read(id);
  assert.deepEqual([order.state, order.to_approve?.attempt, order.can_retry], ["approve", 2, false]);
  await assert.rejects(engine.retry({ ...second, attempt: 3, requestDigest: digest("price-3") }), code("order_checking"));

  // The chain refuses it: nothing was spent, so a third try is offered.
  chains.outcomes.set(`${id}:2:2`, { status: "failed", transactionId: "transaction-2" });
  order = await approve(id, 2, 2);
  assert.deepEqual([order.state, order.reason, order.can_retry], ["bridged_not_bought", "failed_on_chain", true]);
}));

test("an approved step ends only by its chain, also when nobody answers", { skip }, () => withOrders(async ({ engine, chains, read, approve, later }) => {
  const { orderId: id } = (await engine.create(movedBuy())).order;
  await approve(id, 1);
  await assert.rejects(engine.cancel(id, ACCOUNT), code("order_sent"));
  await later(3_600_000);
  const checking = await read(id);
  assert.deepEqual([checking.state, checking.next_read_ms], ["checking", 15_000]);
  assert.equal(typeof checking.checking_until_ms, "number", "the app says until when");
  // Written down and maybe not sent: every look sends the same transaction again.
  assert.ok(chains.sent.length > 1 && new Set(chains.sent).size === 1);
  chains.outcomes.set(`${id}:1:1`, { status: "never" });
  const order = await read(id);
  assert.equal(order.checking_until_ms, null);
  assert.deepEqual([order.state, order.reason, order.can_retry, order.dollars_now], ["not_bridged", "expired", false, { chain: "sui", usd: "20.00" }]);
}));

test("two orders never hold the same dollars, and an unsigned one lets go", { skip }, () => withOrders(async ({ engine, read }) => {
  const [first, second] = [movedBuy(), movedBuy()];
  const results = await Promise.allSettled([engine.create(first), engine.create(second)]);
  const refused = results.find((result) => result.status === "rejected");
  assert.ok(refused && code("order_open")(refused.reason));
  const [kept, other] = results[0]!.status === "fulfilled" ? [first, second] : [second, first];
  await engine.cancel(kept.orderId, ACCOUNT);
  assert.deepEqual([(await read(kept.orderId)).state, (await read(kept.orderId)).final], ["cancelled", true]);
  assert.equal((await engine.create(other)).created, true);
}));

test("orders over the same coins take turns, and one that is left behind gets new bytes", { skip }, () => withOrders(async ({ engine, chains, read, approve, later }) => {
  const balances = new Map([[DOLLAR_ASSETS.sui, 60_000_000n]]);
  const [first, second] = [movedBuy(randomUUID(), { balances }), movedBuy(randomUUID(), { balances })];
  await engine.create(first);
  await engine.create(second);
  await approve(first.orderId, 1);
  // Its bytes name coins that the first order is spending.
  await assert.rejects(approve(second.orderId, 1), code("order_changed"));
  assert.deepEqual(chains.sent.filter((reference) => reference.startsWith(second.orderId)), []);
  assert.deepEqual([(await read(second.orderId)).to_approve, chains.released], [null, [2]]);
  chains.outcomes.set(`${first.orderId}:1:1`, landed());
  await read(first.orderId);
  assert.equal((await read(second.orderId)).to_approve?.step, 1);
  assert.equal((await approve(second.orderId, 1)).state, "bridging");

  // One without a result holds the others up for a moment only.
  const third = movedBuy(randomUUID(), { balances });
  await engine.create(third);
  assert.equal((await read(third.orderId)).to_approve, null);
  await later(11_000);
  assert.equal((await read(third.orderId)).to_approve?.step, 1);
}));

test("two approvals at once over the same coins send one", { skip }, () => withOrders(async ({ engine, chains }) => {
  const balances = new Map([[DOLLAR_ASSETS.sui, 60_000_000n]]);
  const orders = [movedBuy(randomUUID(), { balances }), movedBuy(randomUUID(), { balances })];
  for (const order of orders) await engine.create(order);
  const results = await Promise.allSettled(orders.map(({ orderId }) => engine.approve({ orderId, accountId: ACCOUNT, step: 1, attempt: 1, approval: APPROVAL })));
  assert.deepEqual(results.map(({ status }) => status).sort(), ["fulfilled", "rejected"]);
  assert.equal(new Set(chains.sent).size, 1);
}));

test("an order that ends unsigned gives its reservation back, and a deleted account starts none", { skip }, () => withOrders(async ({ engine, chains, read, later, admin }) => {
  const cancelled = movedBuy();
  await engine.create(cancelled);
  await engine.cancel(cancelled.orderId, ACCOUNT);
  assert.deepEqual(chains.released, [1]);
  const unsigned = movedBuy();
  await engine.create(unsigned);
  const { to_approve: asked } = await read(unsigned.orderId);
  assert.ok(asked!.approve_by_ms <= Date.now() + SIGN_WINDOW_MS);
  await later(SIGN_WINDOW_MS + 1);
  assert.equal((await read(unsigned.orderId)).reason, "not_approved");
  assert.equal(new Set(chains.released).size, 2);

  await admin.query("UPDATE social_accounts SET deleted_at = now(), privacy = 'private', portfolio_public = false, sharing_since = NULL WHERE account_id = $1", [OTHER]);
  await assert.rejects(engine.create(movedBuy(randomUUID(), { accountId: OTHER })), code("account_deleting"));
}));

test("bytes that ran out are built again while nobody signed, and an old approval doesn't fit the new ones", { skip }, () => withOrders(async ({ engine, chains, read, approve, later, admin }) => {
  chains.setLifetime(30_000);
  const { orderId: id } = (await engine.create(movedBuy())).order;
  await later(31_000);
  await assert.rejects(approve(id, 1), code("order_changed"));
  assert.ok((await read(id)).to_approve!.approve_by_ms > Date.now() + 31_000);
  assert.deepEqual((await admin.query("SELECT builds, state FROM social_app_order_steps WHERE step = 1")).rows, [{ builds: 2, state: "approve" }]);
  assert.deepEqual(chains.released, [1]);
  assert.equal((await approve(id, 1)).state, "bridging");
  // What was approved stays as it is, whoever writes.
  await assert.rejects(admin.query("UPDATE social_app_order_steps SET sendable = '\\x02' WHERE step = 1"), /never changes/);
}));

test("orders of a closed app are finished without it, and a refusal says why", { skip }, () => withOrders(async ({ engine, chains, read, approve, later, sweep }) => {
  const { orderId: id } = (await engine.create(movedBuy())).order;
  await approve(id, 1);
  chains.outcomes.set(`${id}:1:1`, landed());
  chains.arrivals.set(`${id}:1:1`, { status: "refunded", atoms: 19_990_000n });
  await later(0);
  await sweep();
  const order = await read(id);
  assert.deepEqual([order.state, order.reason, order.dollars_now], ["returned", "bridge_refund", { chain: "sui", usd: "19.99" }]);

  chains.refusals.push({ refused: "price_changed" });
  const refused = (await engine.create(movedBuy())).order;
  assert.deepEqual([(await read(refused.orderId)).state, (await read(refused.orderId)).reason], ["not_bridged", "price_changed"]);
}));
