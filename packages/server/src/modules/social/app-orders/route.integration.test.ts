import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import test from "node:test";

import type { Pool } from "pg";

import { createPool, createRuntimePool } from "@blast/core/modules/database/pool.ts";
import { PostgresRateLimitEnforcer } from "@blast/core/modules/database/postgres-rate-limits.ts";
import { autocommitReader, withTransaction } from "@blast/core/modules/database/transaction.ts";
import {
  appBalanceSchema, appConfigSchema, appOrderSchema, appOrdersPageSchema, appQuoteSchema, appWalletsSchema, appWithdrawalTermsSchema,
} from "@blast/core/modules/social/contracts/app-orders.ts";
import { appPerpHistorySchema, appPerpPositionsSchema, appPerpQuoteSchema } from "@blast/core/modules/social/contracts/app-perps.ts";
import { sealingKey } from "@blast/server/lib/sealed-token.ts";
import { PostgresSocialAccounts } from "@blast/server/modules/social/accounts/repository.ts";
import { createSocialRouteKit } from "@blast/server/modules/social/route-kit/route.ts";
import { testClient } from "../../../../../core/test/fixtures/lib/web-security/client-address.ts";
import { rebuildChainRead } from "../../../../../core/test/fixtures/modules/database/chain-read-rows.ts";
import { urlAs } from "../../../../../core/test/fixtures/modules/database/role-fixtures.ts";
import { freshTestDatabase } from "../../../../../core/test/fixtures/modules/database/template.ts";
import { hex, uuid } from "../../../../../core/test/kit.ts";
import { DOLLAR_ASSETS } from "./chains.ts";
import { parseAppOrderSettings } from "./config.ts";
import { createOrderEngine } from "./engine.ts";
import type { OrderEvent } from "./perps/aftermath/api.ts";
import { createPerpHistory } from "./perps/history.ts";
import type { ApiHistoryRow } from "./perps/parchment/api.ts";
import { MARKETS } from "./perps/parchment/contracts.ts";
import { createPerpPositions } from "./perps/positions.ts";
import { APP_PERP_QUOTE_KEY_PURPOSE, createPerpQuotes } from "./perps/quotes.ts";
import { standInPerps } from "./perps/stand-in-venues.ts";
import { APP_QUOTE_KEY_PURPOSE, createAppQuotes, QUOTE_LIFETIME_MS, type AssetFacts } from "./quotes.ts";
import { createAppOrderRoutes, type AppOrderRoutes } from "./route.ts";
import { standInPorts } from "./stand-in-ports.ts";
import { ownClosesOf, partlyStoppedOf, ranStopsOf, perpAccountsOf, perpVenuesOf } from "./store.ts";
import { finishIdleOrders } from "./sweep.ts";
import { createAppWallets } from "./wallets.ts";

/** The app's own calls, with Sui switched on alone, over the real tables and stand-in chains. */

const skip = process.env.MISSION_CONTROL_TEST_DATABASE_URL ? false : "MISSION_CONTROL_TEST_DATABASE_URL is not set";
const ORIGIN = "https://blast.fun";
const BASE = "/api/social/app";
const POOL_SETTINGS = { connectionTimeoutMs: 5_000, idleInTransactionMs: 5_000, idleTimeoutMs: 1_000, lockTimeoutMs: 4_000, max: 8, statementTimeoutMs: 10_000 };
const WALLETS: Record<string, string> = { ada: hex("ada"), bob: hex("b0b") };
const COIN = `sui:0x${"ab".repeat(32)}::dog::DOG`;
const USDC = DOLLAR_ASSETS.sui;
const APPROVAL = { type: "sui_transaction", authorization_signature: "Z29vZA==", expires_at_ms: 1 };
const FACTS: AssetFacts = { asset: { asset_id: COIN, chain: "sui", kind: "meme", symbol: "DOG", decimals: 6 }, multiplier: null, defaultSlippageBps: 300, refusal: null };
const SETTINGS = JSON.stringify({ chains: { sui: { buy: true, sell: true, withdraw: true } } });

type Answer = { status: number; body: Record<string, unknown> & { error?: { code: string } } };
type World = Readonly<{
  admin: Pool;
  chains: ReturnType<typeof standInPorts>;
  perps: ReturnType<typeof standInPerps>;
  /** What the venues list as filled. */
  fills: OrderEvent[];
  wallet: ApiHistoryRow[];
  call(route: keyof AppOrderRoutes, method: string, path: string, body?: unknown, as?: string): Promise<Answer>;
  later(ms: number): void;
  /** Where every later call comes from. Unknown at first. */
  from(country: string | null): void;
  settings(json: string): void;
  /** What the server does by itself for the orders that no app asks about. */
  sweep(): Promise<void>;
}>;

