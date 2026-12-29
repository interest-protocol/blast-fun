import { createHash } from "node:crypto";

import { routeSegments } from "@blast/core/modules/backend-api/route-path.ts";
import type { ReadableDatabase } from "@blast/core/modules/database/transaction.ts";
import {
  APP_BALANCE_PATH, APP_CHAINS, APP_CONFIG_PATH, APP_ORDER_APPROVE_PATH, APP_ORDER_CANCEL_PATH, APP_ORDER_PATH, APP_ORDER_RETRY_PATH, APP_ORDER_TAKE_BACK_PATH, APP_ORDERS_PATH,
  APP_QUOTES_PATH, APP_STOCK_TERMS_PATH, APP_WALLETS_PATH, APP_WITHDRAWAL_TERMS_PATH, APP_WITHDRAWALS_PATH, appApproveRequestSchema, appAssetIdSchema,
  appChainSchema, appOrderRequestSchema, appOrderRetryRequestSchema, appQuoteRequestSchema, appStockTermsRequestSchema, appWithdrawalRequestSchema,
  chainOfAsset, type AppBalance, type AppChain, type AppConfig, type AppWallets,
} from "@blast/core/modules/social/contracts/app-orders.ts";
import { appPerpsCursorSchema } from "@blast/core/modules/social/contracts/app-perps-orders.ts";
import { APP_PERPS_HISTORY_PATH, APP_PERPS_POSITIONS_PATH, APP_PERPS_QUOTES_PATH, APP_PERPS_TERMS_PATH, appPerpQuoteRequestSchema, appPerpTermsRequestSchema } from "@blast/core/modules/social/contracts/app-perps.ts";
import { socialRequestIdSchema } from "@blast/core/modules/social/contracts/primitives.ts";
import { SocialRouteError } from "@blast/core/modules/social/route-kit/errors.ts";

import { readSocialJsonWithSchema, type SocialRequestContext, type SocialRouteKit } from "../route-kit/route.ts";
import { socialParameter, socialSingle } from "../route-kit/validation.ts";
import { usdText } from "./amounts.ts";
import { DOLLAR_ASSETS, type Ports } from "./chains.ts";
import { configView, type AppOrderSettings } from "./config.ts";
import type { OrderEngine } from "./engine.ts";
import { currentSteps } from "./machine.ts";
import { newStopOf } from "./perps/aftermath/trade-actions.ts";
import type { PerpHistory } from "./perps/history.ts";
import type { PerpPositions } from "./perps/positions.ts";
import { isPerpQuote, type PerpQuotes } from "./perps/quotes.ts";
import type { AppQuotes, AssetFacts, QuoteCaller, SealedAppQuote } from "./quotes.ts";
import { heldAtoms, listOrders, payAssetOf, type OrderCursor, type OrderFees, type OrderRow, type StepAsk } from "./store.ts";
import { orderView } from "./view.ts";
import type { AppWalletsService, Person } from "./wallets.ts";

const ORDER_BODY_BYTES = 8 * 1_024;
/** A perps price carries its whole plan. */
const PERP_ORDER_BODY_BYTES = 20 * 1_024;
const PAGE = 25;
/** More than anyone has open. */
const OPEN_PAGE = 50;
const NEXT_BALANCE_READ_MS = 5_000;
const NEXT_LIST_READ_MS = 5_000;
const NO_FEES: OrderFees = { blast: { bps: 0, usd: "0.00" }, moving: { usd: "0.00", max_usd: "0.00" }, network: { usd: "0.00", payer: "blast" }, launchpad: null, creator: null };

export type AppOrderRoutesDependencies = Readonly<{
  kit: SocialRouteKit;
  /** The primary: an order made a moment ago must be seen. */
  database: () => ReadableDatabase;
  settings: () => AppOrderSettings;
  ports: () => Ports;
  engine: () => OrderEngine;
  quotes: () => AppQuotes;
  perps: () => Readonly<{ quotes: PerpQuotes; positions: PerpPositions; history: PerpHistory }>;
  wallets: () => AppWalletsService;
  asset: (assetId: string, signal: AbortSignal) => Promise<AssetFacts | null>;
  now?: () => number;
}>;

const sha256 = (text: string) => createHash("sha256").update(text).digest();

function personOf(context: SocialRequestContext): Person {
  // The app signs in with Privy only.
  if (context.caller?.kind !== "privy") throw new SocialRouteError("unauthorized");
  return { accountId: context.account!.account_id, did: context.caller.did };
}

