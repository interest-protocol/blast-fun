/**
 * The order service for a spec: Aftermath's API answered in the spec, so a limit or a DCA goes the whole way without
 * leaving loopback. It checks the wallet's signature of the terms where the real one does, builds a transaction with the
 * pinned order contract's call, lists an order once the stub chain ran what the wallet signed for it, and cancels it.
 */
import assert from "node:assert/strict";

import { BLAST_DEPLOYMENTS, deploymentFingerprint } from "@interest-protocol/blast-sdk/deployments";
import { Transaction, TransactionDataBuilder } from "@mysten/sui/transactions";
import { verifyPersonalMessageSignature } from "@mysten/sui/verify";
import type { Page, Route } from "playwright-core";

import { AFTERMATH_ORIGIN } from "../../src/components/launchpad/trade/orders/aftermath-origin.ts";
import { KEEPER_GAS_ATOMS, ORDER_CALLS, TERMS_MESSAGE, type DcaOrder, type DcaOrderRequest, type LimitOrder, type LimitOrderRequest } from "../../src/components/launchpad/trade/orders/aftermath-orders.ts";
import { VIEWER } from "../stub/board.ts";
import { FIXTURE_DEPLOYMENT } from "../stub/coin-fixtures.ts";
import type { Home } from "./home.ts";

type Kind = "limit" | "dca";
type Asked = Readonly<{ id: string; at: number } & ({ kind: "limit"; request: LimitOrderRequest } | { kind: "dca"; request: DcaOrderRequest })>;
type Signed = Readonly<{ bytes?: string; signature?: string }>;

export type OrderService = Readonly<{
  /** Every order a transaction was built for, oldest first. */
  asked: readonly Asked[];
  /** The ids of the orders the wallet cancelled. */
  cancelled: readonly string[];
  /** Wallets that registered with the terms' signature. */
  registered: readonly string[];
}>;

// The service writes a bigint as a string with an "n" at its end, both ways.
const encode = (value: unknown) => JSON.stringify(value, (_, item: unknown) => (typeof item === "bigint" ? `${item}n` : item));
const decode = (text: string): unknown => JSON.parse(text, (_, item: unknown) => (typeof item === "string" && /^-?\d+n$/.test(item) ? BigInt(item.slice(0, -1)) : item));

const target = (kind: Kind) => {
  const { package: id, module, function: name } = ORDER_CALLS[kind].find((call) => call.function === "create_order")!;
  return `${id}::${module}::${name}` as const;
};

/** An order that pays in SUI: what it spends and its keeper's gas split off the wallet's SUI, then the contract's one call. */
async function orderKind(asked: Asked): Promise<string> {
  const { kind, request } = asked;
  const tx = new Transaction();
  const trades = kind === "dca" ? request.tradesAmount : 1;
  const [spent, gas] = tx.splitCoins(tx.gas, [request.allocateCoinAmount, KEEPER_GAS_ATOMS * BigInt(trades)]);
  const numbers = kind === "dca"
    ? [request.frequencyMs, request.delayTimeMs, request.tradesAmount, request.maxAllowableSlippageBps]
    : [request.expiryDurationMs];
  tx.moveCall({
    target: target(kind), typeArguments: [request.allocateCoinType, request.buyCoinType],
    // The wallet a DCA pays is the contract's seventh argument.
    arguments: [spent!, gas!, ...numbers.map((number) => tx.pure.u64(number)), tx.pure.address(kind === "dca" ? request.customRecipient ?? request.walletAddress : request.walletAddress)],
  });
  return Buffer.from(await tx.build({ onlyTransactionKind: true })).toString("base64");
}

const created = ({ at }: Asked, txnDigest: string) => ({ timestamp: at, txnDigest });

function limitRow(asked: Extract<Asked, { kind: "limit" }>, digest: string, status: "Active" | "Canceled") {
  const { request } = asked;
  return {
    objectId: asked.id, recipient: request.walletAddress, status,
    allocatedCoin: { coin: request.allocateCoinType, amount: request.allocateCoinAmount },
    // Both of a spec's coins have nine decimals, so the rate holds for atoms too.
    buyCoin: { coin: request.buyCoinType, amount: BigInt(Math.floor(Number(request.allocateCoinAmount) * request.outputToInputExchangeRate)) },
    currentAmountSold: 0n, currentAmountBought: 0n, created: created(asked, digest),
    finished: status === "Active" ? null : created({ ...asked, at: Date.now() }, digest),
    expiryTimestamp: asked.at + request.expiryDurationMs,
  };
}

function dcaRow(asked: Extract<Asked, { kind: "dca" }>, digest: string) {
  const { request } = asked;
  return {
    objectId: asked.id, trades: [], failed: [],
    overview: {
      recipient: request.customRecipient ?? request.walletAddress, created: created(asked, digest),
      allocatedCoin: { coin: request.allocateCoinType, amount: request.allocateCoinAmount }, buyCoin: { coin: request.buyCoinType, amount: 0n },
      totalSpent: 0n, intervalMs: request.frequencyMs, totalTrades: request.tradesAmount, tradesRemaining: request.tradesAmount,
      nextTrade: { timestamp: asked.at + request.frequencyMs },
    },
  };
}