async function withApp(run: (world: World) => Promise<void>): Promise<void> {
  const database = await freshTestDatabase();
  const admin = createPool(database.url, { max: 4 });
  const web = createRuntimePool(urlAs(database.url, "blast_web"), POOL_SETTINGS, "app-routes-test");
  try {
    await rebuildChainRead(admin);
    for (const [index, name] of Object.keys(WALLETS).entries()) {
      await admin.query("INSERT INTO social_accounts (account_id, privy_did, callsign, onboarding_shown_at, onboarded_at) VALUES ($1, $2, $3, now(), now())", [uuid(0xc00 + index), `did:privy:${name}`, name]);
    }
    const chains = standInPorts();
    let ahead = 0;
    let country: string | null = null;
    let settings = parseAppOrderSettings(SETTINGS);
    const now = () => Date.now() + ahead;
    chains.setClock(now);
    const primary = () => autocommitReader(web, "social", { label: "test" });
    const asset = async (assetId: string) => (assetId === COIN ? FACTS : assetId === USDC ? { ...FACTS, asset: { ...FACTS.asset, asset_id: USDC, kind: "coin" as const, symbol: "USDC" } } : null);
    const perps = standInPerps(now);
    const allPorts = { ...chains.ports, perps: perps.port };
    const engine = createOrderEngine({
      transaction: (operation, options) => withTransaction(web, (transaction) => operation(transaction.forModule("social"), transaction), options), ports: () => allPorts, now,
    });
    const quotes = createAppQuotes({ database: primary, settings: () => settings, ports: () => chains.ports, asset, key: () => sealingKey("app-route-fixture-pepper-0123456789", APP_QUOTE_KEY_PURPOSE), now });
    const perpQuotes = createPerpQuotes({
      database: primary, settings: () => settings, venues: () => perps.venues, now, key: () => sealingKey("app-route-fixture-pepper-0123456789", APP_PERP_QUOTE_KEY_PURPOSE),
      dollars: async (address) => chains.balances.get(`${address} ${USDC}`) ?? 0n,
    });
    const positions = createPerpPositions({ venues: perps.holdings, madeBy: (accountId) => perpAccountsOf(primary(), accountId), usedBy: (accountId) => perpVenuesOf(primary(), accountId), now });
    const [fills, wallet]: [OrderEvent[], ApiHistoryRow[]] = [[], []];
    const history = createPerpHistory({
      api: { orderEvents: async () => ({ rows: fills, next: null }), forcedCloses: async () => ({ rows: [], next: null }) }, parchment: { history: async () => wallet }, accountOf: async () => 7n, symbols: async () => () => "SUI",
      ownCloses: (person, transactionIds, positionIds) => ownClosesOf(primary(), person, transactionIds, positionIds), ranStops: (person, transactionIds) => ranStopsOf(primary(), person, transactionIds), now,
    });
    const suiWallet = async (did: string) => ({ id: `w_${did.slice(10)}`, address: WALLETS[did.slice(10)]!, other_signers: false });
    const noProvider = async () => { throw new Error("no provider in tests"); };
    const wallets = createAppWallets({
      database: primary, privy: () => ({ createEmbeddedWallet: noProvider, getUser: noProvider, getWallet: noProvider }), inUse: (chain) => chain === "sui", sui: { read: suiWallet, make: suiWallet },
    });
    const kit = createSocialRouteKit({
      tradingVisible: () => true, expectedOrigin: ORIGIN,
      verifyAccessToken: async (token) => ({ appId: "test", expiration: 0, issuedAt: 0, issuer: "privy.io", sessionId: "s-1", userId: `did:privy:${token}` }),
      limiter: new PostgresRateLimitEnforcer({ pool: web, subjectPepper: "app-route-fixture-pepper-0123456789" }), accounts: new PostgresSocialAccounts(() => web), primary: () => web,
    });
    const routes = createAppOrderRoutes({ kit, database: primary, settings: () => settings, ports: () => chains.ports, engine: () => engine, quotes: () => quotes, perps: () => ({ quotes: perpQuotes, positions, history }), wallets: () => wallets, asset, now });
    await run({
      admin, chains, perps, fills, wallet,
      later: (ms) => { ahead += ms; },
      sweep: () => finishIdleOrders(engine, primary()),
      from: (code) => { country = code; },
      settings: (json) => { settings = parseAppOrderSettings(json); },
      async call(route, method, path, body, as = "ada") {
        const response = await routes[route](new Request(`${ORIGIN}${BASE}${path}`, {
          method, headers: { authorization: `Bearer ${as}`, origin: ORIGIN, ...(body ? { "content-type": "application/json" } : {}) }, ...(body ? { body: JSON.stringify(body) } : {}),
        }), testClient(undefined, country));
        return { status: response.status, body: await response.json() as Answer["body"] };
      },
    });
  } finally {
    await web.end();
    await admin.end();
    await database.drop();
  }
}
const code = (answer: Answer) => answer.body.error?.code;
const buyFor = (spend: string) => ({ side: "buy", asset_id: COIN, spend_usd: spend, contracts_version: 1 });

