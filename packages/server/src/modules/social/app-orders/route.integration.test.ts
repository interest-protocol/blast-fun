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
import { APP_QUOTE_KEY_PURPOSE, createAppQuotes, QUOTE_LIFETIME_MS, type AssetFacts } from "./quotes.ts";
import { createAppOrderRoutes, type AppOrderRoutes } from "./route.ts";
import { standInPorts } from "./stand-in-ports.ts";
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
  call(route: keyof AppOrderRoutes, method: string, path: string, body?: unknown, as?: string): Promise<Answer>;
  later(ms: number): void;
  settings(json: string): void;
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
    let settings = parseAppOrderSettings(SETTINGS);
    const now = () => Date.now() + ahead;
    chains.setClock(now);
    const primary = () => autocommitReader(web, "social", { label: "test" });
    const asset = async (assetId: string) => (assetId === COIN ? FACTS : assetId === USDC ? { ...FACTS, asset: { ...FACTS.asset, asset_id: USDC, kind: "coin" as const, symbol: "USDC" } } : null);
    const engine = createOrderEngine({
      transaction: (operation, options) => withTransaction(web, (transaction) => operation(transaction.forModule("social"), transaction), options), ports: () => chains.ports, now,
    });
    const quotes = createAppQuotes({ database: primary, settings: () => settings, ports: () => chains.ports, asset, key: () => sealingKey("app-route-fixture-pepper-0123456789", APP_QUOTE_KEY_PURPOSE), now });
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
    const routes = createAppOrderRoutes({ kit, database: primary, settings: () => settings, ports: () => chains.ports, engine: () => engine, quotes: () => quotes, wallets: () => wallets, asset, now });
    await run({
      admin, chains,
      later: (ms) => { ahead += ms; },
      settings: (json) => { settings = parseAppOrderSettings(json); },
      async call(route, method, path, body, as = "ada") {
        const response = await routes[route](new Request(`${ORIGIN}${BASE}${path}`, {
          method, headers: { authorization: `Bearer ${as}`, origin: ORIGIN, ...(body ? { "content-type": "application/json" } : {}) }, ...(body ? { body: JSON.stringify(body) } : {}),
        }), testClient());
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