type OrderPath = typeof APP_ORDER_PATH | typeof APP_ORDER_APPROVE_PATH | typeof APP_ORDER_CANCEL_PATH | typeof APP_ORDER_RETRY_PATH | typeof APP_ORDER_TAKE_BACK_PATH;

function orderIdOf(request: Request, path: OrderPath): string {
  return socialParameter(socialRequestIdSchema, routeSegments<OrderPath>(path, new URL(request.url).pathname)?.order_id, "order_id");
}

function readCursor(text: string | null): OrderCursor | null {
  if (text === null) return null;
  const [at, orderId] = text.split("_");
  if (!/^\d{1,15}$/.test(at ?? "") || !socialRequestIdSchema.safeParse(orderId).success) throw new SocialRouteError("invalid_parameter", { extra: { parameter: "cursor" } });
  return { createdAtMs: Number(at), orderId: orderId! };
}

/** The app's calls for money on every chain (contract in `contracts/app-orders.ts`). None of them can sign. */
export function createAppOrderRoutes(dependencies: AppOrderRoutesDependencies) {
  const { kit, database, settings, ports, engine, quotes, perps, wallets, asset } = dependencies;
  const now = dependencies.now ?? Date.now;
  const spec = (name: string, bucket: "social_app_read" | "social_app_quote" | "social_app_order" | "social_app_wallet" | "social_app_perps") =>
    ({ name, auth: "account", account: "required", bucket, cache: "private" }) as const;

  const shown = (context: SocialRequestContext, order: OrderRow, status = 200) => context.json(orderView(order, now()), status);

  async function callerOf(context: SocialRequestContext): Promise<QuoteCaller> {
    const person = personOf(context);
    return { accountId: person.accountId, wallets: await wallets().ready(person), country: context.client.country, signal: context.request.signal };
  }

  /** What the wallets hold now of every coin an order takes. A chain that doesn't answer stops the order. */
  async function balancesFor(asks: readonly StepAsk[], signal: AbortSignal): Promise<ReadonlyMap<string, bigint>> {
    const own = asks.filter((ask) => ask.ownAtoms !== "0");
    return new Map(await Promise.all(own.map(async (ask) => {
      const assetId = payAssetOf(ask);
      const balance = await ports().chains[ask.chain]?.balance(ask.sender, assetId, signal) ?? null;
      if (balance === null) throw new SocialRouteError("service_unavailable");
      return [assetId, balance] as const;
    })));
  }

  async function create(context: SocialRequestContext): Promise<Response> {
    const input = await readSocialJsonWithSchema(context.request, appOrderRequestSchema, PERP_ORDER_BODY_BYTES);
    const { accountId } = personOf(context);
    const requestDigest = sha256(input.quote_id);
    // A repeat after a lost answer, whatever happened to the price since.
    const existing = await engine().advance(input.order_id, accountId);
    if (existing) {
      if (!existing.requestDigest.equals(requestDigest)) throw new SocialRouteError("order_conflict");
      return shown(context, existing);
    }
    if (isPerpQuote(input.quote_id)) {
      const { side, exit, terms, ask } = await perps().quotes.open(await callerOf(context), input.quote_id);
      const { order, created } = await engine().create({
        orderId: input.order_id, accountId, side, assetId: terms.asset.asset_id, requestDigest, terms, asks: [ask], exit,
        balances: await balancesFor([ask], context.request.signal), stop: ask.venue === "aftermath" ? newStopOf(ask.plan) : null,
      });
      return shown(context, order, created ? 201 : 200);
    }
    const quote = await quotes().open(await callerOf(context), input.quote_id);
    if (quote.retry) throw new SocialRouteError("invalid_request");
    const { order, created } = await engine().create({
      orderId: input.order_id, accountId, side: quote.side, assetId: quote.terms.asset.asset_id, requestDigest, terms: quote.terms, asks: quote.asks,
      balances: await balancesFor(quote.asks, context.request.signal),
    });
    return shown(context, order, created ? 201 : 200);
  }

  const buyOf = (quote: SealedAppQuote) => {
    const ask = quote.asks[0]!;
    if (quote.asks.length !== 1 || ask.kind !== "buy") throw new SocialRouteError("invalid_request");
    return { ...ask, kind: "buy" as const };
  };

  async function retry(context: SocialRequestContext): Promise<Response> {
    const orderId = orderIdOf(context.request, APP_ORDER_RETRY_PATH);
    const input = await readSocialJsonWithSchema(context.request, appOrderRetryRequestSchema, ORDER_BODY_BYTES);
    const { accountId } = personOf(context);
    const requestDigest = sha256(input.quote_id);
    const existing = await engine().advance(orderId, accountId);
    if (!existing) throw new SocialRouteError("not_found");
    if (existing.steps.some((step) => step.attempt === input.attempt && step.requestDigest?.equals(requestDigest))) return shown(context, existing);
    const quote = await quotes().open(await callerOf(context), input.quote_id);
    if (quote.retry?.orderId !== orderId || quote.retry.attempt !== input.attempt) throw new SocialRouteError("order_changed");
    const ask = buyOf(quote);
    const balances = await balancesFor([ask], context.request.signal);
    return shown(context, await engine().retry({
      orderId, accountId, attempt: input.attempt, requestDigest, accepted: quote.terms.accepted, ask, balanceAtoms: balances.get(ask.payAssetId) ?? 0n,
    }));
  }

  async function sending(context: SocialRequestContext, chain: AppChain, assetId: string) {
    const port = ports().sends[chain];
    if (!settings().chains[chain].withdraw || !port || !ports().chains[chain]) throw new SocialRouteError("service_unavailable");
    if (chainOfAsset(assetId) !== chain) throw new SocialRouteError("invalid_request");
    const wallet = (await wallets().ready(personOf(context))).get(chain);
    if (!wallet) throw new SocialRouteError("wallet_missing", { extra: { chain } });
    return { port, wallet };
  }

  async function withdraw(context: SocialRequestContext): Promise<Response> {
    const input = await readSocialJsonWithSchema(context.request, appWithdrawalRequestSchema, ORDER_BODY_BYTES);
    const { accountId } = personOf(context);
    const requestDigest = sha256(JSON.stringify([input.order_id, input.chain, input.asset_id, input.atoms, input.recipient]));
    const existing = await engine().advance(input.order_id, accountId);
    if (existing) {
      if (!existing.requestDigest.equals(requestDigest)) throw new SocialRouteError("order_conflict");
      return shown(context, existing);
    }
    const { port, wallet } = await sending(context, input.chain, input.asset_id);
    if (!port.validRecipient(input.recipient) || input.recipient === wallet.address) throw new SocialRouteError("invalid_recipient");
    const facts = await asset(input.asset_id, context.request.signal);
    if (!facts) throw new SocialRouteError("not_found");
    if (BigInt(input.atoms) < port.least(input.asset_id)) throw new SocialRouteError("invalid_amount");
    const ask: StepAsk = {
      kind: "send", chain: input.chain, walletId: wallet.walletId, sender: wallet.address, recipient: input.recipient, payAssetId: input.asset_id,
      ownAtoms: input.atoms, blastCostUsd: "0", contractsVersion: input.contracts_version,
    };
    const { order, created } = await engine().create({
      orderId: input.order_id, accountId, side: "withdraw", assetId: input.asset_id, requestDigest, asks: [ask],
      terms: { asset: facts.asset, multiplier: facts.multiplier, spendUsd: null, accepted: { min_atoms: null, min_usd: null, slippage_bps: null, fees: NO_FEES } },
      balances: await balancesFor([ask], context.request.signal),
    });
    return shown(context, order, created ? 201 : 200);
  }

  async function balance(context: SocialRequestContext): Promise<Response> {
    const person = personOf(context);
    const [own, open] = await Promise.all([wallets().ready(person), listOrders(database(), person.accountId, { open: true, limit: OPEN_PAGE, after: null })]);
    const parts = await Promise.all(APP_CHAINS.map(async (chain) => {
      const base = { chain, token: chain === "robinhood" ? "USDG" : "USDC", decimals: 6 } as const;
      const wallet = own.get(chain);
      const port = ports().chains[chain];
      if (!wallet || !port) return { part: { ...base, status: "missing", atoms: null, usd: null } as const, free: 0n };
      const [atoms, held] = await Promise.all([
        port.balance(wallet.address, DOLLAR_ASSETS[chain], context.request.signal).catch(() => null), heldAtoms(database(), person.accountId, DOLLAR_ASSETS[chain]),
      ]);
      if (atoms === null) return { part: { ...base, status: "unavailable", atoms: null, usd: null } as const, free: 0n };
      return { part: { ...base, status: "ok", atoms: atoms.toString(), usd: usdText(atoms) } as const, free: atoms > held.atoms ? atoms - held.atoms : 0n };
    }));
    const sui = own.get("sui");
    const inPerps = sui ? await perps().positions.worth(person.accountId, sui.address) : 0n;
    const moving = open.flatMap((order) => currentSteps(order.steps)
      .filter((step) => step.kind === "move" && ["sent", "checking", "moving"].includes(step.state))
      .map((step) => ({ order_id: order.orderId, to_chain: step.toChain!, atoms: step.payAtoms })));
    // It left the wallet with a request, and no position holds it before the venue has filled that.
    const asked = open.flatMap((order) => currentSteps(order.steps)).reduce((sum, step) => (step.kind === "perp_trade" && step.state === "moving" ? sum + step.payAtoms : sum), 0n);
    const body: AppBalance = {
      as_of_ms: now(),
      available_usd: usdText(parts.reduce((sum, { free }) => sum + free, 0n)),
      on_the_way_usd: usdText(moving.reduce((sum, { atoms }) => sum + atoms, 0n)),
      complete: parts.every(({ part }) => part.status !== "unavailable"),
      parts: parts.map(({ part }) => part),
      on_the_way: moving.map(({ atoms, ...move }) => ({ ...move, usd: usdText(atoms) })),
      in_perps_usd: inPerps === null ? null : usdText(inPerps + asked),
      next_read_ms: NEXT_BALANCE_READ_MS,
    };
    return context.json(body);
  }

  const walletsView = (all: AppWallets["wallets"]): AppWallets => ({ wallets: all, deposit_chain: settings().home_chain });

  return Object.freeze({
    config: kit.route({ name: `GET ${APP_CONFIG_PATH}`, auth: "none", bucket: "social_read", cache: "public" }, async (context) => {
      const body: AppConfig = configView(settings(), ports(), settings().home_chain);
      return context.json(body);
    }),
    wallets: kit.route(spec(`GET ${APP_WALLETS_PATH}`, "social_app_wallet"), async (context) => context.json(walletsView(await wallets().read(personOf(context))))),
    makeWallets: kit.route(spec(`POST ${APP_WALLETS_PATH}`, "social_app_wallet"), async (context) =>
      context.json(walletsView(await wallets().make(personOf(context), (operation) => context.transaction((social) => operation(social), { label: "social.app_wallets" }))))),
    balance: kit.route(spec(`GET ${APP_BALANCE_PATH}`, "social_app_read"), balance),
    quote: kit.route(spec(`POST ${APP_QUOTES_PATH}`, "social_app_quote"), async (context) => {
      const input = await readSocialJsonWithSchema(context.request, appQuoteRequestSchema);
      return context.json(await quotes().price(await callerOf(context), input));
    }),
    create: kit.route(spec(`POST ${APP_ORDERS_PATH}`, "social_app_order"), create),
    list: kit.route(spec(`GET ${APP_ORDERS_PATH}`, "social_app_read"), async (context) => {
      const { searchParams } = new URL(context.request.url);
      const open = socialSingle(searchParams, "open") === "1";
      const orders = await listOrders(database(), personOf(context).accountId, { open, limit: open ? OPEN_PAGE : PAGE, after: readCursor(socialSingle(searchParams, "cursor")) });
      const last = orders.at(-1);
      return context.json({
        orders: orders.map((order) => orderView(order, now())),
        next_cursor: !open && last && orders.length === PAGE ? `${last.createdAtMs}_${last.orderId}` : null,
        next_read_ms: NEXT_LIST_READ_MS,
      });
    }),
    read: kit.route(spec(`GET ${APP_ORDER_PATH}`, "social_app_read"), async (context) => {
      const order = await engine().advance(orderIdOf(context.request, APP_ORDER_PATH), personOf(context).accountId);
      if (!order) throw new SocialRouteError("not_found");
      return shown(context, order);
    }),
    approve: kit.route(spec(`POST ${APP_ORDER_APPROVE_PATH}`, "social_app_order"), async (context) => {
      const orderId = orderIdOf(context.request, APP_ORDER_APPROVE_PATH);
      const input = await readSocialJsonWithSchema(context.request, appApproveRequestSchema, ORDER_BODY_BYTES);
      return shown(context, await engine().approve({ orderId, accountId: personOf(context).accountId, ...input }));
    }),
    cancel: kit.route(spec(`POST ${APP_ORDER_CANCEL_PATH}`, "social_app_order"), async (context) =>
      shown(context, await engine().cancel(orderIdOf(context.request, APP_ORDER_CANCEL_PATH), personOf(context).accountId))),
    retry: kit.route(spec(`POST ${APP_ORDER_RETRY_PATH}`, "social_app_order"), retry),
    takeBack: kit.route(spec(`POST ${APP_ORDER_TAKE_BACK_PATH}`, "social_app_order"), async (context) =>
      shown(context, await engine().takeBack(orderIdOf(context.request, APP_ORDER_TAKE_BACK_PATH), personOf(context).accountId))),
    perpQuote: kit.route(spec(`POST ${APP_PERPS_QUOTES_PATH}`, "social_app_quote"), async (context) => {
      const input = await readSocialJsonWithSchema(context.request, appPerpQuoteRequestSchema, ORDER_BODY_BYTES);
      return context.json(await perps().quotes.price(await callerOf(context), input));
    }),
    perpPositions: kit.route(spec(`GET ${APP_PERPS_POSITIONS_PATH}`, "social_app_perps"), async (context) => {
      const person = personOf(context);
      const wallet = (await wallets().ready(person)).get("sui");
      if (!wallet) throw new SocialRouteError("wallet_missing", { extra: { chain: "sui" } });
      return context.json(await perps().positions.read(person.accountId, wallet.address));
    }),
    perpHistory: kit.route(spec(`GET ${APP_PERPS_HISTORY_PATH}`, "social_app_perps"), async (context) => {
      const cursor = socialSingle(new URL(context.request.url).searchParams, "cursor");
      const before = cursor === null ? null : Number(socialParameter(appPerpsCursorSchema, cursor, "cursor"));
      const person = personOf(context);
      const wallet = (await wallets().ready(person)).get("sui");
      if (!wallet) throw new SocialRouteError("wallet_missing", { extra: { chain: "sui" } });
      return context.json(await perps().history(person.accountId, wallet.address, before, context.request.signal));
    }),
    /** The person confirms the text, their age and their country. */
    perpTerms: kit.route(spec(`PUT ${APP_PERPS_TERMS_PATH}`, "social_app_order"), async (context) => {
      const { version } = await readSocialJsonWithSchema(context.request, appPerpTermsRequestSchema);
      const current = settings().perps?.terms_version ?? null;
      if (version !== current) throw new SocialRouteError("terms_outdated", { extra: { terms_version: current } });
      await context.transaction((social) => social.write("social_app_perp_terms",
        "INSERT INTO social_app_perp_terms (account_id, version) VALUES ($1, $2) ON CONFLICT DO NOTHING", [personOf(context).accountId, version]), { label: "social.app_perp_terms" });
      return context.json({ version });
    }),
    withdraw: kit.route(spec(`POST ${APP_WITHDRAWALS_PATH}`, "social_app_order"), withdraw),
    withdrawalTerms: kit.route(spec(`GET ${APP_WITHDRAWAL_TERMS_PATH}`, "social_app_read"), async (context) => {
      const { searchParams } = new URL(context.request.url);
      const chain = socialParameter(appChainSchema, socialSingle(searchParams, "chain"), "chain");
      const assetId = socialParameter(appAssetIdSchema, socialSingle(searchParams, "asset_id"), "asset_id");
      const { port, wallet } = await sending(context, chain, assetId);
      const [facts, most, held] = await Promise.all([asset(assetId, context.request.signal), port.most({ sender: wallet.address, assetId }, context.request.signal), heldAtoms(database(), personOf(context).accountId, assetId)]);
      if (!facts) throw new SocialRouteError("not_found");
      if (!most) throw new SocialRouteError("service_unavailable");
      return context.json({ most_atoms: (most.atoms > held.atoms ? most.atoms - held.atoms : 0n).toString(), decimals: facts.asset.decimals, fee_usd: "0.00" });
    }),
    stockTerms: kit.route(spec(`PUT ${APP_STOCK_TERMS_PATH}`, "social_app_order"), async (context) => {
      const { version } = await readSocialJsonWithSchema(context.request, appStockTermsRequestSchema);
      if (version !== settings().stocks.terms_version) throw new SocialRouteError("terms_outdated", { extra: { terms_version: settings().stocks.terms_version } });
      await context.transaction((social) => social.write("social_app_stock_terms",
        "INSERT INTO social_app_stock_terms (account_id, version) VALUES ($1, $2) ON CONFLICT DO NOTHING", [personOf(context).accountId, version]), { label: "social.app_stock_terms" });
      return context.json({ version });
    }),
  });
}

export type AppOrderRoutes = ReturnType<typeof createAppOrderRoutes>;