test("from the settings to a coin in the wallet, on Sui alone", { skip }, () => withApp(async ({ call, chains, admin }) => {
  chains.balances.set(`${WALLETS.ada} ${USDC}`, 50_000_000n);
  const config = appConfigSchema.parse((await call("config", "GET", "/config")).body);
  assert.deepEqual([config.home_chain, config.chains.sui, config.chains.solana.buy, config.chains.robinhood.withdraw, config.moves.some((move) => move.on)],
    ["sui", { buy: true, sell: true, withdraw: true }, false, false, false]);
  const wallets = appWalletsSchema.parse((await call("makeWallets", "POST", "/wallets")).body);
  assert.deepEqual(wallets.wallets.map(({ chain, status }) => [chain, status]), [["sui", "ready"], ["solana", "missing"], ["robinhood", "missing"]]);

  const quote = appQuoteSchema.parse((await call("quote", "POST", "/quotes", buyFor("20.00"))).body);
  assert.deepEqual([quote.can_order, quote.refusal, quote.moves, quote.fees], [true, null, [],
    { blast: { bps: 30, usd: "0.06" }, moving: { usd: "0.00", max_usd: "0.00" }, network: { usd: "0.00", payer: "blast" }, launchpad: null, creator: null }]);
  const order_id = randomUUID();
  const made = await call("create", "POST", "/orders", { order_id, quote_id: quote.quote_id });
  assert.equal(made.status, 201);
  assert.equal((await call("create", "POST", "/orders", { order_id, quote_id: quote.quote_id })).status, 200, "a lost answer makes no second order");
  const order = appOrderSchema.parse(made.body);
  assert.deepEqual([order.state, order.to_approve?.wallet_id, order.to_approve?.amounts], ["approve", "w_ada", {
    pay: { asset_id: USDC, atoms: "20000000" }, receive: { asset_id: COIN, min_atoms: "38800000", to: WALLETS.ada, promised: true },
  }]);
  assert.equal(appBalanceSchema.parse((await call("balance", "GET", "/balance")).body).available_usd, "30.00", "an open order holds its dollars");

  // Nobody else can see, sign or stop it.
  assert.equal(code(await call("read", "GET", `/orders/${order_id}`, undefined, "bob")), "not_found");
  assert.equal(code(await call("approve", "POST", `/orders/${order_id}/approve`, { step: 1, attempt: 1, approval: APPROVAL }, "bob")), "not_found");
  assert.equal(code(await call("cancel", "POST", `/orders/${order_id}/cancel`, undefined, "bob")), "not_found");
  assert.deepEqual(chains.sent, []);

  chains.outcomes.set(`${order_id}:1:1`, { status: "landed", transactionId: "transaction-1", receivedAtoms: 39_500_000n });
  const bought = appOrderSchema.parse((await call("approve", "POST", `/orders/${order_id}/approve`, { step: 1, attempt: 1, approval: APPROVAL })).body);
  assert.deepEqual([bought.state, bought.final, bought.received?.shown_amount], ["bought", true, "39.5"]);
  const page = appOrdersPageSchema.parse((await call("list", "GET", "/orders")).body);
  assert.deepEqual([page.orders.map((entry) => entry.order_id), page.next_cursor], [[order_id], null]);
  assert.deepEqual((await call("list", "GET", "/orders", undefined, "bob")).body.orders, []);
  assert.equal((await admin.query("SELECT 1 FROM social_app_orders")).rowCount, 1);
}));

test("a price is one person's, ends after its time and says why it can't be used", { skip }, () => withApp(async ({ call, chains, later, settings }) => {
  assert.equal(((await call("quote", "POST", "/quotes", buyFor("20.00"))).body.refusal as { code: string }).code, "not_enough_dollars");
  chains.balances.set(`${WALLETS.ada} ${USDC}`, 50_000_000n);
  assert.equal(code(await call("quote", "POST", "/quotes", { ...buyFor("20.00"), contracts_version: undefined })), "invalid_request");
  assert.equal(code(await call("quote", "POST", "/quotes", buyFor("25.01"))), "invalid_amount", "above the setting");
  const { quote_id } = (await call("quote", "POST", "/quotes", buyFor("20.00"))).body;
  const order = (as?: string) => call("create", "POST", "/orders", { order_id: randomUUID(), quote_id }, as);
  assert.equal(code(await order("bob")), "invalid_request");

  // A switch counts at once, also for a price from before.
  settings("{}");
  assert.equal(code(await order()), "quote_expired");
  assert.equal(((await call("quote", "POST", "/quotes", buyFor("20.00"))).body.refusal as { code: string }).code, "chain_off");
  settings(SETTINGS);
  later(QUOTE_LIFETIME_MS);
  assert.equal(code(await order()), "quote_expired");

  chains.priceRefusals.push({ refused: "asset_off" }, { refused: "app_update_needed" });
  assert.deepEqual((await call("quote", "POST", "/quotes", buyFor("20.00"))).body.refusal, { code: "asset_off" });
  assert.deepEqual((await call("quote", "POST", "/quotes", buyFor("20.00"))).body.refusal, { code: "app_update_needed" });
}));