/** The stub's markets, stamped with the deployment the page expects, so their charts and orders open. */
export async function serveDeployedMarkets(page: Page) {
  const live = deploymentFingerprint(BLAST_DEPLOYMENTS.mainnet!);
  await page.route("**/api/launchpad/market/**", async (route) => {
    const response = await route.fetch().catch(() => null);
    // A read still on its way when the page closes has no text left to give.
    const body = await response?.text().catch(() => null);
    if (!response || typeof body !== "string") return route.abort("failed").catch(() => undefined);
    return route.fulfill({ response, body: body.replaceAll(FIXTURE_DEPLOYMENT, live) }).catch(() => undefined);
  });
}

/** Orders the wallet placed before the spec began, in the service's own words. */
export type Standing = Readonly<{ dca: readonly DcaOrder[]; limit: readonly LimitOrder[] }>;

/** Answers the order service for this page from here on: before the page that trades opens. */
export async function openOrderService({ page, wallet, net }: Home, standing: Standing = { dca: [], limit: [] }): Promise<OrderService> {
  const asked: Asked[] = [];
  const cancelled: string[] = [];
  const registered: string[] = [];

  /** The wallet's own signature of the terms, over the terms and nothing else. */
  const signedTerms = async ({ bytes = "", signature = "" }: Signed) => {
    const message = Buffer.from(bytes, "base64");
    if (message.toString() !== TERMS_MESSAGE) return false;
    return verifyPersonalMessageSignature(message, signature, { address: VIEWER.address, offline: true }).then(() => true, () => false);
  };
  /** The orders whose transaction the stub chain ran, each with its digest. A spec signs every order it asks for. */
  const landed = () => {
    const ran = net.fullnode.filter((call) => call === "TransactionExecutionService/ExecuteTransaction 0").length;
    const digests = wallet.requests().filter((request) => request.kind === "signTransaction").map(({ bytes }) => TransactionDataBuilder.getDigestFromBytes(Buffer.from(bytes, "base64")));
    return asked.slice(0, ran).map((order, i) => ({ order, digest: digests[i]!, over: cancelled.includes(order.id) }));
  };
  const limits = (over: boolean) => landed().flatMap((row) => row.order.kind === "limit" && row.over === over ? [limitRow(row.order, row.digest, over ? "Canceled" : "Active")] : []);
  const build = async (kind: Kind, request: unknown) => {
    const order = { id: `0x${String(asked.length + 1).padStart(64, "c")}`, at: Date.now(), kind, request } as Asked;
    const txKind = await orderKind(order);
    asked.push(order);
    return { txKind };
  };
  const cancel = async (body: Signed & { orderObjectIds: string[] }) => {
    if (!await signedTerms(body)) return false;
    const open = [...landed().filter(({ over }) => !over).map(({ order }) => order.id), ...[...standing.dca, ...standing.limit].map(({ objectId }) => objectId)];
    if (!body.orderObjectIds.every((id) => open.includes(id))) return false;
    cancelled.push(...body.orderObjectIds);
    return true;
  };

  // eslint-disable-next-line @typescript-eslint/no-explicit-any -- each path reads its own body
  const answers: Record<string, (body: any) => unknown> = {
    "user-data/public-key": () => (registered.length ? VIEWER.publicKey : null),
    "user-data/save-public-key": async (body) => {
      const good = await signedTerms(body);
      if (good) registered.push(body.walletAddress);
      return good;
    },
    "limit-orders/v1/transactions/create-order": (body) => build("limit", body),
    "dca/v1/transactions/create-order": (body) => build("dca", body),
    "limit-orders/active": async (body) => (await signedTerms(body) ? [...limits(false), ...standing.limit.filter(({ objectId }) => !cancelled.includes(objectId))] : undefined),
    "limit-orders/past": () => limits(true),
    "dca/active": () => [...standing.dca.filter(({ objectId }) => !cancelled.includes(objectId)), ...landed().flatMap(({ order, digest, over }) => (order.kind === "dca" && !over ? [dcaRow(order, digest)] : []))],
    "dca/past": () => [],
    "limit-orders/cancel": cancel,
    "dca/cancel": cancel,
  };
  await page.route((url) => url.origin === AFTERMATH_ORIGIN && url.pathname.startsWith("/api/"), async (route: Route) => {
    const path = new URL(route.request().url()).pathname.slice("/api/".length);
    const answer = answers[path];
    assert.ok(answer, `the order service has no answer for ${path}`);
    const value = await answer(decode(route.request().postData() ?? "null"));
    // Only a wallet that signed the terms reads its limits.
    await route.fulfill(value === undefined ? { status: 401, body: "" } : { contentType: "application/json", body: encode(value) })
      // The page may be gone while an answer is on its way.
      .catch(() => undefined);
  });
  return { asked, cancelled, registered };
}