test("a withdrawal goes to the address on it, once, and never above what is free", { skip }, () => withApp(async ({ call, chains }) => {
  chains.balances.set(`${WALLETS.ada} ${USDC}`, 50_000_000n);
  const request = { order_id: randomUUID(), chain: "sui", asset_id: USDC, atoms: "30000000", recipient: WALLETS.bob, contracts_version: 1 };
  assert.equal(code(await call("withdraw", "POST", "/withdrawals", { ...request, recipient: WALLETS.ada })), "invalid_recipient");
  assert.equal(code(await call("withdraw", "POST", "/withdrawals", { ...request, atoms: "50000001" })), "invalid_amount");
  const made = appOrderSchema.parse((await call("withdraw", "POST", "/withdrawals", request)).body);
  assert.deepEqual([made.side, made.state, made.to_approve?.amounts.receive], ["withdraw", "approve", { asset_id: USDC, min_atoms: "30000000", to: WALLETS.bob, promised: true }]);
  assert.equal(code(await call("withdraw", "POST", "/withdrawals", { ...request, recipient: hex("e") })), "order_conflict");
  const terms = appWithdrawalTermsSchema.parse((await call("withdrawalTerms", "GET", `/withdrawals/terms?chain=sui&asset_id=${encodeURIComponent(USDC)}`)).body);
  assert.equal(terms.most_atoms, "20000000");
  assert.equal((await call("cancel", "POST", `/orders/${request.order_id}/cancel`)).body.state, "cancelled");
  assert.deepEqual(chains.sent, []);
}));

const perpsOn = (change: Record<string, unknown> = {}) => JSON.stringify({
  chains: { sui: { buy: true, sell: true, withdraw: true } },
  perps: { terms_version: "p1", countries_off: [], max_margin_usd: "25.00", max_leverage: 20, aftermath: { open: true, stop_executor: hex("e7") }, parchment: { open: true }, ...change },
});
const openAt = (venue: "aftermath" | "parchment", more: Record<string, unknown> = {}) =>
  ({ action: "open", market_id: `${venue}:${hex("a1")}`, direction: "long", spend_usd: "20.00", leverage: 5, contracts_version: 2, ...more });
const TERMS = { version: "p1", adult: true, country_allowed: true };
const signs = ({ call }: World, orderId: string, step = 1, attempt = 1) => call("approve", "POST", `/orders/${orderId}/approve`, { step, attempt, approval: APPROVAL });
/** From the price to an order that waits for the phone. */
async function perpOrder({ call }: World, ask: Record<string, unknown>) {
  const quote = appPerpQuoteSchema.parse((await call("perpQuote", "POST", "/perps/quotes", ask)).body);
  assert.deepEqual([quote.can_order, quote.refusal], [true, null]);
  const order_id = randomUUID();
  const made = await call("create", "POST", "/orders", { order_id, quote_id: quote.quote_id });
  assert.equal(made.status, 201, JSON.stringify(made.body));
  return appOrderSchema.parse(made.body);
}

test("a position opens under the switches, the terms and the limits, and a way out needs none of them", { skip }, () => withApp(async (world) => {
  const { call, chains, settings, from } = world;
  const refusal = async (ask: Record<string, unknown>) => appPerpQuoteSchema.parse((await call("perpQuote", "POST", "/perps/quotes", ask)).body).refusal?.code ?? null;
  const open = openAt("aftermath");
  const close = { action: "close", position_id: `aftermath:7:${hex("a1")}`, share_bps: 10_000, contracts_version: 2 };
  chains.balances.set(`${WALLETS.ada} ${USDC}`, 30_000_000n);
  assert.deepEqual([await refusal(open), await refusal(close)], ["perps_off", null]);
  assert.equal(code(await call("perpTerms", "PUT", "/perps-terms", TERMS)), "terms_outdated");
  settings(perpsOn());
  assert.equal(await refusal(open), "perps_terms");
  assert.equal((await call("perpTerms", "PUT", "/perps-terms", TERMS)).status, 200);
  assert.equal(await refusal(open), null);
  assert.equal(await refusal({ ...open, contracts_version: 1 }), "app_update_needed");
  assert.equal(await refusal({ ...open, spend_usd: "25.01" }), "too_large");
  assert.equal(await refusal({ ...open, leverage: 21 }), "perps_leverage");
  assert.equal(code(await call("perpQuote", "POST", "/perps/quotes", { action: "add_margin", position_id: "parchment:7", amount_usd: "1.00", contracts_version: 2 })), "invalid_request");
  assert.equal(await refusal({ action: "withdraw", account_id: hex("dead"), contracts_version: 2 }), "already_gone");
  chains.balances.set(`${WALLETS.ada} ${USDC}`, 19_990_000n);
  assert.equal(await refusal(open), "not_enough_dollars");
  chains.balances.set(`${WALLETS.ada} ${USDC}`, 30_000_000n);

  // A switch counts at once, also for a price from before. A close keeps its price.
  const priced = (await call("perpQuote", "POST", "/perps/quotes", open)).body.quote_id;
  const closing = (await call("perpQuote", "POST", "/perps/quotes", close)).body.quote_id;
  settings(perpsOn({ aftermath: { open: false } }));
  assert.equal(code(await call("create", "POST", "/orders", { order_id: randomUUID(), quote_id: priced })), "quote_expired");
  assert.equal(await refusal(open), "perps_off");
  settings(perpsOn({ countries_off: ["US"] }));
  assert.deepEqual([await refusal(open), await refusal(close)], ["perps_region", null], "a country that isn't known is not allowed");
  from("PT");
  assert.equal(await refusal(open), null);
  from("US");
  assert.deepEqual([await refusal(open), await refusal(close)], ["perps_region", null]);
  settings("{}");
  assert.equal((await call("create", "POST", "/orders", { order_id: randomUUID(), quote_id: closing })).status, 201);
}));

test("the first trade at Aftermath keeps the proof of its account and the values of its stop", { skip }, () => withApp(async (world) => {
  const { call, chains, settings, admin, perps, fills } = world;
  settings(perpsOn());
  chains.balances.set(`${WALLETS.ada} ${USDC}`, 30_000_000n);
  await call("perpTerms", "PUT", "/perps-terms", TERMS);
  assert.equal(appBalanceSchema.parse((await call("balance", "GET", "/balance")).body).in_perps_usd, "0.00");
  const order = await perpOrder(world, openAt("aftermath", { stop_loss_usd: "0.5" }));
  assert.deepEqual([order.side, order.state, order.spend_usd, order.perp?.venue, order.to_approve?.amounts], ["perp_open", "approve", "20.00", "aftermath", { pay: { asset_id: USDC, atoms: "20000000" }, receive: null }]);
  assert.equal((await admin.query("SELECT 1 FROM social_app_perp_stops WHERE order_id = $1", [order.order_id])).rowCount, 1, "before anybody can sign");

  chains.outcomes.set(`${order.order_id}:1:1`, { status: "landed", transactionId: "transaction-1", receivedAtoms: null });
  const opened = appOrderSchema.parse((await signs(world, order.order_id)).body);
  assert.deepEqual([opened.state, opened.final], ["opened", true]);
  const fill = (txDigest: string, side: "buy" | "sell"): OrderEvent => ({ timestamp: Date.now(), txDigest, marketId: hex("a1"), side, size: 10, price: 0.5, eventType: "filled", orderId: null, pnl: -1, fees: 0 });
  // The stop ran later and left a part, until the person does something in that market.
  await admin.query("INSERT INTO social_app_perp_stop_runs (hash, ticket_id, ended, ended_at, left_part) SELECT hash, $1, 'ran', now(), true FROM social_app_perp_stops", [`0x${"71".repeat(32)}`]);
  await admin.query("UPDATE social_app_perp_stop_runs SET transaction_ids = '{tried,ran}', reached = 'stop_loss', reached_at = now()");
  fills.push(fill("ran", "sell"));
  const { trades: [stopped] } = appPerpHistorySchema.parse((await call("perpHistory", "GET", "/perps/history")).body);
  assert.deepEqual([stopped!.ended_by, stopped!.stop?.asked_usd, stopped!.order_id], ["stop_loss", "0.5", null]);
  const left = async () => (await partlyStoppedOf(autocommitReader(admin, "social", { label: "test" }), [`0x${"a7".repeat(32)}`])).map(({ marketId, direction }) => [marketId, direction]);
  assert.deepEqual(await left(), [[`0x${"a1".repeat(32)}`, "long"]]);
  await admin.query("UPDATE social_app_orders SET created_at = now() + interval '1 second', terms = jsonb_set(terms, '{perp,market_id}', to_jsonb($1::text))", [`aftermath:0x${"a1".repeat(32)}`]);
  assert.deepEqual(await left(), []);
  perps.free.set("aftermath", 3_000_000n);
  const read = appPerpPositionsSchema.parse((await call("perpPositions", "GET", "/perps/positions")).body);
  assert.deepEqual(read.accounts.map(({ venue, status, created }) => [venue, status, created]), [
    ["aftermath", "ready", { transaction_id: "transaction-1", bytes: "AA==", signature: "AQ==" }], ["parchment", "missing", null],
  ]);
  assert.deepEqual([read.complete, (await call("balance", "GET", "/balance")).body.in_perps_usd], [true, "3.00"]);
  world.later(2_000);
  perps.free.set("aftermath", null);
  const without = appPerpPositionsSchema.parse((await call("perpPositions", "GET", "/perps/positions")).body);
  assert.deepEqual([without.complete, without.unavailable, (await call("balance", "GET", "/balance")).body.in_perps_usd], [false, ["aftermath"], null], "a venue that doesn't answer is not an empty one");
}));

test("a stop's account that couldn't be read when its order ended is found later", { skip }, () => withApp(async (world) => {
  const { admin, chains, perps, settings, call, later, sweep } = world;
  settings(perpsOn());
  chains.balances.set(`${WALLETS.ada} ${USDC}`, 30_000_000n);
  await call("perpTerms", "PUT", "/perps-terms", TERMS);
  const accounts = async () => (await admin.query("SELECT order_id, venue FROM social_app_perp_accounts")).rows;
  perps.unread.add("aftermath");
  const order = await perpOrder(world, openAt("aftermath", { stop_loss_usd: "0.5" }));
  chains.outcomes.set(`${order.order_id}:1:1`, { status: "landed", transactionId: "transaction-1", receivedAtoms: null });
  await signs(world, order.order_id);
  later(61_000);
  await admin.query("UPDATE social_app_orders SET next_look_at = now() - interval '1 minute'");
  assert.equal((await call("read", "GET", `/orders/${order.order_id}`)).body.state, "opened");
  await sweep();
  assert.deepEqual(await accounts(), []);
  perps.unread.clear();
  await sweep();
  await sweep();
  assert.deepEqual(await accounts(), [{ order_id: order.order_id, venue: "aftermath" }]);
}));

test("two orders never bring two stops to one market", { skip }, () => withApp(async (world) => {
  const { chains, perps, settings, call } = world;
  settings(perpsOn());
  chains.balances.set(`${WALLETS.ada} ${USDC}`, 90_000_000n);
  perps.free.set("aftermath", 0n);
  await call("perpTerms", "PUT", "/perps-terms", TERMS);
  const withStop = openAt("aftermath", { stop_loss_usd: "0.5" });
  const [first, second] = [await perpOrder(world, withStop), await perpOrder(world, withStop)];
  assert.deepEqual([(await call("read", "GET", `/orders/${first.order_id}`)).body.state, second.state], ["cancelled", "approve"], "nobody signed the first one yet");
  await signs(world, second.order_id);
  const orders = async (ask: Record<string, unknown>) => call("create", "POST", "/orders", { order_id: randomUUID(), quote_id: (await call("perpQuote", "POST", "/perps/quotes", ask)).body.quote_id });
  assert.equal(code(await orders(withStop)), "order_open");
  assert.equal((await orders(openAt("aftermath"))).status, 201, "one without a stop may go");
}));

test("two orders never allow Blast's fee twice", { skip }, () => withApp(async (world) => {
  const { chains, perps, settings, call } = world;
  settings(perpsOn({ aftermath: { open: true, partner: { id: 9, feeBps: 5 } } }));
  assert.throws(() => settings(perpsOn({ aftermath: { open: true, partner: { id: 9, feeBps: 6 } } })), "no more than what people allow");
  chains.balances.set(`${WALLETS.ada} ${USDC}`, 90_000_000n);
  perps.free.set("aftermath", 0n);
  perps.fee.allows = true;
  await call("perpTerms", "PUT", "/perps-terms", TERMS);
  const first = await perpOrder(world, openAt("aftermath"));
  const second = await perpOrder(world, { ...openAt("aftermath"), market_id: `aftermath:${hex("a2")}` });
  assert.deepEqual([(await call("read", "GET", `/orders/${first.order_id}`)).body.state, second.state], ["cancelled", "approve"], "nobody signed the first one yet");
  await signs(world, second.order_id);
  const quote_id = (await call("perpQuote", "POST", "/perps/quotes", openAt("aftermath"))).body.quote_id;
  assert.equal(code(await call("create", "POST", "/orders", { order_id: randomUUID(), quote_id })), "order_open");

  // Parchment takes the approval with every trade.
  perps.free.set("parchment", 0n);
  settings(perpsOn({ parchment: { open: true, builder: { id: 7, feeBps: 100, newTrades: true } } }));
  await signs(world, (await perpOrder(world, openAt("parchment"))).order_id);
  assert.equal((await perpOrder(world, { ...openAt("parchment"), market_id: `parchment:${hex("a2")}` })).state, "approve");
}));

test("a finished trade names the person's own order, and nobody else's", { skip }, () => withApp(async (world) => {
  const { call, chains, settings, perps, fills, wallet } = world;
  settings(perpsOn());
  const close = (position_id: string) => perpOrder(world, { action: "close", position_id, share_bps: 10_000, contracts_version: 2 });
  const [aftermath, parchment] = [await close(`aftermath:7:${hex("a1")}`), await close("parchment:7")];
  chains.outcomes.set(`${aftermath.order_id}:1:1`, { status: "landed", transactionId: "closing-1", receivedAtoms: 19_500_000n });
  chains.outcomes.set(`${parchment.order_id}:1:1`, { status: "landed", transactionId: "request-1", receivedAtoms: null });
  perps.ends.set("request-1", () => ({ end: "filled", positionId: "parchment:7", closing: { profit_usd: "-1.51", returns_usd: "18.49", waiting_payout_usd: "0.00" }, returnedUsd: null }));
  await signs(world, aftermath.order_id);
  await signs(world, parchment.order_id);
  const at = Date.now();
  fills.push({ timestamp: at + 1, txDigest: "closing-1", marketId: hex("a1"), side: "sell", size: 10, price: 2, eventType: "filled", orderId: null, pnl: 0, fees: 0.01 });
  const payload = { positionId: 7n, marketId: MARKETS[0]!.objectId, isLong: true, entryWad: 10n ** 20n, margin: 20_000_000n, notional: 1_000_000_000n, winFeeBps: 300n, closeFeePpm: 40n };
  wallet.push(
    { id: 2n, kind: "close", txDigest: "filled-1", timestampMs: at, payload: { positionId: 7n, fee: 0n, net: 0n, queued: false, builderAmount: 0n, exitWad: 10n ** 20n - 15n * 10n ** 16n, exitKind: "close" } },
    { id: 1n, kind: "open", txDigest: "opened-1", timestampMs: at - 60_000, payload },
  );
  const read = async (as?: string) => appPerpHistorySchema.parse((await call("perpHistory", "GET", "/perps/history", undefined, as)).body).trades.map(({ transaction_id, order_id, profit_usd }) => [transaction_id, order_id, profit_usd]);
  assert.deepEqual(await read(), [["closing-1", aftermath.order_id, "-0.01"], ["filled-1", parchment.order_id, "-1.51"]]);
  assert.deepEqual(await read("bob"), [["filled-1", null, "-1.54"]], "the same rows, read by somebody whose orders they are not");
  assert.equal(code(await call("perpHistory", "GET", "/perps/history?cursor=1")), "invalid_parameter");
}));

test("an order that opens later never waits beside a close, and a way out stays open while an account is deleted", { skip }, () => withApp(async (world) => {
  const { admin, call, chains, settings, later } = world;
  settings(perpsOn({ aftermath: { open: true, limit: true, stop_executor: hex("e7") } }));
  chains.balances.set(`${WALLETS.ada} ${USDC}`, 30_000_000n);
  await call("perpTerms", "PUT", "/perps-terms", TERMS);
  const close = { action: "close", position_id: `aftermath:7:${hex("a1")}`, share_bps: 10_000, contracts_version: 2 };
  const limit = { action: "limit_open", market_id: `aftermath:${hex("a1")}`, direction: "long", spend_usd: "5.00", leverage: 5, limit_price_usd: "0.5", mode: "standard", expires_in_s: 86_400, contracts_version: 2 };
  const orders = async (ask: Record<string, unknown>) => call("create", "POST", "/orders", { order_id: randomUUID(), quote_id: (await call("perpQuote", "POST", "/perps/quotes", ask)).body.quote_id });
  const stateOf = async (id: string) => (await call("read", "GET", `/orders/${id}`)).body.state;

  const waits = await perpOrder(world, limit);
  const closing = await perpOrder(world, close);
  assert.deepEqual([await stateOf(waits.order_id), closing.state], ["cancelled", "approve"], "nobody signed the first one yet");
  assert.equal(chains.released.length, 1);
  await signs(world, closing.order_id);
  const refused = await orders(limit);
  assert.deepEqual([code(refused), (refused.body.error as { order_id?: string }).order_id], ["order_open", closing.order_id], "the close is on its way");
  const elsewhere = await perpOrder(world, { ...limit, market_id: `aftermath:${hex("a2")}` });
  assert.equal(elsewhere.state, "approve", "another market has nothing to do with it");
  await signs(world, elsewhere.order_id);
  const open = { ...openAt("aftermath"), market_id: `aftermath:${hex("a2")}` };
  assert.equal(code(await orders({ ...open, stop_loss_usd: "0.5" })), "order_open", "its stop would close a position that the waiting order opens again");
  assert.equal((await orders(open)).status, 201);

  await admin.query("INSERT INTO social_account_deletion_waits (account_id) SELECT account_id FROM social_accounts WHERE callsign = 'ada'");
  later(1_000);
  assert.equal(code(await orders({ ...limit, market_id: `aftermath:${hex("a2")}` })), "account_deleting");
  assert.equal((await orders(close)).status, 201);
}));

test("a close takes nothing from the wallet, so it neither waits for an order that does nor is built again", { skip }, () => withApp(async (world) => {
  const { admin, call, chains, settings, later } = world;
  settings(perpsOn());
  chains.balances.set(`${WALLETS.ada} ${USDC}`, 30_000_000n);
  await call("perpTerms", "PUT", "/perps-terms", TERMS);
  const close = { action: "close", position_id: "parchment:7", share_bps: 10_000, contracts_version: 2 };
  const before = await perpOrder(world, close);
  const open = await perpOrder(world, openAt("aftermath"));
  assert.equal(appOrderSchema.parse((await signs(world, open.order_id)).body).state, "filling", "nobody knows yet what became of it");
  assert.equal((await perpOrder(world, close)).state, "approve");
  later(2_000);
  await admin.query("UPDATE social_app_orders SET next_look_at = now() - interval '1 minute'");
  const after = appOrderSchema.parse((await call("read", "GET", `/orders/${before.order_id}`)).body);
  assert.deepEqual([after.state, after.to_approve?.approve_by_ms], ["approve", before.to_approve!.approve_by_ms]);
  assert.deepEqual(chains.released, []);
}));

test("the balance counts money in a request that nobody filled yet, and never calls an account empty that it can't see", { skip }, () => withApp(async (world) => {
  const { admin, call, chains, settings, perps } = world;
  settings(perpsOn());
  chains.balances.set(`${WALLETS.ada} ${USDC}`, 30_000_000n);
  await call("perpTerms", "PUT", "/perps-terms", TERMS);
  const inPerps = async () => appBalanceSchema.parse((await call("balance", "GET", "/balance")).body).in_perps_usd;
  const { order_id: id } = await perpOrder(world, openAt("parchment"));
  assert.equal(await inPerps(), "0.00");
  chains.outcomes.set(`${id}:1:1`, { status: "landed", transactionId: "request-1", receivedAtoms: null });
  await signs(world, id);
  perps.free.set("parchment", 1_000_000n);
  world.later(2_000);
  assert.equal(await inPerps(), "21.00");
  await admin.query("DELETE FROM social_app_perp_accounts");
  world.later(2_000);
  assert.equal(await inPerps(), "21.00", "its proof is lost, the money isn't");
  perps.free.set("parchment", null);
  world.later(2_000);
  assert.equal(await inPerps(), null);
}));

test("a person takes a request back while Parchment's service is away", { skip }, () => withApp(async (world) => {
  const { admin, call, chains, settings, later, perps } = world;
  settings(perpsOn());
  chains.balances.set(`${WALLETS.ada} ${USDC}`, 30_000_000n);
  await call("perpTerms", "PUT", "/perps-terms", TERMS);
  const { order_id: id } = await perpOrder(world, openAt("parchment"));
  chains.outcomes.set(`${id}:1:1`, { status: "landed", transactionId: "request-1", receivedAtoms: null });
  await signs(world, id);
  later(60_000);
  perps.ends.set("request-1", (takeBack) => {
    if (takeBack === null) throw new Error("The service is away.");
    return { end: "taken_back", positionId: null, closing: null, returnedUsd: "20.00" };
  });
  await admin.query("UPDATE social_app_orders SET next_look_at = now() - interval '1 minute'");
  const taking = appOrderSchema.parse((await call("takeBack", "POST", `/orders/${id}/take-back`)).body);
  assert.equal(taking.to_approve?.step, 2);
  chains.outcomes.set(`${id}:2:1`, { status: "landed", transactionId: "take-back-1", receivedAtoms: null });
  const ended = appOrderSchema.parse((await signs(world, id, 2)).body);
  assert.deepEqual([ended.state, ended.reason], ["not_opened", "taken_back"]);
}));

test("a request at Parchment ends only when Parchment says so, or when the person takes it back", { skip }, () => withApp(async (world) => {
  const { admin, call, chains, settings, later, perps } = world;
  settings(perpsOn());
  chains.balances.set(`${WALLETS.ada} ${USDC}`, 30_000_000n);
  await call("perpTerms", "PUT", "/perps-terms", TERMS);
  const { order_id: id } = await perpOrder(world, openAt("parchment"));
  const back = () => call("takeBack", "POST", `/orders/${id}/take-back`);
  const read = async () => {
    later(2_000);
    // The database has its own clock.
    await admin.query("UPDATE social_app_orders SET next_look_at = now() - interval '1 minute'");
    return appOrderSchema.parse((await call("read", "GET", `/orders/${id}`)).body);
  };
  assert.equal(code(await back()), "take_back_too_early");
  chains.outcomes.set(`${id}:1:1`, { status: "landed", transactionId: "request-1", receivedAtoms: null });
  const sent = appOrderSchema.parse((await signs(world, id)).body);
  assert.deepEqual([sent.state, sent.steps[0]!.state, sent.can_take_back], ["filling", "done", false]);
  assert.equal(code(await back()), "take_back_too_early");
  later(60_000);
  assert.deepEqual([(await read()).state, (await read()).can_take_back], ["filling", true], "time alone ends nothing");

  // The first way out fails on chain. The request still stands, and the person tries again.
  const taking = appOrderSchema.parse((await back()).body);
  assert.deepEqual([taking.state, taking.to_approve?.step, taking.can_take_back], ["filling", 2, false]);
  assert.equal((await back()).status, 200);
  chains.outcomes.set(`${id}:2:1`, { status: "failed", transactionId: "take-back-1" });
  assert.deepEqual([appOrderSchema.parse((await signs(world, id, 2)).body).state, (await read()).can_take_back], ["filling", true]);
  assert.equal(appOrderSchema.parse((await back()).body).to_approve?.attempt, 2);
  chains.outcomes.set(`${id}:2:2`, { status: "landed", transactionId: "take-back-2", receivedAtoms: null });
  perps.ends.set("request-1", (takeBack) => (takeBack === "take-back-2" ? { end: "taken_back", positionId: null, closing: null, returnedUsd: "20.00" } : null));
  await signs(world, id, 2, 2);
  const ended = await read();
  assert.deepEqual([ended.state, ended.final, ended.reason, ended.perp?.returned_usd], ["not_opened", true, "taken_back", "20.00"]);
  assert.equal(code(await back()), "order_ended");
}));

test("a close at Parchment brings its money in a second step, and stays a close without it", { skip }, () => withApp(async (world) => {
  const { call, chains, later, perps } = world;
  for (const signed of [true, false]) {
    const { order_id: id } = await perpOrder(world, { action: "close", position_id: "parchment:7", share_bps: 10_000, contracts_version: 2 });
    chains.outcomes.set(`${id}:1:1`, { status: "landed", transactionId: `close-${id}`, receivedAtoms: null });
    perps.ends.set(`close-${id}`, () => ({ end: "filled", positionId: "parchment:7", closing: { profit_usd: "4.00", returns_usd: "20.00", waiting_payout_usd: "4.00" }, returnedUsd: null }));
    await signs(world, id);
    later(2_000);
    const closed = appOrderSchema.parse((await call("read", "GET", `/orders/${id}`)).body);
    assert.deepEqual([closed.state, closed.final, closed.to_approve?.step, closed.to_approve?.amounts.receive?.min_atoms, closed.perp?.closing?.waiting_payout_usd], ["approve", false, 2, "20000000", "4.00"]);
    if (signed) chains.outcomes.set(`${id}:2:1`, { status: "landed", transactionId: "return-1", receivedAtoms: 20_000_000n });
    const ended = appOrderSchema.parse((signed ? await signs(world, id, 2) : await call("cancel", "POST", `/orders/${id}/cancel`)).body);
    assert.deepEqual([ended.state, ended.final, ended.received?.usd ?? null], ["closed", true, signed ? "20.00" : null]);
  }
}));
